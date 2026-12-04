import { expect, type Page, type TestInfo } from "@playwright/test";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

/** Runs in the real page, with no Clerk element-key allowlist. An inventory is
 * evidence for choosing appearance overrides, not proof that contrast passes.
 * Keep this serializable: it is also useful directly in a browser console. */
export function measureClerkAmber() {
  function channels(value: string): number[] | null {
    const hex = value.trim().match(/^#([\da-f]{6})$/i);
    if (hex) return [0, 2, 4].map(offset => parseInt(hex[1].slice(offset, offset + 2), 16));
    const rgb = value.match(/^rgba?\(([^)]+)\)$/);
    const srgb = value.match(/^color\(srgb\s+([^)]+)\)$/);
    if (!rgb && !srgb) return null;
    const parts = (rgb ?? srgb)![1].split(/[\s,/]+/).filter(Boolean).map(Number);
    if (parts.some(part => !Number.isFinite(part)) || (parts[3] ?? 1) !== 1) return null;
    return parts.slice(0, 3).map(part => srgb ? part * 255 : part);
  }
  const roots = [...document.querySelectorAll("[class]")].filter(element =>
    [...element.classList].some(name => name.startsWith("cl-") && name.endsWith("-root")));
  const elements = new Set(roots.flatMap(root => [root, ...root.querySelectorAll("*")]));
  const keys = (element: Element) => [...element.classList]
    .filter(name => name.startsWith("cl-") && !name.startsWith("cl-internal-"));
  const matches = [...elements].flatMap(element => {
    const style = getComputedStyle(element);
    const fill = channels(style.getPropertyValue("--amber"));
    const ink = channels(style.color);
    if (!fill || !ink || ink.some((channel, index) => Math.abs(channel - fill[index]) > 0.01)) return [];
    const rect = element.getBoundingClientRect();
    const ancestors = [];
    for (let parent = element.parentElement; parent && !roots.includes(parent); parent = parent.parentElement) {
      const elementKeys = keys(parent);
      if (elementKeys.length) ancestors.push({ keys: elementKeys, background: getComputedStyle(parent).backgroundColor });
    }
    return [{
      tag: element.tagName.toLowerCase(), keys: keys(element), ancestors,
      text: (element.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 160),
      color: style.color, background: style.backgroundColor,
      visible: element.checkVisibility() && rect.width > 0 && rect.height > 0,
      disabled: element.matches(":disabled, [aria-disabled='true']"),
    }];
  });
  return { capturedAt: new Date().toISOString(), path: location.pathname,
    theme: document.documentElement.dataset.theme ?? "system", roots: roots.map(keys), matches };
}

export async function recordClerkAmber(page: Page, info: TestInfo, state: string) {
  const inventory = await page.evaluate(measureClerkAmber);
  expect(inventory.roots.length, `${state}: a loaded Clerk root is required for the inventory`).toBeGreaterThan(0);
  // Human-readable measurements live beside the captures, outside the runner's
  // outputDir: running one test must not erase the preceding surface inventory.
  const directory = resolve("test-results/visual/clerk-amber");
  await mkdir(directory, { recursive: true });
  await writeFile(resolve(directory, `${state}.json`), JSON.stringify(inventory, null, 2));
  await info.attach(`clerk-amber-${state}`, {
    body: JSON.stringify(inventory, null, 2), contentType: "application/json",
  });
  // Returned as well as written: the public pricing test asserts on the same
  // reading it files, so the evidence on disk and the claim in the suite can
  // never be two different measurements.
  return inventory;
}

/** Runs in the page. Every element our `clerk-accent` rules actually repaint
 * must clear the 4.5:1 this repo holds `--amber-text` to on every surface it
 * certifies (`tests/unit/theme-contrast.test.ts`). Contrast is the assertable
 * form of the fix: the inventory above cannot state it, because in the dark
 * palette `--amber-text` *is* `--amber`, so a correctly repainted element and an
 * unrepaired one are the same measurement.
 *
 * The selectors mirror `design/kit.css` exactly, state qualifiers included. A
 * bare `.clerk-accent` would also measure the inactive nav items and unselected
 * tabs, which keep Clerk's own muted foreground on purpose — asserting a floor
 * on a colour we do not set is a test that fails for someone else's reasons. */
