import { Check } from "lucide-react";
import type { QuizStep } from "@/lib/quiz-steps";

const LABELS: Record<QuizStep, string> = {
  questions: "Questions",
  settings: "Settings",
  share: "Lobby",
  play: "Live",
  results: "Results",
};

export function StepNav({
  steps,
  current,
  enabled,
  onSelect,
}: {
  steps: readonly QuizStep[];
  current: QuizStep;
  enabled: (step: QuizStep) => boolean;
  onSelect: (step: QuizStep) => void;
}) {
  const at = steps.indexOf(current);
  return (
    <nav aria-label="Quiz steps">
      <ol className="flex justify-between gap-1">
        {steps.map((step, index) => (
          <li key={step} className="min-w-0 flex-1">
            <button
              type="button"
              disabled={!enabled(step)}
              aria-current={step === current ? "step" : undefined}
              onClick={() => onSelect(step)}
              className="flex w-full flex-col items-center gap-1 text-xs font-bold disabled:opacity-40 sm:text-sm"
            >
              <span
                className={`grid size-9 place-items-center rounded-full border-2 font-display ${
                  step === current
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-border bg-card"
                }`}
              >
                {index < at ? <Check className="size-4" /> : index + 1}
              </span>
              <span className="max-w-full truncate">{LABELS[step]}</span>
            </button>
          </li>
        ))}
      </ol>
    </nav>
  );
}
