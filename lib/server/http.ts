import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { AppError } from "./errors";

export function handleApiError(err: unknown) {
  if (err instanceof AppError) {
    return NextResponse.json(
      { error: err.message, code: err.code },
      { status: err.status },
    );
  }
  if (err instanceof ZodError) {
    const first = err.issues[0];
    return NextResponse.json(
      { error: first?.message || "Invalid request payload.", code: "VALIDATION_ERROR" },
      { status: 400 },
    );
  }

  console.error("[ViralLens API Error]", err);
  const message =
    err instanceof Error ? err.message : "An unexpected server error occurred.";
  return NextResponse.json(
    { error: message, code: "INTERNAL_ERROR" },
    { status: 500 },
  );
}
