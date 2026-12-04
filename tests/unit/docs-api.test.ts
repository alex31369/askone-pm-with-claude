import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

/* The REST API part of `/docs/mcp` (L18). Every claim with a source of truth is
 * held to it: the endpoint table to the route files under `src/app/api/v1/`, in
 * both directions; each endpoint's documented response keys and the sample
 * objects to what the real handlers return; the limits and defaults to the
 * schemas and constants that enforce them; and the error table to the error
 * codes the REST path can produce. The handlers run for real (route, transport,
 * token check, host-api DTOs); faked are the SQL transport (rows shaped as the
 * handlers read them, as in `api-handlers` and `mcp-tool-schemas`), the rate
 * limiter and Clerk billing. What real SQL returns is integration's to prove. */

/* The page builds its addresses from `APP_URL` when it is imported, and the
   examples below are production's, so it is set before any import. */
vi.hoisted(() => { process.env.APP_URL = "https://askone.org/"; });
const PEPPER = "unit-pepper".repeat(4);
const mock = vi.hoisted(() => ({ from: vi.fn(), rpc: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ db: () => ({ from: mock.from, rpc: mock.rpc }) }));
vi.mock("@/lib/env", () => ({ env: () => ({ API_TOKEN_PEPPER: "unit-pepper".repeat(4), APP_URL: "https://askone.org" }) }));
vi.mock("@/lib/rate-limit", () => ({ rateLimit: async () => null }));
vi.mock("@/lib/api-entitlements", async () => {
  const { FREE } = await import("@/lib/plan");
  return { apiEntitlements: async () => ({ ...FREE }) };
});
// Bearer routes never read a browser session (`api-tokens.ts`).
vi.mock("@/lib/session", () => { throw new Error("Bearer routes imported Clerk"); });

import McpPage from "@/app/docs/mcp/page";
import * as roomsRoute from "@/app/api/v1/rooms/route";
import * as roomRoute from "@/app/api/v1/rooms/[code]/route";
import * as openRoute from "@/app/api/v1/rooms/[code]/open/route";
import * as closeRoute from "@/app/api/v1/rooms/[code]/close/route";
import * as surveysRoute from "@/app/api/v1/rooms/[code]/surveys/route";
import * as closeSurveyRoute from "@/app/api/v1/rooms/[code]/surveys/[surveyId]/close/route";
import * as moderateRoute from "@/app/api/v1/rooms/[code]/questions/[questionId]/moderate/route";
import * as answerRoute from "@/app/api/v1/rooms/[code]/questions/[questionId]/answer/route";
import {
  apiAnswerQuestionInput, apiCloseSurveyInput, apiCode, apiCreateRoomInput, apiCreateSurveyInput, apiModerateQuestionInput,
  apiPageInput, apiSurveyInput,
} from "@/lib/api-contract";
import { newApiToken } from "@/lib/api-token-crypto";
import {
  MAX_PREPARED_ROOMS, MAX_QUESTION_ANSWER, MAX_ROOM_DESCRIPTION, MAX_ROOM_NAME, MAX_SURVEY_OPTION, MAX_SURVEY_OPTIONS,
  MAX_SURVEY_QUESTION, MAX_SURVEYS_PER_ROOM, MIN_SURVEY_OPTIONS,
} from "@/lib/limits";
import { headings, links, markup, normalise, source, text } from "./support/docs";

/** The page as served, and without the line-break opportunities in its paths,
 *  which are layout (`Endpoint` in the page) rather than text. */
