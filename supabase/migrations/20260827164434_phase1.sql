-- Phase 1 — workspaces, rooms, participants, questions, votes.
--
-- Everything hangs off a workspace, and `workspaces` is the
-- only table that holds a Clerk id. RLS is on with zero policies on
-- every table — the tenant isolation is the three functions in
-- `src/lib/authz.ts`, never RLS. the authorization model again: invariants are constraints
-- (one open room per workspace; one vote per participant per question), and a
-- quota is checked inside the transaction that creates the thing.
--
-- Idempotent, and never edited after it is applied.

create extension if not exists pgcrypto;

-- ── workspaces ───────────────────────────────────────────────────────────────
-- `personal` is one Clerk user, `organization` one Clerk org. No name, no
-- email, no profile copy: names are read from Clerk at render time.

create table if not exists public.workspaces (
  id            uuid primary key default gen_random_uuid(),
  kind          text not null check (kind in ('personal', 'organization')),
  clerk_user_id text,
  clerk_org_id  text,
  created_at    timestamptz not null default now(),
  constraint workspaces_owner_matches_kind check (
    (kind = 'personal'     and clerk_user_id is not null and clerk_org_id is null)
    or
    (kind = 'organization' and clerk_org_id  is not null and clerk_user_id is null)
  )
);

create unique index if not exists workspaces_clerk_user_id_key
  on public.workspaces (clerk_user_id) where clerk_user_id is not null;
create unique index if not exists workspaces_clerk_org_id_key
  on public.workspaces (clerk_org_id) where clerk_org_id is not null;

-- ── rooms ────────────────────────────────────────────────────────────────────
-- The code is the unguessable public id in the URL and stops working
-- when the room closes. One room open per workspace is the Free plan
-- limit, and it is an index rather than an `if` in a route.

create table if not exists public.rooms (
  id              uuid primary key default gen_random_uuid(),
  workspace_id    uuid not null references public.workspaces (id) on delete cascade,
  code            text not null unique check (code ~ '^[A-Z0-9]{6}$'),
  name            text not null check (char_length(name) between 1 and 80),
  status          text not null default 'open' check (status in ('open', 'closed')),
  participant_cap integer not null default 100 check (participant_cap > 0),
  opened_at       timestamptz not null default now(),
  closed_at       timestamptz,
  purge_after     timestamptz,
  constraint rooms_closed_has_times check (
    (status = 'closed') = (closed_at is not null and purge_after is not null)
  )
);

create index if not exists rooms_workspace_idx on public.rooms (workspace_id, opened_at desc);
create unique index if not exists rooms_one_open_per_workspace
  on public.rooms (workspace_id) where status = 'open';

-- ── participants ─────────────────────────────────────────────────────────────
-- The anonymous public: one row per token, the sha-256 hash of the
-- cookie's secret and never the plaintext. No email, no IP.

create table if not exists public.participants (
  id           uuid primary key default gen_random_uuid(),
  room_id      uuid not null references public.rooms (id) on delete cascade,
  token_hash   text not null check (token_hash ~ '^[0-9a-f]{64}$'),
  display_name text check (char_length(display_name) between 1 and 24),
  created_at   timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  unique (room_id, token_hash)
);

-- ── questions ────────────────────────────────────────────────────────────────
-- Plain text, ≤ 300 characters. `vote_count` is denormalised and only
-- ever moved by `cast_vote`, in the same transaction as the vote row.

create table if not exists public.questions (
  id             uuid primary key default gen_random_uuid(),
  room_id        uuid not null references public.rooms (id) on delete cascade,
  participant_id uuid references public.participants (id) on delete set null,
  body           text not null check (char_length(body) between 1 and 300),
  status         text not null default 'approved'
                   check (status in ('pending', 'approved', 'hidden', 'answered')),
  pinned         boolean not null default false,
  vote_count     integer not null default 0 check (vote_count >= 0),
  created_at     timestamptz not null default now()
);

create index if not exists questions_room_rank_idx
  on public.questions (room_id, pinned desc, vote_count desc, created_at);
