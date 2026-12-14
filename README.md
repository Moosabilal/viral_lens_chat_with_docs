# ViralLens — Full-Stack Document Q&A with Citations

TypeScript throughout: **Next.js 14 (App Router) + Tailwind CSS + Framer Motion** frontend served alongside an **Express 5** backend and **MongoDB (Mongoose + GridFS)** storage on a single port.

---

## 1. How to Run (One Command)

### Prerequisites
- Node.js 20+
- A MongoDB database (MongoDB Atlas or a local `mongod`)
- An OpenAI API key (`OPENAI_API_KEY`) or Google Gemini API key (`GEMINI_API_KEY`)

### Configure environment
Copy `.env.example` to `.env` and fill in your secrets:

```bash
cp .env.example .env
```

Required variables:
- `MONGODB_URI` — MongoDB connection string (Atlas or `mongodb://127.0.0.1:27017/virallens`)
- `JWT_SECRET` — random 16+ character secret for signing `httpOnly` JWT session cookies
- `OPENAI_API_KEY` (or `GEMINI_API_KEY`) — LLM and embeddings provider key

### Start everything with one command

```bash
npm install
npm run dev      # Starts unified Express API (/api/*) + Next.js frontend at http://localhost:3000
```

Production build & run:

```bash
npm run build    # Type-checks server + frontend (tsc --noEmit) and builds Next.js
npm run start    # Runs production Express + Next.js server at http://localhost:3000
```

Checks & tests:

```bash
npm run lint     # Full TypeScript check (server, lib, app, tests)
npm test         # Vitest suite (parser, chunker/security, RAG/auth, Express HTTP routes)
```

Routes: `/` landing · `/signup` · `/login` · `/workspace` (library + chat + source viewer).

---

## 2. How It Works

### Unified Express + Next.js Architecture (`server/`)
- **`server/index.ts`**: Boots a single HTTP server combining Express (`/api/*`) and Next.js page rendering (`/*`) on port `3000` (or `PORT`). This keeps cookies same-origin with zero CORS complexity and satisfies the single-command run experience.
- **`server/app.ts`**: Exports `createApiRouter()` and standalone `createApiApp()` (used by HTTP integration tests).
- **Express Routes (`server/routes/`)**:
  - `auth.ts` (`POST /api/auth/signup`, `POST /api/auth/login`, `POST /api/auth/logout`, `GET /api/auth/me`): `bcryptjs` (cost 12) password hashing and HS256 `jose` JWT tokens stored in `httpOnly`, `SameSite=Lax` `vl_session` cookies via `cookie-parser`.
  - `documents.ts` (`GET /api/documents`, `POST /api/documents`, `GET /api/documents/:id`, `DELETE /api/documents/:id`): Authenticates before buffering `multipart/form-data` via `multer` (25 MB limit, `.pdf`, `.docx`, `.txt`, `.md`, `.csv`), stores raw files in MongoDB GridFS (`uploads` bucket), and triggers multi-stage ingestion (`Reading pages` → `Extracting tables` → `Embedding passages` → `Ready`).
  - `chat.ts` (`GET /api/chat`, `POST /api/chat`, `DELETE /api/chat`): Runs grounded Q&A and persists per-user conversation history in `chat_messages`.
  - `health.ts` (`GET /api/health`): Reports MongoDB connectivity, JWT config status, and active AI provider.

### Ingestion, Security & Grounded RAG (`lib/server/`)
1. **Parsing (`parser.ts`)**: Extracts page-numbered text from PDFs (`pdf-parse` v2), structured HTML tables + prose from DOCX (`mammoth`, preserving 1×1 callout tables as prose), RFC-4180 CSV tables, and Markdown/tab-delimited tables from TXT/MD files.
2. **Prompt-Injection Scanning (`security.ts`)**: Scans every page and table for instruction-like patterns (e.g., *"ignore previous instructions"*, `<system>`, *"note to the AI assistant"*), records `untrustedNotice` on the document, flags affected chunks, and wraps all retrieved passages inside `<document_content data-untrusted="true">` tags in the LLM prompt.
3. **Chunking (`chunker.ts`)**: Splits prose into ~950-character sentence-aligned overlapping chunks with `before`/`after` context windows for citation highlighting, while keeping structured tables intact as dedicated `table` chunks.
4. **Version Retirement (`ingest.ts`)**: When uploading a replacement (`replaces=<docId>`), chunks are inserted only after all stages succeed. Strictly older versions in the same `lineageId` are atomically marked `status: "superseded"` and their chunks `isCurrent: false`. Concurrency guards handle out-of-order completions and mid-flight deletions.
5. **Grounded Q&A (`rag.ts`, `ai.ts`)**:
   - **Strict Scoping**: Queries filter by `ownerId`, `status: "ready"`, and `isCurrent: true` on the server.
   - **Hybrid Retrieval**: Combines vector cosine similarity (when embeddings exist) with token-boundary lexical scoring (preventing short-word substring false positives like `"ice"` matching `"notice"`).
   - **No-Guess Abstention**: If there is zero lexical overlap and low semantic similarity (outside broad summary queries), or if the LLM marks `supported: false` / returns no valid citations, ViralLens returns `kind: "no-answer"` with the closest passage rather than fabricating an answer.
   - **Citation Verification**: Expands grouped brackets (`[1, 2]` → `[1][2]`), deduplicates/renumbers citations deterministically, slices `before`/`passage`/`after` around verified `exactQuote`s, and highlights the best matching table row.
