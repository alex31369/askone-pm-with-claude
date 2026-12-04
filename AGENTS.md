# AGENTS.md

Instructions for coding agents in this repository. Claude Code reads this file when the project has no `CLAUDE.md`, and Codex reads it natively. If you add a `CLAUDE.md`, put the line `@AGENTS.md` in it so this file still loads.

## What this repository is

The source code of AskOne, a live Q&A product, as a snapshot taken for a course. There is no product documentation on purpose: how the product behaves is whatever the code says. When you answer a question about behaviour:

- Say which file (and line, where it helps) you read it from.
- Say plainly when something is inferred rather than read, or when you didn't find it.
- A comment that records a decision with a date (for example *owner, `2026-09-21`*) is the closest thing here to a design record; quote it when it answers the question.
- Tests state rules too. A test name in `tests/unit/` is often the clearest statement of a rule.

There are no credentials in this copy. Don't start the app, apply migrations or run the browser suites: they need a Supabase project, a Clerk instance and an OpenRouter key. The typecheck and unit tests run without any of them.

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
