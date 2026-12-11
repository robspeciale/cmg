"use client";

import Link from "next/link";
import type { PendingStaffInvite } from "@/lib/admin/staff";
import { useActionState, useState } from "react";
import { changeStaffRole, inviteStaff, setStaffActive } from "@/lib/actions/staff";
import { idleInviteIssueState, idleState, resilient } from "@/lib/actions/types";
import type { AppRole } from "@/lib/auth/roles";
import {
  ActionFeedback,
  AdminButton,
  AdminField,
  AdminInput,
  AdminSelect,
  SubmitButton,
} from "./form-controls";
import { ROLE_LABEL } from "./nav";

const STAFF_ROLE_OPTIONS: readonly AppRole[] = ["owner", "adjuster", "assistant"];

/**
 * The role control does not auto-submit. Changing someone's role is the single
 * most consequential thing on this screen — `owner` can change every other
 * account — and a select that fires on change turns a mis-scroll into a
 * privilege grant. Save appears only once the value differs from the stored one,
 * so the row is quiet until there is actually something to save.
 *
 * The select is UNCONTROLLED, and that is the fix for a bug this screen had and
 * a trap any form driven by a Server Action shares.
 *
 * React 19 resets a `<form action={…}>` once the action resolves. For an
 * uncontrolled field that is exactly right — the form has been submitted and
 * should go back to reflecting the server. For a field controlled by client
 * state seeded from a server prop it is a silent lie: the DOM snaps back to the
 * option that was selected at mount, React's state still holds the value the
 * user picked, so nothing re-renders and nothing re-asserts the value. The
 * control ends up showing the OLD role directly beside a message saying the new
 * one was saved, and it stays wrong until a manual reload. Observed on this very
 * table before this comment existed.
 *
 * So the server prop is the only source of truth for the value. `defaultValue`
 * seeds it, `onReset` clears the dirty flag when React resets the form, and
 * `key={role}` on the select alone — not on this component — re-seeds the
 * control when the role changes server-side. Keying the whole component would
 * work too, and would throw away `useActionState`'s result with it: the row
 * would silently show the new role and never say it saved. On a refusal the role
 * is unchanged, the key holds, the field returns to the truth, and the message
 * explains why.
 */
export function StaffRoleForm({
  staffId,
  role,
  disabled,
  disabledReason,
}: {
  staffId: string;
  role: AppRole;
  disabled?: boolean;
  disabledReason?: string;
}) {
  const [state, formAction] = useActionState(resilient(changeStaffRole), idleState);
  const [dirty, setDirty] = useState(false);

  return (
    <form
      action={formAction}
      onReset={() => setDirty(false)}
      className="min-w-0"
    >
      <input type="hidden" name="staffId" value={staffId} />
      <div className="flex items-center gap-2">
        <label htmlFor={`admin-role-${staffId}`} className="sr-only">
          Role
        </label>
        <AdminSelect
          key={role}
          name="role"
          id={`admin-role-${staffId}`}
          defaultValue={role}
          disabled={disabled}
          onChange={(event) => setDirty(event.target.value !== role)}
          className="min-w-[122px]"
        >
          {STAFF_ROLE_OPTIONS.map((option) => (
            <option key={option} value={option}>
              {ROLE_LABEL[option]}
            </option>
          ))}
        </AdminSelect>
        {dirty && !disabled ? (
          <SubmitButton variant="secondary" pendingLabel="Saving…">
            Save
          </SubmitButton>
        ) : null}
      </div>

      {/* `ink/60` (5.46:1), not `ink/38` (3.02:1). This sentence is the only
          thing on screen that says why the select above it is dim and inert,
          and it was quieter than the control it explains — the rule
          `financials-form.tsx` already states and applies. */}
      {disabled && disabledReason ? (
        <p className="mt-[6px] max-w-[34ch] text-[11.5px] leading-[1.5] text-ink/65">
          {disabledReason}
        </p>
      ) : null}

      <ActionFeedback state={state} />
    </form>
  );
}

