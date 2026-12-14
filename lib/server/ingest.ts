import { Types } from "mongoose";
import { getGridFSBucket } from "./db";

export async function readGridFSBuffer(fileId: Types.ObjectId): Promise<Buffer> {
  const bucket = await getGridFSBucket();
  const stream = bucket.openDownloadStream(fileId);
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

export async function saveGridFSBuffer(
  filename: string,
  mimeType: string,
  buffer: Buffer,
  metadata: Record<string, unknown>,
): Promise<Types.ObjectId> {
  const bucket = await getGridFSBucket();
  const uploadStream = bucket.openUploadStream(filename, {
    metadata: { ...metadata, mimeType },
  });

  await new Promise<void>((resolve, reject) => {
    uploadStream.on("finish", () => resolve());
    uploadStream.on("error", (err) => reject(err));
    uploadStream.end(buffer);
  });

  return uploadStream.id as Types.ObjectId;
}

export async function deleteGridFSFile(fileId: Types.ObjectId): Promise<void> {
  const bucket = await getGridFSBucket();
  try {
    await bucket.delete(fileId);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (!/FileNotFound|not found/i.test(message)) {
      throw err;
    }
  }
}

export async function processDocumentIngestion(params: {
  documentId: string;
  ownerId: string;
  replacesId?: string;
}): Promise<void> {
  const { ingestionService } = await import("@/server/services/ingestion.service");
  return ingestionService.processDocumentIngestion(params);
}
