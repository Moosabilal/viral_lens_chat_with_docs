import { Types } from "mongoose";
import { connectDB } from "@/lib/server/db";
import { ChatMessageModel, type ChatMessageRecord } from "@/lib/server/models";
import type { Answer } from "@/lib/types";

export type CreateChatMessageInput = {
  ownerId: Types.ObjectId;
  role: "user" | "assistant";
  text: string;
  answer?: Answer;
};

export interface IChatRepository {
  findRecentByOwner(ownerId: string, limit?: number): Promise<ChatMessageRecord[]>;
  createMessage(input: CreateChatMessageInput): Promise<ChatMessageRecord>;
  deleteByOwner(ownerId: string): Promise<void>;
}

export class MongooseChatRepository implements IChatRepository {
  async findRecentByOwner(ownerId: string, limit = 100): Promise<ChatMessageRecord[]> {
    if (!Types.ObjectId.isValid(ownerId)) {
      return [];
    }
    const safeLimit = Math.max(1, Math.min(500, Math.floor(limit)));
    await connectDB();
    return ChatMessageModel.find({ ownerId })
      .sort({ createdAt: -1, _id: -1 })
      .limit(safeLimit)
      .exec();
  }

  async createMessage(input: CreateChatMessageInput): Promise<ChatMessageRecord> {
    await connectDB();
    return ChatMessageModel.create({
      ownerId: input.ownerId,
      role: input.role,
      text: input.text,
      ...(input.answer !== undefined ? { answer: input.answer } : {}),
    });
  }

  async deleteByOwner(ownerId: string): Promise<void> {
    if (!Types.ObjectId.isValid(ownerId)) {
      return;
    }
    await connectDB();
    await ChatMessageModel.deleteMany({ ownerId });
  }
}

export const chatRepository = new MongooseChatRepository();
