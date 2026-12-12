import { createFileRoute, Link } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { CheckCircle2, Loader2, TriangleAlert } from "lucide-react";

import { Brand } from "@/components/site/Brand";
import { Button } from "@/components/ui/button";
import { SITE } from "@/config/site";
import { completePayment } from "@/lib/payments.functions";

export const Route = createFileRoute("/_authenticated/payment/complete")({
  staticData: { sitemap: false },
  // Paystack appends ?reference=…&trxref=… to the return URL.
  validateSearch: (s: Record<string, unknown>) => ({
    reference:
      typeof s["reference"] === "string"
        ? s["reference"]
        : typeof s["trxref"] === "string"
          ? s["trxref"]
          : undefined,
  }),
  head: () => ({ meta: [{ title: `Confirming payment — ${SITE.name}` }, { name: "robots", content: "noindex" }] }),
  component: PaymentComplete,
});

type View =
  | { s: "checking" }
  | { s: "success"; kind: "pro" | "course"; slug: string | null }
  | { s: "waiting"; kind: "pro" | "course" }
  | { s: "failed" }
  | { s: "problem" }
  | { s: "error"; message: string };

const MAX_CHECKS = 8; // ~30 seconds: enough for a card, and for most bank transfers to clear
const WAIT_MS = 4000;

function PaymentComplete() {
  const { reference } = Route.useSearch();
  const queryClient = useQueryClient();
  const [view, setView] = useState<View>({ s: "checking" });

  useEffect(() => {
    if (!reference) {
      setView({ s: "failed" });
      return;
    }
    let cancelled = false;
    (async () => {
      for (let i = 0; i < MAX_CHECKS && !cancelled; i += 1) {
        try {
          const r = await completePayment({ data: { reference } });
          if (cancelled) return;
          if (r.state === "success") {
            await queryClient.invalidateQueries(); // plan, courses, enrolments: all refresh
            setView({ s: "success", kind: r.kind, slug: r.courseSlug });
            return;
          }
          if (r.state === "failed") return setView({ s: "failed" });
          if (r.state === "problem") return setView({ s: "problem" });
          setView({ s: "waiting", kind: r.kind });
        } catch (e) {
          if (cancelled) return;
          setView({ s: "error", message: e instanceof Error ? e.message : "Something went wrong." });
          return;
        }
        await new Promise((res) => setTimeout(res, WAIT_MS));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [reference, queryClient]);

  return (
    <div className="min-h-screen confetti-bg">
      <header className="mx-auto flex max-w-xl items-center justify-center px-4 py-6">
        <Link to="/dashboard">
          <Brand className="text-2xl" />
        </Link>
      </header>
      <main className="mx-auto max-w-xl px-4 pb-24">
        <div className="surface-card p-6 text-center sm:p-8">
          {view.s === "checking" && (
            <>
              <Loader2 className="mx-auto size-10 animate-spin text-muted-foreground" />
              <h1 className="mt-4 font-display text-2xl font-bold">Confirming your payment…</h1>
              <p className="mt-2 text-muted-foreground">This only takes a moment. Please don't close this page.</p>
            </>
          )}

          {view.s === "waiting" && (
            <>
              <Loader2 className="mx-auto size-10 animate-spin text-muted-foreground" />
              <h1 className="mt-4 font-display text-2xl font-bold">Waiting for your bank…</h1>
              <p className="mt-2 text-muted-foreground">
                Your payment hasn't cleared yet. Bank transfers can take a few minutes. You can leave this page —{" "}
                {view.kind === "pro" ? "Pro" : "your course"} unlocks automatically as soon as it's confirmed.
              </p>
              <Button asChild variant="outline" className="chunky mt-5 rounded-xl border-2 font-bold">
                <Link to="/dashboard">Go to dashboard</Link>
              </Button>
            </>
          )}

          {view.s === "success" && (
            <>
              <CheckCircle2 className="mx-auto size-12 text-secondary-foreground" />
              <h1 className="mt-4 font-display text-3xl font-bold">
                {view.kind === "pro" ? "You're on Pro 🎉" : "You're in — enjoy the course! 🎉"}
              </h1>
              <p className="mt-2 text-muted-foreground">
                Payment received. {view.kind === "pro" ? "Bigger classes and unlimited quizzes are unlocked." : "All lessons are unlocked."}
              </p>
              {view.kind === "course" && view.slug ? (
                <Button asChild className="chunky mt-5 rounded-xl font-bold">
                  <Link to="/courses/$slug" params={{ slug: view.slug }}>
                    Start learning
                  </Link>
                </Button>
              ) : (
                <Button asChild className="chunky mt-5 rounded-xl font-bold">
                  <Link to="/dashboard">Go to dashboard</Link>
                </Button>
              )}
            </>
          )}

          {view.s === "failed" && (
            <>
              <TriangleAlert className="mx-auto size-10 text-muted-foreground" />
              <h1 className="mt-4 font-display text-2xl font-bold">Payment not completed</h1>
              <p className="mt-2 text-muted-foreground">
                No money was taken, or the payment was cancelled. You can try again whenever you're ready.
              </p>
              <Button asChild className="chunky mt-5 rounded-xl font-bold">
                <Link to="/dashboard">Back to dashboard</Link>
              </Button>
            </>
          )}

          {view.s === "problem" && (
            <>
              <TriangleAlert className="mx-auto size-10 text-destructive" />
              <h1 className="mt-4 font-display text-2xl font-bold">We need to look at this payment</h1>
              <p className="mt-2 text-muted-foreground">
                Your payment went through but we couldn't unlock your purchase automatically. Please contact us with
                this reference and we'll sort it out right away:
              </p>
              <code className="mt-3 block break-all rounded-lg bg-accent p-2 text-xs font-bold">{reference}</code>
              <Button asChild className="chunky mt-5 rounded-xl font-bold">
                <Link to="/contact">Contact support</Link>
              </Button>
            </>
          )}

          {view.s === "error" && (
            <>
              <TriangleAlert className="mx-auto size-10 text-muted-foreground" />
              <h1 className="mt-4 font-display text-2xl font-bold">We couldn't confirm that yet</h1>
              <p className="mt-2 text-muted-foreground">{view.message}</p>
              <p className="mt-2 text-sm text-muted-foreground">
                If you were charged, don't pay again — your purchase will unlock automatically once we hear from the
                payment provider, or contact us with this reference:
              </p>
              {reference && <code className="mt-2 block break-all rounded-lg bg-accent p-2 text-xs font-bold">{reference}</code>}
              <Button className="chunky mt-5 rounded-xl font-bold" onClick={() => window.location.reload()}>
                Check again
              </Button>
            </>
          )}
        </div>
      </main>
    </div>
  );
}
