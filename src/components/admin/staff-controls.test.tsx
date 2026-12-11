import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  replace: vi.fn(),
  search: vi.fn(async () => "opaque-marker"),
  deactivate: vi.fn(async () => ({ status: "success" })),
  params: "",
}));
vi.mock("next/navigation", () => ({
  usePathname: () => "/admin/claims",
  useRouter: () => ({ replace: mocks.replace }),
  useSearchParams: () => new URLSearchParams(mocks.params),
}));
vi.mock("@/lib/actions/claim-search", () => ({ setClaimSearch: mocks.search }));
vi.mock("@/lib/actions/staff", () => ({
  changeStaffRole: vi.fn(), inviteStaff: vi.fn(), setStaffActive: mocks.deactivate,
}));
vi.mock("@/lib/actions/claims", () => ({ postClaimEvent: vi.fn() }));

import { ClaimFilters } from "./claim-filters";
import { EventComposer } from "./event-composer";
import { StaffActiveForm, StaffInviteForm } from "./staff-forms";

afterEach(cleanup);
beforeEach(() => {
  vi.clearAllMocks();
  mocks.params = "";
});

describe("staff decisions", () => {
  it("shows old and new roles and asks again after changing the role", () => {
    render(<StaffInviteForm pending={[
      { id: "old", role: "adjuster", email: "test@example.com", expiresAt: "2026-12-12" },
    ]} />);
    fireEvent.change(screen.getByRole("textbox", { name: "Work email" }), {
      target: { value: "Test@example.com" },
    });
    fireEvent.change(screen.getByRole("combobox", { name: "Joins as" }), { target: { value: "assistant" } });
    const confirm = screen.getByRole<HTMLInputElement>("checkbox", { name: /Adjuster.*Assistant/ });
    expect(confirm.required).toBe(true);
    expect(confirm.value).toBe("old");
    fireEvent.click(confirm);
    expect(confirm.checked).toBe(true);
    fireEvent.change(screen.getByRole("combobox", { name: "Joins as" }), { target: { value: "adjuster" } });
    expect(screen.getByRole<HTMLInputElement>("checkbox").checked).toBe(false);
  });

  it("offers the affected claims and requires confirmation before deactivation", async () => {
    render(<StaffActiveForm staffId="worker" assignedClaims={2} isActive name="Sam" isSelf={false} />);
    expect(screen.getByRole("link", { name: "Review 2 assigned claims" }).getAttribute("href"))
      .toBe("/admin/claims?adjuster=worker");
    fireEvent.click(screen.getByRole("button", { name: "Deactivate Sam" }));
    expect(mocks.deactivate).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(mocks.deactivate).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Deactivate Sam" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm deactivation" }));
    await waitFor(() => expect(mocks.deactivate).toHaveBeenCalledOnce());
  });

  it("posts a private comment as a note without marking the question answered", () => {
    const { container } = render(<EventComposer claimId="one" replyTo={{ id: "q1", body: "When?" }} canPostShared />);
    const form = container.querySelector("form")!;
    expect(new FormData(form).get("replyToId")).toBe("q1");
    for (const label of ["CMG only", "Partner", "Homeowner + partner"]) {
      fireEvent.click(screen.getByRole("radio", { name: label }));
      expect(new FormData(form).has("replyToId")).toBe(false);
      expect(screen.getByText(/leaves the question open/)).toBeDefined();
      expect(screen.getByRole("button", { name: "Post entry" })).toBeDefined();
    }
    fireEvent.click(screen.getByRole("radio", { name: "Homeowner" }));
    expect(new FormData(form).get("replyToId")).toBe("q1");
  });
});

describe("staff search controls", () => {
  it("sends the address through an action and carries only a marker into the link", async () => {
    mocks.params = "status=filed&next=old&q=old-private-name";
    render(<ClaimFilters adjusters={[]} partners={[]} initialSearch="" resultCount={3} />);
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "Bell Road" } });
    expect(mocks.replace).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    await waitFor(() => expect(mocks.search).toHaveBeenCalledWith("Bell Road"));
    expect(mocks.replace).toHaveBeenCalledWith(
      "/admin/claims?status=filed&search=opaque-marker", { scroll: false },
    );
  });

  it("allows sorting and reassignment on a phone without carrying the old page cursor", () => {
    mocks.params = "search=opaque-marker&prev=old";
    render(<ClaimFilters adjusters={[]} partners={[]} initialSearch="Bell Road" resultCount={3} />);
    const sort = screen.getByRole("combobox", { name: "Sort by" });
    fireEvent.change(sort, { target: { value: "loss:asc" } });
    expect(mocks.replace).toHaveBeenCalledWith(
      "/admin/claims?search=opaque-marker&sort=loss&dir=asc", { scroll: false },
    );
    fireEvent.change(screen.getByRole("combobox", { name: "Adjuster" }), {
      target: { value: "needs-reassignment" },
    });
    expect(mocks.replace).toHaveBeenCalledWith(
      "/admin/claims?search=opaque-marker&adjuster=needs-reassignment", { scroll: false },
    );
  });
});
