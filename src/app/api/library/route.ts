import { NextResponse } from "next/server";
import { apiError, authenticate, errorResponse } from "@/lib/api";
import { createAdminClient } from "@/lib/supabase/admin";
import { bookScans, pageProgress } from "@/lib/ingestion/jobs";
import { QuotaExceededError, checkQuota } from "@/lib/quota";
import { SOURCE_TYPES, type SourceType } from "@/types/database";
import { cleanText } from "@/lib/validate";
import { libraryOwners } from "@/lib/library-owners";

// Most books one account can hold: far more than a family needs, but stops a
// loop or a mistake from filling the database with empty books.
const MAX_BOOKS = 300;

/**
 * Lists the caller's own books, with how far each has been read, then the books shared with every
 * account while testing (marked `shared`: they can be used but not changed). The book
 * pickers don't show progress, so they ask for ?progress=0 and skip that work.
 */
export async function GET(request: Request) {
  const auth = await authenticate();
  if ("response" in auth) return auth.response;
  const user = auth.account;

  const withProgress = new URL(request.url).searchParams.get("progress") !== "0";
  try {
    // The list and the reading progress are independent: ask for both at once.
    const owners = await libraryOwners(user.id);
    const [{ data, error }, progress] = await Promise.all([
      createAdminClient()
        .from("documents")
        .select("id, owner_id, title, subject, grade, chapter, source_type, status, created_at")
        .in("owner_id", owners)
        .order("created_at", { ascending: false })
        .limit(MAX_BOOKS),
      withProgress ? pageProgress(user.id) : Promise.resolve({} as Awaited<ReturnType<typeof pageProgress>>),
    ]);
    if (error) throw error;
    // The scan score is a nice-to-have: if it can't be worked out the books still list.
    let scans: Awaited<ReturnType<typeof bookScans>> = {};
    if (withProgress) {
      scans = await bookScans(user.id, progress).catch((err) => {
        console.error("[library GET] scan scores", err);
        return {};
      });
    }
    // Own books first; a shared one is listed only once it is ready to use.
    const own = data.filter((d) => d.owner_id === user.id);
    const shared = data.filter((d) => d.owner_id !== user.id && d.status === "ready");
    return NextResponse.json({
      documents: [
        ...own.map((d) => ({ ...withoutOwner(d), pages: progress[d.id] ?? null, scan: d.status === "ready" ? (scans[d.id] ?? null) : null })),
        ...shared.map((d) => ({ ...withoutOwner(d), pages: null, scan: null, shared: true })),
      ],
    });
  } catch (err) {
    return errorResponse(err, "library GET", "Couldn't load your books. Reload the page to try again.");
  }
}

/** A book row without whose account it is (the list doesn't say whose library a shared book is from). */
function withoutOwner<T extends { owner_id: string }>(row: T): Omit<T, "owner_id"> {
  const copy: Partial<T> = { ...row };
  delete copy.owner_id;
  return copy as Omit<T, "owner_id">;
}

interface CreateBody {
  title?: unknown;
  subject?: unknown;
  grade?: unknown;
  chapter?: unknown;
  sourceType?: unknown;
  /** The uploader confirms they own this copy and will use it only for their own child's or students' study. */
  rightsConfirmed?: unknown;
}

/**
 * Creates one of the caller's books and returns its id. The browser then sends
 * its pages to POST /api/library/[id]/pages, which are read in the background.
 * Creating the book first means a retried page can never start a second copy.
 */
export async function POST(request: Request) {
  const auth = await authenticate();
  if ("response" in auth) return auth.response;
  const user = auth.account;

  const body = (await request.json().catch(() => null)) as CreateBody | null;
  if (body === null) return apiError(400, "The book details couldn't be read. Check your connection and try again.");

  const title = cleanText(body.title, 200);
  if (!title) return apiError(400, "Type a title for the book, then try again.");
  if (typeof body.sourceType !== "string" || !SOURCE_TYPES.includes(body.sourceType as SourceType)) {
    return apiError(400, "Choose what kind of material this is (Textbook, Exercise, Past paper or Notes).");
  }
  if (body.rightsConfirmed !== true) {
    return apiError(400, "Tick the box that says you own this copy and will use it only for your own child's or students' study.");
  }

  try {
    // Reading pages costs tokens, so a book can't be started once the allowance is used up.
    const quota = await checkQuota(user.id);
    if (quota.overQuota) return errorResponse(new QuotaExceededError(quota), "library POST quota");

    const admin = createAdminClient();
    const { count, error: countError } = await admin.from("documents").select("id", { count: "exact", head: true }).eq("owner_id", user.id);
    if (countError) throw countError;
    if ((count ?? 0) >= MAX_BOOKS) {
      return apiError(400, `You have ${MAX_BOOKS} books, which is the most one account can hold. Delete books you no longer need, then try again.`);
    }

    const { data, error } = await admin
      .from("documents")
      .insert({
        title,
        owner_id: user.id,
        subject: cleanText(body.subject, 100),
        grade: cleanText(body.grade, 50),
        chapter: cleanText(body.chapter, 150),
        rights_confirmed_at: new Date().toISOString(),
        source_type: body.sourceType,
        status: "processing",
      })
      .select("id")
      .single();
    if (error || !data) throw error ?? new Error("The book row was not returned");
    return NextResponse.json({ documentId: data.id });
  } catch (err) {
    return errorResponse(err, "library POST", "Couldn't start the upload. Try again in a moment.");
  }
}
