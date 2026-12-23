import type { QuestionType } from "./quiz";

/** The host's journey through a quiz: one screen per step. */
export const QUIZ_STEPS = ["questions", "settings", "share", "play", "results"] as const;
export type QuizStep = (typeof QUIZ_STEPS)[number];
export type QuizStatus = "draft" | "lobby" | "live" | "ended";

export type QuestionRow = {
  id: string;
  order_index: number;
  type: QuestionType;
  prompt: string;
  options: string[];
  correct_answer: string;
  time_limit: number;
};

/** A question students can actually answer: it has text and a correct answer they can pick. */
export function isQuestionReady(question: QuestionRow): boolean {
  if (!question.prompt.trim() || !question.correct_answer.trim()) return false;
  return question.type !== "multiple_choice" || question.options.includes(question.correct_answer);
}

/**
 * Which screen to show. A running quiz always shows the live screen; otherwise the step the host
 * asked for, falling back to the one that matches where the quiz has got to.
 */
export function resolveStep(requested: QuizStep | undefined, status: QuizStatus): QuizStep {
  if (status === "live") return "play";
  if (requested === "play") return status === "ended" ? "results" : "share";
  if (requested) return requested;
  if (status === "ended") return "results";
  return status === "lobby" ? "share" : "questions";
}
