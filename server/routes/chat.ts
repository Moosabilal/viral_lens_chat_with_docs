import { Router } from "express";
import { Types } from "mongoose";
import { z } from "zod";
import { requireAuthMiddleware } from "@/lib/server/auth";
import { connectDB } from "@/lib/server/db";
import { ChatMessageModel, toChatDTO } from "@/lib/server/models";
import { answerQuestionForUser } from "@/lib/server/rag";

const ChatSchema = z.object({
  question: z
    .string()
    .trim()
    .min(1, "Please enter a question.")
    .max(4000, "Question is too long."),
});

export const chatRouter = Router();

chatRouter.use(requireAuthMiddleware);

chatRouter.get("/", async (req, res, next) => {
  try {
    const user = req.user!;
    await connectDB();

    const messages = await ChatMessageModel.find({ ownerId: user.id })
      .sort({ createdAt: -1, _id: -1 })
      .limit(100)
      .exec();

    messages.reverse();

    res.json({
      messages: messages.map(toChatDTO),
    });
  } catch (err) {
    next(err);
  }
});

chatRouter.post("/", async (req, res, next) => {
  try {
    const user = req.user!;
    const { question } = ChatSchema.parse(req.body ?? {});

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

    res.json({
      answer,
      userMessage: toChatDTO(userMessage),
      assistantMessage: toChatDTO(assistantMessage),
    });
  } catch (err) {
    next(err);
  }
});

chatRouter.delete("/", async (req, res, next) => {
  try {
    const user = req.user!;
    await connectDB();
    await ChatMessageModel.deleteMany({ ownerId: user.id });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});
