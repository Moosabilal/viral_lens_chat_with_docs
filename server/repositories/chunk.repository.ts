import { Types } from "mongoose";
import { connectDB } from "@/lib/server/db";
import { ChunkModel, type ChunkRecord } from "@/lib/server/models";

export type CreateChunkInput = {
  ownerId: Types.ObjectId;
  documentId: Types.ObjectId;
  docName: string;
  version: number;
  isCurrent: boolean;
  page: number;
  chunkIndex: number;
  kind: "text" | "table";
  before?: string;
  passage: string;
  after?: string;
  table?: {
    head: string[];
    rows: string[][];
    caption?: string;
  };
  searchableText: string;
  embedding?: number[];
  flaggedInstruction: boolean;
};

export interface IChunkRepository {
  findCurrentByOwnerAndDocuments(
    ownerId: Types.ObjectId,
    documentIds: Types.ObjectId[],
  ): Promise<ChunkRecord[]>;
  insertMany(chunks: CreateChunkInput[]): Promise<void>;
  markNotCurrentByDocumentIds(documentIds: Types.ObjectId[], ownerId: string): Promise<void>;
  deleteByDocumentAndOwner(documentId: Types.ObjectId | string, ownerId: string): Promise<void>;
}

export class MongooseChunkRepository implements IChunkRepository {
  async findCurrentByOwnerAndDocuments(
    ownerId: Types.ObjectId,
    documentIds: Types.ObjectId[],
  ): Promise<ChunkRecord[]> {
    if (documentIds.length === 0) return [];
    await connectDB();
    return ChunkModel.find({
      ownerId,
      documentId: { $in: documentIds },
      isCurrent: true,
    }).lean<ChunkRecord[]>();
  }

  async insertMany(chunks: CreateChunkInput[]): Promise<void> {
    if (chunks.length === 0) return;
    await connectDB();
    await ChunkModel.insertMany(chunks);
  }

  async markNotCurrentByDocumentIds(
    documentIds: Types.ObjectId[],
    ownerId: string,
  ): Promise<void> {
    if (documentIds.length === 0 || !Types.ObjectId.isValid(ownerId)) return;
    await connectDB();
    await ChunkModel.updateMany(
      { documentId: { $in: documentIds }, ownerId },
      { $set: { isCurrent: false } },
    );
  }

  async deleteByDocumentAndOwner(
    documentId: Types.ObjectId | string,
    ownerId: string,
  ): Promise<void> {
    if (!Types.ObjectId.isValid(documentId) || !Types.ObjectId.isValid(ownerId)) {
      return;
    }
    await connectDB();
    await ChunkModel.deleteMany({ documentId, ownerId });
  }
}

export const chunkRepository = new MongooseChunkRepository();
