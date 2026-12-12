import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authed, tutor } from "@/lib/middleware";

const K = () => import("@/server/kit");

const reference = () => `kmn-${globalThis.crypto.randomUUID()}`;

/** Where Paystack sends the buyer back to. Prefer the configured site URL, else this request's origin. */
async function returnUrl(): Promise<string> {
  const { serverEnv } = await K();
  const configured = serverEnv().APP_URL?.replace(/\/+$/, "");
  if (configured) return `${configured}/payment/complete`;
  const { getRequest } = await import("@tanstack/react-start/server");
  return `${new URL(getRequest().url).origin}/payment/complete`;
}

const UNAVAILABLE_MSG =
  "Card checkout isn't available yet. Please contact us and we'll help you get set up.";

/** Begin a Pro subscription: records a pending payment, then returns Paystack's checkout page to open. */
export const startProCheckout = createServerFn({ method: "POST" })
  .middleware([tutor])
  .handler(async ({ context }) => {
    const { withDb, sql, rateLimit, AppError } = await K();
    const { proCheckoutConfigured, serverEnv } = await import("@/server/env");
    if (!proCheckoutConfigured()) throw new AppError("UNAVAILABLE", UNAVAILABLE_MSG);
    const a = context.actor;
    if (!a.email) throw new AppError("INVALID", "Add an email address to your account before paying.");
    const { PRO_TIER } = await import("@/config/plans");

    const ref = reference();
    await withDb({ userId: a.userId }, async (tx) => {
      await rateLimit(tx, `pay:${a.userId}`, 600, 10, "Too many checkout attempts. Please wait a few minutes.");
      await tx.exec(
        sql`SELECT * FROM public.begin_payment(${ref}, 'pro', ${null}, ${PRO_TIER.priceCents}, ${PRO_TIER.currency})`,
      );
    });

    const { initializeTransaction } = await import("@/server/paystack");
    const checkout = await initializeTransaction({
      email: a.email,
      amountCents: PRO_TIER.priceCents,
      currency: PRO_TIER.currency,
      reference: ref,
      callbackUrl: await returnUrl(),
      plan: serverEnv().PAYSTACK_PRO_PLAN_CODE!,
      metadata: { kind: "pro", user_id: a.userId },
    });
    return { url: checkout.authorizationUrl };
  });

/** Begin buying a paid course. The price comes from the database — the browser only says WHICH course. */
export const startCourseCheckout = createServerFn({ method: "POST" })
  .middleware([authed])
  .inputValidator(z.object({ courseId: z.string().uuid() }))
  .handler(async ({ data, context }) => {
    const { withDb, sql, rateLimit, AppError } = await K();
    const { paymentsConfigured } = await import("@/server/env");
    if (!paymentsConfigured()) throw new AppError("UNAVAILABLE", UNAVAILABLE_MSG);
    const a = context.actor;
    if (a.status === "suspended") throw new AppError("SUSPENDED", "This account has been suspended.");
    if (!a.email) throw new AppError("INVALID", "Add an email address to your account before paying.");

    const ref = reference();
    const priced = await withDb({ userId: a.userId }, async (tx) => {
      await rateLimit(tx, `pay:${a.userId}`, 600, 10, "Too many checkout attempts. Please wait a few minutes.");
      return tx.one<{ amount_cents: number; currency: string; title: string }>(
        sql`SELECT * FROM public.begin_payment(${ref}, 'course', ${data.courseId}, ${0}, ${"NGN"})`,
      );
    });
    if (!priced) throw new AppError("UNAVAILABLE", "Something went wrong on our side. Please try again.");

    const { initializeTransaction } = await import("@/server/paystack");
    const checkout = await initializeTransaction({
      email: a.email,
      amountCents: priced.amount_cents,
      currency: priced.currency,
      reference: ref,
      callbackUrl: await returnUrl(),
      metadata: { kind: "course", course_id: data.courseId, user_id: a.userId },
    });
    return { url: checkout.authorizationUrl };
  });

export type PaymentState = "success" | "pending" | "failed" | "problem";

/**
 * The page Paystack returns the buyer to. It does NOT trust the redirect: the server asks Paystack
 * whether the payment really succeeded, then grants access (the webhook may get there first — fine).
 */
