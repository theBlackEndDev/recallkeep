/**
 * agy.ts — run one prompt through the Antigravity CLI (`agy`), on the user's own login.
 *
 * agy is an agent with tools, and the prompts sent here contain past conversations, which can
 * hold text from web pages and files. `--sandbox` alone still lets the model run shell commands
 * (tested with agy 1.6.1), so DENY_ALL is what keeps a transcript from acting on this machine.
 *
 * The prompt goes over stdin, never argv: argv is visible to every local process.
 */
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";

const DENY_ALL = JSON.stringify({
  permissions: {
    deny: ["*", "command(*)", "read_file(*)", "write_file(*)", "read_url(*)", "mcp(*)"],
  },
});

const TIMEOUT_MS = 180_000;

function run(cmd: string, args: string[], cwd: string, stdin: string): Promise<{ code: number | null; out: string; err: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { cwd, timeout: TIMEOUT_MS, stdio: ["pipe", "pipe", "pipe"] });
    let out = "";
    let err = "";
    child.stdout.setEncoding("utf8").on("data", (d) => (out += d));
    child.stderr.setEncoding("utf8").on("data", (d) => (err += d));
    child.on("error", reject);
    child.on("close", (code) => resolve({ code, out, err }));
    child.stdin.on("error", () => {}); // agy exiting early surfaces through `close`
    child.stdin.end(stdin);
  });
}

/** The final `result` event of an agy stream-json run, or undefined when there is none. */
export function parseAgyResult(stdout: string): { conversation_id?: string; status?: string; response?: string; error?: string } | undefined {
  for (const line of stdout.trim().split("\n").reverse()) {
    try {
      const event = JSON.parse(line);
      if (event.event === "result") return event.result;
    } catch {
      // not an event line
    }
  }
  return undefined;
}

export async function runAgy(model: string, prompt: string): Promise<string> {
  const bin = process.env.RECALLKEEP_AGY_PATH || "agy";
  const cwd = await mkdtemp(join(tmpdir(), "recallkeep-agy-"));
  try {
    const { code, out, err } = await run(
      bin,
      [
        "--model", model,
        "--sandbox",
        "--disable-slash-commands",
        "--settings", DENY_ALL,
        "--input-format", "stream-json",
        "--output-format", "stream-json",
        "-p", "",
      ],
      cwd,
      JSON.stringify({ event: "user", message: { role: "user", content: prompt } }) + "\n",
    );
    const result = parseAgyResult(out);
    // agy saves every conversation; without this, a second copy of each transcript piles up in ~/.gemini.
    if (result?.conversation_id) {
      await run(bin, ["conversations", "clean", "--yes", result.conversation_id], homedir(), "").catch(() => {});
    }
    if (result?.status !== "SUCCESS" || !result.response) {
      throw new Error(`agy failed (exit ${code}): ${result?.error || err.trim().slice(0, 300) || "no response"}`);
    }
    return result.response;
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}
