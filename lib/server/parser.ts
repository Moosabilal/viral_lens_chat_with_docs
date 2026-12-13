import mammoth from "mammoth";
import { AppError } from "./errors";

export type ExtractedTable = {
  caption: string;
  head: string[];
  rows: string[][];
};

export type ParsedPage = {
  page: number;
  text: string;
  tables: ExtractedTable[];
};

export type ParsedDocument = {
  pages: ParsedPage[];
  pageCount: number;
  tableCount: number;
};

function cleanCell(raw: string): string {
  return raw
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeTableGrid(grid: string[][], fallbackCaption: string): ExtractedTable | null {
  const cleanedRows = grid
    .map((row) => row.map((cell) => String(cell ?? "").replace(/\s+/g, " ").trim()))
    .filter((row) => row.some((c) => c.length > 0));

  if (cleanedRows.length < 2) return null;
  const colCount = Math.max(...cleanedRows.map((r) => r.length));
  if (colCount < 2) return null;

  const padded = cleanedRows.map((r) => {
    const copy = [...r];
    while (copy.length < colCount) copy.push("");
    return copy.slice(0, colCount);
  });

  const head = padded[0];
  const rows = padded.slice(1);
  if (rows.length === 0) return null;

  return {
    caption: fallbackCaption,
    head,
    rows,
  };
}

function parseCsvRecords(raw: string): string[][] {
  const records: string[][] = [];
  let row: string[] = [];
  let current = "";
  let inQuotes = false;

  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (inQuotes) {
      if (ch === '"') {
        if (i + 1 < raw.length && raw[i + 1] === '"') {
          current += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        current += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(current.replace(/\s+/g, " ").trim());
      current = "";
    } else if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && raw[i + 1] === "\n") i++;
      row.push(current.replace(/\s+/g, " ").trim());
      current = "";
      if (row.some((c) => c.length > 0)) {
        records.push(row);
      }
      row = [];
    } else {
      current += ch;
    }
  }

  row.push(current.replace(/\s+/g, " ").trim());
  if (row.some((c) => c.length > 0)) {
    records.push(row);
  }
  return records;
}

export async function parseCsvBuffer(buffer: Buffer): Promise<ParsedDocument> {
  const raw = buffer.toString("utf-8").replace(/^\uFEFF/, "").replace(/\u0000/g, "").trim();
  if (!raw) {
    throw new AppError("The uploaded CSV file is empty.", 400, "EMPTY_DOCUMENT");
  }

  const records = parseCsvRecords(raw);
  if (records.length < 2 || Math.max(...records.map((r) => r.length)) < 2) {
    return parseTxtBuffer(buffer);
  }

  const head = records[0];
  const dataRows = records.slice(1);
  const rowsPerPage = 50;
  const pages: ParsedPage[] = [];

  for (let i = 0; i < dataRows.length; i += rowsPerPage) {
    const pageNum = Math.floor(i / rowsPerPage) + 1;
    const slice = dataRows.slice(i, i + rowsPerPage);
    const table = normalizeTableGrid(
      [head, ...slice],
      `CSV Table (Page ${pageNum})`,
    );
    const summaryText = slice
      .map((r) => r.map((c, idx) => `${head[idx] || `Col ${idx + 1}`}: ${c}`).join(" | "))
      .join("\n");

    pages.push({
      page: pageNum,
      text: summaryText,
      tables: table ? [table] : [],
    });
  }

  return {
    pages,
    pageCount: pages.length,
    tableCount: pages.reduce((sum, p) => sum + p.tables.length, 0),
  };
}

