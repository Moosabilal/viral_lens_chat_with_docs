import { NextResponse } from "next/server";
import { connectDB } from "@/lib/server/db";
import { getAiProvider } from "@/lib/server/ai";

export const dynamic = "force-dynamic";

export async function GET() {
  const ai = getAiProvider();
  const hasJwtSecret = Boolean(
    (process.env.JWT_SECRET?.trim() || process.env.SESSION_SECRET?.trim() || "").length >= 16,
  );

  try {
    await connectDB();
    return NextResponse.json({
      ok: true,
      database: "connected",
      authConfigured: hasJwtSecret,
      aiProvider: ai ? ai.kind : null,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Database connection failed.";
    return NextResponse.json(
      {
        ok: false,
        database: "disconnected",
        authConfigured: hasJwtSecret,
        aiProvider: ai ? ai.kind : null,
        error: message,
      },
      { status: 503 },
    );
  }
}
