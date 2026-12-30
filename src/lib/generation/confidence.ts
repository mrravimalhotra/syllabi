// Two numbers shown with every answer, worked out by code from what the answer was made from:
//  1. how sure we are the answers are correct and grounded in the books, without assumptions;
//  2. how much of the answer comes from the books and how much from outside them (general knowledge or the web).
// Shown as "95 : 89" with a red, amber or green colour on each. They are estimates, not guarantees.

import { splitAnswerBlocks } from "@/lib/generation/blocks";
import { withoutHandwriting } from "@/lib/rag/handwriting";
import type { AnswerCheck } from "@/types/database";
import { describesPicture } from "@/lib/generation/citations";

export type Level = "green" | "amber" | "red";

/** A statement of the answer that was not found in the book passages, for finding out why. */
interface OutsideStatement {
  text: string;
  /** Percent of its meaningful words found in the book passages. */
  found: number;
  /** Some of the words that were not found. */
  missing: string[];
}

/** What the numbers were worked out from: kept with the answer so a low score can be traced to its cause. */
interface ConfidenceDetails {
  /** Statements of the answer judged, and how many were found in the books. */
  statements: number;
  grounded: number;
  /** The book passages the answer was written from. */
  passages: number;
  passageChars: number;
  /** Where they came from: "exercise p1-p10 (10), textbook p1 (1)". */
  pages: string;
  /** How they were found. */
  retrieval: string;
  topSimilarity: number | null;
  coverageLow: boolean;
  usedSearchGrounding: boolean;
  weakPages: number;
  failedChecks: number;
  /** The statements furthest from the books (at most 6). */
  outside: OutsideStatement[];
}

/** An answer of the exercise that should be checked by a person: it is mostly not in the books. */
interface ReviewItem {
  /** Which block of the answer (see splitAnswerBlocks). */
  index: number;
  /** "Q3.2". */
  label: string;
  /** Percent of the answer's words found in the book passages. */
  found: number;
  level: "amber" | "red";
  reason: string;
}

/** One question's own two numbers (owner, 13 Nov: "each question should have its own grounding and confidence score"). */
interface QuestionScore {
  /** Which block of the answer (see splitAnswerBlocks). */
  index: number;
  /** "Q3.2". */
  label: string;
  /** In an answer put together from parts: the part it came from ("pages 9 to 11"). */
  group?: string;
  correct: number;
  fromBook: number;
}

export interface AnswerConfidence {
  /** 0 to 99: how sure we are the answers are correct and grounded in the books. */
  correct: number;
  /** 0 to 100: the share of the answer that comes from the books (the rest is from outside them). */
  fromBook: number;
  /** Why the numbers are what they are, most important first. */
  reasons: string[];
  /** The facts behind the numbers (answers made before these were kept have none). */
  details?: ConfidenceDetails;
  /** Answers worth checking by a person, for an exercise answered question by question. */
  review?: ReviewItem[];
  /** Each question's own numbers, for an exercise answered question by question; the two numbers above are their average. */
  questions?: QuestionScore[];
}

interface ConfidencePassage {
  content: string;
  source_type?: string;
  page_number?: number | null;
  similarity?: number;
}

/** How the passages were found (see RetrievalStats). */
interface RetrievalNote {
  mode: "search" | "exercise" | "full";
  books: number;
  totalChars: number;
  sectionChunks: number;
  questions: number;
  supportChunks: number;
  topSimilarity: number | null;
}

export interface ConfidenceInput {
  text: string;
  /**
   * New questions made from the books (a sample paper): they are new by design, so neither the words nor each
   * question is compared with the pages; "from your books" says whether the chapter was found (Report #14).
   */
  newQuestions?: boolean;
  /** The passages of the books the answer was written from. */
  context: ConfidencePassage[];
  retrieval?: RetrievalNote;
  checks: AnswerCheck[];
  /** The best passage matched the question only weakly. */
  coverageLow: boolean;
  usedSearchGrounding: boolean;
  /** Pages the answer relied on that were hard to read when scanned. */
  weakPages: number;
}

/** Green from 80, amber from 60, red below: the same for both numbers. */
export function levelOf(score: number): Level {
  return score >= 80 ? "green" : score >= 60 ? "amber" : "red";
}

