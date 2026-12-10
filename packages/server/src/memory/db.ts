import path from "node:path";
import fs from "node:fs";
import os from "node:os";

let Database: any;
try {
  Database = (await import("better-sqlite3")).default;
} catch {
  Database = null;
}

const DEFAULT_DB_PATH = path.join(os.homedir(), ".soul", "data", "memory.db");

let _db: any = null;
let _unavailable = false;
// Resolved lazily so tests can set CLAUDE_SOUL_DB=:memory: before the first getDb() call.
let _dbPath: string | null = null;

function resolveDbPath(): string {
  if (_dbPath === null) {
    _dbPath = process.env.CLAUDE_SOUL_DB ?? DEFAULT_DB_PATH;
  }
  return _dbPath;
}

export function isDbAvailable(): boolean {
  return Database !== null;
}

export function getDb(): any {
  if (_db) return _db;
  if (_unavailable || !Database) {
    _unavailable = true;
    throw new Error(
      "Memory database unavailable — better-sqlite3 failed to load. " +
      "This is usually a native compilation issue. Memory features are disabled but everything else works. " +
      "Try: npm rebuild better-sqlite3"
    );
  }

  try {
    const dbPath = resolveDbPath();
    if (dbPath !== ":memory:") fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    _db = new Database(dbPath);

    _db.pragma("journal_mode = WAL");

    _db.exec(`
      CREATE TABLE IF NOT EXISTS memories (
        id TEXT PRIMARY KEY,
        content TEXT NOT NULL,
        category TEXT NOT NULL DEFAULT 'general',
        project TEXT,
        source_file TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        accessed_at INTEGER NOT NULL,
        access_count INTEGER NOT NULL DEFAULT 0,
        archived INTEGER NOT NULL DEFAULT 0,
        embedding BLOB
      );

      CREATE TABLE IF NOT EXISTS journal_entries (
        id TEXT PRIMARY KEY,
        session_id TEXT,
        project TEXT,
        content TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        embedding BLOB
      );

      CREATE TABLE IF NOT EXISTS search_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        query TEXT NOT NULL,
        results_count INTEGER NOT NULL,
        created_at INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_memories_category ON memories(category);
      CREATE INDEX IF NOT EXISTS idx_memories_project ON memories(project);
      CREATE INDEX IF NOT EXISTS idx_memories_created ON memories(created_at);
      CREATE INDEX IF NOT EXISTS idx_memories_archived ON memories(archived);
      CREATE INDEX IF NOT EXISTS idx_journal_created ON journal_entries(created_at);
      CREATE INDEX IF NOT EXISTS idx_journal_project ON journal_entries(project);
      CREATE INDEX IF NOT EXISTS idx_journal_session ON journal_entries(session_id);
    `);

    return _db;
  } catch (err) {
    _unavailable = true;
    throw new Error(`Memory database failed to initialize: ${err}`);
  }
}

export function generateId(prefix: string): string {
  const ts = Date.now();
  const rand = Math.random().toString(36).slice(2, 6);
  return `${prefix}-${ts}-${rand}`;
}

export function closeDb(): void {
  if (_db) {
    _db.close();
    _db = null;
  }
}

/** Reset the singleton — used by tests to get a fresh DB between cases. */
export function resetDb(): void {
  closeDb();
  _unavailable = false;
  _dbPath = null; // re-read CLAUDE_SOUL_DB on next getDb() call
}
