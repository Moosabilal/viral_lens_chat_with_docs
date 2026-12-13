import { describe, expect, it } from "vitest";
import {
  extractTextTables,
  parseDocumentBuffer,
  parsePdfBuffer,
  parseTxtBuffer,
} from "@/lib/server/parser";

function buildSimplePdf(pagesText: string[]): Buffer {
  const objects: string[] = [];
  // 1: Catalog, 2: Pages, 3: Font
  const pageObjNums: number[] = [];
  let nextObj = 4;

  for (let i = 0; i < pagesText.length; i++) {
    const pageObj = nextObj++;
    const contentObj = nextObj++;
    pageObjNums.push(pageObj);

    const escaped = pagesText[i]
      .replace(/\\/g, "\\\\")
      .replace(/\(/g, "\\(")
      .replace(/\)/g, "\\)");
    const stream = `BT\n/F1 12 Tf\n72 720 Td\n(${escaped}) Tj\nET`;

    objects[pageObj] =
      `${pageObj} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${contentObj} 0 R /Resources << /Font << /F1 3 0 R >> >> >>\nendobj\n`;
    objects[contentObj] =
      `${contentObj} 0 obj\n<< /Length ${Buffer.byteLength(stream, "utf8")} >>\nstream\n${stream}\nendstream\nendobj\n`;
  }

  objects[1] = "1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n";
  objects[2] =
    `2 0 obj\n<< /Type /Pages /Kids [${pageObjNums.map((n) => `${n} 0 R`).join(" ")}] /Count ${pageObjNums.length} >>\nendobj\n`;
  objects[3] =
    "3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n";

  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [0];
  for (let i = 1; i < nextObj; i++) {
    offsets[i] = Buffer.byteLength(pdf, "utf8");
    pdf += objects[i];
  }
  const xrefOffset = Buffer.byteLength(pdf, "utf8");
  pdf += `xref\n0 ${nextObj}\n0000000000 65535 f \n`;
  for (let i = 1; i < nextObj; i++) {
    pdf += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${nextObj} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(pdf, "utf8");
}

describe("document parser", () => {
  it("extracts markdown pipe tables and prose from text", () => {
    const input = [
      "Section 2: Leave Entitlements",
      "",
      "Table 2 - Paid parental leave",
      "| Caregiver type | Paid leave | Window |",
      "| --- | --- | --- |",
      "| Primary caregiver | 26 weeks | 12 months |",
      "| Secondary caregiver | 12 weeks | 12 months |",
      "",
      "Additional notes apply.",
    ].join("\n");

    const { tables, prose } = extractTextTables(input, 3);
    expect(tables).toHaveLength(1);
    expect(tables[0].head).toEqual(["Caregiver type", "Paid leave", "Window"]);
    expect(tables[0].rows).toEqual([
      ["Primary caregiver", "26 weeks", "12 months"],
      ["Secondary caregiver", "12 weeks", "12 months"],
    ]);
    expect(prose).toContain("Additional notes apply.");
  });

  it("extracts tab-aligned tables", () => {
    const input = [
      "Region\tRevenue\tMargin",
      "North America\t412.0\t21.4%",
      "EMEA\t268.5\t17.9%",
      "APAC\t190.3\t12.2%",
    ].join("\n");

    const { tables } = extractTextTables(input, 1);
    expect(tables).toHaveLength(1);
    expect(tables[0].head).toEqual(["Region", "Revenue", "Margin"]);
    expect(tables[0].rows).toHaveLength(3);
  });

  it("splits TXT files by form feed into pages and rejects empty files", async () => {
    const parsed = await parseTxtBuffer(Buffer.from("Page one text\fPage two text", "utf8"));
    expect(parsed.pageCount).toBe(2);
    expect(parsed.pages[0].text).toContain("Page one text");
    expect(parsed.pages[1].text).toContain("Page two text");

    await expect(parseTxtBuffer(Buffer.from("   \n ", "utf8"))).rejects.toThrow(/empty/i);
  });

  it("parses real multi-page PDF buffers with PDFParse v2", async () => {
    const pdfBuf = buildSimplePdf([
      "14.2 Termination requires 90 days written notice.",
      "Schedule C lists early termination fees.",
    ]);
    const parsed = await parsePdfBuffer(pdfBuf);
    expect(parsed.pageCount).toBe(2);
    expect(parsed.pages[0].page).toBe(1);
    expect(parsed.pages[0].text).toContain("90 days written notice");
    expect(parsed.pages[1].page).toBe(2);
    expect(parsed.pages[1].text).toContain("Schedule C");
  });

  it("rejects unsupported file extensions", async () => {
    await expect(
      parseDocumentBuffer(Buffer.from("hello"), "archive.zip", "application/zip"),
    ).rejects.toThrow(/Unsupported file type/i);
  });
});
