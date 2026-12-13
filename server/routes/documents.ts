import crypto from "node:crypto";
import { Router } from "express";
import { Types } from "mongoose";
import multer from "multer";
import { requireAuthMiddleware } from "@/lib/server/auth";
import { connectDB } from "@/lib/server/db";
import { AppError } from "@/lib/server/errors";
import {
  deleteGridFSFile,
  processDocumentIngestion,
  saveGridFSBuffer,
} from "@/lib/server/ingest";
import { ChunkModel, DocumentModel, toDocDTO } from "@/lib/server/models";

const MAX_FILE_BYTES = 25 * 1024 * 1024; // 25 MB
const ALLOWED_EXT = /\.(pdf|docx|txt|md|csv)$/i;

const upload = multer({
  storage: multer.memoryStorage(),
  defParamCharset: "utf8",
  limits: {
    fileSize: MAX_FILE_BYTES,
    files: 1,
  },
  fileFilter: (_req, file, cb) => {
    if (!ALLOWED_EXT.test(file.originalname)) {
      cb(
        new AppError(
          `Unsupported file type "${file.originalname}". Please upload PDF, DOCX, or TXT.`,
          400,
          "UNSUPPORTED_FILE_TYPE",
        ),
      );
      return;
    }
    cb(null, true);
  },
});

export const documentsRouter = Router();

documentsRouter.use(requireAuthMiddleware);

documentsRouter.get("/", async (req, res, next) => {
  try {
    const user = req.user!;
    await connectDB();

    const docs = await DocumentModel.find({ ownerId: user.id })
      .sort({ createdAt: -1 })
      .exec();

    res.json({
      documents: docs.map(toDocDTO),
    });
  } catch (err) {
    next(err);
  }
});

documentsRouter.post("/", upload.single("file"), async (req, res, next) => {
  try {
    const user = req.user!;
    await connectDB();

    const file = req.file;
    const replacesEntry =
      typeof req.body?.replaces === "string" ? req.body.replaces : undefined;

    if (!file) {
      throw new AppError("No file provided in multipart upload.", 400, "MISSING_FILE");
    }

    if (file.size === 0 || file.buffer.length === 0) {
      throw new AppError("Uploaded file is empty.", 400, "EMPTY_FILE");
    }

    if (file.size > MAX_FILE_BYTES) {
      throw new AppError("File exceeds the 25 MB upload limit.", 413, "FILE_TOO_LARGE");
    }

    if (!ALLOWED_EXT.test(file.originalname)) {
      throw new AppError(
        `Unsupported file type "${file.originalname}". Please upload PDF, DOCX, or TXT.`,
        400,
        "UNSUPPORTED_FILE_TYPE",
      );
    }

    let replacesId: string | undefined;
    let lineageId: string = crypto.randomUUID();
    let version = 1;

    if (replacesEntry && replacesEntry.trim().length > 0) {
      const candidateId = replacesEntry.trim();
      if (!Types.ObjectId.isValid(candidateId)) {
        throw new AppError(
          "Invalid target document ID for version replacement.",
          400,
          "INVALID_ID",
        );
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
      file.originalname
        .split(/[\\/]/)
        .pop()
        ?.replace(/[\u0000-\u001f\u007f]/g, "")
        .trim() || "document";

    const mimeType = file.mimetype || "application/octet-stream";

    const gridFsFileId = await saveGridFSBuffer(safeName, mimeType, file.buffer, {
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
        sizeBytes: file.size,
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
    const sync = req.query.sync === "true";

    if (sync) {
      await processDocumentIngestion({
        documentId: docId,
        ownerId: user.id,
        replacesId,
      });
      const updated = await DocumentModel.findOne({ _id: docId, ownerId: user.id });
      res.status(201).json({
        document: updated ? toDocDTO(updated) : toDocDTO(created),
      });
      return;
    }

    void processDocumentIngestion({
      documentId: docId,
      ownerId: user.id,
      replacesId,
    });

    res.status(202).json({ document: toDocDTO(created) });
  } catch (err) {
    next(err);
  }
});

documentsRouter.get("/:id", async (req, res, next) => {
  try {
    const user = req.user!;
    const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
    if (!id || !Types.ObjectId.isValid(id)) {
      throw new AppError("Invalid document ID.", 400, "INVALID_ID");
    }

    await connectDB();
    const doc = await DocumentModel.findOne({ _id: id, ownerId: user.id });
    if (!doc) {
      throw new AppError("Document not found.", 404, "NOT_FOUND");
    }

    res.json({ document: toDocDTO(doc) });
  } catch (err) {
    next(err);
  }
});

documentsRouter.delete("/:id", async (req, res, next) => {
  try {
    const user = req.user!;
    const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
    if (!id || !Types.ObjectId.isValid(id)) {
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

    res.json({ ok: true, deletedId: id });
  } catch (err) {
    next(err);
  }
});
