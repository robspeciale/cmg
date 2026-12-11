// @vitest-environment node
import { describe, expect, it, vi } from "vitest";

const mock = vi.hoisted(() => ({ error: null as { code: string; message: string } | null }));
vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({
  notFound: () => { throw new Error("not-found"); },
}));
vi.mock("@/lib/authz", () => ({ requireStaff: async () => ({ role: "owner" }) }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({ data: null, error: mock.error }),
        }),
      }),
    }),
  }),
}));
import { loadClaimContext } from "./queries";

describe("claim read failures", () => {
  const id = "70000000-1111-4000-a000-000000000010";

  it("treats missing, malformed and unauthorized claims the same", async () => {
    mock.error = null;
    await expect(loadClaimContext(id)).rejects.toThrow("not-found");
    await expect(loadClaimContext("invalid")).rejects.toThrow("not-found");
    mock.error = { code: "42501", message: "private" };
    await expect(loadClaimContext(id)).rejects.toThrow("not-found");
  });

  it("routes a database outage to the retry boundary without showing the database error", async () => {
    mock.error = { code: "08006", message: "private" };
    await expect(loadClaimContext(id)).rejects.toThrow(/^Unable to load the claim\.$/);
  });
});
