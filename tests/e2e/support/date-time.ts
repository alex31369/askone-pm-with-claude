import { expect, type Locator } from "@playwright/test";

/** Real browser geometry of the shared Starts field. Native picker internals
 * are OS/browser UI and still need an Android check by a person. Chromium's
 * computed style API does not expose its native indicator reliably; the CSS
 * rule and its input-class wiring are checked in field-date-time.test.ts. */
export async function expectStartsField(form: Locator, hint: RegExp) {
  const starts = form.getByLabel("Starts (optional)", { exact: true });
  await expect(starts).toHaveAttribute("type", "datetime-local");
  await expect(starts).toHaveAccessibleName("Starts (optional)");
  await expect(starts).toHaveAccessibleDescription(hint);
  await expect(form.getByRole("button", { name: "Choose date and time", exact: true })).toBeVisible();
  await expect(form.locator(".field__picker svg.lucide-calendar")).toBeVisible();
  await expect.poll(() => form.evaluate(element => {
    const input = element.querySelector<HTMLInputElement>('input[type="datetime-local"]')!;
    const name = element.querySelector<HTMLInputElement>('input[aria-label="Room name"]')!;
    const picker = element.querySelector<HTMLButtonElement>(".field__picker")!;
    const hint = element.querySelector<HTMLElement>(".field__hint")!;
    const field = input.getBoundingClientRect();
    const other = name.getBoundingClientRect();
    const button = picker.getBoundingClientRect();
    const note = hint.getBoundingClientRect();
    const errors: string[] = [];
    if (Math.abs(field.height - other.height) > 1) errors.push("Starts and Room name have different heights");
    if (Math.abs(field.left - other.left) > 1 || Math.abs(field.right - other.right) > 1) errors.push("field edges differ");
    if (button.width < 44 || button.height < 44) errors.push("calendar target below 44px");
    if (button.left < field.left || button.right > field.right + 1 || Math.abs(button.top - field.top) > 1
      || button.bottom > field.bottom + 1) errors.push("calendar outside input");
    if (Number.parseFloat(getComputedStyle(input).paddingInlineEnd) < button.width) errors.push("calendar overlaps editable area");
    if (note.top < field.bottom || note.left < field.left - 1 || note.right > field.right + 1) errors.push("hint is not under field");
    if (picker.closest("label")) errors.push("picker button nested inside input label");
    if (document.documentElement.scrollWidth > document.documentElement.clientWidth) errors.push("horizontal overflow");
    return errors;
  })).toEqual([]);
}
