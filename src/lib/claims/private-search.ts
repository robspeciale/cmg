import "server-only";

import { createCipheriv, createDecipheriv, hkdfSync, randomBytes, randomUUID } from "node:crypto";
import { cookies } from "next/headers";
import { isUuid } from "@/lib/admin/paging";
import { createClient } from "@/lib/supabase/server";
import { sanitiseSearch } from "./search";

const NAME = "cmg_claim_search";
const LIFETIME_SECONDS = 600;

// The signed-in user's verified token supplies a short-lived secret. Signing
// out, changing accounts or rotating that token invalidates the saved search.
async function searchKey(userId: string) {
  const client = await createClient();
  const { data, error } = await client.auth.getClaims();
  if (error || !data || data.claims.sub !== userId || data.claims.aal !== "aal2") {
    throw new Error("Unable to verify staff session.");
  }
  return hkdfSync("sha256", data.signature, userId, "cmg:claim-search:v1", 32);
}

export async function writeClaimSearch(userId: string, raw: string): Promise<string> {
  const term = sanitiseSearch(raw);
  const jar = await cookies();
  const options = {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict" as const,
    path: "/admin/claims",
  };
  if (!term) {
    jar.set(NAME, "", { ...options, maxAge: 0 });
    return "";
  }
  const key = await searchKey(userId);
  const marker = randomUUID();
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(marker));
  const payload = JSON.stringify({ term, expires: Date.now() + LIFETIME_SECONDS * 1000 });
  const encrypted = Buffer.concat([cipher.update(payload, "utf8"), cipher.final()]);
  const value = Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString("base64url");
  jar.set(NAME, value, { ...options, maxAge: LIFETIME_SECONDS });
  return marker;
}

export async function readClaimSearch(userId: string, marker: string | undefined) {
  if (!isUuid(marker)) return null;
  const cookie = (await cookies()).get(NAME)?.value;
  if (!cookie) return null;
  const key = await searchKey(userId);
  const data = Buffer.from(cookie, "base64url");
  if (data.length <= 28) return null;
  const decipher = createDecipheriv("aes-256-gcm", key, data.subarray(0, 12));
  decipher.setAAD(Buffer.from(marker));
  decipher.setAuthTag(data.subarray(12, 28));
  try {
    const plain = Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]);
    const { term, expires } = JSON.parse(plain.toString("utf8"));
    return expires > Date.now() ? sanitiseSearch(term) : null;
  } catch {
    // Another search, a changed session or a modified cookie cannot be opened.
    return null;
  }
}
