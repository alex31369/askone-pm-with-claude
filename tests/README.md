# tests/

| Directory | Purpose |
|---|---|
| `unit/` | Pure rules, crypto, validation, DTOs, formatting, rendered composition and mocked adapter tests |
| `integration/` | Hosted development Postgres: isolation, invariants, retries, races and catalog/RLS checks |
| `e2e/` | Public browser journeys; `*.auth.spec.ts` adds real Clerk development sessions |
| `live/` | Paid real-provider moderation evaluation, outside the gate |
| `visual/` | Bounded release set plus legacy capture/sweep and Clerk diagnostics |
| `smoke/` | Write-free deployed edge-limit probe |

`npm run gate` runs typecheck, unit/integration, public e2e and authenticated e2e. The unit tests need no services; integration tests skip without `.env`; the browser suites need a development Supabase project, a Clerk development instance and test accounts.

## Environment and cleanup

Use only development services and dedicated test accounts. Fixtures create and delete their own workspaces; auth and visual suites reset shared accounts and must run separately. Let the harness configure its build and server, and check for a stale listener on the port before believing a reused server. Integration suites need the migrations applied, not a fresh schema bootstrap.

Public-key denial first proves gateway admission. A configured wrong key fails; absent optional keys skip loudly. The service-key catalog suite runs independently. [Legacy grant exceptions](integration/support/legacy-public-grants.ts) are literal debt, not permission to add grants.

## Checks that must wait for a real event

Wait for the actual `/participate` mutation before reloading; optimistic pixels and cookie bootstrap are separate. For Clerk code entry, wait for `prepare_first_factor`. Layout claims need geometry in one layout reading, not just visible DOM text; a green capture does not establish appearance.
