#!/usr/bin/env node

// Lightweight indexer for Stop hook — only indexes new journals and lessons.
// Runs as fire-and-forget: when invoked as a hook it immediately spawns a
// detached background worker and exits, so Claude Code is never blocked on
// Ollama embed calls. The worker does the actual indexing.

import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { getDb, generateId, closeDb } from "../memory/db.js";
import { embed, embeddingToBuffer } from "../memory/embeddings.js";

// If not running as the background worker, spawn ourselves detached and exit.
if (!process.env.SOUL_INDEX_WORKER) {
  spawn(process.execPath, [fileURLToPath(import.meta.url)], {
    detached: true,
    stdio: "ignore",
    windowsHide: true,
    env: { ...process.env, SOUL_INDEX_WORKER: "1" },
  }).unref();
  process.exit(0);
}

const HOME = os.homedir();
const DEBUG_LOG = path.join(HOME, ".soul", "data", "index-debug.log");
const debug = (msg: string) => {
  const line = `[${new Date().toISOString()}] [index-new] ${msg}\n`;
  try { fs.appendFileSync(DEBUG_LOG, line); } catch { /* non-fatal */ }
};

async function indexNewJournals(): Promise<number> {
  const dir = path.join(HOME, ".soul", "journals");
  if (!fs.existsSync(dir)) return 0;

  const db = getDb();
  const files = fs.readdirSync(dir).filter((f) => f.endsWith(".md"));

  type PendingEntry = { entryContent: string; project: string | null; sessionId: string | null; created: number };
  const pending: PendingEntry[] = [];

  for (const file of files) {
    const filePath = path.join(dir, file);
    const content = fs.readFileSync(filePath, "utf-8").trim();
    if (!content) continue;

    const entries = content.split(/^## /m).filter((e) => e.trim().length > 20);

    for (const entry of entries) {
      const entryContent = `## ${entry}`.trim();

      // Parse header: ## HH:MM — project [session8]
      const headerMatch = entry.match(/^(\d{2}):(\d{2})\s*[—-]\s*(\S+?)(?:\s+\[([^\]]+)\])?/);
      const project = headerMatch?.[3] ?? null;
      const sessionId = headerMatch?.[4] ?? null;

      // Dedup: prefer session_id key; fall back to exact content match
      if (sessionId) {
        const existing = db
          .prepare(`SELECT id FROM journal_entries WHERE session_id = ? LIMIT 1`)
          .get(sessionId) as { id: string } | undefined;
        if (existing) continue;
      } else {
        const existing = db
          .prepare(`SELECT id FROM journal_entries WHERE content = ? LIMIT 1`)
          .get(entryContent) as { id: string } | undefined;
        if (existing) continue;
      }

      // Reconstruct timestamp with time-of-day from the ## HH:MM header
      const dateMatch = file.match(/(\d{4}-\d{2}-\d{2})/);
      let created: number;
      if (dateMatch && headerMatch) {
        created = new Date(`${dateMatch[1]}T${headerMatch[1]}:${headerMatch[2]}:00`).getTime();
      } else if (dateMatch) {
        created = new Date(dateMatch[1]).getTime();
      } else {
        created = Date.now();
      }

      pending.push({ entryContent, project, sessionId, created });
    }
  }

  if (pending.length === 0) return 0;

  debug(`embedding ${pending.length} journal entries in parallel...`);
  const embeddings = await Promise.all(
    pending.map((p) => embed(p.entryContent.slice(0, 2000))),
  );

  for (let i = 0; i < pending.length; i++) {
    const { entryContent, project, sessionId, created } = pending[i];
    db.prepare(
      `INSERT INTO journal_entries (id, session_id, project, content, created_at, embedding)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).run(
      generateId("jrn"),
      sessionId,
      project,
      entryContent,
      created,
      embeddings[i] ? embeddingToBuffer(embeddings[i]!) : null,
    );
  }

  return pending.length;
}

async function indexNewLessons(): Promise<number> {
  const lessonsPath = path.join(HOME, ".soul", "data", "lessons.json");
  if (!fs.existsSync(lessonsPath)) return 0;

  const db = getDb();
  const data = JSON.parse(fs.readFileSync(lessonsPath, "utf-8")) as Array<{
    id: string;
    lesson: string;
    context: string;
    confidence: number;
    category?: string;
    project?: string;
  }>;

  type PendingLesson = { id: string; content: string; category: string; project: string | null };
  const pending: PendingLesson[] = [];

  for (const lesson of data) {
    const content = `${lesson.lesson}\nContext: ${lesson.context}`;

    const existing = db
      .prepare(`SELECT id FROM memories WHERE source_file = ?`)
      .get(`lesson:${lesson.id}`) as { id: string } | undefined;
    if (existing) continue;

    pending.push({
      id: lesson.id,
      content,
      category: lesson.category ?? "lesson",
      project: lesson.project ?? null,
    });
  }

  if (pending.length === 0) return 0;

  debug(`embedding ${pending.length} lessons in parallel...`);
  const embeddings = await Promise.all(pending.map((p) => embed(p.content)));

  const now = Date.now();
  for (let i = 0; i < pending.length; i++) {
    const { id, content, category, project } = pending[i];
    db.prepare(
      `INSERT INTO memories (id, content, category, project, source_file, created_at, updated_at, accessed_at, embedding)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      generateId("les"),
      content,
      category,
      project,
      `lesson:${id}`,
      now,
      now,
      now,
      embeddings[i] ? embeddingToBuffer(embeddings[i]!) : null,
    );
  }

  return pending.length;
}

async function main() {
  const start = Date.now();
  debug("starting");

  const journals = await indexNewJournals();
  const lessons = await indexNewLessons();

  const elapsed = ((Date.now() - start) / 1000).toFixed(1);
  debug(`done in ${elapsed}s — ${journals} journal(s), ${lessons} lesson(s)`);

  if (journals + lessons > 0) {
    const logPath = path.join(HOME, ".soul", "data", "index-log.txt");
    const msg = `[${new Date().toISOString()}] Auto-indexed: ${journals} journal(s), ${lessons} lesson(s) in ${elapsed}s\n`;
    fs.appendFileSync(logPath, msg);
  }
}

main()
  .catch(() => {})
  .finally(() => {
    closeDb();
    process.exit(0);
  });
