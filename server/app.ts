import cookieParser from "cookie-parser";
import express, { Router, type Express } from "express";
import { apiErrorMiddleware } from "@/lib/server/http";
import { authRouter } from "./routes/auth";
import { chatRouter } from "./routes/chat";
import { documentsRouter } from "./routes/documents";
import { healthRouter } from "./routes/health";

export function createApiRouter(): Router {
  const api = Router();

  api.use(cookieParser());
  api.use(express.json({ limit: "1mb" }));

  api.use("/health", healthRouter);
  api.use("/auth", authRouter);
  api.use("/documents", documentsRouter);
  api.use("/chat", chatRouter);

  api.use((_req, res) => {
    res.status(404).json({ error: "API route not found.", code: "NOT_FOUND" });
  });

  api.use(apiErrorMiddleware);
  return api;
}

export function createApiApp(): Express {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", 1);
  app.use("/api", createApiRouter());
  return app;
}
