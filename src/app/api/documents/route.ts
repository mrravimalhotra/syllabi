import { NextResponse } from "next/server";
import { authenticate } from "@/lib/api";
import { createAdminClient } from "@/lib/supabase/admin";
import { userMessage } from "@/lib/errors";
import { libraryOwners } from "@/lib/library-owners";

export async function GET() {
  const auth = await authenticate();
  if ("response" in auth) return auth.response;
  const student = auth.account;

  const admin = createAdminClient();
  // The account's own answers, then those of the libraries shared while testing (marked `shared`, read-only).
  const owners = await libraryOwners(student.id);
  const { data, error } = await admin
    .from("generated_documents")
    .select("id, student_id, title, task_type, created_at")
    .in("student_id", owners)
    // "Solve all" parts are kept for reuse but shown only as part of their whole answer.
    .is("part_of", null)
    .order("created_at", { ascending: false });

  if (error) return NextResponse.json({ error: userMessage(error, "documents GET") }, { status: 500 });
  // A shared library's paper checks stay private (owner, 13 Dec: share books and answers, not paper checks).
  const list = (data ?? [])
    .filter((d) => d.student_id === student.id || d.task_type !== "paper_check")
    .map(({ student_id, ...d }) => (student_id === student.id ? d : { ...d, shared: true }));
  return NextResponse.json({ documents: [...list.filter((d) => !("shared" in d)), ...list.filter((d) => "shared" in d)] });
}