const served = markup(McpPage);
const html = served.replace(/<wbr\/?>/g, "");
/** The page as read, with the space `text()` leaves where a tag met punctuation closed up. */
const guide = text(html).replace(/ ([,.:;)])/g, "$1").replace(/\( /g, "(");
const n = (value: number) => value.toLocaleString("en-US");

/* ── Reading the page ─────────────────────────────────────────────────── */

/** HTML entities back to characters, for code blocks parsed as JSON. */
const decode = (value: string) => value.replace(/<[^>]*>/g, "")
  .replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");

/** The rows of the table whose header row is `header`, as cell text. */
function table(header: string[]) {
  const found = [...html.matchAll(/<table>([\s\S]*?)<\/table>/g)].map(match => match[1])
    .find(body => JSON.stringify([...body.matchAll(/<th>([\s\S]*?)<\/th>/g)].map(cell => text(cell[1]).trim())) === JSON.stringify(header));
  expect(found, header.join(" | ")).toBeDefined();
  const rows = found!.slice(found!.indexOf("<tbody>"));
  return [...rows.matchAll(/<tr>([\s\S]*?)<\/tr>/g)]
    .map(row => [...row[1].matchAll(/<td>([\s\S]*?)<\/td>/g)].map(cell => text(cell[1]).trim()));
}

const DOCUMENTED = table(["Endpoint", "What it does"]).map(([endpoint]) => endpoint);

/** One endpoint's detail: from its `h3` to the next heading. */
function endpointSection(endpoint: string) {
  const start = html.indexOf(`<h3>${endpoint}</h3>`);
  expect(start, endpoint).toBeGreaterThan(-1);
  const rest = html.slice(start + 1);
  const end = rest.search(/<h[23]>/);
  return rest.slice(0, end);
}

/** `{ room, question: { id, status }, join_url }` → `{ room: null, question: { id: null, status: null }, join_url: null }`. */
type Shape = { [key: string]: Shape | null };
function shape(value: string): Shape {
  let at = 0;
  const space = () => { while (/\s/.test(value[at] ?? "")) at += 1; };
  const object = (): Shape => {
    space();
    expect(value[at], value).toBe("{");
    at += 1;
    const out: Shape = {};
    for (;;) {
      space();
      if (value[at] === "}") { at += 1; return out; }
      const key = /^\w+/.exec(value.slice(at))![0];
      at += key.length;
      space();
      if (value[at] === ":") { at += 1; out[key] = object(); } else out[key] = null;
      space();
      if (value[at] === ",") at += 1;
    }
  };
  return object();
}

/** The response shape an endpoint's section documents, from its "Returns" line. */
function documentedReturns(endpoint: string): Shape {
  const match = endpointSection(endpoint).match(/Returns <code>([^<]*)<\/code>/);
  expect(match, `${endpoint} documents what it returns`).not.toBeNull();
  return shape(decode(match![1]));
}

/** The key paths of a JSON value; an array is read through its first element. */
function keyPaths(value: unknown, prefix = ""): string[] {
  if (Array.isArray(value)) return value.length ? keyPaths(value[0], `${prefix}[]`) : [`${prefix}[]`];
  if (value && typeof value === "object") {
    return Object.entries(value).flatMap(([key, child]) => [`${prefix}${prefix ? "." : ""}${key}`, ...keyPaths(child, `${prefix}${prefix ? "." : ""}${key}`)]);
  }
  return [];
}

/** The first JSON code block in an endpoint's section. */
function sample(endpoint: string): unknown {
  const block = endpointSection(endpoint).match(/<pre><code>([\s\S]*?)<\/code><\/pre>/);
  expect(block, `${endpoint} shows a sample`).not.toBeNull();
  return JSON.parse(decode(block![1]));
}

/* ── Reading the routes ───────────────────────────────────────────────── */

const V1 = join(process.cwd(), "src", "app", "api", "v1");
/** The dynamic segment names in the tree, as the page and `ROUTE` spell them. */
const PARAMS: Record<string, string> = { code: "code", surveyId: "survey_id", questionId: "question_id" };

function routeFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => entry.isDirectory()
    ? routeFiles(join(dir, entry.name)) : entry.name === "route.ts" ? [join(dir, entry.name)] : []);
}

