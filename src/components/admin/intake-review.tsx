"use client";

import { useId, useState } from "react";
import type { FormState } from "@/lib/actions/types";
import type { PartnerOption } from "@/lib/claims/queries";
import { AdminField, AdminInput, AdminSelect, FieldError } from "./form-controls";

export type ReviewFacts = {
  primary?: { first_name: string; last_name: string; email: string };
  linkedVendor?: { name: string; default_fee_percent: number | null } | null;
  standardFee: number;
  saved?: { fee_percent: number | null } | null;
  invitesOpen: boolean;
  policy?: {
    carrier: string | null;
    policyNumber: string | null;
    carrierTenure: string | null;
    lorContractType: string | null;
  };
};

export function feeSummary(review: ReviewFacts, partner?: PartnerOption, creating = false) {
  if (review.saved) {
    return review.saved.fee_percent === null ? "No fee on file. Save a fee in Financials before signing."
      : `Fee on file is ${review.saved.fee_percent}%. Acceptance keeps the saved fee.`;
  }
  // A newly created company takes precedence over the original vendor.
  const vendor = creating ? undefined : partner ?? review.linkedVendor;
  if (vendor?.default_fee_percent == null) return `CMG standard fee of ${review.standardFee}% applies.`;
  return `${vendor.default_fee_percent}% fee from ${vendor.name}` +
    (partner ? " (selected company)." : " (original referral link, even without a selected company).");
}

export function SignerReview({ primary, state }: { primary: ReviewFacts["primary"]; state: FormState }) {
  const prefix = useId();
  const countId = `${prefix}-signerCount`;
  const verifyId = `${prefix}-verifiedSigners`;
  const [count, setCount] = useState(state.values?.signerCount ?? "");
  const errors = state.fieldErrors;
  return (
    <fieldset className="mt-4 min-w-0 space-y-3">
      <legend className="text-sm font-semibold">Policyholders who must sign</legend>
      <AdminField id={countId} name="signerCount" label="How many people are on the policy?" error={errors?.signerCount}>
        {/* React resets the form after a refusal. Seed the select from the submitted value. */}
        <AdminSelect id={countId} name="signerCount" defaultValue={state.values?.signerCount ?? ""}
          onChange={e => setCount(e.target.value)}
          required error={errors?.signerCount}>
          <option value="">Check the policy and choose</option>
          <option value="1">One</option>
          <option value="2">Two</option>
        </AdminSelect>
      </AdminField>
      {(count === "2" ? [1, 2] : [1]).map(index => (
        <div key={index} className="grid min-w-0 gap-3 sm:grid-cols-2">
          {([
            ["firstName", "First name", primary?.first_name],
            ["lastName", "Last name", primary?.last_name],
            ["email", "Email", primary?.email],
          ] as const).map(([key, label, value]) => {
            const name = key + index;
            const id = `${prefix}-${name}`;
            return (
              <AdminField key={name} id={id} name={name} label={`Signer ${index} · ${label}`} error={errors?.[name]}>
                <AdminInput id={id} name={name} error={errors?.[name]} autoComplete="off" required
                  type={key === "email" ? "email" : "text"}
                  defaultValue={state.values?.[name] ?? (index === 1 ? value : "")} />
              </AdminField>
            );
          })}
        </div>
      ))}
      <label className="block text-sm">
        <input id={verifyId} name="verifiedSigners" type="checkbox" value="yes" required
          aria-invalid={errors?.verifiedSigners ? true : undefined}
          aria-describedby={errors?.verifiedSigners ? `${verifyId}-error` : undefined}
          defaultChecked={state.values?.verifiedSigners === "yes"} />{" "}
        I verified all policyholder names and email addresses with the homeowner.
      </label>
      <FieldError id={verifyId} name="verifiedSigners">{errors?.verifiedSigners}</FieldError>
    </fieldset>
  );
}
