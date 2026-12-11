import type { ESignCapabilities } from "@/lib/esign/provider";

/**
 * The Settings screen's model, kept pure so every judgement it makes about the
 * environment can be tested against a fabricated environment rather than the one
 * the test happens to run in.
 *
 * WHY NOTHING HERE IS STORED IN THE DATABASE
 *
 * Spec §9 lists Settings as "org info, fee default, LOR template fields". None
 * of the three is workspace data, and a table would have made the screen lie
 * about two of them:
 *
 *   * Org info feeds `src/lib/site.ts`, which is consumed by the six marketing
 *     pages — all statically prerendered. Reading it from Postgres would either
 *     make those pages dynamic (losing the static render the build gates on) or
 *     leave an editor whose saves never reach the site anyone reads. Changing
 *     the licence number is a deploy, and the screen says so.
 *   * The two LOR source PDFs are bundled with the server code. PandaDoc receives
 *     the correct one for one or two homeowners. Only the API and webhook keys
 *     remain in the server environment.
 *   * The fee default is application policy rather than mutable claim data. It
 *     is used as the starting value on a claim with no fee on record, while the
 *     value that actually binds the claim is saved in `claim_financials`. A
 *     policy change is therefore reviewed and deployed from source; an owner
 *     cannot silently rewrite the starting value from a browser session.
 *
 * So this screen is a configuration console: it reports where each value lives,
 * what it currently is, and what changing it takes. Everything on it is derived
 * from real runtime state.
 */

/**
 * CMG's standard contingency fee, confirmed by the owner on 2026-09-17. A
 * vendor-specific rate on the referring partner company overrides it when a
 * claim is accepted, and the binding number for any given claim is the one on
 * that claim's Financials tab. The Letter of Representation never falls back to
 * this constant: dispatch refuses a claim with no saved fee.
 */
export const FEE_PERCENT_DEFAULT = 20;

/**
 * The exact contract the PandaDoc templates must implement. These names are
 * consumed by `lib/esign/lor-dispatch.ts`; changing one here is documentation,
 * not an alias or a runtime mapping, so the Settings screen deliberately names
 * the implementation file beside them.
 */
export const LOR_TEMPLATE_ROLES = ["H1", "H2"] as const;

export const LOR_TEMPLATE_TOKENS = [
  "Claim.Ref",
  "Claim.Carrier",
  "Claim.PolicyNumber",
  "Claim.ClaimNumber",
  "Claim.LossDate",
  "Claim.Cause",
  "Property.Address",
  "Homeowner1.Name",
  "Homeowner2.Name",
  "Policyholders.Name",
  "Homeowner1.Phone",
  "Homeowner1.Email",
  "Claim.EmergencyMark",
  "Claim.NonEmergencyMark",
  "Claim.SupplementalMark",
  "Adjuster.Name",
  "Fee.Percent",
] as const;

export type IntegrationState = "ready" | "attention" | "absent";

export type IntegrationFact = {
  label: string;
  value: string;
  /** Renders muted — for "not set" and other absences. */
  quiet?: boolean;
};

export type Integration = {
  key: string;
  name: string;
  state: IntegrationState;
  /** What is true right now, in one clause. */
  headline: string;
  /** What that means, and what to do about it if anything. */
  detail: string;
  facts: IntegrationFact[];
};

export type TurnstileKeyKind =
  | "absent"
  | "test-pass"
  | "test-block"
  | "test-challenge"
  | "live";

/**
 * Cloudflare's documented dummy keys are a digit, an `x`, a run of zeros and two
 * letters — `1x00000000000000000000AA` as a sitekey,
 * `1x0000000000000000000000000000000AA` as a secret. The leading digit is the
 * behaviour: 1 always passes, 2 always fails, 3 forces an interactive challenge.
 *
 * Matched on shape rather than on a list of literals, so the invisible-widget
 * variants (`…BB`) and any future pair are caught too. A real key cannot collide
 * with this: live keys carry entropy immediately after the `0x` prefix, and this
 * demands at least eighteen zeros there.
 */
export function classifyTurnstileKey(key: string | null): TurnstileKeyKind {
  if (!key) return "absent";

  const match = /^([0-9])x0{18,}[A-Z]{2}$/.exec(key.trim());
  if (!match) return "live";

  if (match[1] === "1") return "test-pass";
  if (match[1] === "2") return "test-block";
  return "test-challenge";
}

const TURNSTILE_BEHAVIOUR: Record<TurnstileKeyKind, string> = {
  absent: "not set",
  "test-pass": "test key — always passes",
  "test-block": "test key — always blocks",
  "test-challenge": "test key — always challenges",
  live: "live key",
};

