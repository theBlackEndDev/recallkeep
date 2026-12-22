/**
 * Find sessions that ended without a summary, and summarize them.
 *
 *   bun run backfill-summaries [--dry-run]
 *
 * New facts get the session's own date, not today's. Recall and session-start injection rank by
 * date, so an October decision stamped today would outrank the one that replaced it.
 */
import { prisma } from "./client.js";
import { extractDecisions } from "./decisions.js";
import { deriveProjectSlug } from "./slug.js";
import { summarize } from "./summarize.js";

const IDLE_MS = 60 * 60 * 1000; // a session quiet for this long is not mid-conversation
const WINDOW_MS = 90 * 24 * 60 * 60 * 1000;

function unsummarizedWhere(now: number) {
  return {
    channel: "pi",
    startedAt: { gte: new Date(now - WINDOW_MS) },
    summaries: { none: { scope: "SESSION" as const } },
    messages: { some: {}, none: { createdAt: { gte: new Date(now - IDLE_MS) } } },
  };
}

export function countUnsummarized(): Promise<number> {
  return prisma.session.count({ where: { ...unsummarizedWhere(Date.now()), endedAt: { not: null } } });
}

export async function backfillSummaries(dryRun = false): Promise<{ done: number; failed: number }> {
  const sessions = await prisma.session.findMany({ where: unsummarizedWhere(Date.now()), orderBy: { startedAt: "asc" } });
  let done = 0;
  let failed = 0;
  for (const session of sessions) {
    const meta = (session.metadata ?? {}) as { cwd?: string; project?: string };
    const project = meta.project ?? deriveProjectSlug(meta.cwd ?? null);
    const label = `${session.startedAt.toISOString().slice(0, 10)} ${project ?? "-"} ${session.id}`;
    if (dryRun) {
      console.log(label);
      continue;
    }
    const startedRun = new Date();
    const last = await prisma.message.findFirstOrThrow({ where: { sessionId: session.id }, orderBy: { createdAt: "desc" } });
    try {
      // Decisions first: the summary is what marks a session as done, so a failure here is retried next run.
      const decided = project
        ? await extractDecisions({ sessionId: session.id, project, minConfidence: 0.6, dedup: true })
        : undefined;
      const summary = await summarize({ scope: "SESSION", sessionId: session.id });
      await prisma.summary.update({ where: { id: summary.id }, data: { periodEnd: session.endedAt ?? last.createdAt } });
      done++;
      console.log(`${label}: ${summary.factIds.length} facts, ${decided?.totalExtracted ?? 0} decisions (${done + failed}/${sessions.length})`);
    } catch (err) {
      failed++;
      console.error(`${label}: FAILED`, err instanceof Error ? err.message : err);
    } finally {
      await prisma.memoryFact.updateMany({
        where: { sourceRef: session.id, source: "inferred", createdAt: { gte: startedRun } },
        data: { createdAt: last.createdAt },
      });
    }
  }
  return { done, failed };
}

if (import.meta.main) {
  console.log(await backfillSummaries(process.argv.includes("--dry-run")));
  await new Promise((r) => setTimeout(r, 5000)); // embeddings are written in the background
  process.exit(0);
}