/** Extracts markdown pipe tables or tab/multi-space aligned tables from plain text. */
export function extractTextTables(text: string, pageNum: number): {
  tables: ExtractedTable[];
  prose: string;
} {
  const lines = text.split(/\r?\n/);
  const tables: ExtractedTable[] = [];
  const keptLines: string[] = [];

  let i = 0;
  let tableIdx = 0;
  while (i < lines.length) {
    const line = lines[i];

    // 1. Markdown pipe table
    if (
      line.includes("|") &&
      i + 1 < lines.length &&
      /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?\s*$/.test(lines[i + 1])
    ) {
      const splitPipe = (l: string) =>
        l
          .trim()
          .replace(/^\|/, "")
          .replace(/\|$/, "")
          .split("|")
          .map((c) => c.trim());

      const head = splitPipe(line);
      const rows: string[][] = [];
      let j = i + 2;
      while (j < lines.length && lines[j].includes("|") && lines[j].trim().length > 0) {
        rows.push(splitPipe(lines[j]));
        j++;
      }
      const prevLine = keptLines.length > 0 ? keptLines[keptLines.length - 1].trim() : "";
      const caption =
        prevLine && prevLine.length <= 120 && /^table\b/i.test(prevLine)
          ? prevLine
          : `Table ${++tableIdx} (Page ${pageNum})`;

      const normalized = normalizeTableGrid([head, ...rows], caption);
      if (normalized) {
        tables.push(normalized);
        i = j;
        continue;
      }
    }

    // 2. Tab-delimited or multi-space aligned table (3+ consecutive lines with >=2 columns)
    const splitColumns = (l: string): string[] | null => {
      if (!l.trim()) return null;
      if (l.includes("\t")) {
        const cols = l.split("\t").map((c) => c.trim());
        const nonEmpty = cols.filter(Boolean).length;
        return cols.length >= 2 && nonEmpty >= 1 ? cols : null;
      }
      const cols = l.trim().split(/\s{3,}/).map((c) => c.trim());
      return cols.length >= 2 ? cols : null;
    };

    const firstCols = splitColumns(line);
    if (firstCols) {
      const block: string[][] = [firstCols];
      let j = i + 1;
      while (j < lines.length) {
        const cols = splitColumns(lines[j]);
        if (!cols || Math.abs(cols.length - firstCols.length) > 1) break;
        block.push(cols);
        j++;
      }
      if (block.length >= 3) {
        const prevLine = keptLines.length > 0 ? keptLines[keptLines.length - 1].trim() : "";
        const caption =
          prevLine && prevLine.length <= 120 && /^table\b/i.test(prevLine)
            ? prevLine
            : `Table ${++tableIdx} (Page ${pageNum})`;
        const normalized = normalizeTableGrid(block, caption);
        if (normalized) {
          tables.push(normalized);
          i = j;
          continue;
        }
      }
    }

    keptLines.push(line);
    i++;
  }

  return {
    tables,
    prose: keptLines.join("\n").replace(/\n{3,}/g, "\n\n").trim(),
  };
}

export async function parseTxtBuffer(buffer: Buffer): Promise<ParsedDocument> {
  const raw = buffer.toString("utf-8").replace(/^\uFEFF/, "").replace(/\u0000/g, "").trim();
  if (!raw) {
    throw new AppError("The uploaded text file is empty.", 400, "EMPTY_DOCUMENT");
  }

  const rawSegments = raw.includes("\f")
    ? raw.split("\f").map((s) => s.trim()).filter(Boolean)
    : splitTextIntoPages(raw, 3000);

  const pages: ParsedPage[] = rawSegments.map((seg, idx) => {
    const pageNum = idx + 1;
    const { tables, prose } = extractTextTables(seg, pageNum);
    return {
      page: pageNum,
      text: prose || seg,
      tables,
    };
  });

  return {
    pages,
    pageCount: pages.length,
    tableCount: pages.reduce((sum, p) => sum + p.tables.length, 0),
  };
}

function splitTextIntoPages(text: string, charsPerPage: number): string[] {
  if (text.length <= charsPerPage) return [text];
  const paragraphs = text.split(/\n{2,}/);
  const pages: string[] = [];
  let current = "";

  for (const para of paragraphs) {
    if (current.length + para.length + 2 > charsPerPage && current.trim().length > 0) {
      pages.push(current.trim());
      current = para;
    } else {
      current = current ? `${current}\n\n${para}` : para;
    }
  }
  if (current.trim().length > 0) {
    pages.push(current.trim());
  }
  return pages.length > 0 ? pages : [text];
}

