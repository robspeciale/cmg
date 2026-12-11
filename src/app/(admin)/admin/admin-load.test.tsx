import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mock = vi.hoisted(() => ({
  failure: "",
  answered: [] as string[],
  question: [
    { id: "new", body: "Newest question" },
    { id: "old", body: "Earlier question" },
  ],
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/authz", () => ({
  requireStaff: async () => ({ role: "owner" }),
  adminTitle: () => "CMG",
  NOT_FOUND_TITLE: "Unavailable",
}));
vi.mock("@/lib/claims/queries", () => ({
  loadClaimContext: async () => ({
    can: { canSeeFinancials: true, canPostNote: true, canPostShared: true },
    claim: { claimRef: "ref" },
  }),
}));
vi.mock("@/lib/actions/claims", () => ({ saveClaimFinancials: vi.fn(), postClaimEvent: vi.fn() }));
vi.mock("@/lib/actions/documents", () => ({}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from(table: string) {
      return {
        select(columns: string, options?: { head: boolean }) {
          const isCount = options?.head;
          const category = isCount ? "count" : table === "claim_financials" ? "figures" : "page";
          const error = mock.failure === category ? { message: "private error" } : null;
          const data = columns === "id, body" ? mock.question :
            columns === "reply_to_id" ? mock.answered.map((reply_to_id) => ({ reply_to_id })) : [];
          const query = {
            error,
            data: error ? null : data,
            count: isCount && !error ? 0 : null,
            order: () => query,
            eq: () => query,
            not: () => query,
            range: () => ({ ...query, error: null, data }),
            limit: () => query,
            maybeSingle: () => ({ data: null, error }),
          };
          return query;
        },
      };
    },
  }),
}));

import FinancialsPage from "./claims/[id]/financials/page";
import ActivityPage from "./claims/[id]/activity/page";
import DocumentsPage from "./claims/[id]/documents/page";
import QuestionsPage from "./questions/page";

const props = { params: Promise.resolve({ id: "claim" }), searchParams: Promise.resolve({}) };

beforeEach(() => {
  mock.failure = "";
  mock.answered = [];
});
afterEach(cleanup);

describe("admin load errors", () => {
  it("stops before showing Save if the financial read failed", async () => {
    mock.failure = "figures";
    await expect(FinancialsPage(props)).rejects.toThrow("Unable to load settlement figures.");
    expect(screen.queryByRole("button", { name: "Save figures" })).toBeNull();
  });

  it("shows the form after a successful read of a new claim", async () => {
    render(await FinancialsPage(props));
    expect(screen.getByRole("button", { name: "Save figures" })).toBeDefined();
  });

  it.each(["count", "page"])("does not turn a failed %s read into an empty list", async (failure) => {
    mock.failure = failure;
    await expect(QuestionsPage(props)).rejects.toThrow("Unable to load questions.");
    await expect(DocumentsPage(props)).rejects.toThrow("Unable to load documents.");
    await expect(ActivityPage(props)).rejects.toThrow("Unable to load claim activity.");
  });

  it("retains the other prompt after the latest question has a visible answer", async () => {
    mock.answered = ["new"];
    const { container } = render(await ActivityPage(props));
    expect(screen.getByText("Earlier question")).toBeDefined();
    expect(new FormData(container.querySelector("form")!).get("replyToId")).toBe("old");
  });

  it.each(["answered", "missing"])("does not substitute another question for an %s target", async (question) => {
    mock.answered = ["answered"];
    render(await ActivityPage({ ...props, searchParams: Promise.resolve({ question }) }));
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.getByRole("link", { name: "Review the next open question" })).toBeDefined();
  });

  it("targets the question selected from the inbox, even on a later activity page", async () => {
    const searchParams = Promise.resolve({ question: "old" });
    render(await ActivityPage({ ...props, searchParams }));
    expect(screen.getByText("Earlier question")).toBeDefined();
    expect(screen.getByText("2 questions need an answer.")).toBeDefined();
  });
});
