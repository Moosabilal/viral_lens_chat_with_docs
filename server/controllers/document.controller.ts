import type { NextFunction, Request, Response } from "express";
import { AuthError } from "@/lib/server/errors";
import type { UserPublic } from "@/lib/types";
import {
  documentService,
  type DocumentService,
} from "@/server/services/document.service";

function extractSingleParam(param: string | string[] | undefined): string {
  if (Array.isArray(param)) {
    return param[0] ?? "";
  }
  return param ?? "";
}

function requireAuthenticatedUser(req: Request): UserPublic {
  if (!req.user) {
    throw new AuthError("Please log in to continue.");
  }
  return req.user;
}

export class DocumentController {
  constructor(private readonly service: DocumentService = documentService) {}

  list = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireAuthenticatedUser(req);
      const documents = await this.service.listDocuments(user.id);
      res.json({ documents });
    } catch (err) {
      next(err);
    }
  };

  upload = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireAuthenticatedUser(req);
      const replaces = typeof req.body?.replaces === "string" ? req.body.replaces : undefined;
      const sync = req.query.sync === "true";

      const result = await this.service.uploadDocument({
        ownerId: user.id,
        file: req.file
          ? {
              originalname: req.file.originalname,
              mimetype: req.file.mimetype,
              size: req.file.size,
              buffer: req.file.buffer,
            }
          : undefined,
        replaces,
        sync,
      });

      res.status(result.statusCode).json({ document: result.document });
    } catch (err) {
      next(err);
    }
  };

  getById = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireAuthenticatedUser(req);
      const id = extractSingleParam(req.params.id);
      const document = await this.service.getDocumentById(user.id, id);
      res.json({ document });
    } catch (err) {
      next(err);
    }
  };

  remove = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireAuthenticatedUser(req);
      const id = extractSingleParam(req.params.id);
      const result = await this.service.deleteDocument(user.id, id);
      res.json(result);
    } catch (err) {
      next(err);
    }
  };
}

export const documentController = new DocumentController();
