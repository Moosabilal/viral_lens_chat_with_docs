import type { NextFunction, Request, Response } from "express";
import { healthService, type HealthService } from "@/server/services/health.service";

export class HealthController {
  constructor(private readonly service: HealthService = healthService) {}

  check = async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const result = await this.service.getStatus();
      res.status(result.statusCode).json(result.payload);
    } catch (err) {
      next(err);
    }
  };
}

export const healthController = new HealthController();
