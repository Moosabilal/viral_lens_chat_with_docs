import { Router } from "express";
import { chatController } from "@/server/controllers/chat.controller";
import { requireAuthMiddleware } from "@/server/middleware/auth.middleware";

export const chatRouter = Router();

chatRouter.use(requireAuthMiddleware);

chatRouter.get("/", chatController.list);
chatRouter.post("/", chatController.create);
chatRouter.delete("/", chatController.clear);
