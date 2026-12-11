import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ComponentProps } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { readSigners } from "@/lib/actions/intake-signers";
import { IntakeActions } from "./intake-actions";
import { feeSummary, SignerReview, type ReviewFacts } from "./intake-review";

const accept = vi.hoisted(() => vi.fn());
vi.mock("@/lib/actions/intake-queue", () => ({ acceptIntake: accept, rejectIntake: vi.fn() }));

afterEach(() => {
  cleanup();
  accept.mockReset();
});

const vendor = { id: "source", name: "First Roofing", default_fee_percent: 11 };
const selected = { id: "second", name: "Second Roofing", default_fee_percent: 7.5 };
const review: ReviewFacts = {
  standardFee: 10,
  primary: { first_name: "Pat", last_name: "Test", email: "pat@example.test" },
  linkedVendor: vendor,
  invitesOpen: false,
};

function openReview(props: Partial<ComponentProps<typeof IntakeActions>> = {}) {
  const { container } = render(
    <IntakeActions
      claimId="demo" claimRef="CMG-2026-0010" canAccept canLinkPartner
      partners={[vendor, selected]} adjusters={[{ id: "staff", name: "A. Adjuster" }]}
      intakeReferralPartnerId={vendor.id} portalPartnerId={vendor.id} referrerName={null}
      needsPolicyDetails review={review} {...props}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Accept" }));
  return container.querySelector("form")!;
}

describe("Fee preview", () => {
  it("keeps an existing fee including zero, and distinguishes a saved blank", () => {
    expect(feeSummary({ ...review, saved: { fee_percent: 0 } }, selected)).toContain("0%");
    expect(feeSummary({ ...review, saved: { fee_percent: null } }, selected)).toMatch(/No fee on file/);
  });

  it("updates the fee source as the owner changes company attribution", () => {
    const form = openReview({ portalPartnerId: null, needsPolicyDetails: false });
    expect(screen.getByText(/11% fee from First Roofing .*selected company/)).toBeTruthy();
    fireEvent.change(form.querySelector('select[name="partnerCompanyId"]')!, { target: { value: selected.id } });
    expect(screen.getByText(/7.5% fee from Second Roofing/)).toBeTruthy();
    fireEvent.click(screen.getByRole("radio", { name: "None" }));
    expect(screen.getByText(/11% fee from First Roofing .*original referral link/)).toBeTruthy();
    fireEvent.click(screen.getByRole("radio", { name: "Create" }));
    expect(screen.getByText(/standard fee of 10%/)).toBeTruthy();
    expect(screen.queryByText("Policyholders who must sign")).toBeNull();
  });

  it("uses the standard fee if the selected company has no fee of its own", () => {
    expect(feeSummary(review, { ...selected, default_fee_percent: null })).toMatch(/standard fee of 10%/);
  });
});

describe("Partner policyholder confirmation", () => {
  it("requires a positive choice, prefills the primary, and submits one verified signer", () => {
    const form = openReview();
    const count = screen.getByLabelText("How many people are on the policy?");
    expect(count).toHaveProperty("value", "");
    expect(readSigners(new FormData(form)).fieldErrors).toHaveProperty("signerCount");
    fireEvent.change(count, { target: { value: "1" } });
    expect(screen.getByLabelText("Signer 1 · Email")).toHaveProperty("value", "pat@example.test");
    expect(screen.queryByLabelText("Signer 2 · Email")).toBeNull();
    expect(readSigners(new FormData(form)).fieldErrors).toHaveProperty("verifiedSigners");
    fireEvent.click(screen.getByLabelText(/I verified all policyholder/));
    expect(readSigners(new FormData(form))).toEqual({
      signers: [{ firstName: "Pat", lastName: "Test", email: "pat@example.test" }],
      fieldErrors: {},
    });
    expect(screen.getByText(/When the portal opens/)).toBeTruthy();
  });

  it("retains both signers and the selected company after a refusal and sends the corrected retry", async () => {
    accept.mockImplementation(async (_state, data: FormData) => {
      const errors = readSigners(data).fieldErrors;
      return Object.keys(errors).length
        ? { status: "error", fieldErrors: errors, values: Object.fromEntries(data), message: "Check signers." }
        : { status: "success", message: "Accepted." };
    });
    const form = openReview();
    const change = (name: string, value: string) =>
      fireEvent.change(form.querySelector(`[name="${name}"]`)!, { target: { value } });
    change("signerCount", "2");
    change("firstName1", "Patricia");
    change("firstName2", "Sam");
    change("lastName2", "Test");
    change("email2", "PAT@example.test");
    change("partnerCompanyId", selected.id);
    fireEvent.click(screen.getByLabelText(/I verified all policyholder/));
    fireEvent.click(screen.getByLabelText(/Replace the partner-portal referral/));
    fireEvent.click(screen.getByRole("button", { name: "Accept intake" }));
    expect(await screen.findByText("Each signer needs a separate email address.")).toBeTruthy();
    expect(screen.getByText(/7.5% fee from Second Roofing/)).toBeTruthy();
    const retry = new FormData(form);
    expect(Object.fromEntries(retry)).toMatchObject({
      signerCount: "2", firstName1: "Patricia", firstName2: "Sam", lastName2: "Test",
      email2: "PAT@example.test", verifiedSigners: "yes", partnerCompanyId: selected.id,
      replacePortalReferral: "yes", partnerChoice: "existing",
    });
    change("email2", "sam@example.test");
    fireEvent.click(screen.getByRole("button", { name: "Accept intake" }));
    await waitFor(() => expect(accept).toHaveBeenCalledTimes(2));
    expect(readSigners(accept.mock.calls[1][1])).toMatchObject({
      signers: [{ firstName: "Patricia" }, { firstName: "Sam", email: "sam@example.test" }],
      fieldErrors: {},
    });
    expect(await screen.findByText("Accepted.")).toBeTruthy();
  });

  it("keeps labels and validation errors local to each open referral", () => {
    const state = { status: "error" as const, fieldErrors: { verifiedSigners: "Please confirm." } };
    const { container } = render(<>
      <SignerReview primary={review.primary} state={state} />
      <SignerReview primary={review.primary} state={state} />
    </>);
    const ids = [...container.querySelectorAll("[id]")].map((node) => node.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const group of screen.getAllByRole("group")) {
      const box = within(group).getByLabelText(/I verified/);
      expect(box.getAttribute("aria-describedby")).toBe(within(group).getByText("Please confirm.").id);
      expect(group.contains(within(group).getByLabelText("Signer 1 · Email"))).toBe(true);
    }
  });
});
