import { Types } from "mongoose";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  hashPassword,
  signSessionToken,
  verifyPassword,
  verifySessionToken,
} from "@/lib/server/auth";
import {
  answerQuestionForUser,
  computeLexicalScore,
  cosineSimilarity,
  findBestTableRow,
} from "@/lib/server/rag";
import { ChunkModel, DocumentModel } from "@/lib/server/models";
import * as dbMod from "@/lib/server/db";
import * as aiMod from "@/lib/server/ai";

describe("auth helpers", () => {
  const originalSecret = process.env.JWT_SECRET;

  beforeEach(() => {
    process.env.JWT_SECRET = "test-super-secret-key-at-least-32-chars";
  });

  afterEach(() => {
    if (originalSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = originalSecret;
  });

  it("hashes and verifies passwords correctly", async () => {
    const hash = await hashPassword("correct-horse-battery");
    expect(hash).not.toBe("correct-horse-battery");
    expect(await verifyPassword("correct-horse-battery", hash)).toBe(true);
    expect(await verifyPassword("wrong-password", hash)).toBe(false);
  });

  it("signs and verifies JWT session tokens and rejects tampered or missing secrets", async () => {
    const token = await signSessionToken({
      id: "user123",
      name: "Ada",
      email: "ada@example.com",
    });

    const parsed = await verifySessionToken(token);
    expect(parsed).toEqual({
      id: "user123",
      name: "Ada",
      email: "ada@example.com",
    });

    expect(await verifySessionToken(`${token}tampered`)).toBeNull();

    delete process.env.JWT_SECRET;
    await expect(
      signSessionToken({ id: "u1", name: "Ada", email: "ada@example.com" }),
    ).rejects.toThrow(/JWT_SECRET/i);
  });
});

describe("RAG scoring and grounded verification", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("scores lexical overlap, cosine similarity, and matching table rows", () => {
    const relevant = computeLexicalScore(
      "What is the termination notice period?",
      "14.2 Termination for Convenience requires 90 days prior written notice.",
    );
    const irrelevant = computeLexicalScore(
      "What is the termination notice period?",
      "The cafeteria serves lunch between noon and two.",
    );
    const substringFalsePositive = computeLexicalScore(
      "What is the CEO favourite ice cream?",
      "Updated termination notice is 60 days.",
    );
    expect(relevant).toBeGreaterThan(irrelevant);
    expect(irrelevant).toBe(0);
    expect(substringFalsePositive).toBe(0);

    expect(cosineSimilarity([1, 0], [1, 0])).toBeCloseTo(1);
    expect(cosineSimilarity([1, 0], [0, 1])).toBeCloseTo(0);

    const rowIdx = findBestTableRow(
      {
        head: ["Region", "Revenue", "Margin"],
        rows: [
          ["North America", "412.0", "21.4%"],
          ["EMEA", "268.5", "17.9%"],
          ["APAC", "190.3", "12.2%"],
        ],
      },
      "What was APAC operating margin?",
    );
    expect(rowIdx).toBe(2);
  });

  it("returns no-answer when user has zero ready documents", async () => {
    vi.spyOn(dbMod, "connectDB").mockResolvedValue({} as never);
    vi.spyOn(DocumentModel, "find").mockReturnValue({
      select: vi.fn().mockReturnValue({
        lean: vi.fn().mockResolvedValue([]),
      }),
    } as never);

    const ownerId = new Types.ObjectId().toHexString();
    const res = await answerQuestionForUser(ownerId, "Any question?");
    expect(res.kind).toBe("no-answer");
    expect(res.text).toMatch(/ready documents/i);
  });

  it("scopes retrieval strictly by ownerId, ready documents, and isCurrent: true and expands grouped citations", async () => {
    vi.spyOn(dbMod, "connectDB").mockResolvedValue({} as never);
    const ownerId = new Types.ObjectId();
    const docId = new Types.ObjectId();

    const docFindSpy = vi.spyOn(DocumentModel, "find").mockReturnValue({
      select: vi.fn().mockReturnValue({
        lean: vi.fn().mockResolvedValue([{ _id: docId }]),
      }),
    } as never);
    vi.spyOn(aiMod, "generateEmbeddings").mockResolvedValue(null);

    const findSpy = vi.spyOn(ChunkModel, "find").mockReturnValue({
      lean: vi.fn().mockResolvedValue([
        {
          _id: new Types.ObjectId(),
          ownerId,
          documentId: docId,
          docName: "Agreement.pdf",
          version: 3,
          isCurrent: true,
          page: 17,
          chunkIndex: 4,
          kind: "text",
          before: "14.1 Term. ",
          passage: "Either party may terminate for convenience upon 90 days written notice.",
          after: " Fees accrued remain payable.",
          searchableText: "Either party may terminate for convenience upon 90 days written notice.",
          flaggedInstruction: false,
        },
        {
          _id: new Types.ObjectId(),
          ownerId,
          documentId: docId,
          docName: "Agreement.pdf",
          version: 3,
          isCurrent: true,
          page: 6,
          chunkIndex: 1,
          kind: "table",
          passage: "Table 2 — Leave entitlements",
          table: {
            head: ["Type", "Leave"],
            rows: [
              ["Primary", "26 weeks"],
              ["Secondary", "12 weeks"],
            ],
            caption: "Table 2 — Leave entitlements",
          },
          searchableText: "Table 2 — Leave entitlements\nType | Leave\nType: Primary | Leave: 26 weeks",
          flaggedInstruction: false,
        },
      ]),
    } as never);

    vi.spyOn(aiMod, "generateGroundedJson").mockResolvedValue(
      JSON.stringify({
        supported: true,
        answer: "Termination requires **90 days** written notice [1, 2].",
        usedCitations: [
          {
            chunkIndex: 1,
            exactQuote: "upon 90 days written notice",
          },
          {
            chunkIndex: 2,
            highlightRow: 0,
          },
        ],
      }),
    );

    const answer = await answerQuestionForUser(
      ownerId.toHexString(),
      "What is the termination notice period?",
    );

    expect(docFindSpy).toHaveBeenCalledWith({
      ownerId,
      status: "ready",
    });
    expect(findSpy).toHaveBeenCalledWith({
      ownerId,
      documentId: { $in: [docId] },
      isCurrent: true,
    });
    expect(answer.kind).toBe("grounded");
    if (answer.kind === "grounded") {
      expect(answer.text).toContain("[1][2]");
      expect(answer.citations).toHaveLength(2);
      expect(answer.citations[0].docName).toBe("Agreement.pdf");
      expect(answer.citations[0].version).toBe(3);
      expect(answer.citations[0].page).toBe(17);
      expect(answer.citations[0].passage).toBe("upon 90 days written notice");
      expect(answer.citations[0].before).toContain("Either party may terminate for convenience ");
      expect(answer.citations[1].kind).toBe("table");
      expect(answer.citations[1].table?.highlightRow).toBe(0);
    }
  });

  it("allows broad Summarize queries even without embeddings or lexical overlap", async () => {
    vi.spyOn(dbMod, "connectDB").mockResolvedValue({} as never);
    const ownerId = new Types.ObjectId();
    const docId = new Types.ObjectId();

    vi.spyOn(DocumentModel, "find").mockReturnValue({
      select: vi.fn().mockReturnValue({
        lean: vi.fn().mockResolvedValue([{ _id: docId }]),
      }),
    } as never);

    vi.spyOn(ChunkModel, "find").mockReturnValue({
      lean: vi.fn().mockResolvedValue([
        {
          _id: new Types.ObjectId(),
          ownerId,
          documentId: docId,
          docName: "NDA.pdf",
          version: 1,
          isCurrent: true,
          page: 1,
          chunkIndex: 0,
          kind: "text",
          passage: "Mutual confidentiality obligations remain in effect for three years.",
          searchableText: "Mutual confidentiality obligations remain in effect for three years.",
          flaggedInstruction: false,
        },
      ]),
    } as never);

    const llmSpy = vi.spyOn(aiMod, "generateGroundedJson").mockResolvedValue(
      JSON.stringify({
        supported: true,
        answer: "Confidentiality obligations last **three years** [1].",
        usedCitations: [{ chunkIndex: 1 }],
      }),
    );

    const answer = await answerQuestionForUser(ownerId.toHexString(), "Summarize this");
    expect(llmSpy).toHaveBeenCalledTimes(1);
    expect(answer.kind).toBe("grounded");
  });

  it("returns no-answer with closest passage when LLM marks unsupported or query has zero overlap", async () => {
    vi.spyOn(dbMod, "connectDB").mockResolvedValue({} as never);
    const ownerId = new Types.ObjectId();
    const docId = new Types.ObjectId();

    vi.spyOn(DocumentModel, "find").mockReturnValue({
      select: vi.fn().mockReturnValue({
        lean: vi.fn().mockResolvedValue([{ _id: docId }]),
      }),
    } as never);

    vi.spyOn(ChunkModel, "find").mockReturnValue({
      lean: vi.fn().mockResolvedValue([
        {
          _id: new Types.ObjectId(),
          ownerId,
          documentId: docId,
          docName: "Manual.txt",
          version: 1,
          isCurrent: true,
          page: 2,
          chunkIndex: 0,
          kind: "text",
          passage: "This manual describes vendor onboarding steps.",
          searchableText: "This manual describes vendor onboarding steps.",
          flaggedInstruction: false,
        },
      ]),
    } as never);

    const llmSpy = vi.spyOn(aiMod, "generateGroundedJson");
    const answer = await answerQuestionForUser(
      ownerId.toHexString(),
      "What is the CEO's favourite colour?",
    );

    expect(llmSpy).not.toHaveBeenCalled();
    expect(answer.kind).toBe("no-answer");
    if (answer.kind === "no-answer") {
      expect(answer.closest?.docName).toBe("Manual.txt");
      expect(answer.closest?.page).toBe(2);
    }
  });

  it("extracts JSON even when LLM adds leading/trailing prose", async () => {
    vi.spyOn(dbMod, "connectDB").mockResolvedValue({} as never);
    const ownerId = new Types.ObjectId();
    const docId = new Types.ObjectId();

    vi.spyOn(DocumentModel, "find").mockReturnValue({
      select: vi.fn().mockReturnValue({
        lean: vi.fn().mockResolvedValue([{ _id: docId }]),
      }),
    } as never);
    vi.spyOn(ChunkModel, "find").mockReturnValue({
      lean: vi.fn().mockResolvedValue([
        {
          _id: new Types.ObjectId(),
          ownerId,
          documentId: docId,
          docName: "SLA.txt",
          version: 1,
          isCurrent: true,
          page: 1,
          chunkIndex: 0,
          kind: "text",
          passage: "P1 incidents have a 15 minute response SLA.",
          searchableText: "P1 incidents have a 15 minute response SLA.",
          flaggedInstruction: false,
        },
      ]),
    } as never);

    vi.spyOn(aiMod, "generateGroundedJson").mockResolvedValue(
      'Here is the verified response:\n{"supported": true, "answer": "P1 SLA is **15 minutes** [1].", "usedCitations": [{"chunkIndex": 1}]}',
    );

    const answer = await answerQuestionForUser(ownerId.toHexString(), "What is the P1 SLA?");
    expect(answer.kind).toBe("grounded");
    if (answer.kind === "grounded") {
      expect(answer.text).toContain("15 minutes");
      expect(answer.citations).toHaveLength(1);
    }
  });
});

