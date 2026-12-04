-- MCP and API usage log (owner, 2026-10-07): "a small analytics table where we
-- log MCP calls for each method with basic user identifier and call source ...
-- Ensure all cases are covered ... This is only for analytics later."
--
-- One row per request that reaches a handler on the three agent surfaces:
--   host_mcp     /api/mcp            (API token or Clerk OAuth)
--   chatgpt_mcp  /api/chatgpt/mcp    (the anonymous ChatGPT plugin)
--   rest_api     /api/v1/**          (API token; the open-source askone-mcp
--                                     package reaches us here)
-- Refused requests are rows too (401/403/404/405/415/429, malformed JSON-RPC,
-- unknown method or tool, batches), with whatever identity was known when the
-- request was refused. The application writes the row after the response has
-- been sent (src/lib/mcp-call-log.ts, Next's after()), so logging can neither
-- slow nor change a reply, and a failed write is counted and dropped.
--
-- What a row never holds: tool arguments, room or question content, IP
-- addresses, tokens, emails or names, ChatGPT's openai/subject. `actor` is the
-- countable caller: an API token's row id, or a keyed HMAC (API_TOKEN_PEPPER,
-- its own purpose label) of the OAuth user id or of the ChatGPT user's uid,
-- deliberately not the anonymous workspace's own zoom_user_hash, which the
-- privacy page promises is deleted with the workspace. `clerk_user_id` and
-- `clerk_org_id` (owner, same day) are the raw Clerk ids of a signed-in caller:
-- the OAuth token's sub and org; for an API token the workspace's organization
-- only, because api_tokens records no creating user. Anonymous rows carry no
-- Clerk id, which the constraints below make a schema fact.
--
-- workspace_id has no foreign key on purpose: workspaces are deleted (expired
-- anonymous ones every 15 minutes), and a cascading or set-null key would make
-- each deletion scan this table. A row may therefore name a workspace that no
-- longer exists, which is what an analytics history should do.
--
-- Retention is 13 months: a full year plus the month being compared, so any
-- month can be set against the same month a year earlier, and nothing older.
-- The existing 15-minute askone-zoom-expiry job enforces it (run_zoom_expiry
-- below); no new schedule is created.
--
-- Deploy window: none. A new table, a new function, and run_zoom_expiry
-- replaced with its body unchanged plus one bounded delete. Code that does not
-- call log_mcp_call is unaffected; code that calls it before this migration
-- only counts failed writes.

create table if not exists public.mcp_calls (
  id bigint generated always as identity primary key,
  called_at timestamptz not null default now(),
  source text not null,
  auth text not null,
  method text not null,
  tool_name text,
  workspace_id uuid,
  actor text,
  clerk_user_id text,
  clerk_org_id text,
  client text,
  status integer not null,
  outcome text not null,
  duration_ms integer not null,
  constraint mcp_calls_source_check check (source in ('host_mcp', 'chatgpt_mcp', 'rest_api')),
  constraint mcp_calls_auth_check check (auth in ('api_token', 'oauth', 'anonymous', 'none')),
  -- Which credential each surface accepts: REST is token-only, the host MCP
  -- takes a token or OAuth, the ChatGPT plugin takes neither.
  constraint mcp_calls_surface_auth_check check (
    (source = 'rest_api' and auth in ('api_token', 'none'))
    or (source = 'host_mcp' and auth in ('api_token', 'oauth', 'none'))
    or (source = 'chatgpt_mcp' and auth in ('anonymous', 'none'))),
  -- A token's row id, or a 64-hex keyed hash; never a raw identity. A refused
  -- caller nobody identified has none.
  constraint mcp_calls_actor_check check (
    (auth = 'none' and actor is null)
    or (auth = 'api_token' and actor ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
    or (auth = 'oauth' and actor ~ '^[0-9a-f]{64}$')
    or (auth = 'anonymous' and (actor is null or actor ~ '^[0-9a-f]{64}$'))),
  -- Clerk ids belong to signed-in callers only: a user id only with OAuth, an
  -- organization id only with OAuth or an organization's API token.
  constraint mcp_calls_clerk_user_check check (clerk_user_id is null
    or (auth = 'oauth' and clerk_user_id like 'user\_%' and char_length(clerk_user_id) <= 100)),
  constraint mcp_calls_clerk_org_check check (clerk_org_id is null
    or (auth in ('oauth', 'api_token') and clerk_org_id like 'org\_%' and char_length(clerk_org_id) <= 100)),
  constraint mcp_calls_method_check check (char_length(method) between 1 and 200),
  constraint mcp_calls_tool_check check (tool_name is null or char_length(tool_name) between 1 and 100),
  constraint mcp_calls_client_check check (client is null or char_length(client) between 1 and 200),
  constraint mcp_calls_status_check check (status between 100 and 599),
  constraint mcp_calls_outcome_check check (char_length(outcome) between 1 and 64),
  constraint mcp_calls_duration_check check (duration_ms >= 0)
);
-- The owner's two: by date, and by tool then date. called_at also serves the
-- retention delete, oldest first.
create index if not exists mcp_calls_called_at_idx on public.mcp_calls(called_at);
create index if not exists mcp_calls_tool_called_at_idx on public.mcp_calls(tool_name, called_at);

alter table public.mcp_calls enable row level security;
revoke all on table public.mcp_calls from public, anon, authenticated;
grant all on table public.mcp_calls to service_role;
revoke all on sequence public.mcp_calls_id_seq from public, anon, authenticated;
grant usage, select on sequence public.mcp_calls_id_seq to service_role;

-- The one write path, called with the secret key after the response. Optional
-- arguments default to null so a caller omits what it does not know.
-- p_owner_hash is the anonymous workspace's zoom_user_hash: it only locates
-- workspace_id for a ChatGPT call and is never stored. An organization id the
-- caller did not supply is read from the workspace, so analytics needs no
-- join for organization workspaces.
create or replace function public.log_mcp_call(
  p_source text, p_auth text, p_method text, p_status integer, p_outcome text, p_duration_ms integer,
  p_tool_name text default null, p_workspace_id uuid default null, p_actor text default null,
  p_clerk_user_id text default null, p_clerk_org_id text default null, p_client text default null,
  p_owner_hash text default null
) returns void language plpgsql security invoker set search_path = '' as $$
declare v_workspace uuid := p_workspace_id; v_org text := p_clerk_org_id;
begin
  if v_workspace is null and p_source = 'chatgpt_mcp' and p_owner_hash ~ '^[0-9a-f]{64}$' then
    select w.id into v_workspace from public.workspaces w where w.kind = 'zoom' and w.zoom_user_hash = p_owner_hash;
  end if;
  if v_org is null and v_workspace is not null and p_auth in ('oauth', 'api_token') then
    select w.clerk_org_id into v_org from public.workspaces w where w.id = v_workspace;
  end if;
  insert into public.mcp_calls(source, auth, method, tool_name, workspace_id, actor, clerk_user_id,
    clerk_org_id, client, status, outcome, duration_ms)
  values (p_source, p_auth, p_method, p_tool_name, v_workspace, p_actor, p_clerk_user_id,
    v_org, p_client, p_status, p_outcome, p_duration_ms);
end; $$;

revoke all on function public.log_mcp_call(text,text,text,integer,text,integer,text,uuid,text,text,text,text,text) from public, anon, authenticated;
grant execute on function public.log_mcp_call(text,text,text,integer,text,integer,text,uuid,text,text,text,text,text) to service_role;

-- 20261001120000's scheduled entry point with one addition: rows of the usage
-- log older than 13 months go, at most 10,000 a run (960,000 a day at one run
-- per 15 minutes), so one run stays short under the lifecycle lock that Zoom
-- starts also take; a backlog drains over later runs. Everything else is the
-- original body, and the result keeps the original keys.
create or replace function public.run_zoom_expiry()
returns jsonb language plpgsql security invoker set search_path='' as $$
declare v_slot timestamptz; v_inserted integer; v_now timestamptz := clock_timestamp(); v_calls integer;
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('askone:zoom:lifecycle',0));
  v_slot := pg_catalog.date_trunc('hour',v_now) + pg_catalog.floor(extract(minute from v_now)/15)*interval '15 minutes';
  insert into public.job_runs(job,slot) values('zoom-expiry',v_slot) on conflict do nothing;
  get diagnostics v_inserted = row_count;
  if v_inserted=0 then return jsonb_build_object('skipped',true); end if;
  delete from public.job_runs where job='zoom-expiry' and slot < v_now-interval '7 days';
  delete from public.mcp_calls where id in (select c.id from public.mcp_calls c
    where c.called_at < v_now - interval '13 months' order by c.called_at limit 10000);
  get diagnostics v_calls = row_count;
  return public.expire_zoom_rooms() || jsonb_build_object('mcpCallsDeleted',v_calls);
end; $$;

revoke all on function public.run_zoom_expiry() from public,anon,authenticated;
grant execute on function public.run_zoom_expiry() to service_role;
