"use client";

import type { ReactNode } from "react";
import { useLayoutEffect, useRef, useState } from "react";
import { ProseLink } from "@/components/marketing/prose-link";
import { Button } from "@/components/ui/button";
import { emailHref, site, telHref } from "@/lib/site";
import { ACCEPTED_FORMATS, FILE_ACCEPT_ATTRIBUTE, MAX_FILES } from "@/lib/validators/files";
/* Not `@/lib/validators/intake` — that module builds the zod schema, and a
   client component importing from it ships zod to the browser.
   `intake-options` holds the same tables with no zod in its import graph. */
import {
  ADJUSTER_OPTIONS,
  CARRIER_TENURE_OPTIONS,
  CAUSE_OPTIONS,
  INTAKE_CONSENT_TEXT,
  LOR_CONTRACT_TYPE_OPTIONS,
  PRIOR_OUTCOME_OPTIONS,
  US_STATES,
  YES_NO_OPTIONS,
} from "@/lib/validators/intake-options";
import { businessToday, EARLIEST_LOSS_DATE } from "@/lib/validators/loss-date-bounds";
import {
  CheckboxField,
  FileField,
  RadioField,
  SelectField,
  TextAreaField,
  TextField,
} from "./controls";
import {
  FormAlert,
  formAlertMessage,
  SuccessBody,
  SuccessPanel,
} from "./form-feedback";
import { TurnstileWidget } from "./turnstile";
import { useIntakeUpload } from "./use-intake-upload";
import { validReferralCode } from "@/lib/intake/referral-code";

const STATE_OPTIONS = US_STATES.map((name) => ({ value: name, label: name }));

const GRID = "grid gap-5";

function IntakeSection({
  step,
  title,
  last,
  children,
}: {
  step: string;
  title: string;
  last?: boolean;
  children: ReactNode;
}) {
  return (
    <section
      className={`border-t border-ink/13 py-[clamp(28px,3.5vw,44px)] ${last ? "border-b" : ""}`}
    >
      {/* The prototype's step label is a `<p>` that states no line-height, so
          it takes the body's 1.55 (18.6px at 12px). As an `<h2>` for the
          landmark it would inherit the 1.12 heading rule, and `leading-none`
          closed the box a further 6.6px — tightening every step against the
          fieldset under it. Stated, so the semantics don't cost the spacing. */}
      <h2 className="mb-[26px] text-xs font-normal uppercase leading-[1.55] tracking-[0.18em] text-accent">
        {step} — {title}
      </h2>
      {children}
    </section>
  );
}

