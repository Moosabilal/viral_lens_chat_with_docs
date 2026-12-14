import type { ParsedDocument } from "./parser";
import { containsInstructionLikeText } from "./security";

export type BuiltChunk = {
  page: number;
  chunkIndex: number;
  kind: "text" | "table";
  before?: string;
  passage: string;
  after?: string;
  table?: {
    head: string[];
    rows: string[][];
    caption: string;
  };
  searchableText: string;
  flaggedInstruction: boolean;
};

const TARGET_CHUNK_CHARS = 950;
const OVERLAP_CHARS = 160;
const CONTEXT_WINDOW_CHARS = 180;

function splitIntoChunksWithContext(pageText: string): Array<{
  before: string;
  passage: string;
  after: string;
}> {
  const clean = pageText.replace(/\s+/g, " ").trim();
  if (!clean) return [];
  if (clean.length <= TARGET_CHUNK_CHARS) {
    return [{ before: "", passage: clean, after: "" }];
  }

  const slices: Array<{ start: number; end: number }> = [];
  let start = 0;

  while (start < clean.length) {
    let end = Math.min(start + TARGET_CHUNK_CHARS, clean.length);
    if (end < clean.length) {
      // Try to snap to a sentence boundary near the target end
      const windowStart = Math.max(start + Math.floor(TARGET_CHUNK_CHARS * 0.6), start);
      const sub = clean.slice(windowStart, end + 80);
      const match = sub.match(/.*[.!?]\s/);
      if (match && match[0].length > 20) {
        end = windowStart + match[0].length;
      } else {
        const lastSpace = clean.lastIndexOf(" ", end);
        if (lastSpace > start + 100) end = lastSpace;
      }
    }

    slices.push({ start, end });
    if (end >= clean.length) break;
    start = Math.max(end - OVERLAP_CHARS, start + 1);
    const nextSpace = clean.indexOf(" ", start);
    if (nextSpace !== -1 && nextSpace < end) {
      start = nextSpace + 1;
    }
  }

  return slices.map(({ start: s, end: e }) => {
    const beforeStart = Math.max(0, s - CONTEXT_WINDOW_CHARS);
    const afterEnd = Math.min(clean.length, e + CONTEXT_WINDOW_CHARS);
    const beforeRaw = clean.slice(beforeStart, s);
    const afterRaw = clean.slice(e, afterEnd);

    return {
      before: beforeStart > 0 ? `…${beforeRaw}` : beforeRaw,
      passage: clean.slice(s, e).trim(),
      after: afterEnd < clean.length ? `${afterRaw}…` : afterRaw,
    };
  });
}

export function buildDocumentChunks(parsed: ParsedDocument): BuiltChunk[] {
  const chunks: BuiltChunk[] = [];
  let chunkIndex = 0;

  for (const page of parsed.pages) {
    const textParts = splitIntoChunksWithContext(page.text);
    for (const part of textParts) {
      const flagged = containsInstructionLikeText(part.passage);
      chunks.push({
        page: page.page,
        chunkIndex: chunkIndex++,
        kind: "text",
        before: part.before,
        passage: part.passage,
        after: part.after,
        searchableText: part.passage,
        flaggedInstruction: flagged,
      });
    }

    for (const table of page.tables) {
      const headerLine = table.head.join(" | ");
      const rowLines = table.rows.map((r) =>
        r.map((cell, idx) => `${table.head[idx] || `Col ${idx + 1}`}: ${cell}`).join(" | "),
      );
      const searchable = [table.caption, headerLine, ...rowLines].filter(Boolean).join("\n");
      const flagged = containsInstructionLikeText(searchable);

      chunks.push({
        page: page.page,
        chunkIndex: chunkIndex++,
        kind: "table",
        passage: table.caption,
        table: {
          head: table.head,
          rows: table.rows,
          caption: table.caption,
        },
        searchableText: searchable,
        flaggedInstruction: flagged,
      });
    }
  }

  return chunks;
}
