import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));
vi.mock("@/lib/email/outbox", () => ({
  outboxRows: () => [],
  dispatchOutbox: async () => undefined,
}));

const partnerMail = vi.hoisted(() => vi.fn(async () => null));
vi.mock("./notify", () => ({ notifyPartnerOfStatus: partnerMail }));
const { recordTransition, visibilityForStatus } = await import("./record-transition");
const { ALL_STATUSES } = await import("./status");

/**
 * Spec §5: "visibility `shared` for milestone statuses, `customer` otherwise".
 * Getting this wrong is a disclosure bug in one direction and a silent
 * customer in the other, and neither announces itself in the UI.
 */
describe("visibilityForStatus", () => {
  it.each(["lor_signed", "filed", "settled", "closed", "denied"] as const)(
    "publishes only the generic %s milestone to partners",
    async (to) => {
      const note = "Message for the homeowner only";
      const insert = vi.fn(async () => ({ error: null }));
      const reader = {
        select: () => reader,
        eq: () => reader,
        maybeSingle: async () => ({ data: null }),
      };
      const client = {
        from: (table: string) => table === "claimants" ? reader : { insert },
      };
      await recordTransition(client as unknown as Parameters<typeof recordTransition>[0], {
        from: "under_review", to, claimId: "claim", claimRef: "ref", actorId: "owner", note,
      });
      expect(insert).toHaveBeenLastCalledWith([
        expect.objectContaining({
          type: "status", visibility: "shared", body: expect.not.stringContaining(note),
        }),
        expect.objectContaining({ type: "note", visibility: "customer", body: note }),
      ]);
      expect(partnerMail).toHaveBeenLastCalledWith({
        claimId: "claim", claimRef: "ref", statusLabel: expect.any(String),
      });
    },
  );

  it("shares the four milestones plus a denial with the referring partner", () => {
    for (const status of ["lor_signed", "filed", "settled", "closed", "denied"] as const) {
      expect(visibilityForStatus(status), status).toBe("shared");
    }
  });

  it("keeps ordinary progress between CMG and the homeowner", () => {
    for (const status of [
      "under_review",
      "lor_sent",
      "documenting",
      "negotiating",
      "settlement_offered",
      "reopened",
      "new_intake",
    ] as const) {
      expect(visibilityForStatus(status), status).toBe("customer");
    }
  });

  it("keeps a declined intake internal", () => {
    // §6: a rejected intake never produced a portal account, so there is nobody
    // on the other side to read a feed entry — and an email would tell somebody
    // they had been declined by a firm they may not have heard back from at all.
    expect(visibilityForStatus("rejected")).toBe("internal");
  });

  it("assigns a visibility to every status in the enum", () => {
    for (const status of ALL_STATUSES) {
      expect(["internal", "customer", "partner", "shared"]).toContain(
        visibilityForStatus(status),
      );
    }
  });

  it("never discloses to a partner alone", () => {
    // `partner`-only is a legitimate visibility for a hand-written note, but a
    // status change the homeowner cannot see while their contractor can would
    // be the wrong way round for every status in the lifecycle.
    for (const status of ALL_STATUSES) {
      expect(visibilityForStatus(status), status).not.toBe("partner");
    }
  });
});
