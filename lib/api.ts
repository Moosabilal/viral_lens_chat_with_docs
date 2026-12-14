import type { Answer, ChatMessage, Doc, UserPublic } from "./types";

export class ApiError extends Error {
  status: number;
  code: string;

  constructor(message: string, status: number, code = "API_ERROR") {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    credentials: "include",
  });

  const data = (await res.json().catch(() => ({}))) as {
    error?: string;
    code?: string;
  } & T;

  if (!res.ok) {
    throw new ApiError(
      data.error || `Request failed (${res.status})`,
      res.status,
      data.code,
    );
  }

  return data;
}

/* ---------- Auth ---------- */

export async function signup(params: {
  name: string;
  email: string;
  password: string;
}): Promise<UserPublic> {
  const res = await requestJson<{ user: UserPublic }>("/api/auth/signup", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
  });
  return res.user;
}

export async function login(params: {
  email: string;
  password: string;
}): Promise<UserPublic> {
  const res = await requestJson<{ user: UserPublic }>("/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
  });
  return res.user;
}

export async function logout(): Promise<void> {
  await requestJson<{ ok: boolean }>("/api/auth/logout", {
    method: "POST",
  });
}

export async function getMe(): Promise<UserPublic> {
  const res = await requestJson<{ user: UserPublic }>("/api/auth/me");
  return res.user;
}

/* ---------- Documents ---------- */

export async function listDocuments(): Promise<Doc[]> {
  const res = await requestJson<{ documents: Doc[] }>("/api/documents");
  return res.documents;
}

export async function getDocument(id: string): Promise<Doc> {
  const res = await requestJson<{ document: Doc }>(
    `/api/documents/${encodeURIComponent(id)}`,
  );
  return res.document;
}

/** POST /api/documents (multipart). Optionally pass replaces=<docId> to upload a new version. */
export async function uploadDocument(file: File, replaces?: Doc): Promise<Doc> {
  const form = new FormData();
  form.append("file", file);
  if (replaces) {
    form.append("replaces", replaces.id);
  }

  const res = await requestJson<{ document: Doc }>("/api/documents", {
    method: "POST",
    body: form,
  });
  return res.document;
}

/** DELETE /api/documents/:id — permanently removes the file, text chunks and embeddings. */
export async function deleteDocument(id: string): Promise<void> {
  await requestJson<{ ok: boolean }>(
    `/api/documents/${encodeURIComponent(id)}`,
    { method: "DELETE" },
  );
}

/* ---------- Chat ---------- */

export async function listMessages(): Promise<ChatMessage[]> {
  const res = await requestJson<{ messages: ChatMessage[] }>("/api/chat");
  return res.messages;
}

/** POST /api/chat → { answer, userMessage, assistantMessage } */
export async function askQuestion(question: string): Promise<Answer> {
  const res = await requestJson<{ answer: Answer }>("/api/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ question }),
  });
  return res.answer;
}

export async function clearMessages(): Promise<void> {
  await requestJson<{ ok: boolean }>("/api/chat", {
    method: "DELETE",
  });
}
