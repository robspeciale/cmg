// @vitest-environment node
import { expect, it, vi } from "vitest";
import { portalAdjusterName, requirePortalClaim } from "./queries";

const query = vi.hoisted(() => ({
  select: vi.fn().mockReturnThis(),
  eq: vi.fn().mockReturnThis(),
  maybeSingle: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("react", () => ({ cache: (fn: unknown) => fn }));
vi.mock("next/navigation", () => ({ notFound: () => { throw new Error("not-found"); } }));
vi.mock("@/lib/authz", () => ({ requireRole: async () => ({ userId: "homeowner" }) }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ from: () => query, rpc: () => query }),
}));
const id = "20000000-0000-4000-a000-000000000001";

it("keeps absent and forbidden claims indistinguishable while exposing outages to the retry screen", async () => {
  query.maybeSingle.mockResolvedValueOnce({ data: null, error: null })
    .mockResolvedValueOnce({ data: null, error: { code: "42501" } })
    .mockResolvedValueOnce({ data: null, error: { code: "500", message: "private" } });
  await expect(requirePortalClaim(id)).rejects.toThrow("not-found");
  await expect(requirePortalClaim(id)).rejects.toThrow("not-found");
  await expect(requirePortalClaim(id)).rejects.toThrow("Claim details could not be loaded.");
});

it("returns an unassigned adjuster only after a successful lookup", async () => {
  query.maybeSingle.mockResolvedValueOnce({ data: null, error: null })
    .mockResolvedValueOnce({ data: null, error: { message: "private" } });
  await expect(portalAdjusterName(id)).resolves.toBeNull();
  await expect(portalAdjusterName(id)).rejects.toThrow("Adjuster details could not be loaded.");
});