const STOPWORDS = new Set(
  (
    "a about above after again against all also am an and any are as at be because been before being below between both but by can could did do does doing down during each few for from further had has have having he her here hers him his how i if in into is it its itself just me more most my no nor not now of off on once only or other our out over own same she should so some such than that the their them then there these they this those through to too under until up very was we were what when where which while who whom why will with would you your yours " +
    "answer ans question explain describe following given also like called known one two three many much make made used use using may might must shall"
  ).split(" ")
);

/** A word reduced to its root, so "farms", "farming" and "farmed" match. */
function stem(word: string): string {
  const w = word.toLowerCase();
  if (w.length <= 4 || !/^[a-z]+$/.test(w)) return w;
  return w.replace(/(?:ing|edly|ed|es|ly|s)$/, "") || w;
}

/** The meaningful words of a text, as roots: no filler words, no one-letter words. Hindi and Marathi words are kept whole. */
function contentWords(text: string): string[] {
  const words = text.toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
  return words.filter((w) => (/^[a-z]+$/.test(w) ? w.length > 2 && !STOPWORDS.has(w) : w.length > 1)).map(stem);
}

/** The statements of an answer: its sentences, without headings, question lines, code and table rules. */
function statements(text: string): string[] {
  return text
    .replace(/```[\s\S]*?```/g, "\n")
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l && !/^#{1,6}\s/.test(l) && !/^[|\s:-]+$/.test(l))
    // A bold line is the question being answered, restated.
    .filter((l) => !/^\*\*[^*]+\*\*:?$/.test(l))
    .flatMap((l) => l.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, "").replace(/^\*\*Ans(?:wer)?:?\*\*:?\s*/i, "").replace(/[*_`>|]/g, "").split(/(?<=[.!?।])\s+/))
    .map((s) => s.trim())
    .filter(Boolean);
}

const OUTSIDE_NOTE = /not from the book|general knowledge|outside the book|not in the book|from the web|web search/i;
/** A statement is "from the book" when this share of its meaningful words are found in the book passages. */
export const GROUNDED_SHARE = 0.55;
const MIN_WORDS = 4;

interface Analysis {
  /** Percent of the answer's words that are in statements found in the book, or null when there is too little to judge. */
  share: number | null;
  statements: number;
  grounded: number;
  outside: OutsideStatement[];
}

const knownWords = (context: { content: string }[]) => new Set(contentWords(context.map((c) => withoutHandwriting(c.content)).join("\n")));

/** Judges each statement of the answer against the book passages. */
function analyse(text: string, context: { content: string }[], known = knownWords(context)): Analysis {
  let groundedWords = 0;
  let totalWords = 0;
  let statementCount = 0;
  let groundedCount = 0;
  const outside: OutsideStatement[] = [];
  for (const statement of statements(text)) {
    const words = [...new Set(contentWords(statement))];
    if (words.length < MIN_WORDS) continue;
    totalWords += words.length;
    statementCount++;
    const missing = words.filter((w) => !known.has(w));
    const found = (words.length - missing.length) / words.length;
    if (found >= GROUNDED_SHARE && !OUTSIDE_NOTE.test(statement)) {
      groundedWords += words.length;
      groundedCount++;
    } else {
      outside.push({ text: statement.slice(0, 160), found: Math.round(found * 100), missing: missing.slice(0, 8) });
    }
  }
  outside.sort((a, b) => a.found - b.found);
  return { share: totalWords === 0 ? null : Math.round((groundedWords / totalWords) * 100), statements: statementCount, grounded: groundedCount, outside: outside.slice(0, 6) };
}

/** Below this share of its words found in the books, an answer is flagged for review (below the second number, red). */
export const REVIEW_BELOW = 60;
export const REVIEW_RED_BELOW = 40;
/** An exercise has to be answered question by question for answers to be flagged. */
const MIN_BLOCKS = 2;

/** The answers (one per question) that are mostly not in the books, so a person can check them first. */
function reviewItems(text: string, context: { content: string }[]): ReviewItem[] {
  const blocks = splitAnswerBlocks(text);
  if (blocks.filter((b) => b.label !== null).length < MIN_BLOCKS || context.length === 0) return [];
  const known = knownWords(context);
  const items: ReviewItem[] = [];
  blocks.forEach((block, index) => {
    if (block.label === null) return;
    const own = analyse(block.text, context, known);
    // A short answer (True, a word) has too little to judge: judge the question it answers instead.
    const found = own.share ?? analyse(block.text.replace(/\*\*/g, " ").replace(/\bAns(?:wer)?:/gi, ". "), context, known).share;
    if (found === null || found >= REVIEW_BELOW) return;
    const general = OUTSIDE_NOTE.test(block.text);
    items.push({
      index,
      label: block.label,
      found,
      level: found < REVIEW_RED_BELOW ? "red" : "amber",
      reason: general ? "From general knowledge, not from your books." : `Only ${found}% of this answer's words are in your books.`,
    });
  });
  return items;
}

