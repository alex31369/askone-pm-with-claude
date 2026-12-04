import { openNewRoom } from "./support/host-disclosures";
import { expect, test } from "@playwright/test";
import { readAuthSeed, signInAsHost } from "./support/host";
import { expectDashboardPhoneGeometry, measureDashboardPhoneGeometry } from "./support/geometry";
import { expectStartsField } from "./support/date-time";

/* Real Clerk sign-in, development Postgres, rendered dashboard and native date
 * input. Only Clerk mail delivery is faked by the existing test-address/code
 * harness. This spec creates no room and submits no form. */
const seed = readAuthSeed();

for (const width of [320, 360, 390]) {
  test(`E1b dashboard fits ${width}px with its optional Starts field and brand on row 1`, async ({ page }, testInfo) => {
    await signInAsHost(page, seed.hostA.email);
    await page.setViewportSize({ width, height: 800 });
    await expect(page.getByRole("form", { name: "New room", exact: true })).toBeHidden();
    await openNewRoom(page);
    await expect(page.getByLabel("Room name", { exact: true })).toBeFocused();
    const form = page.getByRole("form", { name: "New room", exact: true });
    await expect(form).toBeVisible();
    await expect(form.locator('input[name="startsAt"][type="datetime-local"]')).toBeVisible();
    try {
      await expectDashboardPhoneGeometry(page, width);
      await expectStartsField(form, /Adding a start time makes Save as upcoming the default/);
    } finally {
      await testInfo.attach(`dashboard-${width}-geometry`, {
        body: JSON.stringify(await measureDashboardPhoneGeometry(page, width), null, 2),
        contentType: "application/json",
      });
    }
  });
}
