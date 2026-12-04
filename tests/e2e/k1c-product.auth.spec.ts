import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { openOrganizationProfile, readAuthSeed, seedSecondOpenRoom, signInAsHost } from "./support/host";
import { select, remove, rpc } from "./support/seeded";
const seed=readAuthSeed();

// Real host session/actions and dev schema. No subscription purchase or mail.
test("Duplicate navigates to a prepared copy and logo upload replaces its immutable URL",async({page})=>{
  test.setTimeout(180_000);
  const code=await seedSecondOpenRoom(seed.hostA,"Reusable workshop");
  const [room]=await select("rooms",`code=eq.${code}&select=id,workspace_id`);
  let copiedId:string|undefined;
  const [survey]=await rpc("create_survey",{p_room_id:room.id,p_question:"Which example should we explore?",p_mode:"single",p_results_public:true,p_options:["Design","Delivery"],p_request_id:randomUUID()});
  try {
    await signInAsHost(page,seed.hostA.email);await page.goto(`/rooms/${code}`);
    await page.getByRole("button",{name:"Duplicate",exact:true}).click();
    await expect(page).toHaveURL(new RegExp(`/rooms/(?!${code})[A-Z0-9]{6}$`));
    const copiedCode=new URL(page.url()).pathname.split("/").at(-1)!;
    const [copy]=await select("rooms",`code=eq.${copiedCode}&select=id,status`);copiedId=String(copy.id);
    expect(copy.status).toBe("prepared");
    await expect(page.getByRole("article",{name:"Which example should we explore?",exact:true})).toContainText("Draft");
    const [copySurvey]=await select("surveys",`room_id=eq.${copy.id}&select=id`);
    expect(copySurvey.id).not.toBe(survey.id);
    await page.goto("/rooms");
    await openOrganizationProfile(page, "Organization logo");
    await page.setViewportSize({width:390,height:844});
    const bytes=Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a3e0AAAAASUVORK5CYII=","base64");
    const upload=async()=>{
      await expect(page.getByRole("button",{name:"Upload logo",exact:true})).toBeDisabled();
      await page.locator('input[type="file"]').setInputFiles({name:"logo.png",mimeType:"image/png",buffer:bytes});
      await expect(page.getByRole("button",{name:"Upload logo",exact:true})).toBeEnabled();
      const selectedPreview=page.getByRole("img",{name:"Selected logo preview",exact:true});
      await expect(selectedPreview).toBeVisible();
      await expect.poll(() => selectedPreview.evaluate(image => (image as HTMLImageElement).naturalWidth))
        .toBeGreaterThan(0);
      const saved=page.waitForResponse(r=>r.request().method()==="POST"&&new URL(r.url()).pathname==="/rooms");
      await page.getByRole("button",{name:"Upload logo",exact:true}).click();expect((await saved).status()).toBe(200);
      await expect(page.getByRole("img",{name:"Selected logo preview",exact:true})).toHaveCount(0);
    };
    await upload();
    const preview=page.locator(".logo-settings img");await expect(preview).toBeVisible();
    const old=await preview.getAttribute("src");
    expect((await page.request.get(old!)).headers()["content-type"]).toBe("image/png");
    await upload();await expect(preview).not.toHaveAttribute("src",old!);
    expect((await page.request.get(old!)).status()).toBe(404);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(390);
    const dimensions=await preview.boundingBox();expect(dimensions!.height).toBeLessThanOrEqual(40);expect(dimensions!.width).toBeLessThanOrEqual(200);
    await page.getByRole("button",{name:"Remove logo",exact:true}).click();await expect(preview).toHaveCount(0);
  } finally {
    await remove("workspace_logos",`workspace_id=eq.${room.workspace_id}`);
    if(copiedId) await remove("rooms",`id=eq.${copiedId}`);
    await remove("rooms",`id=eq.${room.id}`);
  }
});
