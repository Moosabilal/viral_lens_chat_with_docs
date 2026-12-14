import { Types } from "mongoose";
import { generateEmbeddings } from "@/lib/server/ai";
import { buildDocumentChunks } from "@/lib/server/chunker";
import { parseDocumentBuffer } from "@/lib/server/parser";
import { scanPagesForInstructions } from "@/lib/server/security";
import {
  chunkRepository,
  type IChunkRepository,
} from "@/server/repositories/chunk.repository";
import {
  documentRepository,
  type IDocumentRepository,
} from "@/server/repositories/document.repository";
import {
  fileStorageRepository,
  type IFileStorageRepository,
} from "@/server/repositories/file-storage.repository";

export type IngestDocumentParams = {
  documentId: string;
  ownerId: string;
  replacesId?: string;
};

export class IngestionService {
  constructor(
    private readonly documents: IDocumentRepository = documentRepository,
    private readonly chunks: IChunkRepository = chunkRepository,
    private readonly fileStorage: IFileStorageRepository = fileStorageRepository,
  ) {}

  async processDocumentIngestion(params: IngestDocumentParams): Promise<void> {
    const { documentId, ownerId, replacesId } = params;
    let resolvedDocId: Types.ObjectId | string = documentId;

    try {
      const doc = await this.documents.findByIdAndOwner(documentId, ownerId);
      if (!doc) return;
      resolvedDocId = doc._id;

      // Stage 0: Reading pages
      await this.documents.updateByIdAndOwner(doc._id, ownerId, {
        ingestStage: 0,
        status: "processing",
      });
      const buffer = await this.fileStorage.readFile(doc.gridFsFileId);
      const parsed = await parseDocumentBuffer(buffer, doc.name, doc.mimeType);

      // Stage 1: Extracting tables & scanning untrusted instruction-like text
      await this.documents.updateByIdAndOwner(doc._id, ownerId, {
        ingestStage: 1,
        pages: parsed.pageCount,
        tables: parsed.tableCount,
      });

      const scan = scanPagesForInstructions(parsed.pages);
      const builtChunks = buildDocumentChunks(parsed);

      if (builtChunks.length === 0) {
        throw new Error("Document yielded no extractable passages.");
      }

      // Stage 2: Embedding passages
      await this.documents.updateByIdAndOwner(doc._id, ownerId, {
        ingestStage: 2,
      });

      const embeddings = await generateEmbeddings(
        builtChunks.map((c) => c.searchableText),
      );

      // Ensure document was not deleted while parsing/embedding was in flight
      const stillExistsBeforeInsert = await this.documents.existsByIdAndOwner(doc._id, ownerId);
      if (!stillExistsBeforeInsert) {
        return;
      }

      // Check whether a newer version in the same lineage already completed (handles out-of-order v1/v2 races)
      const newerCompletedExists = await this.documents.existsNewerCompletedInLineage(
        ownerId,
        doc.lineageId,
        doc.version,
      );

      const shouldBeCurrent = !newerCompletedExists;

      // Insert chunks (only after all stages succeed)
      const chunkDocs = builtChunks.map((c, idx) => ({
        ownerId: new Types.ObjectId(ownerId),
        documentId: doc._id,
        docName: doc.name,
        version: doc.version,
        isCurrent: shouldBeCurrent,
        page: c.page,
        chunkIndex: c.chunkIndex,
        kind: c.kind,
        before: c.before,
        passage: c.passage,
        after: c.after,
        table: c.table,
        searchableText: c.searchableText,
        embedding: embeddings ? embeddings[idx] : undefined,
        flaggedInstruction: c.flaggedInstruction,
      }));

      await this.chunks.insertMany(chunkDocs);

      // Re-check document existence after insert in case DELETE ran concurrently with insertMany
      const stillExistsAfterInsert = await this.documents.existsByIdAndOwner(doc._id, ownerId);
      if (!stillExistsAfterInsert) {
        await this.chunks.deleteByDocumentAndOwner(doc._id, ownerId).catch(() => {});
        return;
      }

      // Retire strictly older versions in the same lineage so they never answer future queries
      if (replacesId && shouldBeCurrent) {
        const retiredIds = await this.documents.findOlderLineageDocIds(
          ownerId,
          doc.lineageId,
          doc.version,
        );

        if (retiredIds.length > 0) {
          await this.documents.markSupersededByIds(retiredIds, ownerId);
          await this.chunks.markNotCurrentByDocumentIds(retiredIds, ownerId);
        }
      }

      // Stage 3: Ready (or superseded if a newer version finished first)
      const matchedCount = await this.documents.updateByIdAndOwner(doc._id, ownerId, {
        status: shouldBeCurrent ? "ready" : "superseded",
        ingestStage: 3,
        pages: parsed.pageCount,
        tables: parsed.tableCount,
        untrustedNotice: scan.notice,
      });

      if (matchedCount === 0) {
        await this.chunks.deleteByDocumentAndOwner(doc._id, ownerId).catch(() => {});
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : "Failed to process document.";
      await this.chunks.deleteByDocumentAndOwner(resolvedDocId, ownerId).catch(() => {});
      await this.documents
        .updateByIdAndOwner(resolvedDocId, ownerId, {
          status: "failed",
          errorMessage: message,
        })
        .catch(() => {});
    }
  }
}

export const ingestionService = new IngestionService();
