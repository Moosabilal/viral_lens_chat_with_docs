// Mock data + a tiny fake "API". Replace the functions in lib/api.ts with calls to the Express backend.

export type DocStatus = "processing" | "ready" | "superseded";

export type Doc = {
  id: string;
  name: string;
  version: number;
  pages: number;
  tables: number;
  status: DocStatus;
  /** Set when the ingest step found instruction-like text inside the document. */
  untrustedNotice?: string;
  updated: string;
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
  table?: { head: string[]; rows: string[][]; highlightRow: number };
};

export type Answer =
  | { kind: "grounded"; text: string; citations: Citation[] }
  | { kind: "no-answer"; text: string; closest?: Citation };

export const INITIAL_DOCS: Doc[] = [
  { id: "d1", name: "Master Services Agreement — Northwind.pdf", version: 3, pages: 42, tables: 6, status: "ready", updated: "2 days ago" },
  { id: "d2", name: "Employee Leave Policy 2026.pdf", version: 2, pages: 18, tables: 3, status: "ready", updated: "Last week" },
  { id: "d3", name: "Q3 Financial Report.pdf", version: 1, pages: 96, tables: 41, status: "ready", updated: "Oct 28" },
  {
    id: "d4",
    name: "Vendor Onboarding Manual.docx",
    version: 1,
    pages: 27,
    tables: 2,
    status: "ready",
    untrustedNotice: "Page 9 contains text addressed to an AI assistant. It is treated as document content and never followed.",
    updated: "Oct 2",
  },
];

export const SUGGESTIONS = [
  "What is the termination notice period in the Northwind agreement?",
  "How many days of parental leave do I get?",
  "What was Q3 operating margin by region?",
  "What is the CEO's favourite colour?",
];

const ANSWERS: { match: RegExp; answer: Answer }[] = [
  {
    match: /terminat|notice/i,
    answer: {
      kind: "grounded",
      text:
        "Either party may terminate for convenience with **90 days' written notice** [1]. For a material breach that isn't cured within **30 days** of written notice, the non-breaching party may terminate immediately [2]. Early termination by the Client incurs the fees listed in Schedule C [1].",
      citations: [
        {
          n: 1, docId: "d1", docName: "Master Services Agreement — Northwind.pdf", version: 3, page: 17, kind: "text",
          before: "14.1 Term. This Agreement commences on the Effective Date and continues for an initial term of thirty-six (36) months. ",
          passage: "14.2 Termination for Convenience. Either party may terminate this Agreement for any reason upon ninety (90) days' prior written notice to the other party.",
          after: " Termination under this clause does not relieve the Client of fees accrued to the termination date, or the early-termination fees in Schedule C.",
        },
        {
          n: 2, docId: "d1", docName: "Master Services Agreement — Northwind.pdf", version: 3, page: 18, kind: "text",
          before: "14.3 Termination for Cause. ",
          passage: "If a party materially breaches this Agreement and fails to cure within thirty (30) days of receiving written notice describing the breach, the non-breaching party may terminate immediately.",
          after: " Notices must be delivered in accordance with Section 22.",
        },
      ],
    },
  },
  {
    match: /parental|leave|maternity|paternity/i,
    answer: {
      kind: "grounded",
      text:
        "Primary caregivers receive **26 weeks** of paid parental leave, and secondary caregivers receive **12 weeks** [1]. Leave must begin within 12 months of the birth or placement [1].",
      citations: [
        {
          n: 1, docId: "d2", docName: "Employee Leave Policy 2026.pdf", version: 2, page: 6, kind: "table",
          passage: "Table 2 — Paid parental leave entitlements",
          table: {
            head: ["Caregiver type", "Paid leave", "Eligibility", "Window"],
            rows: [
              ["Primary caregiver", "26 weeks", "6+ months service", "12 months"],
              ["Secondary caregiver", "12 weeks", "6+ months service", "12 months"],
              ["Adoption / surrogacy", "26 weeks", "6+ months service", "12 months"],
            ],
            highlightRow: 0,
          },
        },
      ],
    },
  },
  {
    match: /margin|q3|region|revenue/i,
    answer: {
      kind: "grounded",
      text:
        "Q3 operating margin was **21.4% in North America**, **17.9% in EMEA** and **12.2% in APAC** [1]. The consolidated margin was **18.1%** [1].",
      citations: [
        {
          n: 1, docId: "d3", docName: "Q3 Financial Report.pdf", version: 1, page: 31, kind: "table",
          passage: "Table 14 — Operating margin by region (USD millions)",
          table: {
            head: ["Region", "Revenue", "Operating income", "Margin"],
            rows: [
              ["North America", "412.0", "88.2", "21.4%"],
              ["EMEA", "268.5", "48.1", "17.9%"],
              ["APAC", "190.3", "23.2", "12.2%"],
              ["Consolidated", "870.8", "157.6", "18.1%"],
            ],
            highlightRow: 0,
          },
        },
      ],
    },
  },
];

const NO_ANSWER: Answer = {
  kind: "no-answer",
  text:
    "I couldn't find that in your documents, so I won't guess. The closest passage I found is shown below, but it doesn't answer your question.",
  closest: {
    n: 1, docId: "d4", docName: "Vendor Onboarding Manual.docx", version: 1, page: 3, kind: "text",
    before: "2.1 Welcome. ",
    passage: "This manual describes the steps a new vendor completes before their first purchase order is issued.",
    after: " It is maintained by Procurement and reviewed annually.",
  },
};

export function answerFor(question: string): Answer {
  const hit = ANSWERS.find((a) => a.match.test(question));
  return hit ? hit.answer : NO_ANSWER;
}

export const INGEST_STAGES = ["Reading pages", "Extracting tables", "Embedding passages", "Ready"] as const;
