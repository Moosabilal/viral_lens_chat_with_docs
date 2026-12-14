import { Router } from "express";
import { authController } from "@/server/controllers/auth.controller";
import { requireAuthMiddleware } from "@/server/middleware/auth.middleware";

export const authRouter = Router();

authRouter.post("/signup", authController.signup);
authRouter.post("/login", authController.login);
authRouter.post("/logout", authController.logout);
authRouter.get("/me", requireAuthMiddleware, authController.me);
