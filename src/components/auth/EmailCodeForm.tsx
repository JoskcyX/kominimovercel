import { useEffect, useRef, useState } from "react";
import { MailCheck } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { resendVerificationEmail, sendVerificationCode, verifyEmailCode } from "@/lib/auth-client";
import {
  classifyCodeError,
  codeProblemMessage,
  isPlausibleCode,
  normalizeCode,
} from "@/lib/auth-errors";

const RESEND_AFTER_SECONDS = 30;

const sendProblem = (message: string) =>
  /rate|too many/i.test(message)
    ? "Too many requests right now. Please wait a minute and try again."
    : message || "We couldn't send a code. Please try again.";

/**
 * "We emailed you a code — type it here." Used right after sign-up, when someone tries to sign in
 * before confirming their email, and as a gate for signed-in accounts that never confirmed.
 *
 * `sendOnMount`: email a fresh code as soon as this appears (for people who did NOT just sign up —
 * the sign-up itself already sent one). Sending again replaces the earlier code, so we never send
 * automatically when one has just been sent.
 */
export function EmailCodeForm({
  email,
  sendOnMount = false,
  onVerified,
  children,
}: {
  email: string;
  sendOnMount?: boolean;
  onVerified: () => void | Promise<void>;
  /** Extra actions under the form, e.g. "Back to sign in". */
  children?: React.ReactNode;
}) {
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [cooldown, setCooldown] = useState(sendOnMount ? 0 : RESEND_AFTER_SECONDS);
  const [problem, setProblem] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const autoSent = useRef(false);

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);

  const send = async () => {
    setBusy(true);
    setProblem(null);
    const r = await sendVerificationCode(email);
    if (r.ok) {
      setBusy(false);
      setCooldown(RESEND_AFTER_SECONDS);
      setNote(`We sent a new code to ${email}.`);
      return;
    }
    // Codes unavailable (the project may be set to email LINKS instead): send a link so nobody is stuck.
    if (!/rate|too many/i.test(r.message)) {
      const link = await resendVerificationEmail(email, `${window.location.origin}/auth`);
      if (link.ok) {
        setBusy(false);
        setCooldown(RESEND_AFTER_SECONDS);
        setNote(`We emailed a verification link to ${email}. Open it, then come back and sign in.`);
        return;
      }
    }
    setBusy(false);
    setNote(null);
    setProblem(sendProblem(r.message));
  };

  useEffect(() => {
    if (!sendOnMount || autoSent.current) return;
    autoSent.current = true; // React may run effects twice in development
    void send();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sendOnMount]);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!isPlausibleCode(code)) {
      setProblem("Enter the code from the email.");
      return;
    }
    setBusy(true);
    setProblem(null);
    const r = await verifyEmailCode(email, code);
    if (r.ok) {
      try {
        await onVerified();
      } finally {
        setBusy(false);
      }
      return;
    }
    setBusy(false);
    setCode("");
    setProblem(codeProblemMessage(classifyCodeError("error" in r ? r.error : r.message)));
  };

  return (
    <div className="text-center">
      <MailCheck className="mx-auto size-12 text-primary" />
      <h1 className="mt-4 text-2xl font-bold">Check your email</h1>
      <p className="mt-2 text-sm text-muted-foreground">
        We sent a verification code to <span className="font-bold text-foreground">{email}</span>.
        Enter it below to confirm this is your email address.
      </p>

      <form onSubmit={submit} className="mt-6 space-y-3 text-left">
        <Label htmlFor="verify-code">Verification code</Label>
        <Input
          id="verify-code"
          inputMode="numeric"
          autoComplete="one-time-code"
          autoFocus
          value={code}
          onChange={(e) => setCode(normalizeCode(e.target.value))}
          placeholder="123456"
          aria-invalid={problem ? true : undefined}
          className="h-14 rounded-xl border-2 text-center text-2xl font-bold tracking-[0.4em]"
        />
        <div aria-live="polite" className="min-h-5 text-sm">
          {problem ? (
            <p role="alert" className="font-semibold text-destructive">
              {problem}
            </p>
          ) : note ? (
            <p className="text-muted-foreground">{note}</p>
          ) : null}
        </div>
        <Button
          type="submit"
          disabled={busy || !isPlausibleCode(code)}
          className="chunky h-12 w-full rounded-xl text-base font-bold"
        >
          {busy ? "Please wait…" : "Verify email"}
        </Button>
      </form>

      <div className="mt-3 space-y-2">
        <Button
          type="button"
          variant="outline"
          disabled={busy || cooldown > 0}
          onClick={send}
          className="h-11 w-full rounded-xl border-2 font-bold"
        >
          {cooldown > 0 ? `Resend code in ${cooldown}s` : "Send me a new code"}
        </Button>
        {children}
      </div>
      <p className="mt-3 text-xs text-muted-foreground">
        Nothing yet? Check spam or promotions — it can take a minute. Codes expire after 15 minutes.
      </p>
    </div>
  );
}