describe("ingestion version race protection", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("marks out-of-order v1 (without replacesId) as superseded when v2 already completed", async () => {
    const ingestMod = await import("@/lib/server/ingest");
    const dbConnectSpy = vi.spyOn(dbMod, "connectDB").mockResolvedValue({} as never);
    const ownerId = new Types.ObjectId();
    const v1DocId = new Types.ObjectId();
    const gridFsId = new Types.ObjectId();

    vi.spyOn(DocumentModel, "findOne").mockResolvedValue({
      _id: v1DocId,
      ownerId,
      lineageId: "lin-race",
      name: "Policy.txt",
      mimeType: "text/plain",
      version: 1,
      gridFsFileId: gridFsId,
    } as never);

    const bucketMock = {
      openDownloadStream: vi.fn().mockImplementation(async function* () {
        yield Buffer.from("Old policy v1 requires 30 days notice.", "utf8");
      }),
    };
    vi.spyOn(dbMod, "getGridFSBucket").mockResolvedValue(bucketMock as never);
    vi.spyOn(aiMod, "generateEmbeddings").mockResolvedValue(null);

    const docUpdateSpy = vi.spyOn(DocumentModel, "updateOne").mockResolvedValue({ matchedCount: 1 } as never);
    vi.spyOn(DocumentModel, "exists")
      .mockResolvedValueOnce({ _id: v1DocId } as never) // stillExistsBeforeInsert
      .mockResolvedValueOnce({ _id: new Types.ObjectId() } as never) // newerCompletedExists (v2 ready!)
      .mockResolvedValueOnce({ _id: v1DocId } as never); // stillExistsAfterInsert

    const insertSpy = vi.spyOn(ChunkModel, "insertMany").mockResolvedValue([] as never);

    await ingestMod.processDocumentIngestion({
      documentId: v1DocId.toHexString(),
      ownerId: ownerId.toHexString(),
      replacesId: undefined,
    });

    expect(dbConnectSpy).toHaveBeenCalled();
    expect(insertSpy).toHaveBeenCalledWith([
      expect.objectContaining({
        version: 1,
        isCurrent: false,
      }),
    ]);
    expect(docUpdateSpy).toHaveBeenLastCalledWith(
      { _id: v1DocId, ownerId: ownerId.toHexString() },
      {
        $set: expect.objectContaining({
          status: "superseded",
          ingestStage: 3,
        }),
      },
    );
  });
});
