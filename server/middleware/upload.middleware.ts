import multer from "multer";
import { AppError } from "@/lib/server/errors";
import {
  ALLOWED_DOCUMENT_EXT,
  MAX_DOCUMENT_BYTES,
  sanitizeDocumentFilename,
} from "@/server/services/document.service";

export const documentUploadMiddleware = multer({
  storage: multer.memoryStorage(),
  defParamCharset: "utf8",
  limits: {
    fileSize: MAX_DOCUMENT_BYTES,
    files: 1,
  },
  fileFilter: (_req, file, cb) => {
    const safeName = sanitizeDocumentFilename(file.originalname);
    if (!ALLOWED_DOCUMENT_EXT.test(safeName)) {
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
