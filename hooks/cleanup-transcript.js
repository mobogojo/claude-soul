#!/usr/bin/env node
/**
 * Stop-hook wrapper for cleanup-transcript.py.
 * Claude Code runs hooks via bash on Windows, which eats backslashes in
 * unquoted C:\ paths. Other hooks already invoke node with quoted paths;
 * this file then launches Windows Python with a real Win32 script path.
 */
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";

const SCRIPT = join(homedir(), ".soul", "hooks", "cleanup-transcript.py");

// Resolve Python: env var > common install paths > PATH fallback
function findPython() {
  if (process.env.CLAUDE_SOUL_PYTHON) return process.env.CLAUDE_SOUL_PYTHON;
  if (process.platform === "win32") {
    const candidates = [
      "C:\\Python314\\python.exe",
      "C:\\Python313\\python.exe",
      "C:\\Python312\\python.exe",
      "C:\\Python311\\python.exe",
      "C:\\Python310\\python.exe",
    ];
    return candidates.find(existsSync) ?? "python";
  }
  // WSL / Linux / macOS: try the Windows Python via /mnt/c first, then PATH
  const wslCandidates = [
    "/mnt/c/Python314/python.exe",
    "/mnt/c/Python313/python.exe",
    "/mnt/c/Python312/python.exe",
  ];
  return wslCandidates.find(existsSync) ?? "python3";
}

const py = findPython();

const result = spawnSync(py, [SCRIPT, ...process.argv.slice(2)], {
  stdio: "inherit",
  timeout: 110_000,
  windowsHide: true,
});

if (result.error) {
  console.error(`cleanup-transcript: ${result.error.message}`);
  process.exit(0);
}
process.exit(result.status ?? 0);