export const CLERK_ACCENT_SELECTORS = [
  ".cl-navbarButton.clerk-accent.cl-active",
  '.cl-tabButton.clerk-accent[aria-selected="true"]',
  ".cl-profileSectionPrimaryButton.clerk-accent",
] as const;

export function measureClerkAccentContrast(selectors: readonly string[]) {
  // Every colour goes through a 1x1 canvas rather than a regex. Clerk animates
  // its tabs through `oklab()`, and a component-wise reading of those numbers as
  // sRGB returns near-black for a pale amber — which is a measurement that
  // invents a contrast failure rather than finding one. Painting resolves any
  // colour space, and any alpha, to the pixel the eye is actually given.
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1;
  const context = canvas.getContext("2d", { willReadFrequently: true })!;
  // Two sentinels, no regex. An unparseable colour leaves `fillStyle` at
  // whatever it held, so painting the same value over two *different* sentinels
  // and comparing separates "the browser rejected this" from "this really is
  // black" with no pattern to get wrong. The first version tested the string
  // against a keyword pattern and shipped a literal backspace byte where the
  // word-boundary escape was meant, because that escape is also a valid string
  // escape in the language that wrote the file, so nothing warned about it.
  // Round 20 caught it. A comparison has no pattern to get wrong.
  const paint = (value: string) => {
    context.fillStyle = "#000000";
    context.fillStyle = value;
    const onBlack = context.fillStyle;
    context.fillStyle = "#ffffff";
    context.fillStyle = value;
    if (onBlack !== context.fillStyle) return null;
    context.clearRect(0, 0, 1, 1);
    context.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = context.getImageData(0, 0, 1, 1).data;
    return { rgb: [r, g, b], alpha: a / 255 };
  };
  const luminance = (rgb: number[]) => {
    const linear = rgb.map(value => {
      const channel = value / 255;
      return channel <= 0.03928 ? channel / 12.92 : Math.pow((channel + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
  };
  // Composite every translucent layer onto the first opaque one. Reading a
  // backgroundColor straight gives Clerk's washes their undiluted ink, which is
  // a near-black where the eye sees a pale tint — the 4.36 that started this.
  const behind = (element: Element) => {
    const stack: { rgb: number[]; alpha: number }[] = [];
    for (let node: Element | null = element; node; node = node.parentElement) {
      const layer = paint(getComputedStyle(node).backgroundColor);
      if (!layer || layer.alpha === 0) continue;
      stack.push(layer);
      if (layer.alpha === 1) break;
    }
    let base = stack.length && stack[stack.length - 1].alpha === 1 ? stack.pop()!.rgb : [255, 255, 255];
    for (const layer of stack.reverse()) base = base.map((value, index) => layer.rgb[index] * layer.alpha + value * (1 - layer.alpha));
    return base;
  };
  const ratio = (a: number[], b: number[]) => {
    const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (high + 0.05) / (low + 0.05);
  };
  return [...new Set(selectors.flatMap(selector => [...document.querySelectorAll(selector)]))].flatMap(element => {
    const rect = element.getBoundingClientRect();
    if (!element.checkVisibility() || rect.width === 0 || rect.height === 0) return [];
    const declared = getComputedStyle(element).color;
    const ink = paint(declared);
    if (!ink) return [{ keys: [], text: "", color: declared, ratio: -1 }];
    const surface = behind(element);
    // A translucent ink sits on the same surface it is measured against.
    const composited = ink.rgb.map((value, index) => value * ink.alpha + surface[index] * (1 - ink.alpha));
    return [{ keys: [...element.classList].filter(name => name.startsWith("cl-") && !name.startsWith("cl-internal-")),
      text: (element.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 40),
      color: declared, ratio: Number(ratio(composited, surface).toFixed(2)) }];
  });
}

export async function expectClerkAccentContrast(page: Page, state: string) {
  // Polled, not read once: Clerk cross-fades the tab and nav colours, and a
  // single reading mid-transition measures a frame nobody is asked to read.
  let rows: Awaited<ReturnType<typeof read>> = [];
  const read = () => page.evaluate(measureClerkAccentContrast, CLERK_ACCENT_SELECTORS as unknown as string[]);
  await expect.poll(async () => {
    rows = await read();
    return rows.filter(row => row.ratio < 4.5);
  }, { message: `${state}: Clerk elements wearing our accent must clear 4.5:1 on the surface Clerk painted behind them` }).toEqual([]);
  expect(rows.length, `${state}: no accented Clerk element was found to measure`).toBeGreaterThan(0);
  return rows;
}

/** Exercise the surfaces named in E3 without sending an invitation, changing a
 * plan or adding payment details. Semantic locators select the visible controls;
 * appearance element keys come only from measureClerkAmber's rendered inventory.
 * Tab names are substring matches on purpose: Clerk appends a live count to each
 * one ("Members 2", "Invitations 0"), so an exact name is a locator that breaks
 * the moment somebody is invited. */
export async function visitClerkSettings(page: Page, record: (state: string) => Promise<void>) {
  const profile = page.locator(".cl-organizationProfile-root");
  await expect(profile).toBeVisible();
  await expect(profile.locator(".cl-profileSection").first()).toBeVisible();
  await record("general");
  await profile.getByRole("button", { name: "Members", exact: true }).click();
  await expect(profile.getByRole("tab", { name: "Members" })).toBeVisible();
  await record("members");
  await profile.getByRole("tab", { name: "Invitations" }).click();
  await expect(profile.getByRole("tab", { name: "Invitations" })).toHaveAttribute("aria-selected", "true");
  await record("invitations");
  await profile.getByRole("tab", { name: "Members" }).click();
  await profile.locator(".cl-membersPageInviteButton").click();
  const input = page.locator(".cl-tagInputContainer input");
  await expect(input).toBeVisible();
  await input.fill("contrast@example.invalid");
  await input.press("Enter");
  await expect(page.locator(".cl-tagPillContainer")).toContainText("contrast@example.invalid");
  // A populated address is not a ready form: Clerk keeps Send disabled until a
  // role is chosen too, so asserting enablement without this measures an empty
  // intention. `.invalid` is reserved by RFC 2606 and can never resolve to a
  // real mailbox, which is what makes filling this form safe; Send is never
  // clicked, and choosing the role does not send anything.
  await profile.getByRole("button", { name: "Select role" }).click();
  await profile.getByRole("option", { name: "Moderator" }).or(
    profile.getByRole("menuitem", { name: "Moderator" })).or(
    profile.getByRole("button", { name: "Moderator", exact: true })).first().click();
  await expect(page.locator(".cl-formButtonPrimary")).toBeEnabled();
  await record("invite");
  // Closing and reopening discards the unsent address and returns to a known
  // profile page without depending on Clerk's nested Back button wording.
  await page.locator(".cl-modalCloseButton").click();
  await expect(profile).toHaveCount(0);
  await page.locator(".cl-organizationSwitcherTrigger").click();
  // Clerk's element key, never its English label: 7.8.2 renders this button as
  // "Manage" and the strings come from Clerk's CDN, so nothing in our tree
  // changes when they reword it. The same locator killed six authenticated
  // specs at gate 7; this copy sits outside the gate, so nothing here would
  // ever have gone red. Found by the independent round, not by a runner.
  await page.locator(".cl-organizationSwitcherPopoverActionButton__manageOrganization").click();
  await expect(profile).toBeVisible();
  await profile.getByRole("button", { name: "Billing", exact: true }).click();
  // Clerk fetches the plan list before this section exists, and it is slower
  // than the default expect timeout on a cold instance.
  await expect(profile.getByText("Switch plans", { exact: true })).toBeVisible({ timeout: 30_000 });
  // "Add new payment method" is on this tab, not behind Payments: Billing's tabs
  // are Subscription / Statements / Payments, and the payment-methods *section*
  // sits under Subscription beside the plan. Recorded here for that reason.
  await record("billing");
  await profile.getByRole("tab", { name: "Payments" }).click();
  await expect(profile.getByRole("tab", { name: "Payments" })).toHaveAttribute("aria-selected", "true");
  await record("payments");
}
