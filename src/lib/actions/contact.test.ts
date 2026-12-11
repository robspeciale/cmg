import { beforeEach, describe, expect, it, vi } from "vitest";

const stub = vi.hoisted(() => ({ commit: vi.fn(), send: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/lib/rate-limit", () => ({
  RATE_LIMITS: { contactIp: {}, contactEmail: {} },
  checkFormRateLimits: async () => true,
  clientIpFromHeaders: () => "unknown", inetOrNull: () => null,
}));
vi.mock("@/lib/turnstile", () => ({ verifyTurnstile: async () => ({ ok: true }) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));
vi.mock("./submission-transactions", () => ({ submitContactUnit: stub.commit }));
vi.mock("@/lib/email/outbox", () => ({
  dispatchOutbox: stub.send, outboxRows: (rows: unknown) => rows, staffInbox: () => "staff@example.invalid",
}));

import { submitContact } from "./contact";
import { idleState } from "./types";

function inquiry() {
  const form = new FormData();
  for (const [name, value] of Object.entries({
    name: "Test Contractor", email: "test@example.com", phone: "4075550101", message: "Start a partnership",
    company: "Fixture Roofing", territory: "Orlando", interest: "contractor", "cf-turnstile-response": "mock-token",
  })) form.set(name, value);
  return form;
}

describe("contractor inquiries", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    stub.commit.mockResolvedValue({ outbox_ids: ["one", "two"] });
  });

  it("stores the company, territory and correct consent and queues both notifications together", async () => {
    const result = await submitContact(idleState, inquiry());
    expect(result.status).toBe("success");
    const record = stub.commit.mock.calls[0][1];
    expect(record.lead.message).toContain("Fixture Roofing");
    expect(record.lead.message).toContain("Orlando");
    expect(record.lead.message).toContain("Start a partnership");
    expect(record.consent.consent_text).toMatch(/referral partnership/);
    expect(record.outbox).toMatchObject([
      { message: { template: "lead_staff_alert", payload: { contractor: true, message: record.lead.message } } },
      { message: { template: "lead_auto_reply", payload: { contractor: true } } },
    ]);
    expect(stub.send).toHaveBeenCalledOnce();
  });

  it.each(["company", "territory"])("rejects missing %s before saving", async (name) => {
    const form = inquiry();
    form.delete(name);
    const result = await submitContact(idleState, form);
    expect(result.fieldErrors?.[name]).toBeDefined();
    expect(stub.commit).not.toHaveBeenCalled();
    expect(stub.send).not.toHaveBeenCalled();
  });
});
