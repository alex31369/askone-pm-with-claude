import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { insert, remove, rpc } from "./support/seeded";
import { expectParticipantMeasure, expectReadableText } from "./support/geometry";

// Real anonymous writes, real app CSS and development Postgres. Only the host
// and survey creation are fixtures; neither question rendering nor layout is mocked.
test("a 300-character anonymous word stays readable on phone/tablet and the participant column is capped at 3840", async ({ page }) => {
  const [workspace] = await insert("workspaces", { kind: "organization", clerk_org_id: `org_e2e_kit_${randomUUID()}` });
  try {
    const code = `K${randomUUID().replaceAll("-", "").slice(0, 5).toUpperCase()}`;
    const [room] = await rpc("open_room", { p_workspace_id: workspace.id, p_code: code,
      p_name: "R".repeat(80), p_moderated: false, p_participant_cap: 100, p_open_limit: 1 });
    const [survey] = await rpc("create_survey", { p_room_id: room.id, p_question: "S".repeat(200), p_mode: "single",
      p_results_public: true, p_options: ["A".repeat(80), "B".repeat(80)], p_request_id: randomUUID() });
    await rpc("launch_survey", { p_room_id: room.id, p_survey_id: survey.id });
    await page.goto(`/r/${code}`);
    const text = "Q".repeat(300);
    await page.getByLabel("Ask a question", { exact: true }).fill(text);
    const written = page.waitForResponse(response => response.request().method() === "POST"
      && new URL(response.url()).pathname === `/r/${code}/participate`
      && response.request().postDataJSON()?.action === "ask");
    await page.getByRole("button", { name: "Ask", exact: true }).click();
    expect((await written).status()).toBe(200);
    // The reload proves the anonymous write completed, rather than measuring
    // the optimistic row while a cancelled request disappears underneath it.
    await page.reload();
    for (const width of [390, 768]) {
      await page.setViewportSize({ width, height: 900 });
      await expectReadableText(page, ".qrow__text", text);
    }
    await page.setViewportSize({ width: 3840, height: 2160 });
    await expectParticipantMeasure(page);
    await page.goto(`/r/${code}/projector`);
    for (const width of [390, 768]) {
      await page.setViewportSize({ width, height: 900 });
      await expectReadableText(page, ".projector__text", text);
    }
  } finally { await remove("workspaces", `id=eq.${workspace.id}`); }
});
