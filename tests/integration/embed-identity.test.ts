import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it, vi } from "vitest";
import { REASON_TO_SKIP, SERVER, makeWorkspace, makeRoom, dropWorkspaces } from "./support/project";
import { hashVisitorSecret, mintVisitorSecret, signVisitorToken } from "@/lib/visitor-token";
const request = vi.hoisted(() => ({ value: "" }));
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "x-askone-surface": "embed" }),
  cookies: async () => ({ get: (name: string) => name === "askone_embed_visitor" ? { value: request.value } : undefined }) }));
vi.mock("@/lib/env", () => ({ env: () => ({ APP_URL: "https://askone.test", PARTICIPANT_COOKIE_SECRET: "integration-cookie-signing-key".repeat(2) }) }));
vi.mock("@/lib/db", () => ({ db: () => SERVER }));
import { requireVisitor, visitorTokenHash } from "@/lib/visitor";

// Real visitor helper + existing hosted RPCs; only Next's incoming cookie and
// headers are faked. Browser partition storage belongs to e2e/embed.spec.ts.
describe.skipIf(REASON_TO_SKIP)("embed cookie uses the existing room/visitor invariants", () => {
  const workspaces: string[] = [];
  afterAll(() => dropWorkspaces(workspaces));
  it("keeps identity across retries, binds writes to its room, and isolates pending questions", async () => {
    const a = await makeWorkspace(), b = await makeWorkspace(); workspaces.push(a.id, b.id);
    const room = await makeRoom(a.id, { moderated: true });
    const foreign = await makeRoom(b.id, { moderated: true });
    const secret = mintVisitorSecret();
    request.value = signVisitorToken(secret, "integration-cookie-signing-key".repeat(2));
    const first = await requireVisitor(room.id), again = await requireVisitor(room.id);
    expect(again).toEqual(first); expect(first.tokenHash).toBe(hashVisitorSecret(secret));
    expect(await visitorTokenHash()).toBe(first.tokenHash);
    const args = { p_room_id: room.id, p_participant_id: first.id, p_body: "<script>kept as plain text</script>", p_request_id: randomUUID() };
    const ask = await SERVER.rpc("ask_question", args), replay = await SERVER.rpc("ask_question", args);
    expect(ask.error).toBeNull(); expect(replay.error).toBeNull(); expect(replay.data).toEqual(ask.data);
    const question = await SERVER.from("questions").select("id,body").eq("room_id", room.id).single();
    expect(question.error).toBeNull(); expect(question.data?.body).toBe(args.p_body);
    for (let i = 0; i < 2; i++) {
      const vote = await SERVER.rpc("set_vote", { p_question_id: question.data!.id, p_participant_id: first.id, p_voted: true });
      expect(vote.error).toBeNull();
    }
    const votes = await SERVER.from("votes").select("participant_id").eq("question_id", question.data!.id);
    expect(votes.error).toBeNull(); expect(votes.data).toHaveLength(1);
    const crossRoom = await SERVER.rpc("ask_question", { ...args, p_room_id: foreign.id, p_request_id: randomUUID() });
    expect(crossRoom.error).not.toBeNull();
    const own = await SERVER.rpc("public_room_snapshot", { p_code: room.code, p_token_hash: first.tokenHash, p_view: "active" });
    expect(own.error).toBeNull(); expect(JSON.stringify(own.data)).toContain(args.p_body);
    for (const hash of [undefined, hashVisitorSecret(mintVisitorSecret())]) {
      const other = await SERVER.rpc("public_room_snapshot", { p_code: room.code, p_token_hash: hash, p_view: "active" });
      expect(other.error).toBeNull(); expect(JSON.stringify(other.data)).not.toContain(args.p_body);
    }
    const wrongWorkspace = await SERVER.rpc("public_room_snapshot", { p_code: foreign.code, p_token_hash: first.tokenHash, p_view: "active" });
    expect(wrongWorkspace.error).toBeNull(); expect(JSON.stringify(wrongWorkspace.data)).not.toContain(args.p_body);
  });
});
