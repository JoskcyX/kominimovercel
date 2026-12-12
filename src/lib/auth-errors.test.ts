import { describe, expect, it } from "vitest";
import {
  classifyCodeError,
  codeProblemMessage,
  describeAuthError,
  isPlausibleCode,
  isUnverifiedError,
  normalizeCode,
} from "./auth-errors";

describe("isUnverifiedError", () => {
  it("recognises the service's own code, in either field", () => {
    expect(isUnverifiedError({ code: "EMAIL_NOT_VERIFIED", message: "Email not verified" })).toBe(
      true,
    );
    expect(isUnverifiedError({ message: "EMAIL_NOT_VERIFIED" })).toBe(true);
  });
  it("recognises the plain-English messages and a 403 about verification", () => {
    expect(isUnverifiedError({ message: "Please verify your email before signing in" })).toBe(true);
    expect(isUnverifiedError({ message: "Email is not verified" })).toBe(true);
    expect(isUnverifiedError({ status: 403, message: "Verification required" })).toBe(true);
  });
  it("does not mistake an ordinary wrong password or a server error for it", () => {
    expect(
      isUnverifiedError({
        code: "INVALID_EMAIL_OR_PASSWORD",
        message: "Invalid email or password",
        status: 401,
      }),
    ).toBe(false);
    expect(isUnverifiedError({ status: 500, message: "Internal error" })).toBe(false);
    expect(isUnverifiedError({ status: 403, message: "Forbidden" })).toBe(false);
    expect(isUnverifiedError(null)).toBe(false);
    expect(isUnverifiedError("boom")).toBe(false);
  });
});

describe("classifyCodeError", () => {
  it("tells wrong, expired and too-many-attempts apart", () => {
    expect(classifyCodeError({ code: "INVALID_OTP", message: "Invalid OTP" })).toBe("wrong");
    expect(classifyCodeError({ code: "OTP_EXPIRED", message: "OTP expired" })).toBe("expired");
    expect(classifyCodeError({ code: "TOO_MANY_ATTEMPTS", message: "Too many attempts" })).toBe(
      "too_many",
    );
    expect(classifyCodeError({ message: "something odd" })).toBe("other");
  });
  it("has a friendly sentence for each", () => {
    for (const p of ["wrong", "expired", "too_many", "other"] as const)
      expect(codeProblemMessage(p).length).toBeGreaterThan(10);
  });
});

describe("code entry helpers", () => {
  it("strips spaces, dashes and letters from pasted codes, and caps the length", () => {
    expect(normalizeCode("123 456")).toBe("123456");
    expect(normalizeCode(" 123-456\n")).toBe("123456");
    expect(normalizeCode("abc12x3")).toBe("123");
    expect(normalizeCode("123456789012345")).toHaveLength(10);
  });
  it("accepts only plausible numeric codes", () => {
    expect(isPlausibleCode("123456")).toBe(true);
    expect(isPlausibleCode("1234")).toBe(true);
    expect(isPlausibleCode("123")).toBe(false);
    expect(isPlausibleCode("12345a")).toBe(false);
    expect(isPlausibleCode("")).toBe(false);
  });
});

describe("describeAuthError", () => {
  it("copes with anything the SDK might throw", () => {
    expect(describeAuthError(undefined)).toEqual({ message: "", code: "", status: null });
    expect(describeAuthError("text")).toMatchObject({ message: "text" });
    expect(describeAuthError({ message: "  hi ", code: "X", status: 400 })).toEqual({
      message: "hi",
      code: "X",
      status: 400,
    });
  });
});
