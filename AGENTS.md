# AGENTS.md

Instructions for coding agents in this repository. Claude Code reads this file when the project has no `CLAUDE.md`, and Codex reads it natively. If you add a `CLAUDE.md`, put the line `@AGENTS.md` in it so this file still loads.

## What this repository is

The source code of AskOne, a live Q&A product, as a snapshot taken for a course. Beyond the overview in *The product* below, there is no product documentation on purpose: how the product behaves is whatever the code says. When you answer a question about behaviour:

- Say which file (and line, where it helps) you read it from.
- Say plainly when something is inferred rather than read, or when you didn't find it.
- A comment that records a decision with a date (for example *owner, `2026-09-21`*) is the closest thing here to a design record; quote it when it answers the question.
- Tests state rules too. A test name in `tests/unit/` is often the clearest statement of a rule.

There are no credentials in this copy. Don't start the app, apply migrations or run the browser suites: they need a Supabase project, a Clerk instance and an OpenRouter key. The typecheck and unit tests run without any of them.

## The product

**AskOne** is live Q&A for talks, webinars and cohort sessions, live at [askone.org](https://askone.org). A host opens a room and gets a six-character join code. The audience opens `askone.org/r/<code>` on their phones, with no account, asks questions and upvotes. The host and moderators approve, hide, pin and mark answered; the room updates live, and a projector view shows the top questions.

### Market segments

- **Solo educators and creators** running cohorts, webinars and workshops. The first customer. They get an organization of one and never have to know the word.
- **Small teams** running all-hands, community calls and conference tracks: shared rooms, moderators, the paid plan.
- **The audience**: anyone with a phone and a code. Never signs up and never pays, but the product works only if asking takes them seconds.

### Jobs to be done

- *When I'm presenting, I want questions collected and ranked without watching a chat, so I answer the ones that matter in the time I have.*
- *When a question is off-topic or hostile, I want it never to reach the screen.*
- *When I have a question, I want to ask in five seconds from my phone and see whether others want it too.*
- *When the session ends, I want the questions turned into a FAQ draft without doing it myself.*

### Key features and benefits

| Feature | Benefit |
|---|---|
| A room with a join code and a QR; no account for the audience | People ask from their phones within seconds of seeing the code |
| Upvotes and a ranked list | The host answers what the room wants, not the loudest message in a chat |
| Moderation per room: none, AI or human; approve, hide, pin, mark answered, comment, ban | Nothing reaches the screen the host would not show |
| Projector view | The top questions on the wall behind the speaker, updating live |
| Surveys: choice polls, rating scales, word clouds and quizzes | One tool for the whole session instead of Q&A plus a polling app |
| Closing keeps the Q&A readable and exportable, with a counts report | Nothing is lost when the session ends |
| Organizations with Admin and Moderator roles | A team runs a session together |
| A REST API and an MCP server | The host's own agent can run rooms and draft the FAQ |
| Plans: **Free**, 1 open room and 100 participants per room; **Premium**, 10 open rooms, 1,000 participants and the organization's logo in place of AskOne's *Create your own room — free* line | Free covers a solo host's sessions; a team pays for capacity and branding, never for moderation |

### AI moderation

- Every organization room runs one of three modes, chosen when it is created and changeable later: **No moderation**, **AI moderation** or **Human moderation**. AI is the default (owner, `2026-09-21`) because it is the only one that protects a room without anyone watching it.
- The AI hides abuse, vulgarity, harassment, spam and noise. **It never judges whether a question is on topic**: in a room ranked by votes an off-topic question sinks by itself, while a wrongly hidden one is gone and its asker concludes the host silenced them. Off-topic questions are left to the votes and to human moderators.
- When the AI is not confident, or the model cannot be reached, the question waits for a person. The protection never silently disappears.
- Display names are screened in every room, whatever its mode (owner, `2026-09-21`): a name reaches the wall even when a person approved the question under it.
- It is on every plan. Premium raises only the daily allowance, 1,000 classifications per organization on Free and 10,000 on Premium, and no screen shows either number.
- The model is reached through OpenRouter. A prompt has no compiler: `npm run moderation:live` runs labelled questions against the real model and is the only check that a wording change works.

### Surfaces

| Surface | Who uses it | How they are identified | Code |
|---|---|---|---|
| Host console, `/rooms` | Hosts and moderators | Clerk sign-in, inside an organization | `src/app/rooms/` |
| Room page, `/r/<code>` | The audience | An anonymous cookie; no account | `src/app/r/` |
| Projector, `/r/<code>/projector` | The wall behind the speaker | Nobody: it is public | `src/app/r/[code]/projector/` |
| Zoom app | A host inside a meeting, before any account exists | A keyed hash of the Zoom user id | `src/app/embed/zoom/` |
| Google Meet add-on | The same, in Meet | Sign in with Google | `src/app/embed/meet/` |
| Google Slides add-on | A presenter, from the deck | Google's signed tokens on every call | `src/app/api/slides/` |
| ChatGPT plugin, `/api/chatgpt/mcp` | Anyone in ChatGPT; no sign-in | OpenAI's anonymized user id, accepted only from OpenAI's servers | `src/app/api/chatgpt/`, `chatgpt-plugin/` |
| Host MCP server, `/api/mcp` | An organization's own agent, such as Claude | Clerk OAuth as an admin of the organization, or an API token | `src/app/api/mcp/` |
| REST API, `/api/v1` | Scripts and integrations | An organization API token | `src/app/api/v1/` |

The Zoom, Meet, Slides and ChatGPT surfaces create anonymous rooms: Free limits, always AI moderation, closed 48 hours after they open and deleted seven days after they close, unless the host signs up and keeps them in an organization.

## Stack

- **Next.js 16**, App Router, TypeScript. `src/proxy.ts` is what older Next versions called middleware. This Next is newer than most training data; `node_modules/next/dist/docs/` is the reference once dependencies are installed.
- **Supabase Postgres**, reached only from the server.
- **Clerk** for users, organizations, roles and billing.
- **Tailwind** and the component kit in `design/`; icons from `lucide-react`.
- **OpenRouter** for AI moderation.
- **Netlify** hosting, with edge functions in `netlify/`.
- **Vitest** and **Playwright** for tests.

## Where things are

| Path | What's in it |
|---|---|
| `src/app/` | Routes. Pages, Server Actions (`actions.ts` and the `*-actions.ts` files), and API routes under `api/` |
| `src/lib/` | Server logic: data access, authorization, moderation, integrations, formatting |
| `src/components/` | React components. `screens/` composes whole screens from `kit/` |
| `design/` | `tokens.css`, `kit.css`, the design README and static artboards |
| `supabase/migrations/` | The schema, one change per file, oldest first. The current schema is all of them applied in order |
| `src/lib/database.types.ts` | Types generated from the schema |
| `tests/` | `unit/`, `integration/` (database), `e2e/` (browser), `visual/`, `live/` (real moderation model), `smoke/` |
| `chatgpt-plugin/`, `evals/` | The ChatGPT plugin package and its evaluation cases |
| `.claude/skills/` | Clerk's and Supabase's own agent skills, vendored. Prefer them to memory of either API |

## Documentation

Detailed documentation belongs in `docs/`, one file per topic, each linked from this table. **Only `docs/contracts/` is in this snapshot** (the invoice service's API contract). The other files below do not exist yet: writing them from the code is part of the course. When you write one, put it at its path here, and don't cite a file from this table as a source until it exists.

| File | What it covers |
|---|---|
| `docs/architecture.md` | How the parts fit: request paths, the credentials and what each may do, realtime updates, rate limits |
| `docs/permissions.md` | Roles, permissions, and where each is checked |
| `docs/flows.md` | Journeys with side effects: opening, closing and keeping a room, surveys, email |
| `docs/api.md` | The REST API and both MCP servers: every tool, its scope and its errors |
| `docs/integrations.md` | Clerk, Supabase, Netlify, Zoom, Google, OpenAI and OpenRouter: what is configured where |
| `docs/variables.md` | Every environment variable: what it does and who sets it |
| `docs/TESTS.md` | What the tests cover and which command runs which suite |
| `docs/BACKLOG.md` | Deferred work, each item with the reason it waits |

## How the code is built

- **The server is the only database client.** `src/lib/db.ts` holds the one Supabase client and the secret key; no browser ever gets a key. Row-level security is on with no policies, so access control lives in application code (start at `src/lib/authz.ts`) and in the SQL functions the migrations define.
- **Schema changes are new migration files.** An applied migration is never edited.
- **Every environment variable** has a placeholder in `.env.example` and a line in `src/lib/env-schema.ts`, which refuses a missing value.
- **Comments explain why**, often with the date of the decision and who made it. Keep that habit when you change code.

## Commands

| Command | What it does | Needs |
|---|---|---|
| `npm ci` | Install dependencies | Node 22 |
| `npm run typecheck` | TypeScript check | nothing |
| `npx vitest run tests/unit` | Unit tests | nothing |
| `npm test` | Unit and integration tests; integration skips without `.env` | a database for integration |
| `npm run e2e`, `npm run e2e:auth` | Browser tests | Supabase, Clerk test accounts |
| `npm run moderation:live` | The moderation prompt against the real model | an OpenRouter key; costs money |
| `npm run dev` | The app on localhost | every service in `.env.example` |
