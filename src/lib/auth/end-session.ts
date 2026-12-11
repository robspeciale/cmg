import "server-only";
import type { createClient } from "@/lib/supabase/server";

type Client = Awaited<ReturnType<typeof createClient>>;

/** Only an acknowledged global sign-out may produce the success audit or notice. */
export async function endSession(client: Client): Promise<boolean> {
  try {
    const { error } = await client.auth.signOut({ scope: "global" });
    if (!error) return true;
  } catch {
    // A transport error leaves the result uncertain. Never log the session.
  }
  console.error("[auth] global sign-out could not be confirmed");
  return false;
}
