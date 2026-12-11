// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { hashInviteToken, inviteUrl } from "@/lib/auth/invite-token";
import { deliverClaimed, type ClaimedRow, type SendMessage } from "./delivery";
import { supabaseOutboxStore } from "./outbox";

vi.mock("server-only", () => ({}));

const now = Date.parse("2026-12-11T15:00:00Z");
const hours = (h: number) => new Date(now + h * 3_600_000).toISOString();
const token = "a".repeat(43);
const email = "test@example.invalid";
const claimRef = "CMG-2026-0001";
const live = { expires_at: hours(1), accepted_at: null, email };
const partner = { status: "active", name: "Example", contact_email: email };
const currentClaim = { status: "under_review", partner, claimants: [{ email }] };

function invite(): ClaimedRow {
  return {
    id: "fixture", lease_token: "lease", attempts: 1, recipient_email: email,
    created_at: hours(-71), template: "invite",
    payload: { inviteUrl: inviteUrl(token), expiresInHours: 72, firstName: "Test", audience: "customer", claimRef },
  };
}

function status(template: string): ClaimedRow {
  return {
    ...invite(), template,
    payload: {
      claimRef, statusLabel: "Under review", firstName: "Test", statusMeaning: "We are reviewing your claim.",
      companyName: "Example", homeownerName: "Test", portalUrl: "https://example.test/portal",
      partnerUrl: "https://example.test/partner",
    },
  };
}

async function deliver(row: ClaimedRow, data: unknown, error: unknown = null) {
  const rpc = vi.fn(async (name: string, args: unknown) => {
    if (name === "claim_outbox_batch_v2") return { data: [row], error: null };
    if (name === "settle_outbox_claim_v2" && args) return { data: true, error: null };
    throw new Error("Unexpected RPC");
  });
  const eq = vi.fn().mockReturnThis();
  const from = vi.fn(() => ({ select: () => ({ eq, maybeSingle: async () => ({ data, error }) }) }));
  const store = supabaseOutboxStore({ rpc, from } as unknown as Parameters<typeof supabaseOutboxStore>[0]);
  const send = vi.fn<SendMessage>(async () => {});
  const report = await deliverClaimed(store, send, { limit: 1 });
  expect(rpc).toHaveBeenCalledTimes(2);
  const outcome = rpc.mock.calls[1][1];
  expect(outcome).toMatchObject({ p_id: row.id, p_token: row.lease_token });
  return { send, report, outcome, from, eq };
}

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://example.test");
  vi.stubEnv("OUTBOX_MAX_AGE_DAYS", "7");
  vi.spyOn(Date, "now").mockReturnValue(now);
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

describe("recheck the queued message after claiming it", () => {
  it("rebuilds the invitation with the current site origin and drops obsolete URL details", async () => {
    const row = invite();
    const { send } = await deliver({
      ...row,
      payload: { ...(row.payload as object), inviteUrl: `https://old.example.test/invite/${token}?old=true` },
    }, live);
    expect(send).toHaveBeenCalledOnce();
    const { html } = send.mock.calls[0][0];
    expect(html).toContain(`href="${inviteUrl(token)}"`);
    expect(html).not.toContain("old.example.test");
    expect(html).not.toContain("old=true");
  });

  it.each([
    ["replaced", { ...live, expires_at: hours(-1) }],
    ["exact expiry", { ...live, expires_at: hours(0) }],
    ["already accepted", { ...live, accepted_at: hours(-2) }],
    ["changed recipient", { ...live, email: "other@example.invalid" }],
    ["missing", null],
  ] as const)("stops a %s invitation without contacting the provider", async (_name, source) => {
    const { report, send, outcome } = await deliver(invite(), source);
    expect(send).not.toHaveBeenCalled();
    expect(report).toMatchObject({ stale: 1, dead: 1, sent: 0 });
    expect(outcome).toMatchObject({ p_outcome: "dead", p_retry_seconds: null });
  });

  it("stops a four-day-old invitation even though the queue cutoff is seven days", async () => {
    const { send, from, report } = await deliver({ ...invite(), created_at: hours(-96) }, { ...live, expires_at: hours(-24) });
    expect(from).toHaveBeenCalledWith("invites");
    expect(send).not.toHaveBeenCalled();
    expect(report.stale).toBe(1);
  });

  it.each([-71, 0])("shows the recorded Eastern expiration for an invite queued %i hours from now", async (created) => {
    const source = { ...live, expires_at: hours(created + 72) };
    const { report, send, eq } = await deliver({ ...invite(), created_at: hours(created) }, source);
    expect(eq).toHaveBeenCalledWith("token_hash", hashInviteToken(token));
    expect(report.sent).toBe(1);
    const message = send.mock.calls[0][0];
    expect(message.text.replace(/\s+/g, " ")).toContain(
      created === 0 ? "Dec 14, 2026, 10:00:00 AM EST" : "Dec 11, 2026, 11:00:00 AM EST",
    );
    expect(message.text).not.toContain("in 72 hours");
    expect(message.subject).not.toContain(token);
  });

  it.each(["claim_status_update", "partner_status_update"])("stops superseded %s messages", async (template) => {
    const { send, report, eq } = await deliver(status(template), { ...currentClaim, status: "lor_signed" });
    expect(eq).toHaveBeenCalledWith("claim_ref", claimRef);
    expect(report).toMatchObject({ dead: 1, stale: 1 });
    expect(send).not.toHaveBeenCalled();
  });

  it.each(["claim_status_update", "partner_status_update"])("sends a current %s once", async (template) => {
    const { send, report, eq } = await deliver(status(template), currentClaim);
    if (template === "claim_status_update") expect(eq).toHaveBeenCalledWith("claimants.is_primary", true);
    expect(send).toHaveBeenCalledOnce();
    expect(report.sent).toBe(1);
  });

  it.each([
    ["removed", null],
    ["inactive", { ...partner, status: "inactive" }],
    ["different company", { ...partner, name: "Other" }],
    ["changed address", { ...partner, contact_email: "new@example.invalid" }],
    ["lost address", { ...partner, contact_email: null }],
  ] as const)("stops partner notices for a %s recipient", async (_name, company) => {
    const result = await deliver(status("partner_status_update"), { ...currentClaim, partner: company });
    expect(result.report).toMatchObject({ dead: 1, stale: 1, sent: 0 });
    expect(result.send).not.toHaveBeenCalled();
  });

  it.each([
    ["missing", []],
    ["corrected", [{ email: "corrected@example.invalid" }]],
    ["ambiguous", [{ email }, { email: "another@example.invalid" }]],
  ] as const)("stops claim notices when the primary recipient is %s", async (_name, claimants) => {
    const result = await deliver(status("claim_status_update"), { ...currentClaim, claimants });
    expect(result.report).toMatchObject({ dead: 1, stale: 1, sent: 0 });
    expect(result.send).not.toHaveBeenCalled();
  });

  it.each(["invite", "claim_status_update", "partner_status_update"])("retries a temporary %s lookup failure without disclosing it", async (template) => {
    const row = template === "invite" ? invite() : status(template);
    const { send, report, outcome } = await deliver(row, null, { message: "private database detail" });
    expect(send).not.toHaveBeenCalled();
    expect(report).toMatchObject({ dead: 0, failed: 1, stale: 0 });
    expect(outcome).toMatchObject({ p_outcome: "failed", p_retry_seconds: 60 });
    expect(JSON.stringify(outcome)).not.toContain("private database detail");
  });
});
