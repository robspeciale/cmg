import { afterEach, beforeEach, expect, it, vi } from "vitest";

const stub = vi.hoisted(() => ({ signOut: vi.fn(), audit: vi.fn(), getClaims: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ redirect: (path: string) => { throw new Error(path); } }));
vi.mock("@/lib/authz", () => ({ requireOpenPath: vi.fn() }));
vi.mock("@/lib/rate-limit", () => ({}));
vi.mock("@/lib/audit", () => ({ writeAudit: stub.audit }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getClaims: stub.getClaims, signOut: stub.signOut } }),
}));

import { signOut } from "./auth";

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  stub.getClaims.mockResolvedValue({ data: { claims: { sub: "customer" } } });
  stub.signOut.mockResolvedValue({ error: null });
});
afterEach(() => { vi.restoreAllMocks(); });

it.each(["returned", "thrown"])("offers retry and records failure for a %s sign-out error", async (kind) => {
  if (kind === "returned") stub.signOut.mockResolvedValue({ error: { message: "private detail" } });
  else stub.signOut.mockRejectedValue(new Error("private detail"));
  await expect(signOut()).rejects.toThrow("/login?notice=sign-out-failed");
  expect(stub.signOut).toHaveBeenCalledWith({ scope: "global" });
  expect(stub.audit).toHaveBeenCalledOnce();
  expect(stub.audit).toHaveBeenCalledWith({}, expect.objectContaining({ action: "auth.sign_out_failed" }));
  expect(vi.mocked(console.error).mock.calls.flat().join(" ")).not.toContain("private detail");
});

it("records successful revocation once", async () => {
  await expect(signOut()).rejects.toThrow(/^\/login$/);
  expect(stub.audit).toHaveBeenCalledWith({}, expect.objectContaining({ action: "auth.sign_out" }));
});

it("still signs out when the identity lookup throws", async () => {
  stub.getClaims.mockRejectedValue(new Error("unavailable"));
  await expect(signOut()).rejects.toThrow(/^\/login$/);
  expect(stub.signOut).toHaveBeenCalledWith({ scope: "global" });
  expect(stub.audit).not.toHaveBeenCalled();
});
