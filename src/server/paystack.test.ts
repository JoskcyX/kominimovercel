// @vitest-environment node
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

beforeAll(() => {
  Object.assign(process.env, {
    DATABASE_URL: "postgres://u:p@localhost:5432/db",
    NEON_AUTH_BASE_URL: "https://x.neonauth.test/db/auth",
    SESSION_SECRET: "0123456789012345678901234567890123456789",
    PAYSTACK_SECRET_KEY: "sk_test_unitkey123",
    NODE_ENV: "test",
  });
  delete process.env["PAYSTACK_API_URL"];
});
afterEach(() => vi.unstubAllGlobals());

type Call = { url: string; init: RequestInit };
function stubFetch(responses: Array<{ status?: number; json: unknown }>) {
  const calls: Call[] = [];
  let i = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      const r = responses[Math.min(i++, responses.length - 1)]!;
      return new Response(JSON.stringify(r.json), { status: r.status ?? 200 });
    }),
  );
  return calls;
}

describe("initializeTransaction", () => {
  it("sends the amount in kobo, the plan, our reference and callback — authenticated with the secret key", async () => {
    const calls = stubFetch([
      { json: { status: true, data: { authorization_url: "https://checkout.paystack.com/abc123", reference: "kmn-1" } } },
    ]);
    const { initializeTransaction } = await import("./paystack");
    const out = await initializeTransaction({
      email: "t@example.com",
      amountCents: 250000,
      currency: "NGN",
      reference: "kmn-12345678",
      callbackUrl: "https://kominimo.com/payment/complete",
      plan: "PLN_abc",
      metadata: { kind: "pro" },
    });
    expect(out.authorizationUrl).toBe("https://checkout.paystack.com/abc123");
    expect(calls[0]!.url).toBe("https://api.paystack.co/transaction/initialize");
    expect((calls[0]!.init.headers as Record<string, string>)["Authorization"]).toBe("Bearer sk_test_unitkey123");
    expect(JSON.parse(calls[0]!.init.body as string)).toMatchObject({
      email: "t@example.com",
      amount: 250000,
      currency: "NGN",
      reference: "kmn-12345678",
      callback_url: "https://kominimo.com/payment/complete",
      plan: "PLN_abc",
    });
  });
  it("omits `plan` for one-off course purchases", async () => {
    const calls = stubFetch([{ json: { status: true, data: { authorization_url: "https://checkout.paystack.com/z", reference: "r" } } }]);
    const { initializeTransaction } = await import("./paystack");
    await initializeTransaction({ email: "a@b.co", amountCents: 100, currency: "NGN", reference: "kmn-abcdefgh", callbackUrl: "https://x.test/payment/complete" });
    expect(JSON.parse(calls[0]!.init.body as string)).not.toHaveProperty("plan");
  });
  it("refuses to send a buyer anywhere except Paystack's own checkout", async () => {
    stubFetch([{ json: { status: true, data: { authorization_url: "https://evil.example.com/pay", reference: "r" } } }]);
    const { initializeTransaction } = await import("./paystack");
    await expect(
      initializeTransaction({ email: "a@b.co", amountCents: 100, currency: "NGN", reference: "kmn-abcdefgh", callbackUrl: "https://x.test/p" }),
    ).rejects.toThrow(/couldn't start checkout/i);
  });
  it("turns Paystack errors into a friendly message that never contains the key or raw error", async () => {
    stubFetch([{ status: 400, json: { status: false, message: "Invalid key sk_test_unitkey123 / currency not supported" } }]);
    const { initializeTransaction } = await import("./paystack");
    const err = (await initializeTransaction({ email: "a@b.co", amountCents: 100, currency: "XXX", reference: "kmn-abcdefgh", callbackUrl: "https://x.test/p" }).catch((e: unknown) => e)) as Error;
    expect(err.message).toMatch(/payment provider couldn't process/i);
    expect(err.message).not.toMatch(/sk_test|currency not supported/);
  });
  it("redacts anything key-shaped from server logs", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    stubFetch([{ status: 401, json: { status: false, message: "bad key sk_live_ABCdef123456" } }]);
    const { initializeTransaction } = await import("./paystack");
    await initializeTransaction({ email: "a@b.co", amountCents: 100, currency: "NGN", reference: "kmn-abcdefgh", callbackUrl: "https://x.test/p" }).catch(() => undefined);
    const logged = spy.mock.calls.flat().join(" ");
    spy.mockRestore();
    expect(logged).toContain("sk_live_***");
    expect(logged).not.toContain("ABCdef123456");
  });
  it("reports a network failure as a retryable, friendly error", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("fetch failed"); }));
    const { initializeTransaction } = await import("./paystack");
    await expect(
      initializeTransaction({ email: "a@b.co", amountCents: 100, currency: "NGN", reference: "kmn-abcdefgh", callbackUrl: "https://x.test/p" }),
    ).rejects.toThrow(/couldn't reach our payment provider/i);
  });
});

