import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import type { QuestionRow } from "@/lib/quiz-steps";
import { quizAction, setQuizTimeLimit } from "@/lib/quizzes.functions";

export function SettingsStep({
  quizId,
  questions,
  revealAnswers,
  onBack,
  onNext,
}: {
  quizId: string;
  questions: QuestionRow[];
  revealAnswers: boolean;
  onBack: () => void;
  onNext: () => void;
}) {
  const queryClient = useQueryClient();
  const times = new Set(questions.map((q) => q.time_limit));
  const [seconds, setSeconds] = useState(times.size === 1 ? String([...times][0]) : "");
  const [reveal, setReveal] = useState(revealAnswers);
  const [saving, setSaving] = useState(false);

  const saveAndContinue = async () => {
    const value = Number(seconds);
    // Left blank, each question keeps its own time.
    if (seconds && !(Number.isInteger(value) && value >= 5 && value <= 300)) {
      toast.error("Seconds per question must be between 5 and 300");
      return;
    }
    setSaving(true);
    try {
      if (seconds && !(times.size === 1 && times.has(value))) {
        await setQuizTimeLimit({ data: { quizId, timeLimit: value } });
        await queryClient.invalidateQueries({ queryKey: ["questions", quizId] });
      }
      if (reveal !== revealAnswers) {
        await quizAction({ data: { quizId, action: reveal ? "reveal_on" : "reveal_off" } });
        await queryClient.invalidateQueries({ queryKey: ["quiz", quizId] });
      }
      onNext();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not save the settings");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      <section className="surface-card space-y-6 p-4 sm:p-6">
        <h2 className="text-2xl font-bold">How should the quiz run?</h2>
        <div className="space-y-2">
          <Label htmlFor="seconds">Seconds per question</Label>
          <Input
            id="seconds"
            type="number"
            min={5}
            max={300}
            value={seconds}
            placeholder="Mixed"
            onChange={(event) => setSeconds(event.target.value)}
            className="h-11 w-32 rounded-xl border-2"
          />
          <p className="text-sm text-muted-foreground">
            {times.size > 1
              ? "Your questions have different times. Leave this blank to keep them."
              : "Applies to every question."}
          </p>
        </div>
        <div className="flex items-center justify-between gap-4">
          <div>
            <Label htmlFor="reveal">Reveal answers</Label>
            <p className="text-sm text-muted-foreground">
              Students see whether they were right after each question.
            </p>
          </div>
          <Switch id="reveal" checked={reveal} onCheckedChange={setReveal} />
        </div>
      </section>
      <div className="flex justify-between gap-2">
        <Button variant="outline" onClick={onBack} className="chunky rounded-xl border-2 font-bold">
          <ArrowLeft className="size-4" /> Back
        </Button>
        <Button
          size="lg"
          disabled={saving}
          onClick={saveAndContinue}
          className="chunky rounded-xl font-bold"
        >
          {saving ? "Saving…" : "Next: share"} <ArrowRight className="size-4" />
        </Button>
      </div>
    </div>
  );
}
