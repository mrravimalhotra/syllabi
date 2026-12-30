import { GoogleGenerativeAI, type Part } from "@google/generative-ai";
import type { CompletionRequest, CompletionResult, EmbeddingResult, LlmProviderAdapter } from "@/lib/llm/types";
import { withFreeKeyFirst } from "@/lib/llm/google-keys";
import { answerQualityFirst } from "@/lib/llm/quality";
import { withNetworkRetry, fetchOrThrowTransient } from "@/lib/llm/retry";
import { BlockedReplyError, DAILY_LIMIT } from "@/lib/errors";

// Long worksheets and 80-mark papers with answer keys need room; Flash models
// allow far more than this.
const DEFAULT_MAX_OUTPUT_TOKENS = 32_768;

// Google's free tier gives each model its own allowance, so when one model is
// out of requests for the day, or stays overloaded after retries, the other
// Flash model can still answer.
const FLASH = "gemini-flash-latest";
const FLASH_LITE = "gemini-flash-lite-latest";
const OUT_OF_CAPACITY = /\b(429|500|502|503|504)\b|RESOURCE_EXHAUSTED|overloaded|UNAVAILABLE/i;

/** The other free model to try, if this one can't serve the request. */
export function standInFor(model: string): string | null {
  if (model === FLASH_LITE) return FLASH;
  return model.startsWith("gemini-") ? FLASH_LITE : null;
}

// A model that just said "busy" or "daily limit used up" is skipped for a
// while, so people aren't made to wait for it again on every question. Kept
// per server instance; it only ever moves a request to the stand-in sooner.
const BUSY_PAUSE_MS = 60_000;
const DAILY_LIMIT_PAUSE_MS = 30 * 60_000;
const pausedUntil = new Map<string, number>();

function pauseModel(model: string, message: string) {
  pausedUntil.set(model, Date.now() + (DAILY_LIMIT.test(message) ? DAILY_LIMIT_PAUSE_MS : BUSY_PAUSE_MS));
}

const isPaused = (model: string) => (pausedUntil.get(model) ?? 0) > Date.now();

type GeminiModel = ReturnType<GoogleGenerativeAI["getGenerativeModel"]>;
type Grounding = { webSearchQueries?: string[]; searchEntryPoint?: { renderedContent?: string } };

/** The message parts: reference material first, then the question, then any pictures. */
function requestParts(req: CompletionRequest): Part[] {
  const parts: Part[] = [];
  if (req.context) parts.push({ text: `Reference material (RAG context):\n${req.context}` });
  parts.push({ text: req.prompt });
  for (const img of req.images ?? []) parts.push({ inlineData: { data: img.data, mimeType: img.mimeType } });
  return parts;
}

function requestBody(req: CompletionRequest) {
  const thinking = req.thinking && req.thinking > 0 ? req.thinking : 0;
  return {
    contents: [{ role: "user" as const, parts: requestParts(req) }],
    generationConfig: {
      temperature: req.temperature ?? 0.4,
      // The thinking counts against the output limit, so it gets its own room on top of the answer's.
      maxOutputTokens: (req.maxOutputTokens ?? DEFAULT_MAX_OUTPUT_TOKENS) + thinking,
      ...(req.jsonSchema ? { responseMimeType: "application/json", responseSchema: req.jsonSchema as never } : {}),
      // Not in this SDK's types yet; the API takes it as is.
      ...(thinking ? { thinkingConfig: { thinkingBudget: thinking } } : {}),
    },
  };
}

/** A model that doesn't take a thinking setting says so in a 400 reply. */
const THINKING_REJECTED = /\b400\b[\s\S]*thinking|thinking[\s\S]*\b400\b|thinking[_ ]?(config|budget)[\s\S]*(not supported|invalid|unknown)/i;

type Body = ReturnType<typeof requestBody>;

// A streamed call that goes silent (no reply and no error) would otherwise wait until the server is stopped at its
// time limit. Long enough for the model to think first (an 8,192-token budget takes well under a minute).
const FIRST_WORDS_TIMEOUT_MS = 90_000;
// Marking a paper from photos thinks longest before writing (first words after 45 s on a normal day, 191 s once
// under load): it waits longer before calling Gemini silent (owner, 28 Nov: "wait longer for paper checks").
const PAPER_CHECK_FIRST_WORDS_TIMEOUT_MS = 150_000;
// Once words are coming, a pause this long means the stream has stalled.
const STALL_TIMEOUT_MS = 60_000;
// The free key waits a third less for first words, since the paid key is ready behind it: a silent free model that was
// waited on for the full 90 s left too little of the server's 5 minutes for the paid answer to be checked and saved
// (Report #16, 30 Dec).
const FREE_KEY_WAIT_SHARE = 2 / 3;
const limit = (name: string, fallback: number) => Number(process.env[name]) || fallback;

