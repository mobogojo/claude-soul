/**
 * Memory tool tests.
 * Uses an in-memory SQLite DB via CLAUDE_SOUL_DB=:memory: so no real data is touched.
 * resetDb() is called between tests to get a clean schema each time.
 */
import { beforeEach, describe, it, expect } from "vitest";

// Point at :memory: before any import that calls getDb()
process.env.CLAUDE_SOUL_DB = ":memory:";

import { resetDb } from "../src/memory/db.js";
import { handleMemorySave } from "../src/tools/memory-save.js";
import { handleMemoryRecent } from "../src/tools/memory-recent.js";
import { handleMemoryDelete, handleMemoryArchive } from "../src/tools/memory-delete.js";

beforeEach(() => {
  resetDb();
});

describe("memory_save — deduplication", () => {
  it("saves a new memory and returns its id", async () => {
    const result = await handleMemorySave("The sky is blue", "fact");
    expect(result).toMatch(/^Saved memory `mem-/);
    expect(result).toContain("The sky is blue");
  });

  it("skips an exact duplicate and returns the existing id", async () => {
    const first = await handleMemorySave("The sky is blue", "fact");
    const id = first.match(/`(mem-[^`]+)`/)?.[1];

    const second = await handleMemorySave("The sky is blue", "fact");
    expect(second).toContain("already exists");
    expect(second).toContain(id!);
  });

  it("updates a near-duplicate (Jaccard >= 0.85)", async () => {
    // 6 shared tokens, union 7 → Jaccard = 6/7 ≈ 0.857
    await handleMemorySave("deployment always uses node server start", "fact");
    const result = await handleMemorySave("deployment always uses node server start command", "fact");
    expect(result).toMatch(/Updated near-duplicate memory/);
  });

  it("saves genuinely different content as a new memory", async () => {
    await handleMemorySave("The sky is blue", "fact");
    const result = await handleMemorySave("The ocean is salty", "fact");
    expect(result).toMatch(/^Saved memory `mem-/);
  });
});

describe("memory_recent — IDs in output", () => {
  it("includes the memory id in each result line", async () => {
    await handleMemorySave("Test memory for recent", "fact");
    const result = await handleMemoryRecent(7);
    expect(result).toMatch(/`mem-[^`]+`/);
  });
});

describe("memory_delete", () => {
  it("deletes a memory by id", async () => {
    const saved = await handleMemorySave("To be deleted", "fact");
    const id = saved.match(/`(mem-[^`]+)`/)?.[1]!;

    const deleted = await handleMemoryDelete(id);
    expect(deleted).toContain(`Deleted memory \`${id}\``);

    const recent = await handleMemoryRecent(7);
    expect(recent).not.toContain(id);
  });

  it("returns not-found for a missing id", async () => {
    const result = await handleMemoryDelete("mem-0000-xxxx");
    expect(result).toContain("No memory or journal entry found");
  });
});

describe("memory_archive", () => {
  it("archives a memory so it no longer appears in recent results", async () => {
    const saved = await handleMemorySave("To be archived", "fact");
    const id = saved.match(/`(mem-[^`]+)`/)?.[1]!;

    const archived = await handleMemoryArchive(id);
    expect(archived).toContain(`Archived \`${id}\``);

    const recent = await handleMemoryRecent(7);
    expect(recent).not.toContain(id);
  });

  it("returns not-found for a missing id", async () => {
    const result = await handleMemoryArchive("mem-0000-xxxx");
    expect(result).toContain("No memory found");
  });
});
