import { afterAll, describe, expect, it } from "vitest";
import {
  REASON_TO_SKIP,
  SERVER,
  dropWorkspaces,
  fakeHash,
  makeParticipant,
  makeRoom,
  makeWorkspace,
} from "./support/project";
import { accepted } from "./support/surveys";

type NameBlockRow = {
  workspace_id: string;
  token_hash: string;
  blocked_at: string;
  expires_at: string;
  model: string;
};
type NameSnapshot = {
  room: unknown;
  questions: unknown[];
  visitorName: string | null;
  banned: boolean;
  bannedUntil: string | null;
  nameBlockedUntil: string | null;
  waitingOnModeration: number;
  survey: unknown;
  surveys: unknown[];
};
const SNAPSHOT_KEYS = [
  "banned",
  "bannedUntil",
  "nameBlockedUntil",
  "questions",
  "room",
  "survey",
  "surveys",
  "visitorName",
  "waitingOnModeration",
];

// Real development transactions and public DTOs. Identity and the deciding
// model name are fixtures; no classifier, browser or migration application runs here.
describe.skipIf(REASON_TO_SKIP)("K7 participant name blocks", () => {
  const owned: string[] = [];
  afterAll(() => dropWorkspaces(owned));

  it("blocks and strips one token across its workspace without crossing into another", async () => {
    const a = await makeWorkspace(), b = await makeWorkspace();
    owned.push(a.id, b.id);
    const first = await makeRoom(a.id), sibling = await makeRoom(a.id), foreign = await makeRoom(b.id);
    const token = fakeHash();
    const actor = await makeParticipant(first.id, token);
    const sameVisitor = await makeParticipant(sibling.id, token);
    const foreignVisitor = await makeParticipant(foreign.id, token);
    for (const [roomId, participantId, name] of [
      [first.id, actor, "First room"],
      [sibling.id, sameVisitor, "Sibling room"],
      [foreign.id, foreignVisitor, "Other workspace"],
    ] as const) {
      accepted(await SERVER.rpc("set_participant_name", {
        p_room_id: roomId, p_participant_id: participantId, p_name: name,
      }), `name fixture: ${name}`);
    }

    const forged = await SERVER.rpc("sanction_participant_name", {
      p_room_id: first.id, p_participant_id: foreignVisitor, p_model: "private-forged-model",
    });
    expect(forged.error?.code).toBe("P0002");
    expect(forged.error?.message).toContain("participant_not_found");

    const model = "private-k7-name-model";
    const expiry = accepted<string>(await SERVER.rpc("sanction_participant_name", {
      p_room_id: first.id, p_participant_id: actor, p_model: model,
    }), "confident rejection commits the sanction");
    const block = accepted<NameBlockRow>(await SERVER.from("participant_name_blocks")
      .select("*")
      .eq("workspace_id", a.id).eq("token_hash", token).single(), "stored name block");
    expect(Object.keys(block).sort(), "the block stores the deciding model and no member identity")
      .toEqual(["blocked_at", "expires_at", "model", "token_hash", "workspace_id"]);
    expect(block).toMatchObject({ workspace_id: a.id, token_hash: token, expires_at: expiry, model });
    expect(Date.parse(block.expires_at) - Date.parse(block.blocked_at)).toBe(24 * 60 * 60 * 1000);

    const invalidWindow = await SERVER.from("participant_name_blocks")
      .update({ expires_at: block.blocked_at }).eq("workspace_id", a.id).eq("token_hash", token);
    expect(invalidWindow.error?.code).toBe("23514");
    expect(invalidWindow.error?.message).toContain("participant_name_blocks_positive_window");

    const names = accepted<{ id: string; display_name: string | null }[]>(await SERVER.from("participants")
      .select("id,display_name").in("id", [actor, sameVisitor, foreignVisitor]), "post-sanction names");
    const namesById = Object.fromEntries(names.map(row => [row.id, row.display_name]));
    expect(namesById).toEqual({ [actor]: null, [sameVisitor]: null, [foreignVisitor]: "Other workspace" });
    const siblingSet = await SERVER.rpc("set_participant_name", {
      p_room_id: sibling.id, p_participant_id: sameVisitor, p_name: "Walk around the block",
    });
    expect(siblingSet.error?.code).toBe("P0004");
    expect(siblingSet.error?.message).toContain("participant_name_blocked");
    accepted(await SERVER.rpc("set_participant_name", {
      p_room_id: foreign.id, p_participant_id: foreignVisitor, p_name: "Changed elsewhere",
    }), "the same token remains free to name itself in another workspace");

    expect(accepted<string | null>(await SERVER.rpc("participant_name_block_expiry", {
      p_workspace_id: a.id, p_token_hash: token,
    }), "active workspace block read")).toBe(expiry);
    expect(accepted<string | null>(await SERVER.rpc("participant_name_block_expiry", {
      p_workspace_id: b.id, p_token_hash: token,
    }), "same token in another workspace remains unblocked")).toBeNull();

    const ownSnapshot = accepted<NameSnapshot>(await SERVER.rpc("public_room_snapshot", {
      p_code: sibling.code, p_token_hash: token,
    }), "blocked visitor snapshot");
    expect(Object.keys(ownSnapshot).sort(), "the public DTO exposes only the named visitor-scoped block field")
      .toEqual(SNAPSHOT_KEYS);
    expect(ownSnapshot).toMatchObject({ visitorName: null, nameBlockedUntil: expiry });
    expect(JSON.stringify(ownSnapshot), "server-only model metadata must stay out of the public snapshot").not.toContain(model);

    const anonymousSnapshot = accepted<NameSnapshot>(await SERVER.rpc("public_room_snapshot", {
      p_code: sibling.code,
    }), "anonymous snapshot");
    const unrelatedSnapshot = accepted<NameSnapshot>(await SERVER.rpc("public_room_snapshot", {
      p_code: sibling.code, p_token_hash: fakeHash(),
    }), "unrelated visitor snapshot");
    const foreignSnapshot = accepted<NameSnapshot>(await SERVER.rpc("public_room_snapshot", {
      p_code: foreign.code, p_token_hash: token,
    }), "cross-workspace snapshot");
    expect([anonymousSnapshot.nameBlockedUntil, unrelatedSnapshot.nameBlockedUntil, foreignSnapshot.nameBlockedUntil])
      .toEqual([null, null, null]);
    expect(foreignSnapshot.visitorName).toBe("Changed elsewhere");
  });

  it("refuses a new name during a live block, permits clearing, and treats an expired row as absent", async () => {
    const workspace = await makeWorkspace(); owned.push(workspace.id);
    const room = await makeRoom(workspace.id), token = fakeHash();
    const actor = await makeParticipant(room.id, token);
    accepted(await SERVER.rpc("set_participant_name", {
      p_room_id: room.id, p_participant_id: actor, p_name: "Before sanction",
    }), "initial accepted name");
    const expiry = accepted<string>(await SERVER.rpc("sanction_participant_name", {
      p_room_id: room.id, p_participant_id: actor, p_model: "reject-model",
    }), "active block fixture");

    const blockedSet = await SERVER.rpc("set_participant_name", {
      p_room_id: room.id, p_participant_id: actor, p_name: "Replacement",
    });
    expect(blockedSet.error?.code).toBe("P0004");
    expect(blockedSet.error?.message).toMatch(/^participant_name_blocked:/);
    expect(Date.parse(expiry)).toBeGreaterThan(Date.now());

    accepted(await SERVER.from("participants").update({ display_name: "fixture to clear" }).eq("id", actor),
      "fixture demonstrates that clearing performs a write");
    accepted(await SERVER.rpc("set_participant_name", {
      p_room_id: room.id, p_participant_id: actor, p_name: "",
    }), "clearing remains available during an active block");
    const cleared = accepted<{ display_name: string | null }>(await SERVER.from("participants")
      .select("display_name").eq("id", actor).single(), "cleared participant");
    expect(cleared.display_name).toBeNull();

    accepted(await SERVER.from("participant_name_blocks").update({
      blocked_at: "2026-09-17T00:00:00Z", expires_at: "2026-09-18T00:00:00Z",
    }).eq("workspace_id", workspace.id).eq("token_hash", token), "expire the retained row");
    const retained = accepted<Pick<NameBlockRow, "blocked_at" | "expires_at">>(await SERVER
      .from("participant_name_blocks").select("blocked_at,expires_at")
      .eq("workspace_id", workspace.id).eq("token_hash", token).single(), "expired row remains stored");
    expect(Date.parse(retained.blocked_at)).toBe(Date.parse("2026-09-17T00:00:00Z"));
    expect(Date.parse(retained.expires_at)).toBe(Date.parse("2026-09-18T00:00:00Z"));
    expect(accepted<string | null>(await SERVER.rpc("participant_name_block_expiry", {
      p_workspace_id: workspace.id, p_token_hash: token,
    }), "expired block read")).toBeNull();
    const snapshot = accepted<NameSnapshot>(await SERVER.rpc("public_room_snapshot", {
      p_code: room.code, p_token_hash: token,
    }), "snapshot with retained expired row");
    expect(snapshot.nameBlockedUntil).toBeNull();
    accepted(await SERVER.rpc("set_participant_name", {
      p_room_id: room.id, p_participant_id: actor, p_name: "Returned",
    }), "expired block permits a new name");
    expect(accepted<{ display_name: string | null }>(await SERVER.from("participants")
      .select("display_name").eq("id", actor).single(), "name after expiry").display_name).toBe("Returned");
  });

  it("restarts the full 24-hour window and records the latest deciding model", async () => {
    const workspace = await makeWorkspace(); owned.push(workspace.id);
    const room = await makeRoom(workspace.id), token = fakeHash();
    const actor = await makeParticipant(room.id, token);
    accepted(await SERVER.rpc("sanction_participant_name", {
      p_room_id: room.id, p_participant_id: actor, p_model: "first-model",
    }), "first sanction");
    const oldBlockedAt = new Date(Date.now() - 23 * 60 * 60 * 1000).toISOString();
    const oldExpiry = new Date(Date.now() + 60 * 60 * 1000).toISOString();
    accepted(await SERVER.from("participant_name_blocks").update({
      blocked_at: oldBlockedAt, expires_at: oldExpiry,
    }).eq("workspace_id", workspace.id).eq("token_hash", token), "active shortened window fixture");

    const restartedExpiry = accepted<string>(await SERVER.rpc("sanction_participant_name", {
      p_room_id: room.id, p_participant_id: actor, p_model: "second-model",
    }), "repeat sanction");
    const restarted = accepted<NameBlockRow>(await SERVER.from("participant_name_blocks").select("*")
      .eq("workspace_id", workspace.id).eq("token_hash", token).single(), "restarted block");
    expect(restarted).toMatchObject({ expires_at: restartedExpiry, model: "second-model" });
    expect(Date.parse(restarted.blocked_at)).toBeGreaterThan(Date.parse(oldBlockedAt));
    expect(Date.parse(restarted.expires_at)).toBeGreaterThan(Date.parse(oldExpiry));
    expect(Date.parse(restarted.expires_at) - Date.parse(restarted.blocked_at)).toBe(24 * 60 * 60 * 1000);
  });

  it("serializes a simultaneous name write with the sanction and always leaves the name stripped", async () => {
    const workspace = await makeWorkspace(); owned.push(workspace.id);
    const room = await makeRoom(workspace.id), actor = await makeParticipant(room.id);
    const [write, sanction] = await Promise.all([
      SERVER.rpc("set_participant_name", {
        p_room_id: room.id, p_participant_id: actor, p_name: "Racing replacement",
      }),
      SERVER.rpc("sanction_participant_name", {
        p_room_id: room.id, p_participant_id: actor, p_model: "race-model",
      }),
    ]);
    accepted(sanction, "sanction wins the shared token lock");
    if (write.error) {
      expect(write.error.code).toBe("P0004");
      expect(write.error.message).toContain("participant_name_blocked");
    }
    const participant = accepted<{ display_name: string | null }>(await SERVER.from("participants")
      .select("display_name").eq("id", actor).single(), "participant after write/sanction race");
    expect(participant.display_name).toBeNull();
  });
});
