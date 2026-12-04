import "server-only";
import { env } from "./env";
import { googleIdTokens, MAX_ID_TOKEN_LENGTH } from "./google-id-token";
import { hashZoomUser } from "./zoom-host-crypto";
import { MEET_UID_PREFIX } from "./zoom-policy";

/** The deployment's two public identifiers are configured together. Reading
 * process.env here also lets browser handoff honour Slides without Meet. */
export function googleSlidesEnabled(): boolean {
  return !!process.env.GOOGLE_SLIDES_OAUTH_CLIENT_ID?.trim() && !!process.env.GOOGLE_SLIDES_SERVICE_ACCOUNT_EMAIL?.trim();
}

/** Google authenticates the callback with its deployment service account;
 * the separately verified user ID token names the host. A Meet and Slides
 * user with the same Google subject owns exactly the same anonymous workspace.
 * Key outages deliberately propagate so the HTTP handler can answer 503. */
export async function verifySlidesCaller(authorization: string | null, userIdToken: string): Promise<{ userHash: string; uid: string } | null> {
  if (!googleSlidesEnabled() || !authorization || authorization.length > MAX_ID_TOKEN_LENGTH + 7) return null;
  const systemToken = /^Bearer ([^\s]+)$/i.exec(authorization)?.[1];
  if (!systemToken) return null;
  const config = env();
  const system = await googleIdTokens.verifyAddOn(systemToken, {
    audience: new URL("/api/slides/events", config.APP_URL).href,
    serviceAccountEmail: config.GOOGLE_SLIDES_SERVICE_ACCOUNT_EMAIL,
  });
  if (!system) { logRefusal("system", systemToken, config.GOOGLE_SLIDES_SERVICE_ACCOUNT_EMAIL); return null; }
  const user = await googleIdTokens.verifyAddOn(userIdToken, { audience: config.GOOGLE_SLIDES_OAUTH_CLIENT_ID });
  if (!user) { logRefusal("user", userIdToken, config.GOOGLE_SLIDES_SERVICE_ACCOUNT_EMAIL); return null; }
  const uid = `${MEET_UID_PREFIX}${user.subject}`;
  return { userHash: hashZoomUser(uid, config.API_TOKEN_PEPPER), uid };
}

/** What a refused token *claimed*, for the operator: the first real install
 * is the only place the audiences Google actually sets can be seen, and a bare
 * 401 would not say which check failed. Unverified and never trusted; never
 * the subject or any email (ids, never bodies). A refused
 * "system" token may be forged or a user's own ID token sent in the wrong
 * place, so its email is reported only as matching the service account or
 * not (L22 round 1). */
function logRefusal(which: "system" | "user", token: string, serviceAccountEmail: string | undefined): void {
  let claims: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(Buffer.from(token.split(".")[1] ?? "", "base64url").toString("utf8"));
    if (parsed && typeof parsed === "object") claims = parsed as Record<string, unknown>;
  } catch { /* not a JWT: the empty claims say so */ }
  const text = (value: unknown) => typeof value === "string" ? value.slice(0, 200) : typeof value;
  console.warn("slides-addon refused", which, JSON.stringify({
    aud: text(claims.aud), iss: text(claims.iss), expired: typeof claims.exp === "number" && claims.exp * 1000 <= Date.now(),
    ...(which === "system" ? { serviceAccount: !!serviceAccountEmail && claims.email === serviceAccountEmail, emailVerified: claims.email_verified === true } : {}),
  }));
}