/** The percentage (0 to 100) of the answer's content found in the book passages, or null when there is too little to judge. */
export function bookShare(text: string, context: { content: string }[]): number | null {
  return analyse(text, context).share;
}

/** "exercise p1-p10 (10), textbook p1 (1)": which kinds of page the passages came from. */
function pagesSummary(context: ConfidencePassage[]): string {
  const groups = new Map<string, { pages: Set<number>; count: number }>();
  for (const c of context) {
    const g = groups.get(c.source_type ?? "unknown") ?? { pages: new Set<number>(), count: 0 };
    g.count++;
    if (c.page_number) g.pages.add(c.page_number);
    groups.set(c.source_type ?? "unknown", g);
  }
  return [...groups]
    .map(([kind, g]) => {
      const pages = [...g.pages].sort((a, b) => a - b);
      const list = pages.length === 0 ? "" : pages.length > 3 ? ` p${pages[0]}-p${pages[pages.length - 1]}` : ` ${pages.map((p) => `p${p}`).join(", ")}`;
      return `${kind}${list} (${g.count})`;
    })
    .join(", ");
}

function retrievalSummary(r: RetrievalNote | undefined): string {
  if (!r) return "not recorded";
  if (r.mode === "full") return `every page of the selected books was passed (${r.books} book${r.books === 1 ? "" : "s"}, ${r.totalChars.toLocaleString("en-IN")} characters)`;
  if (r.mode === "exercise") return `whole exercise: ${r.sectionChunks} exercise passages added; ${r.questions} questions searched in the books, ${r.supportChunks} lesson passages added`;
  return `closest passages only${r.sectionChunks > 0 ? `, ${r.sectionChunks} added whole` : ""}${r.totalChars > 0 ? ` (the selected books hold ${r.totalChars.toLocaleString("en-IN")} characters: too much to pass whole)` : ""}`;
}

/** The first number: starts from the book share, then points are added and taken off, each with its reason. */
function correctness(input: ConfidenceInput, fromBook: number, reasons: string[]): number {
  // "Not double-checked" is not a problem found, only a check missing: it costs less, and says so.
  const unchecked = input.checks.some((c) => c.kind === "review" && !c.ok && c.message.startsWith("Not double-checked"));
  const failed = input.checks.filter((c) => !c.ok && !(c.kind === "review" && c.message.startsWith("Not double-checked")));
  const calculations = input.checks.filter((c) => c.kind === "calculation");
  let correct = 55 + 0.4 * fromBook;
  if (failed.length > 0) {
    correct -= Math.min(40, 20 * failed.length);
    reasons.unshift(`${failed.length} automatic check${failed.length === 1 ? "" : "s"} found a problem: ${failed[0].message}.`);
  } else if (calculations.length > 0) {
    correct += 5;
    reasons.push("Every calculation was checked by an exact calculator.");
  }
  if (unchecked) {
    correct -= 10;
    reasons.push("It could not be double-checked by the independent AI check this time.");
  }
  if (input.checks.some((c) => c.kind === "coverage" && c.ok)) correct += 3;
  if (input.checks.some((c) => c.kind === "review" && c.ok)) {
    correct += 5;
    reasons.push("An independent AI check against your books found no mistakes.");
  }
  if (input.coverageLow && input.context.length > 0) {
    correct -= 10;
    reasons.push("Your books matched the question only weakly.");
  }
  if (input.usedSearchGrounding) {
    correct -= 8;
    reasons.push("A web search was used: its facts were not checked against your books.");
  }
  if (input.weakPages > 0) {
    correct -= Math.min(15, 5 * input.weakPages);
    reasons.push(`${input.weakPages} page${input.weakPages === 1 ? "" : "s"} it relied on ${input.weakPages === 1 ? "was" : "were"} hard to read when scanned.`);
  }
  // An answer mostly from outside the books can't be called well grounded.
  return fromBook < 40 ? Math.min(correct, 65) : correct;
}

/** A label as written in a check's message: "Q1 (a)" and "Q1(a)" are the same. */
const labelKey = (label: string) => label.toLowerCase().replace(/[\s().]/g, "");

