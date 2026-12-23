import { useCallback, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, Copy, PenLine, Plus, Sparkles } from "lucide-react";
import { toast } from "sonner";

import { BulkImport } from "@/components/BulkImport";
import { QuestionCard } from "@/components/quiz-builder/QuestionCard";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { aiPrompt } from "@/lib/quiz-ai-prompt";
import { isQuestionReady, type QuestionRow } from "@/lib/quiz-steps";
import { addBlankQuestion } from "@/lib/quizzes.functions";

export function QuestionsStep({
  quizId,
  questions,
  onNext,
  onDirtyChange,
  dirtyIds,
}: {
  quizId: string;
  questions: QuestionRow[];
  onNext: () => void;
  onDirtyChange: (id: string, dirty: boolean) => void;
  dirtyIds: ReadonlySet<string>;
}) {
  const queryClient = useQueryClient();
  const [mode, setMode] = useState<"manual" | "ai">("manual");
  const [selected, setSelected] = useState(0);
  const [topic, setTopic] = useState("");
  const [count, setCount] = useState(10);
  const active = Math.min(selected, Math.max(questions.length - 1, 0));

  const add = useMutation({
    mutationFn: () => addBlankQuestion({ data: { quizId } }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["questions", quizId] });
      setSelected(questions.length);
    },
    onError: (error) =>
      toast.error(error instanceof Error ? error.message : "Could not add question"),
  });

  const imported = useCallback(() => {
    setSelected(questions.length);
    setMode("manual");
  }, [questions.length]);

  const next = () => {
    if (!questions.length) return toast.error("Add at least one question first");
    const unsaved = questions.findIndex((q) => dirtyIds.has(q.id));
    const unfinished = questions.findIndex((q) => !isQuestionReady(q));
    const blocker = unsaved >= 0 ? unsaved : unfinished;
    if (blocker < 0) return onNext();
    setMode("manual");
    setSelected(blocker);
    toast.error(
      unsaved >= 0
        ? `Save question ${blocker + 1} first`
        : `Finish question ${blocker + 1}: add its text and correct answer, then save`,
    );
  };

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-2">
        <Button
          variant={mode === "manual" ? "default" : "outline"}
          aria-pressed={mode === "manual"}
          onClick={() => setMode("manual")}
          className="chunky h-12 rounded-xl border-2 font-bold"
        >
          <PenLine className="size-4" /> Write myself
        </Button>
        <Button
          variant={mode === "ai" ? "default" : "outline"}
          aria-pressed={mode === "ai"}
          onClick={() => setMode("ai")}
          className="chunky h-12 rounded-xl border-2 font-bold"
        >
          <Sparkles className="size-4" /> Use AI or paste
        </Button>
      </div>

      {/* Both panels stay mounted so switching never throws away what was typed. */}
      <div hidden={mode !== "ai"} className="space-y-4">
        <section className="surface-card space-y-3 p-4 sm:p-6">
          <h2 className="text-xl font-bold">1. Ask your AI assistant</h2>
          <p className="text-sm text-muted-foreground">
            Copy this request into ChatGPT, Claude, Gemini or similar, then paste its reply below.
          </p>
          <div className="grid gap-3 sm:grid-cols-[1fr_8rem]">
            <div className="space-y-1">
              <Label htmlFor="ai-topic">Topic</Label>
              <Input
                id="ai-topic"
                value={topic}
                onChange={(event) => setTopic(event.target.value)}
                placeholder="e.g. Photosynthesis, SS2 Biology"
                className="h-11 rounded-xl border-2"
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="ai-count">Questions</Label>
              <Input
                id="ai-count"
                type="number"
                min={1}
                max={50}
                value={count}
                onChange={(event) => setCount(Number(event.target.value))}
                className="h-11 rounded-xl border-2"
              />
            </div>
          </div>
          <Button
            variant="secondary"
            disabled={!topic.trim()}
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(
                  aiPrompt(topic, Math.min(50, Math.max(1, Math.round(count) || 10))),
                );
                toast.success("Copied. Paste it into your AI assistant");
              } catch {
                toast.error("Could not copy the request");
              }
            }}
            className="chunky rounded-xl font-bold"
          >
            <Copy className="size-4" /> Copy AI request
          </Button>
        </section>
        <BulkImport quizId={quizId} startIndex={questions.length} onImported={imported} />
      </div>

      <div hidden={mode !== "manual"} className="space-y-4">
        <div className="flex flex-wrap items-center gap-2" aria-label="Questions">
          {questions.map((question, index) => (
            <Button
              key={question.id}
              variant={index === active ? "default" : "outline"}
              aria-label={`Question ${index + 1}${isQuestionReady(question) ? "" : " (unfinished)"}`}
              onClick={() => setSelected(index)}
              className={`size-11 rounded-xl border-2 font-bold ${
                dirtyIds.has(question.id) || !isQuestionReady(question)
                  ? "border-dashed border-destructive"
                  : ""
              }`}
            >
              {index + 1}
            </Button>
          ))}
          <Button
            variant="secondary"
            disabled={add.isPending}
            onClick={() => add.mutate()}
            className="chunky h-11 rounded-xl font-bold"
          >
            <Plus className="size-4" /> Add question
          </Button>
        </div>
        {questions.map((question, index) => (
          <div key={question.id} hidden={index !== active}>
            <QuestionCard
              question={question}
              index={index}
              quizId={quizId}
              onDirtyChange={onDirtyChange}
            />
          </div>
        ))}
        {!questions.length && (
          <div className="surface-card p-8 text-center text-muted-foreground">
            No questions yet. Add one, or use AI.
          </div>
        )}
      </div>

      <div className="flex justify-end">
        <Button size="lg" onClick={next} className="chunky w-full rounded-xl font-bold sm:w-auto">
          Next: settings <ArrowRight className="size-4" />
        </Button>
      </div>
    </div>
  );
}
