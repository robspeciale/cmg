import { beforeEach, describe, expect, it, vi } from "vitest";
import { parseFigure } from "@/lib/claims/money-fields";
import { idleState } from "./types";

const id = "70000000-1111-4000-a000-000000000010";
const questionId = "70000000-1111-4000-a000-000000000011";
const version = "2026-12-11T14:22:14.763256+00:00";
const mock = vi.hoisted(() => ({
  session: { userId: "staff", role: "owner" },
  insert: vi.fn(),
  update: vi.fn(),
  eq: vi.fn(),
  notify: vi.fn(async () => null),
  response: { data: [{}], error: null as { code: string } | null },
  question: { author_id: "second" } as { author_id: string | null } | null,
}));

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/authz", () => ({ requireStaff: async () => mock.session }));
vi.mock("@/lib/claims/notify", () => ({ notifyCustomerOfReply: mock.notify }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from(table: string) {
      const query = {
        insert: (row: object) => { mock.insert(row); return query; },
        update: (row: object) => { mock.update(row); return query; },
        eq: (column: string, value: unknown) => { mock.eq(column, value); return query; },
        select: () => mock.insert.mock.calls.length || mock.update.mock.calls.length
          ? mock.response : query,
        maybeSingle: async () => ({
          data: table === "claims"
            ? { id, claim_ref: "CMG-2026-0001", status: "filed", assigned_adjuster_id: "adjuster" }
            : mock.question,
          error: null,
        }),
      };
      return query;
    },
  }),
}));
import { postClaimEvent, saveClaimFinancials } from "./claim-feed-financial-actions";

function form(values: Record<string, string>) {
  const data = new FormData();
  data.set("claimId", id);
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
}

beforeEach(() => {
  vi.clearAllMocks();
  mock.session = { userId: "staff", role: "owner" };
  mock.question = { author_id: "second" };
  mock.response = { data: [{}], error: null };
});

describe("financials", () => {
  it.each(["$", "1,25", "1,0000", "0x10", "10.", "1 00", "1.234", "10e1", "-1", "10000000000"])(
    "rejects malformed amount %s",
    (value) => expect(parseFigure(value, "amount")).toBeUndefined(),
  );
  it.each(["%", "0x10", "7.500", "10e1", "-1", "100.01", "1,25"])(
    "rejects malformed percentage %s",
    (value) => expect(parseFigure(value, "percent")).toBeUndefined(),
  );
  it("accepts complete amounts, rates and intentional blanks", () => {
    expect(parseFigure("$9,999,999,999.99", "amount")).toBe(9_999_999_999.99);
    expect(parseFigure("0", "amount")).toBe(0);
    expect(parseFigure("100%", "percent")).toBe(100);
    expect(parseFigure(" ", "percent")).toBeNull();
  });
  it("blocks a malformed write and keeps the draft", async () => {
    const state = await saveClaimFinancials(idleState, form({ settlementAmount: "1,25", feePercent: "%" }));
    expect(state.status).toBe("error");
    expect(state.values?.settlementAmount).toBe("1,25");
    expect(mock.insert).not.toHaveBeenCalled();
  });
  it("checks the loaded timestamp before changing an existing row", async () => {
    mock.session = { userId: "adjuster", role: "adjuster" };
    const state = await saveClaimFinancials(idleState, form({
      updatedAt: version, settlementAmount: "$4,000.01", feePercent: "7.5%",
    }));
    expect(state.status).toBe("success");
    expect(mock.update).toHaveBeenCalledWith(expect.objectContaining({
      settlement_amount: 4000.01, fee_percent: 7.5,
    }));
    expect(mock.eq).toHaveBeenCalledWith("claim_id", id);
    expect(mock.eq).toHaveBeenCalledWith("updated_at", version);
    expect(mock.insert).not.toHaveBeenCalled();
  });
  it.each([version, ""])("refuses stale update or duplicate first insert %s", async (updatedAt) => {
    mock.response = { data: [], error: updatedAt ? null : { code: "23505" } };
    const state = await saveClaimFinancials(idleState, form({ updatedAt, notes: "Draft" }));
    expect(state.status).toBe("error");
    expect(state.message).toContain("reload");
    expect(state.values?.notes).toBe("Draft");
    if (!updatedAt) expect(mock.update).not.toHaveBeenCalled();
  });
  it.each(["adjuster", "assistant"])("blocks other staff, including an unassigned %s", async (role) => {
    mock.session.role = role;
    const state = await saveClaimFinancials(idleState, form({ updatedAt: version }));
    expect(state.status).toBe("error");
    expect(mock.update).not.toHaveBeenCalled();
  });
});

describe("targeted answers", () => {
  it("checks the question belongs to this claim and notifies the person who asked", async () => {
    const state = await postClaimEvent(idleState, form({
      replyToId: questionId, visibility: "customer", body: "Answer",
    }));
    expect(state.status).toBe("success");
    expect(mock.eq).toHaveBeenCalledWith("claim_id", id);
    expect(mock.eq).toHaveBeenCalledWith("id", questionId);
    expect(mock.eq).toHaveBeenCalledWith("type", "question");
    expect(mock.insert).toHaveBeenCalledWith(expect.objectContaining({
      type: "reply", visibility: "customer", reply_to_id: questionId,
    }));
    expect(mock.notify).toHaveBeenCalledWith({ claimId: id, body: "Answer", authorId: "second" });
  });
  it("never substitutes the primary recipient if the author disappeared", async () => {
    mock.question = { author_id: null };
    await postClaimEvent(idleState, form({ replyToId: questionId, visibility: "customer", body: "Answer" }));
    expect(mock.notify).toHaveBeenCalledWith(expect.objectContaining({ authorId: null }));
  });
  it.each(["internal", "partner", "shared"])("refuses a forged %s reply", async (visibility) => {
    const state = await postClaimEvent(idleState, form({ replyToId: questionId, visibility, body: "Answer" }));
    expect(state.status).toBe("error");
    expect(mock.insert).not.toHaveBeenCalled();
  });
  it("refuses absent and other-claim questions", async () => {
    mock.question = null;
    const state = await postClaimEvent(idleState, form({
      replyToId: questionId, visibility: "customer", body: "Answer",
    }));
    expect(state.status).toBe("error");
    expect(mock.insert).not.toHaveBeenCalled();
  });
  it("treats an internal entry as a note even from a stale composer", async () => {
    const state = await postClaimEvent(idleState, form({ visibility: "internal", body: "Note", isReply: "true" }));
    expect(state.status).toBe("success");
    expect(mock.insert).toHaveBeenCalledWith(expect.objectContaining({ type: "note", reply_to_id: null }));
    expect(mock.notify).not.toHaveBeenCalled();
  });
});
