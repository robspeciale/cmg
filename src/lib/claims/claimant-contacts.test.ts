// @vitest-environment node
import { expect, it, vi } from "vitest";
import { claimantContacts } from "./claimant-contacts";

vi.mock("server-only", () => ({}));

it("checks the linked role and activation separately from the contact preference", async () => {
  const profiles = [
    { id: "customer", role: "customer", is_active: true, phone_preference_set: true, phone: null },
    { id: "inactive", role: "customer", is_active: false, phone_preference_set: false, phone: null },
    { id: "partner", role: "partner", is_active: true, phone_preference_set: true, phone: "unrelated" },
  ];
  const read = vi.fn(() => ({ data: profiles, error: null }));
  const client = { from: () => ({ select: () => ({ in: read }) }) };
  const rows = ["customer", "inactive", "partner", "missing", null]
    .map((user_id) => ({ user_id, phone: "intake" }));
  const result = await claimantContacts(client as unknown as Parameters<typeof claimantContacts>[0], rows);
  expect(read).toHaveBeenCalledTimes(1);
  expect(result.map((row) => row.portalActive)).toEqual([true, false, false, false, false]);
  expect(result.map((row) => row.emailOnly)).toEqual([true, false, false, false, false]);
  expect(result.map((row) => row.phone)).toEqual([null, "intake", null, null, "intake"]);
});
