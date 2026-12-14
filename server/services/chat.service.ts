import { Types } from "mongoose";
import { AppError } from "@/lib/server/errors";
import { toChatDTO } from "@/lib/server/models";
import { answerQuestionForUser } from "@/lib/server/rag";
import type { Answer, ChatMessage } from "@/lib/types";
import {
  chatRepository,
  type IChatRepository,
} from "@/server/repositories/chat.repository";

export type SendMessageResult = {
  answer: Answer;
  userMessage: ChatMessage;
  assistantMessage: ChatMessage;
};

export class ChatService {
  constructor(
    private readonly chats: IChatRepository = chatRepository,
    private readonly askRag: (ownerId: string, question: string) => Promise<Answer> = (
      ownerId,
      question,
    ) => answerQuestionForUser(ownerId, question),
  ) {}

  async getHistory(ownerId: string): Promise<ChatMessage[]> {
    if (!ownerId || !Types.ObjectId.isValid(ownerId)) {
      throw new AppError("Invalid owner ID.", 400, "INVALID_ID");
    }
    const messages = await this.chats.findRecentByOwner(ownerId, 100);
    return [...messages].reverse().map(toChatDTO);
  }

  async sendMessage(ownerId: string, question: string): Promise<SendMessageResult> {
    if (!ownerId || !Types.ObjectId.isValid(ownerId)) {
      throw new AppError("Invalid owner ID.", 400, "INVALID_ID");
    }
    const answer = await this.askRag(ownerId, question);

    const ownerObjectId = new Types.ObjectId(ownerId);
    const userMessage = await this.chats.createMessage({
      ownerId: ownerObjectId,
      role: "user",
      text: question,
    });
    const assistantMessage = await this.chats.createMessage({
      ownerId: ownerObjectId,
      role: "assistant",
      text: answer.text,
      answer,
    });

    return {
      answer,
      userMessage: toChatDTO(userMessage),
      assistantMessage: toChatDTO(assistantMessage),
    };
  }

  async clearHistory(ownerId: string): Promise<{ ok: true }> {
    if (!ownerId || !Types.ObjectId.isValid(ownerId)) {
      throw new AppError("Invalid owner ID.", 400, "INVALID_ID");
    }
    await this.chats.deleteByOwner(ownerId);
    return { ok: true };
  }
}

export const chatService = new ChatService();
