-- A question and its asker's first vote are one write: the queue may show both
-- optimistically, and the database either keeps both or neither.
create or replace function public.ask_question(
  p_room_id uuid,
  p_participant_id uuid,
  p_body text
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_question_id uuid;
begin
  -- Lock the room while accepting the question so closing cannot race the
  -- write. The participant must belong to this exact room.
  perform 1
    from public.rooms r
    join public.participants p on p.room_id = r.id
   where r.id = p_room_id
     and r.status = 'open'
     and p.id = p_participant_id
     for update of r, p;

  if not found then
    raise exception 'question_not_in_room' using errcode = 'P0002';
  end if;

  insert into public.questions (room_id, participant_id, body, vote_count)
  values (p_room_id, p_participant_id, p_body, 1)
  returning id into v_question_id;

  insert into public.votes (question_id, participant_id)
  values (v_question_id, p_participant_id);

  return v_question_id;
end;
$$;

-- Voting is a toggle. Locking the question serializes rapid clicks so the
-- counter and the primary-key vote row always describe the same state.
create or replace function public.toggle_vote(
  p_question_id uuid,
  p_participant_id uuid
)
returns table (votes integer, voted boolean)
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_count integer;
  v_changed integer;
begin
  select q.vote_count into v_count
    from public.questions q
    join public.participants p on p.room_id = q.room_id
    join public.rooms r on r.id = q.room_id
   where q.id = p_question_id
     and p.id = p_participant_id
     and r.status = 'open'
   for update of q, r;

  if not found then
    raise exception 'question_not_in_room' using errcode = 'P0002';
  end if;

  delete from public.votes
   where question_id = p_question_id
     and participant_id = p_participant_id;
  get diagnostics v_changed = row_count;

  if v_changed = 1 then
    update public.questions
       set vote_count = greatest(vote_count - 1, 0)
     where id = p_question_id
    returning vote_count into v_count;
    return query select v_count, false;
    return;
  end if;

  insert into public.votes (question_id, participant_id)
  values (p_question_id, p_participant_id);

  update public.questions
     set vote_count = vote_count + 1
   where id = p_question_id
  returning vote_count into v_count;

  return query select v_count, true;
end;
$$;

revoke all on function public.ask_question(uuid, uuid, text) from public;
revoke all on function public.toggle_vote(uuid, uuid) from public;
grant execute on function public.ask_question(uuid, uuid, text) to service_role;
grant execute on function public.toggle_vote(uuid, uuid) to service_role;
