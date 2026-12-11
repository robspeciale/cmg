"use client";

import { useActionState, useState } from "react";
import { saveClaimFinancials } from "@/lib/actions/claims";
import { parseFigure } from "@/lib/claims/money-fields";
import { idleState, resilient, type FormState } from "@/lib/actions/types";
import { formatMoney } from "@/lib/format";
import { ActionFeedback, AdminField, AdminInput, AdminTextarea, SubmitButton } from "./form-controls";

/**
 * The fee is shown as a figure as it is typed, because a percentage of a
 * settlement is the number the conversation is actually about and nobody
 * should be doing that arithmetic in their head next to a homeowner. It is
 * derived for display only — the two stored columns stay the amount and the
 * percent, which is what §4 defines and what the partner projection reads.
 */
type Figures = {
  claimId: string;
  updatedAt?: string | null;
  settlementAmount: number | null;
  feePercent: number | null;
  feeDefault: number;
  notes: string | null;
};

export function FinancialsForm(props: Figures) {
  const [state, formAction] = useActionState(resilient(saveClaimFinancials), idleState);
  return (
    <form action={formAction}>
      <FigureInputs key={props.updatedAt ?? "new"} {...props} state={state} />
      <ActionFeedback state={state} />
    </form>
  );
}

function FigureInputs({
  claimId,
  updatedAt,
  settlementAmount,
  feePercent,
  feeDefault,
  notes,
  state,
}: Figures & { state: FormState }) {
  const [amount, setAmount] = useState(settlementAmount?.toString() ?? "");
  const [fee, setFee] = useState((feePercent ?? (updatedAt ? "" : feeDefault)).toString());

  const parsedAmount = parseFigure(amount, "amount");
  const parsedFee = parseFigure(fee, "percent");
  const amountBlocks = parsedAmount === undefined;
  const feeBlocks = parsedFee === undefined;
  const derivable = parsedAmount != null && parsedFee != null;
  const showDerived = derivable || amountBlocks || feeBlocks;

  return (
    <>
      <input type="hidden" name="updatedAt" value={updatedAt ?? ""} />
      <input type="hidden" name="claimId" value={claimId} />

      <div className="grid gap-4 sm:grid-cols-2">
        <AdminField
          name="settlementAmount"
          label="Settlement amount"
          hint="blank if not agreed"
          error={state.fieldErrors?.settlementAmount}
        >
          <AdminInput
            name="settlementAmount"
            inputMode="decimal"
            value={amount}
            onChange={(event) => setAmount(event.target.value)}
            placeholder="0.00"
            error={state.fieldErrors?.settlementAmount}
            className="tabular-nums"
          />
        </AdminField>

        <AdminField
          name="feePercent"
          label="Fee percent"
          error={state.fieldErrors?.feePercent}
        >
          <AdminInput
            name="feePercent"
            inputMode="decimal"
            value={fee}
            onChange={(event) => setFee(event.target.value)}
            placeholder={String(feeDefault)}
            error={state.fieldErrors?.feePercent}
            className="tabular-nums"
          />
        </AdminField>
      </div>

      {showDerived ? (
        <div className="mt-4 border-t border-ink/9 pt-4">
          <dl
            aria-live="polite"
            className="grid grid-cols-2 gap-x-8 gap-y-2 text-[13px] leading-[1.5]"
          >
            <div className="flex justify-between">
              <dt className="text-ink/58">CMG fee</dt>
              <dd
                className={
                  derivable ? "tabular-nums text-ink/85" : "tabular-nums text-ink/28"
                }
              >
                {derivable ? formatMoney((parsedAmount * parsedFee) / 100) : "—"}
              </dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-ink/58">To the homeowner</dt>
              <dd
                className={
                  derivable ? "tabular-nums text-ink/85" : "tabular-nums text-ink/28"
                }
              >
                {derivable
                  ? formatMoney(parsedAmount - (parsedAmount * parsedFee) / 100)
                  : "—"}
              </dd>
            </div>
          </dl>

          {derivable ? null : (
            /* `ink/60` — 5.26:1, matching the field error above it, up from
               `ink/42` at 3.35:1. This line was the dimmest text in the error
               state and it is the line that explains it: the field says the fee
               is wrong and the form says the save was refused, while this is
               the only thing on screen that says why both derived figures went
               to an em-dash. An explanation cannot be quieter than the thing it
               explains. */
            <p className="mt-[7px] text-[12px] leading-[1.5] text-ink/60">
              {amountBlocks && feeBlocks
                ? "Enter an amount and a fee with up to two decimal places. Keep the fee between 0 and 100."
                : amountBlocks
                  ? "Enter a settlement amount between $0 and $9,999,999,999.99 with up to two decimal places."
                  : "Enter a fee between 0 and 100 with up to two decimal places."}
            </p>
          )}
        </div>
      ) : null}

      {/* The two figures above are controlled and hold their own value across a
          refusal. This one is uncontrolled, so React's post-action reset used to
          empty it — a rejected fee percentage also erased the paragraph
          explaining how the settlement figure had been reached. */}
      <AdminField name="notes" label="Notes" className="mt-4">
        <AdminTextarea
          name="notes"
          rows={3}
          defaultValue={state.values?.notes ?? notes ?? ""}
          placeholder="How the figure was reached, what is still outstanding."
        />
      </AdminField>

      <div className="mt-[14px]">
        <SubmitButton pendingLabel="Saving…">Save figures</SubmitButton>
      </div>
    </>
  );
}
