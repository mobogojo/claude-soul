import { getDb } from "../memory/db.js";

export async function handleMemoryDelete(id: string): Promise<string> {
  const db = getDb();

  const mem = db.prepare(`DELETE FROM memories WHERE id = ?`).run(id);
  if (mem.changes > 0) return `Deleted memory \`${id}\`.`;

  const jrn = db.prepare(`DELETE FROM journal_entries WHERE id = ?`).run(id);
  if (jrn.changes > 0) return `Deleted journal entry \`${id}\`.`;

  return `No memory or journal entry found with id \`${id}\`.`;
}

export async function handleMemoryArchive(id: string): Promise<string> {
  const db = getDb();

  const result = db
    .prepare(`UPDATE memories SET archived = 1, updated_at = ? WHERE id = ?`)
    .run(Date.now(), id);
  if (result.changes > 0) {
    return `Archived \`${id}\`. It will be excluded from search and recent results. Use memory_delete to remove it permanently.`;
  }

  const jrn = db.prepare(`SELECT id FROM journal_entries WHERE id = ?`).get(id);
  if (jrn) {
    return `\`${id}\` is a journal entry — journal entries cannot be archived, only deleted. Use memory_delete.`;
  }

  return `No memory found with id \`${id}\`.`;
}
