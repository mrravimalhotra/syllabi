import { createAdminClient } from "@/lib/supabase/admin";

// Shared libraries while Syllabi is in testing (owner, 6 Dec; table shared_libraries, migration 44): an account listed
// there lends its books and saved answers, read-only, to every other account. Removing the row ends the sharing.

const CACHE_MS = 60_000;
let cache: { at: number; owners: string[] } | null = null;

/** The accounts whose libraries are shared with everyone (cached for a minute; none when the table can't be read). */
async function sharedOwners(): Promise<string[]> {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.owners;
  const { data, error } = await createAdminClient().from("shared_libraries").select("owner_id");
  if (error) {
    console.error("[shared libraries]", error.message);
    return cache?.owners ?? [];
  }
  cache = { at: Date.now(), owners: ((data ?? []) as { owner_id: string }[]).map((r) => r.owner_id) };
  return cache.owners;
}

/** Whose books and saved answers this account can read: its own first, then every shared library. */
export async function libraryOwners(accountId: string): Promise<string[]> {
  return [accountId, ...(await sharedOwners()).filter((id) => id !== accountId)];
}
