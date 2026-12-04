import { expect, test, type BrowserContext, type Frame, type Page } from "@playwright/test";
import { MEET_SIGN_IN_MESSAGES } from "@/lib/zoom-policy";
import { BASE_URL, MEET_TEST_CLIENT_ID } from "./support/server";

/* The signed-out Google Meet panel and Google Identity Services (2026-10-06).

   Real: the running build, its CSP and cookies, the nonce route, the
   credential route and the browser enforcing all of them in a cross-site
   frame under a Meet-origin parent, as in `embed.spec.ts`.
   Fake: Google. A stand-in for `google.accounts.id` is served at Google's own
   URLs — the script, a `/gsi/` frame, the `/gsi/style` sheet and a `/gsi/`
   fetch — so the panel's real CSP is what admits or refuses each of them.
   It records how the panel initializes Google and lets the test hand the panel
   a credential. No request reaches Google, and nothing here proves Google's
   real script, its One Tap UI or a real Google-signed token: those need a
   real Meet call. Token verification against Google's
   keys is proved with local keys in `tests/unit/google-id-token.test.ts`. */

const APP = BASE_URL;
const PARENT = "https://meet.google.com/askone-sign-in-test";
test.use({ launchOptions: { args: ["--disable-features=LocalNetworkAccessChecks"] } });

const GIS_STUB = `(() => {
  const calls = window.__gis = { initialize: [], prompt: 0, buttons: [], cancel: 0, status: null };
  window.google = { accounts: { id: {
    initialize(config) { calls.initialize.push(config); },
    prompt() {
      calls.prompt++;
      fetch("https://accounts.google.com/gsi/status").then(r => { calls.status = r.status; }, e => { calls.status = String(e); });
    },
    renderButton(parent, options) {
      calls.buttons.push(options);
      const sheet = document.createElement("link");
      sheet.rel = "stylesheet"; sheet.href = "https://accounts.google.com/gsi/style";
      document.head.appendChild(sheet);
      const frame = document.createElement("iframe");
      frame.src = "https://accounts.google.com/gsi/button?theme=" + options.theme;
      frame.title = "Sign in with Google Button";
      frame.style.cssText = "border:0;height:40px;width:" + options.width + "px";
      parent.replaceChildren(frame);
    },
    cancel() { calls.cancel++; },
  } } };
})();`;

async function stubGoogle(context: BrowserContext, { reachable = true } = {}) {
  await context.route("https://accounts.google.com/**", route => {
    const url = new URL(route.request().url());
    if (!reachable) return route.abort("internetdisconnected");
    if (url.pathname === "/gsi/client") return route.fulfill({ contentType: "text/javascript", body: GIS_STUB });
    if (url.pathname === "/gsi/style") return route.fulfill({ contentType: "text/css", body: "" });
    if (url.pathname === "/gsi/button") return route.fulfill({ contentType: "text/html", body: "<!doctype html><button>Sign in with Google</button>" });
    if (url.pathname === "/gsi/status") return route.fulfill({ contentType: "application/json", body: "{}", headers: { "access-control-allow-origin": "*" } });
    return route.fulfill({ status: 404, body: "" });
  });
}

async function open(context: BrowserContext, page: Page, width = 360): Promise<Frame> {
  await context.addInitScript(() => {
    const seen: string[] = [];
    (window as unknown as { __csp: string[] }).__csp = seen;
    document.addEventListener("securitypolicyviolation", event => seen.push(`${event.violatedDirective} ${event.blockedURI}`));
  });
  await context.route(PARENT, route => route.fulfill({ contentType: "text/html", body:
    `<!doctype html><html><body style="margin:0"><iframe title="AskOne" width="${width}" height="800" style="border:0" src="${APP}/embed/meet"></iframe></body></html>` }));
  await page.goto(PARENT);
  await expect(page.frameLocator('iframe[title="AskOne"]').getByRole("heading", { name: "AskOne in Google Meet" })).toBeVisible();
  return page.frames().find(frame => frame.url().startsWith(`${APP}/embed/meet`))!;
}

type Recorded = { initialize: { client_id: string; nonce: string; ux_mode: string; context: string; auto_select: boolean;
  cancel_on_tap_outside: boolean; allowed_parent_origin: string[] }[]; prompt: number; buttons: Record<string, unknown>[]; status: unknown };
const recorded = (app: Frame) => app.evaluate(() => {
  const calls = (window as unknown as { __gis?: Recorded }).__gis;
  // Functions do not serialize; everything else the panel passed does.
  return calls ? JSON.parse(JSON.stringify(calls)) as Recorded : null;
});
const violations = (app: Frame) => app.evaluate(() => (window as unknown as { __csp: string[] }).__csp);

