import { Brand } from "@/components/site/Brand";
import { Button } from "@/components/ui/button";
import { EmailCodeForm } from "@/components/auth/EmailCodeForm";
import { signOutUser } from "@/lib/auth-client";

/**
 * Shown to someone who is signed in but hasn't confirmed their email — accounts created before
 * verification was switched on, or a sign-in that slipped past it. Nothing in the tutor area loads
 * until they confirm (the server refuses their requests too).
 */
export function VerifyEmailGate({ email }: { email: string }) {
  return (
    <div className="grid min-h-screen place-items-center confetti-bg px-4 py-8">
      <div className="pop-in surface-card w-full max-w-md space-y-5 p-6 sm:p-8">
        <Brand className="text-2xl" />
        <EmailCodeForm
          email={email}
          sendOnMount
          // A fresh page load picks up the verified session and a new access token.
          onVerified={() => window.location.reload()}
        >
          <Button
            type="button"
            variant="ghost"
            onClick={() => signOutUser().then(() => window.location.assign("/"))}
            className="h-10 w-full rounded-xl font-bold text-muted-foreground"
          >
            Sign out
          </Button>
        </EmailCodeForm>
      </div>
    </div>
  );
}
