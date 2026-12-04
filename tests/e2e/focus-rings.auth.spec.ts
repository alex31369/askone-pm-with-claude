import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { tabThroughRings } from "./support/focus-rings";
import { readAuthSeed, signInAsHost } from "./support/host";
import { insert, remove, rpc, select } from "./support/seeded";

/* The member console, walked with Tab from the top at a phone's and a desk's
   width, with every kind of control it draws in a moderated room: waiting and
   approved questions, a live survey, and a closed and a draft survey, which
   fold to one line. Every stop must show its whole ring
   (`./support/focus-rings.ts`). A folded survey's heading lost its ring to the
   panel around it until L35 (review 013-30 #1, BACKLOG 34). */
const seed = readAuthSeed();

test("every control a keyboard reaches on the console shows its whole ring", async ({ page }) => {
  test.setTimeout(180_000);
  if (!seed.hostA.orgId) throw new Error("The console walk needs the host's test organization.");
  let [workspace] = await select("workspaces", `clerk_org_id=eq.${seed.hostA.orgId}&select=id`);
  const ownsWorkspace = !workspace;
  if (!workspace) [workspace] = await insert("workspaces", { kind: "organization", clerk_org_id: seed.hostA.orgId });
  let roomId: string | undefined;
  try {
    const code = `K${randomUUID().replaceAll("-", "").slice(0, 5).toUpperCase()}`;
    const [room] = await rpc("open_room", { p_workspace_id: workspace.id, p_code: code,
      p_name: "Keyboard walk", p_moderated: true, p_participant_cap: 100, p_open_limit: 99 });
    roomId = String(room.id);
    const [person] = await rpc("join_room", { p_room_id: roomId, p_token_hash: randomUUID().replaceAll("-", "").repeat(2) });
    await insert("questions", [
      { room_id: roomId, participant_id: person.id, body: "Waiting for a moderator", status: "pending", vote_count: 0 },
      { room_id: roomId, participant_id: person.id, body: "Already on the screen", status: "approved", vote_count: 2 },
    ]);
    const survey = async (question: string) => (await rpc("create_survey", { p_room_id: roomId, p_question: question,
      p_mode: "single", p_results_public: true, p_options: ["Yes", "No"], p_request_id: randomUUID() }))[0];
    const live = await survey("Live: is the pace right?");
    await rpc("launch_survey", { p_room_id: roomId, p_survey_id: live.id });
    const closed = await survey("Closed: did the demo work?");
    await rpc("launch_survey", { p_room_id: roomId, p_survey_id: closed.id });
    await rpc("close_survey", { p_room_id: roomId, p_survey_id: closed.id });
    await survey("Draft: what should we cover next?");

    await signInAsHost(page, seed.hostA.email);
    for (const width of [390, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`/rooms/${code}`);
      await expect(page.getByRole("button", { name: /^Approve/ }).first()).toBeVisible();
      const stops = await tabThroughRings(page, `console at ${width}`);
      // Positive control: the walk reached what the console is for. At a
      // phone's width the console shows one section at a time, so the
      // folded surveys are reached only at the desk's.
      expect(stops.some(stop => stop.includes('"Approve')), `Approve reached at ${width}`).toBe(true);
      if (width === 1280) {
        expect(stops.filter(stop => stop.startsWith("summary.survey__line")), "both folded surveys reached").toHaveLength(2);
        expect(stops.some(stop => stop.startsWith("summary.panel__summary")), "Room settings reached").toBe(true);
      }
    }
  } finally {
    if (roomId) await remove("rooms", `id=eq.${roomId}`);
    if (ownsWorkspace) await remove("workspaces", `id=eq.${workspace.id}`);
  }
});
