import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { insert, remove, rpc } from "./support/seeded";

// Real public browser and applied dev schema; the fixture replaces only a host.
test("phone view strip owns a nonzero gap for empty Live, empty Answered and populated feeds", async ({ page }) => {
  const [w] = await insert("workspaces",{kind:"organization",clerk_org_id:`org_test_${randomUUID()}`});
  try {
    const code=randomUUID().replaceAll("-","").slice(0,6).toUpperCase();
    const [room]=await rpc("open_room",{p_workspace_id:w.id,p_code:code,p_name:"Spacing",p_moderated:true,p_participant_cap:100,p_open_limit:1});
    await page.setViewportSize({width:390,height:844});
    await page.context().addCookies([{name:"askone-theme",value:"light",url:test.info().project.use.baseURL as string}]);
    for (const view of ["audience","answered"]) {
      await page.goto(`/r/${code}?view=${view}`);
      await expect(page.locator("html")).toHaveAttribute("data-theme","light");
      await expect(page.locator(".empty__title")).toBeVisible();
      const gap=await page.evaluate(()=>document.querySelector(".empty__title")!.getBoundingClientRect().top-document.querySelector(".roomviews nav")!.getBoundingClientRect().bottom);
      expect(gap).toBeGreaterThanOrEqual(16);
    }
    await insert("questions",{room_id:room.id,body:"A visible question",status:"approved"});
    await page.goto(`/r/${code}`);
    await expect(page.getByRole("tab",{name:"Top",exact:true})).toBeVisible();
    const gap=await page.evaluate(()=>document.querySelector(".roomviews + .tabs")!.getBoundingClientRect().top-document.querySelector(".roomviews nav")!.getBoundingClientRect().bottom);
    expect(gap).toBeGreaterThanOrEqual(16);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(390);
    // A regex, not a literal: the label is two spans and the arrow is
    // aria-hidden, so what joins them in the accessible name is the browser's
    // business, not a string we can predict from the markup.
    const loop=page.getByRole("link",{name:/Create your own room — free/});
    await expect(loop).toHaveAttribute("target","_blank");
    await expect(loop).toHaveAttribute("href","/?utm_source=room&utm_medium=participant&utm_campaign=loop");
  } finally { await remove("workspaces",`id=eq.${w.id}`); }
});

test("wall branding does not join the open URL, repeats no closed advertisement and keeps the address lowercase",async({page})=>{
  const [w]=await insert("workspaces",{kind:"organization",clerk_org_id:`org_test_${randomUUID()}`});
  try {
    const code=randomUUID().replaceAll("-","").slice(0,6).toUpperCase();
    const [room]=await rpc("open_room",{p_workspace_id:w.id,p_code:code,p_name:"Wall branding",p_moderated:true,p_participant_cap:100,p_open_limit:1});
    await page.goto(`/r/${code}/projector`);
    await expect(page.locator(".projector__foot .room-brand")).toHaveCount(0);
    await expect(page.locator(".room-brand__address")).toHaveText("askone.org");
    expect(await page.locator(".room-brand__address").innerText()).toBe("askone.org");
    await rpc("close_room",{p_room_id:room.id,p_recipient_hash:randomUUID().replaceAll("-","").padEnd(64,"0")});
    await page.reload();
    await expect(page.locator(".room-brand")).toHaveCount(1);
    // L2 moved the offer from the side's footer into the wall's own footer.
    await expect(page.locator(".projector__base .room-brand")).toHaveCount(1);
    await expect(page.locator(".projector__foot .room-brand")).toHaveCount(0);
    expect(await page.locator(".room-brand__address").innerText()).toBe("askone.org");
  } finally {await remove("workspaces",`id=eq.${w.id}`);}
});
