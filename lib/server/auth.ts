import type { NextFunction, Request, Response } from "express";
import bcrypt from "bcryptjs";
import { SignJWT, jwtVerify } from "jose";
import { Types } from "mongoose";
import { connectDB } from "./db";
import { UserModel } from "./models";
import { AuthError, ConfigError } from "./errors";
import type { UserPublic } from "@/lib/types";

declare global {
  namespace Express {
    interface Request {
      user?: UserPublic;
    }
  }
}

export const SESSION_COOKIE_NAME = "vl_session";
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 7; // 7 days

export function shouldUseSecureCookie(req?: Request): boolean {
  if (process.env.COOKIE_SECURE === "true") return true;
  if (process.env.COOKIE_SECURE === "false") return false;
  if (req) {
    const forwardedProto = req.headers["x-forwarded-proto"];
    const firstProto = (Array.isArray(forwardedProto) ? forwardedProto[0] : forwardedProto)
      ?.split(",")[0]
      ?.trim()
      .toLowerCase();
    if (firstProto) return firstProto === "https";
    if (req.secure) return true;
  }
  return false;
}

function getJwtSecretBytes(): Uint8Array {
  const raw = process.env.JWT_SECRET?.trim() || process.env.SESSION_SECRET?.trim();
  if (!raw || raw.length < 16) {
    throw new ConfigError(
      "JWT_SECRET is not configured (must be at least 16 characters). Paste JWT_SECRET into .env.",
    );
  }
  return new TextEncoder().encode(raw);
}

export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, 12);
}

export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  return bcrypt.compare(password, hash);
}

export async function signSessionToken(user: UserPublic): Promise<string> {
  const secret = getJwtSecretBytes();
  return new SignJWT({ email: user.email, name: user.name })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(user.id)
    .setIssuedAt()
    .setExpirationTime(`${SESSION_TTL_SECONDS}s`)
    .sign(secret);
}

export async function verifySessionToken(token: string): Promise<UserPublic | null> {
  try {
    const secret = getJwtSecretBytes();
    const { payload } = await jwtVerify(token, secret, { algorithms: ["HS256"] });
    if (!payload.sub || typeof payload.email !== "string" || typeof payload.name !== "string") {
      return null;
    }
    return {
      id: payload.sub,
      email: payload.email,
      name: payload.name,
    };
  } catch (err) {
    if (err instanceof ConfigError) throw err;
    return null;
  }
}

export function setSessionCookie(res: Response, token: string, req?: Request): void {
  res.cookie(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    secure: shouldUseSecureCookie(req),
    maxAge: SESSION_TTL_SECONDS * 1000,
  });
}

export function clearSessionCookie(res: Response, req?: Request): void {
  res.clearCookie(SESSION_COOKIE_NAME, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    secure: shouldUseSecureCookie(req),
  });
}

function extractSessionToken(req: Request): string | null {
  const fromCookieParser = req.cookies?.[SESSION_COOKIE_NAME];
  if (typeof fromCookieParser === "string" && fromCookieParser.length > 0) {
    return fromCookieParser;
  }

  const rawHeader = req.headers.cookie;
  if (!rawHeader) return null;

  for (const part of rawHeader.split(";")) {
    const eqIdx = part.indexOf("=");
    if (eqIdx === -1) continue;
    const key = part.slice(0, eqIdx).trim();
    if (key === SESSION_COOKIE_NAME) {
      const val = part.slice(eqIdx + 1).trim();
      try {
        return decodeURIComponent(val);
      } catch {
        return val;
      }
    }
  }
  return null;
}

export async function getSessionUser(req: Request): Promise<UserPublic | null> {
  const token = extractSessionToken(req);
  if (!token) return null;

  const parsed = await verifySessionToken(token);
  if (!parsed || !Types.ObjectId.isValid(parsed.id)) return null;

  await connectDB();
  const userDoc = await UserModel.findById(parsed.id).select("_id name email").lean();
  if (!userDoc) return null;

  return {
    id: String(userDoc._id),
    name: userDoc.name,
    email: userDoc.email,
  };
}

export async function requireUser(req: Request): Promise<UserPublic> {
  const user = await getSessionUser(req);
  if (!user) {
    throw new AuthError("Please log in to continue.");
  }
  return user;
}

export async function requireAuthMiddleware(
  req: Request,
  _res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    req.user = await requireUser(req);
    next();
  } catch (err) {
    next(err);
  }
}
