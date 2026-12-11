import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { PartnerClaimNavigation } from "@/components/partner/claim-navigation";
import Home from "./page";
import Profile from "./profile/page";
import Refer from "./refer/page";
import Activity from "./claims/[id]/activity/page";

const mocks = vi.hoisted(() => ({ company: vi.fn(), claims: vi.fn(), params: vi.fn(), select: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({
  usePathname: () => "/partner/claims/test/activity",
  useSearchParams: mocks.params,
}));
vi.mock("@/lib/actions/auth", () => ({ signOut: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ from: () => ({ select: mocks.select }) }),
}));
vi.mock("@/lib/portal/partner-identity", () => ({
  partnerIdentity: async () => ({ name: "Pat", role: "Referral partner" }),
}));
vi.mock("@/lib/partner/queries", () => ({
  loadPartnerCompanyProfile: mocks.company,
  loadPartnerClaimPage: mocks.claims,
  requirePartnerClaim: vi.fn(),
  PARTNER_CLAIMS_PAGE_SIZE: 20,
}));
vi.mock("@/components/portal/referral-form", () => ({ ReferralForm: () => <p>Referral form</p> }));
afterEach(cleanup);

it.each([() => Home({ searchParams: Promise.resolve({}) }), Profile, Refer])(
  "shows help before referrals or forms for a missing active company",
  async (page) => {
    mocks.company.mockResolvedValue(null);
    render(await page());
    expect(screen.getByText("Company access is unavailable.")).toBeTruthy();
    expect(screen.getByRole("link", { name: /Call CMG/ }).getAttribute("href")).toMatch(/^tel:/);
    expect(screen.queryByText("Referral form")).toBeNull();
    expect(mocks.claims).not.toHaveBeenCalled();
  },
);

it("names the company beside the referral form", async () => {
  mocks.company.mockResolvedValue({ name: "Example Company" });
  render(await Refer());
  expect(screen.getByText("Example Company")).toBeTruthy();
  expect(screen.getByText("Referral form")).toBeTruthy();
});

it.each([{ data: null, count: 2 }, { data: [], count: null }])(
  "does not report missing activity data as no partner updates",
  async ({ data, count }) => {
    mocks.select.mockReturnValueOnce({
      eq: vi.fn().mockReturnThis(),
      order: vi.fn().mockReturnThis(),
      limit: vi.fn().mockReturnThis(),
      data,
    }).mockReturnValueOnce({ eq: () => ({ count }) });
    await expect(Activity({ params: Promise.resolve({ id: "test" }), searchParams: Promise.resolve({}) }))
      .rejects.toThrow("Partner activity could not be loaded.");
  },
);

it.each([["4", "?page=4"], ["invalid", ""]])("keeps only a numeric return page (%s)", (page, suffix) => {
  mocks.params.mockReturnValue(new URLSearchParams({ page, next: "discard" }));
  const root = "/partner/claims/test";
  render(<PartnerClaimNavigation root={root} count={1} />);
  expect(screen.getByRole("link", { name: /All referred claims/ }).getAttribute("href")).toBe("/partner" + suffix);
  expect(screen.getByRole("link", { name: /Summary/ }).getAttribute("href")).toBe(root + suffix);
  const activity = screen.getByRole("link", { name: /Activity/ });
  expect(activity.getAttribute("href")).toBe(root + "/activity" + suffix);
  expect(activity.getAttribute("aria-current")).toBe("page");
});