create index if not exists questions_participant_idx on public.questions (participant_id);

-- ── votes ────────────────────────────────────────────────────────────────────
-- One upvote per participant per question is the primary key, not a check in a
-- route.

create table if not exists public.votes (
  question_id    uuid not null references public.questions (id) on delete cascade,
  participant_id uuid not null references public.participants (id) on delete cascade,
  created_at     timestamptz not null default now(),
  primary key (question_id, participant_id)
);

create index if not exists votes_participant_idx on public.votes (participant_id);

-- ── the counts the two screens show ──────────────────────────────────────────
-- `security_invoker` so the view can never be a hole around the RLS on the
-- tables under it. "Here now" is a participant seen in the last five minutes.

create or replace view public.room_stats with (security_invoker = true) as
  select
    r.id as room_id,
    (select count(*) from public.participants p where p.room_id = r.id) as joined_total,
    (select count(*) from public.participants p
      where p.room_id = r.id and p.last_seen_at > now() - interval '5 minutes') as here_now,
    (select count(*) from public.questions q
      where q.room_id = r.id and q.status <> 'hidden') as question_count,
    (select count(*) from public.questions q
      where q.room_id = r.id and q.status = 'pending') as waiting_count
  from public.rooms r;

-- ── RLS: on, with zero policies, everywhere ────────────────────────
-- Deny-all for every key but the secret one. The server is the only client.

alter table public.workspaces   enable row level security;
alter table public.rooms        enable row level security;
alter table public.participants enable row level security;
alter table public.questions    enable row level security;
alter table public.votes        enable row level security;

-- ── atomic operations ──────────────────────────────────────────────

-- Join: the same visitor twice is the same row; the plan's participant cap is
-- checked inside the transaction that creates the participant, with the room
-- row locked so two joins cannot both pass the count.
create or replace function public.join_room(p_room_id uuid, p_token_hash text)
returns public.participants
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_participant public.participants;
  v_cap         integer;
  v_joined      integer;
begin
  select * into v_participant
    from public.participants
   where room_id = p_room_id and token_hash = p_token_hash;

  if found then
    update public.participants
       set last_seen_at = now()
     where id = v_participant.id
    returning * into v_participant;
    return v_participant;
  end if;

  select participant_cap into v_cap
    from public.rooms
   where id = p_room_id and status = 'open'
     for update;

  if v_cap is null then
    raise exception 'room_not_open' using errcode = 'P0002';
  end if;

  select count(*) into v_joined from public.participants where room_id = p_room_id;
  if v_joined >= v_cap then
    raise exception 'room_full' using errcode = 'P0003';
  end if;

  insert into public.participants (room_id, token_hash)
  values (p_room_id, p_token_hash)
  returning * into v_participant;

  return v_participant;
end;
$$;

-- Vote: the second one is refused by the primary key, and the counter only
-- moves when a row was actually inserted. Calling it twice leaves one vote.
create or replace function public.cast_vote(p_question_id uuid, p_participant_id uuid)
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_count    integer;
  v_inserted integer;
begin
  -- A participant belongs to one room; a vote may not cross into another.
  if not exists (
    select 1
      from public.questions q
      join public.participants p on p.room_id = q.room_id
     where q.id = p_question_id and p.id = p_participant_id
  ) then
    raise exception 'question_not_in_room' using errcode = 'P0002';
  end if;

  insert into public.votes (question_id, participant_id)
  values (p_question_id, p_participant_id)
  on conflict do nothing;

  get diagnostics v_inserted = row_count;

  if v_inserted = 0 then
    select vote_count into v_count from public.questions where id = p_question_id;
    return v_count;
  end if;

  update public.questions
     set vote_count = vote_count + 1
   where id = p_question_id
  returning vote_count into v_count;

  return v_count;
end;
$$;

revoke all on function public.join_room(uuid, text) from public;
revoke all on function public.cast_vote(uuid, uuid) from public;
grant execute on function public.join_room(uuid, text) to service_role;
grant execute on function public.cast_vote(uuid, uuid) to service_role;
