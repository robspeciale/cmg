"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { hashInviteToken } from "@/lib/auth/invite-token";
import { resendApiKey } from "@/lib/email/outbox";
import { isLeakedPassword } from "@/lib/auth/leaked-password";
import { isAppRole, landingPathFor } from "@/lib/auth/roles";
import { requiredEmail } from "@/lib/validators/shared";
import { requireOpenPath, requireOwner, requireStaff } from "@/lib/authz";
import { findRedeemableInvite, issueInvite } from "@/lib/invites";
import {
  checkRateLimit,
  clientIpFromHeaders,
  inetOrNull,
  RATE_LIMITS,
} from "@/lib/rate-limit";
import { isSurfaceOpen } from "@/lib/site-mode";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { acceptInviteSchema } from "@/lib/validators/password";
import {
  fieldErrorsFrom,
  GENERIC_ERROR,
  INVITE_SURFACE_PAUSED,
  invalid,
  RATE_LIMIT_ERROR,
  type FormState,
  type InviteIssueState,
} from "./types";

/**
 * The single answer to every unusable invite: unknown, already redeemed,
 * expired, or malformed. Spec §7.9 — telling them apart hands a stranger a
 * probe for which tokens exist and tells whoever intercepted a forwarded link
 * whether the recipient has used it yet.
 */
const INVITE_GENERIC =
  "This invitation link is no longer usable. Ask CMG to send a new one — links expire after 72 hours and work only once.";

/**
 * Staff-initiated issuance for a claimant. Authorization is app-level because
 * the write is service-role: `invites_all_owner` scopes the table to owners,
 * while §6 has an assigned adjuster issuing invites when they accept an intake.
 * So the rule §4 states for the *claim* is applied here instead — owner, or the
 * adjuster the claim is assigned to. An assistant is staff and reaches this
 * action, and is refused: they hold no authority over the lifecycle.
 */
export async function issueClaimantInvite(
  _previous: InviteIssueState,
  formData: FormData,
): Promise<InviteIssueState> {
  const session = await requireStaff("/admin");

  /* The invitation this issues is a `/invite/:token` link and nothing else, so
     it needs the surface it points at, not the surface it is issued from. In
     `staff` mode `/admin` is open and `/invite` is not: issuing anyway would
     burn a single-use token on a link that redirects to `/platform-disabled`,
     and the invitee cannot be sent a replacement because the token is
     one-way-hashed the moment it is written.
     A refusal state rather than `requireOpenPath`'s redirect: this action runs
     from inside `/admin`, and a staff member who is already on their own desk
     must not be bounced off it by a stale form — see `acceptInvite` below for
     the one caller of `requireOpenPath("/invite")` that *should* redirect,
     because it is reached from the public `/invite/:token` page itself. */
  if (!isSurfaceOpen("/invite")) {
    return { status: "error", message: INVITE_SURFACE_PAUSED };
  }

  const claimantId = String(formData.get("claimantId") ?? "").trim();

  const supabase = await createClient();
  const { data: claimant } = await supabase
    .from("claimants")
    .select(
      "id, first_name, last_name, email, claim_id, user_id, claims!inner(claim_ref, status, assigned_adjuster_id)",
    )
    .eq("id", claimantId)
    .maybeSingle();

  // One message covers "no such claimant", "a claimant on a claim you cannot
  // see" and "a claimant on a claim you may see but not manage". An assistant
  // can read every claimant row through `claimants_select`, so a distinct
  // "not authorised" here would confirm the row exists — the read boundary and
  // the write boundary are in different places and the error must not disclose
  // the gap between them.
  const claim = claimant?.claims;
  const canManage =
    claimant !== null &&
    claim !== undefined &&
    (session.role === "owner" ||
      (session.role === "adjuster" && claim.assigned_adjuster_id === session.userId));

  if (!claimant || !claim || !canManage) {
    return { status: "error", message: GENERIC_ERROR };
  }

  if (claim.status === "new_intake" || claim.status === "rejected") {
    return { status: "error", message: "Only accepted claims can receive portal invitations." };
  }
  if (claimant.user_id) {
    return {
      status: "error",
      message: "An account is already linked. Check access on the Claimants tab.",
    };
  }

  const ip = clientIpFromHeaders(await headers());
  let email = claimant.email;
  const conflict = "This email cannot open a homeowner account. Ask the owner to verify another email on the Claimants tab.";
  if (formData.has("alternateEmail")) {
    await requireOwner("/admin");
    const parsed = requiredEmail.safeParse(String(formData.get("alternateEmail") ?? "").trim().toLowerCase());
    if (!parsed.success || parsed.data === email.toLowerCase() || formData.get("verifiedEmail") !== "yes") {
      return { status: "error", message: "Enter a different email and confirm it with the homeowner." };
    }
    const { error } = await supabase.rpc("correct_unlinked_email", {
      p_claimant_id: claimant.id, p_previous: email, p_email: parsed.data,
    });
    if (error) {
      return { status: "error", message: error.code === "23514" ? conflict
        : "Could not change the email. Check the address and any invitation being accepted." };
    }
    email = parsed.data;
    revalidatePath(`/admin/claims/${claimant.claim_id}`, "layout");
    revalidatePath("/admin");
  }
  const result = await issueInvite({
    email,
    role: "customer",
    claimId: claimant.claim_id,
    invitedBy: session.userId,
    firstName: claimant.first_name,
    claimRef: claim.claim_ref,
    ip: inetOrNull(ip),
  });

  if (!result.ok) {
    if (result.reason === "role_conflict") return { status: "error", message: conflict };
    if (email !== claimant.email) {
      return { status: "error", message: "The email changed. Send the invitation again from Claimants." };
    }
    return {
      status: "error",
      message:
        result.reason === "acceptance_in_progress"
          ? "This invitation is being accepted and cannot be resent yet. Try again after the current link expires."
          : GENERIC_ERROR,
    };
  }

  /* The invitation row exists from here on, queued or not, so the Claimants
     tab's "No invitation outstanding" line and its "Send invite" label are now
     stale. Layout scope, like the claim's other tab actions, so the tab strip
     re-reads with the page. The control keeps its action state across the
     refresh, so a manual link below stays on screen. */
  revalidatePath(`/admin/claims/${claimant.claim_id}`, "layout");

  revalidatePath("/admin");

  /* With no RESEND_API_KEY the outbox row is queued and nothing is delivered —
     which is the configured state in local development. Returning the link to
     the staff member who just issued it is the honest behaviour in that case:
     the alternative is a UI that claims to have sent an email it demonstrably
     could not. It is withheld the moment delivery is actually configured, so in
     production the raw token continues to exist only in the recipient's inbox. */
  const deliverable = result.queued && Boolean(resendApiKey());

  return {
    status: "success",
    message: !result.queued
      ? `Invitation created for ${email}, but its email could not be queued. Hand them this recovery link — it expires in 72 hours and works once.`
      : deliverable
        ? `Invitation queued for email delivery to ${email}. It expires in 72 hours.`
        : `Invitation created for ${email}. Email delivery is not configured on this environment, so hand them this link — it expires in 72 hours and works once.`,
    manualLink: deliverable ? undefined : result.url,
  };
}

