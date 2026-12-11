"use client";

import Link from "next/link";
import { useActionState } from "react";
import { ActionFeedback, SubmitButton } from "@/components/admin/form-controls";
import { issueClaimantInvite } from "@/lib/actions/invite";
import { idleInviteIssueState, resilient } from "@/lib/actions/types";

export type InvitableClaimant = {
  id: string;
  name: string;
  email: string;
  claimRef: string;
  claimId?: string;
  invitation?: { expires_at: string; acceptance_in_progress: boolean };
  /** Owner, or the adjuster this row's claim is assigned to — the action's rule. */
  canInvite: boolean;
};

export function InvitePanel({
  claimants,
  total,
  inviteOpen,
  page = 1,
  pageSize = 6,
}: {
  page?: number;
  pageSize?: number;
  claimants: InvitableClaimant[];
  /** Everyone the predicate matches, not just the excerpt shown here. */
  total: number;
  /** `isSurfaceOpen("/invite")`, decided by the page — see `issueClaimantInvite`. */
  inviteOpen: boolean;
}) {
  const [state, formAction] = useActionState(
    resilient(issueClaimantInvite),
    idleInviteIssueState,
  );

  if (!inviteOpen) {
    /* `issueClaimantInvite` would refuse every row on this panel in `staff`
       mode — see its own comment — so the whole repair list is replaced by
       one sentence rather than a button that always fails. */
    return (
      <p className="px-[clamp(14px,1.6vw,20px)] py-[clamp(28px,4vw,44px)] text-center text-[13px] leading-[1.6] text-ink/55">
        Invitations are paused. When the portal opens, send them from Claimants.
      </p>
    );
  }

  if (total === 0) {
    return (
      <p className="px-[clamp(14px,1.6vw,20px)] py-[clamp(28px,4vw,44px)] text-center text-[13px] leading-[1.6] text-ink/55">
        No homeowners are waiting for a linked account.
      </p>
    );
  }

  return (
    <div>
      <ul className="divide-y divide-ink/8">
        {claimants.map((claimant) => (
          <li
            key={claimant.id}
            className="flex flex-wrap items-center justify-between gap-x-5 gap-y-2 px-[clamp(14px,1.6vw,20px)] py-[11px]"
          >
            <div className="min-w-0">
              <p className="truncate text-[13px] leading-[1.45] text-ink/85">
                {claimant.claimId ? (
                  <Link className="underline" href={`/admin/claims/${claimant.claimId}/claimants`}>{claimant.name}</Link>
                ) : claimant.name}
              </p>
              <p className="mt-[2px] truncate text-[12px] leading-[1.4] text-ink/55">
                {claimant.email} · <span className="tabular-nums">{claimant.claimRef}</span>
              </p>
            </div>
            {claimant.canInvite ? (
              <form action={formAction} className="min-w-0">
                {claimant.invitation ? (
                  <p className="mb-2 max-w-[36ch] text-xs">
                    Pending until {new Date(claimant.invitation.expires_at).toLocaleString("en-US", {
                      timeZone: "America/New_York", dateStyle: "medium", timeStyle: "short",
                    })} ET. {claimant.invitation.acceptance_in_progress
                      ? "Acceptance in progress." : "Resending cancels the old link."}
                  </p>
                ) : null}
                <input type="hidden" name="claimantId" value={claimant.id} />
                <SubmitButton variant="secondary" pendingLabel="Sending…" disabled={claimant.invitation?.acceptance_in_progress}>
                  {claimant.invitation ? "Resend invite" : "Send invite"}
                </SubmitButton>
              </form>
            ) : (
              <span className="text-[12px] leading-[1.4] text-ink/58">
                Invited by the owner or the assigned adjuster
              </span>
            )}
          </li>
        ))}
      </ul>

      {page > 1 || page * pageSize < total ? (
        <nav aria-label="Invitation pages" className="flex flex-wrap gap-4 px-4 py-3 text-sm">
          {page > 1 && <Link className="underline" href={`/admin?invitations=${page - 1}#invitations`}>Previous</Link>}
          <span>Page {page} of {Math.ceil(total / pageSize)}</span>
          {page * pageSize < total && <Link className="underline" href={`/admin?invitations=${page + 1}#invitations`}>Next</Link>}
        </nav>
      ) : null}

      <div className="px-[clamp(14px,1.6vw,20px)] pb-[14px] pt-[10px]">
        <ActionFeedback state={state} />
        {state.manualLink ? (
          <p className="mt-[8px] break-all border-l-2 border-accent py-[2px] pl-[10px] font-mono text-[12px] leading-[1.55] text-accent">
            {state.manualLink}
          </p>
        ) : null}
      </div>
    </div>
  );
}
