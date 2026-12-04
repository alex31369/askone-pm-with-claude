import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { readAuthSeed, signInAsHost } from "./support/host";
import { insert, remove, rpc, select } from "./support/seeded";
import { BASE_URL } from "./support/server";
import { expectTheme, themeRefresh } from "./support/theme";
import { expectConsoleMeasure } from "./support/geometry";

// Real member Bar, Clerk session and the on-demand console QR in both actual
// palettes. Comparing only projector QR would never exercise a light surface.
const seed = readAuthSeed();
test("member theme survives reload, QR colors stay fixed, and the Bar fits at 390", async ({ page, context }) => {
  let ownedWorkspace: string | undefined;
  let ownedRoom: string | undefined;
  try {
    await signInAsHost(page, seed.hostA.email);
    if (!seed.hostA.orgId) throw new Error("The theme test requires the host organization.");
    let [workspace] = await select("workspaces", `clerk_org_id=eq.${seed.hostA.orgId}&select=id`);
    if (!workspace) {
      [workspace] = await insert("workspaces", { kind: "organization", clerk_org_id: seed.hostA.orgId });
      ownedWorkspace = String(workspace.id);
    }
    const code = "J" + randomUUID().replaceAll("-", "").slice(0, 5).toUpperCase();
    const [room] = await rpc("prepare_room", { p_workspace_id: workspace.id, p_code: code, p_name: "Theme and QR",
      p_moderated: true, p_starts_at: null, p_starts_tz: null, p_request_id: randomUUID(), p_prepared_limit: 20 });
    ownedRoom = String(room.id);
    await context.addCookies([{ name: "askone-theme", value: "light", url: BASE_URL }]);
    await page.emulateMedia({ colorScheme: "light" });
    await page.goto(`/rooms/${code}`);
    await page.setViewportSize({ width: 3840, height: 2160 });
    await expectConsoleMeasure(page);
    await expectTheme(page, "light");
    await page.getByRole("button", { name: "Show QR", exact: true }).click();
    const readQr = () => page.locator(".qr__code").evaluate(element => ({
      paper: getComputedStyle(element.querySelector("rect")!).fill,
      ink: getComputedStyle(element.querySelector("path")!).fill,
      background: getComputedStyle(element).backgroundColor,
    }));
    const light = await readQr();
    expect(light).toEqual({ paper: "rgb(241, 238, 246)", ink: "rgb(18, 16, 22)", background: "rgb(241, 238, 246)" });
    const refreshed = themeRefresh(page);
    await page.getByRole("group", { name: "Theme", exact: true }).getByRole("button", { name: "Dark", exact: true }).click();
    expect((await refreshed).status()).toBe(200);
    await expectTheme(page, "dark");
    expect(await readQr()).toEqual(light);
    await page.reload();
    await expectTheme(page, "dark");

    await page.setViewportSize({ width: 390, height: 844 });
    // 2026-09-16: Clerk mounts asynchronously and shifts the right-aligned Bar.
    // Separate boundingBox() calls mixed layouts and reported overlap that never
    // rendered. Read every rect together and retry the complete geometry check.
    await expect.poll(async () => {
      const geometry = await page.evaluate(() => {
        const rect = (selector: string) => {
          const element = document.querySelector<HTMLElement>(selector);
          if (!element || !element.checkVisibility({ visibilityProperty: true })) return null;
          const { x, y, width, height } = element.getBoundingClientRect();
          return { x, y, width, height };
        };
        return {
          controls: {
            light: rect('.bar [role="group"][aria-label="Theme"] button:first-child'),
            dark: rect('.bar [role="group"][aria-label="Theme"] button:last-child'),
            // K1e retired the Settings gear; the switcher is what took its
            // place in the Bar, and it is measured on the line below. A second
            // copy of this list lives in `support/geometry.ts`, which is why
            // removing the gear there did not remove it here.
            organization: rect(".bar .cl-organizationSwitcherTrigger"),
            user: rect(".bar .cl-userButtonTrigger"),
          },
          scrollWidth: document.documentElement.scrollWidth,
        };
      });
      const failures: string[] = [];
      const bounds = Object.entries(geometry.controls).flatMap(([name, box]) => {
        if (!box || box.width <= 0 || box.height <= 0) {
          failures.push(`${name}: missing, hidden or empty`);
          return [];
        }
        if (box.x < 0 || box.x + box.width > 390) failures.push(`${name}: outside 0..390 (${box.x}..${box.x + box.width})`);
        return [{ name, ...box }];
      });
      for (const name of ["light", "dark"] as const) {
        const theme = geometry.controls[name];
        if (theme && (theme.width < 44 || theme.height < 44)) failures.push(`${name}: tap target is ${theme.width}x${theme.height}, below 44x44`);
      }
      // The Bar may wrap on a phone; every pair must remain separate in the
      // same layout, whether it shares a row or sits on successive rows.
      for (let i = 0; i < bounds.length; i += 1) {
        for (const right of bounds.slice(i + 1)) {
          const left = bounds[i];
          if (left.x < right.x + right.width && right.x < left.x + left.width
            && left.y < right.y + right.height && right.y < left.y + left.height) {
            failures.push(`${left.name} overlaps ${right.name}`);
          }
        }
      }
      if (geometry.scrollWidth !== 390) failures.push(`document scrollWidth is ${geometry.scrollWidth}, expected 390`);
      return failures;
    }, { message: "Both theme choices and all member Bar controls are visible, fit at 390px, and do not overlap" }).toEqual([]);
  } finally {
    if (ownedRoom) await remove("rooms", `id=eq.${ownedRoom}`);
    if (ownedWorkspace) await remove("workspaces", `id=eq.${ownedWorkspace}`);
  }
});
