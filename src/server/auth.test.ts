// @vitest-environment node
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from "jose";
import { beforeAll, describe, expect, it, vi } from "vitest";

const ORIGIN = "https://auth.example.com";
const ID = "3f2b8c1e-9d4a-4e6b-8a1c-0123456789ab";
let verify: typeof import("./auth").verifyAccessToken;
let jwks: ReturnType<typeof createLocalJWKSet>;
let priv: CryptoKey;

async function token(
  opts: {
    sub?: string;
    iss?: string;
    aud?: string;
    exp?: string;
    key?: CryptoKey;
    alg?: string;
    claims?: Record<string, unknown>;
  } = {},
) {
  return new SignJWT({ email: "ada@example.dev", name: "Ada", ...opts.claims })
    .setProtectedHeader({ alg: (opts.alg ?? "EdDSA") as "EdDSA", kid: "k1" })
    .setSubject(opts.sub ?? ID)
    .setIssuer(opts.iss ?? ORIGIN)
    .setAudience(opts.aud ?? ORIGIN)
    .setIssuedAt()
    .setExpirationTime(opts.exp ?? "5m")
    .sign(opts.key ?? priv);
}

beforeAll(async () => {
  vi.stubEnv("DATABASE_URL", "postgres://u:p@localhost/db");
  vi.stubEnv("NEON_AUTH_BASE_URL", `${ORIGIN}/db/auth`);
  vi.stubEnv("SESSION_SECRET", "a".repeat(48));
  const kp = await generateKeyPair("EdDSA", { crv: "Ed25519", extractable: true });
  priv = kp.privateKey;
  jwks = createLocalJWKSet({
    keys: [{ ...(await exportJWK(kp.publicKey)), alg: "EdDSA", kid: "k1", use: "sig" }],
  });
  const mod = await import("./auth");
  verify = (t) =>
    mod.verifyAccessToken(t, { jwks: jwks as never, issuers: [ORIGIN, `${ORIGIN}/db/auth`] });
});

describe("verifyAccessToken", () => {
  it("accepts a good token and returns the identity", async () => {
    await expect(verify(await token())).resolves.toEqual({
      id: ID,
      email: "ada@example.dev",
      name: "Ada",
      emailVerified: null, // this test token carries no verification claim
    });
  });
  it("accepts the full Auth URL as issuer/audience as well as the host origin", async () => {
    await expect(
      verify(await token({ iss: `${ORIGIN}/db/auth`, aud: `${ORIGIN}/db/auth` })),
    ).resolves.toMatchObject({ id: ID });
  });
  it("rejects wrong issuer, audience, expired, and foreign-key tokens", async () => {
    await expect(verify(await token({ iss: "https://evil.example" }))).rejects.toThrow();
    await expect(verify(await token({ aud: "https://evil.example" }))).rejects.toThrow();
    await expect(verify(await token({ exp: "-1m" }))).rejects.toThrow();
    const other = await generateKeyPair("EdDSA", { crv: "Ed25519" });
    await expect(verify(await token({ key: other.privateKey }))).rejects.toThrow();
  });
  it("rejects a non-UUID subject (can't smuggle other values into the DB identity)", async () => {
    await expect(verify(await token({ sub: "1; DROP TABLE x" }))).rejects.toThrow();
  });
  it("rejects unsigned 'alg: none' tokens and garbage", async () => {
    const none = `${btoa('{"alg":"none"}')}.${btoa(JSON.stringify({ sub: ID, iss: ORIGIN, aud: ORIGIN }))}.`;
    await expect(verify(none)).rejects.toThrow();
    await expect(verify("not-a-jwt")).rejects.toThrow();
  });
});

describe("email verification claim", () => {
  it("reports verified / unverified exactly as the token says", async () => {
    expect((await verify(await token({ claims: { emailVerified: true } }))).emailVerified).toBe(true);
    expect((await verify(await token({ claims: { emailVerified: false } }))).emailVerified).toBe(false);
  });
  it("also understands the OpenID-style claim name", async () => {
    expect((await verify(await token({ claims: { email_verified: true } }))).emailVerified).toBe(true);
    expect((await verify(await token({ claims: { email_verified: false } }))).emailVerified).toBe(false);
  });
  it("treats a missing or non-boolean claim as unknown (null), never as verified", async () => {
    expect((await verify(await token())).emailVerified).toBeNull();
    expect((await verify(await token({ claims: { emailVerified: "true" } }))).emailVerified).toBeNull();
    expect((await verify(await token({ claims: { emailVerified: 1 } }))).emailVerified).toBeNull();
  });
});

describe("assertEmailVerified", () => {
  it("blocks an account explicitly marked unverified, with a code the app can react to", async () => {
    const { assertEmailVerified } = await import("./auth");
    expect(() => assertEmailVerified({ emailVerified: false })).toThrow(/EMAIL_NOT_VERIFIED/);
    try {
      assertEmailVerified({ emailVerified: false });
    } catch (e) {
      expect((e as { code?: string }).code).toBe("EMAIL_NOT_VERIFIED");
    }
  });
  it("lets verified accounts through, and unknown ones (relying on Neon's setting) with one log line", async () => {
    const { assertEmailVerified } = await import("./auth");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    expect(() => assertEmailVerified({ emailVerified: true })).not.toThrow();
    expect(() => assertEmailVerified({ emailVerified: null })).not.toThrow();
    expect(() => assertEmailVerified({ emailVerified: null })).not.toThrow();
    expect(warn.mock.calls.filter((c) => String(c[0]).includes("emailVerified claim")).length).toBeLessThanOrEqual(1);
    warn.mockRestore();
  });
});
