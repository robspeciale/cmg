import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database-app";
import { hashInviteToken, inviteUrl, isWellFormedInviteToken } from "@/lib/auth/invite-token";
import { STATUS_LABEL, isClaimStatus } from "@/lib/claims/status";
import type { ClaimedRow } from "./delivery";

// Re-read the source of time-sensitive messages after acquiring the lease.
// Query errors are retryable. An obsolete message must never be retried.
export async function currentMessage(
  admin: SupabaseClient<Database>,
  row: ClaimedRow,
  now = Date.now(),
): Promise<ClaimedRow | null> {
  if (!["invite", "claim_status_update", "partner_status_update"].includes(row.template)) return row;
  const payload = row.payload;
  if (!payload || typeof payload !== "object") return null;

  if (row.template === "invite") {
    if (!("inviteUrl" in payload) || typeof payload.inviteUrl !== "string") return null;
    const parsed = URL.parse(payload.inviteUrl);
    const token = parsed?.pathname.match(/^\/invite\/([^/]+)$/)?.[1];
    if (!token || !isWellFormedInviteToken(token)) return null;
    const { data, error } = await admin.from("invites")
      .select("expires_at, accepted_at, email")
      .eq("token_hash", hashInviteToken(token)).maybeSingle();
    if (error) throw new Error("Invitation check failed.");
    if (!data || data.accepted_at || !(Date.parse(data.expires_at) > now)
        || data.email.toLowerCase() !== row.recipient_email.toLowerCase()) return null;
    // Only the token survives from the queued URL. Use the current site origin.
    return { ...row, payload: { ...payload, inviteUrl: inviteUrl(token), expiresAt: data.expires_at } };
  }

  if (!("claimRef" in payload) || typeof payload.claimRef !== "string" || !("statusLabel" in payload)) return null;
  // Check status and recipient together. A correction must not redirect a
  // previously queued message to a different person or company.
  const recipient = row.recipient_email.trim().toLowerCase();
  if (!recipient) return null;
  if (row.template === "partner_status_update") {
    const { data, error } = await admin.from("claims")
      .select("status, partner:partner_companies!claims_partner_company_id_fkey(name, status, contact_email)")
      .eq("claim_ref", payload.claimRef).maybeSingle();
    if (error) throw new Error("Partner status check failed.");
    if (!data || !isClaimStatus(data.status) || STATUS_LABEL[data.status] !== payload.statusLabel) return null;
    const partner = data.partner;
    return partner?.status === "active" && partner.contact_email?.trim().toLowerCase() === recipient &&
      "companyName" in payload && partner.name === payload.companyName ? row : null;
  }

  // Both the intake acceptance RPC and later status changes address the primary claimant.
  const { data, error } = await admin.from("claims")
    .select("status, claimants!claimants_claim_id_fkey(email)")
    .eq("claim_ref", payload.claimRef).eq("claimants.is_primary", true).maybeSingle();
  if (error) throw new Error("Claim status check failed.");
  if (!data || !isClaimStatus(data.status) || STATUS_LABEL[data.status] !== payload.statusLabel) return null;
  return data.claimants.length === 1 && data.claimants[0].email.trim().toLowerCase() === recipient ? row : null;
}
