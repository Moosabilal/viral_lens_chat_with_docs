import "./env";
import http from "node:http";
import express from "express";
import next from "next";
import { createApiRouter } from "./app";

const dev = process.env.NODE_ENV !== "production";
const hostname = process.env.HOSTNAME || "0.0.0.0";
const port = Number.parseInt(process.env.PORT || "3000", 10) || 3000;

async function main() {
  const nextApp = next({ dev, hostname, port });
  const handle = nextApp.getRequestHandler();

  await nextApp.prepare();

  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", 1);

  // Express API backend mounted at /api/*
  app.use("/api", createApiRouter());

  // Delegate all Next.js pages, static assets, and HMR requests to Next.js
  app.use((req, res) => {
    void handle(req, res);
  });

  const server = http.createServer(app);

  server.listen(port, hostname, () => {
    const displayHost = hostname === "0.0.0.0" ? "localhost" : hostname;
    console.log(
      `[ViralLens] Express + Next.js server listening on http://${displayHost}:${port} (${dev ? "development" : "production"})`,
    );
  });

  const shutdown = (signal: string) => {
    console.log(`[ViralLens] Received ${signal}, shutting down...`);
    server.close(() => {
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 5000).unref();
  };

  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
}

main().catch((err) => {
  console.error("[ViralLens] Failed to start server:", err);
  process.exit(1);
});
