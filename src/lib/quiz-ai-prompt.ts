/** A prompt for any AI assistant whose reply pastes straight into the question importer. */
export function aiPrompt(topic: string, count: number): string {
  return `Write ${count} quiz questions about: ${topic.trim() || "[your topic]"}

Reply with only the questions, as plain text in exactly this format. Use multiple choice with four options, or True/False. Number every question and end each one with an "Answer:" line.

1. Which planet is known as the Red Planet?
A. Venus
B. Mars
C. Jupiter
D. Saturn
Answer: B

2. Water boils at 100 degrees Celsius at sea level.
Answer: True`;
}
