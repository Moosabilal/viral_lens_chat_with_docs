import type { Types } from "mongoose";
import { deleteGridFSFile, readGridFSBuffer, saveGridFSBuffer } from "@/lib/server/ingest";

export interface IFileStorageRepository {
  saveFile(
    filename: string,
    mimeType: string,
    buffer: Buffer,
    metadata: Record<string, unknown>,
  ): Promise<Types.ObjectId>;
  readFile(fileId: Types.ObjectId): Promise<Buffer>;
  deleteFile(fileId: Types.ObjectId): Promise<void>;
}

export class GridFSFileStorageRepository implements IFileStorageRepository {
  async saveFile(
    filename: string,
    mimeType: string,
    buffer: Buffer,
    metadata: Record<string, unknown>,
  ): Promise<Types.ObjectId> {
    return saveGridFSBuffer(filename, mimeType, buffer, metadata);
  }

  async readFile(fileId: Types.ObjectId): Promise<Buffer> {
    return readGridFSBuffer(fileId);
  }

  async deleteFile(fileId: Types.ObjectId): Promise<void> {
    return deleteGridFSFile(fileId);
  }
}

export const fileStorageRepository = new GridFSFileStorageRepository();
