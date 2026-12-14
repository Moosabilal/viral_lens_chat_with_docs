import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { loadEnvFiles } from "@/lib/server/env";

describe("env loader", () => {
  const originalCwd = process.cwd();
  const originalMongoUri = process.env.MONGODB_URI;
  let tmpDir: string | null = null;

  afterEach(() => {
    process.chdir(originalCwd);
    if (originalMongoUri === undefined) delete process.env.MONGODB_URI;
    else process.env.MONGODB_URI = originalMongoUri;
    if (tmpDir && fs.existsSync(tmpDir)) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
    tmpDir = null;
  });

  it("picks up newly saved MONGODB_URI from .env even if previously empty", () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "vl-env-test-"));
    process.chdir(tmpDir);

    fs.writeFileSync(path.join(tmpDir, ".env"), "MONGODB_URI=\n", "utf8");
    process.env.MONGODB_URI = "";
    loadEnvFiles({ force: true });
    expect(process.env.MONGODB_URI).toBe("");

    fs.writeFileSync(
      path.join(tmpDir, ".env"),
      "MONGODB_URI=mongodb://127.0.0.1:27017/virallens\n",
      "utf8",
    );
    loadEnvFiles({ force: true });
    expect(process.env.MONGODB_URI).toBe("mongodb://127.0.0.1:27017/virallens");
  });

  it("does not overwrite an already configured non-empty env variable", () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "vl-env-test-"));
    process.chdir(tmpDir);

    fs.writeFileSync(
      path.join(tmpDir, ".env"),
      "MONGODB_URI=mongodb://127.0.0.1:27017/from-file\n",
      "utf8",
    );
    process.env.MONGODB_URI = "mongodb://127.0.0.1:27017/from-shell";
    loadEnvFiles({ force: true });
    expect(process.env.MONGODB_URI).toBe("mongodb://127.0.0.1:27017/from-shell");
  });
});
