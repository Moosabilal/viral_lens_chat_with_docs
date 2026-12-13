import { NextResponse } from "next/server";
import { Types } from "mongoose";
import { z } from "zod";
import { requireUser } from "@/lib/server/auth";
import { connectDB } from "@/lib/server/db";
import { ChatMessageModel, toChatDTO } from "@/lib/server/models";
import { answerQuestionForUser } from "@/lib/server/rag";
import { handleApiError } from "@/lib/server/http";

export const dynamic = "force-dynamic";

const ChatSchema = z.object({
  question: z
    .string()
    .trim()
    .min(1, "Please enter a question.")
    .max(4000, "Question is too long."),
});

export async function GET() {
  try {
    const user = await requireUser();
    await connectDB();

    const messages = await ChatMessageModel.find({ ownerId: user.id })
      .sort({ createdAt: 1 })
      .limit(100)
      .exec();

    return NextResponse.json({
      messages: messages.map(toChatDTO),
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: Request) {
  try {
    const user = await requireUser();
    const body = await req.json().catch(() => null);
    const { question } = ChatSchema.parse(body);

    const answer = await answerQuestionForUser(user.id, question);

    const ownerObjectId = new Types.ObjectId(user.id);
    const userMessage = await ChatMessageModel.create({
      ownerId: ownerObjectId,
      role: "user",
      text: question,
    });
    const assistantMessage = await ChatMessageModel.create({
      ownerId: ownerObjectId,
      role: "assistant",
      text: answer.text,
      answer,
    });

    return NextResponse.json({
      answer,
      userMessage: toChatDTO(userMessage),
      assistantMessage: toChatDTO(assistantMessage),
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE() {
  try {
    const user = await requireUser();
    await connectDB();
    await ChatMessageModel.deleteMany({ ownerId: user.id });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
