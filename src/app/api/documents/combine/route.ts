import { combinedConfidence } from "@/lib/generation/confidence";
import { NextResponse } from "next/server";
import { apiError, authenticate, errorResponse } from "@/lib/api";
import { savedAnswerResponse } from "@/lib/generation/handler";
import { isNoQuestions } from "@/lib/generation/solve-parts";
import { createAdminClient } from "@/lib/supabase/admin";
import { cleanText, isUuid } from "@/lib/validate";
import type { GeneratedDocumentRow } from "@/types/database";
import { libraryOwners } from "@/lib/library-owners";
import { solveAllRequest } from "@/lib/generation/again";

const MAX_PARTS = 60;

/**
 * Puts the answers of "Solve all exercise questions", made one part at a time, together as one saved answer:
 * each part under its own heading, in order, with their sources and checks. The parts themselves are then removed
 * from My Documents (parts with no questions are simply dropped). Body: { title, parts: [{ id, label }] }.
 */
export async function POST(request: Request) {
  const auth = await authenticate();
  if ("response" in auth) return auth.response;
  const body = (await request.json().catch(() => null)) as { title?: unknown; parts?: unknown; extra?: unknown } | null;
  const asked = (Array.isArray(body?.parts) ? body.parts : [])
    .map((p) => p as { id?: unknown; label?: unknown })
    .filter((p): p is { id: string; label: unknown } => typeof p.id === "string" && isUuid(p.id))
    .slice(0, MAX_PARTS)
    .map((p) => ({ id: p.id, label: cleanText(p.label, 200) ?? "Part" }));
  if (asked.length === 0) return apiError(400, "There is nothing to put together yet.");
  try {
    const admin = createAdminClient();
    const { data, error } = await admin.from("generated_documents").select("*").in("student_id", await libraryOwners(auth.account.id)).in("id", asked.map((p) => p.id));
    if (error) throw error;
    const rows = new Map(((data ?? []) as GeneratedDocumentRow[]).map((r) => [r.id, r]));
    const parts = asked.flatMap((p) => (rows.has(p.id) ? [{ label: p.label, row: rows.get(p.id)! }] : []));
    const answered = parts.filter((p) => !isNoQuestions(p.row.content ?? ""));
    if (answered.length === 0) return apiError(400, "No questions were found on the pages of the chosen books.");

    const seen = new Set<string>();
    const sources = answered.flatMap((p) => p.row.sources ?? []).filter((s) => !seen.has(s.id) && Boolean(seen.add(s.id)));
    const content = answered.map((p) => `## ${p.label}\n\n${(p.row.content ?? "").trim()}`).join("\n\n---\n\n");
    // Every question keeps its own numbers; the whole answer's are their average (older parts: the least sure part's).
    const confidence = combinedConfidence(answered.map((p) => ({ label: p.label, confidence: p.row.confidence })), content);
    const { data: saved, error: saveError } = await admin
      .from("generated_documents")
      .insert({
        student_id: auth.account.id,
        task_type: "solution",
        title: cleanText(body?.title, 200) ?? "All exercise questions",
        content,
        sources,
        used_search_grounding: answered.some((p) => p.row.used_search_grounding),
        search_suggestions_html: answered.map((p) => p.row.search_suggestions_html).find(Boolean) ?? null,
        checks: answered.flatMap((p) => (p.row.checks ?? []).map((c) => (c.ok ? c : { ...c, message: `${p.label}: ${c.message}` }))),
        confidence,
        // Its books and language, for "Solve again".
        request: { ...solveAllRequest(parts.map((p) => p.row)), extra: cleanText(body?.extra, 2000) ?? "" },
      })
      .select("*")
      .single();
    if (saveError) throw saveError;
    // The parts are kept as the book's answer key (reused by the next "Solve all"), hidden from My Documents as part
    // of the whole answer; deleting the whole answer deletes them too.
    const { error: linkError } = await admin.from("generated_documents").update({ part_of: saved.id }).eq("student_id", auth.account.id).in("id", parts.map((p) => p.row.id));
    if (linkError) console.error("[combine] linking the parts", linkError.message);
    return NextResponse.json(await savedAnswerResponse(saved as GeneratedDocumentRow, false));
  } catch (err) {
    return errorResponse(err, "documents combine", "Couldn't put the answers together. They are each saved in My Documents. Try again in a moment.");
  }
}