/** Each route file as its documented path, its real handlers and the MCP tool each performs. */
const ROUTES = routeFiles(V1).map(file => {
  const path = "/" + relative(V1, dirname(file)).split(sep)
    .map(segment => segment.startsWith("[") ? `{${PARAMS[segment.slice(1, -1)] ?? `unknown:${segment}`}}` : segment).join("/");
  const code = readFileSync(file, "utf8");
  const handlers = [...code.matchAll(/^export (?:async )?function (\w+)\b[\s\S]*?restCall\(request, ROUTE, "(\w+)"/gm)]
    .map(match => ({ method: match[1], tool: match[2] }));
  return { file, path, code, handlers };
});
const IN_TREE = ROUTES.flatMap(route => route.handlers.map(handler => `${handler.method} ${route.path}`));

type Context = { params: Promise<{ code: string; surveyId: string; questionId: string }> };
type Handler = (request: Request, context: Context) => Response | Promise<Response>;
/** The real handler behind each documented endpoint. */
const HANDLERS: Record<string, Handler> = {
  "GET /rooms": roomsRoute.GET,
  "POST /rooms": roomsRoute.POST,
  "GET /rooms/{code}": roomRoute.GET,
  "POST /rooms/{code}/open": openRoute.POST,
  "POST /rooms/{code}/close": closeRoute.POST,
  "GET /rooms/{code}/surveys": surveysRoute.GET,
  "POST /rooms/{code}/surveys": surveysRoute.POST,
  "POST /rooms/{code}/surveys/{survey_id}/close": closeSurveyRoute.POST,
  "POST /rooms/{code}/questions/{question_id}/moderate": moderateRoute.POST,
  "POST /rooms/{code}/questions/{question_id}/answer": answerRoute.POST,
};

/* ── A fake SQL transport ─────────────────────────────────────────────── */

const workspace = randomUUID();
const token = newApiToken(workspace, PEPPER);
const at = "2026-10-09T09:00:00.123456+00:00";
const PRIVATE_PARTICIPANT = randomUUID();
const room = { id: randomUUID(), code: "ABC234", name: "Workshop Q&A", status: "open", description: null,
  created_at: at, opened_at: at, closed_at: null };
const stats = [{ room_id: room.id, question_count: 12, waiting_count: 2, answered_count: 8, joined_total: 20, here_now: 3 }];
const option = (label: string, position: number, count: number, extra: Record<string, unknown> = {}) =>
  ({ id: randomUUID(), label, position, count, ...extra });
const quizOptions = [option("Mercury", 1, 9), option("Venus", 2, 3)];
// memberSurvey's shape (`surveys.ts`): what `room_report` returns and apiSurveyResults parses.
const surveys = {
  closedQuiz: { id: randomUUID(), kind: "choice", mode: "single", question: "Which planet is closest to the Sun?", status: "closed",
    resultsPublic: true, position: 1, respondents: 12, correctOptionId: quizOptions[0].id, options: quizOptions },
  livePoll: { id: randomUUID(), kind: "choice", mode: "multiple", question: "What do you use?", status: "live", resultsPublic: true,
    position: 2, respondents: 3, correctOptionId: null, options: [option("Email", 1, 2), option("Chat", 2, 3)] },
  liveRating: { id: randomUUID(), kind: "rating", mode: "single", question: "How useful was this?", status: "live", resultsPublic: false,
    position: 3, respondents: 2, average: 4.5, ratingMinLabel: "Not useful", ratingMaxLabel: null,
    options: Array.from({ length: 5 }, (_, index) => option(String(index + 1), index + 1, index > 2 ? 1 : 0, { score: index + 1 })) },
  draftRating: { id: randomUUID(), kind: "rating", mode: "single", question: "Rate the pace", status: "draft", resultsPublic: true,
    position: 4, respondents: 0, average: null, ratingMinLabel: null, ratingMaxLabel: null,
    options: Array.from({ length: 5 }, (_, index) => option(String(index + 1), index + 1, 0, { score: index + 1 })) },
  closedCloud: { id: randomUUID(), kind: "word_cloud", mode: null, question: "One word for today?", status: "closed", resultsPublic: true,
    position: 5, respondents: 3, options: [], words: [{ word: "Useful", count: 2 }, { word: "Clear", count: 1 }],
    submissions: [{ participantId: PRIVATE_PARTICIPANT, text: "Useful", status: "approved" }] },
};
// `question_feed` rows (host-api's feedRow), with the column the DTO must drop.
const feed = [
  { id: randomUUID(), body: "Where can we read more?", status: "answered", pinned: false, vote_count: 7, answer_body: "In the notes.",
    answered_at: at, created_at: at, display_name: "Alex", cursor: { bucket: 2 }, participant_id: PRIVATE_PARTICIPANT },
];
const questionRow = { id: feed[0].id, room_id: room.id, body: "HIDDEN-BODY", status: "approved", answer_body: null, answered_at: null };

function query(table: string) {
  const filters: Record<string, unknown> = {};
  const single = () => table === "api_tokens"
    ? { id: randomUUID(), workspace_id: workspace, hash: token.hash, scopes: ["rooms:read", "rooms:write"], revoked_at: null }
    : table === "workspaces" ? { clerk_org_id: "org_own" }
    : table === "rooms" && String(filters.code) === room.code ? room : null;
  const builder: Record<string, unknown> = {
    select: () => builder, in: () => builder, order: () => builder, limit: () => builder, or: () => builder, is: () => builder,
    update: () => builder,
    eq: (column: string, value: unknown) => { filters[column] = value; return builder; },
    maybeSingle: async () => ({ data: single(), error: null }),
    then: (resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) => Promise.resolve({
      data: table === "rooms" ? [room] : table === "room_stats" ? stats : [], error: null }).then(resolve, reject),
  };
  return builder;
}
function rpc(name: string, args: Record<string, unknown>) {
  switch (name) {
    case "question_feed": return feed;
    case "room_report": return { surveys: Object.values(surveys) };
    case "api_create_room": return room;
    case "api_create_survey": return { id: surveys.livePoll.id };
    case "close_room": return null;
    case "api_close_survey": return { id: surveys.closedQuiz.id };
    case "api_moderate_question": return { ...questionRow, status: args.p_action === "hide" ? "hidden" : "approved" };
    case "api_answer_question": return { ...questionRow, status: "answered", answer_body: args.p_answer ?? null,
      answered_at: args.p_answer ? at : null };
    case "api_open_room": return room;
    default: throw new Error(`unexpected rpc ${name}`);
  }
}
beforeEach(() => {
  vi.clearAllMocks();
  mock.from.mockImplementation(query);
  mock.rpc.mockImplementation(async (name: string, args: Record<string, unknown>) => ({ data: rpc(name, args), error: null }));
});

/** A body each POST endpoint accepts. */
const BODIES: Record<string, unknown> = {
  "POST /rooms": { name: "Quarterly all-hands" },
  "POST /rooms/{code}/surveys": { question: "Which topic next?", type: "poll", options: ["Planning", "Delivery"] },
  "POST /rooms/{code}/questions/{question_id}/moderate": { action: "approve" },
};
async function call(endpoint: string, init: { body?: string; headers?: Record<string, string>; query?: string } = {}) {
  const [method, path] = endpoint.split(" ");
  const url = `https://askone.org/api/v1${path.replace("{code}", room.code)}${init.query ?? ""}`;
  const request = new Request(url, { method, headers: { Authorization: `Bearer ${token.plaintext}`,
    ...(method === "POST" ? { "Content-Type": "application/json" } : {}), ...init.headers },
    ...(method === "POST" ? { body: init.body ?? JSON.stringify(BODIES[endpoint] ?? {}) } : {}) });
  const context: Context = { params: Promise.resolve({ code: room.code, surveyId: surveys.closedQuiz.id, questionId: feed[0].id }) };
  return HANDLERS[endpoint](request, context);
}

/* ── The tests ────────────────────────────────────────────────────────── */

describe("the REST reference lists exactly the endpoints the tree serves", () => {
  it("reads the real route files, each declaring the path it lives at", () => {
    expect(ROUTES.length).toBeGreaterThanOrEqual(8); // the walk found the real tree
    for (const route of ROUTES) {
      expect(route.path, route.file).not.toContain("unknown:");
      expect(route.code, route.file).toContain(`const ROUTE = "/api/v1${route.path}";`);
      expect(route.handlers.length, route.file).toBeGreaterThan(0);
      // Every other method is a 405, never a second handler hiding in a const.
      for (const alias of route.code.matchAll(/^export const (GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\b(.*)$/gm)) {
        expect(alias[2], `${route.file} ${alias[1]}`)
          .toMatch(/^ = \(request: Request\) => restCall\(request, ROUTE, null, \(\) => api(?:MethodNotAllowed|ReadOnlyMethod)\(/);
      }
    }
  });

  it("documents every method and path the tree serves, and nothing else", () => {
    expect(DOCUMENTED.length).toBeGreaterThanOrEqual(10); // the table was found
    expect([...DOCUMENTED].sort()).toEqual([...IN_TREE].sort());
    expect(new Set(DOCUMENTED).size).toBe(DOCUMENTED.length);
    expect(Object.keys(HANDLERS).sort()).toEqual([...IN_TREE].sort());
  });

  it("gives every endpoint its own section, in the table's order", () => {
    const detailed = headings(html).filter(([level, title]) => level === 3 && /^(GET|POST) \//.test(title)).map(([, title]) => title);
    expect(detailed).toEqual(DOCUMENTED);
  });

  it("names the base URL the routes live under", () => {
    expect(guide).toContain("The base URL is https://askone.org/api/v1");
    expect(guide).toContain("https://askone.org/api/mcp"); // the same host as the MCP server
    for (const endpoint of DOCUMENTED) expect(endpoint.split(" ")[1]).toMatch(/^\/rooms/);
  });

  it("lets a narrow column break a path only between its segments", () => {
    // The geometry is `Endpoint`'s comment in the page; this pins its call sites.
    const breaks = (endpoint: string) => endpoint.replace(/\//g, "/<wbr/>");
    for (const endpoint of DOCUMENTED) {
      expect(served).toContain(`<td><code>${breaks(endpoint)}</code></td>`);
      expect(served).toContain(`<h3>${breaks(endpoint)}</h3>`);
    }
  });

  it("offers the same operations as the MCP server, which is what the intro claims", () => {
    // `restCall` names each REST operation after the MCP tool that performs it.
    const tools = [...source("src/lib/mcp-server.ts").matchAll(/\{ name: "(\w+)", description: "/g)].map(match => match[1]);
    expect(ROUTES.flatMap(route => route.handlers.map(handler => handler.tool)).sort()).toEqual(tools.sort());
    expect(guide).toContain("The REST API offers the same host actions and reads to your own scripts and integrations, with an API token;");
    // REST lists questions in moderation order (sort=top by default); MCP's get_room_qa forces the FAQ order.
    expect(guide).toContain("waiting questions first, rather than in the MCP server's FAQ order.");
    expect(source("src/lib/mcp-server.ts")).toMatch(/apiRoomQa\([^)]*true\)/);
  });

  it("states the signed-in limit the admission check enforces: 60 per person, across every client", () => {
    // Every OAuth request first spends the per-user admission bucket, keyed on the user alone
    // (a client_id is free to mint), so a second client adds no capacity (L18 review 2).
    const auth = source("src/lib/mcp-auth.ts");
    expect(auth).toContain('JSON.stringify(["oauth-admission", identity.userId]), "mcp-oauth-admission", 60)');
    expect(guide).toContain("a signed-in person gets the same 60 per minute across every client they connect.");
  });

  it("has no endpoint that asks, votes, deletes, pins or bans, as 'What it cannot do' says", () => {
    for (const endpoint of IN_TREE) expect(endpoint).toMatch(/^(GET|POST) /);
    for (const route of ROUTES) expect(route.path).not.toMatch(/ask|vote|delete|pin|ban/);
    expect(guide).toContain("The REST API has the same limits.");
  });
});

describe("authentication is an API token, and only an API token", () => {
  it("reads with rooms:read and writes with rooms:write", () => {
    for (const route of ROUTES) for (const handler of route.handlers) {
      const body = route.code.slice(route.code.indexOf(`export function ${handler.method}`));
      expect(body, `${handler.method} ${route.path}`).toContain(handler.method === "GET"
        ? "requireApiToken(request, log.seen)" : "apiWriteRequest(request, log.seen)");
    }
    expect(source("src/lib/api-transport.ts")).toContain("requireApiWrite(principal);");
    expect(source("src/lib/api-tokens.ts")).toContain('if (!principal.scopes.includes("rooms:write")) throw new ApiError(403, "insufficient_scope"');
    expect(source("src/lib/api-tokens.ts")).toContain('if (!data.scopes.includes("rooms:read")) throw new ApiError(403, "insufficient_scope"');
    expect(guide).toContain("Every token has the rooms:read scope, which the GET endpoints need.");
    expect(guide).toContain("also has rooms:write, which the POST endpoints need");
  });

  it("refuses an OAuth access token and a browser session with the documented 401", async () => {
    for (const route of ROUTES) expect(route.code, route.file).not.toMatch(/mcp-auth|requireMcpPrincipal|session/);
    const jwt = "eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiJ1c2VyXzEifQ.c2lnbmF0dXJl";
    for (const headers of [{ Authorization: `Bearer ${jwt}` }, { Cookie: "__session=browser" }] as Record<string, string>[]) {
      const response = await roomsRoute.GET(new Request("https://askone.org/api/v1/rooms", { headers }));
      expect(response.status).toBe(401);
      expect(response.headers.get("WWW-Authenticate")).toBe("Bearer");
      // The body is exactly the error sample the page shows.
      const shown = html.match(/<pre><code>(\{&quot;error&quot;[\s\S]*?)<\/code><\/pre>/);
      expect(await response.json()).toEqual(JSON.parse(decode(shown![1])));
    }
    expect(source("src/lib/api-token-crypto.ts")).toContain("/^Bearer ask_(");
    expect(guide).toContain("API tokens start with ask_");
    expect(guide).toContain("The REST API accepts API tokens only: signing in with OAuth connects the MCP server and is refused here");
  });

  it("sends a read-only token's POST away with 403 insufficient_scope", async () => {
    mock.from.mockImplementation((table: string) => {
      const builder = query(table);
      if (table === "api_tokens") builder.maybeSingle = async () => ({ data: { id: randomUUID(), workspace_id: workspace,
        hash: token.hash, scopes: ["rooms:read"], revoked_at: null }, error: null });
      return builder;
    });
    for (const endpoint of DOCUMENTED.filter(endpoint => endpoint.startsWith("POST"))) {
      const response = await call(endpoint);
      expect(response.status, endpoint).toBe(403);
      expect((await response.json()).error.code).toBe("insufficient_scope");
    }
    expect(guide).toContain("gets 403 insufficient_scope from a POST");
  });
});

describe("each endpoint returns what its section says", () => {
  it.each(Object.keys(HANDLERS))("%s", async endpoint => {
    const response = await call(endpoint);
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toContain("application/json");
    const body = await response.json() as Record<string, unknown>;
    const documented = documentedReturns(endpoint);
    expect(Object.keys(body).sort()).toEqual(Object.keys(documented).sort());
    for (const [key, nested] of Object.entries(documented)) {
      if (nested) expect(Object.keys(body[key] as object).sort(), `${endpoint} ${key}`).toEqual(Object.keys(nested).sort());
    }
  });

  it("shows a room with exactly the fields a room has", async () => {
    const body = await (await call("GET /rooms")).json();
    expect(keyPaths(sample("GET /rooms")).sort()).toEqual(keyPaths(body.rooms[0]).sort());
    // `active` is the view's five-minute window, which the page states.
    expect(source("supabase/migrations/20260919200000_temporary_bans_answered_queue.sql"))
      .toContain("p.last_seen_at > now() - interval '5 minutes') as here_now");
    expect(source("src/lib/host-api.ts")).toContain("active: stats?.here_now ?? 0");
    expect(guide).toContain("active those active in the last five minutes");
  });

  it("shows a question with exactly the fields a question has, and no participant identity", async () => {
    const response = await call("GET /rooms/{code}");
    const raw = await response.text();
    const body = JSON.parse(raw);
    expect(keyPaths(sample("GET /rooms/{code}")).sort()).toEqual(keyPaths(body.questions[0]).sort());
    expect(raw).not.toContain(PRIVATE_PARTICIPANT);
    expect(guide).toContain("No participant ID, and nothing about who voted, is returned.");
  });

  it("never returns a hidden question, because the feed it reads excludes them", () => {
    // host-api asks for the moderator feed without a view, which is every non-hidden row.
    const HOST_API = source("src/lib/host-api.ts");
    expect(HOST_API).toContain('p_room_id: room.id, p_moderator: true, p_sort: sort, p_limit: options.limit,');
    expect(HOST_API).not.toMatch(/p_view:/);
    const latest = readdirSync("supabase/migrations").filter(file => readFileSync(join("supabase/migrations", file), "utf8")
      .includes("create or replace function public.question_feed(")).sort().at(-1)!;
    const feedSql = source(`supabase/migrations/${latest}`);
    const unfiltered = "else q.status in ('approved','answered') or (q.status='pending' and (p_moderator or q.participant_id=p_participant_id)) end)";
    expect(feedSql.split(unfiltered)).toHaveLength(3); // both sort branches
    expect(guide).toContain("Hidden questions are never returned.");
  });

  it("shows a survey with exactly the fields a closed quiz has, and the kind-specific fields the page names", async () => {
    const response = await call("GET /rooms/{code}/surveys");
    const raw = await response.text();
    const body = JSON.parse(raw) as { surveys: Record<string, unknown>[] };
    const byId = (id: string) => body.surveys.find(survey => survey.id === id)!;
    expect(keyPaths(sample("GET /rooms/{code}/surveys")).sort()).toEqual(keyPaths(byId(surveys.closedQuiz.id)).sort());
    // A live choice has no key; a closed poll's key would be null.
    expect(byId(surveys.livePoll.id)).not.toHaveProperty("correct_option_id");
    // Rating: score per option, average, end labels.
    expect(byId(surveys.liveRating.id)).toMatchObject({ mode: "single", average: 4.5, min_label: "Not useful", max_label: null });
    expect((byId(surveys.liveRating.id).options as object[])[0]).toHaveProperty("score", 1);
    // Word cloud: no mode, no options, words with counts, and never a submission.
    expect(byId(surveys.closedCloud.id)).toMatchObject({ mode: null, options: [], words: [{ word: "Useful", count: 2 }, { word: "Clear", count: 1 }] });
    expect(raw).not.toContain(PRIVATE_PARTICIPANT);
    // A draft has no results.
    expect(byId(surveys.draftRating.id)).toMatchObject({ respondents: null, average: null });
    expect((byId(surveys.draftRating.id).options as { count: unknown }[]).every(entry => entry.count === null)).toBe(true);
    for (const named of ["correct_option_id", "score", "average", "min_label", "max_label", "words", "results_public", "respondents"]) {
      expect(guide).toContain(named);
    }
    expect(guide).toContain("Individual answers and who gave them are never returned.");
  });
});

describe("the documented limits and defaults are the ones the schemas enforce", () => {
  it("pages: limit 1 to 100, default 50; top or recent, default top", () => {
    expect(apiPageInput.parse({})).toEqual({ limit: 50 });
    for (const limit of ["1", "100"]) expect(apiPageInput.safeParse({ limit }).success).toBe(true);
    for (const limit of ["0", "101", "2.5"]) expect(apiPageInput.safeParse({ limit }).success).toBe(false);
    expect(apiPageInput.safeParse({ page: "2" }).success).toBe(false); // unknown parameters are refused
    expect(guide).toContain("limit sets the page size, from 1 to 100, default 50");
    expect(source("src/lib/host-api.ts")).toContain('apiPageInput.extend({ sort: z.enum(["top", "recent"]).default("top") })');
    expect(guide).toContain("top (default): waiting questions first, then approved, then answered");
    expect(guide).toContain("recent: newest first");
  });

  it("rejects an unknown query parameter, and any on the survey read", async () => {
    for (const [endpoint, query] of [["GET /rooms", "?page=2"], ["GET /rooms/{code}", "?view=hidden"], ["GET /rooms/{code}/surveys", "?limit=10"]]) {
      const response = await call(endpoint, { query });
      expect(response.status, endpoint).toBe(400);
      expect((await response.json()).error.code).toBe("invalid_request");
    }
    expect(guide).toContain("A GET endpoint takes only the query parameters listed for it, and refuses any other.");
    expect(guide).toContain("It takes no query parameters.");
  });

  it("rooms: name, description, moderation and open", () => {
    const ok = (value: object) => apiCreateRoomInput.safeParse({ name: "Room", ...value }).success;
    expect(ok({ name: "x".repeat(MAX_ROOM_NAME) })).toBe(true);
    expect(ok({ name: "x".repeat(MAX_ROOM_NAME + 1) })).toBe(false);
    expect(ok({ name: " " })).toBe(false);
    expect(ok({ description: "x".repeat(MAX_ROOM_DESCRIPTION) })).toBe(true);
    expect(ok({ description: "x".repeat(MAX_ROOM_DESCRIPTION + 1) })).toBe(false);
    expect(apiCreateRoomInput.parse({ name: "Room", description: "  " }).description).toBeNull(); // blank means none
    expect(apiCreateRoomInput.parse({ name: "Room" })).toMatchObject({ moderation: "ai", open: true });
    expect(ok({ moderation: "human" }) && ok({ moderation: "none" }) && !ok({ moderation: "manual" })).toBe(true);
    expect(ok({ request_id: "not-a-uuid" })).toBe(false);
    expect(ok({ color: "red" })).toBe(false); // only the documented fields
    expect(guide).toContain(`name (string, required): 1 to ${MAX_ROOM_NAME} characters`);
    expect(guide).toContain(`description (string, optional): up to ${n(MAX_ROOM_DESCRIPTION)} characters`);
    expect(guide).toContain("ai (default)");
    expect(guide).toContain("open (boolean, default true)");
    expect(guide).toContain("request_id (UUID, optional)");
  });

  it("rooms: the prepared-room cap the request passes to SQL", () => {
    expect(source("src/lib/host-api.ts")).toContain("p_prepared_limit: MAX_PREPARED_ROOMS");
    expect(guide).toContain(`when it already has ${MAX_PREPARED_ROOMS} prepared rooms`);
  });

  it("surveys: every field's bound and default", () => {
    const parse = (value: object) => apiCreateSurveyInput.safeParse({ question: "Q?", type: "poll", options: ["A", "B"], ...value });
    expect(parse({ question: "x".repeat(MAX_SURVEY_QUESTION) }).success).toBe(true);
    expect(parse({ question: "x".repeat(MAX_SURVEY_QUESTION + 1) }).success).toBe(false);
    const options = (count: number) => Array.from({ length: count }, (_, index) => `Option ${index}`);
    expect(parse({ options: options(MAX_SURVEY_OPTIONS) }).success).toBe(true);
    expect(parse({ options: options(MAX_SURVEY_OPTIONS + 1) }).success).toBe(false);
    expect(parse({ options: ["x".repeat(MAX_SURVEY_OPTION + 1), "B"] }).success).toBe(false);
    const draft = (value: object) => apiSurveyInput(apiCreateSurveyInput.parse({ question: "Q?", type: "poll", options: ["A", "B"], ...value }));
    expect(() => draft({ options: options(MIN_SURVEY_OPTIONS - 1) })).toThrow();
    expect(() => draft({ options: ["A", "A"] })).toThrow(); // different options
    expect(() => draft({ options: undefined })).toThrow(); // required for a poll
    expect(() => draft({ type: "quiz" })).toThrow(); // correct_option required for a quiz
    expect(draft({ type: "quiz", correct_option: 1 })).toMatchObject({ kind: "choice", mode: "single", correctOption: 1 });
    expect(draft({})).toMatchObject({ mode: "single", resultsPublic: true }); // allow_multiple false, show_results true
    expect(draft({ allow_multiple: true })).toMatchObject({ mode: "multiple" });
    expect(draft({ type: "rating", options: undefined })).toMatchObject({ kind: "rating", range: 5 });
    expect(parse({ type: "rating", scale: 10 }).success && !parse({ type: "rating", scale: 7 }).success).toBe(true);
    expect(parse({ low_label: "x".repeat(MAX_SURVEY_OPTION + 1) }).success).toBe(false);
    expect(apiCreateSurveyInput.parse({ question: "Q?", type: "word_cloud" }).launch).toBe(true);
    expect(parse({ room_title: "Ignored" }).success).toBe(true);
    expect(guide).toContain(`question (string, required): 1 to ${MAX_SURVEY_QUESTION} characters`);
    expect(guide).toContain(`${MIN_SURVEY_OPTIONS} to ${MAX_SURVEY_OPTIONS} different options of 1 to ${MAX_SURVEY_OPTION} characters each`);
    expect(guide).toContain("allow_multiple (boolean, poll only, default false)");
    expect(guide).toContain("correct_option (integer, quiz only and required for a quiz)");
    expect(guide).toContain("scale (rating only): 5 or 10 points, default 5");
    expect(guide).toContain(`up to ${MAX_SURVEY_OPTION} characters each`);
    expect(guide).toContain("show_results (boolean, default true)");
    expect(guide).toContain("launch (boolean, default true)");
    expect(guide).toContain("room_title is also accepted");
  });

  it("surveys: the per-room cap is the SQL's", () => {
    const latest = readdirSync("supabase/migrations").filter(file => readFileSync(join("supabase/migrations", file), "utf8")
      .includes("create or replace function public.create_survey(")).sort().at(-1)!;
    expect(source(`supabase/migrations/${latest}`)).toContain(`if v_count >= ${MAX_SURVEYS_PER_ROOM} then raise exception 'survey_limit_reached'`);
    expect(guide).toContain(`when the room already has ${MAX_SURVEYS_PER_ROOM} surveys, drafts included`);
  });

  it("close a survey, moderate and answer: their bodies", () => {
    expect(apiCloseSurveyInput.safeParse({}).success && apiCloseSurveyInput.safeParse({ show_results: false }).success).toBe(true);
    expect(apiModerateQuestionInput.safeParse({ action: "approve" }).success && apiModerateQuestionInput.safeParse({ action: "hide" }).success).toBe(true);
    expect(apiModerateQuestionInput.safeParse({ action: "pin" }).success).toBe(false);
    expect(apiAnswerQuestionInput.safeParse({ answer: "x".repeat(MAX_QUESTION_ANSWER) }).success).toBe(true);
    expect(apiAnswerQuestionInput.safeParse({ answer: "x".repeat(MAX_QUESTION_ANSWER + 1) }).success).toBe(false);
    expect(apiAnswerQuestionInput.parse({ answer: "   " }).answer).toBeNull(); // blank behaves like none
    expect(guide).toContain(`a written answer of up to ${n(MAX_QUESTION_ANSWER)} characters`);
    expect(guide).toContain("Without it, or with blank text, any written answer already saved is kept.");
  });

  it("room codes: six characters, any letter case", () => {
    expect(apiCode.safeParse("abc234").success && apiCode.safeParse("ABC234").success).toBe(true);
    expect(apiCode.safeParse("ABC23").success || apiCode.safeParse("ABC2345").success).toBe(false);
    expect(source("src/lib/host-api.ts")).toContain('.eq("code", parsed.data.toUpperCase())');
    expect(guide).toContain("is a room's six-character code, in any letter case");
  });

  it("writes: JSON only, 16,384 bytes, no query string", async () => {
    const TRANSPORT = source("src/lib/api-transport.ts");
    expect(TRANSPORT).toContain("if (size > 16_384)");
    expect(TRANSPORT).toContain('!== "application/json"');
    expect(guide).toContain("up to 16,384 bytes");
    expect(guide).toContain("The body is larger than 16,384 bytes.");
    for (const [init, status] of [
      [{ body: "x".repeat(16_385) }, 413], [{ headers: { "Content-Type": "text/plain" } }, 415],
      [{ query: "?limit=1" }, 400], [{ body: "{" }, 400], [{ headers: { Origin: "https://elsewhere.example" } }, 403],
    ] as const) {
      expect((await call("POST /rooms/{code}/close", init)).status, JSON.stringify(init)).toBe(status);
    }
  });

  it("the rate limit: 60 a minute per token, shared with the MCP server", () => {
    expect(source("src/lib/api-tokens.ts")).toContain('rateLimit(data.workspace_id, data.id, "host-api", 60)');
    expect(source("supabase/migrations/20260915195736_secure_live_qa.sql")).toContain("v_row.window_start + interval '60 seconds'");
    // The MCP server's token path is the same function, so the same bucket.
    expect(source("src/lib/mcp-auth.ts")).toContain("return requireApiToken(request, seen);");
    expect(source("src/lib/api-contract.ts")).toContain('"Retry-After": String(failure.retryAfter)');
    expect(guide).toContain("Each token can make 60 requests per minute, reads and writes together, shared with any MCP use of the same token.");
  });
});

describe("the error list is the set of errors the REST path can return", () => {
  const errors = html.slice(html.indexOf("<h3>Errors</h3>"), html.indexOf("<h2>REST API: reading</h2>"));
  const documented = [...errors.matchAll(/<li><code>(\d{3} \w+)<\/code>:/g)].map(match => match[1]);
  it("found the list", () => expect(documented.length).toBeGreaterThanOrEqual(15));

  it("matches what the code throws, in both directions", () => {
    const thrown = (code: string) => [...code.matchAll(/new ApiError\((\d{3}), "(\w+)"/g)].map(match => `${match[1]} ${match[2]}`);
    const TOKENS = source("src/lib/api-tokens.ts");
    const HOST_API = source("src/lib/host-api.ts");
    // Only the two functions a REST request runs; minting and revoking are the console's.
    const bearer = TOKENS.slice(TOKENS.indexOf("export function requireApiWrite"), TOKENS.indexOf("export async function listApiTokens"))
      + TOKENS.slice(TOKENS.indexOf("export async function requireApiToken"));
    const conflicts = HOST_API.match(/for \(const code of \[([\s\S]*?)\]\)/)![1].match(/"(\w+)"/g)!.map(code => `409 ${code.slice(1, -1)}`);
    // `survey_not_draft` is mapped but unreachable here: create launches only a
    // draft, under the room lock it took first (`api_create_survey`).
    expect(conflicts).toContain("409 survey_not_draft");
    expect(source("src/lib/api-contract.ts")).toContain('apiJson({ error: { code: "method_not_allowed", message } }, 405');
    const derived = new Set([
      ...thrown(source("src/lib/api-contract.ts")), ...thrown(source("src/lib/api-transport.ts")), ...thrown(HOST_API), ...thrown(bearer),
      ...ROUTES.flatMap(route => thrown(route.code)), ...conflicts.filter(code => code !== "409 survey_not_draft"), "405 method_not_allowed",
    ]);
    expect(derived.size).toBeGreaterThanOrEqual(15); // the scan found the real list
    expect([...documented].sort()).toEqual([...derived].sort());
  });

  it("names each conflict on the endpoint that can return it", () => {
    // By hand from the SQL each endpoint calls (`20261006072323_l8_host_api_writes.sql`,
    // `20261006080002_l8_host_api_lifecycle.sql` and the console functions they wrap).
    const CONFLICTS: Record<string, string[]> = {
      "POST /rooms": ["room_limit_reached", "prepared_room_limit_reached", "request_conflict"],
      "POST /rooms/{code}/open": ["room_limit_reached"],
      "POST /rooms/{code}/close": ["room_not_open"],
      "POST /rooms/{code}/surveys": ["room_not_open", "survey_limit_reached"],
      "POST /rooms/{code}/surveys/{survey_id}/close": ["survey_not_live"],
      "POST /rooms/{code}/questions/{question_id}/moderate": ["question_not_moderatable"],
      "POST /rooms/{code}/questions/{question_id}/answer": ["question_not_commentable", "question_not_moderatable"],
    };
    for (const [endpoint, codes] of Object.entries(CONFLICTS)) {
      const named = [...text(endpointSection(endpoint)).matchAll(/409 (\w+)/g)].map(match => match[1]);
      expect(named.sort(), endpoint).toEqual([...codes].sort());
    }
    const tabled = documented.filter(row => row.startsWith("409 ")).map(row => row.slice(4));
    expect([...new Set(Object.values(CONFLICTS).flat())].sort()).toEqual(tabled.sort());
  });

  it("maps a database refusal to the documented status", async () => {
    mock.rpc.mockImplementation(async (name: string, args: Record<string, unknown>) => name === "close_room"
      ? { data: null, error: { message: "room_not_open" } } : { data: rpc(name, args), error: null });
    const response = await call("POST /rooms/{code}/close");
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: { code: "room_not_open", message: "This room is not open." } });
  });
});

describe("the examples run against the documented endpoints", () => {
  const blocks = [...html.matchAll(/<pre><code>([\s\S]*?)<\/code><\/pre>/g)].map(match => decode(match[1]));

  it("reads the ten newest rooms", async () => {
    const read = blocks.find(block => block.startsWith('curl "https://askone.org/api/v1/rooms?'))!;
    expect(read).toContain('-H "Authorization: Bearer $ASKONE_API_TOKEN"');
    const url = new URL(read.match(/"(https:[^"]+)"/)![1]);
    expect(DOCUMENTED).toContain(`GET ${url.pathname.replace("/api/v1", "")}`);
    expect(apiPageInput.parse(Object.fromEntries(url.searchParams))).toEqual({ limit: 10 });
    expect((await call("GET /rooms", { query: url.search })).status).toBe(200);
  });

  it("creates a room with a body the endpoint accepts", async () => {
    const write = blocks.find(block => block.startsWith("curl https://askone.org/api/v1/rooms \\"))!;
    expect(write).toContain('-H "Authorization: Bearer $ASKONE_API_TOKEN"');
    expect(write).toContain('-H "Content-Type: application/json"');
    const body = write.match(/-d '([^']+)'/)![1];
    expect(apiCreateRoomInput.parse(JSON.parse(body))).toMatchObject({ moderation: "ai", open: true });
    const response = await call("POST /rooms", { body });
    expect(response.status).toBe(200);
    expect((await response.json()).request_id).toBe(JSON.parse(body).request_id);
  });

  it("reuses the token variable the page tells the reader to set", () => {
    expect(guide).toContain("export ASKONE_API_TOKEN");
    expect(links(html)).toContain("/docs/open-a-room");
    expect(normalise(guide)).toContain("Last updated 9 October 2026");
  });
});
