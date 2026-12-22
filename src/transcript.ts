/** Conversation text for the summary and decision prompts. */

// ~75K tokens. Covers all but the longest sessions once tool traffic is dropped.
export const CONVO_CAP = Number(process.env.RECALLKEEP_CONVO_CAP ?? 300_000);

export interface TranscriptMessage {
  role: string;
  content: string;
  toolName?: string | null;
}

/**
 * What the user and assistant said, without tool calls or tool output.
 *
 * Over `cap`, the middle is dropped: the start says what the session was for, and the end holds
 * most of the decisions, so the end gets three quarters of the budget.
 */
export function buildTranscript(messages: TranscriptMessage[], cap = CONVO_CAP): string {
  const text = messages
    .filter((m) => m.role !== "tool" && !m.toolName)
    .map((m) => `[${m.role}]: ${m.content}\n`)
    .join("");
  if (text.length <= cap) return text;
  const head = Math.floor(cap / 4);
  return `${text.slice(0, head)}\n[...middle of the conversation removed...]\n${text.slice(text.length - (cap - head))}`;
}
