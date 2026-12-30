import { EMPTY_REWARDS, STICKERS, STARS_PER_STICKER, dayOf, earn, parseRewards, parseRewardsSync, starsToNextSticker, stickersFor, streakOf } from "@/lib/rewards";
import { describe, explain, worksheetMarkdown, makeQuiz, markOrder, normaliseSettings, parseSample, settingsProblem, type OrderSettings } from "@/lib/practice/order";
import type { PracticeNumber } from "@/lib/practice/numbers";
import { makeCompareQuiz, makeCvcQuiz, makeSightQuiz, type CompareSettings, type SightSettings } from "@/lib/kindergarten/quiz";
import { IPA, PHONEMES, blendStart, soundText } from "@/lib/kindergarten/phonics";
import { makeBlendQuiz, cvcPool } from "@/lib/kindergarten/quiz";
import { DEFAULT_GAMES, GAME_IDS, GAME_LEVELS, PHRASES, isGames, makeGameQuiz, numberName } from "@/lib/kindergarten/games";
import { PLACE_MAX, makePlaceQuiz, onesOf, placeSpeech, placeValue, tensOf, tutorialNumber, tutorialSteps } from "@/lib/kindergarten/place-value";
import { blockedReason, buildRequestBody, questionProblem, type Question } from "@/app/dashboard/_ask/build-request";
import { checkPages } from "@/lib/ingestion/upload-pages";
import { parsePhotos } from "@/lib/generation/attachments";
import { PAPER_REPORT } from "../fixtures/bhakti-exercise-pages";
import { applySettledMarks, checkMixedNumbers, checkPaperMarks, paperConfidence, withConfidenceLine, checkRightAnswerMarks, checkTeacherAlgebra, checkTickedSteps, checkWronglyMarked, gradeFor, gradeScaleText, withoutStudentWork } from "@/lib/checks/paper";
import { wrongAlgebraSteps } from "@/lib/checks/algebra";
import { checkArithmetic } from "@/lib/checks/arithmetic";
import { isNoQuestions, solveParts } from "@/lib/generation/solve-parts";
import { solveAllExtra, solveAllPrompt } from "@/app/dashboard/_ask/commands";
import { namedPages } from "@/lib/rag/whole-pages";
import { withoutRepeats } from "@/lib/homework/duplicates";
import { ANY_BOOK, effectiveFilter, filterOptions, matchingBooks } from "@/lib/book-filter";
import { checkSamplePaper } from "@/lib/checks/rules";
import { autoKeyFor } from "@/lib/study-pack/auto-key";
import { pureProblem } from "@/lib/worked/detect";
import { splitAnswerBlocks } from "@/lib/generation/blocks";
import { HANDWRITTEN_PAGE, SOIL_EXERCISE_ANSWER, LESSON_PAGES, OUTSIDE_ANSWER, PAGES as BHAKTI_PAGES, SOIL_CONTEXT, SOIL_GROUNDED, SOIL_MIXED } from "../fixtures/bhakti-exercise-pages";
import { splitQuestions } from "@/lib/rag/split-questions";
import { handwritingIn, withoutHandwriting } from "@/lib/rag/handwriting";
import { chunkPageText } from "@/lib/ingestion/chunk";
import { fullContextBudget } from "@/lib/rag/budget";
import { COMMANDS, booksOfKinds, commandsInView, noBooksMessage, planCommand } from "@/app/dashboard/_ask/commands";
import { bookShare, combinedConfidence, describeDetails, levelOf, scoreAnswer } from "@/lib/generation/confidence";
import { scrub, scrubText } from "@/lib/debug/scrub";
import { parseBugReport, reportMarkdown, statusLabel } from "@/lib/bug-report";
import { pdfDisposition } from "@/lib/pdf/disposition";
import { signUpProblem, signUpRefusal } from "@/lib/signup-check";
import { parseGenerationRequest } from "@/lib/generation/request";
import { parseProfileUpdate } from "@/lib/profile-update";
import { extendedGuestUntil, parseAccountUpdate } from "@/lib/account-update";
import { parseStudyPackRequest } from "@/lib/study-pack/request";
import { parseProblem } from "@/lib/worked/parse";
import { byDeadline } from "@/lib/deadline";
import { describeOutcome } from "@/app/dashboard/library/_parts/upload-book";
import { LOGIN_ID, internalEmail, looksLikeLoginId, normaliseLoginId } from "@/lib/login-id";
import { readAnswerStream } from "@/lib/answer-stream";
import { factChecks, parseJudge, scoreCase } from "../quality/grade";
import { disagreements, numbersIn, parseFinals } from "@/lib/generation/second-solve";
import { checkCitations, settleWordDoubts, withPageReferences } from "@/lib/generation/citations";
import { pageNeedsPicture } from "@/lib/rag/page-pictures";
import { entriesFrom, givenDate, isNothing, normaliseSubject, parseDiaryDate } from "@/lib/homework/diary";
import { byDueDate, bySubject, helpQuestion, missingDiaryDay, pairUp } from "@/lib/homework/schedule";
import { diaryFromPages, diaryFromText } from "@/lib/homework/diary-text";
import type { MatchedChunk } from "@/types/database";
import { BOARD_COLUMNS, BOARD_ROWS, makeBoardGame, makeFamilySheet, makeMatchSheet, schoolFamilySheet, schoolMatchSheet } from "@/lib/kindergarten/worksheets";
import { againOf, requestToKeep, solveAllRequest } from "@/lib/generation/again";
import type { GeneratedDocumentRow } from "@/types/database";
import { BOARD_WORDS, CVC_WORDS, familiesOf, rimeOf, SIGHT_LEVELS, SIGHT_SETS, VOWELS } from "@/lib/kindergarten/words";

const DEFAULT_CVC_FOR_TEST = { vowels: ["a" as const], questions: 5 };

let passed = 0;
let failed = 0;
function check(ok: boolean, what: string) {
  if (ok) passed++;
  else {
    failed++;
    if (failed <= 20) console.log(`FAIL  ${what}`);
  }
}

// An independent reading of the value from the text (not the engine's own num/den).
function valueOf(n: PracticeNumber): number {
  const t = n.text.replace(/,/g, "");
  const mixed = /^(\d+) (\d+)\/(\d+)$/.exec(t);
  if (mixed) return Number(mixed[1]) + Number(mixed[2]) / Number(mixed[3]);
  const frac = /^(\d+)\/(\d+)$/.exec(t);
  if (frac) return Number(frac[1]) / Number(frac[2]);
  return Number(t);
}

function verify(s: OrderSettings, seed: number) {
  const quiz = makeQuiz(s, seed);
  const label = `${describe(s)} seed ${seed}`;
  check(quiz.length === s.questions, `${label}: ${quiz.length} of ${s.questions} questions`);
  for (const q of quiz) {
    const values = q.answer.map(valueOf);
    check(new Set(values.map((v) => v.toFixed(9))).size === s.size, `${label}: values not all different ${q.answer.map((n) => n.text)}`);
    const sorted = values.every((v, i) => i === 0 || (q.ascending ? v > values[i - 1] : v < values[i - 1]));
    check(sorted, `${label}: wrong order ${q.answer.map((n) => n.text)}`);
    check(q.numbers.length === s.size && q.numbers.every((n) => q.answer.includes(n)), `${label}: shown numbers differ from the answer`);
    check(markOrder(q, q.answer).every(Boolean), `${label}: the answer doesn't mark as right`);
    check(!markOrder(q, [...q.answer].reverse()).every(Boolean), `${label}: a reversed answer marks as right`);
    for (const n of q.answer) {
      const t = n.text.replace(/,/g, "");
      if (s.kind === "whole") check(t.length === s.digits && !t.startsWith("0"), `${label}: ${n.text} isn't ${s.digits} digits`);
      if (s.kind === "decimal") {
        const [int, frac] = t.split(".");
        check((s.digits === 0 ? int === "0" : int.length === s.digits && !int.startsWith("0")), `${label}: ${n.text} whole part`);
        check(frac.length >= s.minPlaces && frac.length <= s.maxPlaces && !frac.endsWith("0"), `${label}: ${n.text} decimal places`);
      }
      if (s.kind === "fraction") {
        const f = n.fraction!;
        check(f.bottom >= 2 && f.bottom <= s.maxDenominator, `${label}: ${n.text} bottom number`);
        check(s.improper || valueOf(n) < 1, `${label}: ${n.text} is bigger than 1`);
        check(!s.mixed ? !n.text.includes(" ") : true, `${label}: ${n.text} written as mixed`);
      }
    }
    if (s.spread !== null && s.kind !== "fraction") {
      const wholes = values.map(Math.floor);
      check(Math.max(...wholes) - Math.min(...wholes) <= s.spread, `${label}: spread ${wholes}`);
    }
    const e = explain(q);
    check(e.steps.length === s.size - 1, `${label}: explanation steps`);
    const words = JSON.stringify(e);
    check(!/undefined|NaN/.test(words), `${label}: explanation has undefined/NaN: ${words.slice(0, 300)}`);
    if (e.common) check(e.common.rows.every((r, i) => Math.abs(r.top / r.bottom - values[i]) < 1e-9), `${label}: common denominator rows`);
  }
}

