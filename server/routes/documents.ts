import { Router } from "express";
import { documentController } from "@/server/controllers/document.controller";
import { requireAuthMiddleware } from "@/server/middleware/auth.middleware";
import { documentUploadMiddleware } from "@/server/middleware/upload.middleware";

export const documentsRouter = Router();

documentsRouter.use(requireAuthMiddleware);

documentsRouter.get("/", documentController.list);
documentsRouter.post("/", documentUploadMiddleware.single("file"), documentController.upload);
documentsRouter.get("/:id", documentController.getById);
documentsRouter.delete("/:id", documentController.remove);