/**
 * Hands the reservation back when acceptance could not finish.
 *
 * `begin_invite_acceptance` stamps `acceptance_attempt_id` before the account
 * is created, and `issue_invite_transaction` refuses to resend while that stamp
 * is present — so a failure between the two used to leave an invitation that
 * was neither redeemable nor re-issuable until it expired. These two branches
 * called `restoreInvite`, which cleared `accepted_at` on a row where nothing had
 * ever set it: a no-op on the only column that mattered.
 *
 * `abandon_invite_acceptance` clears the stamp only for the attempt that set it
 * and only while the invite is unaccepted, so a late failure here can never
 * reopen an invitation another request has already redeemed. A false return
 * means exactly that case and needs no handling: the reservation is not ours to
 * release.
 */
async function releaseReservation(
  admin: ReturnType<typeof createAdminClient>,
  inviteId: string,
  attemptId: string,
): Promise<void> {
  const { error } = await admin.rpc("abandon_invite_acceptance", {
    p_invite_id: inviteId,
    p_attempt_id: attemptId,
  });
  if (error) console.error("[invite] reservation release failed", error.message);
}

type AcceptOutcome =
  | { kind: "signed_in"; destination: string }
  | { kind: "existing_account"; destination: string; notice?: string }
  | { kind: "failed"; state: FormState };

