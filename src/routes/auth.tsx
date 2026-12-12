import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { MailCheck } from "lucide-react";
import { toast } from "sonner";
import { z } from "zod";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { EmailCodeForm } from "@/components/auth/EmailCodeForm";
import { ConsentCheckbox } from "@/components/legal/ConsentCheckbox";
import { Brand } from "@/components/site/Brand";
import {
  getSessionUser,
  rememberSignupConsent,
  sendPasswordReset,
  signInWithEmail,
  signInWithGoogle,
  signUpWithEmail,
} from "@/lib/auth-client";
import { SITE } from "@/config/site";

export const Route = createFileRoute("/auth")({
  staticData: { sitemap: true },
  head: () => ({
    meta: [
      { title: `Tutor sign in — ${SITE.name}` },
      {
        name: "description",
        content: "Sign in or create a tutor account to build quizzes and run live sessions.",
      },
      { property: "og:title", content: `Tutor sign in — ${SITE.name}` },
      { property: "og:description", content: "Create quizzes and run live sessions with your class." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: AuthPage,
});

const emailSchema = z.string().trim().email("Enter a valid email").max(255);
const passwordSchema = z
  .string()
  .min(8, "Password must be at least 8 characters")
  .max(72, "Password must be under 72 characters")
  .regex(/[A-Za-z]/, "Password must include a letter")
  .regex(/[0-9]/, "Password must include a number");

type Mode = "signin" | "signup" | "forgot";

function AuthPage() {
  const navigate = useNavigate();
  const [mode, setMode] = useState<Mode>("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState<null | "reset">(null);
  // Set while we're asking for the emailed code. `sendNow` = email a fresh one when the form opens
  // (someone signing in who never confirmed); right after sign-up Neon has already sent one.
  const [verify, setVerify] = useState<null | { email: string; sendNow: boolean }>(null);
  const [agreed, setAgreed] = useState(false);

  useEffect(() => {
    getSessionUser()
      .then((user) => {
        if (user) navigate({ to: "/dashboard", replace: true });
      })
      .catch(() => undefined);
  }, [navigate]);

  // Google sent us back with a problem (cancelled, blocked, or the account couldn't be created).
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (!params.has("oauth_error")) return;
    toast.error("Google sign-in didn't finish. Please try again, or use your email instead.");
    params.delete("oauth_error");
    const rest = params.toString();
    window.history.replaceState(null, "", window.location.pathname + (rest ? `?${rest}` : ""));
  }, []);

  const friendlyError = (error: unknown) => {
    const details = typeof error === "object" && error !== null ? error as { message?: unknown; code?: unknown; status?: unknown } : undefined;
    const rawMessage = typeof details?.message === "string" ? details.message.trim() : typeof error === "string" ? error.trim() : "";
    const code = typeof details?.code === "string" ? details.code : "";
    const message = !rawMessage || /^(\{\s*\}|\[object Object\])$/.test(rawMessage)
      ? "We couldn't complete your request. Please try again."
      : rawMessage;
    if (details?.status === 500 || code === "unexpected_failure" || /database error|saving new user/i.test(message)) {
      return "Account creation is temporarily unavailable. Please try again shortly; no confirmation email was sent.";
    }
    if (/rate limit|too many/i.test(message) || /over_.*rate_limit/.test(code)) {
      return "Too many requests right now. Please wait before trying again.";
    }
    if (/pwned|compromised/i.test(message)) {
      return "That password has appeared in a known data breach. Please choose a different one.";
    }
    if (/failed to fetch|network|load failed/i.test(message)) {
      return "We couldn't connect. Check your internet connection and try again.";
    }
    return message;
  };

  // The code was right. Neon normally signs the person in at this point; if it didn't (or this page
  // was reloaded), sign in with the password they just typed.
  const finishVerification = async () => {
    let user = await getSessionUser().catch(() => null);
    if (!user && verify && password) {
      const result = await signInWithEmail(verify.email, password);
      if (result.ok) user = await getSessionUser().catch(() => null);
    }
    if (user) {
      navigate({ to: "/dashboard", replace: true });
      return;
    }
    setVerify(null);
    setMode("signin");
    setPassword("");
    toast.success("Email confirmed. Please sign in.");
  };

  const google = async () => {
    if (mode === "signup" && !agreed) {
      toast.error("Please accept the Terms of Use and Privacy Policy first.");
      return;
    }
    // New Google accounts are asked to accept the terms on first sign-in if they haven't here.
    if (mode === "signup") rememberSignupConsent();
    setBusy(true);
    const result = await signInWithGoogle();
    // On success the browser is already on its way to Google — leave the button disabled.
    if (!result.ok) {
      setBusy(false);
      toast.error(friendlyError(result.message));
    }
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    const parsedEmail = emailSchema.safeParse(email);
    if (!parsedEmail.success) {
      toast.error(parsedEmail.error.issues[0]?.message ?? "Enter a valid email");
      return;
    }

    if (mode === "forgot") {
      setBusy(true);
      const result = await sendPasswordReset(parsedEmail.data, `${window.location.origin}/reset-password`);
      setBusy(false);
      // Same screen whether or not the account exists, so this can't be used to discover accounts.
      if (!result.ok && !/not found|no user/i.test(result.message)) toast.error(friendlyError(result.message));
      else setSent("reset");
      return;
    }

    const parsedPassword = passwordSchema.safeParse(password);
    if (!parsedPassword.success) {
      toast.error(parsedPassword.error.issues[0]?.message ?? "Check your password");
      return;
    }
    if (mode === "signup" && !agreed) {
      toast.error("Please accept the Terms of Use and Privacy Policy to create your account.");
      return;
    }

    setBusy(true);
    try {
      if (mode === "signup") {
        const result = await signUpWithEmail(parsedEmail.data, parsedPassword.data, displayName.trim() || parsedEmail.data.split("@")[0]!);
        if (!result.ok) throw result;
        rememberSignupConsent();
        const user = await getSessionUser();
        if (!user) {
          setVerify({ email: parsedEmail.data, sendNow: false });
          return;
        }
        navigate({ to: "/dashboard", replace: true });
      } else {
        const result = await signInWithEmail(parsedEmail.data, password);
        if (!result.ok && result.unverified) {
          // Right password, but the email was never confirmed → ask for a code instead of failing.
          setVerify({ email: parsedEmail.data, sendNow: true });
          return;
        }
        if (!result.ok) throw result;
        navigate({ to: "/dashboard", replace: true });
      }
    } catch (error) {
      toast.error(friendlyError(error));
    } finally {
      setBusy(false);
    }
  };

  if (verify) {
    return (
      <div className="grid min-h-screen place-items-center confetti-bg px-4 py-6 sm:px-6 sm:py-12">
        <div className="pop-in w-full max-w-md surface-card p-5 sm:p-8">
          <EmailCodeForm email={verify.email} sendOnMount={verify.sendNow} onVerified={finishVerification}>
            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                setVerify(null);
                setMode("signin");
                setPassword("");
              }}
              className="h-10 w-full rounded-xl font-bold text-muted-foreground"
            >
              Back to sign in
            </Button>
          </EmailCodeForm>
        </div>
      </div>
    );
  }

  if (sent) {
    return (
      <div className="grid min-h-screen place-items-center confetti-bg px-4 py-6 sm:px-6 sm:py-12">
        <div className="pop-in w-full max-w-md surface-card p-5 sm:p-8 text-center">
          <MailCheck className="mx-auto size-12 text-primary" />
          <h1 className="mt-4 text-2xl font-bold">Check your inbox</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            If an account exists for {email}, you'll receive a password reset link. Use it as soon as it arrives.
          </p>
          <p className="mt-2 text-xs text-muted-foreground">
            Nothing yet? Check spam or promotions — delivery can take a minute.
          </p>
          <div className="mt-6 space-y-2">
            <Button
              type="button"
              onClick={() => {
                setSent(null);
                setMode("signin");
                setPassword("");
              }}
              className="chunky h-11 w-full rounded-xl font-bold"
            >
              Back to sign in
            </Button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="grid min-h-screen place-items-center confetti-bg px-4 py-6 sm:px-6 sm:py-12">
      <div className="pop-in w-full max-w-md surface-card p-5 sm:p-8">
        <Brand className="text-2xl" />
        <h1 className="mt-4 text-3xl font-bold">
          {mode === "signin"
            ? "Welcome back, tutor"
            : mode === "signup"
              ? "Create your tutor account"
              : "Reset your password"}
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          {mode === "signin"
            ? "Sign in to build quizzes and run live sessions."
            : mode === "signup"
              ? "Your quizzes, questions and leaderboards live in your account."
              : "Enter your account email and we'll send you a secure reset link."}
        </p>

        <form onSubmit={submit} className="mt-6 space-y-4">
          {mode === "signup" && (
            <div className="space-y-2">
              <Label htmlFor="name">Your name</Label>
              <Input
                id="name"
                value={displayName}
                onChange={(event) => setDisplayName(event.target.value)}
                placeholder="Mrs. Adeyemi"
                maxLength={60}
                className="h-11 rounded-xl border-2"
              />
            </div>
          )}
          <div className="space-y-2">
            <Label htmlFor="email">Email</Label>
            <Input
              id="email"
              type="email"
              autoComplete="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              placeholder="you@school.com"
              className="h-11 rounded-xl border-2"
            />
          </div>
          {mode !== "forgot" && (
            <div className="space-y-2">
              <Label htmlFor="password">Password</Label>
              <Input
                id="password"
                type="password"
                autoComplete={mode === "signin" ? "current-password" : "new-password"}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                placeholder="••••••••"
                className="h-11 rounded-xl border-2"
              />
              {mode === "signup" && (
                <p className="text-xs text-muted-foreground">
                  At least 8 characters with a letter and a number. Breached passwords are blocked.
                </p>
              )}
            </div>
          )}
          {mode === "signup" && <ConsentCheckbox id="signup-consent" checked={agreed} onChange={setAgreed} />}
          <Button type="submit" disabled={busy || (mode === "signup" && !agreed)} className="chunky h-12 w-full rounded-xl text-base font-bold">
            {busy
              ? "Please wait…"
              : mode === "signin"
                ? "Sign in"
                : mode === "signup"
                  ? "Create account"
                  : "Send reset link"}
          </Button>
        </form>

        {mode !== "forgot" && (
          <>
            <div className="my-5 flex items-center gap-3 text-xs font-bold uppercase tracking-wide text-muted-foreground">
              <span className="h-px flex-1 bg-border" />
              or
              <span className="h-px flex-1 bg-border" />
            </div>
            <Button
              type="button"
              variant="outline"
              onClick={google}
              disabled={busy || (mode === "signup" && !agreed)}
              className="h-12 w-full gap-3 rounded-xl border-2 text-base font-bold"
            >
              <GoogleMark />
              {mode === "signup" ? "Sign up with Google" : "Continue with Google"}
            </Button>
          </>
        )}

        {mode === "signin" && (
          <button
            type="button"
            onClick={() => setMode("forgot")}
            className="mt-4 w-full text-sm font-bold text-muted-foreground underline-offset-4 hover:underline"
          >
            Forgot your password?
          </button>
        )}

        <button
          type="button"
          onClick={() => setMode(mode === "signin" ? "signup" : "signin")}
          className="mt-3 w-full text-sm font-bold text-primary underline-offset-4 hover:underline"
        >
          {mode === "signin" ? "New here? Create a tutor account" : "Back to sign in"}
        </button>
      </div>
    </div>
  );
}

/** Google's four-colour "G" — brand colours are fixed by Google's guidelines, not by our theme. */
function GoogleMark() {
  return (
    <svg viewBox="0 0 48 48" aria-hidden="true" className="size-5">
      <path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.8 2.4 30.3 0 24 0 14.6 0 6.5 5.4 2.6 13.2l7.9 6.1C12.4 13.6 17.7 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.5 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.7c-.6 3-2.3 5.5-4.8 7.2l7.6 5.9c4.4-4.1 7-10.1 7-17.6z" />
      <path fill="#FBBC05" d="M10.5 28.7A14.5 14.5 0 0 1 9.5 24c0-1.6.3-3.2.8-4.7l-7.9-6.1A24 24 0 0 0 0 24c0 3.9.9 7.5 2.6 10.8l7.9-6.1z" />
      <path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.6-5.9c-2.1 1.4-4.9 2.3-8.3 2.3-6.3 0-11.6-4.1-13.5-9.8l-7.9 6.1C6.5 42.6 14.6 48 24 48z" />
    </svg>
  );
}