/** Whether a check's message is about this question (its label, not a longer one such as Q11 for Q1). */
function mentions(message: string, label: string): boolean {
  const text = labelKey(message);
  const key = labelKey(label);
  for (let at = text.indexOf(key); at !== -1; at = text.indexOf(key, at + 1)) {
    if (!/[0-9]/.test(text[at + key.length] ?? "")) return true;
  }
  return false;
}

/**
 * Which question (block index) a failed check is about: the question its message names; else the question whose
 * text it quotes ('"2. When the thief gave the…" cites p. 8'); else, for a label such as "Q.A.1" (section A, Q1)
 * that names no question exactly, the one question with that number. Null when it can't be told.
 */
function ownerOf(check: AnswerCheck, blocks: { label: string | null; text: string }[]): number | null {
  const named = blocks.findIndex((b) => b.label !== null && mentions(check.message, b.label));
  if (named !== -1) return named;
  const quoted = /"([^"]{8,}?)…?"/.exec(check.message)?.[1]?.replace(/…$/, "").trim();
  if (quoted) {
    const at = blocks.findIndex((b) => b.label !== null && b.text.includes(quoted));
    if (at !== -1) return at;
  }
  const number = /\bQ[.\s]*(?:[A-Z][.\s]*)?(\d+)\b/.exec(check.message)?.[1];
  if (number) {
    const same = blocks.flatMap((b, i) => (b.label !== null && new RegExp(`^Q\\.?\\s*${number}(?![0-9])`).test(b.label) ? [i] : []));
    if (same.length === 1) return same[0];
  }
  return null;
}

