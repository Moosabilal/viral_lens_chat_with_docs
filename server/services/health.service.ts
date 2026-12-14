import { getAiProvider } from "@/lib/server/ai";
import { loadEnvFiles } from "@/lib/server/env";
import {
  healthRepository,
  type IHealthRepository,
} from "@/server/repositories/health.repository";

export type HealthCheckResult = {
  statusCode: 200 | 503;
  payload: {
    ok: boolean;
    database: "connected" | "disconnected";
    authConfigured: boolean;
    aiProvider: "openai" | "gemini" | null;
    error?: string;
  };
};

export class HealthService {
  constructor(private readonly repository: IHealthRepository = healthRepository) {}

  async getStatus(): Promise<HealthCheckResult> {
    if (!process.env.JWT_SECRET?.trim() && !process.env.SESSION_SECRET?.trim()) {
      loadEnvFiles();
    }
    const ai = getAiProvider();
    const hasJwtSecret = Boolean(
      (process.env.JWT_SECRET?.trim() || process.env.SESSION_SECRET?.trim() || "").length >= 16,
    );

    try {
      await this.repository.checkConnection();
      return {
        statusCode: 200,
        payload: {
          ok: true,
          database: "connected",
          authConfigured: hasJwtSecret,
          aiProvider: ai ? ai.kind : null,
        },
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : "Database connection failed.";
      return {
        statusCode: 503,
        payload: {
          ok: false,
          database: "disconnected",
          authConfigured: hasJwtSecret,
          aiProvider: ai ? ai.kind : null,
          error: message,
        },
      };
    }
  }
}

export const healthService = new HealthService();