async function acceptInviteInner(formData: FormData): Promise<AcceptOutcome> {
  const token = String(formData.get("token") ?? "");
  const ip = clientIpFromHeaders(await headers());

  if (!(await checkRateLimit(RATE_LIMITS.inviteAcceptIp, ip))) {
    return { kind: "failed", state: { status: "error", message: RATE_LIMIT_ERROR } };
  }

  // Keyed on the digest, never the raw token: `rate_limits.key` is an ordinary
  // table row, and writing the redeemable secret into it would undo the whole
  // point of storing only a hash in `invites`.
  const tokenKey = token.length > 0 ? hashInviteToken(token) : "malformed";
  if (!(await checkRateLimit(RATE_LIMITS.inviteAcceptToken, tokenKey))) {
    return { kind: "failed", state: { status: "error", message: RATE_LIMIT_ERROR } };
  }

  const admin = createAdminClient();
  const invite = await findRedeemableInvite(admin, token);
  if (!invite) {
    return { kind: "failed", state: { status: "error", message: INVITE_GENERIC } };
  }

  const parsed = acceptInviteSchema(invite.email).safeParse({
    firstName: formData.get("firstName") ?? "",
    lastName: formData.get("lastName") ?? "",
    password: formData.get("password") ?? "",
    confirmPassword: formData.get("confirmPassword") ?? "",
  });

  if (!parsed.success) {
    return { kind: "failed", state: invalid(fieldErrorsFrom(parsed.error)) };
  }

  const { firstName, lastName, password } = parsed.data;

  if (await isLeakedPassword(password)) {
    return {
      kind: "failed",
      state: invalid({
        password:
          "This password has appeared in a known data breach. Choose one you have not used elsewhere.",
      }),
    };
  }

  const attemptId = crypto.randomUUID();
  const { data: reservation, error: reserveError } = await admin.rpc(
    "begin_invite_acceptance",
    { p_token_hash: hashInviteToken(token), p_attempt_id: attemptId },
  );
  if (reserveError || !reservation || typeof reservation !== "object" || Array.isArray(reservation)) {
    return { kind: "failed", state: { status: "error", message: INVITE_GENERIC } };
  }
  const reservedAttempt = typeof reservation.attempt_id === "string" ? reservation.attempt_id : null;
  if (!reservedAttempt) return { kind: "failed", state: { status: "error", message: INVITE_GENERIC } };

  const { data: created, error: createError } = await admin.auth.admin.createUser({
    email: invite.email,
    password,
    email_confirm: true,
    user_metadata: { first_name: firstName, last_name: lastName },
    app_metadata: { cmg_invite_id: invite.id, cmg_attempt_id: reservedAttempt },
  });

  if (createError && createError.code !== "email_exists") {
    await releaseReservation(admin, invite.id, reservedAttempt);
    console.error("[invite] createUser failed", createError.message);
    return { kind: "failed", state: { status: "error", message: GENERIC_ERROR } };
  }

  let userId = created?.user?.id ?? null;

  if (!userId) {
    /* The address already has an account — a homeowner invited to a second
       claim, or a rep who already works with CMG. Holding the invite token does
       NOT entitle the holder to set a password on an account that already
       exists: that would turn any invitation into a takeover of whatever
       address it was addressed to. The invitation is still honoured — role and
       claim linkage are applied below — and the person signs in with the
       password they already have.

       `generateLink` is used only to resolve the user id; it returns the link
       rather than sending it, so no mail leaves the system here. */
    const { data: link } = await admin.auth.admin.generateLink({
      type: "magiclink",
      email: invite.email,
    });
    userId = link?.user?.id ?? null;
  }

  if (!userId) {
    await releaseReservation(admin, invite.id, reservedAttempt);
    return { kind: "failed", state: { status: "error", message: GENERIC_ERROR } };
  }

  const isNewAccount = Boolean(created?.user);

  // The transaction rechecks roles under a lock and links only a compatible account.
  const { data: finalized, error: finalizeError } = await admin.rpc(
    "finalize_invite_acceptance",
    {
      p_invite_id: invite.id,
      p_attempt_id: reservedAttempt,
      p_user_id: userId,
      p_first_name: firstName,
      p_last_name: lastName,
      p_ip: inetOrNull(ip),
    },
  );
  if (finalizeError || !finalized || typeof finalized !== "object" || Array.isArray(finalized)) {
    console.error("[invite] atomic acceptance finalization failed", finalizeError?.message);
    return { kind: "failed", state: { status: "error", message: GENERIC_ERROR } };
  }
  if (finalized.state === "blocked_existing") {
    return { kind: "failed", state: { status: "error", message: INVITE_GENERIC } };
  }
  const effectiveRole = isAppRole(finalized.effective_role) ? finalized.effective_role : invite.role;
  const inviteCreatedAccount = finalized.account_origin === "invite_created";

  if (!isNewAccount) {
    return {
      kind: "existing_account",
      destination: landingPathFor(effectiveRole),
      notice: "invite-accepted",
    };
  }

  const destination = landingPathFor(effectiveRole);

  const supabase = await createClient();
  const { error: signInError } = await supabase.auth.signInWithPassword({
    email: invite.email,
    password,
  });

  if (signInError) {
    // The account exists and the password is set; only the session failed. Send
    // them to the login form rather than pretending the whole thing failed.
    return { kind: "existing_account", destination };
  }

  return inviteCreatedAccount
    ? { kind: "signed_in", destination }
    : { kind: "existing_account", destination };
}

export async function acceptInvite(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  requireOpenPath("/invite");
  // `redirect()` throws to unwind, so it is kept out of the body above: a
  // `catch` anywhere in that flow would swallow NEXT_REDIRECT and turn a
  // successful acceptance into a generic error.
  const outcome = await acceptInviteInner(formData);

  if (outcome.kind === "failed") return outcome.state;

  if (outcome.kind === "existing_account") {
    const notice = outcome.notice ?? "invite-accepted";
    redirect(
      `/login?next=${encodeURIComponent(outcome.destination)}&notice=${notice}`,
    );
  }

  redirect(outcome.destination);
}
