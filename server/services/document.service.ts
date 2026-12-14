import crypto from "node:crypto";
import { Types } from "mongoose";
import { AppError } from "@/lib/server/errors";
import { processDocumentIngestion } from "@/lib/server/ingest";
import { toDocDTO } from "@/lib/server/models";
import type { Doc } from "@/lib/types";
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
import type { IngestDocumentParams } from "./ingestion.service";

export const MAX_DOCUMENT_BYTES = 25 * 1024 * 1024; // 25 MB
export const ALLOWED_DOCUMENT_EXT = /\.(pdf|docx|txt|md|csv)$/i;

export function sanitizeDocumentFilename(originalname: string): string {
  return (
    originalname
      .split(/[\\/]/)
      .pop()
      ?.replace(/[\u0000-\u001f\u007f]/g, "")
      .trim() || "document"
  );
}

export type UploadedFileInput = {
  originalname: string;
  mimetype: string;
  size: number;
  buffer: Buffer;
};

export type UploadDocumentInput = {
  ownerId: string;
  file?: UploadedFileInput;
  replaces?: string;
  sync?: boolean;
};

export type UploadDocumentResult = {
  statusCode: 201 | 202;
  document: Doc;
};

export class DocumentService {
  constructor(
    private readonly documents: IDocumentRepository = documentRepository,
    private readonly chunks: IChunkRepository = chunkRepository,
    private readonly fileStorage: IFileStorageRepository = fileStorageRepository,
    private readonly triggerIngestion: (params: IngestDocumentParams) => Promise<void> = (
      params,
    ) => processDocumentIngestion(params),
  ) {}

  async listDocuments(ownerId: string): Promise<Doc[]> {
    if (!ownerId || !Types.ObjectId.isValid(ownerId)) {
      throw new AppError("Invalid owner ID.", 400, "INVALID_ID");
    }
    const docs = await this.documents.findByOwner(ownerId);
    return docs.map(toDocDTO);
  }

  async getDocumentById(ownerId: string, id: string): Promise<Doc> {
    if (!ownerId || !Types.ObjectId.isValid(ownerId)) {
      throw new AppError("Invalid owner ID.", 400, "INVALID_ID");
    }
    if (!id || !Types.ObjectId.isValid(id)) {
      throw new AppError("Invalid document ID.", 400, "INVALID_ID");
    }

    const doc = await this.documents.findByIdAndOwner(id, ownerId);
    if (!doc) {
      throw new AppError("Document not found.", 404, "NOT_FOUND");
    }

    return toDocDTO(doc);
  }

  async uploadDocument(input: UploadDocumentInput): Promise<UploadDocumentResult> {
    const { ownerId, file, replaces, sync } = input;

    if (!ownerId || !Types.ObjectId.isValid(ownerId)) {
      throw new AppError("Invalid owner ID.", 400, "INVALID_ID");
    }

    if (!file) {
      throw new AppError("No file provided in multipart upload.", 400, "MISSING_FILE");
    }

    if (file.size === 0 || file.buffer.length === 0) {
      throw new AppError("Uploaded file is empty.", 400, "EMPTY_FILE");
    }

    if (file.size > MAX_DOCUMENT_BYTES) {
      throw new AppError("File exceeds the 25 MB upload limit.", 413, "FILE_TOO_LARGE");
    }

    const safeName = sanitizeDocumentFilename(file.originalname);

    if (!ALLOWED_DOCUMENT_EXT.test(safeName)) {
      throw new AppError(
        `Unsupported file type "${file.originalname}". Please upload PDF, DOCX, or TXT.`,
        400,
        "UNSUPPORTED_FILE_TYPE",
      );
    }

    let replacesId: string | undefined;
    let lineageId: string = crypto.randomUUID();
    let version = 1;

    if (replaces && replaces.trim().length > 0) {
      const candidateId = replaces.trim();
      if (!Types.ObjectId.isValid(candidateId)) {
        throw new AppError(
          "Invalid target document ID for version replacement.",
          400,
          "INVALID_ID",
        );
      }

      const targetDoc = await this.documents.findByIdAndOwnerLean(candidateId, ownerId);
      if (!targetDoc) {
        throw new AppError("Target document to replace was not found.", 404, "NOT_FOUND");
      }

      replacesId = String(targetDoc._id);
      lineageId = targetDoc.lineageId;

      const latestVersion = await this.documents.findLatestVersionInLineage(ownerId, lineageId);
      version = (latestVersion ?? targetDoc.version) + 1;
    }

    const mimeType = file.mimetype || "application/octet-stream";

    const gridFsFileId = await this.fileStorage.saveFile(safeName, mimeType, file.buffer, {
      ownerId,
      lineageId,
      version,
    });

    let created;
    try {
      created = await this.documents.create({
        ownerId,
        lineageId,
        name: safeName,
        mimeType,
        sizeBytes: file.size,
        gridFsFileId,
        version,
        pages: 1,
        tables: 0,
        status: "processing",
        ingestStage: 0,
      });
    } catch (createErr) {
      await this.fileStorage.deleteFile(gridFsFileId).catch(() => {});
      throw createErr;
    }

    const docId = String(created._id);

    if (sync) {
      await this.triggerIngestion({
        documentId: docId,
        ownerId,
        replacesId,
      });
      const updated = await this.documents.findByIdAndOwner(docId, ownerId);
      return {
        statusCode: 201,
        document: updated ? toDocDTO(updated) : toDocDTO(created),
      };
    }

    void this.triggerIngestion({
      documentId: docId,
      ownerId,
      replacesId,
    }).catch((err) => {
      console.error(`[ViralLens] Async ingestion failed for document ${docId}:`, err);
    });

    return {
      statusCode: 202,
      document: toDocDTO(created),
    };
  }

  async deleteDocument(ownerId: string, id: string): Promise<{ ok: true; deletedId: string }> {
    if (!ownerId || !Types.ObjectId.isValid(ownerId)) {
      throw new AppError("Invalid owner ID.", 400, "INVALID_ID");
    }
    if (!id || !Types.ObjectId.isValid(id)) {
      throw new AppError("Invalid document ID.", 400, "INVALID_ID");
    }

    const doc = await this.documents.findByIdAndOwner(id, ownerId);
    if (!doc) {
      throw new AppError("Document not found.", 404, "NOT_FOUND");
    }

    // Permanently delete extracted chunks, raw GridFS file, and document metadata
    await this.chunks.deleteByDocumentAndOwner(doc._id, ownerId);
    await this.fileStorage.deleteFile(doc.gridFsFileId);
    await this.documents.deleteByIdAndOwner(doc._id, ownerId);

    return { ok: true, deletedId: id };
  }
}

export const documentService = new DocumentService();
