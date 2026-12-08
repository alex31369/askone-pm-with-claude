# Architecture

How AskOne's parts fit together: the request paths, the credentials and what each may do, how screens stay live, and the rate limits. Written from the code in this snapshot; every claim names the file it was read from. Where something is inferred rather than read, it says so.

## The shape in one paragraph

AskOne is one Next.js 16 app on Netlify. Every page, Server Action and API route runs on the server, and the server is the only thing that talks to the database: one Supabase client holding the secret key (`src/lib/db.ts`). Row-level security is on with no policies, so the database itself refuses everyone else, and access control lives in application code (`src/lib/authz.ts`) and in SQL functions the migrations define. People reach the app through several surfaces, each with its own kind of credential, and every credential is turned into one of a small set of identities before any data is read.

```
 phone / browser / Zoom / Meet / Slides / ChatGPT / agent
                        │
        Netlify edge: POST rate limits (netlify/edge-functions/)
                        │
        src/proxy.ts: Clerk session + CSP, or embed CSP (no Clerk)
                        │
   pages · Server Actions (src/app/**/actions.ts) · API routes (src/app/api/)
                        │
      authorization in code (authz.ts, visitor.ts, api-tokens.ts, mcp-auth.ts …)
                        │
        src/lib/db.ts ──► Supabase Postgres (RLS on, no policies; SQL functions)
                        │
   outbound: Clerk · OpenRouter (moderation) · Resend (email) · invoice service · Google · OpenAI ranges
```

## Request paths

### 1. The edge (Netlify)

Two edge functions do nothing but carry a platform rate limit; a refused request gets a `429` before it reaches Next.

| Function | Paths | Limit | Why that number |
|---|---|---|---|
| `netlify/edge-functions/audience-post-limit.ts` | `POST /r/*`, `/embed/*` | 600 a minute per IP | A hall of 100 phones on one venue Wi-Fi is one IP; "upvote the one you want" sends 100 POSTs in ten seconds |
| `netlify/edge-functions/host-post-limit.ts` | `POST` to everything else except `/r/*`, `/embed/*`, `/api/*` | 60 a minute per IP | "The number that was asked for." A POST here is always a Server Action, so GETs are free |

Both use `onError: "bypass"`: a failing passthrough must let the request through, never take a room down. `/api/*` is excluded on purpose (release K1): an agent on the host's laptop shares the host's IP and was 429-ing the console's Close and Approve. The API has its own per-token limit instead (see *Rate limits*). The comment notes two edge rules are the plan's whole budget.

### 2. The proxy (`src/proxy.ts`)

Next 16 calls middleware `proxy.ts`. It splits traffic three ways:

- **Ordinary routes** (host console, room page, marketing pages) go through `clerkMiddleware`, which attaches Clerk's verified session and a strict CSP (`frame-ancestors 'none'`). It sets an `EMBED_HEADER` of `room` for the audience's `/r/…` pages (no Clerk UI loaded there) or `web` otherwise.
- **`/embed/*`** (Zoom, Meet) bypasses Clerk completely: no session refresh or Clerk scripts inside an iframe. The proxy issues its own nonce CSP, marks the request as `embed`, tags it `zoom` or `meet`, refreshes the host cookie for that vendor and sets `Cache-Control: private, no-store`.
- **`/api/*`** is excluded from the matcher, so bearer tokens never enter Clerk.

The proxy grants nothing. The comment dated `2026-08-27` records the rule: path matching can diverge from how Next routes a request, so there is no protected-path list. *"Every protected thing checks for itself, where the data is."*

### 3. Server Actions and pages

Host and audience writes are Server Actions in `src/app/actions.ts` and the `*-actions.ts` files. A typical action (for example `setVote`, `src/app/actions.ts` around line 785) does, in order:

1. `assertSameOrigin()` (`src/lib/request.ts:12`): the `Origin` must match the host.
2. Resolve the resource from the URL (the room code), and from it the workspace that owns it.
3. Prove the caller: `requireWorkspaceAccess(workspace, caller, permission)` for a member, or `requireVisitor` / `joinOrRefuse` for the audience.
4. `rateLimit(workspace, actor, surface, limit)`.
5. Call a SQL function through `db().rpc(…)`, which re-checks the rule inside the database.
6. `revalidatePath` so the next render is fresh.

### 4. API routes

| Route | Handler | Who |
|---|---|---|
| `/api/v1/rooms…` | `src/app/api/v1/` → `src/lib/host-api.ts` | Scripts with an organization API token |
| `/api/mcp` | `src/app/api/mcp/route.ts` → `src/lib/mcp-server.ts` | An organization's agent (Clerk OAuth or API token) |
| `/api/chatgpt/mcp` | `src/app/api/chatgpt/` → `src/lib/chatgpt-plugin.ts` | ChatGPT, from OpenAI's published IP ranges only |
| `/api/slides/…` | `src/app/api/slides/` | Google Slides add-on callbacks |

