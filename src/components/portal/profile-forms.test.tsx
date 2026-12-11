import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ProfileForm } from "./profile-forms";

const save = vi.hoisted(() => vi.fn());
vi.mock("@/lib/actions/portal", () => ({ updateProfile: save, changePassword: vi.fn() }));

afterEach(() => {
  cleanup();
  save.mockReset();
});

it.each(["email", "phone"])("keeps the %s choice when a profile save needs a retry", async (contact) => {
  save.mockImplementationOnce(async (_state, data: FormData) => ({
    status: "error",
    message: "Check your name.",
    values: Object.fromEntries(data),
  })).mockResolvedValueOnce({ status: "success", message: "Saved." });
  const { container } = render(
    <ProfileForm
      profile={{ first_name: "Sam", last_name: "Test", phone: null, phone_preference_set: false }}
      email="sam@example.test"
    />,
  );
  const form = container.querySelector("form")!;
  const field = () => screen.getByLabelText("How CMG may contact you");
  expect(field()).toHaveProperty("value", "keep");
  fireEvent.change(field(), { target: { value: contact } });
  if (contact === "phone") {
    fireEvent.change(form.querySelector('[name="phone"]')!, { target: { value: "407-555-0100" } });
  }
  const submit = screen.getByRole("button", { name: "Save changes" });
  fireEvent.click(submit);
  expect(await screen.findByText("Check your name.")).toBeTruthy();
  expect(field()).toHaveProperty("value", contact);
  fireEvent.click(submit);
  expect(await screen.findByText("Saved.")).toBeTruthy();
  const submitted = save.mock.calls[1][1] as FormData;
  expect(submitted.get("contact")).toBe(contact);
  expect(submitted.get("phone")).toBe(contact === "phone" ? "407-555-0100" : null);
});
