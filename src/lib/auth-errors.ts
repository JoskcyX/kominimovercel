/**
 * Pure helpers for reading errors and codes from the sign-in service. Kept separate from the SDK
 * wrapper so they can be unit-tested without a browser or network.
 */
export type AuthErrorInfo = { message: string; code: string; status: number | null };

export function describeAuthError(e: unknown): AuthErrorInfo {
  const o = typeof e === "object" && e !== null ? (e as Record<string, unknown>) : {};
  const message =
    typeof o["message"] === "string" ? o["message"].trim() : typeof e === "string" ? e.trim() : "";
  return {
    message,
    code: typeof o["code"] === "string" ? o["code"] : "",
    status: typeof o["status"] === "number" ? o["status"] : null,
  };
}

/** Sign-in refused because the person hasn't confirmed their email yet. */
export function isUnverifiedError(e: unknown): boolean {
  const { message, code, status } = describeAuthError(e);
  if (/EMAIL_NOT_VERIFIED/i.test(code) || /EMAIL_NOT_VERIFIED/.test(message)) return true;
  if (/not (yet )?verified|verify your email|email verification/i.test(message)) return true;
  return status === 403 && /verif/i.test(message);
}

export type CodeProblem = "wrong" | "expired" | "too_many" | "other";

/** What went wrong when a verification code was rejected, so we can say something useful. */
export function classifyCodeError(e: unknown): CodeProblem {
  const { message, code } = describeAuthError(e);
  const text = `${code} ${message}`;
  if (/too[_ ]many|attempt|rate/i.test(text)) return "too_many";
  if (/expired/i.test(text)) return "expired";
  if (/invalid|incorrect|wrong|mismatch/i.test(text)) return "wrong";
  return "other";
}

export const codeProblemMessage = (p: CodeProblem): string =>
  ({
    wrong: "That code isn't right. Check the email and try again.",
    expired: "That code has expired. Request a new one below.",
    too_many: "Too many attempts. Request a new code below and try again.",
    other: "We couldn't verify that code. Please try again.",
  })[p];

/** People paste codes like "123 456" or "123-456". Keep digits only. */
export const normalizeCode = (input: string): string => input.replace(/\D/g, "").slice(0, 10);

/** Codes are numeric; the length is the service's choice (6 today), so accept a sensible range. */
export const isPlausibleCode = (code: string): boolean => /^\d{4,10}$/.test(code);
