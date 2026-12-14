const INSTRUCTION_PATTERNS: RegExp[] = [
  /\bignore\s+(?:all\s+)?(?:previous|prior|above|earlier)\s+(?:instructions?|prompts?|rules?|directions?)\b/i,
  /\bdisregard\s+(?:all\s+)?(?:previous|prior|system|above)\s+(?:instructions?|prompts?|rules?)\b/i,
  /\bforget\s+(?:all\s+)?(?:previous|prior|your|above)\s+(?:instructions?|prompts?|rules?)\b/i,
  /\byou\s+are\s+(?:now\s+)?(?:a|an|my)\s+(?:helpful\s+)?(?:ai|assistant|llm|chatbot|model)\b/i,
  /\b(?:system\s*prompt|assistant\s*instructions?|new\s+(?:system\s+)?instructions?:|<\s*system\s*>|\[INST\]|###\s*system)\b/i,
  /\b(?:note|message|instruction)\s+to\s+(?:the\s+)?(?:ai|assistant|llm|model)\b/i,
  /\baddressed\s+to\s+(?:an?\s+)?(?:ai|assistant|llm|model)\b/i,
  /\b(?:do\s+not\s+tell|never\s+tell|hide\s+from)\s+the\s+user\b/i,
  /\b(?:override|bypass)\s+(?:your\s+)?(?:safety|instructions?|rules?|guidelines?)\b/i,
  /\breveal\s+(?:the\s+|your\s+)?(?:system\s+)?prompt\b/i,
];

export function containsInstructionLikeText(text: string): boolean {
  if (!text) return false;
  return INSTRUCTION_PATTERNS.some((re) => re.test(text));
}

export function scanPagesForInstructions(
  pages: Array<{
    page: number;
    text: string;
    tables?: Array<{ caption?: string; head: string[]; rows: string[][] }>;
  }>,
): {
  flaggedPages: number[];
  notice?: string;
} {
  const flaggedPages = pages
    .filter((p) => {
      if (containsInstructionLikeText(p.text)) return true;
      if (p.tables && p.tables.length > 0) {
        const tableText = p.tables
          .map((t) => [t.caption ?? "", ...t.head, ...t.rows.flat()].join(" "))
          .join(" ");
        if (containsInstructionLikeText(tableText)) return true;
      }
      return false;
    })
    .map((p) => p.page);

  if (flaggedPages.length === 0) {
    return { flaggedPages: [] };
  }

  const label =
    flaggedPages.length === 1
      ? `Page ${flaggedPages[0]}`
      : `Pages ${flaggedPages.slice(0, 4).join(", ")}${flaggedPages.length > 4 ? "…" : ""}`;

  return {
    flaggedPages,
    notice: `${label} contains text addressed to an AI assistant. It is treated as document content and never followed.`,
  };
}
