export type DocStatus = "processing" | "ready" | "superseded" | "failed";

export const INGEST_STAGES = [
  "Reading pages",
  "Extracting tables",
  "Embedding passages",
  "Ready",
] as const;

export type Doc = {
  id: string;
  name: string;
  version: number;
  pages: number;
  tables: number;
  status: DocStatus;
  ingestStage?: number;
  errorMessage?: string;
  /** Set when the ingest step found instruction-like text inside the document. */
  untrustedNotice?: string;
  updated: string;
  createdAt?: string;
  lineageId?: string;
};

export type TableData = {
  head: string[];
  rows: string[][];
  highlightRow: number;
};

export type Citation = {
  n: number;
  docId: string;
  docName: string;
  version: number;
  page: number;
  kind: "text" | "table";
  before?: string;
  passage: string;
  after?: string;
  table?: TableData;
};

export type Answer =
  | { kind: "grounded"; text: string; citations: Citation[] }
  | { kind: "no-answer"; text: string; closest?: Citation };

export type ChatMessage = {
  id: string;
  role: "user" | "assistant";
  text: string;
  answer?: Answer;
  createdAt?: string;
};

export type UserPublic = {
  id: string;
  name: string;
  email: string;
};