const settings: Partial<OrderSettings>[] = [];
for (let digits = 1; digits <= 7; digits++) settings.push({ kind: "whole", digits }, { kind: "whole", digits, spread: 50 });
settings.push({ kind: "whole", digits: 3, spread: 4 }, { kind: "whole", digits: 2, size: 6 });
for (let digits = 0; digits <= 3; digits++) {
  for (const [minPlaces, maxPlaces] of [[1, 1], [1, 3], [2, 4]]) settings.push({ kind: "decimal", digits, minPlaces, maxPlaces });
  settings.push({ kind: "decimal", digits, minPlaces: 1, maxPlaces: 2, spread: 0 }, { kind: "decimal", digits, minPlaces: 1, maxPlaces: 3, spread: 5 });
}
for (const maxDenominator of [4, 6, 8, 12, 20]) {
  settings.push({ kind: "fraction", maxDenominator }, { kind: "fraction", maxDenominator, improper: true }, { kind: "fraction", maxDenominator, improper: true, mixed: true });
}
for (const raw of settings) {
  const s = normaliseSettings({ questions: 20, ...raw });
  if (settingsProblem(s)) {
    check(false, `settings rejected: ${JSON.stringify(raw)}: ${settingsProblem(s)}`);
    continue;
  }
  for (let seed = 1; seed <= 60; seed++) verify(s, seed * 7919);
  // The worksheet: every question, then the answer key, nothing missing.
  const sheet = worksheetMarkdown(s, makeQuiz(s, 3));
  check(/## Answer Key/.test(sheet) && (sheet.match(/^\d+\. /gm) ?? []).length === 2 * s.questions && !/undefined|NaN/.test(sheet), `worksheet for ${describe(s)}`);
}

// The same seed gives the same quiz.
const s = normaliseSettings({ kind: "decimal", digits: 1, minPlaces: 1, maxPlaces: 3 });
check(JSON.stringify(makeQuiz(s, 42), (_, v) => (typeof v === "bigint" ? String(v) : v)) === JSON.stringify(makeQuiz(s, 42), (_, v) => (typeof v === "bigint" ? String(v) : v)), "same seed, same quiz");

// The "longer decimal is bigger" trap appears.
let trap = 0;
for (let seed = 1; seed <= 50; seed++) {
  for (const q of makeQuiz(s, seed)) {
    const asc = [...q.answer].sort((a, b) => valueOf(a) - valueOf(b));
    if (asc.some((a, i) => asc.slice(i + 1).some((b) => (a.places ?? 0) > (b.places ?? 0)))) trap++;
  }
}
check(trap > 100, `the longer-decimal trap appears (${trap} questions)`);

// Samples.
const sample = (t: string) => parseSample(t);
check(JSON.stringify(sample("456")) === JSON.stringify({ settings: { kind: "whole", digits: 3 } }), "sample 456");
check(JSON.stringify(sample("4,07,500")) === JSON.stringify({ settings: { kind: "whole", digits: 6 } }), "sample 4,07,500");
check(JSON.stringify(sample("3.14")) === JSON.stringify({ settings: { kind: "decimal", digits: 1, minPlaces: 1, maxPlaces: 3 } }), "sample 3.14");
check(JSON.stringify(sample("0.5")) === JSON.stringify({ settings: { kind: "decimal", digits: 0, minPlaces: 1, maxPlaces: 2 } }), "sample 0.5");
check(JSON.stringify(sample(".25")) === JSON.stringify({ settings: { kind: "decimal", digits: 0, minPlaces: 1, maxPlaces: 3 } }), "sample .25");
check(JSON.stringify(sample("3/7")) === JSON.stringify({ settings: { kind: "fraction", improper: false, mixed: false, maxDenominator: 9 } }), "sample 3/7");
check(JSON.stringify(sample("7/4")) === JSON.stringify({ settings: { kind: "fraction", improper: true, mixed: false, maxDenominator: 7 } }), "sample 7/4");
check(JSON.stringify(sample("1 3/4")) === JSON.stringify({ settings: { kind: "fraction", improper: true, mixed: true, maxDenominator: 7 } }), "sample 1 3/4");
check(sample("") === null, "empty sample");
for (const bad of ["abc", "12345678", "3/0", "0/5", "1.23456"]) check(Boolean(sample(bad) && "error" in sample(bad)!), `sample ${bad} is rejected`);
check(settingsProblem(normaliseSettings({ kind: "whole", digits: 3, spread: 3 })) !== null, "spread 3 is too small for 5 numbers");

// One explanation of each kind printed in full, to read the wording.
for (const raw of [{ kind: "whole", digits: 4 }, { kind: "decimal", digits: 1, minPlaces: 1, maxPlaces: 3 }, { kind: "fraction", maxDenominator: 12 }, { kind: "fraction", maxDenominator: 9, improper: true, mixed: true }]) {
  const q = makeQuiz(normaliseSettings(raw), 11)[0];
  const e = explain(q);
  console.log(`${q.answer.map((n) => n.text).join(q.ascending ? " < " : " > ")}\n  ${e.rule}`);
  if (e.common) console.log(`  ${e.common.rows.map((r) => `${r.text} = ${r.top}/${r.bottom}`).join(", ")}`);
  for (const step of e.steps) console.log(`  ${step.relation}: ${step.reason}`);
}



// ---- Bug-scan regressions ----
{
  const opts = ["(a) A king", "(b) A beggar", "(c) A farmer"];
  check(JSON.stringify(autoKeyFor("Who?", "mcq", opts, "A beggar")) === '{"kind":"option","index":1}', "Auto key: the answer 'A beggar' is option b, not option a");
  check(JSON.stringify(autoKeyFor("Who?", "mcq", opts, "(c) A farmer")) === '{"kind":"option","index":2}', "Auto key: a lettered answer still works");
  const quarter = autoKeyFor("Half of 1/2 is ____", "fill", [], "**1/4**");
  check(quarter?.kind === "blank" && quarter.answers.includes("1 4") && !quarter.answers.includes("1"), "Auto key: 1/4 is not split into 1 and 4");
  const lakh = autoKeyFor("Write one lakh: ____", "fill", [], "**1,00,000**");
  check(lakh?.kind === "blank" && lakh.answers.includes("100000"), "Auto key: 1,00,000 accepts 100000");
  const either = autoKeyFor("The sky is ____", "fill", [], "**blue or grey**");
  check(either?.kind === "blank" && either.answers.join() === "blue,grey", "Auto key: alternatives are still split");
  const paperText = "1. Define a cell.\n3. Case study: read and answer\n(a) Name the part\n(b) Why needed\n\n## Answer Key\n**Q1. ** A unit of life.\n**Q3 (a). Name the part** Nucleus\n**Q3 (b). Why needed** It controls the cell.";
  check(checkSamplePaper(paperText, null).every((c) => c.ok), "Rules: a key headed 'Q3 (a).' covers question 3");
  check(pureProblem("Add 10, 20, 30, 40 and 50") === null, "Worked: five numbers to add go to the AI, not a four-number board");
  check(pureProblem("Find the LCM of 0.5 and 0.75") === null, "Worked: decimals in an LCM go to the AI");
  check(pureProblem("Find the LCM of 12, 18 and 30") !== null, "Worked: a plain LCM is still answered by code");
}

// ---- Kindergarten: CVC inventory and word families ----
{
  const every = VOWELS.flatMap((v) => CVC_WORDS[v]);
  check(every.length >= 120, `The CVC inventory has ${every.length} words, not 120 or more`);
  const pictures = every.map((w) => w.emoji).filter(Boolean);
  check(new Set(pictures).size === pictures.length, "Two CVC words share a picture, so a picture choice could be ambiguous");
  for (const family of ["at", "an", "ap", "et", "en", "in", "it", "ip", "ig", "ot", "op", "og", "ug", "un", "ut"]) {
    check(VOWELS.some((v) => familiesOf(v).includes(family)), `The word family -${family} is missing`);
  }
  for (const v of VOWELS) for (const rime of familiesOf(v)) {
    const words = CVC_WORDS[v].filter((w) => rimeOf(w.word) === rime);
    check(words.length >= 3 && words.every((w) => w.word[1] === v), `Family -${rime} is not three or more words of vowel ${v}`);
  }
  check(cvcPool({ vowels: ["a"], questions: 5, family: "at" }).every((w) => w.word.endsWith("at")), "A chosen family limits the words");
  check(cvcPool({ vowels: ["a"], questions: 5, family: "zz" }).length === CVC_WORDS.a.length, "An unknown family falls back to all the vowel's words");
  for (let seed = 1; seed <= 200; seed++) {
    for (const family of ["at", "ig", "ug", "ex"]) {
      const quiz = makeBlendQuiz({ vowels: ["a", "i", "u"], questions: 10, family }, seed);
      check(quiz.length === 10 && quiz.every((q) => q.choices.length === 3 && new Set(q.choices.map((c) => c.word)).size === 3), `Blend quiz for family ${family}`);
      const spell = makeCvcQuiz({ vowels: ["a", "i", "u"], questions: 10, family }, seed);
      check(spell.length === 10 && spell.every((q) => q.tray.length === 5), `Spelling quiz for family ${family}`);
      // Spell the word shows the picture of the word to spell, so every word it asks has one.
      for (const vowels of [["a"], ["e"], ["o", "u"], [...VOWELS]] as const) {
        const pictured = makeCvcQuiz({ vowels: [...vowels], questions: 10, family }, seed, true);
        check(pictured.length === 10 && pictured.every((q) => q.emoji !== null), `Spell the word asked a word without a picture (${family}, ${vowels})`);
      }
    }
  }
}

// ---- Kindergarten: place value and face value ----
for (let seed = 1; seed <= 400; seed++) {
  const n = tutorialNumber(seed);
  check(n >= 12 && n <= 98 && tensOf(n) !== onesOf(n) && onesOf(n) !== 0, `Lesson number ${n} has equal digits or a zero`);
  const steps = tutorialSteps(n);
  check(steps.length === 5 && steps.every((x) => x.say.length > 10), `Lesson for ${n} is incomplete`);
  check(steps[2].say.includes(`place value is ${tensOf(n) * 10}`) && steps[4].say.includes(`${n}`), `Lesson for ${n} states a wrong value`);
  for (const max of PLACE_MAX) {
    for (const questions of [5, 10] as const) {
      for (const q of makePlaceQuiz({ max, questions }, seed)) {
        const t = tensOf(q.number);
        const o = onesOf(q.number);
        check(q.number >= 11 && q.number <= max, `Place number ${q.number} outside 11 to ${max}`);
        check(q.choices.length === 3 && new Set(q.choices).size === 3 && q.choices.includes(q.answer), `Place choices for ${q.kind} ${q.number}: ${q.choices} (answer ${q.answer})`);
        const digit = q.column === "tens" ? t : o;
        const expected = q.kind === "face" ? digit : q.kind === "place" ? placeValue(digit, q.column) : q.kind === "which" ? digit : q.number;
        check(Number(q.answer) === expected, `Place answer ${q.answer} wrong for ${q.kind} ${q.number} ${q.column}`);
        check(placeSpeech(q).includes(String(q.kind === "build" ? "tap" : q.number)) || q.kind === "build", `Place speech for ${q.kind} ${q.number}`);
        if (q.kind !== "build") check(t !== o, `Place question about ${q.number} cannot tell its digits apart`);
      }
    }
  }
}

// ---- Kindergarten: word lists and quizzes ----
for (const vowel of VOWELS) {
  for (const { word, emoji } of CVC_WORDS[vowel]) {
    check(/^[bcdfghjklmnpqrstvwxyz][aeiou][bcdfghjklmnpqrstvwxyz]$/.test(word) && word[1] === vowel, `CVC word ${word} isn't consonant-vowel-consonant with vowel ${vowel}`);
    check(emoji === null || emoji.length > 0, `CVC word ${word} has an empty picture`);
  }
  check(CVC_WORDS[vowel].length >= 6, `Too few ${vowel} words`);
  check(CVC_WORDS[vowel].filter((w) => w.emoji).length >= 5, `Too few ${vowel} words with pictures`);
}
const allCvc = VOWELS.flatMap((v) => CVC_WORDS[v].map((w) => w.word));
check(new Set(allCvc).size === allCvc.length, "A CVC word is listed twice");
const DOLCH_SETS = SIGHT_LEVELS.filter((l) => l !== "school");
const everySight = DOLCH_SETS.flatMap((l) => [...SIGHT_SETS[l]]);
check(DOLCH_SETS.length === 5 && DOLCH_SETS.every((l) => SIGHT_SETS[l].length === 40), "There should be five Dolch sets of 40 words");
check(new Set(everySight.map((w) => w.toLowerCase())).size === everySight.length, "A Dolch word is listed twice");
check(SIGHT_LEVELS.flatMap((l) => [...SIGHT_SETS[l]]).every((w) => /^[A-Za-z']+$/.test(w)), "A sight word has an odd character");
check(new Set(SIGHT_SETS.school).size === SIGHT_SETS.school.length, "The school set repeats a word");

// Every word the school sent home must be in the app (pictures, spelling, board game or sight words).
const SCHOOL_WORDS = "cat map pod rub jog fit sin sun keg cub dot hut toy fix hit run joy bat pot bed cap dog pig pen bug man top pet hen sit".split(" ");
const spelling = new Set(VOWELS.flatMap((v) => CVC_WORDS[v].map((w) => w.word)));
const board = new Set(VOWELS.flatMap((v) => BOARD_WORDS[v]));
const sight = new Set(SIGHT_SETS.school as readonly string[]);
for (const w of SCHOOL_WORDS) check(spelling.has(w) || (sight.has(w) && (w === "toy" || w === "joy")), `School word "${w}" is not in the spelling game`);
for (const w of SCHOOL_WORDS) check(board.has(w) || w === "toy" || w === "joy", `School word "${w}" is not in the board game`);
for (const w of SCHOOL_WORDS) check(sight.has(w) || spelling.has(w), `School word "${w}" is missing`);
// The word families on the school's worksheet each have an example word.
for (const fam of ["at", "an", "ig", "op", "un", "et", "en", "it", "ot", "ub"]) check(spelling.has(["c", "m", "p", "t", "s", "p", "h", "s", "p", "c"][["at", "an", "ig", "op", "un", "et", "en", "it", "ot", "ub"].indexOf(fam)] + fam), `The school word family -${fam} has no example`);

for (let seed = 1; seed <= 400; seed++) {
  for (const questions of [5, 10]) {
    const vowelSets = [["a"], ["e", "i"], [...VOWELS]] as const;
    for (const vowels of vowelSets) {
      const quiz = makeCvcQuiz({ vowels: [...vowels], questions }, seed);
      check(quiz.length === questions, `CVC quiz length ${quiz.length}`);
      for (const q of quiz) {
        check(q.letters.join("") === q.word && vowels.includes(q.word[1] as never), `CVC question ${q.word} outside the chosen vowels`);
        check(q.tray.length === 5 && q.letters.every((l) => q.tray.includes(l)), `CVC tray for ${q.word} lacks its letters: ${q.tray}`);
        check(new Set(q.tray).size === new Set(q.letters).size + 2, `CVC tray for ${q.word} has a wrong extra letter: ${q.tray}`);
      }
      const words = quiz.map((q) => q.word);
      const poolSize = vowels.flatMap((v) => CVC_WORDS[v]).length;
      if (questions <= poolSize) check(new Set(words).size === words.length, `CVC quiz repeats a word within one round: ${words}`);
    }
    for (const level of SIGHT_LEVELS) {
      const settings: SightSettings = { level, questions };
      const list: readonly string[] = SIGHT_SETS[level];
      for (const q of makeSightQuiz(settings, seed)) {
        check(q.choices.length === 3 && new Set(q.choices.map((c) => c.toLowerCase())).size === 3, `Sight choices not 3 different words: ${q.choices}`);
        check(q.choices.includes(q.word) && list.includes(q.word), `Sight answer ${q.word} missing`);
        check(q.choices.filter((c) => c.toLowerCase() === q.word.toLowerCase()).length === 1, `Sight word ${q.word} appears twice`);
      }
    }
    for (const max of [5, 10, 20] as const) {
      const settings: CompareSettings = { max, questions };
      for (const q of makeCompareQuiz(settings, seed)) {
        check(q.left >= 1 && q.right >= 1 && q.left <= max && q.right <= max, `Compare group outside 1 to ${max}: ${q.left}, ${q.right}`);
        const expected = q.left === q.right ? "same" : (q.left > q.right) === (q.ask === "more") ? "left" : "right";
        check(q.answer === expected, `Compare answer wrong for ${q.left} vs ${q.right} (${q.ask})`);
      }
    }
  }
}
for (let seed = 1; seed <= 400; seed++) {
  for (const vowels of [["a"], ["e", "i"], [...VOWELS]] as const) {
    const fam = makeFamilySheet(seed, [...vowels]);
    check(fam.length >= 1 && fam.length <= 10 && new Set(fam.map((f) => f.rime)).size === fam.length, `Word-family sheet rows: ${fam.map((f) => f.rime)}`);
    check(fam.every((f) => f.example.endsWith(f.rime) && f.example.length === 3 && (vowels as readonly string[]).includes(f.vowel)), `A word-family example doesn't match its family`);
    const m = makeMatchSheet(seed, [...vowels]);
    const wordSet = new Set(m.pictures.map((p) => p.word));
    check(m.pictures.length === Math.min(10, m.pictures.length) && wordSet.size === m.pictures.length, `Match sheet repeats a picture`);
    check(m.words.length === m.pictures.length && m.words.every((w) => wordSet.has(w)) && new Set(m.words).size === m.words.length, `Match sheet words don't match its pictures`);
    check(m.pictures.length < 2 || m.words.some((w, i) => w !== m.pictures[i].word), `Match sheet leaves every word opposite its own picture`);
  }
}
for (const vowel of VOWELS) {
  for (const w of BOARD_WORDS[vowel]) check(/^[bcdfghjklmnpqrstvwxyz][aeiou][bcdfghjklmnpqrstvwxyz]$/.test(w) && w[1] === vowel, `Board word ${w} isn't CVC with vowel ${vowel}`);
  check(new Set(BOARD_WORDS[vowel]).size === BOARD_WORDS[vowel].length && BOARD_WORDS[vowel].length >= 19, `Board words for ${vowel}: duplicates or too few`);
}
for (let seed = 1; seed <= 400; seed++) {
  for (const vowels of [["a"], ["e"], ["i", "o"], [...VOWELS]] as const) {
    const cells = makeBoardGame(seed, [...vowels]);
    check(cells.length === BOARD_COLUMNS * BOARD_ROWS, `Board has ${cells.length} cells`);
    check(cells[0].kind === "start" && cells[cells.length - 1].kind === "pond", "Board must start at the start and end at the pond");
    const pads = cells.map((c, i) => (c.kind === "pad" ? i : -1)).filter((i) => i >= 0);
    check(pads.length >= 4 && pads.every((p, i) => p >= 4 && p <= cells.length - 4 && (i === 0 || p - pads[i - 1] >= 2)), `Lily pads badly placed: ${pads}`);
    const words = cells.flatMap((c) => (c.kind === "word" ? [c.word] : []));
    check(words.every((w) => vowels.some((v) => w[1] === v)), "A board word is outside the chosen vowels");
    const pool = vowels.reduce((n, v) => n + BOARD_WORDS[v as keyof typeof BOARD_WORDS].length, 0);
    if (words.length <= pool) check(new Set(words).size === words.length, `A board word repeats although there are enough words: ${seed}`);
  }
}
const schoolFam = schoolFamilySheet();
check(schoolFam.map((f) => `${f.rime} ${f.example}`).join(",") === "at cat,an man,ig pig,op top,un sun,et pet,en hen,it sit,ot pot,ub cub", "The school word-family sheet differs from the printed one");
const schoolMatch = schoolMatchSheet();
check(schoolMatch.pictures.length === 10 && schoolMatch.pictures.every((p) => p.emoji) && schoolMatch.words.join(" ") === "bat sun cat pot bed cap dog pig pen bug", "The school matching sheet differs from the printed one");
check(schoolMatch.words.every((w) => schoolMatch.pictures.some((p) => p.word === w)), "A school matching word has no picture");
// ---- Kindergarten: the look-and-tap games (missing letter, reading, numbers, patterns) ----

check(numberName(7) === "seven" && numberName(13) === "thirteen" && numberName(40) === "forty" && numberName(21) === "twenty-one" && numberName(99) === "ninety-nine" && numberName(100) === "one hundred", "number names");
check(new Set(PHRASES.map((p) => p.emoji)).size === PHRASES.length, "every phrase has its own picture");
check(isGames(DEFAULT_GAMES) && !isGames({ ...DEFAULT_GAMES, count: { level: "7", questions: 5 } }) && !isGames({}), "saved game choices are checked");
for (const id of GAME_IDS) {
  for (const { value: level } of GAME_LEVELS[id].options) {
    for (const questions of [5, 10]) {
      for (let seed = 1; seed <= 150; seed++) {
        const quiz = makeGameQuiz(id, { level, questions }, { vowels: ["a", "e", "i", "o", "u"], questions: 5 }, seed * 104729);
        const label = `${id} ${level} seed ${seed}`;
        check(quiz.length === questions, `${label}: ${quiz.length} questions`);
        for (const q of quiz) {
          check(q.choices.length === 3 && new Set(q.choices).size === 3 && q.choices.includes(q.answer), `${label}: choices ${q.choices} for ${q.answer}`);
          check(!/undefined|NaN/.test(JSON.stringify(q)), `${label}: undefined or NaN in ${JSON.stringify(q)}`);
          const sh = q.show;
          // Each answer worked out again from what the child sees.
          if (sh.kind === "missing") {
            check(sh.letters[sh.gap] === q.answer && (level !== "middle" || sh.gap === 1) && (level !== "ends" || sh.gap !== 1), `${label}: missing letter`);
            const vowel = (c: string) => "aeiou".includes(c);
            check(q.choices.every((c) => vowel(c) === vowel(q.answer)), `${label}: choices mix vowels and consonants ${q.choices}`);
          }
          if (sh.kind === "read") {
            check(!new RegExp(`\\b${sh.text}\\b`).test(q.speech) && q.help === sh.text, `${label}: the text to read is said aloud`);
            const pic = level === "words" ? Object.values(CVC_WORDS).flat().find((w) => w.word === sh.text)?.emoji : PHRASES.find((p) => p.text === sh.text)?.emoji;
            check(pic === q.answer, `${label}: picture for ${sh.text}`);
          }
          if (sh.kind === "count") check(String(sh.count) === q.answer && sh.count >= 1 && sh.count <= Number(level) && q.choices.every((c) => Number(c) >= 1 && Number(c) <= Number(level)), `${label}: count`);
          if (sh.kind === "next") {
            const known = sh.numbers.filter((n): n is number => n !== null);
            const gap = sh.numbers.indexOf(null);
            const expected = gap === 0 ? known[0] - 1 : known[gap - 1] + 1;
            check(String(expected) === q.answer && q.choices.every((c) => Number(c) >= 1 && Number(c) <= Number(level) && !known.includes(Number(c))), `${label}: ${sh.numbers} -> ${q.answer} from ${q.choices}`);
          }
          if (sh.kind === "bonds") check(sh.have + Number(q.answer) === sh.total && !/There are 1\./.test(q.speech) && sh.have >= 1 && sh.have < sh.total && q.choices.every((c) => Number(c) >= 0 && Number(c) <= sh.total), `${label}: bond`);
          if (sh.kind === "sum") {
            const max = level.endsWith("10") ? 10 : 5;
            const result = sh.op === "+" ? sh.a + sh.b : sh.a - sh.b;
            check(String(result) === q.answer && result >= 1 && result <= max && sh.a <= max && sh.b >= 1, `${label}: ${sh.a} ${sh.op} ${sh.b} = ${q.answer}`);
            check((level.startsWith("add") ? sh.op === "+" : level.startsWith("take") ? sh.op === "−" : true) && q.choices.every((c) => Number(c) >= 0 && Number(c) <= max), `${label}: sum kind or choices`);
          }
          if (sh.kind === "name") {
            const n = /^\d+$/.test(sh.text) ? Number(sh.text) : Number(q.answer);
            check(n >= 1 && n <= Number(level) && (/^\d+$/.test(sh.text) ? q.answer === numberName(n) : sh.text === numberName(n)), `${label}: number name ${sh.text} -> ${q.answer}`);
          }
          if (sh.kind === "pattern") {
            // The smallest repeating unit of what is shown predicts the next picture.
            const items = sh.items;
            const unit = [1, 2, 3, 4].find((u) => items.every((x, i) => x === items[i % u]))!;
            check(unit !== undefined && items[items.length % unit] === q.answer && items.length >= unit * 2, `${label}: pattern ${items.join("")} -> ${q.answer}`);
            check(level !== "ab" || unit === 2, `${label}: easy pattern is AB`);
          }
        }
      }
    }
  }
}
// Read and match, phrases: most wrong pictures share a word with the phrase.
{
  let sharing = 0;
  let total = 0;
  for (let seed = 1; seed <= 50; seed++)
    for (const q of makeGameQuiz("read", { level: "phrases", questions: 10 }, DEFAULT_CVC_FOR_TEST, seed)) {
      const words = (t: string) => t.split(" ").filter((w) => w.length > 2);
      const text = (q.show as { text: string }).text;
      for (const c of q.choices.filter((c) => c !== q.answer)) {
        total++;
        if (words(PHRASES.find((p) => p.emoji === c)!.text).some((w) => words(text).includes(w))) sharing++;
      }
    }
  check(sharing / total > 0.8, `phrase distractors share a word (${sharing} of ${total})`);
}

// ---- Phonics: every letter has a sound, a tip and a keyword ----
const LETTERS = "abcdefghijklmnopqrstuvwxyz".split("");
for (const l of LETTERS) {
  const p = PHONEMES[l];
  check(Boolean(p) && p.say.length > 0 && p.hold.length > 0 && p.tip.length > 10 && Boolean(p.keyword.emoji) && p.keyword.word.length > 1, `Letter ${l} lacks a sound, tip or keyword`);
  check(p?.say !== l && p?.say.toLowerCase() !== `${l}ee` && p?.say.toLowerCase() !== `${l}ay`, `Letter ${l} would be said as its name`);
}
check(LETTERS.filter((l) => PHONEMES[l].kind === "vowel").join("") === "aeiou", "Only a, e, i, o, u are vowels");
check(LETTERS.filter((l) => PHONEMES[l].kind === "continuous").join("") === "flmnrsvz", "The sounds you can hold should be f l m n r s v z");
check(soundText("m", true) === "mmmm" && soundText("p", true) === "puh" && soundText("m") === "mmm", "Stretching applies only to sounds that can be held");
const usedLetters = new Set([...VOWELS.flatMap((v) => CVC_WORDS[v].map((w) => w.word)), ...VOWELS.flatMap((v) => BOARD_WORDS[v])].join("").split(""));
for (const l of usedLetters) check(Boolean(PHONEMES[l]), `Letter ${l} is used in a word but has no sound`);
for (let seed = 1; seed <= 400; seed++) {
  for (const vowels of [["a"], ["e", "i"], [...VOWELS]] as const) {
    for (const q of makeBlendQuiz({ vowels: [...vowels], questions: 10 }, seed)) {
      check(q.choices.length === 3 && new Set(q.choices.map((c) => c.word)).size === 3, `Blend choices not 3 different pictures: ${q.choices.map((c) => c.word)}`);
      check(q.choices.some((c) => c.word === q.word && c.emoji === q.emoji) && q.choices.every((c) => c.emoji.length > 0), `Blend question ${q.word} has a wrong or empty choice`);
      check(q.letters.join("") === q.word && (vowels as readonly string[]).includes(q.word[1]), `Blend word ${q.word} outside the chosen vowels`);
    }
  }
}
for (const word of [...VOWELS.flatMap((v) => CVC_WORDS[v].map((w) => w.word)), ...VOWELS.flatMap((v) => BOARD_WORDS[v])]) {
  const start = blendStart(word.split(""));
  check(start.length >= 2 && start.startsWith(PHONEMES[word[0]].say.replace(/(uh|ih|ah)$/i, "").replace(/(.)\1{2,}$/, "$1")), `Blend start for ${word} is wrong: ${start}`);
}
check(blendStart(["m", "a", "p"]) === "maah" && blendStart(["s", "a", "t"]) === "saah" && blendStart(["c", "a", "t"]) === "kaah", `Blend start of map/sat/cat: ${blendStart(["m", "a", "p"])}, ${blendStart(["s", "a", "t"])}, ${blendStart(["c", "a", "t"])}`);
for (const l of LETTERS) check(typeof IPA[l] === "string" && IPA[l].length >= 1, `Letter ${l} has no IPA sound`);
check(IPA.a === "æ" && IPA.c === "k" && IPA.u === "ʌ", "IPA for a, c and u");
// The same seed gives the same questions (so a round can be repeated or printed).
check(JSON.stringify(makeCvcQuiz({ vowels: ["a", "o"], questions: 5 }, 77)) === JSON.stringify(makeCvcQuiz({ vowels: ["a", "o"], questions: 5 }, 77)), "The same seed gave different CVC questions");
check(JSON.stringify(makeCompareQuiz({ max: 10, questions: 5 }, 77)) === JSON.stringify(makeCompareQuiz({ max: 10, questions: 5 }, 77)), "The same seed gave different compare questions");

// User IDs for sign-in.
for (const ok of ["guest", "abc", "a1.b_c-d", "x".repeat(30)]) check(LOGIN_ID.test(ok), `${ok} should be a valid user ID`);
for (const bad of ["ab", "x".repeat(31), "has space", "a@b.com", "-guest", "Guest", ""]) check(!LOGIN_ID.test(bad), `${JSON.stringify(bad)} should not be a valid user ID`);
check(normaliseLoginId("  Guest ") === "guest", "A user ID is trimmed and lowercased");
check(looksLikeLoginId("guest") && !looksLikeLoginId("a@b.com"), "An email is not a user ID");
check(internalEmail("guest") === "guest@guest.syllabi-study.vercel.app", "Stand-in login address");

// The message at the end of a book upload.
{
  const done = describeOutcome({ saved: new Set(["a", "b", "c"]), failures: new Map(), fatal: null }, 3, " Maths ", false);
  check(done.error === null && /All 3 pages of "Maths" sent/.test(done.success ?? "") && /about 1 minute\./.test(done.success ?? ""), "A finished upload says all pages were sent");
  const one = describeOutcome({ saved: new Set(["a"]), failures: new Map(), fatal: null }, 1, "Maths", false);
  check(/All 1 page of/.test(one.success ?? "") && !/pages/.test((one.success ?? "").split("sent")[0]), "One page is written in the singular");
  const part = describeOutcome({ saved: new Set(["a"]), failures: new Map([["b", "Too large."], ["c", "Too large."]]), fatal: "The connection dropped." }, 3, "Maths", false);
  check(part.success === null && /2 pages are still below: press Upload to try again \(they go into the same book\)/.test(part.error ?? ""), "A partly sent upload says what is left");
  check(/The connection dropped\./.test(part.error ?? "") && (part.error?.match(/Too large\./g) ?? []).length === 1 && /1 page was already sent and is being read/.test(part.error ?? ""), "It names the reason once and what was already sent");
  const stopped = describeOutcome({ saved: new Set(), failures: new Map(), fatal: "ignored" }, 2, "Maths", true);
  check(/Upload stopped\. 2 pages are still below: press Upload to continue\./.test(stopped.error ?? "") && !/ignored/.test(stopped.error ?? ""), "A stopped upload says it was stopped");
}

// What is sent for a question on the Generate page.
{
  const q: Question = { task: "solution", prompt: "  What is 12 x 15?  ", totalMarks: "80", marksEach: "", language: "auto", packBookId: "", bookIds: ["b1", "b2"], photos: [], docs: [] };
  check(questionProblem({ ...q, prompt: "  " }) === "Type a question or attach a photo or file first.", "An empty question is refused");
  check(questionProblem(q) === null && questionProblem({ ...q, prompt: "", docs: [{ name: "a.docx", text: "hi" }] }) === null, "A question or an attachment is enough");
  check(questionProblem({ ...q, task: "study_pack" }) !== null && questionProblem({ ...q, task: "study_pack", packBookId: "b1" }) === null, "A study pack needs a chapter or pages");
  const body = buildRequestBody({ ...q, docs: [{ name: "a.docx", text: "Hello" }] });
  check(body.prompt === "What is 12 x 15?" && JSON.stringify(body.documentIds) === '["b1","b2"]' && body.attachedText === 'Attached file "a.docx":\nHello', "An answer request carries the trimmed question, the books and the attached text");
  check(buildRequestBody({ ...q, task: "sample_paper", prompt: "Class 6 maths" }).prompt === "Class 6 maths\n\nTotal marks: 80", "A sample paper asks for the marks");
  const big = { ...q, docs: [{ name: "big", text: "x".repeat(70_000) }] };
  check(String(buildRequestBody(big).attachedText).length > 70_000 && /too much text/.test(questionProblem(big) ?? ""), "Too much attached text is refused with a reason, not cut off");
  check(questionProblem({ ...q, prompt: "y".repeat(9_000) })?.includes("too long") === true, "A too-long question is refused with a reason");
  const pack = buildRequestBody({ ...q, task: "study_pack", packBookId: "b1", prompt: " focus " });
  check(pack.documentId === "b1" && pack.focus === "focus" && JSON.stringify(pack.photos) === "[]" && !("documentIds" in pack), "A study pack request names the chapter");
  const fromPages = buildRequestBody({ ...q, task: "study_pack", packBookId: "b1", photos: [{ imageBase64: "AAAA", mimeType: "image/jpeg" } as Question["photos"][number]] });
  check(fromPages.documentId === undefined && (fromPages.photos as unknown[]).length === 1, "Attached pages win over a chosen book for a study pack");
  check(blockedReason({ overQuota: true, noBookSelected: true, readingFiles: true, choosingPages: false })?.includes("allowance") === true, "Over the allowance is the first reason given");
  check(blockedReason({ overQuota: false, noBookSelected: true, readingFiles: true, choosingPages: false })?.includes("no book is selected") === true && blockedReason({ overQuota: false, noBookSelected: false, readingFiles: true, choosingPages: false })?.includes("attachment") === true, "Then no book, then still reading a file");
  check(blockedReason({ overQuota: false, noBookSelected: false, readingFiles: false, choosingPages: false }) === null, "Nothing blocking means no message");
  check(blockedReason({ overQuota: false, noBookSelected: false, readingFiles: false, choosingPages: true })?.includes("Choose which pages") === true, "A long PDF waiting for its pages blocks Generate and says what to do");
}

// Request checkers.
{
  const UUID = "123e4567-e89b-42d3-a456-426614174000";
  const bad = (r: { ok: boolean }) => !r.ok;
  // Profile
  check(bad(parseProfileUpdate(null)) && bad(parseProfileUpdate({})) && bad(parseProfileUpdate({ fullName: "  " })), "Profile: nothing, empty name and unreadable body are refused");
  const prof = parseProfileUpdate({ fullName: "  Asha K ", classLevel: "", board: "", answerLanguage: "auto" });
  check(prof.ok && prof.updates.full_name === "Asha K" && prof.updates.class_level === null && prof.updates.board === null && prof.updates.answer_language === null, "Profile: a name is cleaned, empty choices and auto clear the setting");
  check(bad(parseProfileUpdate({ classLevel: "Class 99" })) && bad(parseProfileUpdate({ board: "Nope" })) && bad(parseProfileUpdate({ answerLanguage: "xx" })), "Profile: unknown class, board and language are refused");
  const lang = parseProfileUpdate({ answerLanguage: "hi" });
  check(lang.ok && lang.updates.answer_language === "hi", "Profile: a listed language is accepted");
  // Admin account change
  check(bad(parseAccountUpdate(null)) && bad(parseAccountUpdate({ id: "nope", active: false })) && bad(parseAccountUpdate({ id: UUID })), "Account: no id, a bad id or nothing to change is refused");
  check(bad(parseAccountUpdate({ id: UUID, role: "owner" })) && bad(parseAccountUpdate({ id: UUID, token_quota: -1 })) && bad(parseAccountUpdate({ id: UUID, token_quota: 1.5 })) && bad(parseAccountUpdate({ id: UUID, token_quota: "5" })), "Account: a bad role or allowance is refused");
  {
    // Stars, streaks and stickers for the child's games.
    check(dayOf(new Date(2026, 0, 5)) === "2026-01-05", "Rewards: a day is written YYYY-MM-DD");
    check(streakOf(["2026-10-23", "2026-10-24", "2026-10-25"], "2026-10-25") === 3, "Rewards: three days in a row ending today");
    check(streakOf(["2026-10-23", "2026-10-24"], "2026-10-25") === 2, "Rewards: the streak holds until a whole day is missed");
    check(streakOf(["2026-10-22", "2026-10-24"], "2026-10-25") === 1, "Rewards: a missed day breaks the streak");
    check(streakOf(["2026-10-20"], "2026-10-25") === 0 && streakOf([], "2026-10-25") === 0, "Rewards: no recent play is no streak");
    check(streakOf(["2026-02-28", "2026-03-01"], "2026-03-01") === 2 && streakOf(["2025-12-31", "2026-01-01"], "2026-01-01") === 2, "Rewards: streaks run across months and years");
    let r = EMPTY_REWARDS;
    let got: string[] = [];
    ({ rewards: r, newStickers: got } = earn(r, 7, "2026-10-24"));
    check(r.stars === 7 && got.length === 0 && r.days.join() === "2026-10-24", "Rewards: 7 stars, no sticker yet");
    ({ rewards: r, newStickers: got } = earn(r, 5, "2026-10-24"));
    check(r.stars === 12 && got.join() === STICKERS[0] && r.days.length === 1, "Rewards: the 10th star wins the first sticker; the same day counts once");
    ({ rewards: r, newStickers: got } = earn(r, 20, "2026-10-25"));
    check(r.stars === 32 && got.join() === STICKERS.slice(1, 3).join() && streakOf(r.days, "2026-10-25") === 2, "Rewards: two more stickers at once, and a two-day streak");
    check(starsToNextSticker(32) === 8 && starsToNextSticker(STICKERS.length * STARS_PER_STICKER) === null, "Rewards: stars to the next sticker, none when all are won");
    check(stickersFor(10_000).length === STICKERS.length && new Set(STICKERS).size === STICKERS.length, "Rewards: stickers stop at the last one and are all different");
    check(earn(r, -3, "2026-10-25").rewards.stars === 32 && earn(r, 2.7, "2026-10-25").rewards.stars === 34, "Rewards: no negative or part stars");
    check(parseRewards(JSON.stringify(r)).stars === 32 && parseRewards("not json").stars === 0 && parseRewards('{"stars":-1,"days":[]}').stars === 0 && parseRewards('{"stars":5,"days":["x","2026-10-25"]}').days.join() === "2026-10-25", "Rewards: saved state is read back, bad state is ignored");
    let many = EMPTY_REWARDS;
    for (let d = 1; d <= 90; d++) many = earn(many, 1, dayOf(new Date(2026, 0, d))).rewards;
    check(many.days.length === 60 && many.days[59] === "2026-03-31", "Rewards: only the last 60 days are kept");
    const synced = parseRewardsSync({ stars: 4.6, days: ["2026-10-25", "x", "2026-10-24", "2026-10-25"], owner: "kid-1" });
    check(synced.stars === 4 && synced.days.join() === "2026-10-24,2026-10-25" && synced.owner === "kid-1", "Rewards sync: whole stars, valid days once each, in order");
    check(parseRewardsSync(null).stars === 0 && parseRewardsSync({ stars: -5, owner: 7 }).owner === null && parseRewardsSync({ stars: 1e9 }).stars === 100_000, "Rewards sync: nothing usable adds nothing, and one sync adds at most 100,000 stars");
  }
  {
    const ext = parseAccountUpdate({ id: UUID, extend_days: 30 });
    check(ext.ok && ext.value.extendDays === 30 && Object.keys(ext.value.updates).length === 0, "Account: more days for a guest is accepted on its own");
    check(bad(parseAccountUpdate({ id: UUID, extend_days: 0 })) && bad(parseAccountUpdate({ id: UUID, extend_days: 366 })) && bad(parseAccountUpdate({ id: UUID, extend_days: 2.5 })) && bad(parseAccountUpdate({ id: UUID, extend_days: "7" })), "Account: a bad number of extra days is refused");
    const now = Date.parse("2026-10-25T10:00:00Z");
    check(extendedGuestUntil("2026-10-01T00:00:00Z", 7, now) === "2026-11-01T10:00:00.000Z", "Guest: an ended login gets its days from today");
    check(extendedGuestUntil("2026-10-30T00:00:00Z", 7, now) === "2026-11-06T00:00:00.000Z", "Guest: a running login gets its days added to its end date");
  }
  const acc = parseAccountUpdate({ id: UUID, active: false, role: "admin", token_quota: 0, extra: "ignored" });
  check(acc.ok && acc.value.id === UUID && JSON.stringify(acc.value.updates) === '{"active":false,"role":"admin","token_quota":0}', "Account: only the editable fields are kept");
  // Study pack
  check(bad(parseStudyPackRequest(null, "auto")) && bad(parseStudyPackRequest({ documentId: "nope" }, "auto")) && bad(parseStudyPackRequest({}, "auto")), "Study pack: unreadable, unknown book and no chapter are refused");
  const pack = parseStudyPackRequest({ documentId: UUID, focus: "  x".repeat(800), language: "xx", fresh: true }, "hi");
  check(pack.ok && pack.value.documentId === UUID && pack.value.language === "hi" && pack.value.focus?.length === 1000 && pack.value.fresh, "Study pack: chapter, capped focus, default language and fresh flag");
  const noBook = parseStudyPackRequest({ documentId: "", photos: [{ data: "/9j/4AAQSkZJRgABAQEASABIAAD", mimeType: "image/jpeg" }], language: "mr" }, "auto");
  check(noBook.ok && noBook.value.documentId === undefined && noBook.value.photos.length === 1 && noBook.value.language === "mr" && !noBook.value.fresh, "Study pack: attached pages stand in for a book");
  // Worked example
  check(parseProblem({ kind: "division", dividend: "5255", divisor: "5" })?.kind === "division" && parseProblem({ kind: "division", dividend: "5255", divisor: "5", decimals: true }) !== null, "Worked: a division is read");
  check(parseProblem({ kind: "division", dividend: "52x5", divisor: "5" }) === null && parseProblem({ kind: "division", dividend: "1".repeat(31), divisor: "5" }) === null, "Worked: bad or oversized numbers are refused");
  check(parseProblem({ kind: "lcm-hcf", numbers: [12, 18, 30], want: "both" })?.kind === "lcm-hcf" && parseProblem({ kind: "lcm-hcf", numbers: [1, 2, 3, 4, 5, 6, 7], want: "lcm" }) === null && parseProblem({ kind: "lcm-hcf", numbers: [12, 1.5], want: "lcm" }) === null && parseProblem({ kind: "lcm-hcf", numbers: [12], want: "sum" }) === null, "Worked: LCM and HCF need a short list of whole numbers and a known want");
  check(parseProblem({ kind: "column", op: "add", numbers: ["123", "45.5"] })?.kind === "column" && parseProblem({ kind: "column", op: "times", numbers: ["1"] }) === null, "Worked: column sums");
  check(parseProblem({ kind: "multiplication", a: "12", b: "15" })?.kind === "multiplication" && parseProblem({ kind: "multiplication", a: "12" }) === null, "Worked: multiplication");
  check(parseProblem({ kind: "fraction", op: "add", fractions: [[1, 2], [1, 3]] })?.kind === "fraction" && parseProblem({ kind: "fraction", op: "add", fractions: [[1, 2], [1, 3], [1, 4]] }) === null && parseProblem({ kind: "fraction", op: "add", fractions: [[1, 2, 3]] }) === null, "Worked: fractions come in pairs, at most two");
  check(parseProblem({ kind: "convert", value: "2.5", from: "km", to: "m" })?.kind === "convert" && parseProblem({ kind: "convert", value: "2.5", from: "kilometres", to: "m" }) === null, "Worked: unit conversion with short unit names");
  check(parseProblem(null) === null && parseProblem("division") === null && parseProblem({ kind: "toString" }) === null && parseProblem({ kind: "__proto__" }) === null && parseProblem({ kind: "nope" }) === null, "Worked: nothing, text and made-up kinds are refused");
  check(parseProblem({ kind: "multiplication", a: "2", b: "3", language: "hi" }) !== null, "Worked: a narration language is accepted");
}

// Request for an answer.
{
  const bad = (r: { ok: boolean }) => !r.ok;
  check(bad(parseGenerationRequest(null, "solution", "auto")) && bad(parseGenerationRequest({}, "solution", "auto")) && bad(parseGenerationRequest({ prompt: "   " }, "solution", "auto")), "Answer: unreadable and empty questions are refused");
  check(bad(parseGenerationRequest({ prompt: "x", photos: "nope" }, "solution", "auto")), "Answer: photos that aren't a list are refused");
  const askOf = (body: Record<string, unknown>) => {
    const r = parseGenerationRequest(body, "solution", "auto");
    return r.ok ? r.value.askedFor : "";
  };
  const worksheet = "Exercise 3\n1. What is a noun?\n2. Name three verbs.\n3. Underline the adjectives.";
  check(askOf({ prompt: "Do all of Exercise 4.2" }).includes("Exercise 4.2"), "Whole exercise: typed words can ask for it");
  check(!/exercise/i.test(askOf({ prompt: "Answer these", attachedText: worksheet })), "Whole exercise: an attached worksheet's heading doesn't switch it on");
  check(askOf({ prompt: "Answer these", attachedText: "Do every question on page 12" }).includes("page 12"), "Whole exercise: a short attached instruction still counts");
  check(askOf({ prompt: `Answer these:\n\n${worksheet}\n4. Spell "receive".` }) === "Answer these:", "Whole exercise: a long paste in the box counts only by its first line");
  const UUID = "123e4567-e89b-42d3-a456-426614174000";
  const a = parseGenerationRequest({ prompt: "  Explain light  ", documentIds: [UUID, "bad", 5], language: "mr", fresh: true, stream: true }, "notes", "hi");
  check(a.ok && a.value.prompt === "Explain light" && a.value.typedPrompt === "Explain light" && !a.value.hasAttachedText && JSON.stringify(a.value.documentIds) === `["${UUID}"]` && a.value.language === "mr" && a.value.fresh && a.value.stream, "Answer: a typed question with books, language, fresh and stream");
  const d = parseGenerationRequest({ prompt: "Hi", language: "xx" }, "solution", "hi");
  check(d.ok && d.value.language === "hi" && d.value.documentIds === undefined && !d.value.fresh && !d.value.stream, "Answer: defaults apply when nothing is chosen");
  const f = parseGenerationRequest({ attachedText: "Q1. 2+2?" }, "sample_paper", "auto");
  check(f.ok && f.value.typedPrompt === "" && f.value.hasAttachedText && f.value.prompt.startsWith("Make a sample paper") && f.value.prompt.endsWith("---\nQ1. 2+2?"), "Answer: an attached file alone gets the kind's default instruction");
}

// Pages sent for a book.
{
  const jpeg = "/9j/4AAQSkZJRgABAQEASABIAAD";
  const msg = (pages: unknown) => ("error" in checkPages(pages) ? (checkPages(pages) as { error: string }).error : "");
  check(/No pages/.test(msg([])) && /No pages/.test(msg("x")) && /Too many pages/.test(msg(Array.from({ length: 500 }, () => ({ text: "a" })))), "Pages: none, not a list and too many are refused");
  check(/Page 1 wasn't sent correctly/.test(msg([null])) && /Page 1 has an unknown kind/.test(msg([{ text: "a", sourceType: "nope" }])), "Pages: an empty entry or an unknown kind is refused");
  check(/Page 2 has an empty picture/.test(msg([{ text: "a" }, { imageBase64: "", mimeType: "image/jpeg" }])), "Pages: the page number is named, and an empty picture is refused");
  check(/isn't a JPEG, PNG or WebP/.test(msg([{ imageBase64: jpeg, mimeType: "image/gif" }])) && /damaged or isn't really a picture/.test(msg([{ imageBase64: "AAAAAAAA", mimeType: "image/jpeg" }])), "Pages: wrong type and fake pictures are refused");
  check(/too large \(over 3 MB/.test(msg([{ imageBase64: "/9j/" + "A".repeat(3_200_000), mimeType: "image/jpeg" }])), "Pages: an oversized picture is refused");
  check(/has no text/.test(msg([{ text: "   " }])) && /too much text/.test(msg([{ text: "a".repeat(200_000) }])) && /neither a picture nor text/.test(msg([{ sourceType: "textbook" }])), "Pages: empty, huge and missing content are refused");
  check(/note that is too long/.test(msg([{ imageBase64: jpeg, mimeType: "image/jpeg", hint: "x".repeat(501) }])), "Pages: a long note is refused");
  const ok = checkPages([{ text: "Chapter 1", sourceType: "textbook" }, { imageBase64: jpeg, mimeType: "image/jpeg", hint: "figure 2" }, { text: "typed", imageBase64: jpeg, mimeType: "image/jpeg" }]);
  check("pages" in ok && ok.pages.length === 3, "Pages: text, picture and picture-with-text pages are accepted");
}

// Sign-up form checks.
{
  process.env.OPEN_SIGNUPS = "true";
  const form = { email: "a@b.com", password: "longenough", confirmPassword: "longenough", accountType: "parent", adultConfirmed: true };
  check(signUpProblem(form) === null && signUpProblem({ ...form, accountType: "tutor" }) === null, "Sign-up: a good form is accepted");
  check(signUpProblem({ ...form, email: "a".repeat(250) + "@b.com" }) === "too-long" && signUpProblem({ ...form, password: "é".repeat(40), confirmPassword: "é".repeat(40) }) === "too-long", "Sign-up: a very long email or password is refused (in bytes)");
  check(signUpProblem({ ...form, confirmPassword: "different1" }) === "mismatch" && signUpProblem({ ...form, password: "short", confirmPassword: "short" }) === "weak", "Sign-up: mismatch and a short password are refused");
  check(signUpProblem({ ...form, accountType: "child" }) === "account-type" && signUpProblem({ ...form, accountType: "" }) === "account-type", "Sign-up: only parent or tutor");
  check(signUpProblem({ ...form, adultConfirmed: false }) === "adult", "Sign-up: the adult box must be ticked");
  process.env.OPEN_SIGNUPS = "false";
  process.env.ADMIN_EMAIL = "owner@example.com";
  check(signUpProblem(form) === "private" && signUpProblem({ ...form, email: " Owner@Example.com " }) === null, "Sign-up: while private, only the owner's email may sign up");
  check(signUpProblem({ ...form, email: "a".repeat(300), password: "x" }) === "too-long", "Sign-up: length is checked before anything else");
  process.env.OPEN_SIGNUPS = "true";
  check(signUpRefusal("User already registered") === "exists" && signUpRefusal("Password should be at least 8") === "weak" && signUpRefusal("boom") === "unknown", "Sign-up: refusals from the sign-in service map to messages");
}

// Attached photos on a question.
{
  const jpeg = "/9j/4AAQSkZJRgABAQEASABIAAD";
  const photo = (extra: object = {}) => ({ data: jpeg, mimeType: "image/jpeg", ...extra });
  check(Array.isArray(parsePhotos(undefined)) && Array.isArray(parsePhotos(null)) && parsePhotos(null).length === 0, "Photos: none is fine");
  check(typeof parsePhotos("x") === "string" && typeof parsePhotos(Array.from({ length: 13 }, () => photo())) === "string", "Photos: not a list, or too many, is refused");
  check(/JPEG, PNG or WebP/.test(String(parsePhotos([{ data: jpeg, mimeType: "image/gif" }]))) && /JPEG, PNG or WebP/.test(String(parsePhotos([null]))) && /damaged/.test(String(parsePhotos([{ data: "AAAAAAAA", mimeType: "image/jpeg" }]))), "Photos: wrong type, empty entry and fake pictures are refused");
  const ok = parsePhotos([photo({ text: "  page text " }), photo({ text: "   " })]);
  check(Array.isArray(ok) && ok.length === 2 && ok[0].text === "  page text ".slice(0, 20_000) && !("text" in ok[1]), "Photos: page text is kept, blank text is dropped");
  check(/too large together/.test(String(parsePhotos([photo({}), { data: "/9j/" + "A".repeat(3_100_000), mimeType: "image/jpeg" }]))), "Photos: a total over the size budget is refused");
  check(/too much text/.test(String(parsePhotos(Array.from({ length: 3 }, () => photo({ text: "a".repeat(15_000) }))))), "Photos: too much attached text in total is refused");
}

// The PDF's download name.
{
  check(pdfDisposition("What is 12 x 15?") === `inline; filename="What is 12 x 15.pdf"; filename*=UTF-8''What%20is%2012%20x%2015.pdf`, `Disposition: ${pdfDisposition("What is 12 x 15?")}`);
  check(/filename="Syllabi answer\.pdf"/.test(pdfDisposition("पौधे भोजन कैसे बनाते हैं")) && /filename\*=UTF-8''%E0%A4%AA/.test(pdfDisposition("पौधे भोजन कैसे बनाते हैं")), "Disposition: a Hindi title keeps its letters, with a plain fallback");
  check(!/[/\\:*?"<>|]/.test(pdfDisposition('a/b\\c:d*e?f"g<h>i|j').replace(/^inline; filename="|\.pdf.*$/g, "")), "Disposition: characters not allowed in file names become spaces");
  check(pdfDisposition("x".repeat(200)).length < 260 && pdfDisposition("   ").includes('filename="Syllabi answer.pdf"'), "Disposition: a long or blank title is cut or replaced");
}

// The owner's sample chapter: pages 11 to 15 are a textual exercise and a worksheet. Every question must be found, under its own heading.
{
  const found = splitQuestions(BHAKTI_PAGES.join("\n\n"));
  const headed = (heading: string) => found.filter((q) => q.includes(heading)).length;
  check(found.length === 28, `Sample chapter: 20 exercise questions and 8 worksheet questions are found (${found.length})`);
  check([["Q1. Fill in the blanks.", 4], ["Q2. State whether", 4], ["Q3. Multiple Choice", 4], ["Q4. Answer the following questions in short.", 4], ["Q5. Answer the following questions in detail.", 4], ["Q.I. Multiple Choice Question.", 4], ["Q.II. Answer the following in detail.", 4]].every(([h, n]) => headed(h as string) === n), "Sample chapter: each heading (including Q.I. and Q.II.) owns its four questions");
  check(found.every((q) => !/^.*\n[a-d]\. [ivx]+-/m.test(q.split("\n")[1] ?? "")), "Sample chapter: no answer option such as 'd. ii-i-iv-iii' is taken for a heading");
  const pranali = found.find((q) => q.includes("Pranali")) ?? "";
  check(pranali.includes("Q3. Multiple Choice") && !pranali.includes("Q5."), "Sample chapter: a question whose options run onto the next page keeps its own heading");
  check((found.find((q) => q.includes("Bhanu")) ?? "").includes("Q.I."), "Sample chapter: a worksheet question is not filed under the exercise's last heading");
  check((found.find((q) => q.includes("Read the passage")) ?? "").includes("Bhakta Kulam"), "Sample chapter: a passage stays with its question");
  const labels = BHAKTI_PAGES.flatMap((p, i) => chunkPageText(p, 11 + i).map((c) => c.sectionLabel));
  check(labels.includes("Q.I. Multiple Choice Question.") && labels.includes("Q.II. Answer the following in detail."), "Sample chapter: the worksheet's Q.I. and Q.II. become section labels when pages are indexed");

  // Question boxes inside the lesson (Warm-up, 21st Century Skills, Source Analysis) are questions to answer too.
  const lesson = splitQuestions(LESSON_PAGES.join("\n\n"));
  check(lesson.length === 9, `Lesson boxes: 3 + 3 + 3 questions are found (${lesson.length})`);
  check(["Warm-up", "21st Century Skills", "Source Analysis"].every((box) => lesson.filter((q) => q.includes(box)).length === 3), "Lesson boxes: each box owns its three questions");
  const lessonLabels = LESSON_PAGES.flatMap((p, i) => chunkPageText(p, 2 + i).map((c) => c.sectionLabel));
  check(lessonLabels.filter((l) => l?.startsWith("[Questions:")).length === 3, "Lesson boxes: each box starts its own chunk, labelled with its title");
  check(splitQuestions([...LESSON_PAGES, ...BHAKTI_PAGES].join("\n\n")).length === 37, "Lesson boxes and the exercise together: 9 + 28 questions");

  // A student's handwritten answers on the page are reference only: never part of a question.
  const hw = splitQuestions(HANDWRITTEN_PAGE);
  check(hw.length === 2 && hw.every((q) => !/Black Soil|Red Soil|Cotton|Handwritten/.test(q)), `Handwriting: two questions are found, with none of the student's answers in them (${hw.length})`);
  check(!withoutHandwriting(HANDWRITTEN_PAGE).includes("Handwritten") && withoutHandwriting(HANDWRITTEN_PAGE).includes("Which type of soil do you think it will be?"), "Handwriting: removing it leaves the printed questions whole");
  const attempts = handwritingIn(HANDWRITTEN_PAGE);
  check(attempts.length === 2 && attempts[0].startsWith("The type of soil in that region would be Black Soil.") && attempts[0].includes("4. Millets") && !attempts[0].includes("["), "Handwriting: each answer is found whole, without its marker");
  check(withoutHandwriting("1. Define cell.\n[Handwritten: cell is the [illegible] of life]") === "1. Define cell.", "Handwriting: [illegible] inside handwriting is taken out with it");
  check(checkArithmetic("Total length = 12 m + 8 m = 20 m").every((c) => c.ok), "Arithmetic: a sum of quantities is not a unit conversion");
  check(checkArithmetic("Hence 12 × 15 = 170").some((c) => !c.ok), "Arithmetic: a wrong sum after a plain word is caught");
  check(checkArithmetic("So 25 × 4 = 100").every((c) => c.ok), "Arithmetic: a right sum after a plain word passes");
  check(withoutHandwriting("Fill in: Vajji is a ____ [Handwritten: Gana-Sangha] republic.") === "Fill in: Vajji is a ____  republic.", "Handwriting: a short note inside a line is taken out too");
  check(splitQuestions("Q1. Answer.\n1. What is soil used for in farming?\n[Handwritten: 1. for crops\n2. for houses]\n2. Name one crop of black soil.").length === 2, "Handwriting: numbered lines inside a handwritten answer are not counted as questions");

  // Other layouts of the same kind of paper.
  const upper = splitQuestions("Q1. Choose the right answer.\n1. Which is a prime?\nA. 4\nB. 6\nC. 7\nD. 9\n2. Which is even?\nA. 3\nB. 5\nC. 8\nD. 9");
  check(upper.length === 2 && upper.every((q) => q.includes("Q1.")), "Layouts: capital-letter options (A. B. C. D.) stay with their question");
  const sections = splitQuestions("A. Fill in the blanks\n1. The sun rises in the ____ .\n2. Water boils at ____ degrees.\nB. Match the following\n1. Cat - meows\n2. Dog - barks");
  check(sections.length === 4 && sections[2].includes("B. Match"), "Layouts: lettered section headings still start a new section");
  const three = splitQuestions("Q.I. Fill in the blanks.\n1. The sky is ____ .\n2. Grass is ____ .\nQ.II. True or false.\n1. Fish can fly always.\n2. Birds have feathers.\nQ.III. Short answers.\n1. What is a noun in a sentence?\n2. What is a verb in a sentence?");
  check(three.length === 6 && three[5].includes("Q.III."), "Layouts: Roman-numeral headings Q.I., Q.II., Q.III. each start a section");
  const word = splitQuestions("Question is this chapter about nouns?\nQuestion II: Name three nouns in a sentence.\n1. Write a noun here.\n2. Write another noun here.");
  check(word.length === 2, "Layouts: the word 'is' after Question is not a Roman numeral");
}

// Quick commands: ready-made requests, some tied to kinds of book.
{
  const lib = (id: string, source_type: "textbook" | "exercise" | "past_paper" | "notes") => ({ id, title: id, subject: null, grade: null, chapter: null, status: "ready" as const, source_type });
  const books = [lib("t1", "textbook"), lib("e1", "exercise"), lib("p1", "past_paper"), lib("e2", "exercise")];
  check(booksOfKinds(books, ["exercise"]).join() === "e1,e2" && booksOfKinds(books, ["past_paper"]).join() === "p1" && booksOfKinds(books, ["exercise", "textbook"]).join() === "t1,e1,e2", "Commands: books are picked by kind");
  check(booksOfKinds(books, ["notes"]).length === 0, "Commands: no book of that kind means none are picked");
  check(/exercise books/.test(noBooksMessage(["exercise"])) && /Past paper/.test(noBooksMessage(["past_paper"])) && /test papers/.test(noBooksMessage(["past_paper"])), "Commands: the message for a missing kind names it, and says how to add one");

  const solve = COMMANDS.solution;
  check(solve.length === 1 && solve[0].label === "Solve all exercise questions" && solve[0].books?.join() === "exercise,textbook", "Commands: Solve has the one command, using exercise books and textbooks");
  const prompt = solve[0].prompt;
  const kinds = ["fill in the blanks", "true or false", "multiple choice", "assertion and reason", "match the following", "ordering", "picture and passage based", "one-word", "in brief or in short", "in detail", "research or find-out"];
  check(kinds.every((k) => prompt.includes(k)), `Commands: the request names every kind of question (${kinds.filter((k) => !prompt.includes(k)).join(", ")})`);
  check(/Warm-up, Source Analysis/.test(prompt) && /Do not skip or merge/.test(prompt) && /section and number/.test(prompt), "Commands: it also asks for the questions inside lessons, no skipping, and section-and-number labels");
  check(/exercise/i.test(prompt), "Commands: it says 'exercise', which brings in the whole exercise pages");
  check(Object.entries(COMMANDS).filter(([k]) => k !== "solution").every(([, v]) => v.length === 0), "Commands: the other kinds of answer have none yet");
  check(commandsInView("solution", "", false) && commandsInView("solution", prompt, false) && !commandsInView("solution", "my own question", false) && !commandsInView("solution", "", true), "Commands: they stay in view for an empty box or one of them, not for typed text or an attachment");
  check(planCommand(solve[0], books).books?.join() === "t1,e1,e2" && planCommand(solve[0], [lib("p1", "past_paper")]).notice?.includes("exercise books") === true && planCommand({ label: "x", prompt: "y" }, books).books === null, "Commands: a plan picks the books, warns when there are none of that kind, or leaves the choice alone");
}

// Problem reports: private things come out, bulky things shrink, the ticket reads clearly.
{
  const photo = "A".repeat(5000);
  const cleaned = scrub({ prompt: "Solve", password: "hunter2", nested: { api_key: "k", Authorization: "Bearer x", token: "t" }, photos: [{ data: photo, mimeType: "image/jpeg" }], note: "ok" }) as { password: string; nested: Record<string, string>; photos: { data: string; mimeType: string }[]; prompt: string };
  check(cleaned.password === "[hidden]" && cleaned.nested.api_key === "[hidden]" && cleaned.nested.Authorization === "[hidden]" && cleaned.nested.token === "[hidden]", "Report: passwords, keys, tokens and authorization are hidden");
  check(/^\[file or image data, about \d+ KB\]$/.test(cleaned.photos[0].data) && cleaned.photos[0].mimeType === "image/jpeg" && cleaned.prompt === "Solve", "Report: image data is replaced by its size, the rest is kept");
  check(JSON.stringify(scrub("word ".repeat(2000))).length < 2700 && String(scrub("word ".repeat(2000))).includes("more characters"), "Report: long text is cut, saying how much");
  check((scrub(Array.from({ length: 50 }, (_, i) => i)) as unknown[]).length === 21, "Report: a long list is cut to 20 with a count");
  check(!JSON.stringify(scrubText(JSON.stringify({ photos: [{ data: photo }], password: "p" }))).includes("AAAAAAAAAA") && scrubText('{"password":"p1"}').includes("[hidden]"), "Report: sent text has file data and passwords taken out");
  check(!scrubText('{"type":"delta","text":"hello","token":"abc123"}\n{"type":"delta","text":"wor').includes("abc123") && scrubText('{"type":"delta","text":"hello","token":"abc123"}\n{"type":"delta","text":"wor').includes("hello"), "Report: a cut-off stream keeps its words but not its tokens");

  const ok = parseBugReport({ title: "  Answer skipped Q4  ", description: "I expected 8", path: "/dashboard", build: "abc", context: { steps: Array.from({ length: 60 }, (_, i) => ({ at: "2026-10-20T10:00:00Z", kind: "click", text: `c${i}` })), requests: [{ path: "/api/x", sent: "{}", password: "p" }], userAgent: "UA" } });
  check(ok.ok && ok.value.title === "Answer skipped Q4" && (ok.value.context.steps as unknown[]).length === 60 && JSON.stringify(ok.value.context).includes("[hidden]"), "Report: a good report is cleaned, keeps its 60 steps and hides secrets sent in the context");
  check(!parseBugReport({ title: "   " }).ok && !parseBugReport(null).ok && !parseBugReport({ title: "x", description: "y".repeat(5001) }).ok, "Report: a missing title, a missing body or an over-long description is refused");
  check(!parseBugReport({ title: "x", context: { big: "z".repeat(600_000) } }).ok, "Report: a huge report is refused");

  const md = reportMarkdown({ number: 7, title: "Answer skipped Q4", description: "I expected 8", path: "/dashboard", app_build: "abc123", status: "open", created_at: "2026-10-20T10:00:00Z", who: "ravi@example.com", resolution: null, context: { userAgent: "Chrome", viewport: "390x844", url: "https://x/dashboard", steps: [{ at: "2026-10-20T10:00:01Z", kind: "click", text: 'Clicked button "Generate"' }], requests: [{ at: "2026-10-20T10:00:02Z", method: "POST", path: "/api/generate/solution", status: 200, ms: 4100, sent: '{"prompt":"Solve"}', received: "```x```" }], onScreen: { fields: [{ label: "Your question", value: "Solve" }], text: "Answer text" } } });
  check(["# Bug #7: Answer skipped Q4", "by ravi@example.com", "## What the person wrote", "I expected 8", "## Typed on the screen (input)", "- Your question: Solve", "## What the screen showed (output)", "Answer text", 'Clicked button "Generate"', "POST /api/generate/solution → 200 (4100 ms)", "Sent:", '{"prompt":"Solve"}', "Received:"].every((t) => md.includes(t)), "Report: the ticket text has the person's words, input, output, steps and requests");
  check(!md.includes("```x```") && statusLabel("working") === "Being fixed" && statusLabel("wontfix") === "Won't fix", "Report: code fences inside captured text can't break the ticket, and statuses read in plain words");
}

// Answer confidence: two numbers, "correct and grounded : from the books", in red, amber or green.
{
  const base = { context: SOIL_CONTEXT, checks: [] as { kind: "calculation" | "marks" | "coverage"; ok: boolean; message: string }[], coverageLow: false, usedSearchGrounding: false, weakPages: 0 };
  const grounded = scoreAnswer({ ...base, text: SOIL_GROUNDED });
  check(grounded.fromBook >= 90 && grounded.correct >= 90 && levelOf(grounded.correct) === "green" && levelOf(grounded.fromBook) === "green", `Confidence: an answer that follows the book is green and green (${grounded.correct}:${grounded.fromBook})`);
  check(grounded.correct < 100 && grounded.reasons.length > 0, "Confidence: it is never 100, and always says why");
  const mixed = scoreAnswer({ ...base, text: SOIL_MIXED });
  check(mixed.fromBook > 15 && mixed.fromBook < 50 && levelOf(mixed.fromBook) === "red" && mixed.correct < grounded.correct && /not found in the pages/.test(mixed.reasons.join(" ")), `Confidence: an answer with outside facts added scores low on the book share (${mixed.correct}:${mixed.fromBook})`);
  const outside = scoreAnswer({ ...base, text: OUTSIDE_ANSWER });
  check(outside.fromBook === 0 && levelOf(outside.correct) === "red" && outside.correct <= 65, `Confidence: an answer from general knowledge is 0% from the book and red (${outside.correct}:${outside.fromBook})`);
  check(bookShare(SOIL_GROUNDED, [{ content: "Black soil is [Handwritten answer: formed from the weathering of volcanic basalt rock rich in clay holds moisture suits cotton tobacco oilseeds millets]" }]) !== null && (bookShare(SOIL_GROUNDED, [{ content: "[Handwritten answer: formed from the weathering of volcanic basalt rock rich in clay holds moisture suits cotton tobacco oilseeds millets farm northern Maharashtra]" }]) ?? 0) < 20, "Confidence: a student's handwriting on the page doesn't count as the book");
  check(bookShare("**Q1** Name it.\n\n**Ans:** **True**", SOIL_CONTEXT) === null, "Confidence: an answer too short to judge by words gives no share");
  check(scoreAnswer({ ...base, text: "**Q2.1** Sufis.\n\n**Ans:** **True**", coverageLow: false }).fromBook === 85 && scoreAnswer({ ...base, text: "**Q2.1** Sufis.\n\n**Ans:** **True**", coverageLow: true }).fromBook === 40, "Confidence: for a very short answer the share follows how well the pages matched");
  const none = scoreAnswer({ ...base, context: [], text: SOIL_GROUNDED });
  check(none.fromBook === 0 && /No matching pages/.test(none.reasons.join(" ")), "Confidence: with no matching pages everything is from outside, and it says so");
  const failed = scoreAnswer({ ...base, text: SOIL_GROUNDED, checks: [{ kind: "calculation", ok: false, message: "12 × 15 = 180, not 170" }] });
  check(failed.correct <= grounded.correct - 20 && failed.reasons[0].includes("12 × 15 = 180"), "Confidence: a failed automatic check lowers the score by 20 and comes first in the reasons");
  const calc = scoreAnswer({ ...base, text: SOIL_GROUNDED, checks: [{ kind: "calculation", ok: true, message: "ok" }] });
  check(calc.correct >= grounded.correct && /exact calculator/.test(calc.reasons.join(" ")), "Confidence: checked calculations are credited");
  const web = scoreAnswer({ ...base, text: SOIL_GROUNDED, usedSearchGrounding: true });
  const weak = scoreAnswer({ ...base, text: SOIL_GROUNDED, weakPages: 2, coverageLow: true });
  check(web.correct === grounded.correct - 8 && /web search/.test(web.reasons.join(" ")), "Confidence: a web search lowers it by 8, and says why");
  check(weak.correct <= grounded.correct - 20 && /2 pages it relied on were hard to read/.test(weak.reasons.join(" ")) && /matched the question only weakly/.test(weak.reasons.join(" ")), "Confidence: hard-to-read pages and weak matches lower it, and say why");
  check(scoreAnswer({ ...base, text: SOIL_GROUNDED, checks: Array.from({ length: 9 }, () => ({ kind: "calculation" as const, ok: false, message: "x" })), weakPages: 9, usedSearchGrounding: true, coverageLow: true }).correct >= 5, "Confidence: it never goes below 5");
  check(levelOf(80) === "green" && levelOf(79) === "amber" && levelOf(60) === "amber" && levelOf(59) === "red" && levelOf(0) === "red", "Confidence: green from 80, amber from 60, red below");
  const hindi = scoreAnswer({ ...base, context: [{ content: "काली मिट्टी बेसाल्ट चट्टानों के अपक्षय से बनती है। यह कपास तंबाकू तिलहन और बाजरा के लिए उपयुक्त है।" }], text: "**Ans:** काली मिट्टी बेसाल्ट चट्टानों के अपक्षय से बनती है। यह कपास तंबाकू तिलहन के लिए उपयुक्त है।" });
  check(hindi.fromBook >= 80, `Confidence: Hindi answers are judged too (${hindi.fromBook})`);
}

// Confidence details: the facts behind the numbers, so a low score can be traced to its cause.
{
  const passages = SOIL_CONTEXT.map((c, i) => ({ ...c, source_type: i === 0 ? "textbook" : "exercise", page_number: 3 + i, similarity: 0.7 }));
  const r = scoreAnswer({ context: passages, retrieval: { mode: "exercise", books: 2, totalChars: 9000, sectionChunks: 1, questions: 5, supportChunks: 1, topSimilarity: 0.42 }, checks: [], coverageLow: true, usedSearchGrounding: false, weakPages: 1, text: SOIL_MIXED });
  const d = r.details!;
  check(d.statements >= 3 && d.grounded >= 1 && d.grounded < d.statements, `Details: the statements judged and how many were found in the books (${d.grounded} of ${d.statements})`);
  check(d.passages === 2 && d.pages === "textbook p3 (1), exercise p4 (1)" && /whole exercise: 1 exercise passages added; 5 questions searched in the books, 1 lesson passages added/.test(d.retrieval), `Details: where the passages came from and how they were found (${d.pages} | ${d.retrieval})`);
  check(d.coverageLow && d.topSimilarity === 0.42 && d.weakPages === 1 && !d.usedSearchGrounding && d.failedChecks === 0, "Details: the match quality, weak pages, web search and failed checks are recorded");
  check(d.outside.length >= 1 && d.outside.length <= 6 && d.outside[0].found < 55 && d.outside[0].missing.length > 0 && d.outside.every((o, i, a) => i === 0 || a[i - 1].found <= o.found), "Details: the statements furthest from the books are listed, worst first, with the words not found");
  check(d.outside.some((o) => /vertisols|agronomists|foundations/.test(o.text + o.missing.join(" "))), "Details: the outside facts are the ones named");
  const text = describeDetails(r);
  check(["Confidence", "Statements judged", "Where they came from: textbook p3 (1), exercise p4 (1)", "How they were found: whole exercise", "Closest match to the request: 0.42 (weak", "Statements furthest from the books", "[not found:"].every((t) => text.includes(t)), "Details: the text to copy has all of it");
  const clean = scoreAnswer({ context: passages, checks: [], coverageLow: false, usedSearchGrounding: false, weakPages: 0, text: SOIL_GROUNDED });
  check(clean.details!.outside.length === 0 && /Every statement judged was found/.test(describeDetails(clean)) && clean.details!.retrieval === "not recorded", "Details: a well grounded answer lists no outside statements");
  check(describeDetails({ correct: 80, fromBook: 80, reasons: [] }) === "", "Details: an older answer has none to describe");
  const full = scoreAnswer({ context: passages, retrieval: { mode: "full", books: 3, totalChars: 66480, sectionChunks: 0, questions: 0, supportChunks: 0, topSimilarity: null }, checks: [], coverageLow: false, usedSearchGrounding: false, weakPages: 0, text: SOIL_GROUNDED });
  check(full.details!.retrieval === "every page of the selected books was passed (3 books, 66,480 characters)", `Details: whole-book passing is described (${full.details!.retrieval})`);
  const big = scoreAnswer({ context: passages, retrieval: { mode: "search", books: 3, totalChars: 1200000, sectionChunks: 0, questions: 0, supportChunks: 0, topSimilarity: 0.6 }, checks: [], coverageLow: false, usedSearchGrounding: false, weakPages: 0, text: SOIL_GROUNDED });
  check(/too much to pass whole/.test(big.details!.retrieval) && /12,00,000/.test(big.details!.retrieval), `Details: books too large to pass whole are called out (${big.details!.retrieval})`);
}

// How much book text may be passed whole.
{
  check(fullContextBudget() === 400_000, "Budget: up to 400,000 characters (about 100,000 tokens) of book text are passed whole, whatever allowance is left");
}

// Answers to check: each answer of an exercise is judged on its own and the weak ones are flagged.
{
  const blocks = splitAnswerBlocks(SOIL_EXERCISE_ANSWER);
  check(blocks.map((b) => b.label).join("|") === "|Q1 (i)|Q1 (ii)|Q1 (iii)|Q2.1|Warm-up Q1", `Review: the answer splits into one block per question (${blocks.map((b) => b.label).join("|")})`);
  check(blocks[0].label === null && blocks[0].text.startsWith("# Unit 2") && !blocks[1].text.includes("Q1 (ii)") && blocks[1].text.includes("Black soil"), "Review: text before the first question is its own block, and each block holds only its question and answer");
  check(splitAnswerBlocks("Plain paragraphs.\n\nNo questions here.").length === 1 && splitAnswerBlocks("**Q3.2 Why?**\n**Ans:** Because.\n---\nNote after.").map((b) => b.label).join() === "Q3.2,", "Review: an answer without questions is one block, and a rule ends a question");
  const base = { context: SOIL_CONTEXT, checks: [], coverageLow: false, usedSearchGrounding: false, weakPages: 0 };
  const r = scoreAnswer({ ...base, text: SOIL_EXERCISE_ANSWER });
  const flagged = (r.review ?? []).map((x) => x.label).join("|");
  check(flagged === "Q1 (iii)|Q2.1|Warm-up Q1", `Review: the invented, unrelated and general-knowledge answers are flagged, the good ones are not (${flagged})`);
  check((r.review ?? []).every((x) => x.level === "red" && x.index >= 3) && (r.review ?? [])[2].reason === "From general knowledge, not from your books." && /Only \d+% of this answer's words are in your books\./.test((r.review ?? [])[0].reason), "Review: each flag says why, and general-knowledge answers say so");
  check(!(r.review ?? []).some((x) => x.label === "Q1 (ii)"), "Review: a short true answer (Red soil) is judged by its question, and passes");
  check(/3 answers should be checked: Q1 \(iii\), Q2\.1, Warm-up Q1\./.test(r.reasons.join(" ")), "Review: the confidence reasons name the answers to check");
  // Each question has its own two numbers; the answer's are their average (owner, 13 Nov).
  {
    const qs = r.questions ?? [];
    check(qs.map((q) => q.label).join("|") === "Q1 (i)|Q1 (ii)|Q1 (iii)|Q2.1|Warm-up Q1", "Per question: every question gets its own numbers");
    const avg = (k: "correct" | "fromBook") => Math.round(qs.reduce((n, q) => n + q[k], 0) / qs.length);
    check(r.correct === avg("correct") && r.fromBook === avg("fromBook"), "Per question: the answer's two numbers are the questions' average");
    check(qs[0].fromBook >= 90 && qs[0].correct >= 90 && qs[2].fromBook === 0 && qs[2].correct <= 65, "Per question: a grounded answer scores high, an invented one low, each on its own");
    const reviewed = scoreAnswer({ ...base, text: SOIL_EXERCISE_ANSWER, checks: [{ kind: "review", ok: false, message: "May be wrong: Q1 (i): The soil is wrong. Correct: Black soil" }] });
    const [i, ii] = reviewed.questions ?? [];
    check(i.correct <= 75 && ii.correct >= 80, `Per question: a problem the check found lowers only its own question (${i.correct}, ${ii.correct})`);
    check(scoreAnswer({ ...base, text: SOIL_EXERCISE_ANSWER, checks: [{ kind: "calculation", ok: false, message: "12 × 15 = 180, not 170" }] }).questions!.every((q) => q.correct <= 75), "Per question: a problem naming no question lowers them all");
    // Report #11: an interpretation in its own words that cites its page, which the check found right, counts as from the book.
    const own = "**Q1. What does this show about Holmes?**\n**Ans:** It shows his keen eye and sharp reasoning, as he reads a whole life from an old hat. (Unit 16, p. 4)\n\n**Q2. Which soil is black?**\n**Ans:** Black soil formed from weathering of volcanic basalt rock rich in clay.";
    const clean = scoreAnswer({ ...base, text: own, checks: [{ kind: "review", ok: true, message: "An independent AI check of the answer against your books found no mistakes" }] });
    check(clean.questions![0].fromBook >= 85 && clean.questions![0].correct >= 90, `Per question: an interpretation citing its page, checked right, is from the book (${clean.questions![0].correct}:${clean.questions![0].fromBook})`);
    const unconfirmed = scoreAnswer({ ...base, text: own });
    check(unconfirmed.questions![0].fromBook < 85, "Per question: without the independent check, the words decide");
    // Solve all: the parts' questions carry into the combined answer, with the part they came from.
    const partText = "**Q1. One?**\n**Ans:** Black soil formed from weathering of volcanic basalt rock.\n\n**Q2. Two?**\n**Ans:** Red soil.";
    const part = scoreAnswer({ ...base, text: partText });
    const combinedText = `## Book: pages 1 to 3\n\n${partText}\n\n---\n\n## Book: pages 4 to 5\n\n${partText}`;
    const whole = combinedConfidence([{ label: "Book: pages 1 to 3", confidence: part }, { label: "Book: pages 4 to 5", confidence: part }], combinedText);
    check(whole?.questions?.length === 4 && whole.questions[2].group === "pages 4 to 5" && whole.questions.every((q, n) => n === 0 || q.index > whole.questions![n - 1].index), "Per question: Solve all keeps every part's questions, in order, with their part");
    check(whole?.correct === part.correct, "Per question: the combined numbers are the questions' average");
    // Report #12: a problem is put to its own question where it can be told, and an unnamed doubt costs each a little.
    const six = Array.from({ length: 6 }, (_, n) => `**Q${n + 1}. Statement ${n + 1}?**\n**Ans:** Black soil formed from weathering of volcanic basalt rock rich in clay.`).join("\n\n");
    const qa1 = scoreAnswer({ ...base, text: six, checks: [{ kind: "review", ok: false, message: "May be wrong: Q.A.1: The hat was examined earlier." }] }).questions!;
    check(qa1[0].correct <= 75 && qa1.slice(1).every((q) => q.correct >= 90), `Per question: "Q.A.1" is put to Q1 only (${qa1.map((q) => q.correct).join(",")})`);
    const unnamed = scoreAnswer({ ...base, text: six, checks: [{ kind: "citation", ok: false, message: "Q cites p. 7, p. 8, but its words don't closely match that page" }] }).questions!;
    check(unnamed.every((q) => q.correct >= 85), `Per question: a doubt naming no question costs each only a little (${unnamed.map((q) => q.correct).join(",")})`);
    const quoted = scoreAnswer({ ...base, text: six.replace("Statement 3?", "When the thief gave the goose away?"), checks: [{ kind: "citation", ok: false, message: '"When the thief gave the…" cites p. 8, but its words don\'t closely match that page' }] }).questions!;
    check(quoted[2].correct <= 75 && quoted.filter((_, n) => n !== 2).every((q) => q.correct >= 90), "Per question: a doubt quoting a question's text is put to that question");
    const sum = scoreAnswer({ ...base, text: six, checks: [{ kind: "calculation", ok: false, message: "12 × 15 = 180, not 170" }] }).questions!;
    check(sum.every((q) => q.correct <= 75), "Per question: a wrong sum found in the whole answer still lowers every question");
    const twice = combinedConfidence([{ label: "B: pages 1 to 3", confidence: part }, { label: "B: pages 4 to 5", confidence: part }], combinedText)!;
    check(twice.reasons.filter((x) => /is scored on its own/.test(x)).length === 1, "Per question: the combined reasons say it once");
    // 13 Dec: an answer describing a painting on the page it cites counts as from the book, not 0%.
    {
      const ctx = [{ content: "[Figure 2.12: A painting of Lord Krishna lifting Mount Govardhan.] Observe it and answer.", page_number: 1, source_type: "textbook", similarity: 0.8 }];
      const pic = Array.from({ length: 4 }, (_, n) => `**Q${n + 1}. What colours does the painting use?**\n**Ans:** Bright yellow robes glow against stormy blue-grey clouds over green hills. (p. 1)`).join("\n\n");
      const scored = scoreAnswer({ ...base, context: ctx, text: pic }).questions!;
      check(scored.every((x) => x.fromBook >= 85), `Per question: an answer describing a picture on its cited page counts as from the book (${scored.map((x) => x.fromBook).join(",")})`);
      const elsewhere = scoreAnswer({ ...base, context: ctx, text: pic.replaceAll("(p. 1)", "(p. 9)") }).questions!;
      check(elsewhere.every((x) => x.fromBook < 85), "Per question: not when it cites a page without the picture");
    }
    // Report #14: a sample paper's questions are new by design; they aren't scored one by one against the pages.
    const paper = scoreAnswer({ ...base, text: SOIL_EXERCISE_ANSWER, newQuestions: true });
    check(!paper.questions && !paper.review && paper.fromBook === 85 && paper.correct >= 85, `Per question: a sample paper gets one overall score, no "0% from your books" per question (${paper.correct}:${paper.fromBook})`);
    check(combinedConfidence([{ label: "a", confidence: { correct: 70, fromBook: 80, reasons: [] } }, { label: "b", confidence: { correct: 90, fromBook: 90, reasons: [] } }], "x")?.correct === 70, "Per question: older parts without question scores fall back to the least sure part");
  }
  const good = scoreAnswer({ ...base, text: SOIL_GROUNDED });
  check(good.review === undefined, "Review: an answer that follows the book has nothing to check");
  check(scoreAnswer({ ...base, text: "**Q1 Soil?**\n**Ans:** Volcanic eruptions create pillow lava formations underwater near ridges." }).review === undefined, "Review: a single answer isn't flagged (an exercise needs two or more questions)");
  check(scoreAnswer({ ...base, context: [], text: SOIL_EXERCISE_ANSWER }).review === undefined, "Review: with no book passages there is nothing to compare, so no per-answer flags");
}

// The paper checker: a teacher's marking, with its marks, total and grade checked by code.
{
  const good = checkPaperMarks(PAPER_REPORT, null);
  check(good.every((c) => c.ok) && good.some((c) => c.message === "Marks add up to 12 / 15"), `Paper check: a correct report passes (${good.map((c) => c.message).join("; ")})`);
  const bad = (from: string, to: string, per: number | null = null) => checkPaperMarks(PAPER_REPORT.replace(from, to), per).filter((c) => !c.ok).map((c) => c.message);
  check(/adds up to 12 \/ 15, not the 13 \/ 15/.test(bad("Total: 12 / 15", "Total: 13 / 15").join()), "Paper check: a wrong total is caught");
  check(/is 80%, not 85%/.test(bad("(80%)", "(85%)").join()), "Paper check: a wrong percentage is caught");
  check(/80% is grade A, not B/.test(bad("Grade: A**", "Grade: B**").join()), "Paper check: a grade that doesn't follow from the percentage is caught");
  check(/6 marks is not within 0 to 5/.test(bad("| 3 | 5 | 3 |", "| 3 | 5 | 6 |").join()), "Paper check: marks above the maximum are caught");
  check(/heading says 4 \/ 5 but the table says 3 \/ 5/.test(bad("## Question 3 — 3/5", "## Question 3 — 4/5").join()), "Paper check: a question heading that disagrees with the table is caught");
  check(/Question 1 is out of 5, but every question is out of 10/.test(bad("x", "y", 10).join()) && bad("x", "y", 5).length === 0, "Paper check: when the teacher sets marks per question, every question must be out of that");
  check(checkPaperMarks("Just some text", null)[0].message.includes("no marks table"), "Paper check: a report with no table is refused");
  check(!checkPaperMarks(PAPER_REPORT.replace(/\*\*Total:[^\n]*\n/, ""), null).every((c) => c.ok), "Paper check: a report without the Total line is refused");
  check(gradeFor(90) === "A+" && gradeFor(89) === "A" && gradeFor(80) === "A" && gradeFor(70) === "B+" && gradeFor(60) === "B" && gradeFor(50) === "C" && gradeFor(40) === "D" && gradeFor(39) === "E" && gradeFor(0) === "E", "Paper check: the grades follow the scale");
  check(gradeScaleText().startsWith("A+ is 90% and above, A is 80% up to 89%") && gradeScaleText().endsWith("E is 0% up to 39%"), "Paper check: the scale given to the teacher says the same");

  // The student's wrong sums are quoted in the report: only the teacher's own sums are recomputed.
  const sums = checkArithmetic(PAPER_REPORT);
  const teacherOnly = checkArithmetic(withoutStudentWork(PAPER_REPORT));
  check(sums.some((c) => !c.ok) && teacherOnly.every((c) => c.ok) && teacherOnly.length >= 2, `Paper check: the student's wrong sums are not mistaken for the teacher's (${sums.filter((c) => !c.ok).length} wrong sums quoted, ${teacherOnly.filter((c) => !c.ok).length} counted against the teacher)`);
  check(!withoutStudentWork(PAPER_REPORT).includes("Student wrote") && withoutStudentWork(PAPER_REPORT).includes("5255 ÷ 5 = 1051"), "Paper check: quoted student lines are removed, the correct answers stay");

  // Bug report 1: the student wrote 105 for 10½% and the report copied it as 10.5%, so the question got full marks.
  const q3 = (working: string) =>
    `## Question 3 — 5/5\n**Correct answer:** SI = (32000 × (21)/(2) × 66)/(100 × 12) = ₹ 18,480\n**Student's working:**\n- ✓ ${working}\n**Marks:** Method 3/3, Answer 2/2.`;
  const tidied = q3("Principal = ₹ 32,000, Rate = 10(1)/(2)% = 10.5% or (21)/(2)%, SI = (32000 × (21)/(2) × 66)/(100 × 12) = ₹ 18,480");
  const exact = q3("Principal = ₹ 32,000, Rate = 10(1)/(2)% = 105%, SI = (32000 × (21)/(2) × 66)/(100 × 12) = ₹ 18,480");
  check(checkTickedSteps(tidied).every((c) => c.ok), "Paper check: a ticked step that is right passes (10(1)/(2)% = 10.5%, ₹ 18,480)");
  const caught = checkTickedSteps(exact).filter((c) => !c.ok);
  check(caught.length === 1 && caught[0].message.includes("marked ✓") && caught[0].message.includes("105"), `Paper check: a ticked step with the decimal point left out (10½% = 105%) is sent back to be marked wrong (${caught.map((c) => c.message).join("; ")})`);
  check(checkTickedSteps(exact.replace("- ✓ ", "- ✗ Student wrote: ")).length === 0 && checkArithmetic(withoutStudentWork(exact)).every((c) => c.ok), "Paper check: once marked ✗, the student's slip is not counted against the teacher");
  check(checkArithmetic("10½ + 2¼ = 12¾").every((c) => c.ok) && checkArithmetic("3(1)/(4) = 3.25").every((c) => c.ok) && checkArithmetic("3(1)/(4) = 1.5").some((c) => !c.ok), "Arithmetic: mixed numbers (10½, 3(1)/(4)) are a whole number plus a fraction, not a product");
  // Bug report 3: an algebra slip in a ticked step (9x² written for (9x)²) and a wrong model answer were not caught.
  {
    const section = (q: string, working: string, answer: string) =>
      `## Question ${q} — 5/5\n**Question:** ${q === "2" ? "(9x - 4y)²" : "(5x - 3/(8y))²"}\n**Correct answer:** ${answer}\n**Student's working:**\n- ✓ ${working}\n**Marks:** Method 3/3, Answer 2/2.`;
    const q2 = section("2", "(9x-4y)², we know that, (a-b)² = a² - 2ab + b², = 9x² - 2(9x)(4y) + 4y², = 81x² - 72xy + 16y²", "81x² - 72xy + 16y²");
    const caught = checkTickedSteps(q2).filter((c) => !c.ok);
    check(caught.length === 1 && caught[0].message.startsWith("Question 2: a step marked ✓") && caught[0].message.includes("9x² - 2(9x)(4y) + 4y²"), `Algebra: a ticked step with a square left off a bracket is sent back to be marked wrong (${caught.map((c) => c.message).join("; ")})`);
    const right = section("2", "(9x-4y)², we know that, (a-b)² = a² - 2ab + b², = (9x)² - 2(9x)(4y) + (4y)², = 81x² - 72xy + 16y²", "81x² - 72xy + 16y²");
    check(checkTickedSteps(right).every((c) => c.ok) && checkTeacherAlgebra(right).length === 0, "Algebra: the same working done right passes, and so does a right model answer");
    const q4 = section("4", "(5x - 3/(8y))², we know that, (a-b)² = a² - 2ab + b²", "25x² - (15/4)xy + 9/(64y²)") + "\n- ✔ Correct step: = (5x)² - 2(5x)(3/(8y)) + (3/(8y))²";
    const teacher = checkTeacherAlgebra(q4);
    check(teacher.length === 1 && teacher[0].message.startsWith("Question 4: the correct answer or step given, 25x² - (15/4)xy + 9/(64y²)"), `Algebra: a wrong model answer ((15/4)xy for 15x/(4y)) is sent back, a right correct step is not (${teacher.map((c) => c.message).join("; ")})`);
    check(checkTeacherAlgebra(q4.replace("(15/4)xy", "15x/(4y)")).length === 0, "Algebra: the right model answer for Q4 passes");
    check(wrongAlgebraSteps("3x + 5 = x + 9, 2x = 4, x = 2").length === 0 && wrongAlgebraSteps("2x + 3 = 7, 2x = 4, x = 2").length === 0, "Algebra: equations being solved are left alone");
    check(wrongAlgebraSteps("[1/4 p² - 2/5 q²]², [1/4 p²]² - 2(1/4 p²)(2/5 q²) + [2/5 q²]², = 1/16 p⁴ - 1/5 p²q² + 4/25 q⁴").length === 0 && wrongAlgebraSteps("(a + 0.9)(a - 0.17) = a² - 0.73a - 0.153").length === 1, "Algebra: fractions, square brackets and decimals are read; a sign error is caught");
    check(wrongAlgebraSteps("Area = l × b, = 12 × 5 = 60").length === 0 && wrongAlgebraSteps("So, we know that, (x-5)² = x² - 10x + 25").length === 0, "Algebra: words and plain sums are not mistaken for algebra");
  }
  // Bug report 4: correct extra steps and right answers lost marks.
  {
    const report = [
      "| Q | Max | Marks | Steps | Answer |",
      "|---|---|---|---|---|",
      "| 1(i) | 5 | 2 | ~ | ✓ |",
      "| 1(iii) | 5 | 2 | ~ | ✓ |",
      "| 2 | 5 | 4 | ~ | ✗ |",
      "## Question 1(i) — 2/5",
      "**Question:** Evaluate using the identity (a + b)(a - b) = a² - b²: (p² + q²)(p² - q²)",
      "**Correct answer:** p⁴ - q⁴",
      "**Student's working:**",
      "- ✓ we know that (a + b)(a - b) = a² - b², so, (p² + q²)(p² - q²) = (p²)² - (q²)²",
      "- ✗ Student wrote: = (p²)(p²) - (q²)(q²) (−1 mark for unnecessary redundant expansion step)",
      "- ✔ Correct step: = p⁴ - q⁴",
      "**Marks:** Method 1/3, Answer 1/2.",
      "## Question 1(iii) — 2/5",
      "**Question:** Evaluate using the identity (a + b)(a - b) = a² - b²: 53 × 47",
      "**Correct answer:** 2491",
      "- ✗ Student wrote: = (50)(50) - (3)(3) (−1 mark for redundant step)",
      "- ✗ Student wrote: Ans = 2491 with method deductions (−2 marks)",
      "**Marks:** Method 1/3, Answer 1/2.",
      "## Question 2 — 4/5",
      "**Question:** Simplify: (a + x)(a - x)",
      "- ✗ Student wrote: = a² + x² (−1 mark for a sign error)",
      "**Marks:** Method 3/3, Answer 1/2.",
    ].join("\n");
    const back = checkWronglyMarked(report).map((c) => c.message);
    check(back.length === 2 && back[0].startsWith("Question 1(i): a step marked ✗ is right: (p²)(p²) - (q²)(q²)") && back[1].startsWith("Question 1(iii): a step marked ✗ is right: (50)(50) - (3)(3)"), `Marking: correct extra steps marked ✗ are sent back; a real sign error stays ✗ (${back.join(" | ")})`);
    const answerMarks = checkRightAnswerMarks(report).map((c) => c.message);
    check(answerMarks.length === 2 && answerMarks.every((m) => /marked right \(✓\) but gets 1 of its 2 answer marks/.test(m)), `Marking: a right answer losing answer marks is sent back, a wrong one is not (${answerMarks.join(" | ")})`);
    check(checkRightAnswerMarks(report.replace(/Answer 1\/2/g, "Answer 2/2")).length === 0 && checkWronglyMarked(report.replace(/- ✗ Student wrote: (=|Ans =) (\(p²\)|\(50\)|2491)[^\n]*\n/g, "")).length === 0, "Marking: a fair report raises nothing");
  }
  // Bug report 5: 5(1/4)% in the question was worked as 5 × 1/4 = 1.25, and the student's right 21/4 marked wrong.
  {
    const q5 = (lines: string[]) =>
      ["## Question 5 — 0/5", "**Question:** ₹ 8,000 is invested at 5(1/4)% per annum simple interest for 3(1/2) years. Find the interest and final amount.", "**Correct answer:** Simple Interest = ₹ 1,470, Amount = ₹ 9,470", "**Student's working:**", "- ✓ Principal = 8000", ...lines, "**Marks:** Method 0/3, Answer 0/2."].join("\n");
    const bad = checkMixedNumbers(q5(["- ✗ Student wrote: Rate of interest = 5 1/4 = 21/4 (−1 mark)", "- ✔ Correct step: Rate of interest = 5(1/4) = 1.25", "- ✗ Student wrote: Time = 3 1/2 = 7/2 = 3.5 (−1 mark)", "- ✔ Correct step: Time = 3(1/2) = 1.5"])).map((c) => c.message);
    check(bad.length === 4 && bad.filter((m) => m.includes("a step marked ✗ is right")).length === 2 && bad.some((m) => m.includes("5 + 1/4 = 5.25, not 5 × 1/4")) && bad.some((m) => m.includes("3 + 1/2 = 3.5")), `Mixed numbers: the teacher's 5(1/4) = 1.25 and the student's right 21/4 marked ✗ are both sent back (${bad.join(" | ")})`);
    check(checkMixedNumbers(q5(["- ✓ Rate of interest = 5 1/4 = 21/4, Time = 3 1/2 = 7/2 = 3.5"])).length === 0 && checkMixedNumbers(q5(["- ✗ Student wrote: Rate = 5 1/4 = 1.25 (−1 mark)", "- ✔ Correct step: Rate = 5 1/4 = 21/4"])).length === 0, "Mixed numbers: read right, nothing is raised; a student's real mistake stays ✗");
    check(checkMixedNumbers("## Question 1 — 5/5\n**Question:** Multiply 6 by 3.\n- ✔ Correct step: 2(1/2) = 1").length === 0, "Mixed numbers: only numbers that are in the question are judged");
    check(checkArithmetic("Rate = 5(1/4) = 21/4").every((c) => c.ok) && checkArithmetic("5(1/4) = 5.25").every((c) => c.ok) && checkArithmetic("2(1/2) = 1").every((c) => c.ok) && checkArithmetic("5(1/4) = 3").some((c) => !c.ok), "Arithmetic: 5(1/4) is right as a mixed number or as a product, wrong as neither");
  }
  // Homework: the same diary day added twice is recognised.
  {
    const e = (subject: string, kind: "classwork" | "homework", title: string, given_date: string, topic: string | null = "Topic", sub_topic: string | null = null) =>
      ({ kind, subject, title, topic, sub_topic, given_date, due_date: null, dedup_key: `${given_date}|${subject}|${kind}|${title}` });
    const known = [e("Mathematics", "homework", "2A-2E", "2026-10-22", "Profit and loss"), e("Mathematics", "classwork", "2A - 2F", "2026-10-22", "Profit and loss"), e("French", "homework", "HWSH 1", "2026-10-22", "Unit 6"), e("Geography", "classwork", "CW 1A,2A", "2026-10-22", "Lithosphere", "Interior of earth"), e("Art", "classwork", "Drawing", "2026-10-22")].map((x, i) => ({ ...x, id: `k${i}` }));
    // The same page again, its date read as the 23rd, spaced differently, and one line misread.
    const again = [e("Mathematics", "homework", "2A - 2E", "2026-10-23", "Profit and loss"), e("Mathematics", "classwork", "2A-2F", "2026-10-23", "Profit and loss"), e("French", "homework", "hwsh1", "2026-10-23", "Unit 6"), e("Geography", "classwork", "CW 1,2", "2026-10-23", "Lithosphere", "Interior of earth"), e("Hindi", "homework", "Learn the poem", "2026-10-23")];
    const out = withoutRepeats(again, known);
    check(out.repeats === 3 && out.add.length === 2, `Duplicates: the same diary day with another date: the work that matches (spaces, capitals aside) is not added again (${out.repeats} repeats, ${out.add.map((x) => x.title).join(", ")} added)`);
    check(out.add.find((x) => x.title === "CW 1,2")?.duplicate_of === "k3" && out.add.find((x) => x.title === "Learn the poem")?.duplicate_of === undefined, "Duplicates: a line read differently is added as a possible duplicate of the one it resembles; new work is just added");
    const otherDay = [e("Mathematics", "homework", "3ABC", "2026-10-26", "Profit and loss"), e("French", "homework", "HWSH 1", "2026-10-26", "Unit 7"), e("Art", "classwork", "Drawing", "2026-10-26")];
    const fresh = withoutRepeats(otherDay, known);
    check(fresh.repeats === 0 && fresh.add.length === 3 && fresh.add.every((x) => !x.duplicate_of), "Duplicates: another day that shares a line or two (the same sheet name, 'Drawing' again) is new work");
    const sameDate = withoutRepeats([e("Mathematics", "homework", "2A-2E", "2026-10-22"), e("Mathematics", "homework", "1AB", "2026-10-22", "Profit and loss"), e("Science", "homework", "Diagram", "2026-10-22")], known);
    check(sameDate.repeats === 1 && sameDate.add.map((x) => x.title).join() === "1AB,Diagram" && sameDate.add.every((x) => !x.duplicate_of), "Duplicates: more pages of a day already in the list: its repeats are left out, other work with the same topic is not called a duplicate");
    check(withoutRepeats([e("Geography", "classwork", "CW 1A, 2A and map", "2026-10-22")], known).add[0].duplicate_of === "k3" && withoutRepeats(again, []).add.length === 5, "Duplicates: on the same date, nearly the same words are a possible duplicate; an empty list adds everything");
  }
  // "Solve all exercise questions" is cut into parts: the pages with questions, a few at a time.
  {
    const lesson = "The Bhakti movement began in the south. Saints sang in the language of the people.";
    const questions = "Exercise\n1. Who was Kabir?\n2. Fill in the blanks: Mirabai was a devotee of ____.\n3. Why did the saints use local languages?";
    const page = (document_id: string, page_number: number | null, content: string, source_type = "textbook") => ({ document_id, page_number, content, source_type });
    const history = [1, 2, 3, 4, 5].map((n) => page("h", n, lesson)).concat([page("h", 3, "Warm-up: What do you think devotion means? Who do you look up to?"), ...[11, 12, 13, 14, 15].map((n) => page("h", n, questions))]);
    const parts = solveParts([{ id: "h", title: "History Unit 1" }], history);
    check(parts.map((p) => p.label).join(" | ") === "History Unit 1: page 3 | History Unit 1: pages 11 to 13 | History Unit 1: pages 14 to 15", `Solve all: only the pages with questions, a few at a time, in order (${parts.map((p) => p.label).join(" | ")})`);
    check(namedPages(parts[1].prompt).join() === "11,12,13" && parts[1].prompt.includes('"History Unit 1"') && /reply with only: No questions on these pages\./.test(parts[1].prompt) && parts[1].prompt.length < 2000, "Solve all: a part's request names its pages and book, and what to say when they hold no questions");
    const two = solveParts([{ id: "t", title: "Geo Textbook" }, { id: "e", title: "Geo Exercises" }, { id: "n", title: "Notes" }], [page("t", 1, lesson), page("t", 2, lesson), page("e", 1, "Sums", "exercise"), page("e", 2, "More sums", "exercise"), page("n", null, questions)]);
    check(two.map((p) => p.label).join(" | ") === "Geo Textbook: pages 1 to 2 | Geo Exercises: pages 1 to 2 | Notes", `Solve all: a book with no questions found is taken whole, exercise pages always count, a book without page numbers is one part (${two.map((p) => p.label).join(" | ")})`);
    // A story that says "regular exercise" is not an exercise page (14 Nov: such pages each cost a full answer).
    const story = [page("s", 1, "## Warm Up\nDo you read detective stories?"), page("s", 4, "He perspired very freely and could not therefore have had regular exercise.\" Holmes smiled."), page("s", 5, lesson), page("s", 9, "## Exercises (Page 119)\nA. Answer these questions.")];
    check(solveParts([{ id: "s", title: "Story" }], story).map((p) => p.label).join(" | ") === "Story: page 1 | Story: page 9", "Solve all: a story page that mentions exercise in passing is not a part");
    const long = solveParts([{ id: "b", title: "Big" }], Array.from({ length: 300 }, (_, i) => page("b", i + 1, questions)));
    check(long.length <= 40 && long.every((p) => namedPages(p.prompt).length <= 12) && namedPages(long[long.length - 1].prompt).includes(300), `Solve all: a long book is done in at most 40 parts of at most 12 pages, to its last page (${long.length} parts)`);
    check(isNoQuestions("No questions on these pages.") && isNoQuestions("**No questions on this page**") && !isNoQuestions("Q1. No questions on these pages were hard."), "Solve all: a part with no questions is recognised by its reply");
    check(solveAllExtra("solution", ` ${COMMANDS.solution[0].prompt} `, 0) === "" && solveAllExtra("solution", COMMANDS.solution[0].prompt, 1) === null && solveAllExtra("notes", COMMANDS.solution[0].prompt, 0) === null && solveAllExtra("solution", "Solve Q3", 0) === null, "Solve all: the command, with nothing attached, is done in parts");
    // 13 Dec: text added after the command is kept and goes with every part (it had made one request too long to finish).
    const added = `${COMMANDS.solution[0].prompt}\n\nSolve only handwritten questions in CBA sheet.`;
    check(solveAllExtra("solution", added, 0) === "Solve only handwritten questions in CBA sheet." && solveAllPrompt("Solve only handwritten questions in CBA sheet.") === added, "Solve all: text added after the command is kept, and put back in the box on Solve again");
  }
  // Reports 8 and 9: a result written with its % sign is not a wrong sum; a settled mark is put in everywhere by code.
  {
    check(checkArithmetic("Loss % = (1500 × 100) / 12980 = 11.56%").every((c) => c.ok) && checkArithmetic("loss percent = (100 × 100) / 720 = 10000 / 720 = 13.89%").every((c) => c.ok) && checkArithmetic("Loss % = (1500 × 100) / 12980 = 11.56%").length > 0, "Arithmetic: a result written with its % sign (= 11.56%) is right when the number is");
    check(checkArithmetic("Rate = 10½% = 105%").some((c) => !c.ok) && checkArithmetic("25% = 0.25").every((c) => c.ok) && checkArithmetic("(1500 × 100) / 12980 = 12.56%").some((c) => !c.ok) && checkArithmetic("SP = (95 / 100) × 40 = 380 / 100").some((c) => !c.ok), "Arithmetic: a wrong percentage, and a wrong sum beside one, are still caught");
    const marked = [
      "# Paper check: Maths paper",
      "",
      "**Total: 7 / 10 (70%) · Grade: B+**",
      "",
      "| Q | Max | Marks | Steps | Answer |",
      "|---|---|---|---|---|",
      "| 14 | 5 | 5 | ✓ | ✓ |",
      "| 15 | 5 | 2 | ~ | ✗ |",
      "",
      "## Question 14 — 5/5",
      "**Marks:** Method 3/3, Answer 2/2. Fine.",
      "",
      "## Question 15 — 2/5",
      "**Question:** Find the S.P. when C.P. = ₹40 and Loss = 5%.",
      "**Correct answer:** ₹3.80",
      "**Marks:** Method 2/3, Answer 0/2. A simplification error.",
      "**To do better:** Check division.",
      "",
      "## Overall feedback",
      "**Well done:** Good.",
    ].join("\n");
    const fixed = applySettledMarks(marked, [{ question: "15", marks: 5, reason: "The student's 380/10 = 38 is right. Correct answer: ₹38." }, { question: "14", marks: 5, reason: "Already right." }]);
    check(fixed.includes("| 15 | 5 | 5 |") && fixed.includes("## Question 15 — 5/5") && fixed.includes("**Marks:** 5/5. Settled by the head examiner: The student's 380/10 = 38 is right.") && fixed.includes("**Total: 10 / 10 (100%) · Grade: A+**") && fixed.includes("**Marks:** Method 3/3, Answer 2/2. Fine.") && fixed.includes("## Question 14 — 5/5"), `Marking: a settled mark is put in the table, the heading, the Marks line, the total and the grade; a question already right is untouched (${fixed.slice(0, 160)})`);
    check(checkPaperMarks(fixed, null).every((c) => c.ok) && applySettledMarks(marked, []) === marked && applySettledMarks(marked, [{ question: "99", marks: 1, reason: "" }]) === marked, "Marking: the report still adds up after a mark is settled; nothing to settle changes nothing");
    const sure = withConfidenceLine(fixed, 85);
    check(paperConfidence(sure) === 85 && paperConfidence(marked) === null && sure.indexOf("**Confidence in these marks: 85%**") > sure.indexOf("**Total:") && sure.indexOf("**Confidence") < sure.indexOf("| Q |") && paperConfidence(withConfidenceLine(sure, 65)) === 65 && (withConfidenceLine(sure, 65).match(/Confidence in these marks/g) ?? []).length === 1 && checkPaperMarks(sure, null).every((c) => c.ok), "Marking: the confidence is written under the total, once, and read back");
  }
  // Solve's book filters: class, subject and chapter, however they were typed.
  {
    const shelf = [
      { id: "geo-text", grade: "Class 7", subject: "Geography", chapter: "Unit 2 Lithosphere" },
      { id: "geo-ex", grade: "class 7 ", subject: "geography", chapter: "unit 2  lithosphere" },
      { id: "geo-3", grade: "Class 7", subject: "Geography", chapter: "Unit 3 Air" },
      { id: "hist", grade: "Class 7", subject: "History", chapter: "Unit 1 Bhakti Movement" },
      { id: "sci-8", grade: "Class 8", subject: "Science", chapter: "Unit 10 Light" },
      { id: "sci-8b", grade: "Class 8", subject: "Science", chapter: "Unit 2 Cells" },
      { id: "loose", grade: null, subject: null, chapter: null },
    ];
    const ids = (f: typeof ANY_BOOK) => matchingBooks(shelf, f).map((b) => b.id).join(",");
    const opts = filterOptions(shelf, ANY_BOOK);
    check(opts.grade.join("|") === "Class 7|Class 8" && opts.subject.length === 3 && ids(ANY_BOOK).split(",").length === 7, `Book filters: with nothing chosen every book shows, and labels typed differently count once (${JSON.stringify(opts)})`);
    const seven = filterOptions(shelf, { ...ANY_BOOK, grade: "Class 7" });
    check(seven.subject.join("|") === "Geography|History" && !seven.subject.includes("Science"), "Book filters: a class offers only its own subjects");
    const geo = filterOptions(shelf, { grade: "Class 7", subject: "Geography", chapter: "" });
    check(geo.chapter.join("|") === "Unit 2 Lithosphere|Unit 3 Air", `Book filters: a subject offers only its own chapters, each once (${geo.chapter.join("|")})`);
    check(ids({ grade: "Class 7", subject: "Geography", chapter: "Unit 2 Lithosphere" }) === "geo-text,geo-ex", "Book filters: a chapter picks its textbook and exercises together, whatever their spelling");
    check(filterOptions(shelf, { grade: "Class 8", subject: "Science", chapter: "" }).chapter.join("|") === "Unit 2 Cells|Unit 10 Light", "Book filters: chapters are in natural order (Unit 2 before Unit 10)");
    const stale = { grade: "Class 7", subject: "Geography", chapter: "Unit 9 Deleted" };
    check(effectiveFilter(shelf, stale).chapter === "" && ids(stale) === "geo-text,geo-ex,geo-3", "Book filters: a remembered chapter no book has any more is dropped, not an empty list");
    check(effectiveFilter(shelf, { grade: "Class 9", subject: "Geography", chapter: "" }).subject === "Geography" && ids({ grade: "Class 9", subject: "Geography", chapter: "" }) === "geo-text,geo-ex,geo-3", "Book filters: a class no book has is dropped and the later choices still apply");
  }
  check(checkArithmetic("25% = 0.25").every((c) => c.ok) && checkArithmetic("12.5% = 125%").some((c) => !c.ok) && checkArithmetic("Amount = ₹ 14,400 = 12000 + 2400").every((c) => c.ok), "Arithmetic: percentages and rupee amounts are recomputed");

  // The request.
  const pq: Question = { task: "paper_check", prompt: "", totalMarks: "80", marksEach: "", language: "auto", packBookId: "", bookIds: ["b1"], photos: [], docs: [] };
  check(/Attach photos or a PDF of the solved paper/.test(questionProblem(pq) ?? ""), "Paper check: nothing attached or typed is refused, saying what to attach");
  check(questionProblem({ ...pq, prompt: "1) 12 x 15 = 170" }) === null && questionProblem({ ...pq, photos: [{ imageBase64: "AAAA", mimeType: "image/jpeg" } as never] }) === null, "Paper check: typed sums or an attached paper are enough");
  check(/Marks per question must be a number/.test(questionProblem({ ...pq, prompt: "x", marksEach: "abc" }) ?? "") && questionProblem({ ...pq, prompt: "x", marksEach: "0" }) !== null && questionProblem({ ...pq, prompt: "x", marksEach: "7" }) === null, "Paper check: marks per question must be a number from 1 to 100, or empty");
  const none = buildRequestBody({ ...pq, prompt: "Sums" });
  check(String(none.prompt).includes("Marks per question: not given") && String(none.prompt).includes("5 per question") && JSON.stringify(none.documentIds) === "[]", "Paper check: with no marks given the request says 5 per question is assumed, and no book is used");
  check(String(buildRequestBody({ ...pq, prompt: "Sums", marksEach: "8" }).prompt).includes("Marks per question (set): 8"), "Paper check: marks per question set by the teacher are sent");
  check(!String(buildRequestBody({ ...q0(), prompt: "x" }).prompt).includes("Marks per question"), "Paper check: other kinds of answer don't get a marks line");
}
function q0(): Question {
  return { task: "solution", prompt: "", totalMarks: "80", marksEach: "5", language: "auto", packBookId: "", bookIds: [], photos: [], docs: [] };
}

{
  // A streamed answer: draft pieces, then the checking stages, then the checked answer.
  const lines = [{ type: "text", delta: "Draft" }, { type: "stage", stage: "checking" }, { type: "stage", stage: "fixing" }, { type: "done", answer: { text: "Checked" } }];
  const body = new Response(lines.map((l) => JSON.stringify(l)).join("\n") + "\n").body!;
  const seen: string[] = [];
  const answer = await readAnswerStream<{ text: string }>(body, { onText: (d) => seen.push(`text:${d}`), onReset: () => seen.push("reset"), onStage: (st) => seen.push(`stage:${st}`) });
  check(seen.join() === "text:Draft,stage:checking,stage:fixing" && answer.text === "Checked", "A streamed answer reports the checking stages, then gives the checked answer");
}

{
  // Maths solved twice: the numbers in a final answer, and where two solutions disagree.
  check(numbersIn("₹1,200 and 3/4, 1 1/4, −8, 23½").join() === "1200,0.75,1.25,-8,23.5", "Second solution: numbers are read as values (commas, fractions, mixed numbers, minus, ½)");
  const draft = "Step 1: 150 ÷ 3 = 50\n**Answer:** 50 km/h, which is 13.9 m/s";
  check(disagreements([{ where: "Q1", final: "50 km/h" }, { where: "Q1", final: "13.89 m/s" }], draft).length === 0, "Second solution: matching results (allowing for rounding) are not a problem");
  const off = disagreements([{ where: "Q2", final: "x = 6" }], "**Answer:** x = 7");
  check(off.length === 1 && off[0].where === "Q2" && off[0].fromSecondSolution === true && off[0].problem.includes("x = 6"), "Second solution: a different result is reported for the fix step");
  check(disagreements([{ where: "Q3", final: "5/4" }], "**Ans:** 1 1/4") .length === 0, "Second solution: 5/4 and 1 1/4 are the same answer");
  check(parseFinals('{"answers":[{"where":"Q1","final":"65°"},{"where":"Q2","final":""}]}')?.length === 1 && parseFinals("nope") === null, "Second solution: final answers are read, empty ones left out");
}
{
  // Citations: each "[S2]" must point at a passage that holds what it says, and becomes a page reference.
  const chunk = (id: string, page: number, content: string, book = "Science"): MatchedChunk =>
    ({ id, document_id: book, content, section_label: `Chapter ${page}`, page_number: page, source_type: "textbook", image_path: null, similarity: 0.8, book }) as MatchedChunk;
  const passages = [chunk("a", 14, "Plants make glucose from carbon dioxide and water using sunlight; oxygen is released."), chunk("b", 52, "Acids and bases react in neutralisation to form a salt and water.")];
  const good = "**Q1. What is photosynthesis?**\n**Ans:** Plants make glucose from carbon dioxide and water using sunlight, releasing oxygen. [S1]";
  check(checkCitations(good, passages).every((c) => c.ok) && checkCitations(good, passages)[0]?.message.includes("All 1 page reference"), "Citations: a citation whose page holds the answer passes");
  const wrong = "**Q1. What is photosynthesis?**\n**Ans:** Plants make glucose from carbon dioxide and water using sunlight, releasing oxygen. [S2]";
  const doubted = checkCitations(wrong, passages);
  check(doubted.length === 1 && !doubted[0].ok && doubted[0].message.startsWith("Q1 cites p. 52"), "Citations: a citation of the wrong page is doubted, naming the question and the page");
  check(checkCitations("**Ans:** Something. [S9]", passages).some((c) => !c.ok && c.message.includes("source 9")), "Citations: a source number that is not in the material is caught");
  check(withPageReferences(good, passages).endsWith("releasing oxygen. (p. 14)"), "Citations: marks become page references");
  check(withPageReferences("Fact. [S1, S2]", [passages[0], chunk("c", 7, "x", "History")]) === "Fact. (Science, p. 14; History, p. 7)", "Citations: with several books, the book is named");
  // Page pictures only where the text can't say it all (owner, 13 Nov: process once, don't resend what isn't needed).
  {
    const story = "Holmes picked up the battered hat and turned it over in his hands. ".repeat(8);
    const page = (content: string, source_type = "textbook", similarity = 0.8) => [{ ...chunk("p", 5, content, "Story"), source_type, similarity, image_path: "pages/5.jpg" } as MatchedChunk];
    check(!pageNeedsPicture(page(story), false), "Pictures: a plain story page is sent as text only");
    check(pageNeedsPicture(page(story), true), "Pictures: a page the request names keeps its picture");
    check(pageNeedsPicture(page(story + "[Figure 2: Holmes with the goose]"), false), "Pictures: a page with a figure keeps its picture");
    check(pageNeedsPicture(page(story + "\n| Word | Meaning |\n| keen | sharp |"), false), "Pictures: a page with a table keeps its picture");
    check(pageNeedsPicture(page(story + " Look at the map and answer."), false), "Pictures: a question pointing at a visual keeps its picture");
    check(pageNeedsPicture(page("Q1. Fill in."), false), "Pictures: a page with little text keeps its picture");
    check(pageNeedsPicture(page(story, "exercise"), false) && !pageNeedsPicture(page(story, "exercise"), false, true), "Pictures: exercise pages keep theirs, unless the request names other pages");
    check(pageNeedsPicture(page(story, "textbook", 0), false, true), "Pictures: a page added for a whole exercise keeps its picture");
  }
  // Report #11: page references in the answer's own words, found right by the independent check, are not problems.
  {
    const doubtsOnly = [...doubted, ...doubted];
    const settled = settleWordDoubts(doubtsOnly, []);
    check(settled.length === 1 && settled[0].ok && /2 page references are in the answer's own words/.test(settled[0].message), "Citations: word-only doubts become one note when the independent check found nothing");
    check(settleWordDoubts(doubtsOnly, null).every((c) => !c.ok), "Citations: word-only doubts stay problems when the independent check couldn't run");
    check(settleWordDoubts(doubtsOnly, ["Q1"]).every((c) => !c.ok), "Citations: a doubt stays when the check found a problem in the same question");
    check(settleWordDoubts(doubtsOnly, ["the answer"]).every((c) => !c.ok), "Citations: doubts stay when the check found a problem it couldn't place");
    // 13 Dec (owner: the app resolves these itself): a problem in Q3 to Q5 no longer keeps a doubt about Q1 or Q2.
    const q = (n: number) => ({ kind: "citation" as const, ok: false, message: `Q${n} cites p. 6, but its words don't closely match that page.` });
    const mixed = settleWordDoubts([q(1), q(2), q(4)], ["CBA-2, Q3 to Q5"]);
    check(mixed.filter((c) => !c.ok).map((c) => c.message.slice(0, 2)).join() === "Q4" && mixed.some((c) => c.ok && /2 page references/.test(c.message)), "Citations: doubts are settled question by question");
    const missing = checkCitations("**Ans:** Something. [S9]", passages);
    check(settleWordDoubts(missing, []).some((c) => !c.ok), "Citations: a source that doesn't exist stays a problem");
  }
  // Report #10: an interpretation that cites the story was also marked "(general knowledge)".
  check(
    withPageReferences("- **Logical reasoning:** He deduced it from the hat. (general knowledge) [S1]\n**Ans:** Yes, I read them. (general knowledge)", passages) ===
      "- **Logical reasoning:** He deduced it from the hat. (p. 14)\n**Ans:** Yes, I read them. (general knowledge)",
    "Citations: an answer that cites a page loses a contradictory \"(general knowledge)\" mark; one without a citation keeps it"
  );
  check(doubted[0].message === "Q1 cites p. 52, but its words don't closely match that page.", "Citations: the doubt shown to the parent says only what was found (how to fix it goes to the writer)");
  {
    // 13 Dec: questions on a painting were doubted, and scored 0% from the book, because a picture has no words to match.
    const painting = chunk("f", 1, "[Figure 2.12: A painting showing Lord Krishna lifting Mount Govardhan.] Observe it carefully and answer.", "History");
    const about = "**Q4. How would you describe the colour scheme of the painting?**\n**Ans:** Bright yellow robes stand out against dark blue-grey storm clouds. [S1]";
    check(checkCitations(about, [painting]).every((c) => c.ok), "Citations: an answer describing a picture on the cited page is not doubted");
    check(checkCitations(about.replace("of the painting", "of the chapter"), [painting]).some((c) => !c.ok), "Citations: an answer not about a picture is still doubted");
    check(!checkCitations(about, [chunk("g", 1, "Rajput kingdoms grew in the 18th century under many rulers.", "History")]).every((c) => c.ok), "Citations: a picture question citing a page with no picture is still doubted");
  }
}
{
  // Dark mode: the automatic block and the chosen-Dark block in globals.css hold the same colours.
  const { readFileSync } = await import("node:fs");
  const css = readFileSync("src/app/globals.css", "utf8");
  const blocks = [...css.matchAll(/:root(?::not\(\[data-theme="light"\]\)|\[data-theme="dark"\]) \{([\s\S]*?)\n {2}\}/g)].map((m) => m[1].trim());
  check(blocks.length === 2 && blocks[0] === blocks[1] && blocks[0].includes("--color-white"), "Dark mode: the automatic and the chosen-Dark colours are the same");
}
{
  // Homework tracker: the class diary's quirks (from the handoff).
  const ref = "2026-10-20";
  const dates = ["26-10-2026", "29.10.26", "21st Oct", "28-10-26", "27/10/2026", "Oct 30", "2026-11-02"].map((d) => parseDiaryDate(d, ref));
  check(dates.join() === "2026-10-26,2026-10-29,2026-10-21,2026-10-28,2026-10-27,2026-10-30,2026-11-02", `Homework: every way the diary writes a submission date is read (${dates.join()})`);
  check(parseDiaryDate("", ref) === null && parseDiaryDate("Nil", ref) === null, "Homework: no date is no date");
  check(givenDate({ headerDate: "27-09-2026", weekday: "Tuesday", periods: [] }, "diary.pdf", "2026-10-27") === "2026-10-27", "Homework: a wrong header date (27-09 on a Tuesday) is put right by the weekday");
  check(givenDate({ headerDate: "27-09-2026", weekday: "Sunday", periods: [] }, "Diary 27 Oct.pdf", "2026-10-28") === "2026-10-27", "Homework: the file name's date wins over the header");
  check(givenDate({ headerDate: "26-10-2026", weekday: "Monday", periods: [] }, "scan.jpg", "2026-10-28") === "2026-10-26", "Homework: a header date that agrees with its weekday is kept");
  {
    // A PDF of several diary days with one date in its name: each day keeps its own date.
    const period = { subject: "Maths", topic: "T", classwork: "CW 1", reinforcement: "HW 1", submission: "" };
    const several = entriesFrom([{ headerDate: "19-10-2026", weekday: "Monday", periods: [period] }, { headerDate: "20-09-2026", weekday: "Tuesday", periods: [{ ...period, reinforcement: "HW 2" }] }, { headerDate: "", weekday: "", periods: [{ ...period, reinforcement: "HW 3" }] }], "Diary 16 Oct.pdf", "2026-11-10");
    check([...new Set(several.map((x) => x.given_date))].join() === "2026-10-19,2026-10-20,2026-10-16", `Homework: in an upload of several days each day goes by its own header (a slipped month put right), and the file name only fills in for an unreadable one (${[...new Set(several.map((x) => x.given_date))].join()})`);
    check(entriesFrom([{ headerDate: "27-09-2026", weekday: "Tuesday", periods: [period] }, { periods: [] }], "Diary 27 Oct.pdf", "2026-10-28")[0].given_date === "2026-10-27", "Homework: one diary day (an empty page aside) still takes the file name's date");
  }
  check(["Geography 22nd oct", "History 19/10/26", "Language", "maths", "Science"].map(normaliseSubject).join() === "Geography,History,English Language,Mathematics,Science", `Homework: subject names are normalised (${["Geography 22nd oct", "History 19/10/26", "Language"].map(normaliseSubject).join()})`);
  check(["Nil", "NA", "N/A", "", "  -  ", "none"].every(isNothing) && !isNothing("No. 4 to 6") && !isNothing("4A to E"), "Homework: Nil, NA and blanks are nothing; real work is kept");
  const entries = entriesFrom(
    [
      {
        headerDate: "27-10-2026",
        weekday: "Tuesday",
        periods: [
          { subject: "Mathematics", topic: "Integers", subTopic: "Ex 4A", classwork: "4A to E", reinforcement: "3ABCD", submission: "29.10.26" },
          { subject: "Art", topic: "Shading", classwork: "Shade the sphere", reinforcement: "Nil", submission: "" },
          { subject: "Art", topic: "Shading", classwork: "Shade the sphere", reinforcement: "NA", submission: "" },
          { subject: "Marathi", topic: "पाठ ३", classwork: "NA", reinforcement: "pg 63,64 translation", submission: "28-10-26" },
        ],
      },
    ],
    "diary.pdf",
    "2026-10-27"
  );
  const kinds = entries.map((e) => `${e.subject}:${e.kind}:${e.title}:${e.due_date ?? "none"}`).join(" | ");
  check(
    kinds === "Mathematics:classwork:4A to E:2026-10-29 | Mathematics:homework:3ABCD:2026-10-29 | Art:classwork:Shade the sphere:none | Marathi:homework:pg 63,64 translation:2026-10-28",
    `Homework: CW and Reinforcement become entries word for word, Nil/NA skipped, a repeated CW kept once (${kinds})`
  );
  check(entries.every((e) => e.given_date === "2026-10-27") && entries.find((e) => e.subject === "Marathi")?.topic === "पाठ ३", "Homework: the diary date and Devanagari topics are kept");
}
{
  // Homework laid out the way a child plans an evening: tonight's work first. 2026-10-28 is a Wednesday.
  const w = (subject: string, due: string | null, given = "2026-10-26", kind: "homework" | "classwork" = "homework") => ({ kind, subject, title: subject, due_date: due, given_date: given });
  const work = [w("Art", null), w("Drawing", null, "2026-10-26", "classwork"), w("Maths", "2026-10-30"), w("Hindi", "2026-10-27"), w("EVS", "2026-10-29"), w("English", "2026-10-28"), w("Music", "2026-11-04"), w("PE", "2026-11-01")];
  const plan = byDueDate(work, "2026-10-28").map((g) => `${g.title}=${g.entries.map((e) => e.subject).join("+")}`).join(" | ");
  check(
    plan === "Overdue=Hindi | Due today=English | Due tomorrow=EVS | Later this week=Maths+PE | Later=Music | No submission date: ask your teacher=Art | Classwork with no date: tick it once it's finished=Drawing",
    `Homework: by due date, overdue first and no-date work last with a nudge to ask (${plan})`
  );
  check(bySubject(work).map((g) => g.title).join() === "Art,Drawing,English,EVS,Hindi,Maths,Music,PE", "Homework: by subject, A to Z");
  const used = [w("Maths", null, "2026-10-26")];
  check(missingDiaryDay(used, [], "2026-10-28", 10) === "2026-10-27", "Homework: yesterday's diary not added is noticed (in the morning, today's isn't home yet)");
  check(missingDiaryDay(used, [], "2026-10-28", 16) === "2026-10-28", "Homework: after school, today's diary is asked for");
  check(missingDiaryDay([...used, w("Art", null, "2026-10-27")], [], "2026-10-28", 10) === null, "Homework: no nudge when the diary is in");
  check(missingDiaryDay(used, [], "2026-11-02", 9) === "2026-10-30", "Homework: on a Monday morning it asks for Friday's, not the weekend's");
  check(missingDiaryDay([w("Maths", null, "2026-10-28")], [], "2026-10-28", 10) === null && missingDiaryDay([], [], "2026-10-28", 16) === null, "Homework: no nudge before the list was in use");
  check(missingDiaryDay(used, ["2026-10-27"], "2026-10-28", 10) === null, "Homework: a diary day with nothing set counts as added");
  const twins = pairUp([
    { id: "c1", kind: "classwork" as const, subject: "Mathematics", title: "3ABCD", due_date: null, given_date: "2026-10-22" },
    { id: "h1", kind: "homework" as const, subject: "Mathematics", title: "3 ABCD", due_date: "2026-10-26", given_date: "2026-10-22" },
    { id: "c2", kind: "classwork" as const, subject: "Mathematics", title: "2A - 2F", due_date: null, given_date: "2026-10-22" },
    { id: "h2", kind: "homework" as const, subject: "Mathematics", title: "2A-2E", due_date: null, given_date: "2026-10-22" },
    { id: "h3", kind: "homework" as const, subject: "Mathematics", title: "3ABCD", due_date: null, given_date: "2026-10-23" },
  ]);
  check(
    twins.map((r) => `${r.id}${r.twin ? `+${r.twin.id}` : ""}`).join() === "h1+c1,c2,h2,h3",
    `Homework: the same work as classwork and homework that day is one row; different work, or another day, stays apart (${twins.map((r) => r.id + (r.twin ? "+" + r.twin.id : "")).join()})`
  );
  // A typed diary PDF's own text, read by code (the layout of real school diaries; the content is made up).
  const typedPage = [
    "Subject Math", "Topic Profit and Loss", "Sub Topic Overheads", "CW 3ABCD", "Reinforcement 3ABCD", "Submission date 26-10-2026",
    "Period - 2", "Subject SPA", "Topic", "Sub Topic", "CW", "Reinforcement", "Submission date",
    "Period - 3", "Subject ART", "Topic Memory drawing", "Sub Topic Landscape", "CW Introduction", "Reinforcement Nil", "Submission date Nil",
    "Period - 4", "Subject ART", "Topic Memory drawing", "Sub Topic Landscape", "CW Introduction", "Reinforcement Nil", "Submission date Nil",
    "Period - 5", "Subject Geography 19th Oct", "Topic Lithosphere", "Sub Topic Interior of the earth", "CW CW 1,2", "Reinforcement Nil", "Submission date NA",
    "Period - 6", "Subject Computer", "Topic Introduction to Krita", "Sub Topic Saving and Opening a Project ,", "Closing Krita", "CW Practical", "Reinforcement NIl", "Submission date Nil",
    "Period - 7", "Subject History 8/9/26", "Topic Bhakti Movement", "Sub Topic Revision", "CW Nil", "Reinforcement Write answers in the NB", "Submission date 21st Oct",
    "Period - 8", "Subject Marathi", "Topic वाचनाचे वेड", "Sub Topic वाचनाचे वेड", "CW Nil", "Reinforcement Nil", "Submission date NA",
    "Additional Information", "16-10--2026", "FRIDAY 7F",
  ].join("\n\n");
  const typedDay = diaryFromText(typedPage);
  check(typedDay?.periods.length === 8 && typedDay.headerDate === "16-10--2026" && typedDay.weekday === "FRIDAY", `Homework: a typed diary's own text is read by code, with its date from the footer (${JSON.stringify(typedDay?.headerDate)})`);
  check(typedDay?.periods[5].subTopic === "Saving and Opening a Project , Closing Krita" && typedDay.periods[4].classwork === "CW 1,2" && typedDay.periods[1].topic === "", "Homework: values running onto the next line, a value starting with its label, and blank rows are kept as written");
  const typedEntries = entriesFrom([typedDay!], "7F_16th_Oct.pdf", "2026-10-28").map((e) => `${e.subject}:${e.kind}:${e.title}:${e.due_date ?? "none"}`);
  check(
    typedEntries.join(" | ") === "Mathematics:classwork:3ABCD:2026-10-26 | Mathematics:homework:3ABCD:2026-10-26 | Art:classwork:Introduction:none | Geography:classwork:CW 1,2:none | Computer Science:classwork:Practical:none | History:homework:Write answers in the NB:2026-10-21",
    `Homework: the typed diary becomes the right entries, the double Art period once (${typedEntries.join(" | ")})`
  );
  // Notices under "Additional Information": one per item, wrapped lines joined, the header's own date and weekday kept apart.
  const withNotes = diaryFromText(
    [
      typedPage.replace("Additional Information\n\n16-10--2026\n\nFRIDAY 7F", ""),
      "Additional Information",
      "1. Bring chart paper and glue on Friday",
      "2. Unit test of Maths (Ch 3) on 30-10-2026",
      "3. Wear the house T-shirt tomorrow for the",
      "sports day.",
      "Revise Ex 4.2 at home.",
      "22-10-2026 7F",
      "THURSDAY",
    ].join("\n")
  );
  check(
    JSON.stringify(withNotes?.notes) === JSON.stringify(["Bring chart paper and glue on Friday", "Unit test of Maths (Ch 3) on 30-10-2026", "Wear the house T-shirt tomorrow for the sports day.", "Revise Ex 4.2 at home."]) &&
      withNotes?.headerDate === "22-10-2026" && withNotes.weekday === "THURSDAY",
    `Homework: notices are read one per item, apart from the header (${JSON.stringify(withNotes?.notes)}, ${withNotes?.weekday})`
  );
  const notices = entriesFrom([withNotes!], "diary.pdf", "2026-10-28").filter((e) => e.kind === "note").map((e) => `${e.title.slice(0, 12)}:${e.due_date ?? "none"}`);
  check(
    notices.join(" | ") === "Bring chart :2026-10-23 | Unit test of:2026-10-30 | Wear the hou:2026-10-23 | Revise Ex 4.:none",
    `Homework: a notice is due on the day it names (Friday, a date, tomorrow), and "Ex 4.2" is not a date (${notices.join(" | ")})`
  );
  check(diaryFromText(typedPage)?.notes?.length === 0, "Homework: an empty Additional Information gives no notices");
  check(diaryFromText(typedPage.replace("Additional Information", "Additional Information\n\nNil"))?.notes?.length === 0, "Homework: \"Nil\" there is no notice");
  check(diaryFromText(typedPage.replace("Additional Information", "Additional Information\n\n="))?.notes?.length === 0, "Homework: a stray mark there is no notice");
  check(diaryFromText(typedPage.replace("Additional Information\n\n16-10--2026\n\nFRIDAY 7F", "Additional Information\n\n23-10-2026-Grade7\n\nFRIDAY"))?.notes?.length === 0, "Homework: the class written as Grade7 is no notice");
  check(diaryFromText(typedPage.replace("Additional Information\n\n16-10--2026\n\nFRIDAY 7F", "Additional Information\n\n=\n\n15-10-2026\n\nThursday 7F"))?.notes?.length === 0, "Homework: the header written under it is no notice");
  check(diaryFromText(typedPage.replace("Additional Information\n\n16-10--2026\n\nFRIDAY 7F", "Additional Information\n\n19-10-2026 7F\n\nMonday"))?.notes?.length === 0, "Homework: the date and class on one line are no notice");
  check(diaryFromText(`XYZ Public School Diary\n\n${typedPage}`)?.notes?.length === 0, "Homework: the school's name above the periods is no notice");
  check(diaryFromText("Q1. Find the profit.\nQ2. Find the loss.") === null && diaryFromPages([{ text: typedPage }, {}]) === null, "Homework: a page that isn't the typed diary, or a photo, goes to the AI");
  check(diaryFromPages([{ text: typedPage }, { text: typedPage }])?.map((d) => d.page).join(",") === "1,2", "Homework: each day of a typed diary PDF knows its page, so only that page is shown");
  check(normaliseSubject("FRENCH") === "French" && normaliseSubject("BIOLOGY") === "Biology" && normaliseSubject("SPA") === "SPA" && normaliseSubject("Enrichment program") === "Enrichment Program", "Homework: subject names in one spelling whatever their case");
  check(helpQuestion({ subject: "Maths", title: "Ex 4B, Q1 to 5", topic: "Integers", sub_topic: null }) === "Maths homework (Integers): Ex 4B, Q1 to 5", "Homework: Get help asks about the work as written");
  // The quality test set's grading (scripts/quality), without the AI.
  const facts = factChecks("**Ans:** Akbar became emperor in 1556, aged 13.", ["1556", "thirteen|13", "Bairam"], ["1605"]);
  check(facts.missing.join() === "Bairam" && facts.unwanted.length === 0, "Quality: missing must-have facts are found, and either spelling counts");
  check(factChecks("It was 1605.", [], ["1605"]).unwanted.join() === "1605", "Quality: a known wrong answer is caught");
  const judged = parseJudge('{"correct":2,"complete":2,"grounded":1,"notes":"adds an outside date"}');
  check(judged?.grounded === 1 && parseJudge('{"correct":3}') === null && parseJudge("no") === null, "Quality: the examiner's scores are read, out-of-range ones refused");
  check(scoreCase({ correct: 2, complete: 2, grounded: 2, notes: "" }, { missing: [], unwanted: [] }).score === 100, "Quality: a perfect answer scores 100 and passes");
  const capped = scoreCase({ correct: 2, complete: 2, grounded: 2, notes: "" }, { missing: ["1556"], unwanted: [] });
  check(!capped.pass && capped.score === 75, "Quality: a missing must-have fact fails the case even if the examiner liked it");
}

{
  // "Solve again" on a saved answer (owner, 13 Dec): it keeps how it was asked, and is asked afresh from that.
  const A = "00000000-0000-0000-0000-0000000000a1";
  const B = "00000000-0000-0000-0000-0000000000b2";
  const row = (patch: Partial<GeneratedDocumentRow>) =>
    ({ id: "x", student_id: "s", task_type: "solution", title: "Q", content: "", sources: [], created_at: "", request: null, ...patch }) as GeneratedDocumentRow;
  const req = { typedPrompt: "Explain photosynthesis", attachedText: "", documentIds: [A], language: "hi", part: false, photos: [] } as never;
  const kept = requestToKeep(req)!;
  const again = againOf(row({ request: kept }));
  check(again !== null && !again.solveAll && again.prompt === "Explain photosynthesis" && again.documentIds?.[0] === A && again.language === "hi", "Solve again: a typed question is asked again with its books and language");
  check(requestToKeep({ ...(req as object), photos: [{ data: "x", mimeType: "image/jpeg" }] } as never) === null, "Solve again: an answer made from photos keeps no request (the photos aren't kept)");
  check(againOf(row({ request: { ...kept, part: true } })) === null, "Solve again: a Solve all part isn't offered on its own");
  const combined = solveAllRequest([{ request: { ...kept, documentIds: [A, B], part: true }, sources: [] }, { request: null, sources: [{ document_id: B } as never] }]);
  const all = againOf(row({ title: "All exercise questions: History", request: combined }));
  check(all?.solveAll === true && all.documentIds.join() === `${A},${B}` && all.language === "hi", "Solve again: a combined Solve all is solved again on its books");
  // 13 Dec: answers saved before this keep no request; a Solve all is still known by its title, its books by its sources.
  const old = againOf(row({ title: "Solve every question of every exercise in the selected books, in order, to th...", sources: [{ document_id: A }, { document_id: B }, { document_id: A }] as never }));
  check(old?.solveAll === true && old.documentIds.join() === `${A},${B}` && old.language === null, "Solve again: an older Solve all answer is solved again on the books it cites");
  check(againOf(row({ title: "Explain photosynthesis" })) === null, "Solve again: an older answer that isn't a Solve all isn't offered (how it was asked isn't known)");
  check(againOf(row({ task_type: "paper_check", request: kept })) === null && againOf(row({ task_type: "study_pack", request: kept })) === null, "Solve again: paper checks and study packs aren't offered");
}

// 30 Dec, Report #17: lettered exercises (Q A.1, Q B.2 (a), Q D.) and dashed worksheet names are scored question by question.
{
  const labels = splitAnswerBlocks(["**Q A.1. In what way?**", "**Ans:** x (p. 1)", "**Q B.1 (a). Who?**", "**Ans:** y", "**Q D. Keeping the poem in mind**", "**Ans:** z", "**CW–1B Q1 (a). Start Point**", "**Ans:** w", "**Quality matters**", "b"].join("\n")).map((b) => b.label);
  check(labels.join("|") === "Q A.1.|Q B.1 (a)|Q D.|CW–1B Q1 (a)", "Review: lettered questions and dashed worksheet names are questions; a bold line starting Q-word is not");
}

// 30 Dec, Report #16: checks still running when the server's time is nearly up are dropped, so the answer is saved.
{
  const slow = new Promise<string>((resolve) => setTimeout(() => resolve("late"), 200));
  check((await byDeadline(slow, Date.now() + 20)) === null, "Deadline: work not done in time is dropped");
  check((await byDeadline(Promise.resolve("in time"), Date.now() + 1000)) === "in time", "Deadline: work done in time is kept");
  check((await byDeadline(Promise.resolve("x"), Date.now() - 1)) === null, "Deadline: nothing is waited for once the time is up");
  check((await byDeadline(Promise.resolve("no limit"), Infinity)) === "no limit", "Deadline: no deadline waits for the work");
  let threw = false;
  await byDeadline(Promise.reject(new Error("busy")), Date.now() + 1000).catch(() => (threw = true));
  check(threw, "Deadline: a failure in time is still reported");
  await byDeadline(new Promise((_, reject) => setTimeout(() => reject(new Error("late failure")), 50)), Date.now() + 5);
  await new Promise((resolve) => setTimeout(resolve, 80));
  check(true, "Deadline: a failure after the deadline is dropped (no unhandled rejection)");
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
