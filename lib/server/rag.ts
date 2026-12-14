import type { ChunkRecord } from "./models";
import type { Answer, Citation } from "@/lib/types";

const STOPWORDS = new Set([
  "a", "an", "and", "are", "as", "at", "be", "by", "do", "does", "for", "from",
  "get", "how", "i", "in", "is", "it", "me", "my", "of", "on", "or", "that",
  "the", "their", "them", "there", "these", "they", "this", "to", "was", "we",
  "what", "when", "where", "which", "who", "why", "will", "with", "you", "your",
]);

export function tokenizeQuery(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9.%$-]+/g, " ")
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2 && !STOPWORDS.has(t));
}

export function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length === 0 || a.length !== b.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  if (normA === 0 || normB === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function matchesTerm(lowerDoc: string, term: string): boolean {
  const escaped = escapeRegExp(term);
  // Exact token boundary match (works with $, %, decimals, hyphens)
  const exactRe = new RegExp(`(?:^|[^a-z0-9])${escaped}(?:$|[^a-z0-9])`);
  if (exactRe.test(lowerDoc)) return true;

  // Allow prefix inflection matching (e.g., "terminate" -> "terminated") only for >= 5-char alphabetic terms
  if (term.length >= 5 && /^[a-z]+$/.test(term)) {
    const stem = term.endsWith("s") && term.length >= 6 ? term.slice(0, -1) : term;
    const prefixRe = new RegExp(`(?:^|[^a-z0-9])${escapeRegExp(stem)}`);
    return prefixRe.test(lowerDoc);
  }
  return false;
}

export function computeLexicalScore(query: string, docText: string): number {
  const terms = tokenizeQuery(query);
  if (terms.length === 0) return 0;

  const lower = docText.toLowerCase();
  let hits = 0;
  let weightedHits = 0;

  for (const term of terms) {
    if (matchesTerm(lower, term)) {
      hits++;
      // Boost numbers, percentages, and longer domain terms
      const weight = /\d/.test(term) || term.length >= 7 ? 1.5 : 1.0;
      weightedHits += weight;
    }
  }

  const maxWeight = terms.reduce((s, t) => s + (/\d/.test(t) || t.length >= 7 ? 1.5 : 1.0), 0);
  let score = maxWeight > 0 ? weightedHits / maxWeight : 0;

  // Bigram phrase bonus
  if (terms.length >= 2) {
    let bigramHits = 0;
    for (let i = 0; i < terms.length - 1; i++) {
      const bigramRe = new RegExp(
        `(?:^|[^a-z0-9])${escapeRegExp(terms[i])}\\s+${escapeRegExp(terms[i + 1])}(?:$|[^a-z0-9])`,
      );
      if (bigramRe.test(lower)) bigramHits++;
    }
    score += 0.25 * (bigramHits / (terms.length - 1));
  }

  // Require at least 1 hit
  if (hits === 0) return 0;
  return Math.min(1, score);
}

export function findBestTableRow(
  table: { head: string[]; rows: string[][] },
  query: string,
  answerHint = "",
): number {
  if (table.rows.length === 0) return 0;
  const combined = `${query} ${answerHint}`;
  let bestIdx = 0;
  let bestScore = -1;

  for (let i = 0; i < table.rows.length; i++) {
    const rowText = table.rows[i].join(" ");
    const score = computeLexicalScore(combined, rowText);
    if (score > bestScore) {
      bestScore = score;
      bestIdx = i;
    }
  }
  return bestIdx;
}

function buildTextCitationSlices(
  chunk: ChunkRecord,
  exactQuote?: string,
): { before?: string; passage: string; after?: string } {
  const baseBefore = chunk.before || "";
  const basePassage = chunk.passage;
  const baseAfter = chunk.after || "";

  if (!exactQuote || exactQuote.trim().length < 12) {
    return {
      before: baseBefore || undefined,
      passage: basePassage,
      after: baseAfter || undefined,
    };
  }

  const idx = basePassage.toLowerCase().indexOf(exactQuote.trim().toLowerCase());
  if (idx === -1) {
    return {
      before: baseBefore || undefined,
      passage: basePassage,
      after: baseAfter || undefined,
    };
  }

  const matchEnd = idx + exactQuote.trim().length;
  const pre = `${baseBefore}${basePassage.slice(0, idx)}`;
  const matched = basePassage.slice(idx, matchEnd);
  const post = `${basePassage.slice(matchEnd)}${baseAfter}`;

  return {
    before: pre || undefined,
    passage: matched,
    after: post || undefined,
  };
}

export function chunkToCitation(
  chunk: ChunkRecord,
  n: number,
  query: string,
  exactQuote?: string,
  hintRow?: number,
  answerText?: string,
): Citation {
  if (chunk.kind === "table" && chunk.table) {
    const validHint =
      typeof hintRow === "number" &&
      Number.isInteger(hintRow) &&
      hintRow >= 0 &&
      hintRow < chunk.table.rows.length
        ? hintRow
        : findBestTableRow(chunk.table, query, answerText);

    return {
      n,
      docId: String(chunk.documentId),
      docName: chunk.docName,
      version: chunk.version,
      page: chunk.page,
      kind: "table",
      passage: chunk.passage,
      table: {
        head: chunk.table.head,
        rows: chunk.table.rows,
        highlightRow: validHint,
      },
    };
  }

  const sliced = buildTextCitationSlices(chunk, exactQuote);
  return {
    n,
    docId: String(chunk.documentId),
    docName: chunk.docName,
    version: chunk.version,
    page: chunk.page,
    kind: "text",
    before: sliced.before,
    passage: sliced.passage,
    after: sliced.after,
  };
}

export type LlmSynthesisResult = {
  supported?: boolean;
  answer?: string;
  usedCitations?: Array<{
    chunkIndex?: number;
    exactQuote?: string;
    highlightRow?: number;
  }>;
};

export function parseLlmJson(raw: string): LlmSynthesisResult {
  const cleaned = raw
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
  try {
    return JSON.parse(cleaned) as LlmSynthesisResult;
  } catch {
    const firstBrace = cleaned.indexOf("{");
    const lastBrace = cleaned.lastIndexOf("}");
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      return JSON.parse(cleaned.slice(firstBrace, lastBrace + 1)) as LlmSynthesisResult;
    }
    throw new Error("Invalid JSON from LLM");
  }
}

export async function answerQuestionForUser(
  ownerId: string,
  question: string,
): Promise<Answer> {
  const { ragService } = await import("@/server/services/rag.service");
  return ragService.answerQuestionForUser(ownerId, question);
}
