import { Types } from "mongoose";
import { connectDB, getGridFSBucket } from "./db";
import { ChunkModel, DocumentModel } from "./models";
import { parseDocumentBuffer } from "./parser";
import { scanPagesForInstructions } from "./security";
import { buildDocumentChunks } from "./chunker";
import { generateEmbeddings } from "./ai";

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
  const { documentId, ownerId, replacesId } = params;
  await connectDB();

  const doc = await DocumentModel.findOne({ _id: documentId, ownerId });
  if (!doc) return;

  try {
    // Stage 0: Reading pages
    await DocumentModel.updateOne(
      { _id: doc._id, ownerId },
      { $set: { ingestStage: 0, status: "processing" } },
    );
    const buffer = await readGridFSBuffer(doc.gridFsFileId);
    const parsed = await parseDocumentBuffer(buffer, doc.name, doc.mimeType);

    // Stage 1: Extracting tables & scanning untrusted instruction-like text
    await DocumentModel.updateOne(
      { _id: doc._id, ownerId },
      {
        $set: {
          ingestStage: 1,
          pages: parsed.pageCount,
          tables: parsed.tableCount,
        },
      },
    );

    const scan = scanPagesForInstructions(parsed.pages);
    const builtChunks = buildDocumentChunks(parsed);

    if (builtChunks.length === 0) {
      throw new Error("Document yielded no extractable passages.");
    }

    // Stage 2: Embedding passages
    await DocumentModel.updateOne(
      { _id: doc._id, ownerId },
      { $set: { ingestStage: 2 } },
    );

    const embeddings = await generateEmbeddings(
      builtChunks.map((c) => c.searchableText),
    );

    // Ensure document was not deleted while parsing/embedding was in flight
    const stillExistsBeforeInsert = await DocumentModel.exists({ _id: doc._id, ownerId });
    if (!stillExistsBeforeInsert) {
      return;
    }

    // Check whether a newer version in the same lineage already completed (handles out-of-order v1/v2 races)
    const newerCompletedExists = await DocumentModel.exists({
      ownerId,
      lineageId: doc.lineageId,
      version: { $gt: doc.version },
      status: { $in: ["ready", "superseded"] },
    });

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

    await ChunkModel.insertMany(chunkDocs);

    // Re-check document existence after insert in case DELETE ran concurrently with insertMany
    const stillExistsAfterInsert = await DocumentModel.exists({ _id: doc._id, ownerId });
    if (!stillExistsAfterInsert) {
      await ChunkModel.deleteMany({ documentId: doc._id, ownerId }).catch(() => {});
      return;
    }

    // Retire strictly older versions in the same lineage so they never answer future queries
    if (replacesId && shouldBeCurrent) {
      const retiredDocs = await DocumentModel.find({
        ownerId,
        lineageId: doc.lineageId,
        version: { $lt: doc.version },
        status: { $in: ["ready", "processing"] },
      }).select("_id");

      const retiredIds = retiredDocs.map((d) => d._id);
      if (retiredIds.length > 0) {
        await DocumentModel.updateMany(
          { _id: { $in: retiredIds }, ownerId },
          { $set: { status: "superseded" } },
        );
        await ChunkModel.updateMany(
          { documentId: { $in: retiredIds }, ownerId },
          { $set: { isCurrent: false } },
        );
      }
    }

    // Stage 3: Ready (or superseded if a newer version finished first)
    const updateRes = await DocumentModel.updateOne(
      { _id: doc._id, ownerId },
      {
        $set: {
          status: shouldBeCurrent ? "ready" : "superseded",
          ingestStage: 3,
          pages: parsed.pageCount,
          tables: parsed.tableCount,
          untrustedNotice: scan.notice,
        },
      },
    );

    if (updateRes.matchedCount === 0) {
      await ChunkModel.deleteMany({ documentId: doc._id, ownerId }).catch(() => {});
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to process document.";
    await ChunkModel.deleteMany({ documentId: doc._id, ownerId }).catch(() => {});
    await DocumentModel.updateOne(
      { _id: doc._id, ownerId },
      {
        $set: {
          status: "failed",
          errorMessage: message,
        },
      },
    ).catch(() => {});
  }
}
