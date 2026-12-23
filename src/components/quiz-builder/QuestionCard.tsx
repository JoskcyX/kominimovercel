import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Trash2 } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { deleteQuestion, updateQuestion } from "@/lib/quizzes.functions";
import type { QuestionType } from "@/lib/quiz";
import type { QuestionRow } from "@/lib/quiz-steps";

export function QuestionCard({
  question,
  index,
  quizId,
  onDirtyChange,
}: {
  question: QuestionRow;
  index: number;
  quizId: string;
  onDirtyChange: (id: string, dirty: boolean) => void;
}) {
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState(question);
  const [saving, setSaving] = useState(false);

  useEffect(() => setDraft(question), [question]);

  const dirty = JSON.stringify(draft) !== JSON.stringify(question);
  useEffect(() => onDirtyChange(question.id, dirty), [dirty, question.id, onDirtyChange]);
  useEffect(() => () => onDirtyChange(question.id, false), [question.id, onDirtyChange]);

  const refresh = () => queryClient.invalidateQueries({ queryKey: ["questions", quizId] });

  const save = async () => {
    if (!draft.prompt.trim()) {
      toast.error("Add the question text first");
      return;
    }
    if (!draft.correct_answer.trim()) {
      toast.error("Set the correct answer");
      return;
    }
    setSaving(true);
    try {
      const saved = {
        ...draft,
        prompt: draft.prompt.trim(),
        options: draft.type === "multiple_choice" ? draft.options : [],
        correct_answer: draft.correct_answer.trim(),
        time_limit: Math.min(300, Math.max(5, Math.round(draft.time_limit) || 20)),
      };
      await updateQuestion({
        data: {
          id: saved.id,
          type: saved.type,
          prompt: saved.prompt,
          options: saved.options,
          correct_answer: saved.correct_answer,
          time_limit: saved.time_limit,
        },
      });
      // Show exactly what was stored, so the card stops counting as unsaved.
      setDraft(saved);
      toast.success(`Question ${index + 1} saved`);
      await refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not save");
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    try {
      await deleteQuestion({ data: { id: question.id } });
      refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not delete");
    }
  };

  return (
    <div className="surface-card min-w-0 space-y-4 p-4 sm:p-5">
      <div className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-3 sm:flex">
        <span className="grid size-9 shrink-0 place-items-center rounded-full bg-primary font-display font-bold text-primary-foreground">
          {index + 1}
        </span>
        <Select
          value={draft.type}
          onValueChange={(value) =>
            setDraft({
              ...draft,
              type: value as QuestionType,
              correct_answer: "",
              options: value === "multiple_choice" ? ["", "", "", ""] : [],
            })
          }
        >
          <SelectTrigger className="h-11 w-full min-w-0 rounded-xl border-2 font-bold sm:w-48">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="multiple_choice">Multiple choice</SelectItem>
            <SelectItem value="true_false">True / False</SelectItem>
            <SelectItem value="short_answer">Short answer</SelectItem>
          </SelectContent>
        </Select>
        <div className="col-span-2 flex items-center justify-end gap-2 sm:ml-auto">
          <Label htmlFor={`t-${question.id}`} className="text-xs text-muted-foreground">
            Seconds
          </Label>
          <Input
            id={`t-${question.id}`}
            type="number"
            min={5}
            max={300}
            value={draft.time_limit}
            onChange={(event) => setDraft({ ...draft, time_limit: Number(event.target.value) })}
            className="h-10 w-20 rounded-xl border-2 text-center font-bold"
          />
          <Button variant="ghost" size="icon" onClick={remove} aria-label="Delete question">
            <Trash2 className="size-4 text-destructive" />
          </Button>
        </div>
      </div>

      <Textarea
        value={draft.prompt}
        onChange={(event) => setDraft({ ...draft, prompt: event.target.value })}
        placeholder="Type the question…"
        className="min-h-20 rounded-xl border-2 text-base"
      />

      {draft.type === "multiple_choice" && (
        <div className="grid gap-2 sm:grid-cols-2">
          {[0, 1, 2, 3].map((slot) => {
            const value = draft.options[slot] ?? "";
            const isCorrect = value.length > 0 && value === draft.correct_answer;
            return (
              <div key={slot} className="flex items-center gap-2">
                <Input
                  value={value}
                  onChange={(event) => {
                    const options = [0, 1, 2, 3].map((i) =>
                      i === slot ? event.target.value : (draft.options[i] ?? ""),
                    );
                    setDraft({ ...draft, options });
                  }}
                  placeholder={`Option ${slot + 1}`}
                  className="h-10 rounded-xl border-2"
                />
                <Button
                  type="button"
                  variant={isCorrect ? "default" : "outline"}
                  className="chunky h-10 shrink-0 rounded-xl border-2 px-3 text-xs font-bold"
                  onClick={() => setDraft({ ...draft, correct_answer: value })}
                >
                  {isCorrect ? "Correct" : "Mark"}
                </Button>
              </div>
            );
          })}
        </div>
      )}

      {draft.type === "true_false" && (
        <div className="flex gap-2">
          {["True", "False"].map((value) => (
            <Button
              key={value}
              type="button"
              variant={draft.correct_answer === value ? "default" : "outline"}
              onClick={() => setDraft({ ...draft, correct_answer: value })}
              className="chunky h-11 flex-1 rounded-xl border-2 font-bold"
            >
              {value}
            </Button>
          ))}
        </div>
      )}

      {draft.type === "short_answer" && (
        <div className="space-y-2">
          <Label htmlFor={`a-${question.id}`}>Accepted answer (case-insensitive)</Label>
          <Input
            id={`a-${question.id}`}
            value={draft.correct_answer}
            onChange={(event) => setDraft({ ...draft, correct_answer: event.target.value })}
            placeholder="e.g. Photosynthesis"
            className="h-10 rounded-xl border-2"
          />
        </div>
      )}

      <Button onClick={save} disabled={saving} className="chunky min-w-0 rounded-xl font-bold">
        {saving ? "Saving…" : "Save question"}
      </Button>
    </div>
  );
}
