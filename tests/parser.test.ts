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

  it("extracts tab-aligned tables and preserves empty cells", () => {
    const input = [
      "Region\tRevenue\tMargin",
      "North America\t412.0\t21.4%",
      "EMEA\t\t17.9%",
      "APAC\t190.3\t12.2%",
    ].join("\n");

    const { tables } = extractTextTables(input, 1);
    expect(tables).toHaveLength(1);
    expect(tables[0].head).toEqual(["Region", "Revenue", "Margin"]);
    expect(tables[0].rows).toHaveLength(3);
    expect(tables[0].rows[1]).toEqual(["EMEA", "", "17.9%"]);
  });

  it("parses CSV files as structured tables", async () => {
    const csv = Buffer.from(
      '\uFEFFRegion,Revenue,"Notes, Q4"\nNorth America,412.0,"Strong ""core"" growth"\nEMEA,268.5,Steady\n',
      "utf8",
    );
    const parsed = await parseDocumentBuffer(csv, "metrics.csv", "text/csv");
    expect(parsed.tableCount).toBe(1);
    expect(parsed.pages[0].tables[0].head).toEqual(["Region", "Revenue", "Notes, Q4"]);
    expect(parsed.pages[0].tables[0].rows[0]).toEqual([
      "North America",
      "412.0",
      'Strong "core" growth',
    ]);
  });

  it("parses real DOCX files with tables and preserves 1x1 layout table prose", async () => {
    function crc32(buf: Buffer): number {
      let c = 0xffffffff;
      for (let i = 0; i < buf.length; i++) {
        c ^= buf[i];
        for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
      }
      return (c ^ 0xffffffff) >>> 0;
    }
    function makeZip(files: Record<string, string>): Buffer {
      const localParts: Buffer[] = [];
      const centralParts: Buffer[] = [];
      let offset = 0;
      for (const [name, content] of Object.entries(files)) {
        const data = Buffer.from(content, "utf8");
        const nameBuf = Buffer.from(name, "utf8");
        const crc = crc32(data);
        const local = Buffer.alloc(30 + nameBuf.length);
        local.writeUInt32LE(0x04034b50, 0);
        local.writeUInt16LE(20, 4);
        local.writeUInt32LE(crc, 14);
        local.writeUInt32LE(data.length, 18);
        local.writeUInt32LE(data.length, 22);
        local.writeUInt16LE(nameBuf.length, 26);
        nameBuf.copy(local, 30);
        localParts.push(local, data);

        const central = Buffer.alloc(46 + nameBuf.length);
        central.writeUInt32LE(0x02014b50, 0);
        central.writeUInt16LE(20, 4);
        central.writeUInt16LE(20, 6);
        central.writeUInt32LE(crc, 16);
        central.writeUInt32LE(data.length, 20);
        central.writeUInt32LE(data.length, 24);
        central.writeUInt16LE(nameBuf.length, 28);
        central.writeUInt32LE(offset, 42);
        nameBuf.copy(central, 46);
        centralParts.push(central);
        offset += local.length + data.length;
      }
      const centralBuf = Buffer.concat(centralParts);
      const eocd = Buffer.alloc(22);
      eocd.writeUInt32LE(0x06054b50, 0);
      eocd.writeUInt16LE(Object.keys(files).length, 8);
      eocd.writeUInt16LE(Object.keys(files).length, 10);
      eocd.writeUInt32LE(centralBuf.length, 12);
      eocd.writeUInt32LE(offset, 16);
      return Buffer.concat([...localParts, centralBuf, eocd]);
    }

    const docxBuf = makeZip({
      "[Content_Types].xml":
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
      "_rels/.rels":
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
      "word/document.xml":
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:tbl><w:tr><w:tc><w:p><w:r><w:t>Callout: 30 days notice applies.</w:t></w:r></w:p></w:tc></w:tr></w:tbl><w:tbl><w:tr><w:tc><w:p><w:r><w:t>Tier</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>SLA</w:t></w:r></w:p></w:tc></w:tr><w:tr><w:tc><w:p><w:r><w:t>P1</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>15 minutes</w:t></w:r></w:p></w:tc></w:tr></w:tbl></w:body></w:document>',
    });

    const parsed = await parseDocumentBuffer(
      docxBuf,
      "policy.docx",
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    );
    expect(parsed.tableCount).toBe(1);
    expect(parsed.pages[0].text).toContain("Callout: 30 days notice applies.");
    expect(parsed.pages[0].tables[0].head).toEqual(["Tier", "SLA"]);
    expect(parsed.pages[0].tables[0].rows[0]).toEqual(["P1", "15 minutes"]);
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
