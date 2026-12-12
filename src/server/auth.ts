import { createRemoteJWKSet, jwtVerify, type JWTPayload } from "jose";
import { AppError } from "./errors";
import { serverEnv } from "./env";

/**
 * Verifies the short-lived JWT that Neon Auth (Managed Better Auth) issues to a signed-in browser.
 * We pin the algorithm, issuer and audience, and fetch signing keys from Neon's JWKS endpoint
 * (jose caches and rotates them). A token that fails ANY check is treated as not signed in.
 */
let jwks: ReturnType<typeof createRemoteJWKSet> | undefined;
let cachedFor: string | undefined;

/**
 * Neon serves its signing keys UNDER the Auth URL (…/neondb/auth/.well-known/jwks.json), not at the
 * bare host. We tolerate the issuer/audience being either the host origin or the full Auth URL —
 * both identify this one Neon Auth instance, so this is no looser than pinning one of them.
 */
function keys() {
  const env = serverEnv();
  const base = env.NEON_AUTH_BASE_URL;
  const jwksUrl = env.NEON_AUTH_JWKS_URL ?? `${base}/.well-known/jwks.json`;
  const origin = new URL(base).origin;
  if (!jwks || cachedFor !== jwksUrl) {
    jwks = createRemoteJWKSet(new URL(jwksUrl), {
      cooldownDuration: 30_000,
      cacheMaxAge: 10 * 60_000,
    });
    cachedFor = jwksUrl;
  }
  return { jwks, issuers: [...new Set([origin, base])] };
}

export type VerifiedUser = {
  id: string;
  email: string | null;
  name: string | null;
  /** true / false as reported by Neon Auth; null if the token doesn't say (older tokens). */
  emailVerified: boolean | null;
};

export async function verifyAccessToken(
  token: string,
  override?: { jwks?: Parameters<typeof jwtVerify>[1]; issuers?: string[] },
): Promise<VerifiedUser> {
  try {
    const k = override?.jwks ? { jwks: override.jwks, issuers: override.issuers ?? [] } : keys();
    const { payload }: { payload: JWTPayload } = await jwtVerify(token, k.jwks as never, {
      issuer: k.issuers,
      audience: k.issuers,
      algorithms: ["EdDSA"],
      clockTolerance: 5,
    });
    const id = typeof payload.sub === "string" ? payload.sub : "";
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw new Error("bad subject");
    return {
      id,
      email: typeof payload["email"] === "string" ? (payload["email"] as string) : null,
      name: typeof payload["name"] === "string" ? (payload["name"] as string) : null,
      emailVerified: emailVerifiedClaim(payload),
    };
  } catch {
    throw new AppError("UNAUTHENTICATED", "UNAUTHENTICATED");
  }
}

/** Better Auth calls it `emailVerified`; OpenID-style tokens call it `email_verified`. */
function emailVerifiedClaim(payload: JWTPayload): boolean | null {
  const v = payload["emailVerified"] ?? payload["email_verified"];
  return typeof v === "boolean" ? v : null;
}

let warnedNoClaim = false;

/**
 * Second lock behind Neon's own "require email verification" setting: an account whose email is
 * explicitly marked unverified gets NOTHING from our API (no profile is even created for it), so
 * the rule holds even if that console setting is off or a session pre-dates it.
 *
 * Google sign-ins arrive already verified. If a token carries no verification claim at all we can't
 * tell, so we let it through and rely on Neon's setting — and say so once in the logs.
 */
export function assertEmailVerified(user: Pick<VerifiedUser, "emailVerified">): void {
  if (user.emailVerified === false) throw new AppError("EMAIL_NOT_VERIFIED", "EMAIL_NOT_VERIFIED");
  if (user.emailVerified === null && !warnedNoClaim) {
    warnedNoClaim = true;
    console.warn(
      "[auth] sign-in token has no emailVerified claim — relying on Neon Auth's 'require email verification' setting.",
    );
  }
}

export function bearerFrom(request: Request): string | null {
  const h = request.headers.get("authorization");
  if (!h) return null;
  const m = /^Bearer\s+([A-Za-z0-9._~+/=-]+)$/i.exec(h.trim());
  return m?.[1] ?? null;
}
