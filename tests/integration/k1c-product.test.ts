import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { audienceSurveys, memberSurvey, toPublicSurvey } from "@/lib/surveys";
import { entitlementsFrom } from "@/lib/plan";
import { SERVER, REASON_TO_SKIP, makeWorkspace, makeRoom, makeParticipant, fakeHash, dropWorkspaces } from "./support/project";

// Real applied SQL, locks and DTOs; fake Clerk features/identities. No provider.
function must<T>(result: { data: T; error: unknown }): NonNullable<T> { expect(result.error).toBeNull(); expect(result.data).not.toBeNull(); return result.data!; }
const code = () => randomUUID().replaceAll("-", "").slice(0,6).toUpperCase();
describe.skipIf(REASON_TO_SKIP)("K1c public branding, projection, demo and duplication", () => {
  const owned: string[] = [];
  async function workspace() { const w = await makeWorkspace(); owned.push(w.id); return w; }
  afterAll(() => dropWorkspaces(owned));
  const snapshot = async (roomCode: string) => must(await SERVER.rpc("public_room_snapshot", { p_code: roomCode })) as Record<string, unknown>;
  async function survey(roomId: string, kind = "choice", visible = true) {
    return must(await SERVER.rpc("create_survey", { p_room_id: roomId, p_question: `<b>${kind}</b>`,
      p_kind: kind, p_mode: kind === "word_cloud" ? null as unknown as string : "single", p_results_public: visible,
      p_options: kind === "word_cloud" ? [] : kind === "rating" ? ["1","2","3","4","5"] : ["First", "Second"],
      ...(kind === "rating" ? { p_scores: [1,2,3,4,5], p_rating_min_label: "Exploring", p_rating_max_label: "Ready" } : {}),
      ...(kind === "choice" ? { p_correct_position: 2 } : {}), p_request_id: randomUUID(),
    }));
  }
  it("stamps branding on all opening paths, preserves it on retry, and never exposes an owner ID", async () => {
    const w = await workspace(), key = randomUUID();
    expect((await SERVER.from("workspace_logos").insert({ workspace_id: w.id, key, bytes: "\\x89504e47", content_type: "image/png" })).error).toBeNull();
    const features = new Set<string>();
    const request = randomUUID(); const roomCode = code();
    const open = () => SERVER.rpc("open_room", { p_workspace_id: w.id, p_code: roomCode, p_name: "Branded",
      p_participant_cap: 100, p_open_limit: 10, p_moderated: true, p_request_id: request,
      p_branding: entitlementsFrom(slug => features.has(slug)).branding });
    const r = must(await open());
    expect((await snapshot(r.code)).room).toMatchObject({ logoKey: null });
    features.add("branding"); await open(); // uncertain create retry must not restamp
    expect((await snapshot(r.code)).room).toMatchObject({ logoKey: null });
    must(await SERVER.rpc("close_room", { p_room_id: r.id, p_recipient_hash: fakeHash() }));
    expect((await SERVER.rpc("reopen_room", { p_room_id: r.id, p_open_limit: 10, p_branding: true })).error?.message).toContain("invalid_limit");
    must(await SERVER.rpc("reopen_room", { p_room_id: r.id, p_open_limit: 10, p_branding: true, p_participant_cap: 1000 }));
    features.clear();
    const publicView = await snapshot(r.code);
    expect(publicView.room).toMatchObject({ logoKey: key, cap: 1000 });
    expect(JSON.stringify(publicView)).not.toContain(w.id);
    must(await SERVER.rpc("close_room", { p_room_id: r.id, p_recipient_hash: fakeHash() }));
    must(await SERVER.rpc("reopen_room", { p_room_id: r.id, p_open_limit: 10, p_branding: false, p_participant_cap: 100 }));
    expect((await snapshot(r.code)).room).toMatchObject({ logoKey: null, cap: 100 });
    const prepared = must(await SERVER.rpc("prepare_room", { p_workspace_id: w.id,p_code: code(),p_name: "Later",p_moderated: true,p_prepared_limit: 20 }));
    must(await SERVER.rpc("open_prepared_room", { p_room_id: prepared.id,p_open_limit: 10,p_participant_cap: 100,p_branding: true }));
    must(await SERVER.rpc("open_prepared_room", { p_room_id: prepared.id,p_open_limit: 10,p_participant_cap: 100,p_branding: false }));
    expect((await snapshot(prepared.code)).room).toMatchObject({ logoKey: key });
    expect((await SERVER.from("workspace_logos").delete().eq("workspace_id",w.id)).error).toBeNull();
    expect((await snapshot(prepared.code)).room).toMatchObject({ logoKey: null });
  });
  it("projects the same unanswered DTOs as SQL across kinds, private/live/closed states and close batches", async () => {
    const w = await workspace(), r = await makeRoom(w.id), actor = await makeParticipant(r.id);
    const all = [await survey(r.id), await survey(r.id,"rating"), await survey(r.id,"word_cloud"), await survey(r.id,"choice",false)];
    const compare = async () => {
      const report = must(await SERVER.rpc("room_report",{ p_room_id: r.id })) as { surveys: unknown[] };
      const projected = audienceSurveys(report.surveys.map(row => memberSurvey.parse(row)), "open");
      const actual = ((await snapshot(r.code)).surveys as unknown[]).map(toPublicSurvey).filter(Boolean);
      expect(projected).toEqual(actual); return projected;
    };
    expect(await compare()).toEqual([]); // drafts never public
    for (const s of all) {
      must(await SERVER.rpc("launch_survey", { p_room_id: r.id,p_survey_id: s.id }));
      if (s.kind === "word_cloud") expect((await SERVER.rpc("answer_word_cloud",{ p_survey_id: s.id,p_participant_id: actor,p_text: "Useful" })).error).toBeNull();
      else {
        const option = must(await SERVER.from("survey_options").select("id").eq("survey_id",s.id).order("position").limit(1).single());
        expect((await SERVER.rpc("answer_survey", { p_survey_id: s.id,p_participant_id: actor,p_option_ids: [option.id] })).error).toBeNull();
      }
    }
    expect((await compare()).map(s => s.disclosure.state)).toEqual(["withheld","withheld","visible","private"]);
    must(await SERVER.rpc("close_room",{ p_room_id: r.id,p_recipient_hash: fakeHash() }));
    expect((await compare()).map(s => s.disclosure.state)).toEqual(["visible","visible","visible"]);
    must(await SERVER.rpc("reopen_room",{ p_room_id: r.id,p_open_limit: 10, p_participant_cap: 100 }));
    const privateLast = await survey(r.id,"choice",false);
    must(await SERVER.rpc("launch_survey",{ p_room_id: r.id,p_survey_id: privateLast.id }));
    must(await SERVER.rpc("close_survey",{ p_room_id: r.id,p_survey_id: privateLast.id }));
    expect(await compare()).toEqual([]); // no older revealed resurrection
  });
  it("resets once across concurrent reads, restores the seed after six hours, and preserves bans and limits", async () => {
    // The room runs **AI** moderation, which is the only setting that makes
    // this test discriminate. `reset_demo_room` forced `moderation='manual'`
    // until `20260921130000`; a manual room would come back manual either way
    // and the assertion below would pass against the bug it exists to catch.
    // AI also keeps a new question `pending` — the SQL reserves the allowance
    // and leaves the verdict to the server — so everything after it still holds.
    const allowance = 1_000; // the room's own; `ask_question` refuses a mismatch or a null
    const w = await workspace(), r = await makeRoom(w.id,{ moderation:"ai",aiAllowance:allowance }), other = await makeRoom(w.id);
    const reset = (roomCode = r.code) => SERVER.rpc("reset_demo_room",{ p_code: roomCode,p_demo_code: r.code });
    const results = await Promise.all([reset(),reset()]);
    expect(results.map(must).sort()).toEqual([false,true]);
    const initial = await snapshot(r.code);
    expect((initial.questions as unknown[]).length).toBe(3);
    const initialQuestions = initial.questions;
    expect(must(await reset())).toBe(false); expect((await snapshot(r.code)).questions).toEqual(initialQuestions);
    const hash = fakeHash(), actor = await makeParticipant(r.id,hash);
    const budget = { p_workspace_id:w.id,p_actor_hash:hash,p_surface:"ask",p_limit:1 };
    expect((await SERVER.rpc("consume_action_limit",budget)).error).toBeNull();
    const budgetBefore = must(await SERVER.from("action_limits").select("*").eq("workspace_id",w.id).eq("actor_hash",hash));
    must(await SERVER.rpc("ask_question",{ p_room_id: r.id,p_participant_id: actor,p_body: "A visitor question",p_request_id: randomUUID(),p_ai_allowance: allowance }));
    must(await SERVER.rpc("ban_participant",{ p_room_id: r.id,p_participant_id: actor,p_banned_by: "test" }));
    expect((await SERVER.from("demo_room_resets").update({ last_reset_at: "2020-01-01T00:00:00Z" }).eq("room_id",r.id)).error).toBeNull();
    // The other clock a reset has to move. `open for` is
    // `elapsedLabel(opened_at, now)`, and until `20260921140000` the reset left
    // `opened_at` alone — so the demo room told every phone in it that this
    // session had been running for days, three lines above three questions the
    // same reset had just written. Back-dated here because the assertion
    // cannot discriminate otherwise: `makeRoom` stamps `now()`, so a reset that
    // ignored the column would still read as fresh.
    expect((await SERVER.from("rooms").update({ opened_at: "2020-01-01T00:00:00Z" }).eq("id",r.id)).error).toBeNull();
    expect((await SERVER.from("demo_room_resets").insert({ room_id: other.id,last_reset_at: "2020-01-01T00:00:00Z" })).error).toBeNull();
    expect(must(await reset(other.code))).toBe(false);
    expect(must(await SERVER.from("demo_room_resets").select("reset_count").eq("room_id",other.id).single()).reset_count).toBe(1);
    expect(must(await reset())).toBe(true);
    // Read against the reset ledger rather than the runner's clock: both are
    // `clock_timestamp()` taken inside the same function, so this discriminates
    // without the test machine and the database having to agree about the time.
    const restarted = must(await SERVER.from("rooms").select("opened_at").eq("id",r.id).single()).opened_at as string;
    const stamped = must(await SERVER.from("demo_room_resets").select("last_reset_at").eq("room_id",r.id).single()).last_reset_at as string;
    expect(Math.abs(Date.parse(restarted)-Date.parse(stamped))).toBeLessThan(10_000);
    expect(must(await SERVER.from("action_limits").select("*").eq("workspace_id",w.id).eq("actor_hash",hash))).toEqual(budgetBefore);
    const restored = await snapshot(r.code);
    expect((restored.questions as { body: string }[]).map(q => q.body)).toEqual((initialQuestions as { body: string }[]).map(q => q.body));
    const seededSurveys = must(await SERVER.rpc("room_report",{ p_room_id:r.id })) as { surveys: { respondents: number }[] };
    expect(seededSurveys.surveys.map(s => s.respondents)).toEqual([6]);
    expect(must(await SERVER.from("participants").select("id").eq("room_id",r.id))).toHaveLength(6);
    expect((await SERVER.rpc("join_room",{ p_room_id:r.id,p_token_hash:hash })).error?.message).toContain("participant_banned");
    expect(must(await SERVER.from("demo_room_resets").select("reset_count").eq("room_id",r.id).single()).reset_count).toBe(2);
    expect(JSON.stringify(restored)).not.toContain("token_hash");
    // The positive half of the same claim, and the one that would have caught
    // the old behaviour: the mode the host set is what the room still has after
    // a reset. `moderated` is its projection and must agree, because the
    // deployed code reads one and `ask_question` reads the other.
    expect(must(await SERVER.from("rooms").select("moderation,moderated").eq("id",r.id).single()))
      .toEqual({ moderation: "ai", moderated: true });
    const returned = await makeParticipant(r.id);
    const asked = must(await SERVER.rpc("ask_question",{p_room_id:r.id,p_participant_id:returned,p_body:"Unapproved demo question",p_ai_allowance:allowance}));
    expect(asked.status).toBe("pending");
    expect(JSON.stringify(await snapshot(r.code))).not.toContain("Unapproved demo question");
  });
  it("copies all kinds and quiz keys into detached drafts, replays once and enforces quota and workspace scope", async () => {
    const w = await workspace(), foreign = await workspace(), r = await makeRoom(w.id,{ moderated:true,name:"Next week" });
    expect((await SERVER.from("rooms").update({ description: "<script>plain text</script>" }).eq("id",r.id)).error).toBeNull();
    const original = [await survey(r.id),await survey(r.id,"rating"),await survey(r.id,"word_cloud",false)];
    must(await SERVER.rpc("launch_survey",{p_room_id:r.id,p_survey_id:original[0].id}));
    must(await SERVER.rpc("close_survey",{p_room_id:r.id,p_survey_id:original[0].id}));
    must(await SERVER.rpc("launch_survey",{p_room_id:r.id,p_survey_id:original[1].id}));
    const actor = await makeParticipant(r.id);
    must(await SERVER.rpc("ask_question",{ p_room_id:r.id,p_participant_id:actor,p_body:"Do not copy participation" }));
    const args = { p_workspace_id:w.id,p_source_room_id:r.id,p_code:code(),p_request_id:randomUUID(),p_prepared_limit:1 };
    const copies = await Promise.all([SERVER.rpc("duplicate_room",args),SERVER.rpc("duplicate_room",{ ...args,p_code:code() })]);
    const copy = must(copies[0]); expect(must(copies[1]).id).toBe(copy.id);
    expect(copy).toMatchObject({ name:"Next week",description:"<script>plain text</script>",moderated:true,status:"prepared",opened_at:null,starts_at:null,branding_enabled:false });
    expect(copy.code).not.toBe(r.code);
    const cloned = must(await SERVER.from("surveys").select("*").eq("room_id",copy.id).order("position"));
    expect(cloned).toHaveLength(3);
    for (let i=0;i<cloned.length;i++) {
      const a=original[i],b=cloned[i];
      expect(b).toMatchObject({ status:"draft",kind:a.kind,mode:a.mode,question:a.question,results_public:a.results_public,
        rating_min_label:a.rating_min_label,rating_max_label:a.rating_max_label,launched_at:null,closed_at:null });
      const oldOptions=must(await SERVER.from("survey_options").select("*").eq("survey_id",a.id).order("position"));
      const newOptions=must(await SERVER.from("survey_options").select("*").eq("survey_id",b.id).order("position"));
      expect(newOptions.map(({label,score,position}) => ({label,score,position}))).toEqual(oldOptions.map(({label,score,position}) => ({label,score,position})));
      expect(newOptions.some(o => oldOptions.some(old => old.id===o.id))).toBe(false);
      if (a.correct_option_id) expect(newOptions.find(o=>o.id===b.correct_option_id)?.position).toBe(oldOptions.find(o=>o.id===a.correct_option_id)?.position);
    }
    for (const table of ["participants","questions","survey_answers","survey_text_answers"] as const)
      expect(must(await SERVER.from(table).select("*").eq("room_id",copy.id))).toEqual([]);
    must(await SERVER.rpc("update_survey",{ p_room_id:copy.id,p_survey_id:cloned[0].id,p_question:"Edited copy",p_mode:"single",p_results_public:false,p_options:["New A","New B"] }));
    expect(must(await SERVER.from("surveys").select("question").eq("id",original[0].id).single()).question).toBe(original[0].question);
    expect(must(await SERVER.rpc("duplicate_room",args)).id).toBe(copy.id);
    expect((await SERVER.rpc("duplicate_room",{ ...args,p_request_id:randomUUID(),p_code:code() })).error?.message).toContain("prepared_room_limit_reached");
    expect((await SERVER.rpc("duplicate_room",{ ...args,p_workspace_id:foreign.id,p_request_id:randomUUID() })).error?.code).toBe("PT404");
  });
});
