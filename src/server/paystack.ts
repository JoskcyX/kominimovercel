import { serverEnv } from "./env";
import { AppError } from "./errors";

/**
 * Thin, server-only client for the few Paystack endpoints we use. The secret key is read here and
 * nowhere else; errors are logged WITHOUT it and replaced with a friendly message for the browser.
 */
const apiBase = () =>
  // A test double can be pointed at via PAYSTACK_API_URL, but never in production — otherwise a
  // mistyped variable could send the secret key to the wrong host.
  (process.env["NODE_ENV"] !== "production" && process.env["PAYSTACK_API_URL"]) ||
  "https://api.paystack.co";

type PaystackJson = { status?: boolean; message?: string; data?: unknown };

/** Log-safe version of a provider message: never let anything key-shaped reach the logs. */
const safe = (m: unknown) => String(m ?? "no message").replace(/(sk|pk)_(test|live)_[A-Za-z0-9]+/g, "$1_$2_***").slice(0, 300);

async function request(
  method: "GET" | "POST",
  path: string,
  body?: unknown,
): Promise<{ http: number; json: PaystackJson | null }> {
  const key = serverEnv().PAYSTACK_SECRET_KEY;
  if (!key) throw new AppError("UNAVAILABLE", "Card payments aren't set up yet.");
  try {
    const res = await fetch(`${apiBase()}${path}`, {
      method,
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(15_000),
    });
    const json = (await res.json().catch(() => null)) as PaystackJson | null;
    return { http: res.status, json };
  } catch (e) {
    console.error(`[paystack] ${method} ${path} failed to reach Paystack: ${(e as Error)?.name}`);
    throw new AppError("UNAVAILABLE", "We couldn't reach our payment provider. Please try again.");
  }
}

async function call<T>(method: "GET" | "POST", path: string, body?: unknown): Promise<T> {
  const { http, json } = await request(method, path, body);
  if (http < 200 || http >= 300 || !json?.status) {
    console.error(`[paystack] ${method} ${path} → ${http}: ${safe(json?.message)}`);
    throw new AppError("UNAVAILABLE", "The payment provider couldn't process that. Please try again.");
  }
  return json.data as T;
}

export type InitializedTransaction = { authorizationUrl: string; reference: string };

export async function initializeTransaction(input: {
  email: string;
  amountCents: number;
  currency: string;
  reference: string;
  callbackUrl: string;
  /** Predefined Paystack plan → a recurring subscription (the plan's own amount applies). */
  plan?: string;
  metadata?: Record<string, unknown>;
}): Promise<InitializedTransaction> {
  const data = await call<{ authorization_url?: string; reference?: string }>(
    "POST",
    "/transaction/initialize",
    {
      email: input.email,
      amount: input.amountCents,
      currency: input.currency,
      reference: input.reference,
      callback_url: input.callbackUrl,
      ...(input.plan ? { plan: input.plan } : {}),
      metadata: input.metadata ?? {},
    },
  );
  const url = data?.authorization_url;
  // Only ever send a buyer to Paystack's own checkout (the dev-only test double is the one exception).
  const usingTestDouble = process.env["NODE_ENV"] !== "production" && Boolean(process.env["PAYSTACK_API_URL"]);
  if (!url || (!usingTestDouble && !/^https:\/\/([a-z0-9-]+\.)?paystack\.(com|co)\//i.test(url))) {
    console.error("[paystack] initialize returned an unexpected checkout URL");
    throw new AppError("UNAVAILABLE", "The payment provider couldn't start checkout. Please try again.");
  }
  return { authorizationUrl: url, reference: data.reference ?? input.reference };
}

export type VerifiedTransaction = {
  /** success | failed | abandoned | ongoing | pending | processing | queued | reversed */
  status: string;
  reference: string;
  amountCents: number;
  currency: string;
  customerCode: string | null;
  planCode: string | null;
};

/** The authoritative check: ask Paystack, never trust a webhook body or a browser redirect. */
export async function verifyTransaction(reference: string): Promise<VerifiedTransaction | null> {
  if (!/^[A-Za-z0-9.=-]{8,100}$/.test(reference)) return null;
  const { http, json } = await request("GET", `/transaction/verify/${encodeURIComponent(reference)}`);
  if (http === 404 || (http === 400 && /not found/i.test(json?.message ?? ""))) return null;
  if (http < 200 || http >= 300 || !json?.status) {
    console.error(`[paystack] verify → ${http}: ${safe(json?.message)}`);
    throw new AppError("UNAVAILABLE", "We couldn't confirm that payment yet. Please try again shortly.");
  }
  const d = (json.data ?? {}) as {
    status?: string;
    reference?: string;
    amount?: number;
    currency?: string;
    customer?: { customer_code?: string };
    plan?: string | { plan_code?: string } | null;
    plan_object?: { plan_code?: string } | null;
  };
  const planCode =
    d.plan_object?.plan_code ??
    (typeof d.plan === "string" ? d.plan : (d.plan?.plan_code ?? null)) ??
    null;
  return {
    status: String(d.status ?? "unknown"),
    reference: String(d.reference ?? reference),
    amountCents: Number.isInteger(d.amount) ? (d.amount as number) : 0,
    currency: String(d.currency ?? ""),
    customerCode: d.customer?.customer_code ?? null,
    planCode: planCode || null,
  };
}

/** Cancel future renewals. Paystack needs the subscription's email token, which we fetch fresh. */
export async function cancelSubscription(subscriptionCode: string): Promise<void> {
  if (!/^SUB_[A-Za-z0-9]+$/.test(subscriptionCode)) throw new AppError("INVALID", "Invalid subscription.");
  const sub = await call<{ email_token?: string }>("GET", `/subscription/${encodeURIComponent(subscriptionCode)}`);
  if (!sub?.email_token) throw new AppError("UNAVAILABLE", "We couldn't cancel that right now. Please try again.");
  await call("POST", "/subscription/disable", { code: subscriptionCode, token: sub.email_token });
}
