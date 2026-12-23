import { useQueryClient } from "@tanstack/react-query";
import { UserX } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { formatMs, MEDAL } from "@/lib/quiz";
import { removeParticipant } from "@/lib/quizzes.functions";

export type Player = {
  id: string;
  name: string;
  phone: string;
  score: number;
  total_time_ms: number;
  finished_at: string | null;
};

export function Leaderboard({ quizId, players }: { quizId: string; players: Player[] }) {
  const queryClient = useQueryClient();
  return (
    <section>
      <h2 className="text-2xl font-bold">Leaderboard</h2>
      <p className="text-sm text-muted-foreground">
        Ranked by correct answers, then fastest total time.
      </p>
      <div className="mt-4 space-y-2">
        {players.length === 0 && (
          <div className="surface-card p-8 text-center text-muted-foreground">
            Nobody has joined yet.
          </div>
        )}
        {players.map((person, index) => (
          <div
            key={person.id}
            className="surface-card grid min-w-0 gap-3 px-4 py-3 sm:flex sm:flex-wrap sm:items-center sm:justify-between sm:px-5"
          >
            <div className="flex min-w-0 items-center gap-3">
              <span className="grid size-9 shrink-0 place-items-center rounded-full bg-muted font-display font-bold">
                {MEDAL[index] ?? index + 1}
              </span>
              <div>
                <p className="break-words font-bold">{person.name}</p>
                <p className="text-xs text-muted-foreground">{person.phone}</p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm font-bold">
              <span className="text-primary">{person.score} correct</span>
              <span className="text-muted-foreground">{formatMs(person.total_time_ms)}</span>
              <span
                className={`rounded-full px-3 py-1 text-xs ${
                  person.finished_at
                    ? "bg-secondary text-secondary-foreground"
                    : "bg-muted text-muted-foreground"
                }`}
              >
                {person.finished_at ? "Done" : "Playing"}
              </span>
              <Button
                variant="ghost"
                size="icon"
                aria-label={`Remove ${person.name}`}
                onClick={async () => {
                  try {
                    await removeParticipant({ data: { id: person.id } });
                    toast.success(`${person.name} removed`);
                    queryClient.invalidateQueries({ queryKey: ["participants", quizId] });
                  } catch (e) {
                    toast.error(e instanceof Error ? e.message : "Could not remove");
                  }
                }}
              >
                <UserX className="size-4 text-destructive" />
              </Button>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
