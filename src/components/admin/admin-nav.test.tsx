import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ADMIN_NAV } from "./nav";
import { AdminNav } from "./admin-nav";

const navigation = vi.hoisted(() => ({ pathname: "/admin", refresh: vi.fn(), push: vi.fn() }));

vi.mock("next/navigation", () => ({
  usePathname: () => navigation.pathname,
  useRouter: () => ({ refresh: navigation.refresh, push: navigation.push }),
}));

describe("AdminNav", () => {
  const scrollIntoView = vi.fn();
  const originalScrollIntoView = HTMLElement.prototype.scrollIntoView;

  beforeEach(() => {
    HTMLElement.prototype.scrollIntoView = scrollIntoView;
    scrollIntoView.mockClear();
    navigation.pathname = "/admin";
    navigation.refresh.mockClear();
  });

  afterEach(() => {
    if (originalScrollIntoView) {
      HTMLElement.prototype.scrollIntoView = originalScrollIntoView;
    } else {
      Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
    }
  });

  it("makes all allowed sections reachable on a phone", () => {
    render(<AdminNav items={[...ADMIN_NAV]} counts={{ intake: null, leads: 2 }} />);
    const menu = screen.getByRole("combobox", { name: "All sections" });
    expect(screen.getAllByRole("option")).toHaveLength(ADMIN_NAV.length);
    expect(screen.getByRole("option", { name: "Intake" })).toBeDefined();
    expect(screen.getByRole("option", { name: "Leads (2)" })).toBeDefined();
    fireEvent.change(menu, { target: { value: "/admin/settings" } });
    expect(navigation.push).toHaveBeenCalledWith("/admin/settings");
  });

  it("scrolls a keyboard-focused link into view with room for its focus outline", () => {
    render(<AdminNav items={[...ADMIN_NAV]} counts={{ intake: 0, leads: 0 }} />);

    const claims = screen.getByRole("link", { name: "Claims" });
    scrollIntoView.mockClear();

    fireEvent.focus(claims);

    expect(scrollIntoView).toHaveBeenCalledWith({ inline: "nearest", block: "nearest" });
    expect(scrollIntoView.mock.contexts[0]).toBe(claims);
    expect(claims.className).toContain("scroll-mx-1");
  });

  it("refreshes server counts once after route changes, but not on initial render", () => {
    const { rerender } = render(<AdminNav items={[...ADMIN_NAV]} counts={{ intake: 0, leads: 2 }} />);
    expect(navigation.refresh).not.toHaveBeenCalled();

    navigation.pathname = "/admin/leads";
    rerender(<AdminNav items={[...ADMIN_NAV]} counts={{ intake: 0, leads: 2 }} />);
    expect(navigation.refresh).toHaveBeenCalledTimes(1);

    rerender(<AdminNav items={[...ADMIN_NAV]} counts={{ intake: 0, leads: 3 }} />);
    expect(navigation.refresh).toHaveBeenCalledTimes(1);
  });

  it("keeps the active route aligned after navigation", () => {
    render(<AdminNav items={[...ADMIN_NAV]} counts={{ intake: 0, leads: 0 }} />);

    const dashboard = screen.getByRole("link", { name: "Dashboard" });

    expect(dashboard.getAttribute("aria-current")).toBe("page");
    expect(scrollIntoView).toHaveBeenCalledWith({ inline: "start", block: "nearest" });
    expect(scrollIntoView.mock.contexts[0]).toBe(dashboard);
  });
});
