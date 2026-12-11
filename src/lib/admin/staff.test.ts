// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const fixture = vi.hoisted(() => ({
  failure: false,
  select: vi.fn(),
  filter: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/admin/directory", () => ({ loadUserDirectory: async () => new Map() }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from(table: string) {
      const query = {
        select: (columns: string) => { fixture.select(table, columns); return query; },
        order: () => query,
        in: (column: string, ids: string[]) => { fixture.filter(table, column, ids); return query; },
        is: () => query,
        gt: () => query,
        eq: () => ({ count: 1, error: null }),
        range: (from: number) => {
          if (table === "profiles") return {
            data: [
              { id: "owner", role: "owner", is_active: true },
              { id: "former", role: "adjuster", is_active: false },
            ],
            count: 2, error: null,
          };
          if (table === "claims") return fixture.failure
            ? { data: null, error: { message: "unavailable" } }
            : { data: Array.from({ length: from === 0 ? 1000 : 1 }, () => ({
                assigned_adjuster_id: "former",
              })), error: null };
          return { data: [], error: null };
        },
      };
      return query;
    },
  }),
}));
import { loadStaffDirectory } from "./staff";

describe("staff assignment counts", () => {
  beforeEach(() => {
    fixture.failure = false;
    vi.clearAllMocks();
  });

  it("uses only permitted claim columns and counts all assignments, including inactive staff", async () => {
    const directory = await loadStaffDirectory();
    expect(fixture.select).toHaveBeenCalledWith("claims", "assigned_adjuster_id");
    expect(fixture.filter).toHaveBeenCalledWith("claims", "assigned_adjuster_id", ["owner", "former"]);
    expect(directory.members.map((member) => member.assignedClaims)).toEqual([0, 1001]);
  });

  it("does not present a failed assignment read as zero", async () => {
    fixture.failure = true;
    await expect(loadStaffDirectory()).rejects.toThrow("collection read failed");
  });
});
