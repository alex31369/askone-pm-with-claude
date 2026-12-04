import { createHash, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { test, expect } from "@playwright/test";
import { createClerkClient } from "@clerk/backend";
import { completeClerkTestSignIn, ensureOrganization, ensureUser, signInAsHost, testEmails } from "../e2e/support/host";
import { BASE_URL } from "../e2e/support/server";

// No identity/Clerk/HTTP mocks. Only the existing fixed-code test-mail delivery
// and testing-token bot bypass are synthetic, exactly as in e2e:auth.
test("a real development DCR + PKCE grant reaches the host MCP", async ({ page }) => {
  let phase = "development guard";
  let clientId: string | undefined;
  let alternateOrgId: string | undefined;
  const clerk = createClerkClient({ secretKey: process.env.CLERK_SECRET_KEY });
  const callback = createServer();
  let callbackTimeout: ReturnType<typeof setTimeout> | undefined;
  try {
    expect(new URL(BASE_URL).hostname).toBe("localhost");
    phase = "test admin fixture";
    const email = testEmails().a;
    const userId = await ensureUser(email);
    const orgId = await ensureOrganization(userId, "AskOne e2e — host A");
    const memberships = await clerk.organizations.getOrganizationMembershipList({ organizationId: orgId, userId: [userId], limit: 1 });
    expect(memberships.data[0]?.role).toBe("org:admin");
    const org = await clerk.organizations.getOrganization({ organizationId: orgId });
    phase = "public discovery";
    const prmResponse = await fetch(`${BASE_URL}/.well-known/oauth-protected-resource/api/mcp`);
    expect(prmResponse.status).toBe(200);
    const prm = await prmResponse.json();
    const issuer = prm.authorization_servers[0] as string;
    expect(issuer).toMatch(/^https:\/\/[^/]+\.clerk\.accounts\.dev$/);
    expect(prm.resource).toBe(`${BASE_URL}/api/mcp`);
    const metadataResponse = await fetch(`${issuer}/.well-known/oauth-authorization-server`);
    expect(metadataResponse.status).toBe(200);
    const metadata = await metadataResponse.json();
    expect(metadata.issuer).toBe(issuer);
    // Refuse even a misconfigured development discovery document that points
    // its sensitive operations at a different (possibly live) provider.
    for (const endpoint of [metadata.registration_endpoint, metadata.authorization_endpoint, metadata.token_endpoint]) {
      expect(new URL(endpoint).origin).toBe(issuer);
    }
    await new Promise<void>(resolve => callback.listen(0, "127.0.0.1", resolve));
    const address = callback.address();
    if (!address || typeof address === "string") throw new Error("Callback listener unavailable");
    const redirectUri = `http://localhost:${address.port}/oauth/callback`;
    const scope = "openid profile email user:org:read";
    phase = "dynamic registration";
    const registration = await fetch(metadata.registration_endpoint, { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ client_name: "AskOne L10 automated development acceptance", redirect_uris: [redirectUri],
        token_endpoint_auth_method: "none", grant_types: ["authorization_code"], response_types: ["code"], scope }) });
    expect(registration.status).toBe(201);
    const registered = await registration.json();
    clientId = registered.client_id;
    expect(typeof clientId).toBe("string");
    console.log("OAuth development DCR client:", clientId);
    const verifier = randomBytes(32).toString("base64url");
    const state = randomBytes(32).toString("base64url");
    const codePromise = new Promise<string>((resolve, reject) => {
      callbackTimeout = setTimeout(() => reject(new Error("Consent callback timed out")), 100_000);
      callback.on("request", (req, res) => {
        const url = new URL(req.url ?? "/", redirectUri);
        if (url.pathname !== "/oauth/callback") { res.writeHead(404).end(); return; }
        const code = url.searchParams.get("code");
        if (url.searchParams.get("state") !== state || !code) {
          res.writeHead(400).end("OAuth acceptance failed"); reject(new Error("OAuth callback rejected")); return;
        }
        clearTimeout(callbackTimeout); res.writeHead(200, { "Content-Type": "text/plain", "Cache-Control": "no-store" }).end("OAuth acceptance complete"); resolve(code);
      });
    });
    // Attach a rejection handler immediately while the browser works on consent.
    void codePromise.catch(() => {});
    const authorization = new URL(metadata.authorization_endpoint);
    for (const [key, value] of Object.entries({ client_id: clientId!, redirect_uri: redirectUri, response_type: "code", scope,
      resource: prm.resource, state, code_challenge_method: "S256", code_challenge: createHash("sha256").update(verifier).digest("base64url") })) {
      authorization.searchParams.set(key, value);
    }
    phase = "browser sign-in";
    await signInAsHost(page, email, "/rooms", org.name);
    // Add a disposable second membership after the app sign-in. This forces
    // Clerk's organization choice instead of accepting an automatic singleton.
    phase = "temporary alternate organization";
    alternateOrgId = (await clerk.organizations.createOrganization({ name: "AskOne L10 alternate OAuth acceptance", createdBy: userId })).id;
    // @clerk/testing assumes FAPI responses are JSON and follows redirects.
    // OAuth consent returns 302: preserve it for the browser, with the same
    // testing-token bot bypass, so the helper cannot log credential URLs.
    await page.context().route(`${issuer}/v1/me/oauth/consent/**`, async route => {
      const url = new URL(route.request().url());
      url.searchParams.set("__clerk_testing_token", process.env.CLERK_TESTING_TOKEN!);
      const response = await route.fetch({ url: url.href, maxRedirects: 0 });
      await route.fulfill({ response });
    });
    phase = "Clerk consent and organization selection";
    await page.goto(authorization.href);
    // Account Portal is a different origin from the app and can require its
    // own UI sign-in even when the app session is already authenticated.
    const identifier = page.locator('input[name="identifier"]');
    // Current Clerk consent renders a button/listbox, not a combobox. Keep
    // native select/combobox support for SDK variants too.
    const selector = page.getByRole("combobox").or(page.locator('button[aria-haspopup="listbox"]'));
    const allow = page.getByRole("button", { name: "Allow", exact: true });
    const chooser = page.getByRole("heading", { name: "Choose an organization", exact: true });
    await identifier.or(selector).or(allow).or(chooser).first().waitFor({ timeout: 30_000 });
    if (await identifier.isVisible()) {
      phase = "Account Portal sign-in";
      await completeClerkTestSignIn(page, email);
    }
    // Clerk's native consent surface owns the selector. Prefer its semantic
    // controls and select the named fixture explicitly, never the first org.
    phase = "organization picker";
    await selector.first().or(allow).or(chooser).first().waitFor({ timeout: 30_000 });
    if (await chooser.isVisible()) {
      await page.getByText(org.name, { exact: true }).last().click();
      await selector.first().or(allow).first().waitFor({ timeout: 30_000 });
    }
    if (await selector.first().isVisible()) {
      if (await selector.first().evaluate(el => el.tagName === "SELECT")) {
        await selector.first().selectOption({ label: org.name });
      } else {
        await selector.first().click();
        await page.getByRole("option", { name: org.name }).click();
      }
    }
    phase = "consent confirmation";
    await allow.click();
    phase = "consent callback";
    const code = await codePromise;
    phase = "authorization code exchange";
    const tokenResponse = await fetch(metadata.token_endpoint, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "authorization_code", client_id: clientId!, redirect_uri: redirectUri,
        code, code_verifier: verifier, resource: prm.resource }) });
    const tokens = await tokenResponse.json();
    console.log("OAuth code exchange status:", tokenResponse.status,
      tokenResponse.ok ? "ok" : /^[a-z_]+$/.test(tokens.error ?? "") ? tokens.error : "[error withheld]");
    expect(tokenResponse.status).toBe(200);
    const access = tokens.access_token as string;
    expect(typeof access).toBe("string");
    const [encodedHeader, encodedPayload] = access.split(".");
    const header = JSON.parse(Buffer.from(encodedHeader, "base64url").toString());
    const payload = JSON.parse(Buffer.from(encodedPayload, "base64url").toString());
    const safeClaims = (values: Record<string, unknown>) => Object.fromEntries(Object.entries(values).map(([name, value]) =>
      [name, ["alg", "typ", "kid", "iss", "aud", "sub", "org_id", "client_id", "scope", "scp", "iat", "nbf", "exp"].includes(name) ? value : "[value withheld]"]));
    console.log("OAuth access-token header:", JSON.stringify(safeClaims(header)));
    console.log("OAuth access-token payload claim names:", JSON.stringify(Object.keys(payload).sort()));
    console.log("OAuth access-token non-secret values:", JSON.stringify(safeClaims(payload)));
    phase = "selected organization claim";
    expect(payload.sub).toBe(userId); expect(payload.org_id).toBe(orgId);
    phase = "MCP tools/list";
    const response = await fetch(`${BASE_URL}/api/mcp`, { method: "POST", headers: { "Content-Type": "application/json",
      Accept: "application/json, text/event-stream", Authorization: `Bearer ${access}` },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) });
    console.log("OAuth MCP tools/list status:", response.status);
    const result = await response.json();
    console.log("OAuth MCP result:", JSON.stringify(response.ok ? { toolNames: result.result?.tools?.map((tool: { name: string }) => tool.name) } : { code: result.error?.code }));
    expect(response.status).toBe(200); expect(result.result.tools).toHaveLength(10);
  } catch {
    // Framework errors can contain URLs, codes, request bodies or profiles.
    // Report the phase only; never dump its original error or a browser trace.
    // Closing before Playwright's failure recorder also prevents error-context
    // DOM snapshots from retaining profiles or callback query strings.
    await page.close().catch(() => {});
    throw new Error(`Real development OAuth acceptance failed during: ${phase}. Credentials and browser artifacts withheld.`);
  } finally {
    clearTimeout(callbackTimeout);
    if (callback.listening) {
      callback.closeAllConnections();
      await new Promise<void>(resolve => callback.close(() => resolve()));
    }
    if (clientId) {
      // Only the client created by this run; deleting it removes its test grant.
      // Do not delete/reset the shared e2e users, orgs or workspace.
      try {
        const applications = await clerk.oauthApplications.list({ limit: 100 });
        const application = applications.data.find(app => app.clientId === clientId && app.dynamicallyRegistered);
        if (!application) throw new Error("Test application not found");
        await clerk.oauthApplications.delete(application.id);
      }
      catch { console.log("OAuth acceptance cleanup: test client could not be deleted; remove that acceptance client in the development dashboard."); }
    }
    if (alternateOrgId) {
      try { await clerk.organizations.deleteOrganization(alternateOrgId); }
      catch { console.log("OAuth acceptance cleanup: remove alternate development organization:", alternateOrgId); }
    }
  }
});
