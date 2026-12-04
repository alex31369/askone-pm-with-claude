import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { SERVER, REASON_TO_SKIP, makeWorkspace, makeRoom, makeParticipant, fakeHash, dropWorkspaces, statusOf } from "./support/project";

/** Real development Postgres; fake Clerk IDs. Every fixture is owned and removed. */
describe.skipIf(REASON_TO_SKIP)("production-readiness regressions", () => {
  const owned: string[] = [];
  async function workspace() { const w = await makeWorkspace(); owned.push(w.id); return w; }
  afterAll(() => dropWorkspaces(owned));
  const ask = (room: string, actor: string, text: string, requestId = randomUUID()) => SERVER.rpc("ask_question", {
    p_room_id: room, p_participant_id: actor, p_body: text, p_request_id: requestId,
  });

  it("cannot ban a participant through a room in another workspace", async () => {
    const a = await makeRoom((await workspace()).id); const b = await makeRoom((await workspace()).id);
    const actor = await makeParticipant(b.id); const q = await ask(b.id, actor, "Still visible");
    const result = await SERVER.rpc("ban_participant", { p_room_id: a.id, p_participant_id: actor, p_banned_by: "user_test" });
    expect(result.error?.message).toContain("participant_not_found");
    expect(await statusOf(q.data!.id)).toBe("approved");
  });
  it("rechecks bans inside ask, vote and name writes after admission", async () => {
    const room = await makeRoom((await workspace()).id); const actor = await makeParticipant(room.id);
    const other = await makeParticipant(room.id); const q = await ask(room.id, other, "A public question");
    expect((await SERVER.rpc("ban_participant", { p_room_id: room.id, p_participant_id: actor, p_banned_by: "user_test" })).error).toBeNull();
    const writes = await Promise.all([
      ask(room.id, actor, "After ban"),
      SERVER.rpc("set_vote", { p_question_id: q.data!.id, p_participant_id: actor, p_voted: true }),
      SERVER.rpc("set_participant_name", { p_room_id: room.id, p_participant_id: actor, p_name: "Changed" }),
    ]);
    for (const write of writes) expect(write.error?.message).toContain("participant_banned");
  });
  it("a concurrent ban leaves no newly approved question behind", async () => {
    const room = await makeRoom((await workspace()).id); const actor = await makeParticipant(room.id);
    await Promise.all([
      ...Array.from({ length: 8 }, (_, i) => ask(room.id, actor, `Concurrent ${i}`)),
      SERVER.rpc("ban_participant", { p_room_id: room.id, p_participant_id: actor, p_banned_by: "user_test" }),
    ]);
    const remaining = await SERVER.from("questions").select("id").eq("room_id", room.id).neq("status", "hidden");
    expect(remaining.error).toBeNull(); expect(remaining.data).toEqual([]);
  });
  it("concurrent joins with one token use one seat even at capacity", async () => {
    const room = await makeRoom((await workspace()).id, { cap: 1 }); const hash = fakeHash();
    const joins = await Promise.all(Array.from({ length: 10 }, () => SERVER.rpc("join_room", { p_room_id: room.id, p_token_hash: hash })));
    for (const join of joins) expect(join.error).toBeNull();
    expect(new Set(joins.map(join => join.data!.id)).size).toBe(1);
    expect((await SERVER.rpc("join_room", { p_room_id: room.id, p_token_hash: fakeHash() })).error?.message).toContain("room_full");
  });
  it("deduplicates concurrent asks and rejects a changed retry", async () => {
    const room = await makeRoom((await workspace()).id); const actor = await makeParticipant(room.id); const key = randomUUID();
    const asks = await Promise.all(Array.from({ length: 6 }, () => ask(room.id, actor, "Only once", key)));
    for (const result of asks) expect(result.error).toBeNull();
    expect(new Set(asks.map(result => result.data!.id)).size).toBe(1);
    expect(asks[0].data!.vote_count).toBe(1);
    expect((await ask(room.id, actor, "Changed", key)).error?.message).toContain("request_conflict");
  });
  it("replays room creation before the quota check", async () => {
    const w = await workspace(); const key = randomUUID();
    const args = { p_workspace_id: w.id, p_code: `J${randomUUID().replaceAll("-", "").slice(0,5).toUpperCase()}`, p_name: "Once", p_participant_cap: 100, p_open_limit: 1, p_moderated: false, p_request_id: key };
    const first = await SERVER.rpc("open_room", args); const retry = await SERVER.rpc("open_room", args);
    expect(first.error).toBeNull(); expect(retry.error).toBeNull(); expect(retry.data!.id).toBe(first.data!.id);
  });
  it("sets vote state idempotently and excludes other pending, hidden and answered questions", async () => {
    const room = await makeRoom((await workspace()).id, { moderated: true });
    const asker = await makeParticipant(room.id), other = await makeParticipant(room.id);
    const q = (await ask(room.id, asker, "Held")).data!;
    const vote = (actor: string, value: boolean) => SERVER.rpc("set_vote", { p_question_id: q.id, p_participant_id: actor, p_voted: value });
    expect((await vote(other,true)).error?.message).toContain("question_not_in_room");
    expect((await vote(asker,true)).data?.[0].votes).toBe(1);
    await SERVER.rpc("set_question_status", { p_room_id: room.id, p_question_id: q.id, p_from: ["pending"], p_to: "approved" });
    await vote(other,true); expect((await vote(other,true)).data?.[0].votes).toBe(2);
    await vote(other,false); expect((await vote(other,false)).data?.[0].votes).toBe(1);
    await SERVER.rpc("set_question_pinned", { p_room_id: room.id, p_question_id: q.id, p_pinned: true });
    const answered = await SERVER.rpc("set_question_status", { p_room_id: room.id, p_question_id: q.id, p_from: ["approved"], p_to: "answered" });
    expect(answered.data!.pinned).toBe(false);
    expect((await vote(other,true)).error?.message).toContain("question_not_in_room");
    await SERVER.from("questions").update({ status: "hidden" }).eq("id", q.id);
    expect((await vote(asker,false)).error?.message).toContain("question_not_in_room");
  });
  it("pages beyond 50 without losing pending questions or leaking identities", async () => {
    const room = await makeRoom((await workspace()).id, { moderated: true });
    const actor = await makeParticipant(room.id), other = await makeParticipant(room.id);
    const own = (await ask(room.id, actor, "Own pending")).data!;
    const secret = (await ask(room.id, other, "Other pending")).data!;
    const inserted = await SERVER.from("questions").insert(Array.from({ length: 60 }, (_, i) => ({ room_id: room.id, participant_id: other, body: `Public ${i}`, status: "approved" })));
    expect(inserted.error).toBeNull();
    const first = await SERVER.rpc("question_feed", { p_room_id: room.id, p_participant_id: actor, p_limit: 50 });
    const rows = first.data as unknown as { id: string; participant_id: string | null; cursor: Record<string, string | number> }[];
    expect(rows).toHaveLength(51); expect(rows[0].id).toBe(own.id);
    expect(rows.some(row => row.id === secret.id)).toBe(false); expect(rows.every(row => row.participant_id === null)).toBe(true);
    const second = await SERVER.rpc("question_feed", { p_room_id: room.id, p_participant_id: actor, p_after: rows[49].cursor, p_limit: 50 });
    const rest = second.data as unknown as { id: string }[];
    expect(rest).toHaveLength(11); expect(new Set([...rows.slice(0,50),...rest].map(row => row.id)).size).toBe(61);
    const host = await SERVER.rpc("question_feed", { p_room_id: room.id, p_moderator: true, p_limit: 2 });
    expect((host.data as unknown as { status: string }[]).slice(0,2).every(row => row.status === "pending")).toBe(true);
  });
  it("returns only public fields and the caller's pending question in one snapshot", async () => {
    const room = await makeRoom((await workspace()).id, { moderated: true });
    const hash = fakeHash(), actor = await makeParticipant(room.id, hash), other = await makeParticipant(room.id);
    await SERVER.from("rooms").update({ description: "PRIVATE-SNAPSHOT-CANARY" }).eq("id",room.id);
    const own = (await ask(room.id,actor,"My pending")).data!, hidden = (await ask(room.id,other,"Other pending")).data!;
    const snapshot = await SERVER.rpc("public_room_snapshot", { p_code: room.code, p_token_hash: hash });
    expect(snapshot.error).toBeNull();
    const json = JSON.stringify(snapshot.data);
    expect(json).toContain(own.id); expect(json).not.toContain(hidden.id);
    expect(json).not.toContain("PRIVATE-SNAPSHOT-CANARY"); expect(json).not.toContain(room.id); expect(json).not.toContain(actor);
    const wall = await SERVER.rpc("public_room_snapshot", { p_code: room.code, p_limit: 8 });
    expect(JSON.stringify(wall.data)).not.toContain(own.id);
  });
  it("rate buckets atomically enforce a shared actor limit", async () => {
    const w = await workspace();
    const results = await Promise.all(Array.from({ length: 8 }, () => SERVER.rpc("consume_action_limit", { p_workspace_id: w.id, p_actor_hash: fakeRateHash, p_surface: "test", p_limit: 3 })));
    results.forEach(result => expect(result.error).toBeNull());
    expect(results.filter(result => result.data === 0)).toHaveLength(3);
    expect(results.filter(result => result.data! > 0)).toHaveLength(5);
  });
  it("closes once, snapshots visible Q&A and grants one delivery lease to its recipient", async () => {
    const room = await makeRoom((await workspace()).id); const actor = await makeParticipant(room.id);
    await ask(room.id, actor, "Keep"); const hidden = await ask(room.id, actor, "Hide");
    await SERVER.from("questions").update({ status: "hidden" }).eq("id", hidden.data!.id);
    const args = { p_room_id: room.id, p_recipient_hash: fakeRateHash };
    const first = await SERVER.rpc("close_room",args), retry = await SERVER.rpc("close_room",args);
    expect(first.error).toBeNull(); expect(retry.data!.id).toBe(first.data!.id);
    const snapshot = first.data!.questions as unknown as { body: string }[];
    expect(snapshot.map(q=>q.body)).toEqual(["Keep"]);
    const wrong = await SERVER.rpc("claim_close_email",{ p_email_id: first.data!.id, p_payload_hash: "c".repeat(64), p_recipient_hash: "b".repeat(64) });
    expect(wrong.data?.id).toBeFalsy();
    const claims = await Promise.all(Array.from({ length: 5 }, () => SERVER.rpc("claim_close_email", { p_email_id: first.data!.id, p_payload_hash: "c".repeat(64), p_recipient_hash: fakeRateHash })));
    expect(claims.filter(result => result.data?.id)).toHaveLength(1);
    await SERVER.from("close_emails").update({ status: "pending", lease_until: null }).eq("id", first.data!.id);
    const changed = await SERVER.rpc("claim_close_email", { p_email_id: first.data!.id, p_recipient_hash: fakeRateHash, p_payload_hash: "d".repeat(64) });
    expect(changed.error?.message).toContain("email_payload_changed");
    await SERVER.from("close_emails").update({ first_attempt_at: new Date(Date.now() - 24 * 3600_000).toISOString() }).eq("id", first.data!.id);
    expect((await SERVER.rpc("claim_close_email", { p_email_id: first.data!.id, p_recipient_hash: fakeRateHash, p_payload_hash: "c".repeat(64) })).data?.id).toBeFalsy();
    expect((await ask(room.id,actor,"After close")).error?.message).toContain("room_not_open");
  });
});
const fakeRateHash = "a".repeat(64);
