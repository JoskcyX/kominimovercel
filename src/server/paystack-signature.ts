import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Paystack webhook signatures. Two schemes exist and BOTH are checked over the RAW request bytes
 * (never over re-serialised JSON, which changes spacing and number formats and breaks the HMAC):
 *
 *  • `Paystack-Signature: t=<unix>,v1=<keyId>:<hex>` — HMAC-SHA512 of `<t>.<body>` keyed with the
 *    webhook signing secret (whsec_…). Timestamped, so old captures can't be replayed.
 *  • `X-Paystack-Signature: <hex>` — the older, deprecated HMAC-SHA512 of the body keyed with the
 *    secret API key. No timestamp. Still sent while the account has a secret key.
 *
 * A request is genuine if EITHER header verifies. Comparison is constant-time.
 */
const HEX_SHA512 = /^[0-9a-f]{128}$/;
export const SIGNATURE_TOLERANCE_SECONDS = 300;

const hmac = (secret: string, ...parts: (string | Uint8Array)[]) => {
  const h = createHmac("sha512", secret);
  for (const p of parts) h.update(p);
  return h.digest();
};

const sameHex = (expected: Buffer, hex: string) =>
  HEX_SHA512.test(hex) && timingSafeEqual(expected, Buffer.from(hex, "hex"));

/** Deprecated header: hex HMAC-SHA512 of the raw body keyed with the secret API key. */
export function verifyLegacySignature(raw: Uint8Array, header: string | null, secretKey: string): boolean {
  if (!header || !secretKey) return false;
  return sameHex(hmac(secretKey, raw), header.trim().toLowerCase());
}

/** Current header (see above). `secrets` may hold two values while a signing secret is rotated. */
export function verifyTimestampedSignature(
  raw: Uint8Array,
  header: string | null,
  secrets: readonly string[],
  nowSeconds: number = Math.floor(Date.now() / 1000),
): boolean {
  if (!header) return false;
  let t: number | null = null;
  const sigs: string[] = [];
  for (const part of header.split(",")) {
    const i = part.indexOf("=");
    if (i === -1) continue;
    const key = part.slice(0, i).trim();
    const value = part.slice(i + 1).trim();
    if (key === "t") {
      if (t !== null || !/^[0-9]+$/.test(value)) return false; // duplicate or malformed timestamp
      t = Number(value);
    } else if (key === "v1") {
      const j = value.indexOf(":");
      if (j !== -1) sigs.push(value.slice(j + 1));
    }
  }
  if (t === null || sigs.length === 0) return false;
  if (Math.abs(nowSeconds - t) > SIGNATURE_TOLERANCE_SECONDS) return false;
  for (const secret of secrets) {
    const expected = hmac(secret, `${t}.`, raw);
    if (sigs.some((hex) => sameHex(expected, hex))) return true;
  }
  return false;
}

export function verifyPaystackWebhook(
  raw: Uint8Array,
  headers: Pick<Headers, "get">,
  opts: { secretKey?: string; webhookSecrets?: readonly string[]; now?: number },
): boolean {
  const modern = verifyTimestampedSignature(
    raw,
    headers.get("paystack-signature"),
    opts.webhookSecrets ?? [],
    opts.now,
  );
  if (modern) return true;
  return opts.secretKey ? verifyLegacySignature(raw, headers.get("x-paystack-signature"), opts.secretKey) : false;
}
