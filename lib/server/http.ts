import type { NextFunction, Request, Response } from "express";
import multer from "multer";
import { ZodError } from "zod";
import { AppError } from "./errors";

export function handleApiError(err: unknown, res: Response): Response {
  if (err instanceof AppError) {
    return res.status(err.status).json({ error: err.message, code: err.code });
  }

  if (err instanceof ZodError) {
    const first = err.issues[0];
    return res.status(400).json({
      error: first?.message || "Invalid request payload.",
      code: "VALIDATION_ERROR",
    });
  }

  if (err instanceof multer.MulterError) {
    if (err.code === "LIMIT_FILE_SIZE") {
      return res.status(413).json({
        error: "File exceeds the 25 MB upload limit.",
        code: "FILE_TOO_LARGE",
      });
    }
    return res.status(400).json({
      error: err.message || "Invalid multipart upload.",
      code: "UPLOAD_ERROR",
    });
  }

  if (
    err instanceof SyntaxError &&
    typeof err === "object" &&
    err !== null &&
    "status" in err &&
    (err as { status?: unknown }).status === 400
  ) {
    return res.status(400).json({
      error: "Invalid JSON request body.",
      code: "INVALID_JSON",
    });
  }

  if (
    typeof err === "object" &&
    err !== null &&
    "code" in err &&
    (err as { code?: unknown }).code === 11000
  ) {
    return res.status(409).json({
      error: "An account with this email already exists.",
      code: "EMAIL_IN_USE",
    });
  }

  console.error("[ViralLens API Error]", err);
  const message =
    err instanceof Error ? err.message : "An unexpected server error occurred.";
  return res.status(500).json({ error: message, code: "INTERNAL_ERROR" });
}

export function apiErrorMiddleware(
  err: unknown,
  _req: Request,
  res: Response,
  _next: NextFunction,
): void {
  if (res.headersSent) return;
  handleApiError(err, res);
}
