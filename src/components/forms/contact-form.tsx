"use client";

import { startTransition, useEffect, useRef, useState } from "react";
import { submitContact } from "@/lib/actions/contact";
import { idleState, type FormState } from "@/lib/actions/types";
import { site, telHref } from "@/lib/site";
import { ProseLink } from "@/components/marketing/prose-link";
import { Button } from "@/components/ui/button";
import { TextAreaField, TextField } from "./controls";
import {
  FormAlert,
  formAlertMessage,
  SuccessBody,
  SuccessPanel,
} from "./form-feedback";
import { TurnstileWidget } from "./turnstile";
import { publicFormProblem } from "./public-form-check";
import { useFormReady } from "./use-form-ready";

export function ContactForm({ contractor = false }: { contractor?: boolean }) {
  const ready = useFormReady();
  const [state, setState] = useState<FormState>(idleState);
  const [pending, setPending] = useState(false);
  const [verificationReset, setVerificationReset] = useState(0);

  const formRef = useRef<HTMLFormElement>(null);
  const successRef = useRef<HTMLDivElement>(null);
  const alertRef = useRef<HTMLDivElement>(null);

  function submit(form: HTMLFormElement) {
    if (!ready || pending) return;
    const data = new FormData(form);
    const problem = publicFormProblem(form, data);
    if (problem) {
      setState(problem);
      return;
    }
    setPending(true);
    startTransition(async () => {
      let result: FormState;
      try {
        result = await submitContact(idleState, data);
      } catch {
        result = {
          status: "error",
          message: "We could not confirm your request. Your answers are still here. Call us to check before submitting again.",
        };
      }
      if (result.status !== "success") setVerificationReset((n) => n + 1);
      setPending(false);
      setState(result);
    });
  }

  useEffect(() => {
    if (state.status === "success") {
      successRef.current?.focus();
      return;
    }

    if (state.status !== "error") return;

    const firstInvalid = formRef.current?.querySelector<HTMLElement>(
      '[aria-invalid="true"]',
    );
    (firstInvalid ?? alertRef.current)?.focus();
  }, [state]);

  if (state.status === "success") {
    return (
      <SuccessPanel heading="Request received." ref={successRef}>
        {contractor ? (
          <SuccessBody>We&apos;ll call you within one business day to discuss a referral partnership.</SuccessBody>
        ) : (
          <SuccessBody>
            An adjuster will call you within one business day. If the damage is urgent —
            water still coming in, structure unsafe — call{" "}
            <ProseLink href={telHref}>{site.phone}</ProseLink> now.
          </SuccessBody>
        )}
      </SuccessPanel>
    );
  }

  const errors = state.fieldErrors ?? {};

  return (
    <form
      ref={formRef}
      method="post"
      onSubmit={(event) => { event.preventDefault(); submit(event.currentTarget); }}
      noValidate
      className="border border-ink/13 bg-surface/55 p-[clamp(24px,3vw,40px)]"
    >
      <h2 className="mb-[26px] text-[21px] font-medium leading-[1.2] tracking-[-0.02em]">
        {contractor ? "Contractor inquiry" : "Request a free review"}
      </h2>

      <FormAlert message={formAlertMessage(state)} ref={alertRef} />
      <noscript>Enable JavaScript to submit this form, or call us instead.</noscript>

      <fieldset disabled={!ready || pending} className="m-0 min-w-0 border-0 p-0">
        {contractor ? (
          <>
            <input type="hidden" name="interest" value="contractor" />
            <TextField name="company" label="Company name" required autoComplete="organization"
              maxLength={160} className="mb-5" error={errors.company} />
            <TextField name="territory" label="Cities or counties you serve" required
              maxLength={160} className="mb-5" error={errors.territory} />
          </>
        ) : null}
        <div className="grid grid-cols-[repeat(auto-fit,minmax(160px,1fr))] gap-5">
          <TextField
            name="name"
            label="Full name"
            required
            type="text"
            autoComplete="name"
            maxLength={80}
            error={errors.name}
          />
          <TextField
            name="phone"
            label="Phone"
            required
            type="tel"
            autoComplete="tel"
            maxLength={40}
            error={errors.phone}
          />
        </div>

        <TextField
          name="email"
          label="Email"
          type="email"
          autoComplete="email"
          maxLength={254}
          className="mt-5"
          error={errors.email}
        />

        <TextAreaField
          name="message"
          label={contractor ? "What would you like to know?" : "What happened?"}
          maxLength={contractor ? 3600 : 4000}
          className="mt-5"
          size="md"
          rows={5}
          placeholder={contractor ? "Tell us about your work. Leave out homeowner and policy details."
            : "When the damage occurred, what was affected, and whether you've already filed or heard from your carrier."}
          error={errors.message}
        />
      </fieldset>

      <div className="mt-6">
        <TurnstileWidget resetOn={verificationReset} />
      </div>

      <Button
        type="submit"
        variant="primary"
        size="md"
        disabled={!ready || pending}
        aria-busy={pending}
        className="mt-[26px] w-full"
      >
        {pending ? "Sending your request…" : contractor ? "Send contractor inquiry" : "Request my free review"}
      </Button>

      <p className="mt-4 text-[13px] leading-[1.7] text-ink/55">
        {contractor ? "By sending this form, you ask CMG to contact you about a referral partnership. We reply within one business day."
          : "No fee unless we recover. We reply within one business day."}
      </p>
    </form>
  );
}
