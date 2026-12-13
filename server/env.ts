import fs from "node:fs";
import path from "node:path";
import dotenv from "dotenv";

export function loadEnvFiles(): void {
  for (const filename of [".env.local", ".env"]) {
    const filePath = path.resolve(process.cwd(), filename);
    if (fs.existsSync(filePath)) {
      dotenv.config({ path: filePath, quiet: true });
    }
  }
}

loadEnvFiles();