const NOT_CHECKED = (c: AnswerCheck) => c.kind === "review" && !c.ok && c.message.startsWith("Not double-checked");
// An answer that names the page it rests on: "(p. 4)", "(Unit 16, p. 4)", or a source mark before it becomes one.
const CITES_PAGE = /\(([^()]*,\s*)?p\.\s*\d|\[S\s*\d/;
const clamp = (n: number) => Math.max(5, Math.min(99, Math.round(n)));

/** The answer-wide things that lower every question's first number: web search, weak matches, hard-to-read pages. */
function sharedPenalty(input: ConfidenceInput): number {
  return (input.usedSearchGrounding ? 8 : 0) + (input.coverageLow && input.context.length > 0 ? 10 : 0) + Math.min(15, 5 * input.weakPages);
}

/**
 * Each question's two numbers. Correct: high when the independent check read the answer against the books and found
 * nothing in this question; low when it, or a code check, found a problem here; in between when it couldn't run.
 * From the book: the share of its words in the pages; an answer citing its page that the check found right counts as
 * from the book even in its own words (an interpretation, a summary: Report #11).
 */
function questionScores(input: ConfidenceInput): (QuestionScore & { problems: number })[] {
  const blocks = splitAnswerBlocks(input.text);
  if (blocks.filter((b) => b.label !== null).length < MIN_BLOCKS) return [];
  const known = knownWords(input.context);
  const failed = input.checks.filter((c) => !c.ok && !NOT_CHECKED(c));
  const owner = (c: AnswerCheck) => ownerOf(c, blocks);
  // A problem that can't be put to a question: a wrong sum (the calculator found it in the whole answer) counts
  // fully against every question; a doubt about an unnamed question costs each a little (Report #12: one unnamed
  // doubt had taken every question of a part from 95 to 55).
  const unplaced = failed.filter((c) => owner(c) === null);
  const everywhere = unplaced.filter((c) => c.kind === "calculation" || c.kind === "marks").length;
  const vague = Math.min(10, 5 * (unplaced.length - everywhere));
  const checkedClean = (problems: number) => problems === 0 && input.checks.some((c) => c.kind === "review" && c.ok);
  const unchecked = input.checks.some(NOT_CHECKED);
  const shared = sharedPenalty(input);
  return blocks.flatMap((block, index) => {
    if (block.label === null) return [];
    const label = block.label;
    const problems = everywhere + failed.filter((c) => owner(c) === index).length;
    // A short answer (True, a word) has too little to judge: judge the question it answers instead.
    const own = analyse(block.text, input.context, known).share ?? analyse(block.text.replace(/\*\*/g, " ").replace(/\bAns(?:wer)?:/gi, ". "), input.context, known).share;
    // Still too little (a one-word answer to a short question): go by how well the pages matched, as for a whole answer.
    const share = input.context.length === 0 ? 0 : (own ?? (input.coverageLow ? 40 : 85));
    // An answer describing a picture on the pages (a painting, a map) can't be found in their words: with no problem
    // found in it, it counts as from the book, like an answer the check confirmed (13 Dec: painting questions scored 0%).
    const citedPages = new Set([...block.text.matchAll(/\bp\.\s*(\d+)/g)].map((m) => Number(m[1])));
    const picture = problems === 0 && describesPicture(block.text, input.context.filter((c) => c.page_number != null && citedPages.has(c.page_number)));
    const confirmed = (checkedClean(problems) || picture) && CITES_PAGE.test(block.text) && !OUTSIDE_NOTE.test(block.text);
    const fromBook = confirmed ? Math.max(share, 85) : share;
    // The same rule as the whole answer's (see correctness), applied to this question alone.
    let correct = 55 + 0.4 * fromBook - Math.min(40, 20 * problems) + (checkedClean(problems) ? 5 : 0) - (unchecked ? 10 : 0);
    if (OUTSIDE_NOTE.test(block.text) || fromBook < 40) correct = Math.min(correct, 65);
    return [{ index, label, correct: clamp(correct - shared - vague), fromBook: Math.round(fromBook), problems }];
  });
}

/** The questions a person should look at first: a problem found, or mostly not from the books. */
function toCheck(questions: (QuestionScore & { problems: number })[], input: ConfidenceInput): ReviewItem[] {
  if (input.context.length === 0) return [];
  const blocks = splitAnswerBlocks(input.text);
  return questions
    .filter((q) => q.problems > 0 || q.fromBook < REVIEW_BELOW)
    .map((q) => {
      const general = OUTSIDE_NOTE.test(blocks[q.index]?.text ?? "");
      const reason = general ? "From general knowledge, not from your books." : q.fromBook < REVIEW_BELOW ? `Only ${q.fromBook}% of this answer's words are in your books.` : "A check found a problem in this answer.";
      return { index: q.index, label: q.label, found: q.fromBook, level: q.fromBook < REVIEW_RED_BELOW || q.problems > 0 ? "red" : "amber", reason };
    });
}

const average = (values: number[]) => Math.round(values.reduce((sum, v) => sum + v, 0) / values.length);

/** Works out both numbers for an answer. */
export function scoreAnswer(input: ConfidenceInput): AnswerConfidence {
  const reasons: string[] = [];
  const analysis = analyse(input.text, input.context);
  let fromBook: number;
  if (input.context.length === 0) {
    fromBook = 0;
    reasons.push("No matching pages were found in your books, so this answer is from outside them.");
  } else if (input.newQuestions) {
    fromBook = input.coverageLow ? 40 : 85;
    reasons.push(input.coverageLow ? "Your books matched the topic only weakly, so many questions may come from outside them." : "The questions are new, made from the chapter in your books.");
  } else {
    // Too little in the answer to judge by words (a True, a one-word answer): go by how well the pages matched.
    fromBook = analysis.share ?? (input.coverageLow ? 40 : 85);
  }
  if (fromBook < 80 && input.context.length > 0) reasons.push(`About ${100 - fromBook}% of the answer is not found in the pages of your books.`);

  let correct = correctness(input, fromBook, reasons);
  // An exercise answered question by question: each question is scored on its own, and the answer's numbers are their average.
  const scored = input.newQuestions ? [] : questionScores(input);
  const questions: QuestionScore[] = scored.map((q) => ({ index: q.index, label: q.label, correct: q.correct, fromBook: q.fromBook }));
  if (questions.length > 0) {
    correct = average(questions.map((q) => q.correct));
    fromBook = average(questions.map((q) => q.fromBook));
    reasons.push(`Each of the ${questions.length} questions is scored on its own (see "By question"); the two numbers are their average.`);
  }
  const review = input.newQuestions ? [] : questions.length > 0 ? toCheck(scored, input) : reviewItems(input.text, input.context);
  if (review.length > 0) reasons.push(`${review.length} answer${review.length === 1 ? "" : "s"} should be checked: ${review.slice(0, 5).map((r) => r.label).join(", ")}${review.length > 5 ? " and more" : ""}.`);
  if (reasons.length === 0) reasons.push("The answer follows the pages of your books, and the automatic checks found nothing wrong.");
  const details: ConfidenceDetails = {
    statements: analysis.statements,
    grounded: analysis.grounded,
    passages: input.context.length,
    passageChars: input.context.reduce((sum, c) => sum + c.content.length, 0),
    pages: pagesSummary(input.context),
    retrieval: retrievalSummary(input.retrieval),
    topSimilarity: input.retrieval?.topSimilarity ?? null,
    coverageLow: input.coverageLow,
    usedSearchGrounding: input.usedSearchGrounding,
    weakPages: input.weakPages,
    failedChecks: input.checks.filter((c) => !c.ok).length,
    outside: analysis.outside,
  };
  return { correct: clamp(correct), fromBook, reasons, details, ...(review.length > 0 ? { review } : {}), ...(questions.length > 0 ? { questions } : {}) };
}

/** The facts behind the two numbers as plain text, to read on screen or paste into a problem report. Empty for answers made before these were kept. */
export function describeDetails(c: AnswerConfidence): string {
  const d = c.details;
  if (!d) return "";
  return [
    `Confidence ${c.correct} : ${c.fromBook} (correct and grounded : from the books)`,
    `Statements judged: ${d.statements}; found in the books: ${d.grounded}; not found: ${d.statements - d.grounded}`,
    `Book passages the answer was written from: ${d.passages} (${d.passageChars.toLocaleString("en-IN")} characters)`,
    `Where they came from: ${d.pages || "none"}`,
    `How they were found: ${d.retrieval}`,
    `Closest match to the request: ${d.topSimilarity === null ? "n/a" : d.topSimilarity.toFixed(2)}${d.coverageLow ? " (weak: the books matched the request only weakly)" : ""}`,
    `Web search used: ${d.usedSearchGrounding ? "yes" : "no"}; hard-to-read pages relied on: ${d.weakPages}; automatic checks failed: ${d.failedChecks}`,
    ...(d.outside.length > 0
      ? ["Statements furthest from the books (percent of their words found in the books, and words not found):", ...d.outside.map((o) => `- ${o.found}%: ${o.text}  [not found: ${o.missing.join(", ")}]`)]
      : ["Every statement judged was found in the books."]),
  ].join("\n");
}

/**
 * The confidence of an answer put together from parts ("Solve all"): every part's questions, each with its own two
 * numbers and the part it came from, lined up with the questions of the combined text; the answer's numbers are their
 * average. Parts scored before questions were (or a text whose questions don't line up): the least sure part speaks
 * for the whole, as before.
 */
export function combinedConfidence(parts: { label: string; confidence: AnswerConfidence | null }[], combinedText: string): AnswerConfidence | null {
  const scored = parts.filter((p): p is { label: string; confidence: AnswerConfidence } => p.confidence !== null);
  const leastSure = [...scored].sort((a, b) => a.confidence.correct - b.confidence.correct)[0]?.confidence ?? null;
  if (scored.length === 0 || scored.some((p) => !p.confidence.questions?.length)) return leastSure;
  const group = (label: string) => label.split(": ").pop() ?? label;
  const all = scored.flatMap((p) => p.confidence.questions!.map((q) => ({ ...q, group: group(p.label) })));
  const labelled = splitAnswerBlocks(combinedText)
    .map((b, index) => ({ b, index }))
    .filter((x) => x.b.label !== null);
  if (labelled.length !== all.length || labelled.some((x, i) => x.b.label !== all[i].label)) return leastSure;
  const questions = all.map((q, i) => ({ ...q, index: labelled[i].index }));
  const review = questions.filter((q) => q.correct < 60 || q.fromBook < REVIEW_BELOW).map((q) => {
    const from = scored.flatMap((p) => p.confidence.review ?? []).find((r) => r.label === q.label && r.found === q.fromBook);
    return { index: q.index, label: q.label, found: q.fromBook, level: (q.correct < 60 || q.fromBook < REVIEW_RED_BELOW ? "red" : "amber") as "red" | "amber", reason: from?.reason ?? "A check found a problem in this answer." };
  });
  return {
    ...leastSure!,
    correct: average(questions.map((q) => q.correct)),
    fromBook: average(questions.map((q) => q.fromBook)),
    reasons: [
      `Each of the ${questions.length} questions is scored on its own (see "By question"); the two numbers are their average.`,
      ...scored
        .flatMap((p) => p.confidence.reasons)
        // A part's own share of words from the books says nothing about the whole: its questions are averaged instead.
        .filter((r) => !/is scored on its own|^About \d+% of the answer is not found/.test(r))
        .filter((r, i, a) => a.indexOf(r) === i)
        .slice(0, 4),
    ],
    questions,
    ...(review.length > 0 ? { review } : { review: undefined }),
  };
}

