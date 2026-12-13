"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { ArrowUp, FileText, LogOut, Menu, ShieldCheck, SearchX, Sparkles, Table2, Trash2, X } from "lucide-react";
import Logo from "@/components/Logo";
import Library from "@/components/Library";
import SourcePanel from "@/components/SourcePanel";
import { askQuestion, deleteDocument, uploadDocument } from "@/lib/api";
import { INGEST_STAGES, INITIAL_DOCS, SUGGESTIONS, type Answer, type Citation, type Doc } from "@/lib/mock";

type Msg = { id: string; role: "user" | "assistant"; text: string; answer?: Answer };

const ease = [0.16, 1, 0.3, 1] as const;

/** Renders **bold** and [n] citation markers. Tolerates half-streamed markup. */
function RichText({ text, citations, onCite }: { text: string; citations: Citation[]; onCite: (c: Citation) => void }) {
  const parts = text.split(/(\*\*[^*]*(?:\*\*|$)|\[\d+\])/g).filter(Boolean);
  return (
    <>
      {parts.map((p, i) => {
        if (p.startsWith("**")) return <strong key={i} className="font-medium text-white">{p.replace(/\*\*/g, "")}</strong>;
        const m = p.match(/^\[(\d+)\]$/);
        if (m) {
          const c = citations.find((x) => x.n === Number(m[1]));
          return c ? (
            <button
              key={i}
              onClick={() => onCite(c)}
              className="mx-0.5 -translate-y-0.5 rounded bg-lens/20 px-1.5 py-0.5 align-baseline font-mono text-[10px] text-lens transition-colors hover:bg-lens hover:text-ink-950"
            >
              {c.n}
            </button>
          ) : null;
        }
        return <span key={i}>{p}</span>;
      })}
    </>
  );
}

function AssistantMessage({
  msg, active, onCite, onDone,
}: { msg: Msg; active: boolean; onCite: (c: Citation) => void; onDone: () => void }) {
  const words = msg.text.split(" ");
  const [count, setCount] = useState(active ? 0 : words.length);
  const done = count >= words.length;
  const citations = msg.answer?.kind === "grounded" ? msg.answer.citations : msg.answer?.closest ? [msg.answer.closest] : [];

  useEffect(() => {
    if (!active) return;
    if (count >= words.length) { onDone(); return; }
    const t = setTimeout(() => setCount((c) => c + 1), 28);
    return () => clearTimeout(t);
  }, [count, active, words.length, onDone]);

  const noAnswer = msg.answer?.kind === "no-answer";

  return (
    <motion.div initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.7, ease }} className="flex gap-4">
      <div className="mt-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-lens/30 bg-lens/10 text-lens">
        <Sparkles size={13} />
      </div>
      <div className="min-w-0 flex-1">
        <div className="text-[15px] leading-[1.75] text-white/85">
          <RichText text={words.slice(0, count).join(" ")} citations={citations} onCite={onCite} />
          {!done && <span className="ml-0.5 inline-block h-4 w-[2px] translate-y-0.5 animate-pulse bg-lens" />}
        </div>

        {done && (
          <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.6, ease }} className="mt-4">
            {noAnswer ? (
              <>
                <div className="mb-3 inline-flex items-center gap-2 rounded-full border border-amber-400/25 bg-amber-400/[0.07] px-3 py-1 text-[11px] text-amber-200/90">
                  <SearchX size={12} /> No supporting passage found
                </div>
                {citations[0] && (
                  <button onClick={() => onCite(citations[0])} className="block w-full rounded-xl border border-dashed border-white/10 p-3 text-left transition-colors hover:border-white/25">
                    <div className="font-mono text-[10px] uppercase tracking-[0.2em] text-white/30">Closest passage · not an answer</div>
                    <div className="mt-1 truncate text-xs text-white/50">{citations[0].docName} · p. {citations[0].page}</div>
                  </button>
                )}
              </>
            ) : (
              <>
                <div className="mb-3 inline-flex items-center gap-2 rounded-full border border-emerald-400/20 bg-emerald-400/[0.06] px-3 py-1 text-[11px] text-emerald-300/90">
                  <ShieldCheck size={12} /> Grounded in {citations.length} source{citations.length === 1 ? "" : "s"}
                </div>
                <div className="grid gap-2 sm:grid-cols-2">
                  {citations.map((c, i) => (
                    <motion.button
                      key={c.n}
                      initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.1, ease }}
                      onClick={() => onCite(c)}
                      className="group flex items-center gap-3 rounded-xl border border-white/[0.08] bg-white/[0.025] p-3 text-left transition-all duration-300 hover:border-lens/40 hover:bg-lens/[0.05]"
                    >
                      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-lens/15 font-mono text-[11px] text-lens">{c.n}</span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-xs text-white/80">{c.docName}</span>
                        <span className="mt-0.5 flex items-center gap-1.5 font-mono text-[10px] text-white/35">
                          {c.kind === "table" ? <Table2 size={10} /> : <FileText size={10} />} p. {c.page} · v{c.version}
                        </span>
                      </span>
                    </motion.button>
                  ))}
                </div>
              </>
            )}
          </motion.div>
        )}
      </div>
    </motion.div>
  );
}

