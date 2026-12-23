import { describe, expect, it } from "vitest";
import { parseQuestions } from "./parse-questions";
import { isQuestionReady, resolveStep, type QuestionRow } from "./quiz-steps";
import { aiPrompt } from "./quiz-ai-prompt";

const question: QuestionRow = {
  id: "q1",
  order_index: 1,
  type: "multiple_choice",
  prompt: "2 + 2?",
  options: ["3", "4", "", ""],
  correct_answer: "4",
  time_limit: 20,
};

describe("quiz steps", () => {
  it("opens the screen that matches the quiz's progress", () => {
    expect(resolveStep(undefined, "draft")).toBe("questions");
    expect(resolveStep(undefined, "lobby")).toBe("share");
    expect(resolveStep(undefined, "ended")).toBe("results");
  });
  it("keeps the host on the live screen while the quiz runs", () => {
    expect(resolveStep("questions", "live")).toBe("play");
    expect(resolveStep("play", "ended")).toBe("results");
    expect(resolveStep("play", "draft")).toBe("share");
  });
  it("rejects questions students could not answer", () => {
    expect(isQuestionReady(question)).toBe(true);
    expect(isQuestionReady({ ...question, prompt: " " })).toBe(false);
    expect(isQuestionReady({ ...question, correct_answer: "5" })).toBe(false);
  });
  it("asks the AI for a format the importer understands", () => {
    const prompt = aiPrompt("Cells", 3);
    expect(prompt).toContain("3 quiz questions about: Cells");
    const example = prompt.slice(prompt.indexOf("1. "));
    expect(parseQuestions(example).map((q) => [q.type, q.correct_answer])).toEqual([
      ["multiple_choice", "Mars"],
      ["true_false", "True"],
    ]);
  });
});