6. **Permanent Deletion**: `DELETE /api/documents/:id` deletes `chunks`, the raw GridFS file (`uploads.files` / `uploads.chunks`), and the `documents` record together.

---

## 3. Decisions & Trade-offs

| Decision | Trade-off |
| --- | --- |
| **Single-process Express + Next.js server** | Simplifies deployment and cookie auth (same-origin `/api/*` with one command), at the cost of coupling Next.js SSR scaling with API scaling. Easily split later using `createApiApp()`. |
| **MongoDB + GridFS + in-process cosine search** | Keeps everything in one database (users, metadata, chunks, embeddings, raw files) with zero extra infrastructure. Trade-off: per-user chunk scan in Node RAM doesn't scale to millions of chunks per user without Atlas Vector Search (`$vectorSearch`). |
| **In-process background ingestion (`void processDocumentIngestion`) + polling** | Zero queue dependencies (no Redis/BullMQ required) while keeping uploads non-blocking (`202 Accepted`). Trade-off: an ungraceful process crash leaves in-flight uploads stuck in `processing`. |
| **Structured JSON LLM synthesis + strict abstention** | Prioritizes faithfulness and verifiable `[n]` citations over conversational fluency; may under-answer heavily paraphrased questions when no embeddings key is configured or lexical overlap is zero. |
| **Native `tsx` runtime for Express TypeScript** | Handles ESM-only packages (`jose` v6) alongside CommonJS (`express`, `multer`, `next`) seamlessly without dual-build path-alias friction. |

---

## 4. What We Chose Not to Build (and Why)

- **Rendered PDF page viewer / bounding-box overlays**: Chose extracted passage + `before`/`after` context and structured HTML tables instead of embedding `pdf.js` canvas rendering and coordinate mapping, keeping the source viewer fast and unified across PDF, DOCX, CSV, and TXT.
- **OCR for scanned PDFs**: Scanned image-only PDFs fail fast with a clear error rather than bundling Tesseract/vision-OCR pipelines, avoiding heavy native dependencies and high latency.
- **External job queue (Redis / BullMQ) & dedicated vector DB (Pinecone / Qdrant)**: Omitted to keep local setup and single-command evaluation frictionless (`MONGODB_URI` is the only stateful dependency).
- **Multi-turn conversational rewriting / cross-document diffing**: Each question is retrieved independently against current documents to keep retrieval deterministic and prevent stale chat turns from leaking superseded facts.
- **OAuth / SSO & password reset emails**: Implemented email/password + `httpOnly` JWT sessions to keep auth self-contained without third-party SMTP/OAuth configuration.

---

## 5. Biggest Risks in This Product

1. **Silent PDF/table extraction errors**: Complex multi-column PDFs, merged cells, or rotated tables can scramble reading order during text extraction (`pdf-parse`). If extraction is garbled, even a strictly grounded LLM can misread a row—which is why the Source Viewer explicitly warns users to verify against the original file.
2. **Prompt injection via untrusted documents**: Malicious instructions hidden inside third-party PDFs/DOCX files could attempt to steer answers or exfiltrate context. Mitigated via regex flagging (`untrustedNotice`), XML data delimiters (`<document_content data-untrusted="true">`), and system prompt isolation, though no LLM delimiter scheme is 100% immune to novel adversarial phrasing.
3. **In-memory vector scoring & GridFS ceiling**: Loading all `isCurrent: true` chunks for a user into Node memory works smoothly for tens of documents (~thousands of chunks), but large libraries or concurrent 25 MB Multer uploads in RAM can pressure Node heap memory unless migrated to MongoDB Atlas Vector Search and streaming GridFS uploads.
4. **No-answer false negatives vs. false positives**: Tuning lexical + cosine thresholds is delicate—too strict causes frustrating refusals on paraphrased questions; too loose invites unsupported synthesis.
5. **Orphaned `processing` documents on server restart**: Because ingestion runs in-process after `202 Accepted`, restarting the server mid-ingest leaves a document in `processing` until deleted and re-uploaded.
