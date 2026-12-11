import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database-app";

type Contact = { user_id: string | null; phone: string | null };
type Profile = Pick<
  Database["public"]["Tables"]["profiles"]["Row"],
  "id" | "role" | "is_active" | "phone_preference_set" | "phone"
>;

/** Leave the original intake intact. An explicit null means email only. */
export async function claimantContacts<T extends Contact>(
  client: SupabaseClient<Database>,
  rows: readonly T[],
) {
  const ids = [...new Set(rows.flatMap((row) => row.user_id ? [row.user_id] : []))];
  const profiles = new Map<string, Profile>();
  // Bound the length of the PostgREST filter even on a large staff queue.
  for (let i = 0; i < ids.length; i += 80) {
    const { data, error } = await client
      .from("profiles")
      .select("id, role, is_active, phone_preference_set, phone")
      .in("id", ids.slice(i, i + 80));
    if (error || !data) throw new Error("Unable to verify homeowner contact preferences.");
    for (const profile of data) profiles.set(profile.id, profile);
  }

  return rows.map((row) => {
    const profile = row.user_id ? profiles.get(row.user_id) : undefined;
    const homeowner = profile?.role === "customer" ? profile : null;
    return {
      ...row,
      phone: homeowner?.phone_preference_set ? homeowner.phone : row.user_id && !homeowner ? null : row.phone,
      emailOnly: Boolean(homeowner?.phone_preference_set && homeowner.phone === null),
      portalActive: Boolean(homeowner?.is_active),
    };
  });
}
