-- K5: the demo room's reset restarts its clock.
--
-- A reset deletes the questions, the surveys and the participants and writes a
-- fresh seed, so every visible fact about the room becomes minutes old — except
-- the one the audience reads first. `open for` is `elapsedLabel(opened_at, now)`
-- (`src/lib/rooms.ts`), and `opened_at` is stamped once when the room opens and
-- never touched again, so the product's shop window was telling every phone in
-- it that this session had been running for six days above three questions
-- asked six minutes ago. The seed says "a talk in progress" and the timer says
-- "a room somebody forgot to close", and the timer is the one a stranger
-- believes, because a clock is not the sort of thing a demo fakes.
--
-- `clock_timestamp()` rather than `now()`, matching the reset ledger below it:
-- a reset is an event, not a transaction boundary, and the two differ by the
-- time the reseed takes.
--
-- Two consequences, stated because neither is visible in the diff.
--
-- The check constraint from `20260916111648_prepared_rooms.sql` reads
-- `(status='prepared') = (opened_at is null)`, and this function has already
-- refused anything but `status='open'` twenty lines above, so a non-null stamp
-- is exactly what the constraint wants. It cannot be reached from a prepared
-- room.
--
-- `rooms_workspace_idx` is `(workspace_id, opened_at desc)` and the member
-- rooms list orders by it (`src/lib/rooms.ts:310`), so the demo room now
-- returns to the top of its own workspace's list every six hours. That is a
-- change in behaviour and it is the right one: it was most recently opened, in
-- the only sense the column still means anything.
--
-- Everything else is byte-identical to the function it replaces.

create or replace function public.reset_demo_room(p_code text,p_demo_code text)
returns boolean language plpgsql security invoker set search_path='' as $$
declare r public.rooms; last_reset timestamptz; actors uuid[] := '{}'; actor uuid;
  q uuid; s public.surveys; options uuid[]; i integer; j integer;
  questions text[] := array['How do you decide which question to answer next?',
    'Can we collect questions before the session starts?', 'What would you try with your team?'];
begin
  -- p_demo_code is supplied by trusted server configuration. Public roles have
  -- no EXECUTE; neither the URL nor an anonymous request body can choose it.
  if p_demo_code is null or p_demo_code='' or upper(p_code) is distinct from p_demo_code then return false; end if;
  select * into r from public.rooms where code=p_demo_code for update;
  -- Never open a room or bypass an open-room allowance on a public read.
  if not found or r.status <> 'open' then return false; end if;
  select last_reset_at into last_reset from public.demo_room_resets where room_id=r.id;
  if last_reset > clock_timestamp()-interval '6 hours' then return false; end if;

  delete from public.questions where room_id=r.id; -- votes cascade
  delete from public.surveys where room_id=r.id; -- options and all answer kinds cascade
  -- Release admission capacity as well. Cookies still prove the same token;
  -- bans and per-actor rate limits are workspace-owned and intentionally stay.
  delete from public.participants where room_id=r.id;
  -- The clock the audience reads, restarted with the content it measures. The
  -- room's moderation mode is deliberately untouched (`20260921130000`).
  update public.rooms set opened_at=clock_timestamp() where id=r.id;
  for i in 1..6 loop
    insert into public.participants(room_id,token_hash)
      values(r.id,replace(gen_random_uuid()::text || gen_random_uuid()::text,'-','')) returning id into actor;
    actors := array_append(actors,actor);
  end loop;
  for i in 1..3 loop
    insert into public.questions(room_id,participant_id,body,status,vote_count)
      values(r.id,actors[i],questions[i],'approved',7-i) returning id into q;
    for j in 1..(7-i) loop
      insert into public.votes(question_id,participant_id) values(q,actors[j]);
    end loop;
  end loop;
  s := public.create_survey(r.id,'What would make your next session better?','single',true,
    array['A ranked Q&A','Quick audience polls','Both together'],gen_random_uuid());
  perform public.launch_survey(s.id,r.id);
  select array_agg(id order by position) into options from public.survey_options where survey_id=s.id;
  for i in 1..6 loop
    insert into public.survey_answers(survey_id,participant_id,option_id,room_id,mode)
      values(s.id,actors[i],options[case when i<=3 then 3 when i<=5 then 1 else 2 end],r.id,'single');
  end loop;
  insert into public.demo_room_resets(room_id,last_reset_at) values(r.id,clock_timestamp())
    on conflict(room_id) do update set last_reset_at=excluded.last_reset_at,
      reset_count=public.demo_room_resets.reset_count+1;
  return true;
end; $$;
revoke all on function public.reset_demo_room(text,text) from public,anon,authenticated;
grant execute on function public.reset_demo_room(text,text) to service_role;