export default function Workspace() {
  const [docs, setDocs] = useState<Doc[]>(INITIAL_DOCS);
  const [stages, setStages] = useState<Record<string, number>>({});
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [streamingId, setStreamingId] = useState<string | null>(null);
  const [citation, setCitation] = useState<Citation | null>(null);
  const [toDelete, setToDelete] = useState<Doc | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [libOpen, setLibOpen] = useState(false);

  const fileRef = useRef<HTMLInputElement>(null);
  const replaceTarget = useRef<Doc | null>(null);
  const endRef = useRef<HTMLDivElement>(null);

  const say = useCallback((m: string) => {
    setToast(m);
    setTimeout(() => setToast((t) => (t === m ? null : t)), 4200);
  }, []);

  useEffect(() => { endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" }); }, [msgs, busy]);

  /* ---------- upload / versions ---------- */
  async function ingest(files: FileList | File[]) {
    for (const file of Array.from(files)) {
      const target = replaceTarget.current;
      const doc = await uploadDocument(file, target ?? undefined);
      setDocs((prev) => [doc, ...prev]);
      setStages((s) => ({ ...s, [doc.id]: 0 }));
      for (let i = 1; i < INGEST_STAGES.length; i++) {
        await new Promise((r) => setTimeout(r, 900));
        setStages((s) => ({ ...s, [doc.id]: i }));
      }
      setDocs((prev) =>
        prev.map((d) => {
          if (d.id === doc.id) return { ...d, status: "ready" };
          if (target && d.id === target.id) return { ...d, status: "superseded" };
          return d;
        }),
      );
      say(target ? `${doc.name} is now v${doc.version}. v${target.version} is retired and no longer used in answers.` : `${doc.name} is ready to ask about.`);
      replaceTarget.current = null;
    }
  }

  async function confirmDelete() {
    if (!toDelete) return;
    setDeleting(true);
    await deleteDocument(toDelete.id);
    const gone = toDelete;
    setDocs((p) => p.filter((d) => d.id !== gone.id));
    setToDelete(null);
    setDeleting(false);
    if (citation?.docId === gone.id) setCitation(null);
    say(`${gone.name} was permanently deleted: file, text and embeddings.`);
  }

  /* ---------- chat ---------- */
  async function send(q: string) {
    const question = q.trim();
    if (!question || busy) return;
    setInput("");
    setBusy(true);
    setMsgs((m) => [...m, { id: crypto.randomUUID(), role: "user", text: question }]);
    const answer = await askQuestion(question);
    const id = crypto.randomUUID();
    setMsgs((m) => [...m, { id, role: "assistant", text: answer.text, answer }]);
    setStreamingId(id);
    setBusy(false);
  }

  const onStreamDone = useCallback(() => setStreamingId(null), []);

  return (
    <div
      className="relative flex h-screen flex-col overflow-hidden"
      onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
      onDragLeave={(e) => { if (e.currentTarget === e.target) setDragging(false); }}
      onDrop={(e) => { e.preventDefault(); setDragging(false); replaceTarget.current = null; if (e.dataTransfer.files.length) ingest(e.dataTransfer.files); }}
    >
      <input
        ref={fileRef} type="file" multiple hidden accept=".pdf,.docx,.txt"
        onChange={(e) => { if (e.target.files?.length) ingest(e.target.files); e.target.value = ""; }}
      />

      {/* ambient light */}
      <div className="pointer-events-none absolute -top-40 left-1/2 h-[480px] w-[760px] -translate-x-1/2 rounded-full bg-[radial-gradient(ellipse,rgba(255,170,70,0.10),transparent_70%)]" />

      {/* top bar */}
      <header className="relative z-20 flex h-14 shrink-0 items-center justify-between border-b border-white/[0.06] px-4 md:px-6">
        <div className="flex items-center gap-3">
          <button className="rounded-lg p-1.5 text-white/60 hover:bg-white/5 md:hidden" onClick={() => setLibOpen(true)} aria-label="Open library"><Menu size={18} /></button>
          <Logo href="/" />
        </div>
        <div className="flex items-center gap-3 text-xs text-white/40">
          <span className="hidden items-center gap-1.5 sm:flex"><span className="h-1.5 w-1.5 rounded-full bg-emerald-400" /> Private to you</span>
          <Link href="/login" className="flex items-center gap-1.5 rounded-full border border-white/10 px-3 py-1.5 transition-colors hover:border-white/25 hover:text-white"><LogOut size={12} /> Log out</Link>
        </div>
      </header>

      <div className="relative flex min-h-0 flex-1">
        {/* library (desktop) */}
        <aside className="hidden w-[300px] shrink-0 border-r border-white/[0.06] bg-ink-900/40 md:block">
          <Library docs={docs} stages={stages} dragging={dragging} onPick={() => { replaceTarget.current = null; fileRef.current?.click(); }}
            onNewVersion={(d) => { replaceTarget.current = d; fileRef.current?.click(); }} onDelete={setToDelete} />
        </aside>

        {/* library (mobile drawer) */}
        <AnimatePresence>
          {libOpen && (
            <>
              <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => setLibOpen(false)} className="fixed inset-0 z-40 bg-black/70 md:hidden" />
              <motion.aside initial={{ x: "-100%" }} animate={{ x: 0 }} exit={{ x: "-100%" }} transition={{ duration: 0.5, ease }} className="fixed inset-y-0 left-0 z-50 w-[300px] border-r border-white/10 bg-ink-900 md:hidden">
                <button className="absolute right-3 top-3 z-10 rounded-full p-1.5 text-white/50" onClick={() => setLibOpen(false)}><X size={16} /></button>
                <Library docs={docs} stages={stages} dragging={dragging} onPick={() => { replaceTarget.current = null; fileRef.current?.click(); }}
                  onNewVersion={(d) => { replaceTarget.current = d; fileRef.current?.click(); }} onDelete={setToDelete} />
              </motion.aside>
            </>
          )}
        </AnimatePresence>

        {/* chat */}
        <main className="relative flex min-w-0 flex-1 flex-col">
          <div className="flex-1 overflow-y-auto">
            <div className="mx-auto w-full max-w-2xl px-5 py-10">
              {msgs.length === 0 ? (
                <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 1, ease }} className="pt-[6vh] text-center">
                  <div className="eyebrow mb-4">{docs.filter((d) => d.status === "ready").length} documents ready</div>
                  <h1 className="display text-5xl text-white md:text-6xl">What do you need to <em className="text-lens-gradient not-italic">know</em>?</h1>
                  <p className="mx-auto mt-5 max-w-md text-sm leading-relaxed text-white/45">
                    Ask anything about your documents. You'll get the answer, the page it came from, or an honest "not found".
                  </p>
                  <div className="mx-auto mt-10 grid max-w-xl gap-2.5 text-left">
                    {SUGGESTIONS.map((s, i) => (
                      <motion.button
                        key={s}
                        initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.4 + i * 0.1, ease }}
                        onClick={() => send(s)}
                        className="group flex items-center justify-between gap-4 rounded-xl border border-white/[0.07] bg-white/[0.02] px-4 py-3 text-sm text-white/65 transition-all duration-300 hover:border-lens/40 hover:bg-lens/[0.04] hover:text-white"
                      >
                        {s}
                        <ArrowUp size={14} className="shrink-0 rotate-45 text-white/25 transition-all group-hover:text-lens" />
                      </motion.button>
                    ))}
                  </div>
                </motion.div>
              ) : (
                <div className="space-y-9">
                  {msgs.map((m) =>
                    m.role === "user" ? (
                      <motion.div key={m.id} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5, ease }} className="flex justify-end">
                        <div className="max-w-[85%] rounded-2xl rounded-br-md border border-white/10 bg-white/[0.06] px-4 py-3 text-[15px] text-white">{m.text}</div>
                      </motion.div>
                    ) : (
                      <AssistantMessage key={m.id} msg={m} active={streamingId === m.id} onCite={setCitation} onDone={onStreamDone} />
                    ),
                  )}
                  {busy && (
                    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="flex items-center gap-3 pl-11 font-mono text-xs text-lens/80">
                      <span className="relative flex h-2.5 w-2.5">
                        <span className="absolute inline-flex h-full w-full animate-pulseRing rounded-full bg-lens" />
                        <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-lens" />
                      </span>
                      Searching your documents · verifying passages
                    </motion.div>
                  )}
                </div>
              )}
              <div ref={endRef} />
            </div>
          </div>

          {/* composer */}
          <div className="shrink-0 px-5 pb-6 pt-2">
            <form onSubmit={(e) => { e.preventDefault(); send(input); }} className="glass mx-auto flex max-w-2xl items-center gap-2 rounded-2xl p-2 pl-5 transition-shadow duration-500 focus-within:shadow-[0_0_0_1px_rgba(255,180,84,0.5),0_0_50px_-12px_rgba(255,180,84,0.45)]">
              <input
                value={input} onChange={(e) => setInput(e.target.value)}
                placeholder="Ask about your documents…"
                className="min-w-0 flex-1 bg-transparent py-2.5 text-[15px] text-white outline-none placeholder:text-white/30"
              />
              <button disabled={!input.trim() || busy} className="flex h-10 w-10 items-center justify-center rounded-xl bg-lens text-ink-950 transition-all duration-300 hover:scale-105 disabled:scale-100 disabled:bg-white/10 disabled:text-white/25" aria-label="Send">
                <ArrowUp size={18} />
              </button>
            </form>
            <p className="mt-3 text-center text-[11px] text-white/25">Answers come only from your current document versions. Check the source before you decide.</p>
          </div>
        </main>

        {/* source panel */}
        <aside className="hidden w-[400px] shrink-0 border-l border-white/[0.06] bg-ink-900/40 xl:block">
          <SourcePanel citation={citation} onClose={() => setCitation(null)} />
        </aside>
        <AnimatePresence>
          {citation && (
            <motion.div
              initial={{ y: "100%" }} animate={{ y: 0 }} exit={{ y: "100%" }} transition={{ duration: 0.5, ease }}
              className="fixed inset-x-0 bottom-0 z-40 h-[68vh] rounded-t-3xl border-t border-white/10 bg-ink-900 xl:hidden"
            >
              <SourcePanel citation={citation} onClose={() => setCitation(null)} />
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* drag overlay */}
      <AnimatePresence>
        {dragging && (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="pointer-events-none absolute inset-0 z-50 flex items-center justify-center bg-ink-950/80 backdrop-blur-sm">
            <div className="rounded-3xl border border-dashed border-lens/60 px-16 py-12 text-center">
              <div className="display text-4xl text-white">Drop to add to your library</div>
              <div className="mt-2 text-sm text-white/40">Only you will be able to search it</div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* delete modal */}
      <AnimatePresence>
        {toDelete && (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="fixed inset-0 z-[70] flex items-center justify-center bg-black/75 p-6 backdrop-blur-sm" onClick={() => !deleting && setToDelete(null)}>
            <motion.div
              initial={{ opacity: 0, scale: 0.94, y: 16 }} animate={{ opacity: 1, scale: 1, y: 0 }} exit={{ opacity: 0, scale: 0.96 }} transition={{ duration: 0.45, ease }}
              onClick={(e) => e.stopPropagation()} className="glass w-full max-w-md rounded-3xl p-8"
            >
              <div className="mb-5 flex h-11 w-11 items-center justify-center rounded-full bg-red-500/10 text-red-400"><Trash2 size={18} /></div>
              <h3 className="display text-3xl text-white">Delete permanently?</h3>
              <p className="mt-3 truncate text-sm text-white/70">{toDelete.name}</p>
              <ul className="mt-4 space-y-1.5 text-sm text-white/45">
                <li>· The original file is erased</li>
                <li>· Every extracted passage and table is erased</li>
                <li>· Search embeddings are erased</li>
              </ul>
              <p className="mt-4 text-xs text-white/35">This cannot be undone and there is no trash.</p>
              <div className="mt-7 flex justify-end gap-3">
                <button onClick={() => setToDelete(null)} disabled={deleting} className="btn-ghost !py-2.5">Keep it</button>
                <button onClick={confirmDelete} disabled={deleting} className="inline-flex items-center gap-2 rounded-full bg-red-500 px-6 py-2.5 text-sm font-medium text-white transition-colors hover:bg-red-400 disabled:opacity-60">
                  {deleting ? "Erasing…" : "Delete forever"}
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* toast */}
      <AnimatePresence>
        {toast && (
          <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 10 }} transition={{ duration: 0.5, ease }}
            className="glass fixed bottom-24 left-1/2 z-[80] max-w-md -translate-x-1/2 rounded-full px-5 py-3 text-center text-[13px] text-white/85">
            {toast}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
