import fs from "node:fs";
import path from "node:path";
import dotenv from "dotenv";

function getEnvCandidatePaths(): string[] {
  const cwd = process.cwd();
  const cwdPaths = [".env.local", ".env"].map((f) => path.resolve(cwd, f));
  if (cwdPaths.some((p) => fs.existsSync(p))) {
    return cwdPaths;
  }

  // Fallback relative to lib/server/env.ts -> project root when launched from a different cwd
  const projectRoot = path.resolve(__dirname, "../..");
  return [".env.local", ".env"].map((f) => path.resolve(projectRoot, f));
}

/**
 * Loads non-empty values from `.env.local` and `.env` into `process.env`
 * without overwriting already-populated environment variables.
 * Empty values (`KEY=`) are skipped so editing `.env` later can populate them.
 */
export function loadEnvFiles(options?: { force?: boolean }): void {
  if (!options?.force && (process.env.VITEST || process.env.NODE_ENV === "test")) {
    return;
  }

  for (const filePath of getEnvCandidatePaths()) {
    if (!fs.existsSync(filePath)) continue;
    try {
      const raw = fs.readFileSync(filePath, "utf8");
      const parsed = dotenv.parse(raw);
      for (const [key, value] of Object.entries(parsed)) {
        const trimmed = value.trim();
        if (!trimmed) continue;
        if (!process.env[key]?.trim()) {
          process.env[key] = trimmed;
        }
      }
    } catch {
      // Ignore transient read errors while user is saving .env
    }
  }
}
