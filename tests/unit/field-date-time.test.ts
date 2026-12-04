import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { parse } from "postcss";
import { describe, expect, it, vi } from "vitest";

const observed = vi.hoisted(() => ({ inputProps: [] as ComponentProps<"input">[] }));
vi.mock("@/components/kit/RoomShell", async (importOriginal) => {
  const kit = await importOriginal<typeof import("@/components/kit/RoomShell")>();
  return { ...kit, FieldLine: (props: ComponentProps<"input">) => {
    observed.inputProps.push(props);
    return kit.FieldLine(props);
  } };
});
import { FieldDateTime, openDateTimePicker } from "@/components/kit/FieldDateTime";

// Real kit markup and picker dispatch; the native browser picker/focus methods
// are fakes. FieldLine is observed, then rendered unchanged: static HTML alone
// cannot show whether clicks on native editable segments were intercepted.
describe("date and time field", () => {
  it("labels the native editor, describes it with its hint, and keeps the calendar outside the label", () => {
    const markup = renderToStaticMarkup(createElement(FieldDateTime, {
      id: "starts", label: "Starts (optional)", hint: "A start time does not open the room.",
      name: "startsAt", defaultValue: "2027-03-25T15:30", "aria-describedby": "zone",
    }));
    expect(markup).toContain('<label class="label" for="starts">Starts (optional)</label>');
    expect(markup).toMatch(/<input[^>]*type="datetime-local"[^>]*aria-describedby="zone starts-hint"/);
    expect(markup).toContain('name="startsAt"');
    expect(markup).toContain('value="2027-03-25T15:30"');
    expect(markup).toMatch(/<button[^>]*type="button"[^>]*aria-label="Choose date and time"[^>]*aria-controls="starts"/);
    expect(markup).toMatch(/<svg[^>]*lucide-calendar[^>]*aria-hidden="true"/);
    expect(markup).toContain('<span class="field__hint" id="starts-hint">A start time does not open the room.</span>');
    expect(markup).not.toMatch(/<label\b[^>]*>(?:(?!<\/label>)[\s\S])*<button/);
  });

  it("leaves native editor interaction alone while connecting the visible optional label and hint", () => {
    observed.inputProps.length = 0;
    renderToStaticMarkup(createElement(FieldDateTime, {
      id: "starts", label: "Starts (optional)", hint: "The room will not open automatically.",
    }));
    const [input] = observed.inputProps;
    expect(input).toBeDefined();
    expect(input.onClick).toBeUndefined();
    expect(input.onPointerDown).toBeUndefined();
    expect(input.onFocus).toBeUndefined();
    expect(input["aria-label"]).toBeUndefined();
    expect(input["aria-labelledby"]).toBeUndefined();
    expect(input.id).toBe("starts");
    expect(input["aria-describedby"]).toBe("starts-hint");
  });

  it("wires the rendered input to the unconditional native-indicator suppression rule", () => {
    observed.inputProps.length = 0;
    renderToStaticMarkup(createElement(FieldDateTime, { label: "Starts (optional)", hint: "Optional" }));
    const [input] = observed.inputProps;
    const modifier = "field__input--datetime";
    expect(input.className?.split(/\s+/)).toContain(modifier);
    const kit = parse(readFileSync(new URL("../../design/kit.css", import.meta.url), "utf8"));
    // Chromium returns the input's display value for this UA-shadow pseudo,
    // so getComputedStyle cannot establish whether the native glyph is painted.
    // This pins the real CSS contract; screenshots still establish appearance.
    const rule = kit.nodes.find(node => node.type === "rule"
      && node.selector === `.${modifier}::-webkit-calendar-picker-indicator`);
    expect(rule?.type).toBe("rule");
    if (rule?.type !== "rule") return;
    const declarations = Object.fromEntries(rule.nodes.filter(node => node.type === "decl")
      .map(node => [node.prop, node.value]));
    expect(declarations.display).toBe("none");
  });

  it.each([{ disabled: true }, { readOnly: true }])("disables the calendar with a noneditable input: %j", (state) => {
    const markup = renderToStaticMarkup(createElement(FieldDateTime, { label: "Starts", hint: "Optional", ...state }));
    expect(markup).toMatch(/<button[^>]*disabled=""/);
    expect(markup).toMatch(state.disabled ? /<input[^>]*disabled=""/ : /<input[^>]*readOnly=""/);
  });

  it("focuses the editable field and invokes the native picker with its element as receiver", () => {
    const input = { focus: vi.fn(), showPicker: vi.fn(), disabled: false, readOnly: false };
    openDateTimePicker(input);
    expect(input.focus).toHaveBeenCalledOnce();
    expect(input.showPicker).toHaveBeenCalledOnce();
    expect(input.showPicker.mock.contexts[0]).toBe(input);
    expect(input.focus.mock.invocationCallOrder[0]).toBeLessThan(input.showPicker.mock.invocationCallOrder[0]);
  });

  it.each([undefined, () => { throw new Error("Picker unavailable"); }])("falls back to focus when the picker API is unavailable or refuses", (showPicker) => {
    const input = { focus: vi.fn(), showPicker, disabled: false, readOnly: false };
    expect(() => openDateTimePicker(input)).not.toThrow();
    expect(input.focus).toHaveBeenCalledOnce();
  });

  it.each([{ disabled: true, readOnly: false }, { disabled: false, readOnly: true }])("does not open or focus a noneditable input: %j", (state) => {
    const input = { focus: vi.fn(), showPicker: vi.fn(), ...state };
    openDateTimePicker(input);
    expect(input.focus).not.toHaveBeenCalled();
    expect(input.showPicker).not.toHaveBeenCalled();
  });
});
