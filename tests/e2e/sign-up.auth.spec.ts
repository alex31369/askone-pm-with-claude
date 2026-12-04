import { randomUUID } from "node:crypto";
import { setupClerkTestingToken } from "@clerk/testing/playwright";
import { expect, test } from "@playwright/test";
import { deleteSignedUpUser, testEmails, verificationCode } from "./support/host";
import { openNewRoom } from "./support/host-disclosures";

/* The sign-up a new customer meets (`test-harness`, v1.6.0). Every other
   authenticated spec signs in accounts that `auth-setup.ts` already landed past
   Clerk's organization task, so nothing drove `<SignUp/>` or the task itself: a
   vendor change there would leave the gate green while every new host was
   stuck. Real: Clerk's development instance, its sign-up and its
   `choose-organization` task, development Postgres. Fake: only mail, through
   Clerk's `+clerk_test` address and fixed code. A fresh address per run; the
   user, its organization and the workspace are deleted however the run ends. */

test("a new host signs up, sets up an organization and opens a first room", async ({ page }) => {
  test.setTimeout(180_000);
  const [local, domain] = testEmails().a.split("@");
  const email = `${local.replace("+clerk_test", `.signup${randomUUID().slice(0, 8)}+clerk_test`)}@${domain}`;
  try {
    await setupClerkTestingToken({ page });
    await page.goto("/sign-up");
    await expect(page.getByRole("heading", { name: "Open your first room.", exact: true })).toBeVisible();

    // Clerk's fields by name, never by label: its English strings ship from its
    // CDN and can change with no diff in this tree (`openOrganizationProfile`).
    await page.locator('input[name="emailAddress"]').fill(email);
    const password = page.locator('input[name="password"]');
    if (await password.count()) await password.fill(`Askone-${randomUUID()}`);
    // Express consent to the terms and the privacy policy before the account exists, Clerk's
    // own setting, on in development since 2026-11-21 and on production with L31
    // (`legal-pages` rule 8). Required, not optional: a sign-up that stops asking fails here.
    const consent = page.locator('input[name="legalAccepted"]');
    await expect(consent).toBeVisible();
    await consent.check();
    // The verify route and its code field can arrive before Clerk has sent the
    // code, and a code filled early is refused with "You need to send a
    // verification code before attempting to verify" (the gate of 2026-11-08,
    // after two green runs). The field is the pixels; `prepare_verification`
    // is the event, as `prepare_first_factor` is for `completeClerkTestSignIn`.
    const sent = page.waitForResponse(response => response.url().includes("prepare_verification") && response.request().method() === "POST", { timeout: 60_000 });
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    await page.waitForURL("**/sign-up/verify-email-address", { timeout: 60_000 });
    await sent;
    await page.locator('input[autocomplete="one-time-code"]').fill(verificationCode());

    // The organization task: a new account has no organization, and the
    // instance requires one before the session is active.
    await page.waitForURL("**/tasks/choose-organization", { timeout: 60_000 });
    const organization = page.locator('input[name="name"]');
    await organization.fill(`Sign-up ${randomUUID().slice(0, 8)}`);
    await page.getByRole("button", { name: "Continue", exact: true }).click();

    await page.waitForURL("**/rooms", { timeout: 60_000 });
    await expect(page.getByRole("heading", { name: "Open a room and the code lights up.", exact: true })).toBeVisible();

    const form = await openNewRoom(page);
    const name = `First room ${randomUUID().slice(0, 8)}`;
    await form.getByLabel("Room name").fill(name);
    await form.getByRole("button", { name: "Open now", exact: true }).click();
    await expect(form).toBeHidden();
    const row = page.locator(".table__row").filter({ hasText: name });
    await expect(row).toBeVisible();
    await expect(row.locator(".table__code")).toHaveText(/^[A-Z0-9]{6}$/);
  } finally {
    await deleteSignedUpUser(email);
  }
});
