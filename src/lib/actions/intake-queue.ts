"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { writeAudit } from "@/lib/audit";
import { requireStaff } from "@/lib/authz";
import { claimCapabilities } from "@/lib/claims/capabilities";
import { portalUrl } from "@/lib/claims/notify";
import { recordTransition } from "@/lib/claims/record-transition";
import { isClaimStatus } from "@/lib/claims/status";
import { clientIpFromHeaders, inetOrNull } from "@/lib/rate-limit";
import { isSurfaceOpen } from "@/lib/site-mode";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { FEE_PERCENT_DEFAULT } from "@/lib/settings/config";
import { dispatchOutbox } from "@/lib/email/outbox";
import { readSigners, signerFields } from "./intake-signers";
import { inviteIntakeClaimants } from "./intake-invites";
import { readIntakePolicyDetails } from "./intake-policy";
import {
  GENERIC_ERROR,
  submittedValues,
  type FormState,
} from "./types";

/**
 * What `AcceptForm` re-seeds after a refusal — every uncontrolled control on the
 * form, because React's post-action reset returns each of them to its mount-time
 * value otherwise.
 *
 * `partnerChoice` is not here because it is submitted from a hidden field driven
 * by client state, not from the radios. It was left out for a different and
 * wrong reason: a controlled radio was believed to survive the reset. It does
 * not — React clears `.checked` and, since the state has not changed, never
 * re-renders to restore it — so after the routine "Pick the referring company."
 * refusal the chip still read Existing while the field had vanished from the
 * submission, and this action reads an absent `partnerChoice` as "none". The
 * intake would have been accepted with no partner attached and nothing said.
 */
const ACCEPT_FIELDS = [
  ...signerFields,
  "adjusterId",
  "partnerCompanyId",
  "newPartnerName",
  "carrier",
  "policyNumber",
  "carrierTenure",
  "lorContractType",
  "note",
  "replacePortalReferral",
] as const;

const NOT_IN_QUEUE =
  "That intake is no longer in the queue — someone may have already worked it.";

const NOT_YOURS =
  "Accepting an intake assigns it and advances it, which is the owner's move. An unassigned claim has no adjuster to act on it.";

type QueueClaim = {
  id: string;
  claim_ref: string;
  status: string;
  assigned_adjuster_id: string | null;
  referrer_name: string | null;
  referrer_email: string | null;
  /** Null on a partner referral, which is how this action knows to ask for the
   *  policy side. Read from the row rather than inferred from the submission:
   *  the presence of a form field is a client's choice, and the requirement is
   *  a fact about the claim. */
  carrier: string | null;
  /** Set on a queued claim only by `/partner/refer`, so it is attribution the
   *  referring firm's reps already rely on, not a triage suggestion. */
  partner_company_id: string | null;
};

async function loadQueuedClaim(
  claimId: string,
): Promise<{ claim: QueueClaim } | { error: FormState }> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(claimId)) {
    return { error: { status: "error", message: NOT_IN_QUEUE } };
  }

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("claims")
    .select(
      "id, claim_ref, status, assigned_adjuster_id, referrer_name, referrer_email, carrier, partner_company_id",
    )
    .eq("id", claimId)
    .maybeSingle();

  if (error || !data) return { error: { status: "error", message: NOT_IN_QUEUE } };
  if (data.status !== "new_intake") {
    return { error: { status: "error", message: NOT_IN_QUEUE } };
  }

  return { claim: data };
}

