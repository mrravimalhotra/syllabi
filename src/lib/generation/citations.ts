import { keyWords } from "@/lib/rag/key-words";
import { withoutHandwriting } from "@/lib/rag/handwriting";
import type { AnswerCheck, GenerationTaskType, MatchedChunk } from "@/types/database";

// Answers say which book passage each answer came from ("[S2]"), code checks that the passage really holds
// it, and the marks are then turned into page references the parent can follow ("(p. 12)").

/** Tasks whose answers cite their sources (a sample paper is printed for the student, so it has none). */
export const CITING_TASKS: GenerationTaskType[] = ["solution", "notes", "ad_hoc"];

export const CITATION_RULE = `Sources: the reference material is numbered [Source 1], [Source 2], ... End each answer (each question's
answer, or each section of notes) with the number of every source it was taken from, written as [S2] or
[S1, S3]. Cite only a source that really contains what that answer says; give no source for general
knowledge (mark that "(general knowledge)" instead). Never cite a number that is not in the material.`;

const CITE = /\[S\s*(\d+(?:\s*,\s*S?\s*\d+)*)\]/g;
const numbersOf = (inside: string) => inside.split(",").map((n) => Number(n.replace(/\D/g, "")));

/** Share of a piece's key words found in the text it cites (1 when it has too few words to judge). */
function support(piece: string, cited: string): number {
  const words = keyWords(piece.replace(CITE, " "));
  if (words.length < 3) return 1;
  const haystack = cited.toLowerCase();
  return words.filter((w) => haystack.includes(w)).length / words.length;
}

/** Below this share of its key words found in the cited passages, a citation is doubted. */
const MIN_SUPPORT = 0.3;