/** A silent model counts as busy (the 503 wording), so the stand-in takes over and the model is paused for a while. */
class SilentModelError extends Error {
  constructor(seconds: number, started: boolean) {
    super(`503 UNAVAILABLE: no ${started ? "more words" : "reply"} from the model for ${seconds} s`);
  }
}

/**
 * One call to a model. With `req.onText` set, the answer is streamed: each
 * piece is passed on as it arrives, and the complete response is returned at
 * the end as usual. A second try after pieces were shown first says so
 * (`onRestart`), so the screen can start the draft over.
 */
function caller(req: CompletionRequest, body: Body, free = false) {
  let emitted = false;
  return async (model: GeminiModel) => {
    if (!req.onText) return quietCall(model, body);
    if (emitted) {
      req.onRestart?.();
      emitted = false;
    }
    // Silence is cut off: first while waiting for the reply, then between pieces.
    const controller = new AbortController();
    const firstWords = limit("GEMINI_FIRST_WORDS_TIMEOUT_MS", req.taskType === "paper_check" ? PAPER_CHECK_FIRST_WORDS_TIMEOUT_MS : FIRST_WORDS_TIMEOUT_MS);
    let silentFor = free ? Math.round(firstWords * FREE_KEY_WAIT_SHARE) : firstWords;
    let heard = false;
    let timer = setTimeout(() => controller.abort(), silentFor);
    let streamed: Awaited<ReturnType<GeminiModel["generateContentStream"]>> | undefined;
    try {
      streamed = await model.generateContentStream(body, { signal: controller.signal });
      // The library reads the stream twice (pieces and the whole reply); when the pieces fail, the whole reply
      // fails too, and nobody may be waiting for it any more.
      streamed.response.catch(() => {});
      for await (const chunk of streamed.stream) {
        clearTimeout(timer);
        heard = true;
        silentFor = limit("GEMINI_STALL_TIMEOUT_MS", STALL_TIMEOUT_MS);
        timer = setTimeout(() => controller.abort(), silentFor);
        let piece = "";
        try {
          piece = chunk.text();
        } catch {
          // A blocked or empty piece has no text; the final response explains why.
        }
        if (piece) {
          emitted = true;
          req.onText(piece);
        }
      }
      return { response: await streamed.response };
    } catch (err) {
      if (controller.signal.aborted) throw new SilentModelError(Math.round(silentFor / 1000), heard);
      throw err;
    } finally {
      clearTimeout(timer);
    }
  };
}

/** Busy or out of allowance, as opposed to a dropped connection or a bad request. */
const isCapacityProblem = (message: string) => DAILY_LIMIT.test(message) || OUT_OF_CAPACITY.test(message);

/** The call without search. A patient call waits and retries; otherwise a busy or limited reply fails at once so the caller can switch models. */
async function generatePlain(call: () => Promise<GenerateResult>, patient: boolean): Promise<GenerateResult> {
  if (patient) {
    // A silent model is not retried: four silent tries (90 s each) outlast the server's time limit and the answer never
    // comes (Report #14); the free backup answers instead. Everything else is retried as before.
    let silent: SilentModelError | null = null;
    try {
      return await withNetworkRetry(async () => {
        try {
          return await call();
        } catch (err) {
          if (!(err instanceof SilentModelError)) throw err;
          silent = err;
          throw new Error("the model went silent");
        }
      });
    } catch (err) {
      throw silent ?? err;
    }
  }
  try {
    return await call();
  } catch (err) {
    // Anything but busy (a dropped connection) is retried as usual.
    if (isCapacityProblem(err instanceof Error ? err.message : String(err))) throw err;
    return withNetworkRetry(call);
  }
}

// A call that isn't streamed gives no sign of life until it ends: one silent this long has hung.
const WHOLE_REPLY_TIMEOUT_MS = 150_000;

