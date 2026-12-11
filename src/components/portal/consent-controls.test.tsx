import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ConsentRecord } from "./consent-record";
import { QuestionComposer } from "./question-composer";

vi.mock("@/lib/actions/portal", () => ({ withdrawConsent: vi.fn(), askQuestion: vi.fn() }));
afterEach(cleanup);

it("confirms only the chosen claim and explains the marketing limit", () => {
  const { container } = render(
    <>
      {["A", "B"].map((id) => (
        <ConsentRecord key={id} claimRef={id} consent={{
          id, kind: "email", consent_text: "Consent", granted_at: "2026-01-01T10:00:00Z", withdrawn_at: null,
        }} />
      ))}
    </>,
  );
  fireEvent.click(screen.getByText(/Claim B ·/));
  fireEvent.click(screen.getByRole("button", { name: "Withdraw marketing email for claim B" }));
  expect(screen.getByText("Stop marketing email for claim B?")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Confirm withdrawal of marketing email for claim B" })).toBeTruthy();
  expect(screen.getAllByText(/CMG will still email you about this claim/)).toHaveLength(2);
  expect(container.querySelector('input[name="consentId"]')?.getAttribute("value")).toBe("B");
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(container.querySelector("form")).toBeNull();
});

it("focuses and centers the question field on direct navigation", () => {
  window.history.replaceState({}, "", "#ask-question");
  const scroll = vi.fn();
  const original = HTMLElement.prototype.scrollIntoView;
  HTMLElement.prototype.scrollIntoView = scroll;
  try {
    render(<QuestionComposer claimId="demo" />);
    expect(document.activeElement).toBe(screen.getByRole("textbox"));
    expect(scroll).toHaveBeenCalledWith({ block: "center" });
  } finally {
    HTMLElement.prototype.scrollIntoView = original;
    window.history.replaceState({}, "", "/");
  }
});
