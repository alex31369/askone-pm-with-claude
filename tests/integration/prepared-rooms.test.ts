import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterAll, describe, expect, it } from "vitest";
import { NotAllowed, requireWorkspaceAccess, type Caller } from "@/lib/authz";
import type { Database } from "@/lib/database.types";
import {
  REASON_TO_SKIP, SERVER, dropWorkspaces, fakeHash,
  makeParticipant, makeQuestion, makeRoom, makeWorkspace, publicClient, publicKeyPreflight,
} from "./support/project";

/* Real: the applied development schema, constraints, RPC transactions and
 * PostgREST errors. Fake: Clerk identity, through the existing authorization
 * seam. This is NOT a migration-from-zero or new-action/HTTP harness. The round
 * 6 timezone cases require the fourth 011 migration and fail if it is absent;
 * the suite does not skip unapplied schema changes. Table types come directly
 * from the generated schema; the RPC overrides preserve optional arguments.
 */
type RoomInsert = Database["public"]["Tables"]["rooms"]["Insert"];
type RoomFunctions = Database["public"]["Functions"];
type PrepareArgs = Omit<RoomFunctions["prepare_room"]["Args"], "p_starts_at" | "p_request_id" | "p_prepared_limit"> & {
  p_starts_at?: string; p_request_id?: string; p_prepared_limit?: number;
};
type UpdatePreparedArgs = Omit<RoomFunctions["update_prepared_room"]["Args"], "p_starts_at"> & {
  p_starts_at?: string;
};
type PreparedDatabase = Omit<Database, "public"> & {
  public: Omit<Database["public"], "Functions"> & {
    Functions: Omit<RoomFunctions, "prepare_room" | "update_prepared_room"> & {
      prepare_room: Omit<RoomFunctions["prepare_room"], "Args"> & { Args: PrepareArgs };
      update_prepared_room: Omit<RoomFunctions["update_prepared_room"], "Args"> & { Args: UpdatePreparedArgs };
    };
  };
};
const preparedDb = SERVER as unknown as SupabaseClient<PreparedDatabase>;
const code = () => randomUUID().replaceAll("-", "").slice(0, 6).toUpperCase();
const prepareArgs = (workspaceId: string, overrides: Partial<PrepareArgs> = {}): PrepareArgs => ({
  p_workspace_id: workspaceId, p_code: code(), p_name: "Prepared integration room", p_moderated: true,
  p_request_id: randomUUID(), p_prepared_limit: 20, ...overrides,
});
const openPrepared = (id: string, cap = 1000, limit = 1) => preparedDb.rpc("open_prepared_room", {
  p_room_id: id, p_participant_cap: cap, p_open_limit: limit,
});
const editPrepared = (id: string) => preparedDb.rpc("update_prepared_room", {
  p_room_id: id, p_name: "Updated before opening",
  p_starts_at: "2026-09-23T16:00:00Z", p_starts_tz: "Europe/Warsaw",
});
const invalidStartsZones = [["empty zone", ""], ["65-character zone", "x".repeat(65)]] as const;
// SQL bounds metadata, without interpreting the zone against an IANA catalogue.
const acceptedStartsZones = [
  ["one-character lower boundary", "x"], ["64-character upper boundary", "x".repeat(64)],
  ["canonical zone", "Europe/Warsaw"], ["undated null pair", null],
] as const;

