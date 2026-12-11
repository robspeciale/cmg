import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderToString } from "react-dom/server";
import { ContactForm } from "./contact-form";

const request = vi.hoisted(() => vi.fn());
vi.mock("@/lib/actions/contact", () => ({ submitContact: request }));
vi.mock("./turnstile", () => ({
  TurnstileWidget: ({ resetOn }: { resetOn: number }) => (
    <input type="hidden" name="cf-turnstile-response" value="test-token" data-testid="widget" data-reset={resetOn} />
  ),
}));

function fill(name: string, value: string) {
  fireEvent.change(document.querySelector(`[name="${name}"]`)!, { target: { value } });
}

beforeEach(() => { request.mockReset().mockResolvedValue({ status: "success" }); });
afterEach(cleanup);

describe("Contact", () => {
  it("prevents native submission of private details before hydration", () => {
    const host = document.createElement("div");
    host.innerHTML = renderToString(<ContactForm />);
    expect(host.querySelector("form")?.method).toBe("post");
    expect(host.querySelector("input[name=name]")?.matches(":disabled")).toBe(true);
    expect(host.querySelector("button[type=submit]")?.matches(":disabled")).toBe(true);
  });

  it("retains the current draft through local errors and failed server attempts until success", async () => {
    request.mockResolvedValueOnce({ status: "error", message: "Service unavailable" });
    render(<ContactForm />);
    const form = screen.getByLabelText(/Full name/).closest("form")!;
    fill("name", "Test Homeowner");
    fill("email", "test@example.com");
    fill("message", "Roof damage");
    fireEvent.submit(form);
    expect(document.activeElement).toBe(screen.getByLabelText(/Phone/));
    expect(request).not.toHaveBeenCalled();
    expect(screen.getByTestId("widget").dataset.reset).toBe("0");
    fill("phone", "4075550100");
    fireEvent.submit(form);
    await screen.findByText("Service unavailable");
    expect(screen.getByLabelText(/Phone/).matches(":disabled")).toBe(false);
    expect(screen.getByTestId("widget").dataset.reset).toBe("1");
    expect(Object.fromEntries(new FormData(form))).toMatchObject({
      name: "Test Homeowner", email: "test@example.com", message: "Roof damage", phone: "4075550100",
    });
    fireEvent.submit(form);
    await screen.findByText("Request received.");
    expect(screen.queryByLabelText(/Phone/)).toBeNull();
    expect(request).toHaveBeenCalledTimes(2);
  });

  it("checks company and service area and completes a contractor request without claim details", async () => {
    render(<ContactForm contractor />);
    const form = screen.getByLabelText(/Full name/).closest("form")!;
    fill("name", "Test Contractor");
    fill("phone", "4075550100");
    fireEvent.submit(form);
    expect(request).not.toHaveBeenCalled();
    fill("company", "Fixture Roofing");
    fill("territory", "Orlando");
    fireEvent.submit(form);
    await screen.findByText(/discuss a referral partnership/);
    expect(Object.fromEntries(request.mock.calls[0][1])).toMatchObject({
      interest: "contractor", company: "Fixture Roofing", territory: "Orlando",
    });
  });
});
