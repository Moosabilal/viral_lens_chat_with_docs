import { NextResponse } from "next/server";
import { z } from "zod";
import { connectDB } from "@/lib/server/db";
import { UserModel } from "@/lib/server/models";
import { setSessionCookie, signSessionToken, verifyPassword } from "@/lib/server/auth";
import { AppError } from "@/lib/server/errors";
import { handleApiError } from "@/lib/server/http";

export const dynamic = "force-dynamic";

const LoginSchema = z.object({
  email: z.string().trim().email("Please enter a valid email address."),
  password: z.string().min(1, "Password is required."),
});

export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => null);
    const parsed = LoginSchema.parse(body);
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
    setSessionCookie(token);

    return NextResponse.json({ user });
  } catch (err) {
    return handleApiError(err);
  }
}
