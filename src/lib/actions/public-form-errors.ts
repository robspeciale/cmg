import type { FormState } from "./types";

export function submissionRefused(result: false | null): FormState {
  return {
    status: "error",
    message: result === false
      ? "We received several submissions. Please wait one hour before trying again, or call us."
      : "We could not check your request right now. Keep this tab open and try again, or call us.",
  };
}

export const PUBLIC_VERIFICATION_ERROR =
  "We could not verify your request. Complete the verification check again and resubmit this form.";
