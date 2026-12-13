import { Router } from "express";
import { getAiProvider } from "@/lib/server/ai";
import { connectDB } from "@/lib/server/db";

export const healthRouter = Router();

healthRouter.get("/", async (_req, res) => {
  const ai = getAiProvider();
  const hasJwtSecret = Boolean(
    (process.env.JWT_SECRET?.trim() || process.env.SESSION_SECRET?.trim() || "").length >= 16,
  );

  try {
    await connectDB();
    res.json({
      ok: true,
      database: "connected",
      authConfigured: hasJwtSecret,
      aiProvider: ai ? ai.kind : null,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Database connection failed.";
    res.status(503).json({
      ok: false,
      database: "disconnected",
      authConfigured: hasJwtSecret,
      aiProvider: ai ? ai.kind : null,
      error: message,
    });
  }
});
