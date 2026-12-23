import { ArrowLeft, Copy, Monitor, Play, Share2, Users } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { QuizStatus } from "@/lib/quiz-steps";

export function ShareStep({
  title,
  joinCode,
  status,
  players,
  canStart,
  busy,
  onBack,
  onOpenLobby,
  onStart,
  onDisplay,
}: {
  title: string;
  joinCode: string;
  status: QuizStatus;
  players: { id: string; name: string }[];
  canStart: boolean;
  busy: boolean;
  onBack: () => void;
  onOpenLobby: () => void;
  onStart: () => void;
  onDisplay: () => void;
}) {
  const url = typeof window === "undefined" ? "" : `${window.location.origin}/join/${joinCode}`;
  const open = status === "lobby";

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      toast.success("Link copied");
    } catch {
      toast.error("Could not copy. Select the link and copy it");
    }
  };
  const share = async () => {
    if (!navigator.share) return copy();
    try {
      await navigator.share({ title, text: `Join my quiz: ${title}`, url });
    } catch {
      /* the share sheet was closed */
    }
  };

  return (
    <div className="space-y-4">
      <section className="surface-card p-4 text-center sm:p-6">
        <p className="text-sm font-bold text-muted-foreground">Join code</p>
        <p className="font-display text-5xl font-bold tracking-[0.2em] text-primary">{joinCode}</p>
        <Input
          readOnly
          value={url}
          aria-label="Student link"
          className="mt-4 h-11 rounded-xl border-2 text-xs"
        />
        <div className="mt-3 grid grid-cols-2 gap-2">
          <Button variant="secondary" onClick={copy} className="chunky rounded-xl font-bold">
            <Copy className="size-4" /> Copy link
          </Button>
          <Button
            variant="outline"
            onClick={share}
            className="chunky rounded-xl border-2 font-bold"
          >
            <Share2 className="size-4" /> Share
          </Button>
        </div>
      </section>

      {open && (
        <section className="surface-card p-4 sm:p-6">
          <h2 className="flex items-center gap-2 text-xl font-bold" aria-live="polite">
            <Users className="size-5 text-primary" /> {players.length} in the lobby
          </h2>
          <div className="mt-3 flex flex-wrap gap-2">
            {players.map((player) => (
              <span
                key={player.id}
                className="pop-in max-w-full break-words rounded-lg border-2 border-border bg-card px-3 py-1 font-bold"
              >
                {player.name}
              </span>
            ))}
            {!players.length && <p className="text-muted-foreground">Waiting for players…</p>}
          </div>
          <Button
            variant="outline"
            onClick={onDisplay}
            className="chunky mt-4 rounded-xl border-2 font-bold"
          >
            <Monitor className="size-4" /> Show on big screen
          </Button>
        </section>
      )}

      <div className="flex justify-between gap-2">
        <Button variant="outline" onClick={onBack} className="chunky rounded-xl border-2 font-bold">
          <ArrowLeft className="size-4" /> Back
        </Button>
        {open ? (
          <Button
            size="lg"
            disabled={busy || !canStart}
            onClick={onStart}
            className="chunky rounded-xl font-bold"
          >
            <Play className="size-4" /> Start quiz
          </Button>
        ) : (
          <Button
            size="lg"
            disabled={busy || !canStart}
            onClick={onOpenLobby}
            className="chunky rounded-xl font-bold"
          >
            <Users className="size-4" /> Open lobby
          </Button>
        )}
      </div>
      {!canStart && (
        <p className="text-right text-sm text-destructive">Finish your questions first.</p>
      )}
    </div>
  );
}
