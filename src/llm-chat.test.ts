import { expect, test } from "bun:test";
import { parseAgyResult } from "./agy.js";
import { parseJsonReply } from "./llm.js";
import { buildTranscript } from "./transcript.js";

test("parseJsonReply accepts a code fence and rejects prose", () => {
  expect(parseJsonReply('```json\n{"summary":"a {b} c"}\n```')).toEqual({ summary: "a {b} c" });
  expect(() => parseJsonReply("I cannot do that.")).toThrow();
});

test("parseAgyResult returns the last result event and ignores other lines", () => {
  const out = 'warning: x\n{"event":"init"}\n{"event":"result","result":{"status":"SUCCESS","response":"ok"}}\n';
  expect(parseAgyResult(out)?.response).toBe("ok");
  expect(parseAgyResult("error: not logged in")).toBeUndefined();
});

test("buildTranscript drops tool traffic", () => {
  const text = buildTranscript([
    { role: "user", content: "hi" },
    { role: "assistant", content: "→ bash(ls)", toolName: "bash" },
    { role: "tool", content: "file listing" },
    { role: "assistant", content: "done" },
  ]);
  expect(text).toBe("[user]: hi\n[assistant]: done\n");
});

test("buildTranscript keeps the start and the end of a long session", () => {
  const text = buildTranscript([{ role: "user", content: `START${"x".repeat(1000)}END` }], 200);
  expect(text).toContain("START");
  expect(text).toContain("END");
  expect(text.length).toBeLessThan(260);
});
