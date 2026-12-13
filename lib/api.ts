// The only file the UI uses to talk to a backend.
// Swap these mocks for fetch() calls to the Express API (cookies / bearer token, per-user scoping on the server).

import { answerFor, type Answer, type Doc } from "./mock";

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** POST /api/chat  → { text, citations[] } | { noAnswer: true, closest? } */
export async function askQuestion(question: string): Promise<Answer> {
  await wait(900);
  return answerFor(question);
}

/** POST /api/documents (multipart). Optionally pass replaces=<docId> to upload a new version. */
export async function uploadDocument(file: File, replaces?: Doc): Promise<Doc> {
  await wait(300);
  return {
    id: crypto.randomUUID(),
    name: file.name,
    version: replaces ? replaces.version + 1 : 1,
    pages: Math.max(1, Math.round(file.size / 3200)),
    tables: Math.round(file.size / 60000),
    status: "processing",
    updated: "Just now",
  };
}

/** DELETE /api/documents/:id — must remove the file, text chunks and embeddings. */
export async function deleteDocument(_id: string): Promise<void> {
  await wait(500);
}
