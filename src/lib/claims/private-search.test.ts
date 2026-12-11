// @vitest-environment node
import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

const session = vi.hoisted(() => ({
  userId: "staff",
  token: 1,
  aal: "aal2",
  cookie: "",
  set: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: () => ({ value: session.cookie }),
    set: (name: string, value: string, options: object) => {
      session.cookie = value;
      session.set(name, value, options);
    },
  }),
}));
vi.mock("@/lib/authz", () => ({
  requireStaff: async () => ({ userId: session.userId }),
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: {
      getClaims: async () => ({
        data: {
          claims: { sub: session.userId, aal: session.aal },
          signature: Buffer.alloc(32, session.token),
        },
      }),
    },
  }),
}));
import { setClaimSearch } from "@/lib/actions/claim-search";
import { readClaimSearch } from "./private-search";

describe("private claims search", () => {
  beforeEach(() => {
    Object.assign(session, { userId: "staff", token: 1, cookie: "", aal: "aal2" });
    session.set.mockClear();
  });

  it("puts no name or address in the link or cookie text", async () => {
    const marker = await setClaimSearch("O'Brien Road");
    expect(marker).not.toContain("Brien");
    expect(session.cookie).not.toContain("Brien");
    expect(Buffer.from(session.cookie, "base64url").toString()).not.toContain("Brien");
    expect(session.set).toHaveBeenCalledWith("cmg_claim_search", session.cookie, expect.objectContaining({
      httpOnly: true, sameSite: "strict", path: "/admin/claims", maxAge: 600,
    }));
    await expect(readClaimSearch("staff", marker)).resolves.toBe("O Brien Road");
    await expect(readClaimSearch("staff", randomUUID())).resolves.toBeNull();
    await setClaimSearch("");
    await expect(readClaimSearch("staff", marker)).resolves.toBeNull();
  });

  it("does not share a search with a different staff member or session", async () => {
    const marker = await setClaimSearch("Bell");
    session.userId = "other";
    await expect(readClaimSearch("other", marker)).resolves.toBeNull();
    session.userId = "staff";
    session.token++;
    await expect(readClaimSearch("staff", marker)).resolves.toBeNull();
  });

  it("does not accept an expired or modified search", async () => {
    const marker = await setClaimSearch("Bell");
    const cookie = session.cookie;
    session.cookie = (cookie[0] === "a" ? "b" : "a") + cookie.slice(1);
    await expect(readClaimSearch("staff", marker)).resolves.toBeNull();
    session.cookie = cookie;
    const timer = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 601_000);
    try {
      await expect(readClaimSearch("staff", marker)).resolves.toBeNull();
    } finally {
      timer.mockRestore();
    }
  });

  it("does not write a search at AAL1", async () => {
    session.aal = "aal1";
    await expect(setClaimSearch("Bell")).rejects.toThrow("verify staff session");
    expect(session.set).not.toHaveBeenCalled();
  });
});