/** A call answered in one piece, given up on (as busy) when nothing has come back in time. */
async function quietCall(model: GeminiModel, body: Body) {
  const controller = new AbortController();
  const wait = limit("GEMINI_REPLY_TIMEOUT_MS", WHOLE_REPLY_TIMEOUT_MS);
  const timer = setTimeout(() => controller.abort(), wait);
  try {
    return await model.generateContent(body, { signal: controller.signal });
  } catch (err) {
    if (controller.signal.aborted) throw new SilentModelError(Math.round(wait / 1000), false);
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

type GenerateResult = Awaited<ReturnType<ReturnType<typeof caller>>>;

/** The answer's text; a blocked prompt or answer has none, so say plainly what happened instead of a technical error. */
function textOf(response: GenerateResult["response"]): string {
  try {
    return response.text();
  } catch (err) {
    const candidate = response.candidates?.[0];
    const reason = String(candidate?.finishReason ?? response.promptFeedback?.blockReason ?? "EMPTY");
    console.error("[google] no text in response", reason, response.promptFeedback, err);
    const partial = (candidate?.content?.parts ?? []).map((p) => ("text" in p && typeof p.text === "string" ? p.text : "")).join("");
    throw new BlockedReplyError(
      reason === "RECITATION"
        ? "The AI declined to copy this text word for word (it looks like published text)."
        : "The AI didn't answer this one (its safety filter or an empty reply). Try rephrasing the question or attaching a clearer photo.",
      reason,
      partial
    );
  }
}

/** What a finished call gives back: the text, the tokens used, and whether search was used or skipped. */
function toResult(model: string, response: GenerateResult["response"], searchSkipped: boolean): CompletionResult {
  const usage = response.usageMetadata as (NonNullable<GenerateResult["response"]["usageMetadata"]> & { thoughtsTokenCount?: number }) | undefined;
  const candidate = response.candidates?.[0];
  const grounding = candidate?.groundingMetadata as Grounding | undefined;
  const groundingUsed = Boolean(grounding?.webSearchQueries?.length);
  let text = textOf(response);
  const truncated = String(candidate?.finishReason) === "MAX_TOKENS";
  if (truncated) text += "\n\n---\n*This answer reached the length limit and stops here. Ask for the remaining questions separately.*";
  return {
    text,
    truncated,
    searchSuggestionsHtml: groundingUsed ? grounding?.searchEntryPoint?.renderedContent : undefined,
    provider: "google",
    model,
    usage: {
      inputTokens: usage?.promptTokenCount ?? 0,
      // The thinking is paid for like the answer, so it counts against the allowance too.
      outputTokens: (usage?.candidatesTokenCount ?? 0) + (usage?.thoughtsTokenCount ?? 0),
      totalTokens: usage?.totalTokenCount ?? 0,
    },
    usedSearchGrounding: groundingUsed,
    searchSkipped,
  };
}

/** One Gemini call; a model that refuses the thinking setting is asked again without it (the answer matters more). */
async function completeWith(req: CompletionRequest & { model: string }, patient = true): Promise<CompletionResult> {
  try {
    return await completeOnce(req, patient);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (!req.thinking || !THINKING_REJECTED.test(message)) throw err;
    console.warn(`[google] ${req.model} refused the thinking setting; asking without it`);
    req.onRestart?.();
    return completeOnce({ ...req, thinking: undefined }, patient);
  }
}

/** One Gemini call, with the free-tier key first when there is one (it never waits out a busy reply), then the paid key. */
function completeOnce(req: CompletionRequest & { model: string }, patient = true): Promise<CompletionResult> {
  return withFreeKeyFirst(
    req.model,
    async (key, free) => ({ ...(await completeWithKey(req, key, patient && !free, free)), ...(free ? { freeTier: true } : {}) }),
    () => req.onRestart?.()
  );
}

/** One Gemini call with the given model and key (search first when allowed, then without). With `patient` false, a busy or rate-limited reply fails at once instead of waiting and retrying. */
async function completeWithKey(req: CompletionRequest & { model: string }, key: string, patient: boolean, free = false): Promise<CompletionResult> {
  const genAI = new GoogleGenerativeAI(key);
  const modelWith = (search: boolean) =>
    genAI.getGenerativeModel({
      model: req.model,
      systemInstruction: req.systemInstructions,
      tools: (search ? [{ googleSearch: {} }] : undefined) as never,
    });
  const generate = caller(req, requestBody(req), free);

  // Google Search is a bonus, not a requirement: a key without search quota
  // (the free tier often has none) gets "429 quota exceeded" for searched
  // calls only. Then answer without search rather than fail the request.
  let searchSkipped = false;
  let result: GenerateResult | undefined;
  if (req.allowSearchGrounding) {
    try {
      result = await generate(modelWith(true));
    } catch (err) {
      // A silent model would be silent again without search: hand over to the stand-in at once.
      if (err instanceof SilentModelError) throw err;
      console.warn("[google] search-grounded call failed; answering without search:", err instanceof Error ? err.message : err);
      searchSkipped = true;
    }
  }
  result ??= await generatePlain(() => generate(modelWith(false)), patient);

  return toResult(req.model, result.response, searchSkipped);
}

/**
 * A direct call to the Gemini REST API (embeddings, speech), with the free-tier key first when there is one. The free
 * key is asked once; the paid key is retried through brief busy spells as before.
 */
export async function googlePost<T>(model: string, method: string, body: object, timeoutMs?: number): Promise<T> {
  return withFreeKeyFirst(model, async (key, free) => {
    const send = () =>
      fetchOrThrowTransient(`https://generativelanguage.googleapis.com/v1beta/models/${model}:${method}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": key },
        body: JSON.stringify(body),
        ...(timeoutMs ? { signal: AbortSignal.timeout(timeoutMs) } : {}),
      });
    const response = await (free ? send() : withNetworkRetry(send));
    if (!response.ok) throw new Error(`Gemini ${method} failed (${response.status}): ${(await response.text()).slice(0, 500)}`);
    return (await response.json()) as T;
  });
}

export const googleAdapter: LlmProviderAdapter = {
  async generateCompletion(req: CompletionRequest & { model: string }): Promise<CompletionResult> {
    // An answer is written by the model chosen for it: no lighter stand-in (it waits out a busy spell instead).
    const other = answerQualityFirst(req.taskType) ? null : standInFor(req.model);
    // Skip a model that was busy a moment ago and go straight to its stand-in.
    if (other && isPaused(req.model) && !isPaused(other)) {
      try {
        return { ...(await completeWith({ ...req, model: other })), standInFor: req.model };
      } catch (err) {
        console.warn(
          "[google] stand-in failed while the main model is paused; trying the main model",
          err instanceof Error ? err.message : err
        );
        req.onRestart?.();
        return completeWith(req);
      }
    }
    try {
      // With a stand-in available, don't wait out a busy reply: switch at once.
      return await completeWith(req, !other);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (!other || err instanceof BlockedReplyError || !isCapacityProblem(message)) throw err;
      pauseModel(req.model, message);
      req.onRestart?.();
      console.warn(
        `[google] ${req.model} can't answer now (${DAILY_LIMIT.test(message) ? "daily allowance used up" : "busy"}); using ${other}`
      );
      try {
        return { ...(await completeWith({ ...req, model: other })), standInFor: req.model };
      } catch (second) {
        // Report the first model's problem: it names the setting the admin chose.
        console.error("[google] stand-in model failed too", second);
        throw err;
      }
    }
  },

  async embed(text: string, model: string): Promise<EmbeddingResult> {
    // Called directly against the REST API rather than through the SDK: the
    // installed @google/generative-ai SDK's embedContent() type doesn't expose
    // outputDimensionality, but gemini-embedding-001 defaults to 3072 dimensions
    // otherwise — this pins it to 768, matching chunks.embedding's vector(768).
    const data = await googlePost<{ embedding: { values: number[] } }>(model, "embedContent", {
      content: { parts: [{ text }] },
      outputDimensionality: 768,
    });

    // The embeddings API doesn't return token usage; approximate for quota purposes.
    const approxTokens = Math.ceil(text.length / 4);

    return {
      embedding: data.embedding.values,
      provider: "google",
      model,
      usage: { inputTokens: approxTokens, outputTokens: 0, totalTokens: approxTokens },
    };
  },
};

// Gemini's batch endpoint takes at most 100 texts per request.
const EMBED_BATCH_SIZE = 100;

/**
 * Embeds many texts with as few requests as possible (one per 100 texts), in
 * input order. Used to index a page's chunks and to search for each question
 * of a multi-question worksheet separately.
 */
export async function googleEmbedMany(texts: string[], model: string): Promise<EmbeddingResult[]> {
  const results: EmbeddingResult[] = [];
  for (let start = 0; start < texts.length; start += EMBED_BATCH_SIZE) {
    const batch = texts.slice(start, start + EMBED_BATCH_SIZE);
    const data = await googlePost<{ embeddings: { values: number[] }[] }>(model, "batchEmbedContents", {
      requests: batch.map((text) => ({
        model: `models/${model}`,
        content: { parts: [{ text }] },
        outputDimensionality: 768,
      })),
    });
    if (data.embeddings?.length !== batch.length) {
      throw new Error(`Gemini batchEmbedContents returned ${data.embeddings?.length ?? 0} embeddings for ${batch.length} texts`);
    }
    data.embeddings.forEach((e, i) => {
      // The embeddings API doesn't return token usage; approximate for quota purposes.
      const approxTokens = Math.ceil(batch[i].length / 4);
      results.push({
        embedding: e.values,
        provider: "google",
        model,
        usage: { inputTokens: approxTokens, outputTokens: 0, totalTokens: approxTokens },
      });
    });
  }
  return results;
}
