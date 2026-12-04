-- Phase 2 — organization workspaces, moderation, bans, and plan limits.
--
-- Invariants are database constraints, and a quota is
-- checked inside the transaction that creates the thing. Phase 1 could express
-- "one open room" as a partial unique index because the number was 1. A plan
-- that allows ten cannot be an index, so it becomes a counting check with the
-- workspace row locked — the same guarantee, one number wider.
--
-- Idempotent, and never edited after it is applied.

-- ── rooms: does this room hold questions back? ───────────────────────────────
-- Organization rooms moderate; personal ones do not. The answer
-- is written on the room when it is opened rather than derived on every read,
-- so a room's behaviour cannot change under the people already in it.

alter table public.rooms
  add column if not exists moderated boolean not null default false;

-- ── bans: a workspace excludes a participant token from all of its rooms ─────
-- Keyed by the token hash, not the participant row, so the ban survives the
-- same visitor turning up in a second room of the same workspace. No identity
-- is stored — the hash is all we ever have.

create table if not exists public.participant_bans (
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  token_hash   text not null check (token_hash ~ '^[0-9a-f]{64}$'),
  banned_at    timestamptz not null default now(),
  -- The Clerk user id of the moderator who did it. `workspaces` is the only
  -- table that *owns* a workspace by Clerk id; this is an audit note
  -- on an action, and it is the first one the product keeps.
  banned_by    text not null,
  primary key (workspace_id, token_hash)
);

alter table public.participant_bans enable row level security;

-- ── the open-room allowance is now a counted quota, not an index ─────────────

drop index if exists public.rooms_one_open_per_workspace;

create index if not exists rooms_workspace_open_idx
  on public.rooms (workspace_id) where status = 'open';

-- Open a room: the caller passes the allowance its plan grants, and the count
-- happens with the workspace row locked so two simultaneous opens cannot both
-- pass it. The limit comes from the Clerk session; the enforcement
-- lives here, where it cannot be raced.
create or replace function public.open_room(
  p_workspace_id    uuid,
  p_code            text,
  p_name            text,
  p_participant_cap integer,
  p_open_limit      integer,
  p_moderated       boolean
)
returns public.rooms
language plpgsql
security invoker
set search_path = ''
as $fn$
declare
  v_room public.rooms;
  v_open integer;
begin
  perform 1 from public.workspaces where id = p_workspace_id for update;
  if not found then
    raise exception 'workspace_not_found' using errcode = 'P0002';
  end if;

  select count(*) into v_open
    from public.rooms
   where workspace_id = p_workspace_id and status = 'open';

  if v_open >= p_open_limit then
    raise exception 'room_limit_reached' using errcode = 'P0005';
  end if;

  insert into public.rooms (workspace_id, code, name, participant_cap, moderated)
  values (p_workspace_id, p_code, p_name, p_participant_cap, p_moderated)
  returning * into v_room;

  return v_room;
end;
$fn$;

-- Reopen: the same allowance, counted the same way. Closing stops
-- participation and nothing else, so this is the door back.
create or replace function public.reopen_room(p_room_id uuid, p_open_limit integer)
returns public.rooms
language plpgsql
security invoker
set search_path = ''
as $fn$
declare
  v_room      public.rooms;
  v_workspace uuid;
  v_open      integer;
begin
  select workspace_id into v_workspace
    from public.rooms where id = p_room_id and status = 'closed';
  if v_workspace is null then
    raise exception 'room_not_closed' using errcode = 'P0002';
  end if;

  perform 1 from public.workspaces where id = v_workspace for update;

  select count(*) into v_open
    from public.rooms
   where workspace_id = v_workspace and status = 'open';

  if v_open >= p_open_limit then
    raise exception 'room_limit_reached' using errcode = 'P0005';
  end if;

  update public.rooms
     set status = 'open', closed_at = null, purge_after = null
   where id = p_room_id and status = 'closed'
  returning * into v_room;

  return v_room;
end;
$fn$;

-- ── join: a banned token is not a participant ────────────────────────────────
-- Checked before the returning-participant shortcut, so a ban reaches someone
-- who was already in the room and not only a newcomer.
create or replace function public.join_room(p_room_id uuid, p_token_hash text)
returns public.participants
language plpgsql
security invoker
set search_path = ''
as $fn$
declare
  v_participant public.participants;
  v_cap         integer;
  v_joined      integer;
begin
  if exists (
    select 1
      from public.participant_bans b
      join public.rooms r on r.workspace_id = b.workspace_id
     where r.id = p_room_id and b.token_hash = p_token_hash
  ) then
    raise exception 'participant_banned' using errcode = 'P0004';
  end if;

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
$fn$;

-- ── ask: a moderated room holds the question back ────────────────────────────
-- The asker's own upvote lands with it either way, so an approved question
-- arrives on the queue already carrying the one vote it earned by being asked.
--
-- It returns the row rather than the id it used to: the phone has to be told
-- whether what it just wrote is on the queue or waiting for a moderator, and a
-- return type cannot be widened by `create or replace`.
drop function if exists public.ask_question(uuid, uuid, text);

