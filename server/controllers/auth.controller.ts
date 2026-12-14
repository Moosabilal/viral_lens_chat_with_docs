import type { NextFunction, Request, Response } from "express";
import { z } from "zod";
import { clearSessionCookie, setSessionCookie } from "@/lib/server/auth";
import { AuthError } from "@/lib/server/errors";
import { authService, type AuthService } from "@/server/services/auth.service";

const SignupSchema = z.object({
  name: z.string().trim().min(1, "Name is required.").max(120, "Name is too long."),
  email: z.string().trim().email("Please enter a valid email address.").max(254),
  password: z
    .string()
    .min(8, "Password must be at least 8 characters.")
    .max(128, "Password is too long."),
});

const LoginSchema = z.object({
  email: z.string().trim().email("Please enter a valid email address."),
  password: z.string().min(1, "Password is required."),
});

export class AuthController {
  constructor(private readonly service: AuthService = authService) {}

  signup = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const parsed = SignupSchema.parse(req.body ?? {});
      const { user, token } = await this.service.signup(parsed);
      setSessionCookie(res, token, req);
      res.status(201).json({ user });
    } catch (err) {
      next(err);
    }
  };

  login = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const parsed = LoginSchema.parse(req.body ?? {});
      const { user, token } = await this.service.login(parsed);
      setSessionCookie(res, token, req);
      res.json({ user });
    } catch (err) {
      next(err);
    }
  };

  logout = (req: Request, res: Response, next: NextFunction): void => {
    try {
      clearSessionCookie(res, req);
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  };

  me = (req: Request, res: Response, next: NextFunction): void => {
    try {
      if (!req.user) {
        throw new AuthError("Please log in to continue.");
      }
      res.json({ user: req.user });
    } catch (err) {
      next(err);
    }
  };
}

export const authController = new AuthController();