export const completePayment = createServerFn({ method: "POST" })
  .middleware([authed])
  .inputValidator(z.object({ reference: z.string().regex(/^[A-Za-z0-9.=-]{8,100}$/) }))
  .handler(async ({ data, context }) => {
    const { withDb, sql, rateLimit, AppError } = await K();
    const a = context.actor;
    const row = await withDb({ userId: a.userId }, async (tx) => {
      await rateLimit(tx, `paycheck:${a.userId}`, 60, 40);
      // RLS: only the buyer (or the course owner) can see this row.
      return tx.one<{ kind: "pro" | "course"; status: string; slug: string | null }>(
        sql`SELECT p.kind, p.status, c.slug FROM public.payments p
            LEFT JOIN public.courses c ON c.id = p.course_id
            WHERE p.reference = ${data.reference} AND p.user_id = ${a.userId}`,
      );
    });
    if (!row) throw new AppError("NOT_FOUND", "We couldn't find that payment.");

    let state: PaymentState = row.status === "success" ? "success" : "pending";
    if (row.status !== "success") {
      const { settleReference } = await import("@/server/payments");
      const { outcome, paystackStatus } = await settleReference(data.reference);
      if (["activated", "enrolled", "renewed", "duplicate"].includes(outcome)) state = "success";
      else if (outcome === "amount_mismatch" || outcome === "orphan") state = "problem";
      else if (outcome === "unknown" || ["failed", "abandoned", "reversed"].includes(paystackStatus))
        state = "failed";
      else state = "pending"; // e.g. a bank transfer that hasn't cleared yet
    }
    if (state === "success") (await import("@/server/actor-cache")).forgetActor(a.userId); // show Pro immediately
    return { state, kind: row.kind, courseSlug: row.slug };
  });

/** Pro status for the upgrade page: is checkout available, is the subscription ending, recent payments. */
export const getBilling = createServerFn({ method: "GET" })
  .middleware([tutor])
  .handler(async ({ context }) => {
    const { withDb, sql } = await K();
    const { proCheckoutConfigured } = await import("@/server/env");
    const a = context.actor;
    const { subscription, payments } = await withDb({ userId: a.userId }, async (tx) => ({
      subscription: await tx.one<{ status: string; can_cancel: boolean }>(
        sql`SELECT status, (subscription_code IS NOT NULL AND status = 'active') AS can_cancel
            FROM public.pro_subscriptions WHERE tutor_id = ${a.userId} ORDER BY updated_at DESC LIMIT 1`,
      ),
      payments: await tx.all<{ amount_cents: number; currency: string; paid_at: string }>(
        sql`SELECT amount_cents, currency, paid_at FROM public.payments
            WHERE user_id = ${a.userId} AND kind = 'pro' AND status = 'success'
            ORDER BY paid_at DESC LIMIT 12`,
      ),
    }));
    return { checkoutAvailable: proCheckoutConfigured(), subscription, payments };
  });

/** Stop future renewals. Pro stays active until the period already paid for ends. */
export const cancelProSubscription = createServerFn({ method: "POST" })
  .middleware([tutor])
  .handler(async ({ context }) => {
    const { withDb, sql, rateLimit, AppError } = await K();
    const a = context.actor;
    const code = await withDb({ userId: a.userId }, async (tx) => {
      await rateLimit(tx, `paycancel:${a.userId}`, 600, 5);
      return tx.scalar<string>(
        sql`SELECT subscription_code FROM public.pro_subscriptions
            WHERE tutor_id = ${a.userId} AND status = 'active' AND subscription_code IS NOT NULL
            ORDER BY updated_at DESC LIMIT 1`,
      );
    });
    if (!code)
      throw new AppError(
        "CONFLICT",
        "We couldn't find an active subscription to cancel. If you think this is wrong, please contact us.",
      );
    const { cancelSubscription } = await import("@/server/paystack");
    const { endSubscription } = await import("@/server/payments");
    await cancelSubscription(code);
    await endSubscription(code, null, false); // mark "ending" now; Paystack's webhook confirms later
    await withDb({ userId: a.userId }, (tx) =>
      tx.exec(sql`INSERT INTO public.audit_log (actor_id, action, target_type, target_id, meta, ip_hash)
        VALUES (${a.userId}, 'subscription.cancel_requested', 'user', ${a.userId}, '{}'::jsonb, ${a.ipHash})`),
    );
    return { ok: true };
  });
