# ViralLens — Full-Stack Document Q&A with Citations

Next.js 14 (App Router) + TypeScript + Tailwind + Framer Motion + MongoDB (Mongoose & GridFS).

## Setup & Run

1. Copy `.env.example` to `.env` (already created in the project root, gitignored) and fill in your secrets:
   - `MONGODB_URI` — MongoDB Atlas or local MongoDB connection string
   - `JWT_SECRET` — random 16+ character secret for signing httpOnly session cookies
   - `OPENAI_API_KEY` (or `GEMINI_API_KEY`) — LLM & embeddings provider key
2. Install dependencies and start:

```bash
npm install
npm run dev      # http://localhost:3000
```

Run checks and tests:

```bash
npm run lint     # TypeScript check
npm test         # Vitest unit & verification suite
npm run build    # Production build
```

Routes: `/` landing · `/signup` · `/login` · `/workspace` (library + chat + source viewer).

## Backend Architecture (MongoDB + RAG)

- **Auth (`app/api/auth/*`, `lib/server/auth.ts`)**: `bcryptjs` password hashing and HS256 `jose` JWT tokens stored in `httpOnly` `vl_session` cookies.
- **Storage (`lib/server/db.ts`, `lib/server/models.ts`)**:
  - `users`: account credentials
  - `uploads.files` / `uploads.chunks` (MongoDB GridFS): raw uploaded PDF, DOCX, and TXT files
  - `documents`: document metadata, version lineage, processing stage, and prompt-injection notice
  - `chunks`: page-indexed prose passages and structured table chunks with optional embeddings and `isCurrent` flag
  - `chat_messages`: persisted per-user conversation history
- **Ingestion (`lib/server/parser.ts`, `lib/server/chunker.ts`, `lib/server/ingest.ts`, `lib/server/security.ts`)**:
  - Parses PDFs (`pdf-parse` v2), DOCX (`mammoth` HTML tables + prose), and TXT/MD/CSV files.
  - Detects instruction-like / prompt-injection text (`untrustedNotice`) and isolates document content as untrusted data.
  - Atomically marks replaced versions `superseded` and sets `isCurrent: false` on retired chunks.
- **Grounded Q&A (`app/api/chat/route.ts`, `lib/server/rag.ts`, `lib/server/ai.ts`)**:
  - Strictly scoped server-side by `ownerId` and `isCurrent: true`.
  - Hybrid retrieval (cosine similarity + lexical/numeric scoring) with grounded JSON synthesis, inline `[n]` citation verification, table row highlighting, and explicit `"No supporting passage found"` fallback.
- **Permanent Deletion (`DELETE /api/documents/:id`)**: Erases `chunks`, the raw GridFS file in MongoDB, and the `documents` record together.
