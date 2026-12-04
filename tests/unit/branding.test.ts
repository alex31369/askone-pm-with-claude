import { randomUUID } from "node:crypto";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Real permissions, upload/action and HTTP response; DB/session/Origin are seams.
const mocks = vi.hoisted(() => ({ current: vi.fn(), upsert: vi.fn(), eq: vi.fn(), read: vi.fn(), limit: vi.fn(), origin: vi.fn(), remove: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
// `useRouter` too: since `2026-09-21` the letterhead renders inside `RoomHead`,
// which carries the theme switch, and the test below renders that real pairing
// rather than a stand-in heading.
vi.mock("next/navigation", () => ({ redirect: () => { throw new Error("redirect"); },
  useRouter: () => ({ refresh: () => {} }) }));
vi.mock("@/lib/rooms", () => ({ currentWorkspace: mocks.current }));
vi.mock("@/lib/request", () => ({ assertSameOrigin: mocks.origin }));
vi.mock("@/lib/rate-limit", () => ({ rateLimit: mocks.limit }));
vi.mock("@/lib/db", () => ({ db: () => ({ from: () => ({ upsert: mocks.upsert,
  delete: mocks.remove, select: () => ({ eq: mocks.eq }) }) }) }));
import { loadWorkspaceLogo, saveWorkspaceLogo } from "@/app/logo-actions";
import { workspaceLogo } from "@/lib/workspace-logo";
import { GET } from "@/app/logos/[key]/route";
import { ROOM_OFFER, RoomBrand, RoomLogo } from "@/components/kit/RoomBrand";
import { Screen } from "@/components/kit/primitives";
import { RoomHead } from "@/components/kit/RoomShell";
import { WorkspaceLogo } from "@/components/screens/WorkspaceLogo";
const workspace = { id: "a", kind: "organization" as const, clerk_org_id: "org-a", clerk_user_id: null };
const caller = { userId: "user", orgId: "org-a", orgRole: "org:admin" };
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a3e0AAAAASUVORK5CYII=", "base64");
beforeEach(() => {
  vi.clearAllMocks(); mocks.current.mockResolvedValue({ workspace, caller }); mocks.limit.mockResolvedValue(null);
  mocks.upsert.mockResolvedValue({ error: null }); mocks.read.mockResolvedValue({ data: null, error: null });
  mocks.eq.mockReturnValue({ maybeSingle: mocks.read, then: (resolve: (v: unknown) => void) => resolve({ error: null }) });
  mocks.remove.mockReturnValue({ eq: mocks.eq });
});
function form() {
  const f = new FormData(); f.set("logo", new File([png], "logo.svg", { type: "image/svg+xml" })); f.set("workspaceId", "foreign"); return f;
}
describe("workspace branding", () => {
  it("loads the current random key after rechecking room:manage", async () => {
    const key = randomUUID();
    mocks.read.mockResolvedValue({ data: { key }, error: null });
    expect(await loadWorkspaceLogo()).toEqual({ logoKey: key });
    expect(mocks.origin).not.toHaveBeenCalled();
    expect(mocks.limit).not.toHaveBeenCalled();
  });

  it("accepts a PNG named .svg by its bytes, derives ownership, and replaces the URL each time", async () => {
    await saveWorkspaceLogo({}, form()); await saveWorkspaceLogo({}, form());
    const [a,b] = mocks.upsert.mock.calls.map(([arg]) => arg);
    expect(a).toMatchObject({ workspace_id: "a", content_type: "image/png", bytes: `\\x${png.toString("hex")}` });
    expect(a.key).not.toBe(b.key); expect(mocks.origin).toHaveBeenCalledTimes(2);
  });
  it("refuses foreign workspace reads and replacements before database access", async () => {
    const foreign = { ...caller, orgId: "org-b" };
    await expect(workspaceLogo(workspace, foreign)).rejects.toThrow("Not allowed");
    mocks.current.mockResolvedValue({ workspace, caller: foreign });
    await expect(saveWorkspaceLogo({}, form())).rejects.toThrow("Not allowed");
    expect(await loadWorkspaceLogo()).toEqual({ error: "Could not load the organization logo." });
    expect(mocks.upsert).not.toHaveBeenCalled(); expect(mocks.eq).not.toHaveBeenCalled();
  });
  it("refuses a moderator and scopes repeatable removal to the current workspace", async () => {
    mocks.current.mockResolvedValue({ workspace, caller: { ...caller, orgRole: "org:moderator" } });
    await expect(saveWorkspaceLogo({}, form())).rejects.toThrow("Not allowed");
    mocks.current.mockResolvedValue({ workspace, caller }); const f = form(); f.set("intent", "remove");
    await saveWorkspaceLogo({},f); await saveWorkspaceLogo({},f);
    expect(mocks.eq).toHaveBeenCalledWith("workspace_id","a"); expect(mocks.remove).toHaveBeenCalledTimes(2);
  });
  it("honors the management throttle and rejects SVG bytes", async () => {
    mocks.limit.mockResolvedValueOnce({ error: "wait", retryAfter: 5 });
    expect(await saveWorkspaceLogo({},form())).toMatchObject({ error: "wait" });
    const f = form(); f.set("logo", new File(["<svg/>"],"x.png",{ type: "image/png" }));
    expect(await saveWorkspaceLogo({},f)).toHaveProperty("error"); expect(mocks.upsert).not.toHaveBeenCalled();
  });
  it("serves only a known random key with fixed image type and immutable/no-sniff headers", async () => {
    const key = randomUUID(); const request = new Request(`https://askone.test/logos/${key}`);
    expect((await GET(request,{ params: Promise.resolve({ key }) })).status).toBe(404);
    mocks.read.mockResolvedValue({ data: { bytes: `\\x${png.toString("hex")}`, content_type: "image/png" }, error: null });
    const response = await GET(request,{ params: Promise.resolve({ key }) });
    expect(mocks.eq).toHaveBeenCalledWith("key",key);
    expect(response.headers.get("Cache-Control")).toBe("public, max-age=31536000, immutable");
    expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(response.headers.get("Content-Type")).toBe("image/png");
    expect(Buffer.from(await response.arrayBuffer())).toEqual(png);
  });
  it("tracks only phone links, preserves the tab, and keeps the two brand slots exclusive", () => {
    const phone = renderToStaticMarkup(createElement(RoomBrand));
    expect(phone).toContain('href="/?utm_source=room&amp;utm_medium=participant&amp;utm_campaign=loop"');
    expect(phone).toContain('target="_blank"');
    const wall = renderToStaticMarkup(createElement(RoomBrand,{ wall: true }));
    expect(wall).not.toContain("utm_"); expect(wall).not.toContain("<a ");
    // Paying for branding is what removes our line, so neither slot may render
    // the other's case and a branded surface must never show both. Asserted as
    // the pair rather than one component, because the defect this pins is two
    // brands on one screen, which no single-component assertion can see.
    const key = randomUUID();
    const brandedLine = renderToStaticMarkup(createElement(RoomBrand,{ logoKey: key }));
    const brandedLogo = renderToStaticMarkup(createElement(RoomLogo,{ logoKey: key }));
    expect(brandedLine).toBe("");
    expect(brandedLogo).toContain("<img"); expect(brandedLogo).not.toContain(ROOM_OFFER);
    // An unbranded room has no letterhead at all; the line below is the whole slot.
    expect(renderToStaticMarkup(createElement(RoomLogo))).toBe("");
    expect(renderToStaticMarkup(createElement(RoomLogo,{ wall: true }))).toBe("");
  });

  /* The owner asked for the logo *above the room name*, so position is the
     requirement and a component test cannot see it: `RoomLogo` renders the
     same markup wherever `Screen` puts it. Pin the call site, in the layer
     that ships — the testing policy, the rule K1 round 4 produced one screen
     over. Compared by index in the markup, which is the order a reader meets
     them in and the only thing "above" can mean before CSS runs. */
  it("puts the paid letterhead above the participant room's content, and our line below it", () => {
    const key = randomUUID();
    // `RoomHead` is the call site that places it, since `2026-09-21` — the
    // letterhead moved inside the room panel so it shares that panel's surface
    // and its 16px gutter. So render the pairing that ships rather than a bare
    // heading, or this pins a composition no screen builds.
    const markup = renderToStaticMarkup(createElement(Screen,
      { participant: true, logoKey: key,
        children: createElement(RoomHead, { name: "Room name", live: true, stats: [], logoKey: key }) }));
    // Anchor on the letterhead's own class, never on the logo URL: React emits
    // a <link rel="preload" as="image" href="/logos/..."> at the very top of
    // the document, so an index of the URL finds that hint at position 37 and
    // the assertion passes whatever the image's real position is. Measured
    // 2026-09-20, by moving the letterhead back below the content and watching
    // this test stay green — which is the whole reason it is written this way.
    const logo = markup.indexOf("room-brand--head");
    const name = markup.indexOf("Room name");
    expect(logo, "the letterhead must render").toBeGreaterThan(-1);
    expect(markup, "the letterhead must carry the image").toContain(`<img src="/logos/${key}"`);
    expect(logo, "the logo must come before the room's name").toBeLessThan(name);
    expect(markup).not.toContain(ROOM_OFFER);
    // Order alone cannot see what `2026-09-21` actually changed. Outside the
    // panel the letterhead was *already* above the name and still wrong: it sat
    // on the page ground at `.screen__content`'s gutter while the name sat
    // inside `.roomhead`'s 16px, with no air above it at all. What makes the
    // two share a surface and a left edge is that the letterhead is *inside*
    // the panel, and only a structural assertion can hold that — move it back
    // out and every order assertion above stays green.
    const panel = markup.indexOf('class="roomhead"');
    expect(panel, "the room panel must render").toBeGreaterThan(-1);
    expect(logo, "the letterhead must sit inside the room panel, not above it")
      .toBeGreaterThan(panel);

    // The unbranded room is the mirror: no letterhead, and our line sits under
    // the content rather than over it.
    const plain = renderToStaticMarkup(createElement(Screen,
      { participant: true,
        children: createElement(RoomHead, { name: "Room name", live: true, stats: [] }) }));
    expect(plain).not.toContain("/logos/");
    expect(plain.indexOf(ROOM_OFFER)).toBeGreaterThan(plain.indexOf("Room name"));
  });

  /* The settings panel shows the admin what the audience currently sees, and
     that used to be one component choosing between two cases. Splitting them
     left this call site rendering only `RoomBrand`, which is now empty exactly
     when a logo exists — so an organization that had just uploaded one was
     shown nothing at all, under a note saying it was saved. Caught by the
     authenticated mile (gate 6, `2026-09-20`) and pinned here because a
     nine-minute browser run is the wrong place to learn that a component was
     split without its call sites. The claim is the either/or, not the markup:
     exactly one of the two renders, whichever way the key goes. */
  it("shows the organization the brand its audience currently gets, either way", () => {
    const key = randomUUID();
    const branded = renderToStaticMarkup(createElement(WorkspaceLogo, { logoKey: key }));
    expect(branded).toContain(`<img src="/logos/${key}"`);
    expect(branded).not.toContain(ROOM_OFFER);
    // Removing a logo is only offered once there is one, and it is the control
    // the same browser test drives after this preview appears.
    expect(branded).toContain("Remove logo");

    const plain = renderToStaticMarkup(createElement(WorkspaceLogo, { logoKey: null }));
    expect(plain).toContain(ROOM_OFFER);
    expect(plain).not.toContain("/logos/");
    expect(plain).not.toContain("Remove logo");
  });

  /* And the production call supplies no key at all, which is not the same as
     supplying none. Before `2026-09-20` the two were one value, so an
     organization that has a logo opened this panel and first read our own
     unbranded line with no Remove beside it — a false statement about what
     their audience is seeing, corrected a round trip later. `null` is a
     verdict; the first paint has none to give. Round 7's Low. */
  it("states no brand before the load has answered, because it does not know yet", () => {
    const unknown = renderToStaticMarkup(createElement(WorkspaceLogo, {}));
    expect(unknown).toContain("Loading the organization logo");
    expect(unknown).not.toContain(ROOM_OFFER);
    expect(unknown).not.toContain("/logos/");
    expect(unknown).not.toContain("Remove logo");
  });
});
