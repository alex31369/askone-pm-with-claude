import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  REASON_TO_SKIP,
  SERVER,
  dropWorkspaces,
  makeParticipant,
  makeQuestion,
  makeRoom,
  publicClient,
  publicKeyPreflight,
} from "./support/project";
import { LEGACY_GRANTED_TABLES, LEGACY_GRANTED_VIEWS } from "./support/legacy-public-grants";

/* RLS is on with zero policies on every table: deny-all for
   every key but the secret one. This suite proves it the only way that counts:
   with a key a browser could actually hold, against rows that really exist.

   It does not prove tenant isolation — that is `authz.ts`, and `isolation.test`
   is where it is pinned. */

describe.skipIf(REASON_TO_SKIP)("row level security", () => {
  const workspaces: string[] = [];
  let roomId = "";

  beforeEach(async context => {
    if (!await publicKeyPreflight()) return context.skip();
  });

  beforeAll(async () => {
    if (!await publicKeyPreflight()) return;
    const { data } = await SERVER.from("workspaces")
      .insert({ kind: "organization", clerk_org_id: `org_test_rls_${Date.now()}` })
      .select("id")
      .single();
    workspaces.push(data!.id);

    const room = await makeRoom(data!.id, { name: "RLS room" });
    roomId = room.id;
    const participant = await makeParticipant(room.id);
    await makeQuestion(room.id, participant, "Does the publishable key see this?");

    // A ban row exists too, so "shows a browser key nothing" is tested against
    // a table that actually has something in it.
    await SERVER.rpc("ban_participant", {
      p_room_id: room.id,
      p_participant_id: participant,
      p_banned_by: "user_test_rls",
    });
    await SERVER.rpc("consume_action_limit", { p_workspace_id: data!.id, p_actor_hash: "a".repeat(64), p_surface: "rls", p_limit: 2 });
    await SERVER.rpc("close_room", { p_room_id: room.id, p_recipient_hash: "b".repeat(64) });
  });

  afterAll(async () => {
    await dropWorkspaces(workspaces);
  });

  it("shows the server every row", async () => {
    const { data, error } = await SERVER.from("rooms").select("id").eq("id", roomId);
    expect(error).toBeNull();
    expect(data).toHaveLength(1);
  });

  it.each(LEGACY_GRANTED_TABLES)("%s retains its legacy SELECT grant but RLS returns zero rows", async table => {
    const anon = publicClient();
    const { data, error, status } = await anon.from(table).select("*").limit(5);
    expect(error, `${table}: legacy SELECT grant changed`).toBeNull();
    expect(status, `${table}: legacy SELECT request succeeds`).toBe(200);
    expect(data, `${table}: deny-all RLS must hide every row`).toEqual([]);
  });

  it("lets a browser key write nothing", async () => {
    const anon = publicClient();
    const { error } = await anon
      .from("questions")
      .insert({ room_id: roomId, body: "Inserted straight from a browser." });
    expect(error?.code, "deny-all RLS must refuse a browser INSERT despite its legacy grant").toBe("42501");
    expect(error?.message).toBe('new row violates row-level security policy for table "questions"');

    const { count } = await SERVER.from("questions")
      .select("id", { count: "exact", head: true })
      .eq("room_id", roomId);
    expect(count).toBe(1);
  });

  it.each(LEGACY_GRANTED_VIEWS)("%s retains its legacy SELECT grant but invoker security returns zero rows", async view => {
    const { data, error, status } = await publicClient().from(view).select("*").limit(5);
    expect(error, `${view}: legacy SELECT grant changed`).toBeNull();
    expect(status, `${view}: legacy SELECT request succeeds`).toBe(200);
    expect(data, `${view}: invoker security must preserve the underlying deny-all RLS`).toEqual([]);
  });
});
