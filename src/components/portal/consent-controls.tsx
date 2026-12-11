"use client";

import { useActionState, useState } from "react";
import { withdrawConsent } from "@/lib/actions/portal";
import { idleState, resilient } from "@/lib/actions/types";
import { FormFeedback, SubmitButton } from "./form-controls";

/**
 * Withdraw one permission.
 *
 * A form per consent rather than one form with a picker, because each row is a
 * separate record with its own text and its own date, and a single control
 * acting on "whichever one is selected" is how a person withdraws the wrong one.
 * The button carries the record's id in a hidden field; nothing else about the
 * row is submitted, because nothing else about the row may change —
 * `public.guard_consent_immutable()` raises on any edit to the consent text, the
 * email, the phone, the kind or the grant time for every caller holding a
 * session.
 */
export function WithdrawConsent({
  consentId,
  kind,
  claimRef,
}: {
  consentId: string;
  kind: "sms" | "email";
  claimRef: string;
}) {
  const [state, formAction, pending] = useActionState(resilient(withdrawConsent), idleState);
  const [confirm, setConfirm] = useState(false);
  const channel = kind === "sms" ? "text messages" : "marketing email";

  return (
    <div>
      <p className="mb-3 text-sm text-ink/72">
        {kind === "sms"
          ? "Withdrawing stops texts about this claim. Email can continue."
          : "Withdrawing stops marketing email. CMG will still email you about this claim."}
      </p>
      {confirm ? (
        <form action={formAction}>
          <input type="hidden" name="consentId" value={consentId} />
          <p className="mb-3 text-sm font-medium">Stop {channel} for claim {claimRef}?</p>
          <div className="flex flex-wrap gap-3">
            <SubmitButton variant="secondary" pendingLabel="Withdrawing…">
              Confirm withdrawal{" "}<span className="sr-only">of {channel} for claim {claimRef}</span>
            </SubmitButton>
            <button type="button" disabled={pending} className="min-h-11 px-3 text-sm text-accent" onClick={() => setConfirm(false)}>
              Cancel
            </button>
          </div>
        </form>
      ) : (
        <button
          type="button"
          className="min-h-11 text-sm text-accent underline"
          aria-label={`Withdraw ${channel} for claim ${claimRef}`}
          onClick={() => setConfirm(true)}
        >
          Withdraw
        </button>
      )}

      <FormFeedback state={state} className="max-w-[46ch]" />
    </div>
  );
}
