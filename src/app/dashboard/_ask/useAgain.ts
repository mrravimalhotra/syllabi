"use client";

import { useEffect, useRef } from "react";
import { solveAllExtra, solveAllPrompt } from "@/app/dashboard/_ask/commands";
import { ROUTE_BY_TASK } from "@/app/dashboard/_ask/constants";
import type { useAttachments } from "@/app/dashboard/_ask/useAttachments";
import type { useBooks } from "@/app/dashboard/_ask/useBooks";
import type { useGeneration } from "@/app/dashboard/_ask/useGeneration";
import type { useSolveAll } from "@/app/dashboard/_ask/useSolveAll";
import type { Again } from "@/lib/generation/again";
import type { AnswerLanguage } from "@/lib/generation/language";
import type { GenerationTaskType } from "@/types/database";

interface Screen {
  language: AnswerLanguage;
  setLanguage: (language: AnswerLanguage) => void;
  setPrompt: (prompt: string) => void;
  setAnswerTask: (task: GenerationTaskType) => void;
  setError: (message: string | null) => void;
  books: ReturnType<typeof useBooks>;
  solveAll: ReturnType<typeof useSolveAll>;
  generation: ReturnType<typeof useGeneration>;
  attachments: ReturnType<typeof useAttachments>;
  router: { replace: (href: string, options?: { scroll?: boolean }) => void };
}

/** Puts the saved answer's question, books and language on the screen and asks it afresh (never the saved copy). */
async function askAgain(saved: Again, s: Screen) {
  // The Solve all command with something added, asked in one request: solved again in parts, with what was added.
  const extra = saved.solveAll ? null : solveAllExtra(saved.task, saved.prompt, saved.attachedText ? 1 : 0);
  const again: Again = extra !== null && saved.documentIds ? { task: "solution", solveAll: true, documentIds: saved.documentIds, language: saved.language, extra } : saved;
  const language = again.language ?? s.language;
  if (again.language) s.setLanguage(again.language);
  if (again.documentIds) s.books.selectOnly(again.documentIds);
  s.attachments.clear();
  s.solveAll.clear();
  s.generation.clear();
  s.setAnswerTask(again.task);
  if (again.solveAll) {
    const prompt = solveAllPrompt(again.extra);
    s.setPrompt(prompt);
    const chosen = s.books.allBooks.filter((b) => again.documentIds.includes(b.id)).map((b) => b.title);
    // Books that make a single part are asked in one request, below.
    if (await s.solveAll.start(again.documentIds, language, `All exercise questions: ${chosen.join(", ")}`.slice(0, 200), { fresh: true, extra: again.extra })) return;
    await s.generation.send(ROUTE_BY_TASK.solution, { prompt, documentIds: again.documentIds, language, photos: [], attachedText: "", fresh: true }, "solution");
    return;
  }
  s.setPrompt(again.prompt);
  const body = { prompt: again.prompt, documentIds: again.documentIds ?? undefined, language, photos: [], attachedText: again.attachedText, fresh: true };
  await s.generation.send(ROUTE_BY_TASK[again.task], body, again.task);
}

/**
 * "Solve again" from a saved answer (/dashboard?tool=solution&again=<id>, owner 13 Dec): once the books and the
 * account are loaded, the saved answer is asked afresh. Runs once per id; the address then drops the id, so a reload
 * doesn't ask again.
 */
export function useAgain(id: string | null, accountLoaded: boolean, screen: Screen) {
  const ready = accountLoaded && screen.books.loaded;
  const started = useRef<string | null>(null);
  const latest = useRef(screen);
  useEffect(() => {
    latest.current = screen;
  });
  useEffect(() => {
    if (!id || !ready || started.current === id) return;
    started.current = id;
    const s = latest.current;
    void (async () => {
      let again: Again | null | undefined;
      try {
        const res = await fetch(`/api/documents/${id}`);
        const data = (await res.json().catch(() => ({}))) as { answer?: { again?: Again | null }; error?: string };
        again = data.answer?.again;
        if (!res.ok) throw new Error(data.error ?? "Couldn't open the saved answer. Try again.");
        if (!again) throw new Error("This answer can't be made again here: it was made from photos. Ask it again with the photos.");
      } catch (err) {
        s.setError(err instanceof TypeError ? "You're offline. Connect, then tap Solve again." : err instanceof Error ? err.message : "Couldn't open the saved answer.");
        again = null;
      }
      s.router.replace(`/dashboard?tool=${again?.task ?? "solution"}`, { scroll: false });
      if (again) await askAgain(again, s);
    })();
  }, [id, ready]);
}
