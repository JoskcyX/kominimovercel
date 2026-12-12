import { withDb, sql } from "./db";
import { serverEnv } from "./env";
import { verifyTransaction } from "./paystack";
import { FREE_TIER, PRO_TIER, REFERRAL_SPLIT } from "../config/plans";

export type SettleOutcome =
  | "activated"
  | "enrolled"
  | "renewed"
  | "duplicate"
  | "amount_mismatch"
  | "orphan"
  | "unknown"
  | "not_paid";

/**
 * Confirm a payment with Paystack, then grant what was paid for. Used by BOTH the webhook and the
 * buyer's return page, so it must be (and is) safe to run any number of times for one reference.
 */
export async function settleReference(
  reference: string,
): Promise<{ outcome: SettleOutcome; paystackStatus: string }> {
  const paid = await verifyTransaction(reference);
  if (!paid) return { outcome: "unknown", paystackStatus: "not_found" };
  if (paid.status !== "success") return { outcome: "not_paid", paystackStatus: paid.status };

  const planCode = serverEnv().PAYSTACK_PRO_PLAN_CODE;
  const isProPlan = Boolean(planCode && paid.planCode === planCode);

  const outcome = await withDb({ system: "payment" }, async (tx) =>
    tx.scalar<SettleOutcome>(sql`SELECT public.settle_payment(
      ${reference}, ${paid.amountCents}, ${paid.currency}, ${paid.customerCode}, ${isProPlan},
      ${PRO_TIER.priceCents}, ${PRO_TIER.currency}, ${PRO_TIER.maxStudentsPerClass}, ${REFERRAL_SPLIT})`),
  );
  const result = (outcome ?? "unknown") as SettleOutcome;
  if (result === "amount_mismatch" || result === "orphan") {
    // Money moved but nothing was granted: someone should look at this one.
    console.error(
      `[payments] NEEDS REVIEW: ${result} for ${reference} (paid ${paid.amountCents} ${paid.currency})`,
    );
  }
  return { outcome: result, paystackStatus: paid.status };
}

export const endSubscription = (
  subscriptionCode: string | null,
  customerCode: string | null,
  final: boolean,
) =>
  withDb({ system: "payment" }, (tx) =>
    tx.scalar<string>(
      sql`SELECT public.end_pro_subscription(${subscriptionCode}, ${customerCode}, ${final}, ${FREE_TIER.maxStudentsPerClass})`,
    ),
  );

export const linkSubscription = (customerCode: string | null, subscriptionCode: string | null) =>
  withDb({ system: "payment" }, (tx) =>
    tx.exec(sql`SELECT public.link_pro_subscription(${customerCode}, ${subscriptionCode})`),
  );
