import { z } from "zod";
import {
  optionalEmail,
  optionalText,
  requiredName,
  requiredPhone,
  turnstileToken,
} from "./shared";

/**
 * Snapshot written to `consents.consent_text`. Quotes the disclosure the form
 * actually renders above the submit button, so the stored record matches what
 * the submitter saw. Only written when an email address is supplied —
 * `consents.email` is NOT NULL, and this form collects no SMS consent.
 */
export const CONTACT_CONSENT_TEXT =
  'Submitted the "Request a free review" form on the CMG Property Solutions website, ' +
  "asking CMG to contact me about my property damage at the phone number and email " +
  'address I provided. Disclosure shown at submission: "No fee unless we recover. ' +
  'We reply within one business day."';

export const CONTRACTOR_CONSENT_TEXT =
  'Submitted the "Contractor inquiry" form on the CMG Property Solutions website. ' +
  "I asked CMG to contact me about a referral partnership using the phone and email I provided.";

export const contactSchema = z.object({
  name: requiredName("Full name"),
  phone: requiredPhone(),
  email: optionalEmail,
  message: optionalText(4000),
  turnstileToken,
});

export type ContactInput = z.infer<typeof contactSchema>;

const reviewSchema = contactSchema.transform((fields) => ({ ...fields, contractor: false as const }));

const contractorSchema = contactSchema.extend({
  company: z.string().trim().min(1, "Enter your company name.").max(160),
  territory: z.string().trim().min(1, "Enter the area your company serves.").max(160),
  message: optionalText(3600),
}).transform((fields) => ({ ...fields, contractor: true as const }));

export function parseContactInput(form: FormData) {
  const fields = {
    name: form.get("name") ?? "",
    phone: form.get("phone") ?? "",
    email: form.get("email") ?? "",
    message: form.get("message") ?? "",
    turnstileToken: form.get("cf-turnstile-response") ?? "",
  };
  if (form.get("interest") !== "contractor") return reviewSchema.safeParse(fields);
  return contractorSchema.safeParse({
    ...fields,
    company: form.get("company") ?? "",
    territory: form.get("territory") ?? "",
  });
}

export const contactFieldNames = [
  "name",
  "phone",
  "email",
  "message",
  "company",
  "territory",
] as const;

export type ContactFieldName = (typeof contactFieldNames)[number];
