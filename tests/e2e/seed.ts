import "dotenv/config";
import { randomUUID } from "node:crypto";
import { insert, rpc, writeSeed } from "./support/seeded";

/* One open room, with one question already in it from somebody else — so the
   visitor under test has something to upvote that is not their own. */

const ALPHABET = "ABCDEFGHJKMNPQRTUVWXYZ2346789";
const QUESTION = "How do you keep a roadmap useful when leadership re-prioritises it?";
const CLOSED_QUESTION = "What did the room ask before the host closed it?";
const MODERATED_APPROVED = "Which metric would you drop first, and why?";
const MODERATED_PENDING = "Is this one still waiting for a moderator?";

/* Fixed stamps rather than `new Date()` at import: the seed runs once, and a
   closed room needs both dates the constraint asks for. */
const STAMP = new Date(Date.now() - 3_600_000).toISOString();
const PURGE = new Date(Date.now() + 29 * 86_400_000).toISOString();

export default async function globalSetup(): Promise<void> {
  // Every workspace is an organization. This one's room is
  // opened with moderation **off**, which is a host's choice per room and the
  // other half of what `moderated-room.spec.ts` covers.
  const [workspace] = await insert("workspaces", {
    kind: "organization",
    clerk_org_id: `org_e2e_${randomUUID()}`,
  });

  const code = `E${Array.from(
    { length: 5 },
    () => ALPHABET[Math.floor(Math.random() * ALPHABET.length)],
  ).join("")}`;

  const [room] = await rpc("open_room", {
    p_workspace_id: workspace.id,
    p_code: code,
    p_name: "Cohort 12 — Week 3 Q&A",
    p_participant_cap: 100,
    p_open_limit: 10,
    p_moderated: false,
  });

  const [asker] = await rpc("join_room", {
    p_room_id: room.id,
    p_token_hash: randomUUID().replace(/-/g, "").padEnd(64, "0").slice(0, 64),
  });

  await insert("questions", {
    room_id: room.id,
    participant_id: asker.id,
    body: QUESTION,
  });

  // A second room, closed: closing blocks participants and nothing else, so the
  // suite needs one to prove the queue is still readable and the field is not.
  const closedCode = `C${Array.from(
    { length: 5 },
    () => ALPHABET[Math.floor(Math.random() * ALPHABET.length)],
  ).join("")}`;

  const [closedRoom] = await insert("rooms", {
    workspace_id: workspace.id,
    code: closedCode,
    name: "Last week's session",
    participant_cap: 100,
    status: "closed",
    closed_at: STAMP,
    purge_after: PURGE,
  });

  const [closedAsker] = await insert("participants", {
    room_id: closedRoom.id,
    token_hash: randomUUID().replace(/-/g, "").padEnd(64, "0").slice(0, 64),
  });

  await insert("questions", {
    room_id: closedRoom.id,
    participant_id: closedAsker.id,
    body: CLOSED_QUESTION,
  });

  /* A room opened with moderation **on** — the default when a host opens one.
     Seeded through the same functions the app uses, so the
     statuses are the ones the product would actually produce rather than ones a
     fixture asserted into place. */
  const [orgWorkspace] = await insert("workspaces", {
    kind: "organization",
    clerk_org_id: `org_e2e_${randomUUID()}`,
  });

  const moderatedCode = `M${Array.from(
    { length: 5 },
    () => ALPHABET[Math.floor(Math.random() * ALPHABET.length)],
  ).join("")}`;

  const [moderatedRoom] = await rpc("open_room", {
    p_workspace_id: orgWorkspace.id,
    p_code: moderatedCode,
    p_name: "All-hands — Q&A",
    p_participant_cap: 100,
    p_open_limit: 1,
    p_moderated: true,
  });

  const [moderatedAsker] = await rpc("join_room", {
    p_room_id: moderatedRoom.id,
    p_token_hash: randomUUID().replace(/-/g, "").padEnd(64, "0").slice(0, 64),
  });

  // Two questions from somebody else: one a moderator has let through, one
  // still waiting. A visitor must see exactly the first.
  const [letThrough] = await rpc("ask_question", {
    p_room_id: moderatedRoom.id,
    p_participant_id: moderatedAsker.id,
    p_body: MODERATED_APPROVED,
  });
  await rpc("set_question_status", {
    p_question_id: letThrough.id,
    p_room_id: moderatedRoom.id,
    p_from: ["pending"],
    p_to: "approved",
  });

  await rpc("ask_question", {
    p_room_id: moderatedRoom.id,
    p_participant_id: moderatedAsker.id,
    p_body: MODERATED_PENDING,
  });

  writeSeed({
    workspaceId: workspace.id as string,
    code,
    question: QUESTION,
    closedCode,
    closedQuestion: CLOSED_QUESTION,
    orgWorkspaceId: orgWorkspace.id as string,
    moderatedCode,
    moderatedApproved: MODERATED_APPROVED,
    moderatedPending: MODERATED_PENDING,
  });
}