All of them check `Origin` (`assertApiOrigin`, `src/lib/api-transport.ts`) and cap JSON bodies at 16 KB. The host MCP server is stateless Streamable HTTP: one JSON reply per POST, no SSE stream or session store, and every request, refused or not, writes one usage-log row (`src/lib/mcp-server.ts`, `mcpPost`).

## Credentials and what each may do

Every surface turns its credential into one identity. Nothing reads a raw token except the module that verifies it.

| Credential | Verified in | Becomes | May do |
|---|---|---|---|
| Clerk session cookie | `src/lib/session.ts` (`auth()`, "verify, never decode") | `Caller { userId, orgId, orgRole }` | Whatever the role grants in the workspace that owns the resource |
| Anonymous visitor cookie `askone_visitor` (signed HMAC, 30 days) | `src/lib/visitor-token.ts`, `src/lib/visitor.ts` | `Visitor { id, tokenHash }` | Ask, vote, set a name, answer surveys in a room. Proves "same visitor as before" and nothing more; a member route never reads it |
| Organization API token (`ask_…`) | `src/lib/api-tokens.ts:57` (`requireApiToken`) | `ApiPrincipal { workspaceId, scopes }` | `rooms:read` always required; `rooms:write` to change rooms. One workspace only |
| Clerk OAuth access token | `src/lib/mcp-auth.ts:158` (`requireMcpPrincipal`) | `ApiPrincipal` | Same as an API token, for the organization chosen at connect time. Refused without an `org_id` or the `user:org:read` scope |
| Zoom app context header | `src/lib/zoom-context.ts` (decrypted with `ZOOM_CLIENT_SECRET`) | A keyed hash of the Zoom user id | Run the anonymous workspace for that Zoom user |
| Google ID token (Meet) | `src/lib/google-id-token.ts`, `src/lib/google-sign-in.ts` | Hash of the Google subject | Same anonymous workspace as Slides for that Google user |
| Google system + user tokens (Slides) | `src/lib/google-slides-auth.ts` | Hash of the Google subject | Same as Meet |
| ChatGPT call from OpenAI's IP ranges | `src/lib/chatgpt-ip.ts` | OpenAI's anonymized user id | Run that user's anonymous rooms. Fails closed if the range list is not loaded |
| Supabase secret key | `src/lib/db.ts` | The server itself | Everything. Held only by the server; `env-schema.ts` refuses a publishable key in its place |

Member roles are two (`src/lib/authz.ts`): **admin** holds `room:manage`, `room:read`, `question:moderate`, `survey:manage`, `participant:ban`, `billing:manage`, `token:manage`; **moderator** holds `room:read`, `question:moderate`, `participant:ban`, `survey:manage`. Any other Clerk role string holds nothing. The single cross-tenant check is that the workspace's `clerk_org_id` equals the caller's active `orgId` (`roleInWorkspace`). Permissions are covered in detail in `docs/permissions.md` once it exists.

Things the code is careful about, worth knowing as a PM:

- Google tokens: only `sub` and `exp` leave the verifying module; email, name and picture are never stored or logged (`src/lib/google-id-token.ts`).
- Visitor bans are keyed by the token's hash, never an identity (`src/lib/visitor.ts`).
- A secret-looking value in a `NEXT_PUBLIC_` variable fails boot (`src/lib/env-schema.ts`, `looksSecret`).
- Key lookups (Clerk JWKS, Google certs) refresh at most once a minute for an unknown `kid`, so strangers can't turn every request into an outbound call ("the L10 lesson", `src/lib/mcp-auth.ts`, `src/lib/google-id-token.ts`).

## Realtime updates

There is no websocket, Supabase Realtime channel or server push. "Live" is polling: `src/components/screens/AutoRefresh.tsx` calls `router.refresh()` every 5 seconds by default, which re-renders the server components with the page's normal authorization.

- Used on the host's rooms list (`HostRooms.tsx`), the host's room (`HostRoom.tsx`), the audience room page (`RoomPage.tsx`), the projector (`ProjectorScreen.tsx`) and the Zoom host panel (`ZoomHostPanel.tsx`).
- It skips a tick while the tab is hidden, while a refresh is pending, while any action is in flight, or when paused. The room page pauses it while the visitor is asking, voting, naming themselves or answering, so a draft is never wiped (`RoomPage.tsx`). It also refreshes immediately when the tab becomes visible again.
- Freshness depends on the database client bypassing Next's fetch cache (`cache: "no-store"` in `src/lib/db.ts`; decision `2026-08-27`: "without this, a question asked was missing from the very next render").
- The projector reads through `projectorView`, which takes no cookie, so a browser that had joined the room can't put its own waiting question on the wall (`src/app/r/[code]/projector/page.tsx`).

