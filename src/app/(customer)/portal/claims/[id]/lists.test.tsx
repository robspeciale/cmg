import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import Activity from "./activity/page";
import Documents from "./documents/page";

const select = vi.hoisted(() => vi.fn());
vi.mock("server-only", () => ({}));
vi.mock("@/lib/portal/queries", () => ({
  requirePortalClaim: async () => ({ session: { userId: "second" } }),
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ from: () => ({ select }) }),
}));
vi.mock("@/components/portal/document-controls", () => ({ DocumentUpload: () => null }));
vi.mock("@/components/portal/question-composer", () => ({ QuestionComposer: () => null }));
afterEach(cleanup);
const args = { params: Promise.resolve({ id: "demo" }), searchParams: Promise.resolve({}) };

function results(data: unknown[] | null, count: number | null) {
  select.mockReturnValueOnce({
    eq: vi.fn().mockReturnThis(),
    order: vi.fn().mockReturnThis(),
    limit: vi.fn().mockReturnThis(),
    data,
    error: data ? null : { message: "private error" },
  }).mockReturnValueOnce({ eq: () => ({ count, error: null }) });
}

it.each([Activity, Documents])("rejects failed rows or counts instead of showing an empty list", async (page) => {
  results(null, 2);
  await expect(page(args)).rejects.toThrow(/could not be loaded/);
  results([], null);
  await expect(page(args)).rejects.toThrow(/could not be loaded/);
});

it("distinguishes a co-owner's question from the signed-in homeowner's question", async () => {
  results(["first", "second"].map((author_id) => ({
    id: author_id, author_id, type: "question", body: author_id, created_at: "2026-01-01T10:00:00Z",
  })), 2);
  render(await Activity(args));
  expect(screen.getByText("You asked").closest("li")?.textContent).toContain("second");
  expect(screen.getByText("Another homeowner asked").closest("li")?.textContent).toContain("first");
});

it("offers the newest files on a stale page", async () => {
  results([], 1);
  render(await Documents(args));
  expect(screen.getByRole("link", { name: "See the latest files" }).getAttribute("href"))
    .toBe("/portal/claims/demo/documents");
});
