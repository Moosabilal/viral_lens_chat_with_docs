import http from "node:http";
import type { AddressInfo } from "node:net";
import { Types } from "mongoose";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createApiApp } from "../server/app";
import * as dbMod from "@/lib/server/db";
import * as ingestMod from "@/lib/server/ingest";
import * as ragMod from "@/lib/server/rag";
import { hashPassword, signSessionToken } from "@/lib/server/auth";
import { ChatMessageModel, ChunkModel, DocumentModel, UserModel } from "@/lib/server/models";

describe("Express HTTP API routes", () => {
  let server: http.Server;
  let baseUrl: string;
  const originalJwtSecret = process.env.JWT_SECRET;

  beforeAll(async () => {
    const app = createApiApp();
    server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve())),
    );
  });

  beforeEach(() => {
    process.env.JWT_SECRET = "test-express-secret-key-at-least-32-chars";
  });

  afterEach(() => {
    vi.restoreAllMocks();
    if (originalJwtSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = originalJwtSecret;
  });

  it("GET /api/health reports connected (200) and disconnected (503)", async () => {
    vi.spyOn(dbMod, "connectDB").mockResolvedValueOnce({} as never);
    const okRes = await fetch(`${baseUrl}/api/health`);
    expect(okRes.status).toBe(200);
    const okJson = (await okRes.json()) as { ok: boolean; database: string; authConfigured: boolean };
    expect(okJson.ok).toBe(true);
    expect(okJson.database).toBe("connected");
    expect(okJson.authConfigured).toBe(true);

    vi.spyOn(dbMod, "connectDB").mockRejectedValueOnce(new Error("ECONNREFUSED"));
    const failRes = await fetch(`${baseUrl}/api/health`);
    expect(failRes.status).toBe(503);
    const failJson = (await failRes.json()) as { ok: boolean; database: string; error: string };
    expect(failJson.ok).toBe(false);
    expect(failJson.database).toBe("disconnected");
    expect(failJson.error).toContain("ECONNREFUSED");
  });

  it("returns JSON 404 for unknown /api/* endpoints", async () => {
    const res = await fetch(`${baseUrl}/api/does-not-exist`);
    expect(res.status).toBe(404);
    const json = (await res.json()) as { code: string };
    expect(json.code).toBe("NOT_FOUND");
  });

  it("handles signup, login, me, and logout with httpOnly cookies", async () => {
    vi.spyOn(dbMod, "connectDB").mockResolvedValue({} as never);
    const userId = new Types.ObjectId();

    // Signup validation error
    const badSignup = await fetch(`${baseUrl}/api/auth/signup`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Ada", email: "not-an-email", password: "short" }),
    });
    expect(badSignup.status).toBe(400);

    // Malformed JSON
    const badJson = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{bad-json",
    });
    expect(badJson.status).toBe(400);

    // Successful signup
    vi.spyOn(UserModel, "findOne").mockReturnValueOnce({
      select: vi.fn().mockReturnValue({
        lean: vi.fn().mockResolvedValue(null),
      }),
    } as never);
    vi.spyOn(UserModel, "create").mockResolvedValueOnce({
      _id: userId,
      name: "Ada Lovelace",
      email: "ada@example.com",
    } as never);

    const signupRes = await fetch(`${baseUrl}/api/auth/signup`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Ada Lovelace",
        email: "Ada@Example.com",
        password: "correct-horse-battery",
      }),
    });
    expect(signupRes.status).toBe(201);
    const setCookie = signupRes.headers.get("set-cookie") || "";
    expect(setCookie).toContain("vl_session=");
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie).not.toContain("Secure");

    const cookiePair = setCookie.split(";")[0];

    // GET /api/auth/me without cookie -> 401
    const unauthMe = await fetch(`${baseUrl}/api/auth/me`);
    expect(unauthMe.status).toBe(401);

    // GET /api/auth/me with cookie -> 200
    vi.spyOn(UserModel, "findById").mockReturnValueOnce({
      select: vi.fn().mockReturnValue({
        lean: vi.fn().mockResolvedValue({
          _id: userId,
          name: "Ada Lovelace",
          email: "ada@example.com",
        }),
      }),
    } as never);

    const authMe = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Cookie: cookiePair },
    });
    expect(authMe.status).toBe(200);
    const meBody = (await authMe.json()) as { user: { id: string; email: string } };
    expect(meBody.user.email).toBe("ada@example.com");

    // Login sets Secure when x-forwarded-proto is https
    const pwHash = await hashPassword("correct-horse-battery");
    vi.spyOn(UserModel, "findOne").mockReturnValueOnce({
      lean: vi.fn().mockResolvedValue({
        _id: userId,
        name: "Ada Lovelace",
        email: "ada@example.com",
        passwordHash: pwHash,
      }),
    } as never);

    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-forwarded-proto": "https",
      },
      body: JSON.stringify({
        email: "ada@example.com",
        password: "correct-horse-battery",
      }),
    });
    expect(loginRes.status).toBe(200);
    expect(loginRes.headers.get("set-cookie")).toContain("Secure");

    // Logout clears cookie
    const logoutRes = await fetch(`${baseUrl}/api/auth/logout`, { method: "POST" });
    expect(logoutRes.status).toBe(200);
    expect(logoutRes.headers.get("set-cookie")).toContain("vl_session=;");
  });

  it("enforces auth, file validation, upload, version replacement, and deletion on /api/documents", async () => {
    vi.spyOn(dbMod, "connectDB").mockResolvedValue({} as never);
    const userId = new Types.ObjectId();
    const user = { id: userId.toHexString(), name: "Ada", email: "ada@example.com" };
    const token = await signSessionToken(user);
    const cookieHeader = `vl_session=${token}`;

    // Unauthenticated request fails before multer/DB
    const unauthUpload = await fetch(`${baseUrl}/api/documents`, { method: "POST" });
    expect(unauthUpload.status).toBe(401);

    vi.spyOn(UserModel, "findById").mockReturnValue({
      select: vi.fn().mockReturnValue({
        lean: vi.fn().mockResolvedValue({ _id: userId, name: user.name, email: user.email }),
      }),
    } as never);

    // Missing file
    const emptyForm = new FormData();
    const missingRes = await fetch(`${baseUrl}/api/documents`, {
      method: "POST",
      headers: { Cookie: cookieHeader },
      body: emptyForm,
    });
    expect(missingRes.status).toBe(400);

    // Unsupported extension
    const badExtForm = new FormData();
    badExtForm.append("file", new Blob(["hello"], { type: "application/zip" }), "archive.zip");
    const badExtRes = await fetch(`${baseUrl}/api/documents`, {
      method: "POST",
      headers: { Cookie: cookieHeader },
      body: badExtForm,
    });
    expect(badExtRes.status).toBe(400);
    expect(((await badExtRes.json()) as { code: string }).code).toBe("UNSUPPORTED_FILE_TYPE");

    // Empty file
    const zeroForm = new FormData();
    zeroForm.append("file", new Blob([], { type: "text/plain" }), "empty.txt");
    const zeroRes = await fetch(`${baseUrl}/api/documents`, {
      method: "POST",
      headers: { Cookie: cookieHeader },
      body: zeroForm,
    });
    expect(zeroRes.status).toBe(400);
    expect(((await zeroRes.json()) as { code: string }).code).toBe("EMPTY_FILE");

    // Successful sync upload with version replacement
    const oldDocId = new Types.ObjectId();
    const newDocId = new Types.ObjectId();
    const gridFsId = new Types.ObjectId();

    vi.spyOn(DocumentModel, "findOne").mockImplementation(((query?: Record<string, unknown>) => {
      if (query && String(query._id) === oldDocId.toHexString()) {
        return {
          lean: vi.fn().mockResolvedValue({
            _id: oldDocId,
            ownerId: userId,
            lineageId: "lin-1",
            version: 1,
          }),
        };
      }
      if (query && "lineageId" in query) {
        return {
          sort: vi.fn().mockReturnValue({
            select: vi.fn().mockReturnValue({
              lean: vi.fn().mockResolvedValue({ version: 1 }),
            }),
          }),
        };
      }
      return Promise.resolve({
        _id: newDocId,
        ownerId: userId,
        lineageId: "lin-1",
        name: "policy.txt",
        version: 2,
        pages: 1,
        tables: 0,
        status: "ready",
        ingestStage: 3,
        createdAt: new Date(),
        updatedAt: new Date(),
      });
    }) as never);

    const saveSpy = vi.spyOn(ingestMod, "saveGridFSBuffer").mockResolvedValue(gridFsId);
    const ingestSpy = vi.spyOn(ingestMod, "processDocumentIngestion").mockResolvedValue();
    vi.spyOn(DocumentModel, "create").mockResolvedValue({
      _id: newDocId,
      ownerId: userId,
      lineageId: "lin-1",
      name: "policy.txt",
      version: 2,
      pages: 1,
      tables: 0,
      status: "processing",
      ingestStage: 0,
      createdAt: new Date(),
      updatedAt: new Date(),
    } as never);

    const okForm = new FormData();
    okForm.append("file", new Blob(["Termination requires 90 days notice."], { type: "text/plain" }), "policy.txt");
    okForm.append("replaces", oldDocId.toHexString());

    const uploadRes = await fetch(`${baseUrl}/api/documents?sync=true`, {
      method: "POST",
      headers: { Cookie: cookieHeader },
      body: okForm,
    });
    expect(uploadRes.status).toBe(201);
    const uploadJson = (await uploadRes.json()) as { document: { id: string; version: number; status: string } };
    expect(uploadJson.document.id).toBe(newDocId.toHexString());
    expect(uploadJson.document.version).toBe(2);
    expect(saveSpy).toHaveBeenCalledTimes(1);
    expect(ingestSpy).toHaveBeenCalledWith({
      documentId: newDocId.toHexString(),
      ownerId: userId.toHexString(),
      replacesId: oldDocId.toHexString(),
    });

    // Invalid document ID on GET/DELETE
    const invalidIdRes = await fetch(`${baseUrl}/api/documents/not-an-id`, {
      headers: { Cookie: cookieHeader },
    });
    expect(invalidIdRes.status).toBe(400);

    // GET /api/documents scoped to owner
    const docListSpy = vi.spyOn(DocumentModel, "find").mockReturnValueOnce({
      sort: vi.fn().mockReturnValue({
        exec: vi.fn().mockResolvedValue([
          {
            _id: newDocId,
            ownerId: userId,
            lineageId: "lin-1",
            name: "policy.txt",
            version: 2,
            pages: 1,
            tables: 0,
            status: "ready",
            ingestStage: 3,
            createdAt: new Date(),
            updatedAt: new Date(),
          },
        ]),
      }),
    } as never);
    const listRes = await fetch(`${baseUrl}/api/documents`, {
      headers: { Cookie: cookieHeader },
    });
    expect(listRes.status).toBe(200);
    expect(docListSpy).toHaveBeenCalledWith({ ownerId: user.id });

    // >25MB file hits Multer LIMIT_FILE_SIZE and returns 413 FILE_TOO_LARGE
    const hugeForm = new FormData();
    hugeForm.append(
      "file",
      new Blob([new Uint8Array(25 * 1024 * 1024 + 1024)], { type: "text/plain" }),
      "huge.txt",
    );
    const hugeRes = await fetch(`${baseUrl}/api/documents`, {
      method: "POST",
      headers: { Cookie: cookieHeader },
      body: hugeForm,
    });
    expect(hugeRes.status).toBe(413);
    expect(((await hugeRes.json()) as { code: string }).code).toBe("FILE_TOO_LARGE");

    // Permanent delete removes chunks, GridFS file, and document
    vi.spyOn(DocumentModel, "findOne").mockResolvedValueOnce({
      _id: newDocId,
      ownerId: userId,
      gridFsFileId: gridFsId,
    } as never);
    const chunkDelSpy = vi.spyOn(ChunkModel, "deleteMany").mockResolvedValue({ deletedCount: 2 } as never);
    const gridDelSpy = vi.spyOn(ingestMod, "deleteGridFSFile").mockResolvedValue();
    const docDelSpy = vi.spyOn(DocumentModel, "deleteOne").mockResolvedValue({ deletedCount: 1 } as never);

    const delRes = await fetch(`${baseUrl}/api/documents/${newDocId.toHexString()}`, {
      method: "DELETE",
      headers: { Cookie: cookieHeader },
    });
    expect(delRes.status).toBe(200);
    expect(chunkDelSpy).toHaveBeenCalledWith({ documentId: newDocId, ownerId: user.id });
    expect(gridDelSpy).toHaveBeenCalledWith(gridFsId);
    expect(docDelSpy).toHaveBeenCalledWith({ _id: newDocId, ownerId: user.id });
  });

  it("handles GET, POST, and DELETE /api/chat with owner scoping", async () => {
    vi.spyOn(dbMod, "connectDB").mockResolvedValue({} as never);
    const userId = new Types.ObjectId();
    const user = { id: userId.toHexString(), name: "Ada", email: "ada@example.com" };
    const token = await signSessionToken(user);
    const cookieHeader = `vl_session=${token}`;

    vi.spyOn(UserModel, "findById").mockReturnValue({
      select: vi.fn().mockReturnValue({
        lean: vi.fn().mockResolvedValue({ _id: userId, name: user.name, email: user.email }),
      }),
    } as never);

    // Empty question -> 400
    const badChat = await fetch(`${baseUrl}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookieHeader },
      body: JSON.stringify({ question: "   " }),
    });
    expect(badChat.status).toBe(400);

    // Valid question -> grounded answer saved to chat_messages
    vi.spyOn(ragMod, "answerQuestionForUser").mockResolvedValueOnce({
      kind: "no-answer",
      text: "No supporting passage found.",
    });
    vi.spyOn(ChatMessageModel, "create")
      .mockResolvedValueOnce({
        _id: new Types.ObjectId(),
        role: "user",
        text: "What is the notice period?",
        createdAt: new Date(),
      } as never)
      .mockResolvedValueOnce({
        _id: new Types.ObjectId(),
        role: "assistant",
        text: "No supporting passage found.",
        answer: { kind: "no-answer", text: "No supporting passage found." },
        createdAt: new Date(),
      } as never);

    const chatRes = await fetch(`${baseUrl}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookieHeader },
      body: JSON.stringify({ question: "What is the notice period?" }),
    });
    expect(chatRes.status).toBe(200);
    const chatJson = (await chatRes.json()) as {
      answer: { kind: string };
      userMessage: { role: string };
      assistantMessage: { role: string };
    };
    expect(chatJson.answer.kind).toBe("no-answer");
    expect(chatJson.userMessage.role).toBe("user");
    expect(chatJson.assistantMessage.role).toBe("assistant");

    // DELETE /api/chat
    const delSpy = vi.spyOn(ChatMessageModel, "deleteMany").mockResolvedValue({ deletedCount: 2 } as never);
    const delChat = await fetch(`${baseUrl}/api/chat`, {
      method: "DELETE",
      headers: { Cookie: cookieHeader },
    });
    expect(delChat.status).toBe(200);
    expect(delSpy).toHaveBeenCalledWith({ ownerId: user.id });

    // GET /api/chat fetches newest 100 descending and reverses to chronological order
    const msg1 = { _id: new Types.ObjectId(), role: "user", text: "First?", createdAt: new Date(1000) };
    const msg2 = { _id: new Types.ObjectId(), role: "assistant", text: "Second.", createdAt: new Date(2000) };
    const sortSpy = vi.fn().mockReturnValue({
      limit: vi.fn().mockReturnValue({
        exec: vi.fn().mockResolvedValue([msg2, msg1]),
      }),
    });
    vi.spyOn(ChatMessageModel, "find").mockReturnValueOnce({ sort: sortSpy } as never);
    const getChat = await fetch(`${baseUrl}/api/chat`, {
      headers: { Cookie: cookieHeader },
    });
    expect(getChat.status).toBe(200);
    expect(sortSpy).toHaveBeenCalledWith({ createdAt: -1, _id: -1 });
    const getChatJson = (await getChat.json()) as { messages: Array<{ text: string }> };
    expect(getChatJson.messages.map((m) => m.text)).toEqual(["First?", "Second."]);
  });

  it("rejects non-ObjectId JWT subjects with 401 and preserves UTF-8 multipart filenames", async () => {
    vi.spyOn(dbMod, "connectDB").mockResolvedValue({} as never);

    // Non-ObjectId sub in valid JWT must return 401 rather than 500 CastError
    const badSubToken = await signSessionToken({
      id: "not-an-object-id",
      name: "Bad",
      email: "bad@example.com",
    });
    const findByIdSpy = vi.spyOn(UserModel, "findById");
    const meRes = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Cookie: `vl_session=${badSubToken}` },
    });
    expect(meRes.status).toBe(401);
    expect(findByIdSpy).not.toHaveBeenCalled();

    // UTF-8 non-ASCII filename preserved
    const userId = new Types.ObjectId();
    const token = await signSessionToken({
      id: userId.toHexString(),
      name: "Ada",
      email: "ada@example.com",
    });
    vi.spyOn(UserModel, "findById").mockReturnValue({
      select: vi.fn().mockReturnValue({
        lean: vi.fn().mockResolvedValue({ _id: userId, name: "Ada", email: "ada@example.com" }),
      }),
    } as never);

    const docId = new Types.ObjectId();
    const gridFsId = new Types.ObjectId();
    const saveSpy = vi.spyOn(ingestMod, "saveGridFSBuffer").mockResolvedValue(gridFsId);
    vi.spyOn(ingestMod, "processDocumentIngestion").mockResolvedValue();
    vi.spyOn(DocumentModel, "create").mockResolvedValue({
      _id: docId,
      ownerId: userId,
      lineageId: "lin-utf8",
      name: "résumé_2026.txt",
      version: 1,
      pages: 1,
      tables: 0,
      status: "processing",
      ingestStage: 0,
      createdAt: new Date(),
      updatedAt: new Date(),
    } as never);

    const utf8Form = new FormData();
    utf8Form.append("file", new Blob(["UTF-8 body content."], { type: "text/plain" }), "résumé_2026.txt");
    const uploadRes = await fetch(`${baseUrl}/api/documents`, {
      method: "POST",
      headers: { Cookie: `vl_session=${token}` },
      body: utf8Form,
    });
    expect(uploadRes.status).toBe(202);
    expect(saveSpy).toHaveBeenCalledWith(
      "résumé_2026.txt",
      expect.any(String),
      expect.any(Buffer),
      expect.any(Object),
    );
  });
});
