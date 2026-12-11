import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

describe("admin claims search query shape", () => {
  it("keeps claimant matching in PostgreSQL instead of expanding IDs into the URL", () => {
    const pageSource = readFileSync(
      resolve("src/app/(admin)/admin/claims/page.tsx"),
      "utf8",
    );
    const filterSource = readFileSync(resolve("src/lib/claims/search.ts"), "utf8");

    expect(pageSource).toContain('.rpc("staff_claims_search", args)');
    expect(pageSource).toContain('.rpc("staff_claims_search", args, { count: "exact" })');
    expect(pageSource).toContain("p_query: filters.search");
    expect(pageSource).toContain('p_needs_reassignment: filters.adjusterId === "needs-reassignment"');
    expect(pageSource).not.toContain("head: true");
    expect(pageSource).not.toContain('params.set("q"');
    expect(filterSource).not.toContain('.ilike(');
    expect(pageSource).not.toContain('.from("claims")');
    expect(pageSource).not.toContain("profiles!claims_assigned_adjuster_id_fkey");
    expect(pageSource).not.toContain("partner_companies!claims_partner_company_id_fkey");
    expect(pageSource).not.toContain('.from("claimants")');
    expect(pageSource).not.toContain("claimantMatches");
  });

  it("keeps one claims representation visible at each responsive breakpoint", () => {
    const pageSource = readFileSync(
      resolve("src/app/(admin)/admin/claims/page.tsx"),
      "utf8",
    );
    const cardSource = readFileSync(
      resolve("src/components/admin/admin-claim-cards.tsx"),
      "utf8",
    );

    expect(cardSource).toContain('className="divide-y divide-ink/10 xl:hidden"');
    expect(pageSource).toContain('<div className="hidden xl:block">');
    expect(cardSource).not.toContain("sm:hidden");
    expect(pageSource).not.toContain('<div className="hidden sm:block">');
  });
});
