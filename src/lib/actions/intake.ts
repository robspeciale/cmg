"use server";

import { headers } from "next/headers";
import { checkFormRateLimits, rateLimitResult, clientIpFromHeaders, inetOrNull, RATE_LIMITS } from "@/lib/rate-limit";
import { createAdminClient } from "@/lib/supabase/admin";
import { verifyTurnstile } from "@/lib/turnstile";
import { parseIntakeInput } from "@/lib/intake/submission";
import { resolveIntakeReferral } from "@/lib/intake/referral";
import { parseIntakeManifest } from "@/lib/intake/manifest";
import { prepareIntakeSession, finalizeIntakeSession, uploadTokenHash, validUploadCapability } from "@/lib/intake/upload-session";
import type { IntakeStartState, IntakeFinalizeState } from "@/lib/intake/upload-types";
import { fieldErrorsFrom, GENERIC_ERROR, invalid, type FormState } from "./types";
import { PUBLIC_VERIFICATION_ERROR, submissionRefused } from "./public-form-errors";

export async function submitIntake(_previous: FormState, formData: FormData): Promise<IntakeStartState> {
  const requestHeaders = await headers();
  const ip = clientIpFromHeaders(requestHeaders);
  const ipInet = inetOrNull(ip);

  const rawEmail = String(formData.get("email") ?? "").trim();
  const withinLimits = await checkFormRateLimits({
    ipRule: RATE_LIMITS.intakeIp,
    emailRule: RATE_LIMITS.intakeEmail,
    ip,
    email: rawEmail.length > 0 ? rawEmail : null,
  });
  if (!withinLimits) return submissionRefused(withinLimits);

  const turnstile = await verifyTurnstile(
    formData.get("cf-turnstile-response"),
    ipInet,
  );
  if (!turnstile.ok) {
    console.warn("[intake] turnstile rejected", { reason: turnstile.reason });
    return { status: "error", message: PUBLIC_VERIFICATION_ERROR };
  }

  const parsed = parseIntakeInput(formData);
  if (!parsed.success) return invalid(fieldErrorsFrom(parsed.error));
  const metadata = parseIntakeManifest(formData);
  if (!metadata) return invalid({ documents: "Choose up to ten supported files of 25 MB or less. Check your files and submit again." });

  try {
    const admin = createAdminClient();
    const referral = await resolveIntakeReferral(admin, formData.get("vendorReferralCode"));
    if (!referral.ok) return invalid({ vendorReferralCode: "This referral link is unavailable." });
    return await prepareIntakeSession(admin, parsed.data, metadata, ipInet, referral.partner);
  } catch {
    // Reservations remain available to the cleanup worker after a failed call.
    console.error("[intake] upload preparation failed");
    return { status: "error", message: GENERIC_ERROR };
  }
}

export async function finalizeIntakeUpload(id: string, token: string): Promise<IntakeFinalizeState> {
  const requestHeaders = await headers();
  const ip = clientIpFromHeaders(requestHeaders);
  const ipAllowed = await rateLimitResult(RATE_LIMITS.intakeFinalizeIp, ip);
  if (!ipAllowed) return submissionRefused(ipAllowed);
  if (!validUploadCapability(id, token)) return { status: "error", message: GENERIC_ERROR };
  const tokenAllowed = await rateLimitResult(RATE_LIMITS.intakeFinalizeToken, uploadTokenHash(token));
  if (!tokenAllowed) return submissionRefused(tokenAllowed);
  // The capability can exist only after rate limit, Turnstile, and validation.
  // A retry does not consume the original single-use Turnstile token again.
  try {
    return await finalizeIntakeSession(createAdminClient(), id, token);
  } catch {
    console.error("[intake] confirmation unavailable");
    return { status: "error", message: "We could not confirm this intake. Keep this tab open and use the retry button." };
  }
}