export async function parseDocxBuffer(buffer: Buffer): Promise<ParsedDocument> {
  const htmlResult = await mammoth.convertToHtml({ buffer });
  const html = htmlResult.value || "";
  const rawTextResult = await mammoth.extractRawText({ buffer });
  const rawText = (rawTextResult.value || "").trim();

  if (!rawText && !html.trim()) {
    throw new AppError("No extractable text found in DOCX file.", 400, "EMPTY_DOCUMENT");
  }

  // Extract tables in order and replace them with placeholders so we know context
  const tables: ExtractedTable[] = [];
  const tableRegex = /<table[\s\S]*?<\/table>/gi;
  let tableCounter = 0;

  const htmlWithoutTables = html.replace(tableRegex, (tableHtml) => {
    const rowMatches = tableHtml.match(/<tr[\s\S]*?<\/tr>/gi) || [];
    const grid: string[][] = [];
    for (const rowHtml of rowMatches) {
      const cellMatches = rowHtml.match(/<(?:th|td)[^>]*>[\s\S]*?<\/(?:th|td)>/gi) || [];
      const row = cellMatches.map(cleanCell);
      if (row.some((c) => c.length > 0)) grid.push(row);
    }
    const normalized = normalizeTableGrid(grid, `Table ${++tableCounter}`);
    if (normalized) {
      tables.push(normalized);
      return `\n\n[[TABLE_MARKER_${tables.length - 1}]]\n\n`;
    }
    const fallbackText = grid
      .map((r) => r.filter(Boolean).join(" — "))
      .filter(Boolean)
      .join("\n");
    return fallbackText ? `\n${fallbackText}\n` : "\n";
  });

  const plainWithMarkers = htmlWithoutTables
    .replace(/<\/(?:p|h[1-6]|li|div|blockquote)>/gi, "\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  const segments = splitTextIntoPages(plainWithMarkers || rawText, 2800);
  const pages: ParsedPage[] = segments.map((seg, idx) => {
    const pageNum = idx + 1;
    const pageTables: ExtractedTable[] = [];
    const cleanedText = seg
      .replace(/\[\[TABLE_MARKER_(\d+)\]\]/g, (_, idxStr) => {
        const t = tables[Number(idxStr)];
        if (t) {
          pageTables.push({ ...t, caption: `${t.caption} (Page ${pageNum})` });
        }
        return "";
      })
      .replace(/\n{3,}/g, "\n\n")
      .trim();

    return {
      page: pageNum,
      text: cleanedText,
      tables: pageTables,
    };
  });

  return {
    pages,
    pageCount: pages.length,
    tableCount: pages.reduce((sum, p) => sum + p.tables.length, 0),
  };
}

export async function parsePdfBuffer(buffer: Buffer): Promise<ParsedDocument> {
  const { PDFParse } = await import("pdf-parse");
  const parser = new PDFParse({ data: new Uint8Array(buffer) });
  try {
    const textResult = await parser.getText();
    let tablePages: Array<{ num: number; tables: string[][][] }> = [];
    try {
      const tableResult = await parser.getTable();
      tablePages = tableResult.pages || [];
    } catch {
      tablePages = [];
    }

    const totalPages = Math.max(textResult.total || 0, textResult.pages?.length || 0);
    if (totalPages === 0 || !textResult.text?.trim()) {
      throw new AppError(
        "No extractable text found in PDF. Scanned image-only PDFs without embedded text are not supported.",
        400,
        "EMPTY_DOCUMENT",
      );
    }

    const pages: ParsedPage[] = [];
    for (const pageObj of textResult.pages) {
      const pageNum = pageObj.num;
      const rawPageText = (pageObj.text || "").replace(/\u0000/g, "").trim();

      const extractedTables: ExtractedTable[] = [];
      const vectorPageTables = tablePages.find((tp) => tp.num === pageNum)?.tables || [];
      vectorPageTables.forEach((grid, idx) => {
        const normalized = normalizeTableGrid(grid, `Table ${idx + 1} (Page ${pageNum})`);
        if (normalized) extractedTables.push(normalized);
      });

      const { tables: textTables, prose } = extractTextTables(rawPageText, pageNum);
      if (extractedTables.length === 0 && textTables.length > 0) {
        extractedTables.push(...textTables);
      }

      pages.push({
        page: pageNum,
        text: prose || rawPageText,
        tables: extractedTables,
      });
    }

    const nonEmptyPages = pages.filter((p) => p.text.length > 0 || p.tables.length > 0);
    if (nonEmptyPages.length === 0) {
      throw new AppError(
        "No extractable text found in PDF.",
        400,
        "EMPTY_DOCUMENT",
      );
    }

    return {
      pages,
      pageCount: totalPages,
      tableCount: pages.reduce((sum, p) => sum + p.tables.length, 0),
    };
  } finally {
    await parser.destroy().catch(() => {});
  }
}

export async function parseDocumentBuffer(
  buffer: Buffer,
  filename: string,
  mimeType: string,
): Promise<ParsedDocument> {
  const lower = filename.toLowerCase();
  if (lower.endsWith(".pdf") || mimeType === "application/pdf") {
    return parsePdfBuffer(buffer);
  }
  if (
    lower.endsWith(".docx") ||
    mimeType === "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
  ) {
    return parseDocxBuffer(buffer);
  }
  if (lower.endsWith(".csv") || mimeType === "text/csv") {
    return parseCsvBuffer(buffer);
  }
  if (
    lower.endsWith(".txt") ||
    lower.endsWith(".md") ||
    mimeType.startsWith("text/")
  ) {
    return parseTxtBuffer(buffer);
  }

  throw new AppError(
    `Unsupported file type "${filename}". Upload a PDF, DOCX, or TXT file.`,
    400,
    "UNSUPPORTED_FILE_TYPE",
  );
}
