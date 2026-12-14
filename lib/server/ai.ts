import { loadEnvFiles } from "./env";
import { AppError, ConfigError } from "./errors";

type ProviderConfig =
  | {
      kind: "openai";
      apiKey: string;
      baseUrl: string;
      chatModel: string;
      embeddingModel: string;
    }
  | {
      kind: "gemini";
      apiKey: string;
      chatModel: string;
      embeddingModel: string;
    };

export function getAiProvider(): ProviderConfig | null {
  if (
    !process.env.OPENAI_API_KEY?.trim() &&
    !process.env.GEMINI_API_KEY?.trim() &&
    !process.env.GOOGLE_API_KEY?.trim()
  ) {
    loadEnvFiles();
  }
  const openaiKey = process.env.OPENAI_API_KEY?.trim();
  if (openaiKey) {
    return {
      kind: "openai",
      apiKey: openaiKey,
      baseUrl: (process.env.OPENAI_BASE_URL?.trim() || "https://api.openai.com/v1").replace(/\/+$/, ""),
      chatModel: process.env.OPENAI_CHAT_MODEL?.trim() || "gpt-4o-mini",
      embeddingModel: process.env.OPENAI_EMBEDDING_MODEL?.trim() || "text-embedding-3-small",
    };
  }

  const geminiKey = process.env.GEMINI_API_KEY?.trim() || process.env.GOOGLE_API_KEY?.trim();
  if (geminiKey) {
    return {
      kind: "gemini",
      apiKey: geminiKey,
      chatModel: process.env.GEMINI_CHAT_MODEL?.trim() || "gemini-2.5-flash",
      embeddingModel: process.env.GEMINI_EMBEDDING_MODEL?.trim() || "gemini-embedding-001",
    };
  }

  return null;
}

export async function generateEmbeddings(texts: string[]): Promise<number[][] | null> {
  if (texts.length === 0) return [];
  const provider = getAiProvider();
  if (!provider) return null;

  try {
    if (provider.kind === "openai") {
      const all: number[][] = [];
      const batchSize = 48;
      for (let i = 0; i < texts.length; i += batchSize) {
        const batch = texts.slice(i, i + batchSize).map((t) => t.slice(0, 8000));
        const res = await fetch(`${provider.baseUrl}/embeddings`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${provider.apiKey}`,
          },
          body: JSON.stringify({
            model: provider.embeddingModel,
            input: batch,
          }),
          signal: AbortSignal.timeout(45_000),
        });
        if (!res.ok) return null;
        const json = (await res.json()) as {
          data?: Array<{ index: number; embedding: number[] }>;
        };
        if (!json.data || json.data.length !== batch.length) return null;
        const sorted = [...json.data].sort((a, b) => a.index - b.index);
        all.push(...sorted.map((d) => d.embedding));
      }
      return all;
    }

    // Gemini batchEmbedContents
    const all: number[][] = [];
    const batchSize = 50;
    for (let i = 0; i < texts.length; i += batchSize) {
      const batch = texts.slice(i, i + batchSize).map((t) => t.slice(0, 8000));
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${provider.embeddingModel}:batchEmbedContents?key=${encodeURIComponent(provider.apiKey)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            requests: batch.map((text) => ({
              model: `models/${provider.embeddingModel}`,
              content: { parts: [{ text }] },
            })),
          }),
          signal: AbortSignal.timeout(45_000),
        },
      );
      if (!res.ok) return null;
      const json = (await res.json()) as {
        embeddings?: Array<{ values: number[] }>;
      };
      if (!json.embeddings || json.embeddings.length !== batch.length) return null;
      all.push(...json.embeddings.map((e) => e.values));
    }
    return all;
  } catch {
    return null;
  }
}

export async function generateGroundedJson(
  systemPrompt: string,
  userPrompt: string,
): Promise<string> {
  const provider = getAiProvider();
  if (!provider) {
    throw new ConfigError(
      "No AI API key configured. Paste OPENAI_API_KEY or GEMINI_API_KEY into .env.",
    );
  }

  if (provider.kind === "openai") {
    const callOpenAI = async (useJsonFormat: boolean) => {
      const body: Record<string, unknown> = {
        model: provider.chatModel,
        temperature: 0.1,
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userPrompt },
        ],
      };
      if (useJsonFormat) {
        body.response_format = { type: "json_object" };
      }
      return fetch(`${provider.baseUrl}/chat/completions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${provider.apiKey}`,
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(45_000),
      });
    };

    let res = await callOpenAI(true);
    if (res.status === 400) {
      // Some OpenAI-compatible providers don't support response_format: json_object
      res = await callOpenAI(false);
    }

    if (!res.ok) {
      const errBody = await res.text().catch(() => "");
      throw new AppError(
        `AI provider error (${res.status}): ${errBody.slice(0, 200) || res.statusText}`,
        502,
        "LLM_ERROR",
      );
    }

    const json = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const content = json.choices?.[0]?.message?.content?.trim();
    if (!content) {
      throw new AppError("AI provider returned an empty response.", 502, "LLM_ERROR");
    }
    return content;
  }

  // Gemini generateContent
  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${provider.chatModel}:generateContent?key=${encodeURIComponent(provider.apiKey)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents: [{ role: "user", parts: [{ text: userPrompt }] }],
        generationConfig: {
          temperature: 0.1,
          responseMimeType: "application/json",
        },
      }),
      signal: AbortSignal.timeout(45_000),
    },
  );

  if (!res.ok) {
    const errBody = await res.text().catch(() => "");
    throw new AppError(
      `Gemini API error (${res.status}): ${errBody.slice(0, 200) || res.statusText}`,
      502,
      "LLM_ERROR",
    );
  }

  const json = (await res.json()) as {
    candidates?: Array<{
      content?: { parts?: Array<{ text?: string; thought?: boolean }> };
    }>;
  };
  const parts = json.candidates?.[0]?.content?.parts ?? [];
  const content = parts
    .filter((p) => !p.thought && typeof p.text === "string")
    .map((p) => p.text)
    .join("")
    .trim();
  if (!content) {
    throw new AppError("Gemini returned an empty response.", 502, "LLM_ERROR");
  }
  return content;
}
