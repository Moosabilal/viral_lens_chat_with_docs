import { NextResponse } from "next/server";
import { Types } from "mongoose";
import { requireUser } from "@/lib/server/auth";
import { connectDB } from "@/lib/server/db";
import { ChunkModel, DocumentModel, toDocDTO } from "@/lib/server/models";
import { AppError } from "@/lib/server/errors";
import { handleApiError } from "@/lib/server/http";
import { deleteGridFSFile } from "@/lib/server/ingest";

export const dynamic = "force-dynamic";

export async function GET(
  _req: Request,
  context: { params: { id: string } },
) {
  try {
    const user = await requireUser();
    const { id } = context.params;
    if (!Types.ObjectId.isValid(id)) {
      throw new AppError("Invalid document ID.", 400, "INVALID_ID");
    }

    await connectDB();
    const doc = await DocumentModel.findOne({ _id: id, ownerId: user.id });
    if (!doc) {
      throw new AppError("Document not found.", 404, "NOT_FOUND");
    }

    return NextResponse.json({ document: toDocDTO(doc) });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(
  _req: Request,
  context: { params: { id: string } },
) {
  try {
    const user = await requireUser();
    const { id } = context.params;
    if (!Types.ObjectId.isValid(id)) {
      throw new AppError("Invalid document ID.", 400, "INVALID_ID");
    }

    await connectDB();
    const doc = await DocumentModel.findOne({ _id: id, ownerId: user.id });
    if (!doc) {
      throw new AppError("Document not found.", 404, "NOT_FOUND");
    }

    // Permanently delete extracted chunks, raw GridFS file, and document metadata
    await ChunkModel.deleteMany({ documentId: doc._id, ownerId: user.id });
    await deleteGridFSFile(doc.gridFsFileId);
    await DocumentModel.deleteOne({ _id: doc._id, ownerId: user.id });

    return NextResponse.json({ ok: true, deletedId: id });
  } catch (err) {
    return handleApiError(err);
  }
}