// Acceptance, signer corrections, status mail and fees commit in one RPC.
// Failures after that point must not invite staff to submit the intake again.
export async function acceptIntake(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const session = await requireStaff("/admin");
  const claimId = String(formData.get("claimId") ?? "").trim();
  const adjusterId = String(formData.get("adjusterId") ?? "").trim();
  const partnerChoice = String(formData.get("partnerChoice") ?? "none");
  const partnerCompanyId = String(formData.get("partnerCompanyId") ?? "").trim();
  const newPartnerName = String(formData.get("newPartnerName") ?? "").trim();
  const note = String(formData.get("note") ?? "").trim() || null;
  const typed = submittedValues(formData, ACCEPT_FIELDS);

  const loaded = await loadQueuedClaim(claimId);
  if ("error" in loaded) return { ...loaded.error, values: typed };
  const { claim } = loaded;

  const can = claimCapabilities(
    { userId: session.userId, role: session.role },
    { assignedAdjusterId: claim.assigned_adjuster_id },
  );

  if (!can.canManage) return { status: "error", message: NOT_YOURS, values: typed };

  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(adjusterId)) {
    return {
      status: "error",
      fieldErrors: { adjusterId: "Choose the adjuster who will carry this claim." },
      message: "Check the highlighted field and accept again.",
      values: typed,
    };
  }

  // A partner referral still requires confirmation when staff saved a policy earlier.
  const policyDetails = claim.partner_company_id || claim.carrier === null
    ? readIntakePolicyDetails(formData) : null;
  if (policyDetails && "fieldErrors" in policyDetails) {
    const marked = Object.keys(policyDetails.fieldErrors).length;
    return {
      status: "error",
      fieldErrors: policyDetails.fieldErrors,
      message: `Check the highlighted ${marked === 1 ? "field" : "fields"} and accept again.`,
      values: typed,
    };
  }

  const supabase = await createClient();

  // ── 1. Partner company ────────────────────────────────────────────────
  if (partnerChoice === "existing") {
    if (!partnerCompanyId) {
      return {
        status: "error",
        fieldErrors: { partnerCompanyId: "Pick the referring company." },
        message: "Check the highlighted field and accept again.",
        values: typed,
      };
    }
  } else if (partnerChoice === "new") {
    if (newPartnerName.length === 0) {
      return {
        status: "error",
        fieldErrors: { newPartnerName: "Name the referring company." },
        message: "Check the highlighted field and accept again.",
        values: typed,
      };
    }
  }

  /* A partner-portal referral is already attributed. `accept_intake_transaction`
     writes whatever attribution it is given — `none` nulls the column and `new`
     mints a company and moves the claim to it — so a form that defaulted to
     "Create" (as this one did) or a stale client took the claim off the
     referring firm's portal without anyone choosing that. Anything other than
     keeping that company now needs the explicit confirmation box. */
  const keepsPortalReferral =
    partnerChoice === "existing" && partnerCompanyId === claim.partner_company_id;
  if (
    claim.partner_company_id !== null &&
    !keepsPortalReferral &&
    formData.get("replacePortalReferral") !== "yes"
  ) {
    return {
      status: "error",
      fieldErrors: {
        replacePortalReferral:
          "Confirm that you are replacing the partner-portal referral.",
      },
      message:
        "This claim came in through the partner portal. Keep the referring company, or confirm the change and accept again.",
      values: typed,
    };
  }

  // ── 2. Assignment ─────────────────────────────────────────────────────
  const ip = inetOrNull(clientIpFromHeaders(await headers()));
  const review = claim.partner_company_id ? readSigners(formData) : null;
  if (review && Object.keys(review.fieldErrors).length > 0) {
    return { status: "error", message: "Check every policyholder before accepting this referral.",
      fieldErrors: review.fieldErrors, values: typed };
  }
  const args = {
    p_claim_id: claimId,
    p_adjuster_id: adjusterId,
    p_partner_choice: partnerChoice,
    p_partner_company_id: partnerChoice === "existing" ? partnerCompanyId : null,
    p_new_partner_name: partnerChoice === "new" ? newPartnerName : null,
    p_carrier: policyDetails && !("fieldErrors" in policyDetails) ? policyDetails.carrier : null,
    p_policy_number:
      policyDetails && !("fieldErrors" in policyDetails) ? policyDetails.policyNumber : null,
    p_carrier_tenure:
      policyDetails && !("fieldErrors" in policyDetails) ? policyDetails.carrierTenure : null,
    p_lor_contract_type:
      policyDetails && !("fieldErrors" in policyDetails) ? policyDetails.lorContractType : null,
    p_note: note,
    p_ip: ip,
    /* Derived from NEXT_PUBLIC_SITE_URL rather than baked into the function,
       which used to queue the production portal link from every environment. */
    p_portal_url: portalUrl(),
    /* CMG's standard fee. The function prefers the referring vendor's own rate
       and falls back to this, so a claim never reaches the LOR with no rate on
       it. An existing financials row is left alone. */
    p_default_fee_percent: FEE_PERCENT_DEFAULT,
  };
  const { data: accepted, error: assignError } = review
    ? await supabase.rpc("accept_reviewed_intake", { ...args, p_signers: review.signers })
    : await supabase.rpc("accept_intake_transaction", args);

  if (assignError) {
    if (assignError.code === "42501") {
      return { status: "error", message: NOT_YOURS, values: typed };
    }
    if (assignError.code === "22023" || assignError.code === "55000") {
      return { status: "error", values: typed, message: assignError.message === "invite role conflict"
        ? "A signer’s email belongs to another type of account. Verify a separate address with that signer."
        : "Check the policyholders and any invitations already in progress before accepting." };
    }
    if (assignError.code === "23514") {
      return {
        status: "error",
        fieldErrors: { adjusterId: "That is not an active adjuster." },
        message: "Check the highlighted field and accept again.",
        values: typed,
      };
    }
    if (assignError.code === "P0002") {
      return { status: "error", message: NOT_IN_QUEUE, values: typed };
    }
    console.error("[intake] atomic acceptance failed", assignError.code);
    return { status: "error", message: GENERIC_ERROR, values: typed };
  }

  const warnings: string[] = [];
  if (accepted && typeof accepted === "object" && !Array.isArray(accepted)
      && typeof accepted.status_outbox_id === "string") {
    try {
      await dispatchOutbox(createAdminClient(), [accepted.status_outbox_id]);
    } catch {
      warnings.push("The status message is queued. Check email delivery in Settings.");
    }
  }

  // ── 5. Invites ────────────────────────────────────────────────────────
  /* `/invite` is a `/invite/:token` link and nothing else, so — same rule as
     `issueClaimantInvite` — it is issued only while that surface is open.
     `staff` mode opens `/admin` but not `/invite`: minting one anyway would
     burn a single-use, one-way-hashed token on a link that redirects to
     `/platform-disabled`, and `deliverableTemplates()` already refuses to
     put the `invite` template on the wire, so the outbox row would sit
     `pending` forever. Skipping the step — rather than calling it and
     discarding the result — is what keeps every claimant free of a
     wasted token, so the desk can invite them for real once the portal
     opens. */
  const inviteSurfaceOpen = isSurfaceOpen("/invite");
  let invited = { issued: 0, queued: 0, unqueued: 0, failed: 0 };
  if (inviteSurfaceOpen) {
    try {
      invited = await inviteIntakeClaimants(claimId, claim.claim_ref, session.userId, ip);
    } catch {
      warnings.push("Could not confirm every invitation. Check pending links on the Claimants tab before resending.");
    }
  }
  if (invited.failed > 0) {
    warnings.push(
      `${invited.failed} portal invitation${invited.failed === 1 ? "" : "s"} could not be sent. Resend from the Claimants tab.`,
    );
  }
  if (invited.unqueued > 0) {
    warnings.push(
      `${invited.unqueued} portal invitation${invited.unqueued === 1 ? " was" : "s were"} created but could not be queued. Recover from the Claimants tab.`,
    );
  }

  revalidatePath("/admin/intake");
  revalidatePath("/admin/claims");
  revalidatePath(`/admin/claims/${claimId}`, "layout");
  revalidatePath("/admin");

  const sentence = !inviteSurfaceOpen
    ? `${claim.claim_ref} accepted and under review. When the portal opens, send invitations from Claimants.`
    : invited.issued > 0
      ? `${claim.claim_ref} accepted and under review. ${invited.issued} portal invitation${invited.issued === 1 ? "" : "s"} issued; ${invited.queued} queued for email.`
      : `${claim.claim_ref} accepted and under review.`;

  return {
    status: "success",
    message: warnings.length > 0 ? `${sentence} ${warnings.join(" ")}` : sentence,
  };
}

