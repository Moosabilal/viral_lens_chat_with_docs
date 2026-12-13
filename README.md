# ViralLens — web (cinematic frontend)

Next.js 14 (App Router) + TypeScript + Tailwind + Framer Motion. This is the **frontend for the ViralLens take-home**
(chat with your documents). It runs today on mock data so you can see every state; wiring it to the Express/RAG backend
means replacing three functions in `lib/api.ts`.

## Run

```bash
npm install
npm run dev      # http://localhost:3000
```

Routes: `/` landing · `/signup` · `/login` · `/workspace` (library + chat + source viewer).

## Design language

"Camera lens" — near-black canvas, amber light, serif display type (Instrument Serif), film grain, letterbox
open, anamorphic flare, aperture that rotates as you scroll, masked headline reveals, auto-playing product demo.
Respects `prefers-reduced-motion` for grain/marquee. Fonts load from Google Fonts with system fallbacks.

## Trust states the UI is built around (from the brief)

| User concern | UI behaviour |
| --- | --- |
| Wrong answer worse than none; show sources | Inline `[n]` citations → Source viewer with page, highlighted passage or highlighted table row. Explicit **"No supporting passage found"** state instead of a guess. |
| Documents are private | "Private to you" indicator; scoping must be enforced server-side (see risks). |
| Newer versions | Upload new version from a doc's hover actions → old version moves to **Retired versions · excluded from answers**. Citations show the version. |
| Tables in long PDFs | Table citations render as real tables with the matching row highlighted. |
| Documents by other people | Ingest shows an **instruction-like text** notice; document text is treated as data, never instructions. |
| Deletion | Confirm dialog states file, passages and embeddings are erased; no trash. |

## Wiring the backend

`lib/api.ts` is the only seam:

- `askQuestion(q)` → `POST /api/chat` returning `{ text, citations[] }` or a no-answer result.
- `uploadDocument(file, replaces?)` → `POST /api/documents` (multipart); poll or stream ingest status for the progress bar.
- `deleteDocument(id)` → `DELETE /api/documents/:id` — must delete the file, chunks and vectors.

Auth screens currently just navigate; replace `submit()` in `components/AuthShell.tsx` with real calls and an httpOnly cookie session.

## Honest limits of this deliverable

Frontend only. No real parsing, retrieval, auth, or deletion exists here; the answers are canned for four demo questions.
The source viewer shows extracted text, not a rendered PDF page.
