import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { Types } from "mongoose";
import { requireUser } from "@/lib/server/auth";
import { connectDB } from "@/lib/server/db";
import { DocumentModel, toDocDTO } from "@/lib/server/models";
import { AppError } from "@/lib/server/errors";
import { handleApiError } from "@/lib/server/http";
import { deleteGridFSFile, processDocumentIngestion, saveGridFSBuffer } from "@/lib/server/ingest";

export const dynamic = "force-dynamic";

const MAX_FILE_BYTES = 25 * 1024 * 1024; // 25 MB
const ALLOWED_EXT = /\.(pdf|docx|txt|md|csv)$/i;

export async function GET() {
  try {
    const user = await requireUser();
    await connectDB();

    const docs = await DocumentModel.find({ ownerId: user.id })
      .sort({ createdAt: -1 })
      .exec();

    return NextResponse.json({
      documents: docs.map(toDocDTO),
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: Request) {
  try {
    const user = await requireUser();
    await connectDB();

    const formData = await req.formData();
    const fileEntry = formData.get("file");
    const replacesEntry = formData.get("replaces");

    if (!(fileEntry instanceof File)) {
      throw new AppError("No file provided in multipart upload.", 400, "MISSING_FILE");
    }

    if (fileEntry.size === 0) {
      throw new AppError("Uploaded file is empty.", 400, "EMPTY_FILE");
    }

    if (fileEntry.size > MAX_FILE_BYTES) {
      throw new AppError("File exceeds the 25 MB upload limit.", 413, "FILE_TOO_LARGE");
    }

    if (!ALLOWED_EXT.test(fileEntry.name)) {
      throw new AppError(
        `Unsupported file type "${fileEntry.name}". Please upload PDF, DOCX, or TXT.`,
        400,
        "UNSUPPORTED_FILE_TYPE",
      );
    }

    let replacesId: string | undefined;
    let lineageId: string = crypto.randomUUID();
    let version = 1;

    if (typeof replacesEntry === "string" && replacesEntry.trim().length > 0) {
      const candidateId = replacesEntry.trim();
      if (!Types.ObjectId.isValid(candidateId)) {
        throw new AppError("Invalid target document ID for version replacement.", 400, "INVALID_ID");
      }

      const targetDoc = await DocumentModel.findOne({
        _id: candidateId,
        ownerId: user.id,
      }).lean();

      if (!targetDoc) {
        throw new AppError("Target document to replace was not found.", 404, "NOT_FOUND");
      }

      replacesId = String(targetDoc._id);
      lineageId = targetDoc.lineageId;

      const latestInLineage = await DocumentModel.findOne({
        ownerId: user.id,
        lineageId,
      })
        .sort({ version: -1 })
        .select("version")
        .lean();

      version = (latestInLineage?.version ?? targetDoc.version) + 1;
    }

    const safeName =
      fileEntry.name
        .split(/[\\/]/)
        .pop()
        ?.replace(/[\u0000-\u001f\u007f]/g, "")
        .trim() || "document";

    const arrayBuffer = await fileEntry.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);
    const mimeType = fileEntry.type || "application/octet-stream";

    const gridFsFileId = await saveGridFSBuffer(safeName, mimeType, buffer, {
      ownerId: user.id,
      lineageId,
      version,
    });

    let created;
    try {
      created = await DocumentModel.create({
        ownerId: new Types.ObjectId(user.id),
        lineageId,
        name: safeName,
        mimeType,
        sizeBytes: fileEntry.size,
        gridFsFileId,
        version,
        pages: 1,
        tables: 0,
        status: "processing",
        ingestStage: 0,
      });
    } catch (createErr) {
      await deleteGridFSFile(gridFsFileId).catch(() => {});
      throw createErr;
    }

    const docId = String(created._id);
    const url = new URL(req.url);
    const sync = url.searchParams.get("sync") === "true";

    if (sync) {
      await processDocumentIngestion({
        documentId: docId,
        ownerId: user.id,
        replacesId,
      });
      const updated = await DocumentModel.findOne({ _id: docId, ownerId: user.id });
      return NextResponse.json(
        { document: updated ? toDocDTO(updated) : toDocDTO(created) },
        { status: 201 },
      );
    }

    void processDocumentIngestion({
      documentId: docId,
      ownerId: user.id,
      replacesId,
    });

    return NextResponse.json({ document: toDocDTO(created) }, { status: 202 });
  } catch (err) {
    return handleApiError(err);
  }
}
