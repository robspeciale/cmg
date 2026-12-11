import { requiredEmail, requiredName } from "@/lib/validators/shared";

export const signerFields = [
  "firstName1", "lastName1", "email1", "firstName2", "lastName2", "email2",
  "signerCount", "verifiedSigners",
] as const;

export function readSigners(form: FormData) {
  const count = form.get("signerCount");
  const fieldErrors: Record<string, string> = {};
  const signers: { firstName: string; lastName: string; email: string }[] = [];
  if (count !== "1" && count !== "2") fieldErrors.signerCount = "Choose the number of policyholders.";
  for (const index of count === "2" ? [1, 2] : [1]) {
    const first = requiredName("First name").safeParse(form.get("firstName" + index));
    const last = requiredName("Last name").safeParse(form.get("lastName" + index));
    const email = requiredEmail.safeParse(String(form.get("email" + index) ?? "").trim().toLowerCase());
    if (!first.success) fieldErrors["firstName" + index] = "Enter the first name as shown on the policy.";
    if (!last.success) fieldErrors["lastName" + index] = "Enter the last name as shown on the policy.";
    if (!email.success) fieldErrors["email" + index] = "Enter a valid email address.";
    if (first.success && last.success && email.success) {
      if (signers[0]?.email === email.data) fieldErrors.email2 = "Each signer needs a separate email address.";
      signers.push({ firstName: first.data, lastName: last.data, email: email.data });
    }
  }
  if (form.get("verifiedSigners") !== "yes") {
    fieldErrors.verifiedSigners = "Check the policy and confirm each signer’s details.";
  }
  return { signers, fieldErrors };
}