/**
 * REJECT — spec §5's `rejected` status: the intake is archived and no invite is
 * ever issued. There is nothing to undo and nothing to send, so this is a
 * single statement plus its record.
 *
 * `recordTransition` writes the feed entry at `internal` visibility for a
 * rejected claim (see `visibilityForStatus`) and therefore sends no email — the
 * homeowner never had a portal account, because acceptance is what creates one.
 */
export async function rejectIntake(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const session = await requireStaff("/admin");
  const claimId = String(formData.get("claimId") ?? "").trim();
  const reason = String(formData.get("reason") ?? "").trim();
  const typed = submittedValues(formData, ["reason"]);

  const loaded = await loadQueuedClaim(claimId);
  if ("error" in loaded) return { ...loaded.error, values: typed };
  const { claim } = loaded;

  if (reason.length < 4) {
    return {
      status: "error",
      fieldErrors: { reason: "Say why this intake is being declined." },
      message: "Check the highlighted field and try again.",
      values: typed,
    };
  }

  if (!isClaimStatus(claim.status)) {
    return { status: "error", message: NOT_IN_QUEUE, values: typed };
  }

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("claims")
    .update({ status: "rejected" })
    .eq("id", claimId)
    .eq("status", "new_intake")
    .select("id");

  if (error) {
    console.error("[intake] reject failed", error.message);
    return { status: "error", message: GENERIC_ERROR, values: typed };
  }

  if ((data?.length ?? 0) === 0) {
    // Zero rows here is either a race with another operator or
    // `claims_update_manage` declining the write. Both are honest as one
    // message; separating them would report the policy outcome for a claim the
    // caller may not be entitled to know the state of.
    return { status: "error", message: NOT_IN_QUEUE, values: typed };
  }

  const warnings = await recordTransition(supabase, {
    claimId,
    claimRef: claim.claim_ref,
    from: "new_intake",
    to: "rejected",
    note: reason,
    actorId: session.userId,
  });

  await writeAudit(createAdminClient(), {
    actorId: session.userId,
    action: "claim.intake_rejected",
    entity: "claims",
    entityId: claimId,
    meta: { claim_ref: claim.claim_ref, reason },
    ip: inetOrNull(clientIpFromHeaders(await headers())),
  });

  revalidatePath("/admin/intake");
  revalidatePath("/admin/claims");
  revalidatePath("/admin");

  const sentence = `${claim.claim_ref} declined and archived. No invitation was sent.`;
  return {
    status: "success",
    message: warnings.length > 0 ? `${sentence} ${warnings.join(" ")}` : sentence,
  };
}