Inferred, not read: worst-case latency from a phone's question to the projector is about one refresh interval (5 s) plus render time, since nothing pushes.

## AI moderation in the request path

Moderation runs synchronously inside the ask action (`src/app/actions.ts` around line 750). If the room uses AI moderation, the question is first checked against a blocklist of the model's known misses (`src/lib/moderation-blocklist.ts`), then sent to the model through OpenRouter (`src/lib/moderation-ai.ts`). The room's description is trimmed to one paragraph to save tokens (measured `2026-09-21` at 468 input tokens before any description). If the blocklist matches, or the classifier is unavailable, the question is **held** for a person (`release_ai_moderation`), never hidden; otherwise the decision is recorded by `complete_ai_moderation`. Display names are classified the same way in every room (`classifyName`, around line 859).

## Rate limits

Two layers.

**Edge, per IP** (see above): 600 POSTs a minute on audience paths, 60 on host paths, none on `/api/*`.

**In the app, per actor per workspace**: `rateLimit()` in `src/lib/rate-limit.ts` calls the SQL function `consume_action_limit` (`supabase/migrations/20260915195736_secure_live_qa.sql:22`). It is a fixed 60-second window per `(workspace, sha-256 of actor, surface)`, stores no IP address, and returns the seconds to wait. Limits read from the call sites:

| Surface | Actor | Per minute | Where |
|---|---|---|---|
| `ask` | Visitor | 12 | `src/app/actions.ts:730` |
| `vote` | Visitor | 120 | `src/app/actions.ts:798` |
| `name` | Visitor | 10 | `src/app/actions.ts:851` |
| `answer` (surveys) | Visitor | 30 | `src/app/actions.ts:660`, `:693` |
| `room` | Member | 30 | `src/app/actions.ts`, `src/app/logo-actions.ts` |
| `moderate` | Member | 120 | `src/app/actions.ts:592`, `:946`, `:973` |
| `surveys` | Member, or Zoom host | 60 | `src/app/actions.ts:371`, `src/lib/zoom-host.ts:333` |
| `ban` | Member | 20 | `src/app/actions.ts:626` |
| `tokens` | Member | 10 | `src/app/token-actions.ts:23` |
| `export` | Member | 10 | `src/app/rooms/[code]/export/route.ts:16` |
| `email` | Member | 5 | `src/lib/close-email.ts:22` |
| `host-api` | API token | 60 | `src/lib/api-tokens.ts:69` |
| `slides` | Slides user | 60 | `src/lib/google-slides.ts:69` |
| `chatgpt-host-link` | ChatGPT user | 20 | `src/lib/chatgpt-plugin.ts:434` |

Anonymous room starts from Zoom, Meet and ChatGPT have separate per-user, per-IP and global limits (`limited` results with `user`, `ip`, `global` in `src/lib/zoom-host.ts`; the client IP header is chosen by `TRUSTED_CLIENT_IP_HEADER`, see `src/lib/zoom-start-ip.ts`).

## Background work

One scheduled job, inside the database: `pg_cron` runs `askone-zoom-expiry` every 15 minutes (`supabase/migrations/20261001120000_anonymous_zoom_rooms.sql:324`). It deletes closed anonymous rooms seven days after they close, which `/privacy` promises. Each successful run writes its slot to `job_runs`, and `/health/jobs` answers 503 once the newest slot is over 60 minutes old (`src/app/health/jobs/route.ts`). `/health` is the separate site-up check that the public status page watches.

## Outbound services

Read from `src/lib/env-schema.ts` and the modules named. Details belong in `docs/integrations.md` once it exists.

| Service | For | Configured by |
|---|---|---|
| Supabase | The database | `SUPABASE_URL`, `SUPABASE_SECRET_KEY` |
| Clerk | Users, organizations, roles, billing, OAuth for MCP | `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY` |
| OpenRouter | AI moderation (`src/lib/moderation-ai.ts`) | `OPENROUTER_API_KEY`, required everywhere (owner, `2026-09-21`) |
| Resend | The close-of-room email (`src/lib/mail.ts`) | `RESEND_API_KEY`, `EMAIL_FROM`, both or neither |
| Invoice service | Invoices page (`src/lib/invoices/`, contract in `docs/contracts/`) | `INVOICE_SERVICE_URL`, `INVOICE_SERVICE_KEY` |
| Zoom | Decrypting the app context | `ZOOM_CLIENT_SECRET` |
| Google | Meet sign-in, Slides callbacks | `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_SLIDES_*` |
| OpenAI | IP ranges for the ChatGPT plugin, refreshed hourly | `CHATGPT_PLUGIN_ENABLED` |
| Microsoft Clarity | Cookieless analytics | `NEXT_PUBLIC_CLARITY_PROJECT_ID` |

The app refuses to boot on a partial configuration (`src/lib/env-schema.ts`).