/** A question about a picture on the page (a painting, photo, map, source...). */
const ABOUT_A_PICTURE = /\b(?:paintings?|pictures?|images?|photo(?:graph)?s?|figures?|fig\.|maps?|illustrations?|cartoons?|posters?|drawings?|sketch(?:es)?|sources?)\b/i;
/** A page whose reading describes a picture on it ("[Figure 2.12: A painting of ...]"). */
const HAS_A_PICTURE = /\[(?:Figure|Fig\.|Picture|Image|Photo|Map|Illustration|Painting)/i;

/**
 * Whether an answer describes a picture on the pages it cites: what it says comes from looking at the picture, which
 * the page's words only caption, so word matching can't check it (13 Dec: questions on a painting were doubted).
 */
export function describesPicture(questionAndAnswer: string, cited: { content: string }[]): boolean {
  return ABOUT_A_PICTURE.test(questionAndAnswer) && cited.some((c) => HAS_A_PICTURE.test(c.content));
}

/** Checks every citation: the source exists, and holds enough of what the cited part says. */
export function checkCitations(text: string, chunks: MatchedChunk[]): AnswerCheck[] {
  if (chunks.length === 0) return [];
  const problems: string[] = [];
  let checked = 0;
  let from = 0;
  for (const m of text.matchAll(CITE)) {
    // The part a citation covers: from the previous citation (or the start of its answer) up to it.
    const before = text.slice(from, m.index);
    const piece = before.split(/\n(?=\*\*Q|#|\*\*[A-Z])/).pop() ?? before;
    from = m.index! + m[0].length;
    const nums = numbersOf(m[1]);
    const missing = nums.filter((n) => !chunks[n - 1]);
    if (missing.length) {
      problems.push(`${label(before)} cites source ${missing.join(", ")}, which is not in the material: cite the right source, or mark it "(general knowledge)".`);
      continue;
    }
    checked++;
    const cited = nums.map((n) => withoutHandwriting(chunks[n - 1].content) + " " + (chunks[n - 1].section_label ?? "")).join(" ");
    if (support(piece, cited) < MIN_SUPPORT && !describesPicture(before, nums.map((n) => chunks[n - 1]))) {
      // Shown to the parent, so only what was found; how to fix it is told to the writer (lib/generation/pipeline.ts).
      problems.push(`${label(before)} cites ${nums.map((n) => pageOf(chunks[n - 1])).join(", ")}, but its words don't closely match that page.`);
    }
  }
  if (problems.length) return problems.slice(0, 8).map((message) => ({ kind: "citation", ok: false, message }));
  return checked > 0 ? [{ kind: "citation", ok: true, message: `All ${checked} page reference${checked === 1 ? "" : "s"} checked against the pages they point to` }] : [];
}

/** The question it answers ("Q3 (b)", the last one named before the citation), else its first few words. */
function label(segment: string): string {
  const named = [...segment.matchAll(/\*\*\s*(Q[\w.() ]{0,14}?)[.:*]/g)].pop();
  if (named) return named[1].trim();
  const words = segment.replace(/[*#>`]/g, " ").trim().split(/\s+/).slice(0, 6).join(" ");
  return words ? `"${words}…"` : "An answer";
}

function pageOf(c: MatchedChunk): string {
  return c.page_number ? `p. ${c.page_number}` : c.section_label || "a passage";
}

/**
 * An answer cannot be both from the book and from general knowledge: a "(general knowledge)" mark on a line that
 * also cites a book source is removed (the citation, which code checks, stands).
 */
function withoutContradictoryTags(text: string): string {
  return text.replace(/[ \t]*\((?:general knowledge|not from the book)\)(?=[^\n]*\[S\s*\d)/gi, "");
}

/** The "[S2]" marks as page references: "(p. 12)", with the book's name when several books were used. */
export function withPageReferences(text: string, chunks: MatchedChunk[]): string {
  text = withoutContradictoryTags(text);
  if (chunks.length === 0) return text.replace(CITE, "").replace(/[ \t]+$/gm, "");
  const books = new Set(chunks.map((c) => c.book ?? c.document_id));
  return text.replace(CITE, (whole, inside: string) => {
    const refs = [...new Set(numbersOf(inside).map((n) => chunks[n - 1]).filter(Boolean).map((c) => (books.size > 1 && c.book ? `${c.book}, ${pageOf(c)}` : pageOf(c))))];
    return refs.length ? `(${refs.join("; ")})` : "";
  });
}

/** The citation check's word-matching doubt (as opposed to a source that doesn't exist). */
const WORDS_DONT_MATCH = /but its words don't closely match that page/;

/** The question numbers a place names: "Q3" → 3, "Q3 to Q5" → 3, 4, 5, "CBA-2, Q2, Q4" → 2, 4. */
function questionNumbers(where: string): number[] {
  const out = new Set<number>();
  for (const m of where.matchAll(/Q\s*\.?\s*(\d+)(?:\s*(?:to|-|–)\s*Q?\s*\.?\s*(\d+))?/gi)) {
    const from = Number(m[1]);
    const to = m[2] ? Math.min(Number(m[2]), from + 30) : from;
    for (let n = from; n <= to; n++) out.add(n);
  }
  return [...out];
}

/**
 * A page reference that only failed the word-matching test is settled by the app, not handed to the parent, when the
 * independent AI check read that answer against the books and found nothing wrong in it: it is an answer in its own
 * words (an interpretation, a summary). It becomes one note and doesn't lower the confidence (Report #11: three such
 * doubts took a clean answer from about 95% to 55%). Settled question by question (owner, 13 Dec: the app resolves
 * these itself): a doubt stays only when the check found a problem in the same question, or anywhere it can't place,
 * or couldn't run (`flagged` null). A source that doesn't exist always stays.
 */
export function settleWordDoubts(checks: AnswerCheck[], flagged: string[] | null): AnswerCheck[] {
  const wordDoubts = checks.filter((c) => c.kind === "citation" && !c.ok && WORDS_DONT_MATCH.test(c.message));
  if (flagged === null || wordDoubts.length === 0) return checks;
  const places = flagged.map(questionNumbers);
  // A problem the check couldn't put to a question ("the answer") leaves every doubt standing.
  if (places.some((p) => p.length === 0)) return checks;
  const named = new Set(places.flat());
  const doubts = wordDoubts.filter((c) => !questionNumbers(c.message.split(" cites ")[0]).some((n) => named.has(n)));
  if (doubts.length === 0) return checks;
  const note: AnswerCheck = {
    kind: "citation",
    ok: true,
    message: `${doubts.length} page reference${doubts.length === 1 ? " is" : "s are"} in the answer's own words (an interpretation or summary), so ${doubts.length === 1 ? "it" : "they"} couldn't be matched word for word; the independent check against your books found no mistake in ${doubts.length === 1 ? "it" : "them"}`,
  };
  return [...checks.filter((c) => !doubts.includes(c)), note];
}

