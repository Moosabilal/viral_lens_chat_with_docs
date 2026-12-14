import type { NextFunction, Request, Response } from "express";
import { z } from "zod";
import { AuthError } from "@/lib/server/errors";
import type { UserPublic } from "@/lib/types";
import { chatService, type ChatService } from "@/server/services/chat.service";

const ChatSchema = z.object({
  question: z
    .string()
    .trim()
    .min(1, "Please enter a question.")
    .max(4000, "Question is too long."),
});

function requireAuthenticatedUser(req: Request): UserPublic {
  if (!req.user) {
    throw new AuthError("Please log in to continue.");
  }
  return req.user;
}

export class ChatController {
  constructor(private readonly service: ChatService = chatService) {}

  list = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireAuthenticatedUser(req);
      const messages = await this.service.getHistory(user.id);
      res.json({ messages });
    } catch (err) {
      next(err);
    }
  };

  create = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireAuthenticatedUser(req);
      const { question } = ChatSchema.parse(req.body ?? {});
      const result = await this.service.sendMessage(user.id, question);
      res.json(result);
    } catch (err) {
      next(err);
    }
  };

  clear = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireAuthenticatedUser(req);
      const result = await this.service.clearHistory(user.id);
      res.json(result);
    } catch (err) {
      next(err);
    }
  };
}

export const chatController = new ChatController();