export type SupabaseProbe = {
  ok: boolean;
  /** Round-trip in milliseconds for the query that was actually run. */
  latencyMs: number | null;
  /** Host and port only — never the key, never the path. */
  origin: string | null;
  local: boolean;
  error: string | null;
};

export type IntegrationEnvironment = {
  supabase: SupabaseProbe;
  resendApiKey: string | null;
  emailFrom: string | null;
  /** Outbox rows still owed a send. Null when the count could not be read. */
  outboxDue: number | null;
  /** Held rows need review before any delivery. Null means count unavailable. */
  outboxHeld: number | null;
  outboxFailed: number | null;
  outboxDead: number | null;
  outboxSent: number | null;
  outboxOldestMs: number | null;
  outboxCutoffDays: number;
  staffRecipientConfigured: boolean | null;
  turnstileSiteKey: string | null;
  turnstileSecretKey: string | null;
  esign: ESignCapabilities;
};

/**
 * The panel, derived entirely from what was measured or read a moment ago.
 * Nothing here is a hardcoded list of "integrations we have" — an entry's state
 * is a function of its inputs, so a key added to the environment changes this
 * screen on the next request.
 */
export function buildIntegrations(env: IntegrationEnvironment): Integration[] {
  return [
    supabaseIntegration(env.supabase),
    resendIntegration(env),
    turnstileIntegration(env.turnstileSiteKey, env.turnstileSecretKey),
    esignIntegration(env.esign),
  ];
}

function supabaseIntegration(probe: SupabaseProbe): Integration {
  const facts: IntegrationFact[] = [
    {
      label: "Endpoint",
      value: probe.origin ?? "not set",
      quiet: probe.origin === null,
    },
    {
      label: "Round trip",
      value: probe.latencyMs === null ? "no answer" : `${probe.latencyMs} ms`,
      quiet: probe.latencyMs === null,
    },
  ];

  if (!probe.ok) {
    return {
      key: "supabase",
      name: "Supabase",
      state: "attention",
      headline: "The database did not answer.",
      detail:
        probe.error ??
        "Every screen in the workspace reads through this. Check that the stack is running and that the URL and publishable key are set.",
      facts,
    };
  }

  return {
    key: "supabase",
    name: "Supabase",
    state: "ready",
    headline: probe.local
      ? "Answering — local Docker stack."
      : "Answering — hosted project.",
    detail: probe.local
      ? "This environment is pointed at the local stack, so nothing here touches production data. The query was run as your own session, so row-level security applied to it."
      : "The query was run as your own session, so row-level security applied to it.",
    facts,
  };
}

function ageLabel(ms: number) {
  if (ms < 60_000) return "under one minute";
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 60) return minutes === 1 ? "1 minute" : `${minutes} minutes`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return hours === 1 ? "1 hour" : `${hours} hours`;
  const days = Math.floor(hours / 24);
  return days === 1 ? "1 day" : `${days} days`;
}

function mailCount(label: string, count: number | null): IntegrationFact {
  return {
    label,
    value: count === null ? "could not be read" : count === 1 ? "1 notification" : `${count} notifications`,
    quiet: count === 0,
  };
}

function resendIntegration(env: IntegrationEnvironment): Integration {
  const {
    resendApiKey, emailFrom, staffRecipientConfigured, outboxDue, outboxOldestMs,
    outboxHeld, outboxFailed, outboxDead, outboxSent, outboxCutoffDays,
  } = env;
  const unreadable = [outboxDue, outboxHeld, outboxFailed, outboxDead, outboxSent].includes(null) ||
    (outboxDue !== 0 && outboxOldestMs === null);
  const expired = outboxCutoffDays > 0 && outboxOldestMs !== null &&
    outboxOldestMs > outboxCutoffDays * 86_400_000;
  const facts: IntegrationFact[] = [
    { label: "From address", value: emailFrom ?? "not set", quiet: emailFrom === null },
    mailCount("Waiting to send", outboxDue),
    { label: "Oldest waiting", value: outboxDue === 0 ? "none"
      : outboxOldestMs === null ? "could not be read" : ageLabel(outboxOldestMs) },
    mailCount("Notifications held for review", outboxHeld),
    mailCount("Failed attempts awaiting retry or review", outboxFailed),
    mailCount("Stopped or expired", outboxDead),
    mailCount("Accepted by provider", outboxSent),
    { label: "Queue age limit", value: outboxCutoffDays === 0 ? "off"
      : outboxCutoffDays === 1 ? "1 day" : `${outboxCutoffDays} days` },
  ];

  const warnings = [
    unreadable && "Some mail counts or dates could not be read. Recheck the connection.",
    staffRecipientConfigured === null && "The staff recipient policy could not be checked.",
    staffRecipientConfigured === false && "Check the staff inbox setting.",
    !!outboxHeld && "Review held messages before sending. Changing the inbox does not release them.",
    !!outboxFailed && "Check failed attempts before the next retry.",
    !!outboxDead && "Review stopped messages. The system will not retry them.",
    expired && "The oldest waiting message is past the queue age limit.",
  ].filter(Boolean);
  const detail = [
    !resendApiKey && "Messages stay in the queue while sending is off.",
    ...warnings,
    "Waiting includes held messages and failed attempts. Provider acceptance does not confirm inbox delivery.",
    outboxCutoffDays > 0 && "The next send attempt stops messages older than the age limit. Invitations may expire sooner.",
  ].filter(Boolean).join(" ");

  return {
    key: "resend",
    name: "Resend",
    state: warnings.length ? "attention" : resendApiKey ? "ready" : "absent",
    headline: !resendApiKey ? "Sending is off. No API key is configured."
      : warnings.length ? "Sending is configured. Check the queue."
      : "Sending is configured.",
    detail,
    facts,
  };
}

