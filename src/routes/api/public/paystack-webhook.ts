import { createFileRoute } from "@tanstack/react-router";

const MAX_BODY_BYTES = 256_000;

type PaystackEvent = {
  event?: string;
  data?: {
    reference?: string;
    subscription_code?: string;
    customer?: { customer_code?: string };
    plan?: { plan_code?: string } | null;
  };
};

/**
 * Paystack → us. Paystack retries anything that isn't a 200, so:
 *   • bad signature       → 401 (never processed)
 *   • our own failure     → 500 (Paystack retries; everything below is idempotent)
 *   • valid but irrelevant → 200 (nothing to do, don't retry)
 * Nothing in the webhook BODY is trusted for money: charge.success re-verifies the transaction with
 * Paystack's API, and amounts/currency are checked in the database before anything is granted.
 */
async function handle(request: Request): Promise<Response> {
  const [{ serverEnv }, { verifyPaystackWebhook }] = await Promise.all([
    import("@/server/env"),
    import("@/server/paystack-signature"),
  ]);
  const env = serverEnv();
  if (!env.PAYSTACK_SECRET_KEY) return new Response("Payments are not configured", { status: 503 });

  const raw = new Uint8Array(await request.arrayBuffer());
  if (raw.byteLength > MAX_BODY_BYTES) return new Response("Too large", { status: 413 });

  const genuine = verifyPaystackWebhook(raw, request.headers, {
    secretKey: env.PAYSTACK_SECRET_KEY,
    webhookSecrets: env.PAYSTACK_WEBHOOK_SECRET ? [env.PAYSTACK_WEBHOOK_SECRET] : [],
  });
  if (!genuine) return new Response("Invalid signature", { status: 401 });

  let evt: PaystackEvent;
  try {
    evt = JSON.parse(new TextDecoder().decode(raw)) as PaystackEvent;
  } catch {
    return new Response("Bad JSON", { status: 400 });
  }

  try {
    const result = await dispatch(evt, env.PAYSTACK_PRO_PLAN_CODE);
    return Response.json({ received: true, result }, { headers: { "cache-control": "no-store" } });
  } catch (e) {
    console.error(`[paystack-webhook] ${evt.event} failed:`, (e as Error)?.message);
    return new Response("Temporary failure", { status: 500 });
  }
}

async function dispatch(evt: PaystackEvent, proPlan: string | undefined): Promise<string> {
  const d = evt.data ?? {};
  switch (evt.event) {
    case "charge.success": {
      if (typeof d.reference !== "string") return "ignored";
      const { settleReference } = await import("@/server/payments");
      return (await settleReference(d.reference)).outcome;
    }
    case "subscription.create": {
      // Only OUR Pro plan: another plan on the same Paystack account must not touch a Pro row.
      if (!proPlan || d.plan?.plan_code !== proPlan) return "ignored";
      const { linkSubscription } = await import("@/server/payments");
      await linkSubscription(d.customer?.customer_code ?? null, d.subscription_code ?? null);
      return "linked";
    }
    case "subscription.not_renew":
    case "subscription.disable": {
      if (!d.subscription_code) return "ignored";
      const { endSubscription } = await import("@/server/payments");
      // Match by subscription code ONLY — a customer's other subscriptions must not be affected.
      return (await endSubscription(d.subscription_code, null, evt.event === "subscription.disable")) ?? "unknown";
    }
    case "invoice.payment_failed":
      console.warn(`[paystack-webhook] renewal payment failed for ${d.subscription_code ?? "a subscription"}`);
      return "logged";
    default:
      return "ignored";
  }
}

export const Route = createFileRoute("/api/public/paystack-webhook")({
  staticData: { sitemap: false },
  server: { handlers: { POST: ({ request }) => handle(request) } },
});
