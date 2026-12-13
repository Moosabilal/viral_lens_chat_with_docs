import { NextResponse } from "next/server";
import { z } from "zod";
import { connectDB } from "@/lib/server/db";
import { UserModel } from "@/lib/server/models";
import { hashPassword, setSessionCookie, signSessionToken } from "@/lib/server/auth";
import { AppError } from "@/lib/server/errors";
import { handleApiError } from "@/lib/server/http";

export const dynamic = "force-dynamic";

const SignupSchema = z.object({
  name: z.string().trim().min(1, "Name is required.").max(120, "Name is too long."),
  email: z.string().trim().email("Please enter a valid email address.").max(254),
  password: z
    .string()
    .min(8, "Password must be at least 8 characters.")
    .max(128, "Password is too long."),
});

export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => null);
    const parsed = SignupSchema.parse(body);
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
    setSessionCookie(token);

    return NextResponse.json({ user }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
