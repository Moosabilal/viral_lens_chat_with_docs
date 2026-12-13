import { cookies, headers } from "next/headers";
import bcrypt from "bcryptjs";
import { SignJWT, jwtVerify } from "jose";
import { connectDB } from "./db";
import { UserModel } from "./models";
import { AuthError, ConfigError } from "./errors";
import type { UserPublic } from "@/lib/types";

export const SESSION_COOKIE_NAME = "vl_session";
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 7; // 7 days

function shouldUseSecureCookie(): boolean {
  if (process.env.COOKIE_SECURE === "true") return true;
  if (process.env.COOKIE_SECURE === "false") return false;
  try {
    const h = headers();
    const proto = h.get("x-forwarded-proto")?.split(",")[0]?.trim().toLowerCase();
    if (proto) return proto === "https";
  } catch {
    // Outside request context (e.g., unit tests)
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

export function setSessionCookie(token: string) {
  cookies().set(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    secure: shouldUseSecureCookie(),
    maxAge: SESSION_TTL_SECONDS,
  });
}

export function clearSessionCookie() {
  cookies().set(SESSION_COOKIE_NAME, "", {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    secure: shouldUseSecureCookie(),
    maxAge: 0,
  });
}

export async function getSessionUser(): Promise<UserPublic | null> {
  const token = cookies().get(SESSION_COOKIE_NAME)?.value;
  if (!token) return null;

  const parsed = await verifySessionToken(token);
  if (!parsed) return null;

  await connectDB();
  const userDoc = await UserModel.findById(parsed.id).select("_id name email").lean();
  if (!userDoc) return null;

  return {
    id: String(userDoc._id),
    name: userDoc.name,
    email: userDoc.email,
  };
}

export async function requireUser(): Promise<UserPublic> {
  const user = await getSessionUser();
  if (!user) {
    throw new AuthError("Please log in to continue.");
  }
  return user;
}
