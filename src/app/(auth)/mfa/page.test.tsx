import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import Login from "../login/page";
import Mfa from "./page";

const auth = vi.hoisted(() => ({ factors: vi.fn(), session: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/authz", () => ({
  getSession: auth.session,
  requireOpenPath: vi.fn(),
  requireUser: async () => ({ aal: "aal1", role: "adjuster" }),
}));
vi.mock("@/lib/actions/auth", () => ({ signOut: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { mfa: { listFactors: auth.factors } } }),
}));
vi.mock("./mfa-panel", () => ({
  MfaPanel: ({ verifiedFactorId }: { verifiedFactorId: string | null }) => <p>{verifiedFactorId ?? "Enroll"}</p>,
}));
vi.mock("../login/login-form", () => ({ LoginForm: () => null }));
afterEach(cleanup);

it("offers retry and account help instead of enrollment when factor lookup fails", async () => {
  auth.factors.mockResolvedValue({ data: null, error: { message: "internal" } });
  render(await Mfa({ searchParams: Promise.resolve({ next: "/admin" }) }));
  expect(screen.queryByText("Enroll")).toBeNull();
  expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Switch account" })).toBeTruthy();
  expect(screen.getByRole("link", { name: /Call CMG/ }).getAttribute("href")).toMatch(/^tel:/);
});

it("uses a verified authenticator", async () => {
  auth.factors.mockResolvedValue({ data: { totp: [{ id: "verified-id", status: "verified" }] } });
  render(await Mfa({ searchParams: Promise.resolve({}) }));
  expect(screen.getByText("verified-id")).toBeTruthy();
});

it.each(["sign-out-failed", "reset-sign-out-failed"])("shows %s before any session redirect", async (notice) => {
  auth.session.mockResolvedValue({ role: "customer" });
  render(await Login({ searchParams: Promise.resolve({ notice }) }));
  expect(screen.getByRole("alert").textContent).toContain("could not confirm");
  expect(screen.getByRole("button", { name: "Try signing out again" })).toBeTruthy();
  expect(auth.session).not.toHaveBeenCalled();
});