describe.skipIf(REASON_TO_SKIP)("prepared-room constraints and lifecycle", () => {
  const owned: string[] = [];
  async function workspace() { const w = await makeWorkspace(); owned.push(w.id); return w; }
  async function prepare(workspaceId: string, overrides: Partial<PrepareArgs> = {}) {
    const result = await preparedDb.rpc("prepare_room", prepareArgs(workspaceId, overrides));
    expect(result.error, "prepare_room fixture must succeed on the applied 011 schema").toBeNull();
    expect(result.data, "prepare_room must return its room").not.toBeNull();
    return result.data!;
  }
  afterAll(() => dropWorkspaces(owned));

  it.each([
    ["prepared with an opening timestamp", "prepared", "2026-09-16T10:00:00Z"],
    ["open without an opening timestamp", "open", null],
    ["closed without an opening timestamp", "closed", null],
  ] as const)("direct insert refuses %s: rooms_opened_matches_status", async (_, status, openedAt) => {
    const w = await workspace();
    const result = await preparedDb.from("rooms").insert({
      workspace_id: w.id, code: code(), name: "Invalid opening state", status, opened_at: openedAt,
      ...(status === "closed" ? { closed_at: "2026-09-16T11:00:00Z", purge_after: "2026-10-16T11:00:00Z" } : {}),
    });
    expect(result.error?.code, "state/timestamp equivalence must be a CHECK, not only an RPC branch").toBe("23514");
    expect(result.error?.message).toContain("rooms_opened_matches_status");
  });

  it("direct insert accepts prepared only with explicit null opened_at, retaining open_room's default", async () => {
    const w = await workspace();
    const valid = await preparedDb.from("rooms").insert({
      workspace_id: w.id, code: code(), name: "Direct prepared", status: "prepared", opened_at: null,
    }).select("*").single();
    expect(valid.error).toBeNull();
    expect(valid.data).toMatchObject({ status: "prepared", opened_at: null, participant_cap: 100 });
    expect(Number.isFinite(Date.parse(valid.data!.created_at)), "created_at must default for new rows").toBe(true);
    const omitted = await preparedDb.from("rooms").insert({
      workspace_id: w.id, code: code(), name: "Forgot to opt out of now", status: "prepared",
    });
    expect(omitted.error?.message, "opened_at must retain now() for immediate opening").toContain("rooms_opened_matches_status");
    const open = await makeRoom(w.id);
    const row = await preparedDb.from("rooms").select("opened_at,created_at").eq("id", open.id).single();
    expect(row.error).toBeNull();
    expect(row.data!.opened_at).not.toBeNull();
    expect(Date.parse(row.data!.created_at)).toBe(Date.parse(row.data!.opened_at!));
  });

  it("direct insert refuses an unknown status: rooms_status_check", async () => {
    const w = await workspace();
    const result = await preparedDb.from("rooms").insert({
      workspace_id: w.id, code: code(), name: "Invalid status", status: "scheduled",
    });
    expect(result.error?.code).toBe("23514");
    expect(result.error?.message, "third status is prepared, never scheduled").toContain("rooms_status_check");
  });

  it("direct insert refuses a null creation timestamp", async () => {
    const w = await workspace();
    const result = await preparedDb.from("rooms").insert({
      workspace_id: w.id, code: code(), name: "Missing creation time", created_at: null,
    } as unknown as RoomInsert); // Deliberately violate the generated NOT NULL insert type.
    expect(result.error?.code, "rooms.created_at NOT NULL must survive even service-key inserts").toBe("23502");
    expect(result.error?.message).toContain("created_at");
  });

  it.each([
    ["instant without zone", { starts_at: "2026-09-23T16:00:00Z", starts_tz: null }],
    ["zone without instant", { starts_at: null, starts_tz: "Europe/Warsaw" }],
  ] as const)("direct INSERT refuses %s: rooms_starts_pair_check", async (_, starts) => {
    const w = await workspace();
    const result = await preparedDb.from("rooms").insert({
      workspace_id: w.id, code: code(), name: "Unpaired starts", status: "prepared", opened_at: null, ...starts,
    });
    expect(result.error?.code, "Starts pairing must be enforced on direct inserts by a CHECK constraint").toBe("23514");
    expect(result.error?.message).toContain("rooms_starts_pair_check");
  });

  it.each([
    ["instant without zone", { starts_at: "2026-09-23T16:00:00Z", starts_tz: null }],
    ["zone without instant", { starts_at: null, starts_tz: "Europe/Warsaw" }],
  ] as const)("direct UPDATE refuses %s: rooms_starts_pair_check", async (_, starts) => {
    const room = await prepare((await workspace()).id);
    const result = await preparedDb.from("rooms").update(starts).eq("id", room.id);
    expect(result.error?.code, "Starts pairing must also be enforced when existing rows are changed").toBe("23514");
    expect(result.error?.message).toContain("rooms_starts_pair_check");
    const persisted = await preparedDb.from("rooms").select("*").eq("id", room.id).single();
    expect(persisted.error).toBeNull();
    expect(persisted.data, "a refused unpaired update must leave the original room intact").toEqual(room);
  });

  it.each(invalidStartsZones)("direct INSERT refuses %s: rooms_starts_tz_check", async (_, startsTz) => {
    const w = await workspace();
    const result = await preparedDb.from("rooms").insert({
      workspace_id: w.id, code: code(), name: "Invalid zone length", status: "prepared", opened_at: null,
      starts_at: "2026-09-23T16:00:00Z", starts_tz: startsTz,
    });
    expect(result.error?.code, "a paired but invalid zone must fail the database CHECK").toBe("23514");
    expect(result.error?.message).toContain("rooms_starts_tz_check");
    const remaining = await preparedDb.from("rooms").select("id").eq("workspace_id", w.id);
    expect(remaining.error).toBeNull();
    expect(remaining.data, "the rejected direct insert must create no room").toEqual([]);
  });

  it.each(invalidStartsZones)("direct UPDATE refuses %s: rooms_starts_tz_check", async (_, startsTz) => {
    const room = await prepare((await workspace()).id, {
      p_starts_at: "2026-09-23T16:00:00Z", p_starts_tz: "Europe/Warsaw",
    });
    const result = await preparedDb.from("rooms").update({
      name: "Rejected direct edit", starts_at: "2026-09-24T16:00:00Z", starts_tz: startsTz,
    }).eq("id", room.id);
    expect(result.error?.code, "the bound must protect existing rows as well as inserts").toBe("23514");
    expect(result.error?.message).toContain("rooms_starts_tz_check");
    const persisted = await preparedDb.from("rooms").select("*").eq("id", room.id).single();
    expect(persisted.error).toBeNull();
    expect(persisted.data, "the rejected direct update must preserve all original fields").toEqual(room);
  });

  it.each(invalidStartsZones)("Prepare rejects %s before writing", async (_, startsTz) => {
    const w = await workspace();
    const result = await preparedDb.rpc("prepare_room", prepareArgs(w.id, {
      p_starts_at: "2026-09-23T16:00:00Z", p_starts_tz: startsTz,
    }));
    expect(result.error?.code, "the RPC must reject explicitly, before the table CHECK").toBe("P0001");
    expect(result.error?.message).toBe("invalid_starts_tz");
    expect(result.data).toBeNull();
    const remaining = await preparedDb.from("rooms").select("id").eq("workspace_id", w.id);
    expect(remaining.error).toBeNull();
    expect(remaining.data, "invalid schedule metadata must not consume a prepared slot or request key").toEqual([]);
  });

  it.each(invalidStartsZones)("Update Prepared rejects %s before writing", async (_, startsTz) => {
    const room = await prepare((await workspace()).id, {
      p_starts_at: "2026-09-23T16:00:00Z", p_starts_tz: "Europe/Warsaw",
    });
    const result = await preparedDb.rpc("update_prepared_room", {
      p_room_id: room.id, p_name: "Rejected RPC edit",
      p_starts_at: "2026-09-24T16:00:00Z", p_starts_tz: startsTz,
    });
    expect(result.error?.code, "the RPC must reject explicitly, before the table CHECK").toBe("P0001");
    expect(result.error?.message).toBe("invalid_starts_tz");
    expect(result.data).toBeNull();
    const persisted = await preparedDb.from("rooms").select("*").eq("id", room.id).single();
    expect(persisted.error).toBeNull();
    expect(persisted.data, "a rejected zone must also roll back name, moderation and instant changes").toEqual(room);
  });

  it.each(acceptedStartsZones)("direct writes accept %s", async (_, startsTz) => {
    const w = await workspace(), startsAt = startsTz === null ? null : "2026-09-23T16:00:00Z";
    const inserted = await preparedDb.from("rooms").insert({
      workspace_id: w.id, code: code(), name: "Accepted direct starts", status: "prepared", opened_at: null,
      starts_at: startsAt, starts_tz: startsTz,
    }).select("*").single();
    expect(inserted.error).toBeNull();
    expect(inserted.data!.starts_tz).toBe(startsTz);
    expect(inserted.data!.starts_at === null ? null : Date.parse(inserted.data!.starts_at))
      .toBe(startsAt === null ? null : Date.parse(startsAt));
    const room = await prepare(w.id, { p_starts_at: "2026-09-24T16:00:00Z", p_starts_tz: "UTC" });
    const updated = await preparedDb.from("rooms").update({ starts_at: startsAt, starts_tz: startsTz })
      .eq("id", room.id).select("*").single();
    expect(updated.error).toBeNull();
    expect(updated.data).toEqual({ ...room, starts_at: inserted.data!.starts_at, starts_tz: startsTz });
  });

  it.each(acceptedStartsZones)("prepared RPCs and public snapshot accept %s", async (_, startsTz) => {
    const w = await workspace(), startsAt = startsTz === null ? undefined : "2026-09-23T16:00:00Z";
    const prepared = await prepare(w.id, { p_starts_at: startsAt, p_starts_tz: startsTz ?? undefined });
    expect(prepared.starts_tz).toBe(startsTz);
    expect(prepared.starts_at === null ? null : Date.parse(prepared.starts_at))
      .toBe(startsAt === undefined ? null : Date.parse(startsAt));
    const room = await prepare(w.id, { p_starts_at: "2026-09-24T16:00:00Z", p_starts_tz: "UTC" });
    const edited = await preparedDb.rpc("update_prepared_room", {
      p_room_id: room.id, p_name: room.name,
      p_starts_at: startsAt, p_starts_tz: startsTz ?? undefined,
    });
    expect(edited.error).toBeNull();
    expect(edited.data).toEqual({ ...room, starts_at: prepared.starts_at, starts_tz: startsTz });
    const snapshot = await SERVER.rpc("public_room_snapshot", { p_code: room.code });
    expect(snapshot.error).toBeNull();
    expect(snapshot.data).toMatchObject({ room: {
      code: room.code, status: "prepared", starts_at: prepared.starts_at, starts_tz: startsTz,
    } });
  });

  it("Prepare accepts omitted Starts and request ID as genuine optional inputs", async () => {
    const w = await workspace();
    const first = await preparedDb.rpc("prepare_room", {
      p_workspace_id: w.id, p_code: code(), p_name: "Undated without a retry key", p_moderated: true, p_prepared_limit: 20,
    });
    expect(first.error, "omitted starts/request must resolve the RPC when the caller supplies its allowance").toBeNull();
    expect(first.data).toMatchObject({ status: "prepared", starts_at: null, starts_tz: null, request_id: null });
    const second = await preparedDb.rpc("prepare_room", {
      p_workspace_id: w.id, p_code: code(), p_name: "Undated without a retry key", p_moderated: true, p_prepared_limit: 20,
    });
    expect(second.error).toBeNull();
    expect(second.data!.request_id).toBeNull();
    expect(second.data!.id, "an omitted request key must not deduplicate unrelated room creations").not.toBe(first.data!.id);
  });

  it("keeps one shared request key across prepared and immediate rooms, scoped by workspace", async () => {
    const a = await workspace(), b = await workspace();
    const requestId = randomUUID();
    await prepare(a.id, { p_request_id: requestId });
    const duplicate = await preparedDb.from("rooms").insert({
      workspace_id: a.id, code: code(), name: "Immediate with duplicate request", request_id: requestId,
    });
    expect(duplicate.error?.code).toBe("23505");
    expect(duplicate.error?.message, "prepared and open intents must use the existing scoped index").toContain("rooms_request_key");
    const otherWorkspace = await prepare(b.id, { p_request_id: requestId });
    expect(otherWorkspace.workspace_id).toBe(b.id);
  });

  it("stores plain-text names verbatim and bounds them through the existing table constraint", async () => {
    const w = await workspace(), payload = "<script>alert(1)</script>";
    const room = await prepare(w.id, { p_name: payload });
    expect(room.name, "SQL stores text; the later render must escape rather than interpret it").toBe(payload);
    for (const name of ["", "x".repeat(81)]) {
      const result = await preparedDb.from("rooms").insert({
        workspace_id: w.id, code: code(), name, status: "prepared", opened_at: null,
      });
      expect(result.error?.message, "room names remain limited to 1..80 characters").toContain("rooms_name_check");
    }
  });

  it("serializes two transactions competing for the caller's twentieth prepared slot", async () => {
    const w = await workspace();
    const seed = await preparedDb.from("rooms").insert(Array.from({ length: 19 }, (_, i) => ({
      workspace_id: w.id, code: code(), name: `Prepared ${i}`, status: "prepared", opened_at: null,
    })));
    expect(seed.error).toBeNull();
    const attempts = await Promise.all([0, 1].map(() => preparedDb.rpc("prepare_room", {
      p_workspace_id: w.id, p_code: code(), p_name: "Explicit allowance contender", p_moderated: true, p_prepared_limit: 20,
    })));
    expect(attempts.filter(r => !r.error), "workspace lock must admit exactly one contender at 19/20").toHaveLength(1);
    expect(attempts.filter(r => r.error), "one prepare transaction must lose the quota race").toHaveLength(1);
    expect(attempts.find(r => r.error)!.error!.message).toContain("prepared_room_limit_reached");
    const count = await preparedDb.from("rooms").select("id", { count: "exact", head: true })
      .eq("workspace_id", w.id).eq("status", "prepared");
    expect(count.error).toBeNull();
    expect(count.count, "prepared quota must hold after both transactions commit").toBe(20);
  });

  it("counts only prepared rooms, independently of the open quota", async () => {
    const w = await workspace();
    await makeRoom(w.id, { limit: 1 });
    const first = await prepare(w.id, { p_prepared_limit: 1 });
    const atLimit = await preparedDb.rpc("prepare_room", prepareArgs(w.id, { p_prepared_limit: 1 }));
    expect(atLimit.error?.message).toContain("prepared_room_limit_reached");
    expect((await preparedDb.rpc("delete_prepared_room", { p_room_id: first.id })).error).toBeNull();
    expect((await prepare(w.id, { p_prepared_limit: 1 })).status).toBe("prepared");
  });

  it("concurrent identical Prepare retries create once and replay before quota", async () => {
    const w = await workspace(), args = prepareArgs(w.id, { p_prepared_limit: 1 });
    const results = await Promise.all(Array.from({ length: 5 }, () => preparedDb.rpc("prepare_room", args)));
    for (const result of results) expect(result.error, "same request must replay even after the slot is taken").toBeNull();
    expect(new Set(results.map(r => r.data!.id)).size, "one request must create one row").toBe(1);
    expect((await preparedDb.from("rooms").select("id").eq("workspace_id", w.id)).data).toHaveLength(1);
  });

  it("Prepare replays across open and closed lifecycle states without restamping the room", async () => {
    const w = await workspace(), args = prepareArgs(w.id, {
      p_starts_at: "2026-09-23T16:00:00Z", p_starts_tz: "Europe/Warsaw",
    });
    const original = await preparedDb.rpc("prepare_room", args);
    expect(original.error).toBeNull();
    const opened = await openPrepared(original.data!.id);
    expect(opened.error).toBeNull();
    const openRetry = await preparedDb.rpc("prepare_room", args);
    expect(openRetry.error, "A11: creation replay must ignore current lifecycle status").toBeNull();
    expect(openRetry.data).toEqual(opened.data);
    expect((await SERVER.rpc("close_room", { p_room_id: original.data!.id, p_recipient_hash: fakeHash() })).error).toBeNull();
    const closedRetry = await preparedDb.rpc("prepare_room", args);
    expect(closedRetry.error).toBeNull();
    expect(closedRetry.data).toMatchObject({ id: original.data!.id, status: "closed", opened_at: opened.data!.opened_at });
  });

  it.each([
    ["name", { p_name: "Changed name" }], ["moderation", { p_moderated: false }],
    ["instant", { p_starts_at: "2026-09-24T16:00:00Z" }], ["zone", { p_starts_tz: "UTC" }],
    ["omitted instant", { p_starts_at: undefined }], ["omitted zone", { p_starts_tz: undefined }],
  ] as const)("Prepare refuses changed %s on a reused request", async (_, change) => {
    const w = await workspace(), args = prepareArgs(w.id, {
      p_starts_at: "2026-09-23T16:00:00Z", p_starts_tz: "Europe/Warsaw",
    });
    expect((await preparedDb.rpc("prepare_room", args)).error).toBeNull();
    const changed = await preparedDb.rpc("prepare_room", { ...args, ...change });
    expect(changed.error?.message, "all four Prepare payload fields need null-safe comparison").toContain("request_conflict");
  });

  it("preserves open_room's lifecycle-independent payload replay (A11)", async () => {
    const w = await workspace();
    const args = { p_workspace_id: w.id, p_code: code(), p_name: "Immediate", p_participant_cap: 100,
      p_open_limit: 1, p_moderated: true, p_request_id: randomUUID() };
    const first = await SERVER.rpc("open_room", args);
    expect(first.error).toBeNull();
    expect((await SERVER.rpc("close_room", { p_room_id: first.data!.id, p_recipient_hash: fakeHash() })).error).toBeNull();
    const retry = await SERVER.rpc("open_room", args);
    expect(retry.error).toBeNull();
    expect(retry.data).toMatchObject({ id: first.data!.id, status: "closed" });
    expect((await SERVER.rpc("open_room", { ...args, p_name: "Different" })).error?.message).toContain("request_conflict");
  });

  it("stamps first opening once; repeated opening keeps cap, creation time and starts", async () => {
    const w = await workspace(), room = await prepare(w.id, {
      p_starts_at: "2026-09-23T16:00:00Z", p_starts_tz: "Europe/Warsaw",
    });
    expect(room.participant_cap).toBe(100);
    expect(room.opened_at).toBeNull();
    const attempts = await Promise.all(Array.from({ length: 4 }, () => openPrepared(room.id, 1000, 1)));
    for (const result of attempts) expect(result.error, "retry must return open before counting the occupied slot").toBeNull();
    const opened = attempts[0].data!;
    expect(opened).toMatchObject({ status: "open", participant_cap: 1000, created_at: room.created_at,
      starts_at: room.starts_at, starts_tz: room.starts_tz });
    expect(opened.opened_at).not.toBeNull();
    expect(new Set(attempts.map(r => r.data!.opened_at)).size).toBe(1);
    const retry = await openPrepared(room.id, 100, 1);
    expect(retry.error).toBeNull();
    expect(retry.data, "a changed entitlement on retry must not restamp the first-opening cap").toEqual(opened);
    expect((await SERVER.rpc("close_room", { p_room_id: room.id, p_recipient_hash: fakeHash() })).error).toBeNull();
    expect((await openPrepared(room.id)).error?.message).toContain("room_not_prepared");
    const reopened = await SERVER.rpc("reopen_room", { p_room_id: room.id, p_open_limit: 1, p_participant_cap: 1000 });
    expect(reopened.error).toBeNull();
    expect(reopened.data).toMatchObject({ participant_cap: 1000, opened_at: opened.opened_at, closed_at: null, purge_after: null });
  });

  it("makes a prepared open, an immediate open and a reopen compete for one shared slot", async () => {
    const w = await workspace(), room = await prepare(w.id), past = await makeRoom(w.id, { limit: 1 });
    expect((await SERVER.rpc("close_room", { p_room_id: past.id, p_recipient_hash: fakeHash() })).error).toBeNull();
    const attempts = await Promise.all([
      openPrepared(room.id),
      SERVER.rpc("open_room", { p_workspace_id: w.id, p_code: code(), p_name: "Competing immediate room",
        p_participant_cap: 100, p_open_limit: 1, p_moderated: true }),
      SERVER.rpc("reopen_room", { p_room_id: past.id, p_open_limit: 1, p_participant_cap: 100 }),
    ]);
    expect(attempts.filter(r => !r.error), "all opening paths must hold the same workspace lock").toHaveLength(1);
    for (const loser of attempts.filter(r => r.error)) expect(loser.error!.message).toContain("room_limit_reached");
    const count = await preparedDb.from("rooms").select("id", { count: "exact", head: true })
      .eq("workspace_id", w.id).eq("status", "open");
    expect(count.error).toBeNull();
    expect(count.count).toBe(1);
  });

  it("a refused first opening leaves every prepared field unchanged", async () => {
    const w = await workspace(), prepared = await prepare(w.id);
    await makeRoom(w.id, { limit: 1 });
    expect((await openPrepared(prepared.id)).error?.message).toContain("room_limit_reached");
    const row = await preparedDb.from("rooms").select("*").eq("id", prepared.id).single();
    expect(row.error).toBeNull();
    expect(row.data, "quota refusal must roll back status, cap and opened_at together").toEqual(prepared);
  });

  it("edits only prepared fields and serializes an edit racing the first opening", async () => {
    const w = await workspace(), room = await prepare(w.id);
    const changed = await editPrepared(room.id);
    expect(changed.error).toBeNull();
    expect(changed.data).toMatchObject({ name: "Updated before opening", moderated: true, starts_tz: "Europe/Warsaw",
      status: "prepared", opened_at: null, created_at: room.created_at });
    const cleared = await preparedDb.rpc("update_prepared_room", {
      p_room_id: room.id, p_name: "Undated",
    });
    expect(cleared.error).toBeNull();
    expect(cleared.data).toMatchObject({ starts_at: null, starts_tz: null });
    const [opened, edited] = await Promise.all([openPrepared(room.id), editPrepared(room.id)]);
    expect(opened.error).toBeNull();
    const persisted = await preparedDb.from("rooms").select("*").eq("id", room.id).single();
    expect(persisted.error).toBeNull();
    expect(persisted.data!.status).toBe("open");
    if (edited.error) {
      expect(edited.error.message).toContain("room_not_prepared");
      expect(persisted.data!.name).toBe("Undated");
    } else {
      expect(opened.data!.name, "a successful edit must precede the serialized opening").toBe("Updated before opening");
      expect(persisted.data!.name).toBe("Updated before opening");
    }
    expect((await editPrepared(room.id)).error?.message).toContain("room_not_prepared");
  });

  it("refuses prepared close without a receipt and preserves ordinary close replay", async () => {
    const room = await prepare((await workspace()).id);
    const args = { p_room_id: room.id, p_recipient_hash: fakeHash() };
    const refused = await SERVER.rpc("close_room", args);
    expect(refused.error?.message).toContain("room_not_open");
    const receipts = await SERVER.from("close_emails").select("id").eq("room_id", room.id);
    expect(receipts.error).toBeNull();
    expect(receipts.data, "prepared close must not insert a malformed or empty receipt").toEqual([]);
    expect((await SERVER.rpc("reopen_room", { p_room_id: room.id, p_open_limit: 1, p_participant_cap: 100 })).error?.message).toContain("room_not_closed");
    expect((await openPrepared(room.id)).error).toBeNull();
    const first = await SERVER.rpc("close_room", args), replay = await SERVER.rpc("close_room", args);
    expect(first.error).toBeNull();
    expect(replay.error).toBeNull();
    expect(replay.data).toEqual(first.data);
    expect((await editPrepared(room.id)).error?.message).toContain("room_not_prepared");
    expect((await preparedDb.rpc("delete_prepared_room", { p_room_id: room.id })).error?.message).toContain("room_not_prepared");
  });

  it("deletes a prepared room, frees its request key and refuses an open room", async () => {
    const w = await workspace(), args = prepareArgs(w.id), first = await preparedDb.rpc("prepare_room", args);
    expect(first.error).toBeNull();
    expect((await preparedDb.rpc("delete_prepared_room", { p_room_id: first.data!.id })).error).toBeNull();
    const missing = await SERVER.rpc("public_room_snapshot", { p_code: first.data!.code });
    expect(missing.error).toBeNull();
    expect(missing.data, "hard-deleted codes resolve exactly like unknown codes").toBeNull();
    const retry = await preparedDb.rpc("delete_prepared_room", { p_room_id: first.data!.id });
    expect(retry.status, "a deleted prepared ID must no longer resolve").toBe(404);
    const second = await preparedDb.rpc("prepare_room", args);
    expect(second.error).toBeNull();
    expect(second.data!.id, "A4: request deduplication covers surviving rows only").not.toBe(first.data!.id);
    expect((await openPrepared(second.data!.id)).error).toBeNull();
    expect((await preparedDb.rpc("delete_prepared_room", { p_room_id: second.data!.id })).error?.message).toContain("room_not_prepared");
  });

  it("prepared snapshots expose starts and zero activity without accepting any participant token", async () => {
    const w = await workspace(), room = await prepare(w.id, {
      p_starts_at: "2026-09-23T16:00:00Z", p_starts_tz: "Europe/Warsaw",
    });
    const other = await makeRoom(w.id), token = fakeHash(), outsider = await makeParticipant(other.id, token);
    expect((await SERVER.rpc("set_participant_name", { p_room_id: other.id, p_participant_id: outsider, p_name: "Private visitor" })).error).toBeNull();
    expect((await SERVER.from("rooms").update({ description: "PREPARED-PRIVATE-NOTE" }).eq("id", room.id)).error).toBeNull();
    // A service-key fixture bypasses the normal lifecycle to prove the SQL
    // prepared branch is empty even if a future direct write seeds activity.
    const stray = await SERVER.from("participants").insert({
      room_id: room.id, token_hash: token, display_name: "Stray prepared identity",
    }).select("id").single();
    expect(stray.error).toBeNull();
    await makeQuestion(room.id, stray.data!.id, "Prepared activity must not leak");
    for (const hash of [null, token, fakeHash()]) {
      const snapshot = await SERVER.rpc("public_room_snapshot", { p_code: room.code.toLowerCase(), ...(hash ? { p_token_hash: hash } : {}) });
      expect(snapshot.error).toBeNull();
      expect(snapshot.data).toMatchObject({
        room: { code: room.code, status: "prepared", opened_at: null, starts_at: room.starts_at,
          starts_tz: "Europe/Warsaw", here: 0, questionCount: 0 },
        questions: [], visitorName: null, waitingOnModeration: 0,
      });
      const json = JSON.stringify(snapshot.data);
      for (const secret of ["PREPARED-PRIVATE-NOTE", "Private visitor", "Stray prepared identity", "Prepared activity must not leak", room.id, w.id, outsider, stray.data!.id]) {
        expect(json, "public allowlist must exclude host/other-token/prepared activity").not.toContain(secret);
      }
    }
    const joined = await SERVER.rpc("join_room", { p_room_id: room.id, p_token_hash: token });
    expect(joined.error?.message).toContain("room_not_open");
    const forged = await SERVER.rpc("lock_participant", { p_room_id: room.id, p_participant_id: outsider });
    expect(forged.error?.code, "existing lock_participant refuses another room's identity").toBe("P0002");
    expect(forged.error?.message).toContain("question_not_in_room");
    const stale = await SERVER.rpc("lock_participant", { p_room_id: room.id, p_participant_id: stray.data!.id });
    expect(stale.error?.message, "even a service-seeded participant cannot write before opening").toContain("room_not_open");
    const newcomer = await SERVER.rpc("join_room", { p_room_id: room.id, p_token_hash: fakeHash() });
    expect(newcomer.error?.message).toContain("room_not_open");
    expect((await SERVER.from("participants").select("id").eq("room_id", room.id)).data).toEqual([{ id: stray.data!.id }]);
  });

  it("the first open makes the same public link live and admits its first visitor", async () => {
    const room = await prepare((await workspace()).id);
    expect((await openPrepared(room.id)).error).toBeNull();
    const snapshot = await SERVER.rpc("public_room_snapshot", { p_code: room.code });
    expect(snapshot.error).toBeNull();
    expect(snapshot.data).toMatchObject({ room: { code: room.code, status: "open", starts_at: null, starts_tz: null } });
    expect((await SERVER.rpc("join_room", { p_room_id: room.id, p_token_hash: fakeHash() })).error).toBeNull();
  });

  it("missing targets on each new room RPC are actual PostgREST 404s", async () => {
    const missing = randomUUID();
    const attempts = await Promise.all([
      preparedDb.rpc("prepare_room", prepareArgs(missing)), openPrepared(missing), editPrepared(missing),
      preparedDb.rpc("delete_prepared_room", { p_room_id: missing }),
    ]);
    for (const [index, attempt] of attempts.entries()) {
      expect(attempt.status, "missing prepared-room resources use an explicit PostgREST 404").toBe(404);
      expect(attempt.error?.code).toBe("PT404");
      expect(attempt.error?.message).toBe(index === 0 ? "workspace_not_found" : "room_not_found");
      expect(attempt.data).toBeNull();
    }
  });

  it("resolves the owning workspace before authorizing every prepared lifecycle operation", async () => {
    const a = await workspace(), b = await workspace(), room = await prepare(b.id);
    const hostA: Caller = { userId: "user_test_prepared_a", orgId: a.clerkOrgId, orgRole: "org:admin" };
    const hostB: Caller = { userId: "user_test_prepared_b", orgId: b.clerkOrgId, orgRole: "org:admin" };
    const resolved = await preparedDb.from("rooms").select("workspace_id").eq("id", room.id).single();
    expect(resolved.error).toBeNull();
    const owner = await SERVER.from("workspaces").select("id,kind,clerk_org_id").eq("id", resolved.data!.workspace_id).single();
    expect(owner.error).toBeNull();
    // The service-only RPCs carry no Clerk identity. As in isolation.test.ts,
    // this tests the real auth seam on real owned rows; stage 2 must exercise
    // its newly implemented Server Actions and map NotAllowed to their 404.
    for (const operation of ["prepare_room", "open_prepared_room", "update_prepared_room", "delete_prepared_room", "close_room"]) {
      expect(() => requireWorkspaceAccess(owner.data!, hostA, "room:manage"), `${operation}: forged workspace/room must not authorize`).toThrow(NotAllowed);
      expect(requireWorkspaceAccess(owner.data!, hostB, "room:manage"), `${operation}: the actual owner retains access`).toBe("admin");
    }
    const after = await preparedDb.from("rooms").select("*").eq("id", room.id).single();
    expect(after.data, "denied authorization must leave another workspace's row untouched").toEqual(room);
  });

  it("a publishable key can execute none of the prepared lifecycle RPCs", async context => {
    if (!await publicKeyPreflight()) return context.skip();
    const w = await workspace(), room = await prepare(w.id);
    const anon = publicClient() as unknown as SupabaseClient<PreparedDatabase>;
    const attempts = await Promise.all([
      anon.rpc("prepare_room", prepareArgs(w.id)),
      anon.rpc("open_prepared_room", { p_room_id: room.id, p_participant_cap: 100, p_open_limit: 1 }),
      anon.rpc("update_prepared_room", { p_room_id: room.id, p_name: "Public key edit" }),
      anon.rpc("delete_prepared_room", { p_room_id: room.id }),
    ]);
    for (const result of attempts) {
      expect(result.error, "prepared lifecycle functions must remain service-role only").not.toBeNull();
      expect(result.error?.code, "publishable keys must be denied permission to execute prepared lifecycle RPCs").toBe("42501");
      expect(result.data).toBeNull();
    }
    const persisted = await preparedDb.from("rooms").select("*").eq("id", room.id).single();
    expect(persisted.error).toBeNull();
    expect(persisted.data).toEqual(room);
  });

  it("refuses an omitted prepared allowance rather than supplying a silent quota", async () => {
    const w = await workspace();
    const result = await preparedDb.rpc("prepare_room", {
      p_workspace_id: w.id, p_code: code(), p_name: "Missing allowance", p_moderated: true,
    });
    expect(result.error?.code, "omission must reach SQL's explicit null-limit validation").toBe("P0001");
    expect(result.error?.message).toBe("invalid_limit");
    const remaining = await preparedDb.from("rooms").select("id").eq("workspace_id", w.id);
    expect(remaining.error).toBeNull();
    expect(remaining.data, "an omitted quota must never create a prepared room").toEqual([]);
  });

  it.each([null, 0, -1])("refuses invalid new quota argument %s instead of silently disabling the count", async limit => {
    const w = await workspace();
    // Explicit null is deliberately invalid; callers must supply their quota.
    expect((await preparedDb.rpc("prepare_room", prepareArgs(w.id, { p_prepared_limit: limit as unknown as number }))).error?.message).toContain("invalid_limit");
    const room = await prepare(w.id);
    expect((await preparedDb.rpc("open_prepared_room", { p_room_id: room.id, p_participant_cap: 100, p_open_limit: limit as unknown as number })).error?.message).toContain("invalid_limit");
  });
});
