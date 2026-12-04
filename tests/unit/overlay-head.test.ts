import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Overlay, focusWasLost } from "@/components/kit/Overlay";
import { FieldCount } from "@/components/kit/RoomShell";
import { ProjectorList } from "@/components/kit/Projector";

/* Small kit contracts from the design review of `2026-11-06`, rendered from
 * the real components. The browser half of each lives with its journey. */

describe("every dialog has a close button in its head", () => {
  const render = (closeDisabled?: boolean) => renderToStaticMarkup(createElement(Overlay, {
    presentation: "dialog", open: false, label: "Close room", title: "Stop taking questions?",
    closeDisabled, onClose: () => undefined, children: createElement("p", null, "Body"),
  }));
  it("puts the title and an icon-only, labelled close first, before the body", () => {
    const html = render();
    expect(html).toMatch(/^<dialog[^>]*><div class="overlay__head"><div class="overlay__title">Stop taking questions\?<\/div><button class="mono-action mono-action--icon overlay__close" type="button" aria-label="Close dialog">/);
    // Icon only: the button's text is the glyph and nothing else.
    const button = html.match(/<button[^>]*overlay__close[^>]*>([\s\S]*?)<\/button>/)![1];
    expect(button).toContain("<svg");
    expect(button.replace(/<[^>]+>/g, "")).toBe("");
    expect(html.indexOf("overlay__head")).toBeLessThan(html.indexOf("<p>Body</p>"));
  });
  it("disables the close while a Server Action is in flight", () => {
    expect(render(true)).toMatch(/<button[^>]*overlay__close[^>]*disabled=""/);
    expect(render(false)).not.toMatch(/<button[^>]*overlay__close[^>]*disabled=""/);
  });
});

it("marks the character counter at its limit with its own class, and only there", () => {
  expect(renderToStaticMarkup(createElement(FieldCount, { full: true, children: "300/300" })))
    .toBe('<span class="field__count field__count--full">300/300</span>');
  expect(renderToStaticMarkup(createElement(FieldCount, { children: "0/300" })))
    .toBe('<span class="field__count">0/300</span>');
});

it("names the wall's vote column once, over the counts", () => {
  const html = renderToStaticMarkup(createElement(ProjectorList, { children: createElement("article", { className: "projector__q" }) }));
  expect(html).toMatch(/^<div class="projector__list"><div class="projector__colhead"><span><\/span><span><\/span><span class="projector__votes-label">Votes<\/span><\/div><article/);
});

// Review round 2, `2026-11-07`: the dialog put focus back on its first field
// whenever focus was outside it, and the rooms list refreshes every five
// seconds, so clicking a hint or tapping a choice in Safari (which does not
// focus buttons) pulled the New room form back to Name.
describe("a dialog restores focus only when the control that held it is gone", () => {
  const control = (isConnected: boolean, disabled = false) => ({ isConnected, matches: (selector: string) => selector === ":disabled" && disabled });
  it("restores after a swap removed the focused control, or when nothing inside held focus", () => {
    expect(focusWasLost(control(false))).toBe(true);
    expect(focusWasLost(null)).toBe(true);
  });
  // A confirmation disables its button while the write is in flight; the
  // browser drops focus to the page, and a refusal leaves the dialog open
  // with nothing focused (room-settings.auth.spec.ts, the gate of 2026-11-08).
  it("restores when the last focused control was disabled under it", () => {
    expect(focusWasLost(control(true, true))).toBe(true);
  });
  it("leaves focus alone when the last focused control is still in the dialog and usable", () => {
    expect(focusWasLost(control(true))).toBe(false);
  });
});
