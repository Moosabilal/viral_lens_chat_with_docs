import { afterEach, describe, expect, it, vi } from "vitest";
import { generateGroundedJson, getAiProvider } from "@/lib/server/ai";

describe("AI provider configuration", () => {
  const originalOpenAi = process.env.OPENAI_API_KEY;
  const originalGemini = process.env.GEMINI_API_KEY;
  const originalGoogle = process.env.GOOGLE_API_KEY;
  const originalGeminiChat = process.env.GEMINI_CHAT_MODEL;
  const originalGeminiEmbed = process.env.GEMINI_EMBEDDING_MODEL;

  afterEach(() => {
    vi.unstubAllGlobals();
    if (originalOpenAi === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = originalOpenAi;
    if (originalGemini === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = originalGemini;
    if (originalGoogle === undefined) delete process.env.GOOGLE_API_KEY;
    else process.env.GOOGLE_API_KEY = originalGoogle;
    if (originalGeminiChat === undefined) delete process.env.GEMINI_CHAT_MODEL;
    else process.env.GEMINI_CHAT_MODEL = originalGeminiChat;
    if (originalGeminiEmbed === undefined) delete process.env.GEMINI_EMBEDDING_MODEL;
    else process.env.GEMINI_EMBEDDING_MODEL = originalGeminiEmbed;
  });

  it("uses Gemini 2.5 Flash and gemini-embedding-001 when only GEMINI_API_KEY is set", () => {
    delete process.env.OPENAI_API_KEY;
    process.env.GEMINI_API_KEY = "test-gemini-key";
    delete process.env.GEMINI_CHAT_MODEL;
    delete process.env.GEMINI_EMBEDDING_MODEL;

    const provider = getAiProvider();
    expect(provider).toEqual({
      kind: "gemini",
      apiKey: "test-gemini-key",
      chatModel: "gemini-2.5-flash",
      embeddingModel: "gemini-embedding-001",
    });
  });

  it("filters out Gemini 2.5 thinking parts when reading JSON output", async () => {
    delete process.env.OPENAI_API_KEY;
    process.env.GEMINI_API_KEY = "test-gemini-key";
    delete process.env.GEMINI_CHAT_MODEL;

    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        candidates: [
          {
            content: {
              parts: [
                { text: "internal reasoning", thought: true },
                { text: '{"supported":true,"answer":"ok [1]"}' },
              ],
            },
          },
        ],
      }),
    });
    vi.stubGlobal("fetch", fetchMock);

    const out = await generateGroundedJson("sys", "usr");
    expect(out).toBe('{"supported":true,"answer":"ok [1]"}');
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining("/models/gemini-2.5-flash:generateContent?key=test-gemini-key"),
      expect.any(Object),
    );
  });
});
