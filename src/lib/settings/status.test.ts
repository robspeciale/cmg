// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadIntegrations } from "./status";

const stub = vi.hoisted(() => ({
  select: vi.fn(), limit: vi.fn(), eq: vi.fn(), order: vi.fn(), statuses: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({ from: () => ({ select: stub.select }) }),
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/esign", () => ({ esignCapabilities: () => ({ mode: "manual", ready: true }) }));
vi.mock("@/lib/email/outbox", () => ({
  countOutboxHeld: async () => 1, staffRecipientAllowed: async () => true, resendApiKey: () => "configured",
}));
vi.mock("@/lib/email/delivery", () => ({ outboxMaxAgeDays: () => 2 }));

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
  vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-12-11T16:00:00Z"));
  stub.select.mockReturnValue({ in: stub.statuses, eq: stub.eq });
  stub.statuses.mockReturnValue({ order: stub.order });
  stub.order.mockReturnValue({ limit: stub.limit });
  stub.limit.mockResolvedValue({ count: 4, error: null, data: [{ created_at: "2026-12-08T16:00:00Z" }] });
  stub.eq.mockImplementation(async (_key: string, state: string) => ({
    count: state === "sent" ? 7 : 0, error: null,
  }));
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); vi.clearAllMocks(); });

describe("Settings mail queue", () => {
  it("reads the oldest waiting timestamp and counts without loading messages", async () => {
    const mail = (await loadIntegrations()).find((entry) => entry.key === "resend")!;
    expect(stub.select.mock.calls.map(([field]) => field)).toEqual(["created_at", "id", "id", "id"]);
    expect(stub.statuses).toHaveBeenCalledWith("status", ["pending", "failed"]);
    expect(stub.order).toHaveBeenCalledWith("created_at", { ascending: true });
    expect(stub.limit).toHaveBeenCalledWith(1);
    expect(mail.facts).toContainEqual({ label: "Oldest waiting", value: "3 days" });
    expect(mail.facts).toContainEqual({ label: "Queue age limit", value: "2 days" });
    expect(mail.detail).toContain("past the queue age limit");
  });

  it("keeps other counts available when the waiting query fails", async () => {
    stub.limit.mockRejectedValueOnce(new Error("offline"));
    const mail = (await loadIntegrations()).find((entry) => entry.key === "resend")!;
    expect(mail.state).toBe("attention");
    expect(mail.facts).toContainEqual(expect.objectContaining({ label: "Waiting to send", value: "could not be read" }));
    expect(mail.facts).toContainEqual(expect.objectContaining({ label: "Accepted by provider", value: "7 notifications" }));
  });
});
