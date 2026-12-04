import { createHmac, randomUUID } from "node:crypto";
import type { BrowserContext, Page } from "@playwright/test";
import { encryptZoomContext } from "../../support/zoom-context";
import { BASE_URL } from "./server";
import { remove } from "./seeded";
import { ZOOM_TEST_HOST_UID } from "../../../src/lib/zoom-policy";

export const ZOOM_PARENT = "https://app.zoom.us/askone-l1-test";
function zoomIdentity(uid: string) {
  const pepper = process.env.API_TOKEN_PEPPER;
  if (!pepper) throw new Error("Zoom fixture cleanup needs API_TOKEN_PEPPER");
  // Fixture ownership/cleanup only. Authentication is exercised through real
  // AES contexts and the application's cookie; no browser receives the pepper.
  const key = (purpose: string) => createHmac("sha256", pepper).update(`askone/zoom/${purpose}/v1`).digest();
  const hash = createHmac("sha256", key("identity")).update(uid).digest("hex");
  const day = new Date().toISOString().slice(0, 10);
  const userDayHash = (date: string) => createHmac("sha256",
    createHmac("sha256", key("starts-user")).update(date).digest()).update(hash).digest("hex");
  return { uid, hash, day, dayHash: userDayHash(day), userDayHash };
}

export function zoomActor() {
  const { userDayHash, ...actor } = zoomIdentity(`zoom_e2e_${randomUUID()}`);
  return { ...actor,
    async cleanup() {
      await remove("workspaces", `kind=eq.zoom&zoom_user_hash=eq.${actor.hash}`);
      for (const date of new Set([actor.day, new Date().toISOString().slice(0, 10)])) {
        await remove("zoom_start_usage", `user_day_hash=eq.${userDayHash(date)}`);
      }
    } };
}

/** Read-only fixture identity. The ordinary-browser test shares the owner's
 * test workspace, so it must clean up only rows it creates, not this actor. */
export function zoomTestActor() {
  const { userDayHash: _userDayHash, ...actor } = zoomIdentity(ZOOM_TEST_HOST_UID);
  return actor;
}

export async function zoomHome(context: BrowserContext, page: Page, uid: string | null, query = "") {
  await context.route(ZOOM_PARENT, route => route.fulfill({ contentType: "text/html", body:
    `<!doctype html><html><body><iframe title="AskOne" width="320" height="1000" src="${BASE_URL}/embed/zoom${query}"></iframe></body></html>` }));
  await context.setExtraHTTPHeaders({ "x-zoom-app-context": encryptZoomContext({
    ...(uid === null ? {} : { uid }), typ: "meeting", ts: Date.now() - 1000, exp: Date.now() + 15 * 60_000,
  }) });
  await page.goto(ZOOM_PARENT);
  // Real Zoom supplies the header only at Home. Later actions, reloads and
  // client navigation must prove ownership with the browser's actual cookie.
  await context.setExtraHTTPHeaders({});
  return page.frameLocator('iframe[title="AskOne"]');
}
