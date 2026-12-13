import { createAdminClient } from "@/lib/supabase/admin";
import { isUuid } from "@/lib/validate";
import type { GeneratedDocumentRow, Student } from "@/types/database";
import { libraryOwners } from "@/lib/library-owners";

/**
 * A saved answer, if it exists and belongs to this user (admins can open any). With `{ read: true }` (opening,
 * downloading) an answer from a shared library is found too, except a paper check; changing one (rename, delete, follow-ups) is the owner's.
 */
export async function findAnswer(id: string, user: Student, { read = false } = {}): Promise<GeneratedDocumentRow | null> {
  if (!isUuid(id)) return null;
  const admin = createAdminClient();
  const { data } = await admin.from("generated_documents").select("*").eq("id", id).maybeSingle();
  if (!data) return null;
  if (data.student_id === user.id || user.role === "admin") return data as GeneratedDocumentRow;
  // A shared library's paper checks stay private (owner, 13 Dec).
  if (read && data.task_type !== "paper_check" && (await libraryOwners(user.id)).includes(data.student_id)) return data as GeneratedDocumentRow;
  return null;
}
