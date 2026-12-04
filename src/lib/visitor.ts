import "server-only";
import { cookies, headers } from "next/headers";
import { EMBED_HEADER } from "./embed-policy";
import { db } from "./db";
import { env } from "./env";
import {
  VISITOR_COOKIE,
  VISITOR_COOKIE_MAX_AGE,
  hashVisitorSecret,
  mintVisitorSecret,
  readVisitorToken,
  signVisitorToken,
} from "./visitor-token";
import { participantBanExpiry } from "./ban";

/* `requireVisitor` — the second of the three functions in the authorization model.
   The anonymous public: a token issued on first action, a row per token, the
   hash stored. It proves "same visitor as before", nothing more, and a member
   route never reads it. */

export type Visitor = {
  id: string;
  displayName: string | null;
  /** The sha-256 of their cookie's secret — the only handle we have on them,
   *  and what a ban is keyed by (ids and hashes, never identities). */
  tokenHash: string;
};

export class RoomFull extends Error {}
export class RoomNotOpen extends Error {}
export class ParticipantBanned extends Error {
  constructor(readonly expiresAt: string | null) { super("participant_banned"); }
}
export class CookiesRequired extends Error {}

export const EMBED_VISITOR_COOKIE = "askone_embed_visitor";

async function cookiePolicy() {
  const embed = (await headers()).get(EMBED_HEADER) === "embed";
  return {
    name: embed ? EMBED_VISITOR_COOKIE : VISITOR_COOKIE,
    httpOnly: true, sameSite: embed ? "none" as const : "lax" as const,
    secure: embed || env().APP_URL.startsWith("https://"),
    path: embed ? "/embed" : "/", maxAge: VISITOR_COOKIE_MAX_AGE,
    ...(embed ? { partitioned: true } : {}),
  };
}

/** The visitor as they are, without issuing anything. Safe during a render:
 *  a GET may not set a cookie. Returns null for a visitor who has not acted
 *  in this room yet. */
export async function currentVisitor(roomId: string): Promise<Visitor | null> {
  const secret = await visitorSecret();
  if (!secret) return null;

  const tokenHash = hashVisitorSecret(secret);
  const { data } = await db()
    .from("participants")
    .select("id, display_name")
    .eq("room_id", roomId)
    .eq("token_hash", tokenHash)
    .maybeSingle();

  return data ? { id: data.id, displayName: data.display_name, tokenHash } : null;
}

/** Admit only a visitor whose signed cookie has returned. Bootstrap is separate.
 *  Only callable from a Server Action or a Route Handler — it can create a row.
 *
 *  The room's participant cap is checked inside the transaction that creates
 *  the row, not here. */
export async function requireVisitor(roomId: string): Promise<Visitor> {
  const secret = await visitorSecret();
  if (!secret) throw new CookiesRequired();

  const tokenHash = hashVisitorSecret(secret);
  const { data, error } = await db().rpc("join_room", {
    p_room_id: roomId,
    p_token_hash: tokenHash,
  });

  if (error) {
    if (error.message.includes("participant_banned")) throw new ParticipantBanned(participantBanExpiry(error.message));
    if (error.message.includes("room_full")) throw new RoomFull();
    if (error.message.includes("room_not_open")) throw new RoomNotOpen();
    throw error;
  }
  if (!data) throw new RoomNotOpen();

  return { id: data.id, displayName: data.display_name, tokenHash };
}

/** Sets only a cookie. A subsequent request must return it before admission. */
export async function prepareVisitor(): Promise<void> {
  const jar = await cookies();
  const key = env().PARTICIPANT_COOKIE_SECRET;
  const { name, ...options } = await cookiePolicy();
  if (readVisitorToken(jar.get(name)?.value, key)) return;
  jar.set(name, signVisitorToken(mintVisitorSecret(), key), options);
}

async function visitorSecret(): Promise<string | null> {
  const jar = await cookies();
  return readVisitorToken(jar.get((await cookiePolicy()).name)?.value, env().PARTICIPANT_COOKIE_SECRET);
}

/** Read-only identity for the public snapshot RPC; no participant lookup. */
export async function visitorTokenHash(): Promise<string | null> {
  const secret = await visitorSecret();
  return secret ? hashVisitorSecret(secret) : null;
}
