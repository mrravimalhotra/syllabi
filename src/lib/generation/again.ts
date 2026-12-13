import { isAnswerLanguage, type AnswerLanguage } from "@/lib/generation/language";
import type { GenerationRequest } from "@/lib/generation/request";
import type { GeneratedDocumentRow, GenerationTaskType } from "@/types/database";

// "Solve again" on a saved answer (owner, 13 Dec): the answer keeps how it was asked, and the Ask screen asks the
// same afresh (never the saved copy). Answers made from photos can't be (the photos are not kept).

/** What "Solve again" sends: a "Solve all" of these books, or the same question on these books. */
export type Again =
  | { task: "solution"; solveAll: true; documentIds: string[]; language: AnswerLanguage | null }
  | { task: GenerationTaskType; solveAll: false; prompt: string; attachedText: string; documentIds: string[] | null; language: AnswerLanguage | null };

/** The kinds of answer that can be asked again (the others need photos, or have their own screen). */
const REDOABLE: GenerationTaskType[] = ["solution", "notes", "ad_hoc", "sample_paper"];

/** How an answer was asked, kept with it (null when it came from photos, which are not kept). */
export function requestToKeep(req: GenerationRequest): Record<string, unknown> | null {
  if (req.photos.length > 0) return null;
  return { prompt: req.typedPrompt, attachedText: req.attachedText, documentIds: req.documentIds ?? null, language: req.language, part: req.part };
}

/** What a combined "Solve all" answer keeps: its books (from its parts) and language. */
export function solveAllRequest(parts: Pick<GeneratedDocumentRow, "request" | "sources">[]): Record<string, unknown> {
  const ids = new Set<string>();
  let language: unknown = null;
  for (const p of parts) {
    const asked = p.request?.documentIds;
    if (Array.isArray(asked)) asked.forEach((id) => typeof id === "string" && ids.add(id));
    else (p.sources ?? []).forEach((s) => ids.add(s.document_id));
    language ??= p.request?.language ?? null;
  }
  return { solveAll: true, documentIds: [...ids], language };
}

/** Saved before answers kept how they were asked: a "Solve all" is known by its title, its books by its sources. */
const SOLVE_ALL_TITLE = /^(?:All exercise questions|Solve every question of every exercise)/;

/** How to ask a saved answer again, or null when it can't be. */
export function againOf(row: GeneratedDocumentRow): Again | null {
  if (!REDOABLE.includes(row.task_type)) return null;
  const r = row.request ?? null;
  const language = isAnswerLanguage(r?.language) ? r.language : null;
  const fromSources = [...new Set((row.sources ?? []).map((s) => s.document_id))];
  if (r?.solveAll === true || (r === null && row.task_type === "solution" && SOLVE_ALL_TITLE.test(row.title))) {
    const ids = Array.isArray(r?.documentIds) ? r.documentIds.filter((id): id is string => typeof id === "string") : fromSources;
    return ids.length ? { task: "solution", solveAll: true, documentIds: ids, language } : null;
  }
  if (r === null || r.part === true || typeof r.prompt !== "string") return null;
  const attachedText = typeof r.attachedText === "string" ? r.attachedText : "";
  if (!r.prompt && !attachedText) return null;
  const ids = Array.isArray(r.documentIds) ? r.documentIds.filter((id): id is string => typeof id === "string") : null;
  return { task: row.task_type, solveAll: false, prompt: r.prompt, attachedText, documentIds: ids, language };
}