/** Check the assigned claims before removing access. */
export function StaffActiveForm({
  staffId,
  assignedClaims,
  name,
  isActive,
  isSelf,
  disabled,
  disabledReason,
}: {
  staffId: string;
  name: string;
  assignedClaims: number;
  isActive: boolean;
  isSelf: boolean;
  disabled?: boolean;
  disabledReason?: string;
}) {
  const [state, formAction] = useActionState(resilient(setStaffActive), idleState);
  const [confirming, setConfirming] = useState(false);

  return (
    <form action={formAction} className="min-w-0" onReset={() => setConfirming(false)}>
      <input type="hidden" name="staffId" value={staffId} />
      <input type="hidden" name="active" value={isActive ? "false" : "true"} />

      {assignedClaims > 0 ? (
        <Link
          className="mb-2 block text-sm text-accent underline"
          href={`/admin/claims?adjuster=${staffId}`}
        >
          Review {assignedClaims} assigned {assignedClaims === 1 ? "claim" : "claims"}
        </Link>
      ) : null}

      {isActive && !confirming ? (
        <AdminButton type="button" disabled={disabled} onClick={() => setConfirming(true)}>
          Deactivate <span className="sr-only">{name}</span>
        </AdminButton>
      ) : (
        <>
          {isActive ? (
            <p role="status" className="mb-2 max-w-[32ch] text-sm">
              Remove access for {name}?{" "}
              {assignedClaims > 0
                ? "Their claims will stay assigned. Use Needs reassignment to find them."
                : "They have no assigned claims."}
            </p>
          ) : null}
          <SubmitButton
            variant={isActive ? "danger" : "primary"}
            disabled={disabled}
            pendingLabel={isActive ? "Deactivating…" : "Restoring…"}
          >
            {isActive ? "Confirm deactivation" : "Restore access"}
          </SubmitButton>
          {isActive ? (
            <AdminButton type="button" variant="quiet" onClick={() => setConfirming(false)}>
              Cancel
            </AdminButton>
          ) : null}
        </>
      )}

      {disabled && disabledReason ? (
        <p className="mt-[6px] max-w-[34ch] text-[11.5px] leading-[1.5] text-ink/65">
          {disabledReason}
        </p>
      ) : isActive && isSelf ? (
        <p className="mt-[6px] max-w-[34ch] text-[11.5px] leading-[1.5] text-ink/65">
          You cannot restore your own account afterwards.
        </p>
      ) : null}

      <ActionFeedback state={state} />
    </form>
  );
}

export function StaffInviteForm({ pending }: { pending: PendingStaffInvite[] }) {
  const [state, formAction] = useActionState(resilient(inviteStaff), idleInviteIssueState);
  const [email, setEmail] = useState<string | null>(null);
  const [role, setRole] = useState<string | null>(null);
  const currentEmail = email ?? state.values?.email ?? "";
  const currentRole = role ?? state.values?.role ?? "adjuster";
  const matching = pending.filter((invite) => invite.email.toLowerCase() === currentEmail.trim().toLowerCase());
  const replacement = matching.map((invite) => invite.id).sort().join(",");

  return (
    <form
      action={formAction}
      className="max-w-[720px]"
      onReset={() => {
        setEmail(null);
        setRole(null);
      }}
    >
      <div className="grid gap-x-6 gap-y-[15px] sm:grid-cols-3">
        <AdminField name="email" label="Work email" error={state.fieldErrors?.email}>
          <AdminInput
            name="email"
            type="email"
            value={currentEmail}
            onChange={(event) => setEmail(event.target.value)}
            required
            maxLength={254}
            autoComplete="off"
            placeholder="name@cmgpropertysolutions.net"
            error={state.fieldErrors?.email}
          />
        </AdminField>

        <AdminField
          name="firstName"
          label="First name"
          hint="optional"
          error={state.fieldErrors?.firstName}
        >
          <AdminInput
            name="firstName"
            defaultValue={state.values?.firstName ?? ""}
            maxLength={80}
            autoComplete="off"
            error={state.fieldErrors?.firstName}
          />
        </AdminField>

        <AdminField name="role" label="Joins as" error={state.fieldErrors?.role}>
          <AdminSelect
            name="role"
            value={currentRole}
            onChange={(event) => setRole(event.target.value)}
            error={state.fieldErrors?.role}
          >
            <option value="adjuster">Adjuster</option>
            <option value="assistant">Assistant</option>
          </AdminSelect>
        </AdminField>
      </div>

      {replacement ? (
        <label key={`${replacement}:${currentRole}`} className="mt-4 flex items-start gap-2 text-sm">
          <input
            className="mt-1"
            type="checkbox"
            name="replaceStaffInvites"
            value={replacement}
            required
          />
          <span>
            Cancel the pending {matching.map((invite) => ROLE_LABEL[invite.role]).join(" and ")}{" "}
            {matching.length === 1 ? "link" : "links"} and send a new{" "}
            {currentRole === "assistant" ? "Assistant" : "Adjuster"} invitation.
          </span>
        </label>
      ) : null}

      <div className="mt-[15px]">
        <SubmitButton pendingLabel="Sending…">
          {replacement ? "Replace invitation" : "Send invitation"}
        </SubmitButton>
      </div>

      <p className="mt-[10px] max-w-[68ch] text-[12.5px] leading-[1.6] text-ink/55">
        The link works once and expires after 72 hours. To make someone an owner,
        change their role in Staff after they sign in.
      </p>

      <ActionFeedback state={state} />

      {state.manualLink ? (
        <p className="mt-[8px] max-w-[68ch] break-all border-l-2 border-accent py-[2px] pl-[10px] font-mono text-[11.5px] leading-[1.55] text-accent">
          {state.manualLink}
        </p>
      ) : null}
    </form>
  );
}
