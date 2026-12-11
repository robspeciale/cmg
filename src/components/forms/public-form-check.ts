import { invalid, type FormState } from "@/lib/actions/types";

/** Give immediate feedback without spending a submission or resetting verification.
 * The server still checks every value against the full schema. */
export function publicFormProblem(form: HTMLFormElement, data: FormData): FormState | null {
  const errors: Record<string, string> = {};
  for (const field of form.elements) {
    if (!(field instanceof HTMLInputElement || field instanceof HTMLSelectElement ||
      field instanceof HTMLTextAreaElement) || !field.willValidate || !field.name) continue;

    const { name, type, validity } = field;
    const value = String(data.get(name) ?? "").trim();
    if (field.required && !value) {
      errors[name] = type === "radio" ? "Choose an answer."
        : type === "checkbox" ? "The homeowner must agree before we can accept the intake."
        : "This field is required.";
    } else if (!value) continue;
    else if (type === "email" && (validity.typeMismatch || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(value))) {
      errors[name] = "Enter a valid email address.";
    } else if (type === "tel" && value.replace(/\D/g, "").length < 7) {
      errors[name] = "Enter a phone number with at least seven digits.";
    } else if ((name === "initials" || name === "secondInitials") && !/^[A-Za-z]{1,6}$/.test(value)) {
      errors[name] = "Enter up to six letters.";
    } else if (name === "secondEmail" && value.toLowerCase() === String(data.get("email")).trim().toLowerCase()) {
      errors[name] = "Use a different email address for the second person on the policy.";
    } else if (name === "zip" && !/^\d{5}(-\d{4})?$/.test(value)) {
      errors[name] = "Enter a 5-digit ZIP code.";
    } else if (name === "description" && value.length < 5) {
      errors[name] = "Describe the damage in at least five characters.";
    } else if (!validity.valid) {
      errors[name] = field.validationMessage;
    }
  }
  if (Object.keys(errors).length) return invalid(errors);
  if (!String(data.get("cf-turnstile-response") ?? "").trim()) {
    return { status: "error", message: "Complete the verification check above the submit button, then try again." };
  }
  return null;
}