test("the signed-out Meet panel loads Google's sign-in under its own CSP and shows One Tap and Google's button", async ({ context, page }) => {
  await stubGoogle(context);
  const app = await open(context, page);
  await expect.poll(async () => (await recorded(app))?.buttons.length ?? 0).toBeGreaterThan(0);
  const calls = (await recorded(app))!;

  // Google's documented One Tap, not FedCM: Google says FedCM sign-in is
  // unavailable for Meet add-ons. Initialized once, prompted once, with our
  // client ID and a nonce from our server; nobody is signed in automatically.
  expect(calls.initialize).toHaveLength(1);
  expect(calls.initialize[0]).toMatchObject({ client_id: MEET_TEST_CLIENT_ID, ux_mode: "popup", context: "signin",
    auto_select: false, cancel_on_tap_outside: true, allowed_parent_origin: ["https://meet.google.com"] });
  expect(calls.initialize[0].nonce).toMatch(/^[A-Za-z0-9_-]{43}$/);
  expect(calls.prompt).toBe(1);

  // Google's own button, in the dark palette's theme, as wide as its column allows.
  expect(calls.buttons.at(-1)).toMatchObject({ type: "standard", theme: "filled_black", size: "large", text: "signin_with", shape: "rectangular" });
  const width = Number(calls.buttons.at(-1)!.width);
  expect(width).toBeGreaterThanOrEqual(200); expect(width).toBeLessThanOrEqual(400);
  const button = page.frames().find(frame => frame.url().startsWith("https://accounts.google.com/gsi/button"));
  expect(button, "the /gsi/ frame was allowed to load").toBeTruthy();
  await expect(button!.getByRole("button", { name: "Sign in with Google" })).toBeVisible();
  await expect.poll(async () => (await recorded(app))?.status).toBe(200);

  // The CSP admitted Google's script, frame, sheet and endpoint and refused
  // nothing else. The one report every embed page raises, Zoom's included, is
  // zod's own capability probe — `try { Function("") } catch` — which the CSP
  // is right to refuse and zod expects (measured on this build, 2026-10-06).
  expect((await violations(app)).filter(report => report !== "script-src eval")).toEqual([]);
  // And the listener is live: a source the policy does not name is reported.
  await app.evaluate(() => { const image = document.createElement("img"); image.src = "https://example.invalid/probe.png"; document.body.append(image); });
  await expect.poll(() => violations(app)).toContain("img-src https://example.invalid/probe.png");

  // The panel stays usable without signing in.
  await expect(app.getByRole("button", { name: "Open room", exact: true })).toBeVisible();
  const slot = app.locator(".panel__vendor");
  const geometry = await slot.evaluate(element => ({ slot: element.getBoundingClientRect().width, height: element.getBoundingClientRect().height,
    frame: element.querySelector("iframe")?.getBoundingClientRect().width ?? 0,
    fits: document.documentElement.scrollWidth === document.documentElement.clientWidth }));
  expect(geometry.frame).toBeLessThanOrEqual(geometry.slot);
  expect(geometry.height).toBeGreaterThanOrEqual(44);
  expect(geometry.fits).toBe(true);
});

test("a credential Google did not sign is refused, said so, and Google is re-armed with a fresh nonce", async ({ context, page }) => {
  await stubGoogle(context);
  const app = await open(context, page);
  await expect.poll(async () => (await recorded(app))?.buttons.length ?? 0).toBeGreaterThan(0);
  const first = (await recorded(app))!.initialize[0].nonce;

  // HS256 with no key Google holds: the classic substitution, carrying the right nonce.
  const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const now = Math.floor(Date.now() / 1000);
  const forged = `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ iss: "https://accounts.google.com", aud: MEET_TEST_CLIENT_ID,
    sub: "attacker", iat: now, exp: now + 600, nonce: first })}.c2lnbmF0dXJl`;
  const answered = page.waitForResponse(response => response.url() === `${APP}/embed/meet/sign-in` && response.request().method() === "POST");
  await app.evaluate(credential => {
    const calls = (window as unknown as { __gis: { initialize: { callback(response: { credential: string }): void }[] } }).__gis;
    calls.initialize.at(-1)!.callback({ credential });
  }, forged);
  const response = await answered;
  expect(response.status()).toBe(401);
  expect(await response.json()).toEqual({ status: "refused" });

  await expect(app.getByText(MEET_SIGN_IN_MESSAGES.again, { exact: true })).toBeVisible();
  // One attempt per nonce: Google is initialized again with a new one, the
  // button redrawn, and One Tap not pushed at the person a second time.
  await expect.poll(async () => (await recorded(app))!.initialize.length).toBe(2);
  const again = (await recorded(app))!;
  expect(again.initialize[1].nonce).not.toBe(first);
  expect(again.prompt).toBe(1);
  expect(again.buttons.length).toBeGreaterThanOrEqual(2);
  expect((await context.cookies(APP)).map(cookie => cookie.name)).not.toContain("askone_meet_host");
  await expect(app.getByRole("heading", { name: "AskOne in Google Meet" })).toBeVisible();
});

test("Google's button follows the light palette", async ({ context, page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await stubGoogle(context);
  const app = await open(context, page);
  await expect.poll(async () => (await recorded(app))?.buttons.at(-1)?.theme).toBe("outline");
});

test("when Google cannot be reached the panel says so and still opens a room by code", async ({ context, page }) => {
  await stubGoogle(context, { reachable: false });
  const app = await open(context, page);
  await expect(app.getByText(MEET_SIGN_IN_MESSAGES.load, { exact: true })).toBeVisible();
  await expect(app.locator(".panel__vendor")).toHaveCount(0);
  await expect(app.getByRole("button", { name: "Open room", exact: true })).toBeVisible();
});
