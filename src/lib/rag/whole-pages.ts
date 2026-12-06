import { libraryOwners } from "@/lib/library-owners";
import { createAdminClient } from "@/lib/supabase/admin";
import type { MatchedChunk } from "@/types/database";

/** The most extra passages added for a "whole exercise" or "page 45" request. */
export const MAX_EXTRA = 60;
/** The most pages one request can name ("pages 40 to 60" stops here). */
export const MAX_NAMED_PAGES = 12;

const NAMES_A_PAGE = /\bpages?\s+(?=\d)/gi;
// After a page number: a range joiner (11-16, 11 to 16) or a list joiner (3, 5 and 7), then optionally another "page".
const NEXT_PAGE = /^\s*(-|–|to|and|,|&)\s*(?:pages?\s+)?(\d{1,4})(?!\d)/i;
// "pages 12 and 15 marks" is not the page 15.
const NOT_A_PAGE = /^\s*(?:marks?|questions?|words?|lines?|sentences?|times|points?)\b/i;
const WANTS_A_SECTION = /\b(exercises?|practice set|worksheet|revision|warm-?up|source analysis|all (?:the )?questions|every question|whole (?:exercise|chapter|page))\b/i;

/** Page numbers a request names ("page 45", "pages 12-14", "page 11 to page 16", "pages 3, 5 and 7"), at most 12. */
export function namedPages(query: string): number[] {
  const pages = new Set<number>();
  for (const start of query.matchAll(NAMES_A_PAGE)) {
    let rest = query.slice(start.index + start[0].length);
    const first = /^\d{1,4}/.exec(rest)?.[0];
    if (!first) continue;
    let from = Number(first);
    pages.add(from);
    rest = rest.slice(first.length);
    for (let next = NEXT_PAGE.exec(rest); next && !NOT_A_PAGE.test(rest.slice(next[0].length)); next = NEXT_PAGE.exec(rest)) {
      const n = Number(next[2]);
      const range = next[1] !== "," && next[1] !== "&" && next[1].toLowerCase() !== "and" && n >= from;
      const list = range ? Array.from({ length: Math.min(n - from + 1, MAX_NAMED_PAGES) }, (_, i) => from + i) : [n];
      list.forEach((x) => pages.add(x));
      from = n;
      rest = rest.slice(next[0].length);
    }
  }
  return [...pages].filter((n) => n >= 1).slice(0, MAX_NAMED_PAGES);
}

/** Whether the request is for a whole exercise or section, which often runs over several passages and pages. */
export function wantsWholeSection(query: string): boolean {
  return WANTS_A_SECTION.test(query);
}

/** The most pages of one exercise that are added. */
export const MAX_EXERCISE_PAGES = 12;
/** When no pages are marked as exercise, this many pages after the best match are added. */
export const PAGES_AFTER_MATCH = 5;

/** The pages of the unbroken stretch of exercise pages that holds `anchor` (or the nearest exercise page to it). */
function exerciseRun(exercisePages: number[], anchor: number): number[] {
  const pages = [...new Set(exercisePages)].sort((x, y) => x - y);
  if (pages.length === 0) return [];
  const nearest = pages.reduce((best, p) => (Math.abs(p - anchor) < Math.abs(best - anchor) ? p : best));
  const run = [nearest];
  for (let p = nearest - 1; pages.includes(p); p--) run.unshift(p);
  for (let p = nearest + 1; pages.includes(p); p++) run.push(p);
  return run.slice(0, MAX_EXERCISE_PAGES);
}

type Row = Omit<MatchedChunk, "similarity">;
/** The most chunks of in-lesson question boxes added to a whole-exercise request. */
export const MAX_LESSON_QUESTION_CHUNKS = 30;

const COLUMNS = "id, document_id, content, section_label, page_number, source_type, image_path";

/**
 * An exercise is many questions over several pages, but the search finds only
 * the closest few passages. So when the request names pages, or asks for a whole
 * exercise, every passage of those pages is added, so no question is left out:
 *  - named pages ("page 45"): exactly those;
 *  - "the exercise": the unbroken run of pages marked Exercise (when the book was
 *    uploaded) around the best match, so pages 11 to 16 of a book whose first ten
 *    pages are the textbook come whole; with no pages marked, the best match's
 *    page and the next five.
 */
export async function withWholePages(chunks: MatchedChunk[], query: string, ownerId: string): Promise<MatchedChunk[]> {
  const named = namedPages(query);
  if (chunks.length === 0 || (named.length === 0 && !wantsWholeSection(query))) return chunks;

  // The book is the best match's: page 45 of a different book would be a guess.
  const documentId = chunks[0].document_id;
  const inBook = chunks.filter((c) => c.document_id === documentId && c.page_number !== null);
  const admin = createAdminClient();
  const owners = await libraryOwners(ownerId);

  let pages = named;
  if (pages.length === 0) {
    const { data: marked, error } = await admin
      .from("chunks")
      .select("page_number")
      .in("owner_id", owners)
      .eq("document_id", documentId)
      .eq("source_type", "exercise")
      .limit(500);
    if (error) console.error("[retrieve] exercise pages", error);
    const exercisePages = ((marked ?? []) as { page_number: number | null }[]).flatMap((r) => (r.page_number === null ? [] : [r.page_number]));
    const anchorChunk = inBook.find((c) => c.source_type === "exercise") ?? inBook[0];
    if (anchorChunk) pages = exerciseRun(exercisePages, anchorChunk.page_number!);
    if (pages.length === 0) {
      const first = Math.min(...inBook.slice(0, 3).map((c) => c.page_number!));
      pages = Number.isFinite(first) ? Array.from({ length: PAGES_AFTER_MATCH + 1 }, (_, i) => first + i) : [];
    }
  }
  if (pages.length === 0) return chunks;

  const { data, error } = await admin
    .from("chunks")
    .select(COLUMNS)
    .in("owner_id", owners)
    .eq("document_id", documentId)
    .in("page_number", pages)
    .order("page_number")
    .order("chunk_index")
    .limit(MAX_EXTRA);
  if (error) {
    // The usual search results are still good; carry on with them.
    console.error("[retrieve] whole pages", error);
    return chunks;
  }

  // Question boxes inside the lesson (Warm-up, Source Analysis...) are questions to answer too, in the book's order before the exercise.
  const lesson = named.length > 0 ? [] : await lessonQuestions(documentId, ownerId, MAX_LESSON_QUESTION_CHUNKS);

  const seen = new Set(chunks.map((c) => c.id));
  const extra = [...lesson, ...((data ?? []) as Row[])].filter((c) => !seen.has(c.id) && seen.add(c.id)).map((c) => ({ ...c, similarity: 0 }));
  return [...chunks, ...extra];
}

/** The chunks of one book that begin a question box inside the lesson ("[Questions: Warm-up]"), in page order. */
async function lessonQuestions(documentId: string, ownerId: string, limit: number): Promise<Row[]> {
  const { data, error } = await createAdminClient()
    .from("chunks")
    .select(COLUMNS)
    .in("owner_id", await libraryOwners(ownerId))
    .eq("document_id", documentId)
    .ilike("section_label", "[Questions%")
    .order("page_number")
    .order("chunk_index")
    .limit(limit);
  if (error) {
    console.error("[retrieve] lesson questions", error);
    return [];
  }
  return (data ?? []) as Row[];
}
