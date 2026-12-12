// @vitest-environment node
import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  verifyLegacySignature,
  verifyPaystackWebhook,
  verifyTimestampedSignature,
} from "./paystack-signature";

const body = new TextEncoder().encode('{"event":"charge.success","data":{"reference":"kmn-1","amount":250000}}');
const SK = "sk_test_abcdef123456";
const WH = "whsec_unit_test_secret";
const sha = (secret: string, ...p: (string | Uint8Array)[]) => {
  const h = createHmac("sha512", secret);
  p.forEach((x) => h.update(x));
  return h.digest("hex");
};
const NOW = 1_760_270_400;
const v1 = (t: number, secret = WH, raw: Uint8Array = body) => `t=${t},v1=whk_abc:${sha(secret, `${t}.`, raw)}`;
const h = (o: Record<string, string>) => new Headers(o);

describe("Paystack legacy signature (X-Paystack-Signature)", () => {
  it("accepts the HMAC-SHA512 of the raw body keyed with the secret key", () => {
    expect(verifyLegacySignature(body, sha(SK, body), SK)).toBe(true);
  });
  it("rejects a wrong key, a tampered body, junk and a missing header", () => {
    expect(verifyLegacySignature(body, sha("sk_test_other", body), SK)).toBe(false);
    const tampered = new TextEncoder().encode('{"event":"charge.success","data":{"reference":"kmn-1","amount":1}}');
    expect(verifyLegacySignature(tampered, sha(SK, body), SK)).toBe(false);
    expect(verifyLegacySignature(body, "not-hex", SK)).toBe(false);
    expect(verifyLegacySignature(body, "", SK)).toBe(false);
    expect(verifyLegacySignature(body, null, SK)).toBe(false);
  });
  it("rejects a right-length signature of the wrong value, and a truncated one", () => {
    expect(verifyLegacySignature(body, "0".repeat(128), SK)).toBe(false);
    expect(verifyLegacySignature(body, sha(SK, body).slice(0, 64), SK)).toBe(false);
  });
});

describe("Paystack timestamped signature (Paystack-Signature)", () => {
  it("accepts a valid signature within the tolerance window", () => {
    expect(verifyTimestampedSignature(body, v1(NOW), [WH], NOW)).toBe(true);
    expect(verifyTimestampedSignature(body, v1(NOW - 299), [WH], NOW)).toBe(true);
  });
  it("rejects replays older (or newer) than 5 minutes", () => {
    expect(verifyTimestampedSignature(body, v1(NOW - 301), [WH], NOW)).toBe(false);
    expect(verifyTimestampedSignature(body, v1(NOW + 301), [WH], NOW)).toBe(false);
  });
  it("binds the timestamp: changing t invalidates the signature", () => {
    const sig = sha(WH, `${NOW}.`, body);
    expect(verifyTimestampedSignature(body, `t=${NOW + 1},v1=whk_abc:${sig}`, [WH], NOW)).toBe(false);
  });
  it("rejects wrong secrets, tampered bodies, duplicate/malformed timestamps and no signatures", () => {
    expect(verifyTimestampedSignature(body, v1(NOW, "whsec_other"), [WH], NOW)).toBe(false);
    expect(verifyTimestampedSignature(new TextEncoder().encode("{}"), v1(NOW), [WH], NOW)).toBe(false);
    expect(verifyTimestampedSignature(body, `t=${NOW},t=${NOW},v1=k:${sha(WH, `${NOW}.`, body)}`, [WH], NOW)).toBe(false);
    expect(verifyTimestampedSignature(body, `t=abc,v1=k:${"0".repeat(128)}`, [WH], NOW)).toBe(false);
    expect(verifyTimestampedSignature(body, `t=${NOW}`, [WH], NOW)).toBe(false);
    expect(verifyTimestampedSignature(body, null, [WH], NOW)).toBe(false);
    expect(verifyTimestampedSignature(body, v1(NOW), [], NOW)).toBe(false);
  });
  it("supports secret rotation: two v1 entries, or two configured secrets", () => {
    const two = `t=${NOW},v1=k1:${"0".repeat(128)},v1=k2:${sha(WH, `${NOW}.`, body)}`;
    expect(verifyTimestampedSignature(body, two, [WH], NOW)).toBe(true);
    expect(verifyTimestampedSignature(body, v1(NOW, "whsec_old"), ["whsec_new", "whsec_old"], NOW)).toBe(true);
  });
});

describe("verifyPaystackWebhook (either header is enough, neither means reject)", () => {
  it("accepts legacy-only deliveries while no signing secret exists", () => {
    expect(verifyPaystackWebhook(body, h({ "x-paystack-signature": sha(SK, body) }), { secretKey: SK, now: NOW })).toBe(true);
  });
  it("accepts the timestamped header when a signing secret is configured", () => {
    expect(verifyPaystackWebhook(body, h({ "paystack-signature": v1(NOW) }), { secretKey: SK, webhookSecrets: [WH], now: NOW })).toBe(true);
  });
  it("rejects unsigned requests and signatures made with someone else's key", () => {
    expect(verifyPaystackWebhook(body, h({}), { secretKey: SK, webhookSecrets: [WH], now: NOW })).toBe(false);
    expect(verifyPaystackWebhook(body, h({ "x-paystack-signature": sha("sk_test_attacker", body) }), { secretKey: SK, now: NOW })).toBe(false);
  });
  it("never accepts anything when no secret is configured", () => {
    expect(verifyPaystackWebhook(body, h({ "x-paystack-signature": sha("", body) }), { now: NOW })).toBe(false);
  });
});
