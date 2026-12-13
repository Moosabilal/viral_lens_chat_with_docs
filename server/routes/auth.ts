import { Router } from "express";
import { z } from "zod";
import {
  clearSessionCookie,
  hashPassword,
  requireAuthMiddleware,
  setSessionCookie,
  signSessionToken,
  verifyPassword,
} from "@/lib/server/auth";
import { connectDB } from "@/lib/server/db";
import { AppError } from "@/lib/server/errors";
import { UserModel } from "@/lib/server/models";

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

export const authRouter = Router();

authRouter.post("/signup", async (req, res, next) => {
  try {
    const parsed = SignupSchema.parse(req.body ?? {});
    const email = parsed.email.toLowerCase();

    await connectDB();

    const existing = await UserModel.findOne({ email }).select("_id").lean();
    if (existing) {
      throw new AppError("An account with this email already exists.", 409, "EMAIL_IN_USE");
    }

    const passwordHash = await hashPassword(parsed.password);
    const created = await UserModel.create({
      name: parsed.name,
      email,
      passwordHash,
    });

    const user = {
      id: String(created._id),
      name: created.name,
      email: created.email,
    };

    const token = await signSessionToken(user);
    setSessionCookie(res, token, req);

    res.status(201).json({ user });
  } catch (err) {
    next(err);
  }
});

authRouter.post("/login", async (req, res, next) => {
  try {
    const parsed = LoginSchema.parse(req.body ?? {});
    const email = parsed.email.toLowerCase();

    await connectDB();

    const found = await UserModel.findOne({ email }).lean();
    if (!found) {
      throw new AppError("Invalid email or password.", 401, "INVALID_CREDENTIALS");
    }

    const valid = await verifyPassword(parsed.password, found.passwordHash);
    if (!valid) {
      throw new AppError("Invalid email or password.", 401, "INVALID_CREDENTIALS");
    }

    const user = {
      id: String(found._id),
      name: found.name,
      email: found.email,
    };

    const token = await signSessionToken(user);
    setSessionCookie(res, token, req);

    res.json({ user });
  } catch (err) {
    next(err);
  }
});

authRouter.post("/logout", (req, res) => {
  clearSessionCookie(res, req);
  res.json({ ok: true });
});

authRouter.get("/me", requireAuthMiddleware, (req, res) => {
  res.json({ user: req.user });
});
