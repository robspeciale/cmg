"use client";

import { useActionState, useState } from "react";
import { SelectField, TextField } from "@/components/forms/controls";
import { PasswordField } from "@/components/forms/password-field";
import { changePassword, updateProfile } from "@/lib/actions/portal";
import { idleState, resilient } from "@/lib/actions/types";
import type { PortalProfile } from "@/lib/portal/queries";
import { FormFeedback, SubmitButton } from "./form-controls";

/**
 * Name and phone. `noValidate` for the reason every form in this codebase
 * carries it: Chrome's native bubble stops at the first invalid field and
 * bypasses the inline error system entirely, so a form that kept it would refuse
 * in a different visual language from every other form in the product.
 *
 * Each field re-seeds from `state.values` first and the stored profile second.
 * That order is what makes a refusal keep the edit: React 19 resets a form when
 * its action resolves, so without the echo a rejected phone number would snap
 * back to the old one under a message asking the person to fix the new one.
 * On success `values` is absent and the fields re-seed from the server — which
 * is now the value that was just saved.
 */
export function ProfileForm({
  profile,
  email,
}: {
  profile: PortalProfile;
  email: string | null;
}) {
  const [state, formAction] = useActionState(resilient(updateProfile), idleState);
  const savedContact = profile.phone_preference_set ? (profile.phone ? "phone" : "email") : "keep";
  const initialContact = state.values?.contact ?? savedContact;
  const [contact, setContact] = useState(initialContact);

  return (
    <form action={formAction} noValidate>
      <div className="grid gap-[18px] sm:grid-cols-2">
        <TextField
          name="firstName"
          label="First name"
          required
          autoComplete="given-name"
          maxLength={80}
          defaultValue={state.values?.firstName ?? profile.first_name ?? ""}
          error={state.fieldErrors?.firstName}
        />
        <TextField
          name="lastName"
          label="Last name"
          required
          autoComplete="family-name"
          maxLength={80}
          defaultValue={state.values?.lastName ?? profile.last_name ?? ""}
          error={state.fieldErrors?.lastName}
        />
        <SelectField
          name="contact"
          label="How CMG may contact you"
          defaultValue={initialContact}
          onChange={(event) => setContact(event.currentTarget.value)}
          options={[
            ...(!profile.phone_preference_set ? [{ value: "keep", label: "Keep each claim’s contact details" }] : []),
            { value: "phone", label: "Phone and email" },
            { value: "email", label: "Email only" },
          ]}
          error={state.fieldErrors?.contact}
          hint="This choice applies to every claim linked to your account."
          className="sm:col-span-2"
        />
        {contact === "phone" ? (
          <TextField
            name="phone"
            label="Phone"
            type="tel"
            required
            autoComplete="tel"
            maxLength={40}
            defaultValue={state.values?.phone ?? profile.phone ?? ""}
            error={state.fieldErrors?.phone}
            className="sm:col-span-2"
          />
        ) : null}
      </div>

      {/* Email is shown and not editable, and the sentence says why rather than
          leaving a greyed-out box to be argued with. Changing a sign-in address
          re-points an account, which is a support action with an identity check
          behind it, not a text field. */}
      <p className="mt-[18px] text-[13px] leading-[1.7] text-ink/55">
        You sign in as <span className="text-ink/72">{email ?? "—"}</span>. To change
        the address on your account, call us — we verify it with you first.
      </p>

      <div className="mt-[20px]">
        <SubmitButton pendingLabel="Saving…">Save changes</SubmitButton>
      </div>

      <FormFeedback state={state} />
    </form>
  );
}

/**
 * Change the password.
 *
 * Nothing is ever re-seeded here, and the omission is the point: `values` exists
 * to hand back what a person typed, and all three fields are secrets — echoing
 * them would put a password into rendered HTML and into the React payload on the
 * wire to save retyping something a password manager fills anyway. The action
 * returns no `values` for this form for the same reason.
 *
 * `autoComplete` is spelled out per field so a password manager offers to update
 * the stored entry rather than treating this as a second login form.
 */
export function PasswordForm({ email }: { email: string | null }) {
  const [state, formAction] = useActionState(resilient(changePassword), idleState);

  return (
    <form action={formAction} noValidate>
      <input
        type="email"
        name="username"
        autoComplete="username"
        value={email ?? ""}
        readOnly
        hidden
        tabIndex={-1}
      />
      <div className="grid gap-[18px]">
        <PasswordField
          name="currentPassword"
          label="Current password"
          required
          autoComplete="current-password"
          error={state.fieldErrors?.currentPassword}
        />
        <PasswordField
          name="newPassword"
          label="New password"
          required
          autoComplete="new-password"
          error={state.fieldErrors?.newPassword}
          hint="At least 12 characters, with upper and lower case letters and a number."
        />
        <PasswordField
          name="confirmPassword"
          label="Repeat the new password"
          required
          autoComplete="new-password"
          error={state.fieldErrors?.confirmPassword}
        />
      </div>

      <div className="mt-[20px]">
        <SubmitButton pendingLabel="Changing…">Change password</SubmitButton>
      </div>

      <FormFeedback state={state} />
    </form>
  );
}
