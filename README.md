# AskOne: source for AI-native PM with Claude

[AskOne](https://askone.org) is live Q&A for talks, webinars and cohort sessions. A host opens a room, the audience joins from their phones without an account, asks questions and votes, and the host moderates what reaches the screen.

This repository is a snapshot of AskOne's source code, prepared for the course [AI-native PM with Claude](https://productfaculty.com/courses/ai-native-pm-with-claude/). Apart from a one-page product overview in `AGENTS.md`, the product documentation is left out on purpose. You'll find out how the product works the way a PM joining a team often has to: by asking Claude to read the code with you.

## What's here

- The whole application: pages, server logic, API, integrations, and the database schema as migrations.
- The tests, which state many of the product's rules more precisely than any document would.
- The design system in `design/`.
- No credentials, no deployment setup and no release history. It's a snapshot, so it won't track what's live on askone.org.

## Do I need to run it?

No. The course works by reading the code with Claude. You can use the live product at [askone.org](https://askone.org) with a free account to see what the code does.

If you want to check that the code compiles and the unit tests pass, you need Node 22:

```
npm ci
npm run typecheck
npx vitest run tests/unit
```

These need no accounts or keys. Running the app itself takes your own Supabase project, Clerk instance and OpenRouter key; `.env.example` lists the variables.

## Stack

Next.js 16 (App Router, TypeScript) · Supabase Postgres · Clerk (users, organizations, billing) · Tailwind with the kit in `design/` · OpenRouter for AI moderation · Netlify · Vitest and Playwright.

## Repository map

| Path | What's in it |
|---|---|
| `src/app/` | Routes: pages, Server Actions, and the API under `api/` |
| `src/lib/` | Server logic: data access, authorization, moderation, integrations |
| `src/components/` | React components; `screens/` holds whole screens, `kit/` the building blocks |
| `design/` | Design tokens, the component kit and static artboards |
| `supabase/migrations/` | The database schema, one change per file, oldest first |
| `tests/` | Unit, integration, browser, visual and live-model tests |
| `chatgpt-plugin/`, `evals/` | The ChatGPT plugin package and its evaluation cases |
| `netlify/`, `scripts/`, `.github/` | Hosting edge functions, test tools, CI |
| `.claude/skills/` | Clerk's and Supabase's own agent skills, vendored |
| `AGENTS.md` | Instructions for Claude Code and other coding agents |

## License

[PolyForm Noncommercial 1.0.0](LICENSE.md). You may read, run and change this code for learning, research and other noncommercial purposes. Commercial use is not permitted.

The skills in `.claude/skills/` come from [Clerk](https://github.com/clerk/skills) and [Supabase](https://github.com/supabase/agent-skills) under the MIT license and keep it.
