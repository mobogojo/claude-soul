import { getDb, generateId } from "../memory/db.js";
import { embed, embeddingToBuffer } from "../memory/embeddings.js";

export type MemoryCategory =
  | "decision"
  | "preference"
  | "fact"
  | "episode"
  | "lesson"
  | "architecture"
  | "framework"
  | "general";

function tokenizeSimple(text: string): string[] {
  const stopwords = new Set(["a","an","the","is","are","was","were","to","of","in","for","on","with","at","by","from","and","but","or","if","this","that","it","its","i","we","you","he","she","they","be","been","have","has","do","does","did","not","so","as","up","out","about","what","which","who","when","where","how"]);
  return text.toLowerCase().replace(/[^\w\s]/g, " ").split(/\s+/).filter((w) => w.length > 1 && !stopwords.has(w));
}

function jaccardSimilarity(a: string[], b: string[]): number {
  const setA = new Set(a);
  const setB = new Set(b);
  const intersection = [...setA].filter((t) => setB.has(t)).length;
  const union = new Set([...setA, ...setB]).size;
  return union === 0 ? 0 : intersection / union;
}

export async function handleMemorySave(
  content: string,
  category: MemoryCategory = "general",
  project?: string,
): Promise<string> {
  const db = getDb();
  const normalized = content.trim();

  // 1. Exact duplicate check
  const exact = db
    .prepare(`SELECT id FROM memories WHERE content = ?`)
    .get(normalized) as { id: string } | undefined;
  if (exact) {
    return `Memory already exists (\`${exact.id}\`) — skipped duplicate:\n${normalized.slice(0, 100)}${normalized.length > 100 ? "..." : ""}`;
  }

  // 2. Near-duplicate check: Jaccard similarity > 0.85 against 100 most recent
  const tokens = tokenizeSimple(normalized);
  if (tokens.length > 0) {
    const recent = db
      .prepare(`SELECT id, content FROM memories WHERE archived = 0 ORDER BY created_at DESC LIMIT 100`)
      .all() as Array<{ id: string; content: string }>;
    for (const mem of recent) {
      if (jaccardSimilarity(tokens, tokenizeSimple(mem.content)) >= 0.85) {
        db.prepare(`UPDATE memories SET content = ?, updated_at = ? WHERE id = ?`).run(normalized, Date.now(), mem.id);
        return `Updated near-duplicate memory (\`${mem.id}\`):\n${normalized.slice(0, 100)}${normalized.length > 100 ? "..." : ""}`;
      }
    }
  }

  const now = Date.now();
  const id = generateId("mem");
  const embedding = await embed(normalized);
  const embeddingBuf = embedding ? embeddingToBuffer(embedding) : null;

  db.prepare(
    `INSERT INTO memories (id, content, category, project, created_at, updated_at, accessed_at, embedding)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(id, normalized, category, project ?? null, now, now, now, embeddingBuf);

  const projectStr = project ? ` [${project}]` : "";
  return `Saved memory \`${id}\`${projectStr} (${category}):\n${normalized.slice(0, 100)}${normalized.length > 100 ? "..." : ""}`;
}
