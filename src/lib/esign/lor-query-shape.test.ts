import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

describe("LOR signer query shape", () => {
  it("orders deterministically and reads no more signers than the supported roles", () => {
    const source = readFileSync(resolve("src/lib/esign/lor-letter.ts"), "utf8");
    const start = source.indexOf('.from("claimants")');
    expect(start).toBeGreaterThan(-1);
    const signerRead = source.slice(start, source.indexOf(";", start));

    expect(signerRead).toContain("user_id");
    expect(signerRead).toContain('.eq("claim_id", claim.id)');
    expect(signerRead).toContain('.order("is_primary", { ascending: false })');
    expect(signerRead).toContain('.order("created_at", { ascending: true })');
    expect(signerRead).toContain('.order("id", { ascending: true })');
    expect(signerRead).toContain(".limit(ROLES.length)");
  });
});