export function IntakeForm({ referralCode = "" }: { referralCode?: string }) {
  const upload = useIntakeUpload();
  const { state, pending } = upload;
  const [withoutReferral, setWithoutReferral] = useState(false);
  const code = withoutReferral ? "" : referralCode;
  const malformed = code !== "" && !validReferralCode(code);
  const referralIssue = malformed || Boolean(state.fieldErrors?.vendorReferralCode);
  /* Both start unanswered. These two answers are drafted into the Letter of
     Representation, so a pre-selected "No" would have the form state, on the
     homeowner's behalf, that nobody else is on the policy and that the roof has
     never been claimed — neither of which they were asked to read. It also made
     `required` unreachable and kept the `priorOutcome` follow-up from ever
     surfacing. Same call already taken on the `cause` /
     `carrierTenure` selects. */
  const [hasSecond, setHasSecond] = useState("");
  const [priorClaim, setPriorClaim] = useState("");
  const [lorContractType, setLorContractType] = useState("");

  const formRef = useRef<HTMLFormElement>(null);
  const successRef = useRef<HTMLDivElement>(null);
  const alertRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (state.status === "success") {
      successRef.current?.focus();
      return;
    }

    if (state.status !== "error") return;

    const firstInvalid = formRef.current?.querySelector<HTMLElement>(
      'fieldset[aria-invalid="true"] input[type="radio"]:not(:disabled), [aria-invalid="true"]:not(fieldset):not(:disabled)',
    );
    (firstInvalid ?? alertRef.current)?.focus();
    /* The CSS guard only resets `html { scroll-behavior }`; an explicit
       `behavior: "smooth"` here outranks it, so the reduced-motion request
       has to be read and honoured in JS. */
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    (firstInvalid ?? alertRef.current)?.scrollIntoView({
      behavior: reduced ? "auto" : "smooth",
      block: "center",
    });
  }, [state]);

  if (state.status === "success") {
    return (
      <SuccessPanel
        heading="Intake received."
        headingSize="lg"
        className="max-w-[640px]"
        ref={successRef}
      >
        <SuccessBody>
          We&apos;ll review your details before sending the Letter of Representation
          to the policyholders for signature. Questions? Call{" "}
          <ProseLink href={telHref}>{site.phone}</ProseLink>.
        </SuccessBody>
        {state.reference ? (
          <p className="mt-7 border-t border-accent/25 pt-5 text-[13px] uppercase leading-[1.6] tracking-[0.18em] text-ink/55">
            Your reference
            <span className="mt-1 block text-[19px] tracking-[0.04em] text-accent">
              {state.reference}
            </span>
          </p>
        ) : null}
      </SuccessPanel>
    );
  }

  const errors = state.fieldErrors ?? {};

  return (
    /* Two anchors. An 880px form left-aligned in a 1248px field draws a 368px
       dead strip beside every one of its section rules; pairing it with the
       reassurance rail resolves both edges, and sticking the rail keeps that
       true for the whole 2400px scroll. Below 1100px the rail falls under the
       submit button, which is where this copy already lived. */
    <div className="grid gap-x-16 gap-y-[18px] min-[1100px]:grid-cols-[minmax(520px,880px)_minmax(240px,1fr)] min-[1100px]:items-start">
      <form
        ref={formRef}
        method="post"
        onSubmit={(event) => { event.preventDefault(); if (!malformed) upload.submit(event.currentTarget); }}
        noValidate
        className="min-w-0"
      >
        <FormAlert
          message={referralIssue
            ? "This referral link is unavailable. Ask for a new link or continue without crediting the referring company."
            : formAlertMessage(state)}
          ref={alertRef}
        />
        {referralIssue ? (
          <div className="mb-6">
            <Button type="button" variant="secondary" disabled={pending} onClick={() => {
              setWithoutReferral(true);
              upload.clearReferralError();
            }}>
              Continue without a referral
            </Button>
            {!malformed && <p className="mt-3 text-sm">Your answers are still here. You can also resubmit to retry the link.</p>}
          </div>
        ) : withoutReferral ? (
          <p role="status" className="mb-6 text-sm">You chose to continue without the referral link. Your answers are still here.</p>
        ) : null}
        <noscript>Enable JavaScript to submit this form, or call us to provide the details.</noscript>
        <input type="hidden" name="vendorReferralCode" value={code} />
        <fieldset disabled={!upload.ready || pending || upload.locked || malformed} aria-busy={pending} className="m-0 min-w-0 border-0 p-0">
          <legend className="sr-only">Intake details</legend>

        <IntakeSection step="01" title="Homeowner">
          <div className={`${GRID} grid-cols-[repeat(auto-fit,minmax(180px,1fr))]`}>
            <TextField name="firstName" maxLength={80} label="First name" required autoComplete="given-name" error={errors.firstName} />
            <TextField name="lastName" maxLength={80} label="Last name" required autoComplete="family-name" error={errors.lastName} />
          </div>
          <div className={`${GRID} mt-5 grid-cols-[repeat(auto-fit,minmax(180px,1fr))]`}>
            <TextField name="email" maxLength={254} label="Email" required type="email" autoComplete="email" error={errors.email} />
            <TextField name="phone" maxLength={40} label="Phone" required type="tel" autoComplete="tel" error={errors.phone} />
            <TextField name="initials" label="Initials (e.g. SAB)" required maxLength={6} error={errors.initials} />
          </div>

          <RadioField
            className="mt-6"
            name="hasSecondPolicyholder"
            label="Is there a second person on the insurance policy?"
            required
            options={YES_NO_OPTIONS}
            value={hasSecond}
            onValueChange={setHasSecond}
            error={errors.hasSecondPolicyholder}
          />

          {hasSecond === "yes" ? (
            <div className="mt-5 border border-accent/32 bg-accent/5 p-6">
              <div className={`${GRID} grid-cols-[repeat(auto-fit,minmax(180px,1fr))]`}>
                <TextField name="secondFirstName" maxLength={80} label="Second person's first name" required error={errors.secondFirstName} />
                <TextField name="secondLastName" maxLength={80} label="Second person's last name" required error={errors.secondLastName} />
              </div>
              <div className={`${GRID} mt-5 grid-cols-[repeat(auto-fit,minmax(180px,1fr))]`}>
                <TextField name="secondEmail" maxLength={254} label="Second person's email" required type="email" error={errors.secondEmail} />
                <TextField name="secondInitials" label="Second person's initials" required maxLength={6} error={errors.secondInitials} />
              </div>
            </div>
          ) : null}
        </IntakeSection>

        <IntakeSection step="02" title="Policy">
          <div className={`${GRID} grid-cols-[repeat(auto-fit,minmax(200px,1fr))]`}>
            <TextField name="carrier" maxLength={120} label="Insurance company" required error={errors.carrier} />
            <TextField name="policyNumber" maxLength={80} label="Policy number" required error={errors.policyNumber} />
            <SelectField
              name="carrierTenure"
              label="How long with this carrier?"
              required
              options={CARRIER_TENURE_OPTIONS}
              error={errors.carrierTenure}
            />
          </div>

          <RadioField
            className="mt-6"
            name="priorRoofClaim"
            label="Have you ever filed a claim for the roof at this property?"
            required
            options={YES_NO_OPTIONS}
            value={priorClaim}
            onValueChange={setPriorClaim}
            error={errors.priorRoofClaim}
          />

          {priorClaim === "yes" ? (
            <SelectField
              className="mt-5"
              name="priorOutcome"
              label="What was the outcome of that prior roof claim?"
              required
              options={PRIOR_OUTCOME_OPTIONS}
              error={errors.priorOutcome}
            />
          ) : null}

          <TextField
            className="mt-5"
            name="claimNumber" maxLength={80}
            label="Claim number (leave blank if not yet filed)"
            error={errors.claimNumber}
          />
          <RadioField
            className="mt-6"
            name="lorContractType"
            label="Which agreement type applies to this claim?"
            hint={<>Emergency covers a loss tied to a declared emergency. Non-emergency covers
              other new losses. Supplemental requests additional payment on an existing claim.
              This choice appears on your letter. Unsure? Call{" "}
              <ProseLink href={telHref}>{site.phone}</ProseLink> before choosing.</>}
            required
            options={LOR_CONTRACT_TYPE_OPTIONS}
            value={lorContractType}
            onValueChange={setLorContractType}
            error={errors.lorContractType}
          />
        </IntakeSection>

        <IntakeSection step="03" title="The loss">
          <div className={`${GRID} grid-cols-[repeat(auto-fit,minmax(180px,1fr))]`}>
            {/* The schema's own bounds, handed to the picker as well, so a
                homeowner reaching for a future date is told by the control
                rather than by a refused form. `noValidate` is on this form, so
                these inform the picker rather than blocking the submit — the
                server check is still the gate. */}
            <TextField name="lossDate" label="Date of loss" required type="date" min={EARLIEST_LOSS_DATE} max={businessToday()} error={errors.lossDate} />
            <SelectField name="cause" label="Cause of loss" required options={CAUSE_OPTIONS} error={errors.cause} />
          </div>
          <TextAreaField
            className="mt-5"
            name="description" maxLength={5000}
            label={'Description of the loss (e.g. "roof damage with leaks inside the home")'}
            required
            size="sm"
            rows={4}
            error={errors.description}
          />
        </IntakeSection>

        <IntakeSection step="04" title="Property address">
          <TextField name="street" maxLength={160} label="Street address" required autoComplete="address-line1" error={errors.street} />
          <TextField className="mt-5" name="street2" maxLength={160} label="Address line 2" autoComplete="address-line2" error={errors.street2} />
          <div className={`${GRID} mt-5 grid-cols-[repeat(auto-fit,minmax(150px,1fr))]`}>
            <TextField name="city" maxLength={80} label="City" required autoComplete="address-level2" error={errors.city} />
            <SelectField name="state" label="State" required defaultValue="Florida" options={STATE_OPTIONS} error={errors.state} />
            <TextField name="zip" label="ZIP code" required inputMode="numeric" autoComplete="postal-code" error={errors.zip} />
          </div>
        </IntakeSection>

        <IntakeSection step="05" title="Contractor information">
          <p className="mb-5 text-[14px] leading-[1.7] text-ink/65">
            Contractors can complete this form with the homeowner. Enter the homeowner&apos;s
            contact details above and your own details here. Homeowners can leave this section blank.
          </p>
          <div className={`${GRID} grid-cols-[repeat(auto-fit,minmax(200px,1fr))]`}>
            <TextField name="contractorName" label="Contractor name" maxLength={80} error={errors.contractorName} />
            <TextField name="contractorCompany" label="Contractor company" maxLength={160} error={errors.contractorCompany} />
            <TextField name="contractorPhone" label="Contractor phone" type="tel" maxLength={40} error={errors.contractorPhone} />
            <TextField name="contractorEmail" label="Contractor email" type="email" maxLength={254} error={errors.contractorEmail} />
          </div>
        </IntakeSection>

        <IntakeSection step="06" title="Referral & documents">
          <SelectField
            name="requestedAdjuster"
            label="Which CMG adjuster are you working with?"
            required
            options={ADJUSTER_OPTIONS}
            error={errors.requestedAdjuster}
          />
          <div className={`${GRID} mt-5 grid-cols-[repeat(auto-fit,minmax(200px,1fr))]`}>
            <TextField
              name="referrerName" maxLength={160}
              label="Referring company & sales rep (if any)"
              placeholder="Company — rep name"
              error={errors.referrerName}
            />
            <TextField name="referrerEmail" maxLength={254} label="Referring rep's email" type="email" error={errors.referrerEmail} />
          </div>
          <p className="mt-[10px] text-[13px] leading-[1.7] text-ink/55">
            These details help us identify the referral. They do not give the
            representative access to your signed letter.
          </p>

          <FileField
            className="mt-5"
            name="documents"
            label="Declarations page & any contractor contract (optional)"
            multiple
            accept={FILE_ACCEPT_ATTRIBUTE}
            hint={`${ACCEPTED_FORMATS} · up to ${MAX_FILES} files · 25 MiB each`}
            onChange={(event) => upload.selectFiles(event.currentTarget.files)}
            error={errors.documents}
          />
          <p className="mt-[10px] text-[13px] leading-[1.7] text-ink/55">
            You can also email copies to{" "}
            <ProseLink href={emailHref}>{site.email}</ProseLink>.
          </p>
        </IntakeSection>

        <IntakeSection step="07" title="Homeowner consent" last>
          <p className="mb-5 text-[14px] leading-[1.7] text-ink/65">
            The homeowner must read and give this consent. Contractor contact details do not replace homeowner consent.
          </p>
          <CheckboxField name="consent" required error={errors.consent}>
            {INTAKE_CONSENT_TEXT}
          </CheckboxField>
        </IntakeSection>
        </fieldset>

        <div className="pt-8">
          <div hidden={upload.locked}>
            <TurnstileWidget resetOn={upload.turnstileReset} />
          </div>
          <p role="status" aria-live="polite" aria-atomic="true" className="text-[14px] leading-[1.65] text-ink/85">
            {upload.progressMessage}
          </p>
          {upload.locked ? (
            <p className="mt-2 text-[13px] leading-[1.65] text-ink/65">
              Do not refresh this page. Keep this tab open until you receive a reference.
            </p>
          ) : null}
          <Button
            type="submit"
            variant="primary"
            size="lg"
            disabled={!upload.ready || pending || malformed}
            aria-busy={pending}
            className="mt-6"
          >
            {upload.buttonLabel}
          </Button>
        </div>
      </form>

      {/* Same copy that used to sit under the submit button, where it was
          read last if at all. In the rail it is in view while the form is
          being filled, which is when "what happens next" is the question.

          The rail is a desktop composition only: it exists to give the 880px
          form a second anchor in a 1248px field. A single-column phone has no
          such strip to resolve, so below 1100px the border, the padding and
          the accent rule all drop and this is what the prototype has — a
          plain paragraph 18px under the submit button.

          The rail's box ends far above the form's, so at 1440 there is empty
          canvas beside the lower two thirds of the fieldsets. That is the
          architecture working, not a gap to fill: the rail's job is to resolve
          the strip's *top*, where the form's first sections are, and stickiness
          means it travels with the reader for the whole 2400px scroll rather
          than being a column of filler. Adding content to reach the footer
          would put copy nobody asked for beside the fields. Leave it. */}
      <aside className="min-w-0 min-[1100px]:sticky min-[1100px]:top-[108px]">
        <div className="min-[1100px]:border min-[1100px]:border-ink/13 min-[1100px]:p-6">
          <span
            aria-hidden="true"
            className="hidden h-px w-10 bg-accent min-[1100px]:block"
          />
          <p className="text-[14px] leading-[1.7] text-ink/62 min-[1100px]:mt-5">
            We&apos;ll prepare the Letter of Representation and send it for e-signature.
            Questions? Call <ProseLink href={telHref}>{site.phone}</ProseLink>.
          </p>
        </div>
      </aside>
    </div>
  );
}
