-- Workspace-owned credentials; secrets and Clerk identities never enter this table.
create table if not exists public.api_tokens (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  kid text not null unique check (kid ~ '^[A-Za-z0-9_-]{16}$'),
  hash text not null check (hash ~ '^[a-f0-9]{64}$'),
  name text not null check (char_length(name) between 1 and 80 and name = btrim(name) and name !~ '[[:cntrl:]]'),
  scopes text[] not null check (cardinality(scopes) > 0 and array_position(scopes, null) is null),
  created_at timestamptz not null default clock_timestamp(),
  last_used_at timestamptz,
  revoked_at timestamptz
);
create index if not exists api_tokens_workspace_idx on public.api_tokens(workspace_id, created_at desc, id desc);
create index if not exists rooms_api_created_idx on public.rooms(workspace_id, created_at desc, id desc);
alter table public.api_tokens enable row level security;
revoke all on table public.api_tokens from public, anon, authenticated;
grant all on table public.api_tokens to service_role;

-- A tombstone cannot be cleared; changing a credential means minting another.
create or replace function public.check_api_token_immutable()
returns trigger language plpgsql security invoker set search_path='' as $$
begin
  if new.id is distinct from old.id or new.workspace_id is distinct from old.workspace_id
    or new.kid is distinct from old.kid or new.hash is distinct from old.hash
    or new.scopes is distinct from old.scopes or new.created_at is distinct from old.created_at
    or (old.revoked_at is not null and new.revoked_at is distinct from old.revoked_at) then
    raise exception 'api_token_immutable' using errcode='23514';
  end if;
  return new;
end; $$;
drop trigger if exists api_token_immutable on public.api_tokens;
create trigger api_token_immutable before update on public.api_tokens
  for each row execute function public.check_api_token_immutable();
revoke all on function public.check_api_token_immutable() from public, anon, authenticated;
grant execute on function public.check_api_token_immutable() to service_role;