function turnstileIntegration(
  siteKey: string | null,
  secretKey: string | null,
): Integration {
  const site = classifyTurnstileKey(siteKey);
  const secret = classifyTurnstileKey(secretKey);

  const facts: IntegrationFact[] = [
    {
      label: "Site key",
      value: TURNSTILE_BEHAVIOUR[site],
      quiet: site === "absent",
    },
    {
      label: "Secret key",
      value: TURNSTILE_BEHAVIOUR[secret],
      quiet: secret === "absent",
    },
  ];

  if (site === "absent" || secret === "absent") {
    return {
      key: "turnstile",
      name: "Turnstile",
      state: "attention",
      headline: "Incomplete, so the public forms refuse every submission.",
      detail:
        "Verification fails closed: a missing secret is treated as a failed challenge, so intake and contact submissions are rejected. Set both NEXT_PUBLIC_TURNSTILE_SITE_KEY and TURNSTILE_SECRET_KEY.",
      facts,
    };
  }

  if (site !== "live" || secret !== "live") {
    return {
      key: "turnstile",
      name: "Turnstile",
      state: "attention",
      headline: "Running on Cloudflare's test keys.",
      detail:
        "These are the documented dummy keys. They behave predictably for development and give the intake and contact forms no bot protection whatsoever. Swap in the real pair from the Cloudflare dashboard before the site takes public traffic.",
      facts,
    };
  }

  return {
    key: "turnstile",
    name: "Turnstile",
    state: "ready",
    headline: "Live keys — the public forms are protected.",
    detail:
      "Every intake, contact and referral submission is verified server-side before anything is written, and a failed verification is refused rather than logged.",
    facts,
  };
}

function esignIntegration(esign: ESignCapabilities): Integration {
  const facts: IntegrationFact[] = [
    { label: "Provider", value: esign.mode === "pandadoc" ? "PandaDoc" : "Manual" },
    {
      label: "LOR template",
      value: "bundled PDF",
    },
    {
      label: "Webhook key",
      value: esign.webhookConfigured ? "configured" : "not set",
      quiet: !esign.webhookConfigured,
    },
  ];

  if (esign.mode === "manual") {
    return {
      key: "esign",
      name: "E-signature",
      state: "absent",
      headline: "Manual mode — CMG sends the letter itself.",
      detail:
        "With no PANDADOC_API_KEY the manual provider is active. Staff send the Letter of Representation outside the system and upload the signed copy, which still satisfies the gate on advancing a claim to LOR signed. Nothing is blocked; the step is just not automated.",
      facts,
    };
  }

  return {
    key: "esign",
    name: "E-signature",
    state: esign.webhookConfigured ? "ready" : "attention",
    headline: esign.webhookConfigured
      ? "PandaDoc — letters are sent and signatures come back automatically."
      : "PandaDoc can send, but signatures will not come back.",
    detail: esign.webhookConfigured
      ? "Sending uploads the correct bundled LOR PDF, fills the claim fields and emails every signer. The signed PDF returns by webhook and advances the claim on its own."
      : "Without PANDADOC_WEBHOOK_SHARED_KEY the webhook endpoint refuses every delivery, so a completed signature never reaches the claim. Set the shared key to close the loop.",
    facts,
  };
}
