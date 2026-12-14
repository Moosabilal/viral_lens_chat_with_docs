import mongoose, { Schema, type InferSchemaType, type Model, type Types } from "mongoose";
import type { Answer, Doc } from "@/lib/types";

const UserSchema = new Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 120 },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true, maxlength: 254 },
    passwordHash: { type: String, required: true },
  },
  { timestamps: true },
);

const DocumentSchema = new Schema(
  {
    ownerId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    lineageId: { type: String, required: true, index: true },
    name: { type: String, required: true, trim: true, maxlength: 300 },
    mimeType: { type: String, required: true },
    sizeBytes: { type: Number, required: true },
    gridFsFileId: { type: Schema.Types.ObjectId, required: true },
    version: { type: Number, required: true, default: 1, min: 1 },
    pages: { type: Number, required: true, default: 1, min: 1 },
    tables: { type: Number, required: true, default: 0, min: 0 },
    status: {
      type: String,
      enum: ["processing", "ready", "superseded", "failed"],
      required: true,
      default: "processing",
      index: true,
    },
    ingestStage: { type: Number, required: true, default: 0, min: 0, max: 3 },
    errorMessage: { type: String, required: false },
    untrustedNotice: { type: String, required: false },
  },
  { timestamps: true },
);

DocumentSchema.index({ ownerId: 1, status: 1, createdAt: -1 });
DocumentSchema.index({ ownerId: 1, lineageId: 1, version: -1 });

const TableSubSchema = new Schema(
  {
    head: { type: [String], required: true },
    rows: { type: [[String]], required: true },
    caption: { type: String, required: false },
  },
  { _id: false },
);

const ChunkSchema = new Schema(
  {
    ownerId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    documentId: { type: Schema.Types.ObjectId, ref: "Document", required: true, index: true },
    docName: { type: String, required: true },
    version: { type: Number, required: true },
    isCurrent: { type: Boolean, required: true, default: true, index: true },
    page: { type: Number, required: true, min: 1 },
    chunkIndex: { type: Number, required: true, min: 0 },
    kind: { type: String, enum: ["text", "table"], required: true },
    before: { type: String, required: false },
    passage: { type: String, required: true },
    after: { type: String, required: false },
    table: { type: TableSubSchema, required: false },
    searchableText: { type: String, required: true },
    embedding: { type: [Number], required: false },
    flaggedInstruction: { type: Boolean, required: true, default: false },
  },
  { timestamps: true },
);

ChunkSchema.index({ ownerId: 1, isCurrent: 1, documentId: 1 });
ChunkSchema.index({ searchableText: "text" });

const ChatMessageSchema = new Schema(
  {
    ownerId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    role: { type: String, enum: ["user", "assistant"], required: true },
    text: { type: String, required: true },
    answer: { type: Schema.Types.Mixed, required: false },
  },
  { timestamps: true },
);

ChatMessageSchema.index({ ownerId: 1, createdAt: 1 });

export type UserRecord = InferSchemaType<typeof UserSchema> & { _id: Types.ObjectId };
export type DocumentRecord = InferSchemaType<typeof DocumentSchema> & {
  _id: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
};
export type ChunkRecord = {
  _id: Types.ObjectId;
  ownerId: Types.ObjectId;
  documentId: Types.ObjectId;
  docName: string;
  version: number;
  isCurrent: boolean;
  page: number;
  chunkIndex: number;
  kind: "text" | "table";
  before?: string | null;
  passage: string;
  after?: string | null;
  table?: {
    head: string[];
    rows: string[][];
    caption?: string | null;
  } | null;
  searchableText: string;
  embedding?: number[];
  flaggedInstruction: boolean;
};

export type ChatMessageRecord = InferSchemaType<typeof ChatMessageSchema> & {
  _id: Types.ObjectId;
  createdAt: Date;
};

export const UserModel: Model<UserRecord> =
  (mongoose.models.User as Model<UserRecord>) || mongoose.model<UserRecord>("User", UserSchema);

export const DocumentModel: Model<DocumentRecord> =
  (mongoose.models.Document as Model<DocumentRecord>) ||
  mongoose.model<DocumentRecord>("Document", DocumentSchema);

export const ChunkModel: Model<ChunkRecord> =
  (mongoose.models.Chunk as Model<ChunkRecord>) || mongoose.model<ChunkRecord>("Chunk", ChunkSchema);

export const ChatMessageModel: Model<ChatMessageRecord> =
  (mongoose.models.ChatMessage as Model<ChatMessageRecord>) ||
  mongoose.model<ChatMessageRecord>("ChatMessage", ChatMessageSchema);

export function formatRelativeDate(date: Date | string): string {
  const d = typeof date === "string" ? new Date(date) : date;
  const diffMs = Date.now() - d.getTime();
  const mins = Math.floor(diffMs / 60_000);
  if (mins < 1) return "Just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days === 1) return "Yesterday";
  if (days < 7) return `${days} days ago`;
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

export function toDocDTO(doc: DocumentRecord): Doc {
  return {
    id: String(doc._id),
    name: doc.name,
    version: doc.version,
    pages: doc.pages,
    tables: doc.tables,
    status: doc.status,
    ingestStage: doc.ingestStage,
    errorMessage: doc.errorMessage ?? undefined,
    untrustedNotice: doc.untrustedNotice ?? undefined,
    updated: formatRelativeDate(doc.updatedAt ?? doc.createdAt ?? new Date()),
    createdAt: (doc.createdAt ?? new Date()).toISOString(),
    lineageId: doc.lineageId,
  };
}

export function toChatDTO(msg: ChatMessageRecord) {
  return {
    id: String(msg._id),
    role: msg.role as "user" | "assistant",
    text: msg.text,
    answer: msg.answer as Answer | undefined,
    createdAt: (msg.createdAt ?? new Date()).toISOString(),
  };
}
