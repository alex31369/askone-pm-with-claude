-- K3: the demo room's reset stops choosing its moderation mode.
--
-- `20260921120001_demo_reset_moderation.sql` wrote `moderation='manual'` on
-- every reset. That was right when the mode was a K2 detail nobody set on
-- purpose, and it is wrong now that moderation is a three-way choice a host
-- makes deliberately in the console (owner, `2026-09-21`: "it should stop
-- hard-writing manual"). The demo room is a room like any other; its mode is
-- whatever its owner picked, and a reset that silently reverted it meant the
-- setting could not be changed at all — every six hours it came back.
--
-- Two consequences worth saying out loud. The visible one: with the demo room
-- on Manual, a visitor who asks a question sees nothing happen, which is the
-- opposite of what a demo is for. And the invariant the old line was also
-- carrying — `moderated` is a projection of `moderation` — is not dropped with
-- it: `set_room_moderation` writes both in one statement and is the only way
-- the mode changes, so re-asserting it here would be a repair for a state
-- nothing can produce.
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
  -- The room's moderation mode is deliberately untouched here. See the header.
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