describe("verifyTransaction", () => {
  it("parses amount, currency, customer and plan (plan_object or plain string)", async () => {
    stubFetch([{ json: { status: true, data: { status: "success", reference: "kmn-abcdefgh", amount: 250000, currency: "NGN", customer: { customer_code: "CUS_1" }, plan_object: { plan_code: "PLN_a" } } } }]);
    const { verifyTransaction } = await import("./paystack");
    expect(await verifyTransaction("kmn-abcdefgh")).toEqual({ status: "success", reference: "kmn-abcdefgh", amountCents: 250000, currency: "NGN", customerCode: "CUS_1", planCode: "PLN_a" });
    stubFetch([{ json: { status: true, data: { status: "success", amount: 1, currency: "NGN", plan: "PLN_b", customer: {} } } }]);
    expect((await verifyTransaction("kmn-abcdefgh"))?.planCode).toBe("PLN_b");
  });
  it("returns null for a reference Paystack doesn't know, and never calls out for a malformed one", async () => {
    stubFetch([{ status: 404, json: { status: false, message: "Transaction reference not found" } }]);
    const { verifyTransaction } = await import("./paystack");
    expect(await verifyTransaction("kmn-abcdefgh")).toBeNull();
    const calls = stubFetch([{ json: { status: true, data: {} } }]);
    expect(await verifyTransaction("../../etc/passwd")).toBeNull();
    expect(calls.length).toBe(0);
  });
  it("treats a non-numeric or missing amount as zero (which the database then rejects)", async () => {
    stubFetch([{ json: { status: true, data: { status: "success", amount: "250000", currency: "NGN" } } }]);
    const { verifyTransaction } = await import("./paystack");
    expect((await verifyTransaction("kmn-abcdefgh"))?.amountCents).toBe(0);
  });
  it("throws (so the webhook is retried) when Paystack itself errors", async () => {
    stubFetch([{ status: 500, json: { status: false, message: "boom" } }]);
    const { verifyTransaction } = await import("./paystack");
    await expect(verifyTransaction("kmn-abcdefgh")).rejects.toThrow(/couldn't confirm/i);
  });
});

describe("cancelSubscription", () => {
  it("fetches the email token fresh, then disables with code + token", async () => {
    const calls = stubFetch([
      { json: { status: true, data: { email_token: "tok_123" } } },
      { json: { status: true, message: "Subscription disabled successfully" } },
    ]);
    const { cancelSubscription } = await import("./paystack");
    await cancelSubscription("SUB_abc123");
    expect(calls[0]!.url).toBe("https://api.paystack.co/subscription/SUB_abc123");
    expect(calls[1]!.url).toBe("https://api.paystack.co/subscription/disable");
    expect(JSON.parse(calls[1]!.init.body as string)).toEqual({ code: "SUB_abc123", token: "tok_123" });
  });
  it("rejects malformed subscription codes without calling Paystack", async () => {
    const calls = stubFetch([{ json: { status: true, data: {} } }]);
    const { cancelSubscription } = await import("./paystack");
    await expect(cancelSubscription("SUB_x/../../transaction")).rejects.toThrow();
    expect(calls.length).toBe(0);
  });
});
