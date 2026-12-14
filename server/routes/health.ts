import { Router } from "express";
import { healthController } from "@/server/controllers/health.controller";

export const healthRouter = Router();

healthRouter.get("/", healthController.check);
