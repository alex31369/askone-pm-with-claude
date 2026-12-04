import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
vi.mock("server-only",()=>({}));
vi.mock("@clerk/nextjs",()=>({PricingTable:()=>null}));
const mocks=vi.hoisted(()=>({rpc:vi.fn(),cookie:vi.fn()}));
vi.mock("@/lib/db",()=>({db:()=>({rpc:mocks.rpc})}));
vi.mock("@/lib/visitor",()=>({visitorTokenHash:mocks.cookie}));
vi.mock("@/lib/session",()=>({currentCaller:vi.fn(),currentEntitlements:vi.fn()}));
vi.mock("@/lib/request",()=>({requestOrigin:vi.fn(async()=>"https://askone.test")}));
import { Landing } from "@/components/screens/Landing";
import { demoRoomCode } from "@/lib/demo-config";
import { projectorView } from "@/lib/rooms";
import { joinCode } from "@/lib/qr";
import Home from "@/app/page";
afterEach(()=>{vi.unstubAllEnvs();vi.clearAllMocks();});
it("renders the configured demo invitation and otherwise keeps the inert specimen",async()=>{
  for (const demoCode of [undefined,"DEMO23"]) {
    const demoQr = demoCode ? await joinCode(`https://askone.test/r/${demoCode}`, false) : undefined;
    const html=renderToStaticMarkup(createElement(Landing,{origin:"https://askone.test",demoCode,demoQr}));
    const heroCta=html.match(/<div class="lander__cta">([\s\S]*?)<\/div>/)?.[1];
    expect(heroCta).toBeDefined();
    const ctaAnchors=[...heroCta!.matchAll(/<a\s+([^>]+)>([^<]+)<\/a>/g)].map(match=>({
      className:match[1].match(/class="([^"]+)"/)?.[1]??"",
      href:match[1].match(/href="([^"]+)"/)?.[1],
      text:match[2],
    }));
    // The hero's CTA row is the same two on both arms since `2026-09-21`: the
    // demo's way in moved to the marquee, beside the QR that offers the other
    // way in. Pinned as the whole list, so the button reappearing here is as
    // red as it disappearing from the marquee.
    expect(ctaAnchors.map(anchor=>anchor.href)).toEqual(["/sign-up","/pricing"]);
    expect(ctaAnchors.filter(anchor=>anchor.className.split(" ").includes("btn--primary"))
      .map(anchor=>anchor.href)).toEqual(["/sign-up"]);
    expect(html).not.toContain('href="/r/7KQ2MX"');
    expect(html).toContain(demoCode??"7KQ2MX");
    expect(html).not.toContain("QR code for https://askone.test/r/7KQ2MX");
    // The call site, not the rule. `tests/unit/kit-text.test.ts` pins that
    // `.marquee__url` carries the nowrap; nothing in the gate pinned that the
    // landing's address actually wears the class, so removing `MarqueeUrl` from
    // `Landing.tsx` and leaving the CSS behind would stay green while the
    // address broke mid-code again (round 4, 2026-09-20). Both arms, because
    // the specimen is the one the gate's browser suite renders and the
    // configured landing is the one production serves.
    const foot = html.match(/<div class="marquee__foot">([\s\S]*?)<\/div>\s*<\/div>/)?.[1]
      ?? html.match(/<div class="marquee__foot">([\s\S]*)/)?.[1] ?? "";
    expect(foot, "the marquee must have a foot row on both arms").toBeTruthy();
    if (demoCode) {
      // The call site, not the rule. The way in lives in the marquee's foot
      // now, so pin that it is *there* and an anchor to the real room — a
      // component test cannot see which column a thing renders in, and moving
      // it back to the hero would otherwise stay green.
      const demoAnchor=[...foot.matchAll(/<a\s+([^>]+)>([^<]+)<\/a>/g)].map(match=>({
        className:match[1].match(/class="([^"]+)"/)?.[1]??"",
        href:match[1].match(/href="([^"]+)"/)?.[1],
        text:match[2],
      })).find(anchor=>anchor.href==="/r/DEMO23");
      expect(demoAnchor,"the demo's way in must sit in the marquee foot").toBeDefined();
      expect(demoAnchor?.text).toBe("Open the demo room");
      expect(demoAnchor?.className.split(" ")).toContain("btn--ghost");
      // And the address is gone from this arm: a QR and a button already reach
      // the room, and `.marquee__url`'s `flex: none` would take the whole row.
      expect(foot).not.toContain("marquee__url");
      expect(foot).not.toContain("askone.test/r/DEMO23");
      expect(heroCta).toContain("Open your first room");
      expect(heroCta).not.toContain("Open the demo room");
      expect(heroCta).toContain("See pricing");
      expect(html).toContain("Live demo room");
      expect(html).toContain("Open to everyone, no account. It resets itself every few hours.");
      expect(html).toContain('aria-label="QR code for https://askone.test/r/DEMO23"');
      expect(html).toContain("Scan to open the demo room");
      expect(html).not.toContain("no account needed");
    } else {
      expect(html).toContain("Join code");
      // The specimen has no room and therefore no control, so the address is
      // the only thing showing where an audience would go — and it still wears
      // `.marquee__url`, which is the call site `tests/unit/kit-text.test.ts`
      // pins the rule for (round 4, `2026-09-20`). Removing `MarqueeUrl` here
      // and leaving the CSS behind would stay green while the address broke
      // mid-code again. This arm is the one the gate's browser suite renders.
      const url = foot.match(/<span class="marquee__url">([\s\S]*?)<\/span>/)?.[1];
      expect(url, "the specimen address must sit inside .marquee__url").toBeDefined();
      expect(url).toContain("askone.test/r/7KQ2MX");
      // ...and the sentence beside it must NOT, or it inherits `flex: none` and
      // becomes the thing that refuses to give way.
      expect(url).not.toContain("no account needed");
      expect(html).toContain("askone.test/r/7KQ2MX");
      expect(html).toContain("no account needed");
      expect(html).not.toContain("Open the demo room");
      expect(html).not.toContain("Live demo room");
      expect(html).not.toContain("Open to everyone, no account. It resets itself every few hours.");
      expect(html).not.toContain("Scan to open the demo room");
      expect(html).not.toContain("QR code for https://askone.test/r/DEMO23");
    }
  }
});
it("the server computes only the configured demo's SVG, with no download PNG", async()=>{
  // `Home` renders its JSON-LD beside the landing, so read the landing's own props.
  const landing=async()=>[(await Home()).props.children].flat().find(child=>child?.type===Landing).props;
  vi.stubEnv("DEMO_ROOM_CODE", "DEMO23");
  const configured = await landing();
  expect(configured.demoQr).toMatchObject({url:"https://askone.test/r/DEMO23", png:""});
  expect(configured.demoQr?.path).toMatch(/^M/);
  vi.stubEnv("DEMO_ROOM_CODE", "");
  const absent = await landing();
  expect(absent.demoQr).toBeUndefined();
});
it("validates optional configuration",()=>{
  vi.stubEnv("DEMO_ROOM_CODE","");expect(demoRoomCode()).toBeUndefined();
  vi.stubEnv("DEMO_ROOM_CODE","DEMO23");expect(demoRoomCode()).toBe("DEMO23");
  vi.stubEnv("DEMO_ROOM_CODE","/r/DEMO23");expect(()=>demoRoomCode()).toThrow();
});
it("passes only server configuration to the reset, before the snapshot, with no wall cookie",async()=>{
  vi.stubEnv("DEMO_ROOM_CODE","DEMO23");mocks.rpc.mockResolvedValue({data:null,error:null});
  await projectorView("OTHER2");expect(mocks.rpc.mock.calls.map(([name])=>name)).toEqual(["public_room_snapshot"]);
  mocks.rpc.mockClear();await projectorView("DEMO23");
  expect(mocks.rpc.mock.calls.map(([name])=>name)).toEqual(["reset_demo_room","public_room_snapshot"]);
  expect(mocks.rpc).toHaveBeenNthCalledWith(1,"reset_demo_room",{p_code:"DEMO23",p_demo_code:"DEMO23"});
  expect(mocks.cookie).not.toHaveBeenCalled();
});
