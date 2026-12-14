import { Types } from "mongoose";
import { connectDB } from "@/lib/server/db";
import { AppError } from "@/lib/server/errors";
import { DocumentModel, type DocumentRecord } from "@/lib/server/models";
import type { DocStatus } from "@/lib/types";

export type DocumentLineageTarget = {
  _id: Types.ObjectId;
  ownerId: Types.ObjectId;
  lineageId: string;
  version: number;
};

export type CreateDocumentInput = {
  ownerId: string;
  lineageId: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  gridFsFileId: Types.ObjectId;
  version: number;
  pages: number;
  tables: number;
  status: DocStatus;
  ingestStage: number;
};

export type DocumentUpdateInput = Partial<{
  status: DocStatus;
  ingestStage: number;
  pages: number;
  tables: number;
  errorMessage: string;
  untrustedNotice: string;
}>;

export interface IDocumentRepository {
  findByOwner(ownerId: string): Promise<DocumentRecord[]>;
  findByIdAndOwner(id: string, ownerId: string): Promise<DocumentRecord | null>;
  findByIdAndOwnerLean(id: string, ownerId: string): Promise<DocumentLineageTarget | null>;
  findLatestVersionInLineage(ownerId: string, lineageId: string): Promise<number | null>;
  findReadyIdsByOwner(ownerId: Types.ObjectId): Promise<Types.ObjectId[]>;
  create(input: CreateDocumentInput): Promise<DocumentRecord>;
  updateByIdAndOwner(
    docId: Types.ObjectId | string,
    ownerId: string,
    update: DocumentUpdateInput,
  ): Promise<number>;
  existsByIdAndOwner(docId: Types.ObjectId | string, ownerId: string): Promise<boolean>;
  existsNewerCompletedInLineage(
    ownerId: string,
    lineageId: string,
    version: number,
  ): Promise<boolean>;
  findOlderLineageDocIds(
    ownerId: string,
    lineageId: string,
    beforeVersion: number,
  ): Promise<Types.ObjectId[]>;
  markSupersededByIds(ids: Types.ObjectId[], ownerId: string): Promise<void>;
  deleteByIdAndOwner(docId: Types.ObjectId | string, ownerId: string): Promise<void>;
}

export class MongooseDocumentRepository implements IDocumentRepository {
  async findByOwner(ownerId: string): Promise<DocumentRecord[]> {
    if (!Types.ObjectId.isValid(ownerId)) {
      return [];
    }
    await connectDB();
    return DocumentModel.find({ ownerId }).sort({ createdAt: -1 }).exec();
  }

  async findByIdAndOwner(id: string, ownerId: string): Promise<DocumentRecord | null> {
    if (!Types.ObjectId.isValid(id) || !Types.ObjectId.isValid(ownerId)) {
      return null;
    }
    await connectDB();
    return DocumentModel.findOne({ _id: id, ownerId });
  }

  async findByIdAndOwnerLean(id: string, ownerId: string): Promise<DocumentLineageTarget | null> {
    if (!Types.ObjectId.isValid(id) || !Types.ObjectId.isValid(ownerId)) {
      return null;
    }
    await connectDB();
    return DocumentModel.findOne({ _id: id, ownerId }).lean<DocumentLineageTarget | null>();
  }

  async findLatestVersionInLineage(ownerId: string, lineageId: string): Promise<number | null> {
    if (!Types.ObjectId.isValid(ownerId)) {
      return null;
    }
    await connectDB();
    const latest = await DocumentModel.findOne({ ownerId, lineageId })
      .sort({ version: -1 })
      .select("version")
      .lean<{ version?: number } | null>();
    return latest?.version ?? null;
  }

  async findReadyIdsByOwner(ownerId: Types.ObjectId): Promise<Types.ObjectId[]> {
    await connectDB();
    const docs = await DocumentModel.find({
      ownerId,
      status: "ready",
    })
      .select("_id")
      .lean<Array<{ _id: Types.ObjectId }>>();
    return docs.map((d) => d._id);
  }

  async create(input: CreateDocumentInput): Promise<DocumentRecord> {
    if (!Types.ObjectId.isValid(input.ownerId)) {
      throw new AppError("Invalid owner ID.", 400, "INVALID_ID");
    }
    await connectDB();
    return DocumentModel.create({
      ownerId: new Types.ObjectId(input.ownerId),
      lineageId: input.lineageId,
      name: input.name,
      mimeType: input.mimeType,
      sizeBytes: input.sizeBytes,
      gridFsFileId: input.gridFsFileId,
      version: input.version,
      pages: input.pages,
      tables: input.tables,
      status: input.status,
      ingestStage: input.ingestStage,
    });
  }

  async updateByIdAndOwner(
    docId: Types.ObjectId | string,
    ownerId: string,
    update: DocumentUpdateInput,
  ): Promise<number> {
    if (!Types.ObjectId.isValid(docId) || !Types.ObjectId.isValid(ownerId)) {
      return 0;
    }
    await connectDB();
    const res = await DocumentModel.updateOne({ _id: docId, ownerId }, { $set: update });
    return res.matchedCount;
  }

  async existsByIdAndOwner(docId: Types.ObjectId | string, ownerId: string): Promise<boolean> {
    if (!Types.ObjectId.isValid(docId) || !Types.ObjectId.isValid(ownerId)) {
      return false;
    }
    await connectDB();
    const exists = await DocumentModel.exists({ _id: docId, ownerId });
    return Boolean(exists);
  }

  async existsNewerCompletedInLineage(
    ownerId: string,
    lineageId: string,
    version: number,
  ): Promise<boolean> {
    if (!Types.ObjectId.isValid(ownerId)) {
      return false;
    }
    await connectDB();
    const exists = await DocumentModel.exists({
      ownerId,
      lineageId,
      version: { $gt: version },
      status: { $in: ["ready", "superseded"] },
    });
    return Boolean(exists);
  }

  async findOlderLineageDocIds(
    ownerId: string,
    lineageId: string,
    beforeVersion: number,
  ): Promise<Types.ObjectId[]> {
    if (!Types.ObjectId.isValid(ownerId)) {
      return [];
    }
    await connectDB();
    const retiredDocs = await DocumentModel.find({
      ownerId,
      lineageId,
      version: { $lt: beforeVersion },
      status: { $in: ["ready", "processing"] },
    }).select("_id");
    return retiredDocs.map((d) => d._id);
  }

  async markSupersededByIds(ids: Types.ObjectId[], ownerId: string): Promise<void> {
    if (ids.length === 0 || !Types.ObjectId.isValid(ownerId)) return;
    await connectDB();
    await DocumentModel.updateMany(
      { _id: { $in: ids }, ownerId },
      { $set: { status: "superseded" } },
    );
  }

  async deleteByIdAndOwner(docId: Types.ObjectId | string, ownerId: string): Promise<void> {
    if (!Types.ObjectId.isValid(docId) || !Types.ObjectId.isValid(ownerId)) {
      return;
    }
    await connectDB();
    await DocumentModel.deleteOne({ _id: docId, ownerId });
  }
}

export const documentRepository = new MongooseDocumentRepository();
