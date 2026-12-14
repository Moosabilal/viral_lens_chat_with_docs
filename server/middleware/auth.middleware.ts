import type { NextFunction, Request, Response } from "express";
import { extractSessionToken } from "@/lib/server/auth";
import { AuthError } from "@/lib/server/errors";
import { authService, type AuthService } from "@/server/services/auth.service";

export function createRequireAuthMiddleware(service: AuthService = authService) {
  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    try {
      const token = extractSessionToken(req);
      if (!token) {
        throw new AuthError("Please log in to continue.");
      }
      const user = await service.authenticateToken(token);
      if (!user) {
        throw new AuthError("Please log in to continue.");
      }
      req.user = user;
      next();
    } catch (err) {
      next(err);
    }
  };
}

export const requireAuthMiddleware = createRequireAuthMiddleware();