create or replace function public.ask_question(
  p_room_id uuid,
  p_participant_id uuid,
  p_body text
)
returns public.questions
language plpgsql
security invoker
set search_path = ''
as $fn$
declare
  v_question  public.questions;
  v_moderated boolean;
begin
  select r.moderated into v_moderated
    from public.rooms r
    join public.participants p on p.room_id = r.id
   where r.id = p_room_id
     and r.status = 'open'
     and p.id = p_participant_id
     for update of r, p;

  if not found then
    raise exception 'question_not_in_room' using errcode = 'P0002';
  end if;

  insert into public.questions (room_id, participant_id, body, vote_count, status)
  values (
    p_room_id,
    p_participant_id,
    p_body,
    1,
    case when v_moderated then 'pending' else 'approved' end
  )
  returning * into v_question;

  insert into public.votes (question_id, participant_id)
  values (v_question.id, p_participant_id);

  return v_question;
end;
$fn$;

-- ── moderation: the three transitions the product needs ──────────────────────
-- pending → approved, pending → hidden (rejected), approved → pending.
-- The room is named as well as the question, so a moderator cannot move a
-- question belonging to another room by guessing an id: the caller has already
-- proved its permission on *this* room.
create or replace function public.set_question_status(
  p_question_id uuid,
  p_room_id     uuid,
  p_from        text[],
  p_to          text
)
returns public.questions
language plpgsql
security invoker
set search_path = ''
as $fn$
declare
  v_question public.questions;
begin
  update public.questions
     set status = p_to
   where id = p_question_id
     and room_id = p_room_id
     and status = any (p_from)
  returning * into v_question;

  if not found then
    raise exception 'question_not_moderatable' using errcode = 'P0002';
  end if;

  return v_question;
end;
$fn$;

-- ── ban: exclude the token, and take its questions off the screen ────────────
-- A ban that left the questions up would be a ban in name only, so both happen
-- in one transaction. Returns how many questions it took down.
create or replace function public.ban_participant(
  p_participant_id uuid,
  p_banned_by      text
)
returns integer
language plpgsql
security invoker
set search_path = ''
as $fn$
declare
  v_workspace uuid;
  v_token     text;
  v_hidden    integer;
begin
  select r.workspace_id, p.token_hash into v_workspace, v_token
    from public.participants p
    join public.rooms r on r.id = p.room_id
   where p.id = p_participant_id;

  if v_workspace is null then
    raise exception 'participant_not_found' using errcode = 'P0002';
  end if;

  insert into public.participant_bans (workspace_id, token_hash, banned_by)
  values (v_workspace, v_token, p_banned_by)
  on conflict (workspace_id, token_hash) do nothing;

  with taken_down as (
    update public.questions q
       set status = 'hidden'
     where q.status <> 'hidden'
       and q.participant_id in (
         select p.id
           from public.participants p
           join public.rooms r on r.id = p.room_id
          where r.workspace_id = v_workspace
            and p.token_hash = v_token
       )
    returning 1
  )
  select count(*) into v_hidden from taken_down;

  return v_hidden;
end;
$fn$;

-- ── the counts the screens show ──────────────────────────────────────────────
-- `question_count` is what a participant can see, so a moderated room's
-- pending questions are not counted into it; `waiting_count` is the queue a
-- moderator works through.
create or replace view public.room_stats with (security_invoker = true) as
  select
    r.id as room_id,
    (select count(*) from public.participants p where p.room_id = r.id) as joined_total,
    (select count(*) from public.participants p
      where p.room_id = r.id and p.last_seen_at > now() - interval '5 minutes') as here_now,
    (select count(*) from public.questions q
      where q.room_id = r.id and q.status in ('approved', 'answered')) as question_count,
    (select count(*) from public.questions q
      where q.room_id = r.id and q.status = 'pending') as waiting_count
  from public.rooms r;

-- ── grants ─────────────────────────────────────────────────────────

revoke all on function public.open_room(uuid, text, text, integer, integer, boolean) from public;
revoke all on function public.reopen_room(uuid, integer) from public;
revoke all on function public.join_room(uuid, text) from public;
revoke all on function public.ask_question(uuid, uuid, text) from public;
revoke all on function public.set_question_status(uuid, uuid, text[], text) from public;
revoke all on function public.ban_participant(uuid, text) from public;

grant execute on function public.open_room(uuid, text, text, integer, integer, boolean) to service_role;
grant execute on function public.reopen_room(uuid, integer) to service_role;
grant execute on function public.join_room(uuid, text) to service_role;
grant execute on function public.ask_question(uuid, uuid, text) to service_role;
grant execute on function public.set_question_status(uuid, uuid, text[], text) to service_role;
grant execute on function public.ban_participant(uuid, text) to service_role;
