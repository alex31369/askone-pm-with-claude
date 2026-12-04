-- J2: workspace bans last 24 hours, and the member console separates its
-- active queue from answered questions. This migration deliberately clears
-- every permanent ban before making expiry mandatory; the owner chose a clean
-- slate rather than inventing an expiry for an old moderation decision.

delete from public.participant_bans;

alter table public.participant_bans
  add column if not exists expires_at timestamptz;
alter table public.participant_bans
  alter column expires_at drop default,
  alter column expires_at set not null;

do $$ begin
  if not exists (
    select 1 from pg_catalog.pg_constraint
      where conrelid='public.participant_bans'::regclass
        and conname='participant_bans_positive_window'
  ) then
    alter table public.participant_bans add constraint participant_bans_positive_window
      check (expires_at > banned_at);
  end if;
end $$;

comment on column public.participant_bans.expires_at is
  'Exclusive end of this workspace-wide ban. Expired rows are retained but ignored by every ban check.';

-- Admission and every participant write share this lock helper. Returning the
-- expiry in the refusal lets the existing room surface tell the participant
-- when they may take part again without a second, racy lookup.
create or replace function public.lock_participant(p_room_id uuid, p_participant_id uuid)
returns public.participants language plpgsql security invoker set search_path = '' as $$
declare v_p public.participants; v_workspace uuid; v_banned_until timestamptz;
begin
  select p.* into v_p from public.participants p where p.id=p_participant_id and p.room_id=p_room_id;
  select r.workspace_id into v_workspace from public.rooms r where r.id=p_room_id;
  if v_p.id is null or v_workspace is null then
    raise exception 'question_not_in_room' using errcode='P0002';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_workspace::text || ':' || v_p.token_hash, 0));
  perform 1 from public.rooms where id=p_room_id and status='open' for share;
  if not found then raise exception 'room_not_open' using errcode='P0002'; end if;
  select expires_at into v_banned_until from public.participant_bans
    where workspace_id=v_workspace and token_hash=v_p.token_hash
      and expires_at > now();
  if found then
    raise exception 'participant_banned:%', v_banned_until using errcode='P0004';
  end if;
  return v_p;
end; $$;

create or replace function public.join_room(p_room_id uuid, p_token_hash text)
returns public.participants language plpgsql security invoker set search_path = '' as $$
declare v_p public.participants; v_workspace uuid; v_cap integer; v_count integer; v_banned_until timestamptz;
begin
  select workspace_id into v_workspace from public.rooms where id=p_room_id;
  if v_workspace is null then raise exception 'room_not_open' using errcode='P0002'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_workspace::text || ':' || p_token_hash, 0));
  select expires_at into v_banned_until from public.participant_bans
    where workspace_id=v_workspace and token_hash=p_token_hash
      and expires_at > now();
  if found then
    raise exception 'participant_banned:%', v_banned_until using errcode='P0004';
  end if;
  select * into v_p from public.participants where room_id=p_room_id and token_hash=p_token_hash;
  if found then
    perform 1 from public.rooms where id=p_room_id and status='open' for share;
    if not found then raise exception 'room_not_open' using errcode='P0002'; end if;
    update public.participants set last_seen_at=now() where id=v_p.id returning * into v_p;
    return v_p;
  end if;
  select participant_cap into v_cap from public.rooms where id=p_room_id and status='open' for update;
  if v_cap is null then raise exception 'room_not_open' using errcode='P0002'; end if;
  select count(*) into v_count from public.participants where room_id=p_room_id;
  if v_count >= v_cap then raise exception 'room_full' using errcode='P0003'; end if;
  insert into public.participants(room_id,token_hash) values(p_room_id,p_token_hash) returning * into v_p;
  return v_p;
end; $$;

-- Re-banning is a new moderation decision: update the audit fields and restart
-- the full window instead of letting the primary key turn it into a no-op.
drop function if exists public.ban_participant(uuid,uuid,text);
create function public.ban_participant(p_room_id uuid,p_participant_id uuid,p_banned_by text)
returns timestamptz language plpgsql security invoker set search_path = '' as $$
declare v_workspace uuid; v_token text; v_now timestamptz := clock_timestamp(); v_expires timestamptz;
begin
  select r.workspace_id,p.token_hash into v_workspace,v_token
    from public.participants p join public.rooms r on r.id=p.room_id
    where p.id=p_participant_id and p.room_id=p_room_id;
  if v_workspace is null then raise exception 'participant_not_found' using errcode='P0002'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_workspace::text || ':' || v_token,0));
  v_expires := v_now + interval '24 hours';
  insert into public.participant_bans(workspace_id,token_hash,banned_at,expires_at,banned_by)
    values(v_workspace,v_token,v_now,v_expires,p_banned_by)
    on conflict(workspace_id,token_hash) do update
      set banned_at=excluded.banned_at,expires_at=excluded.expires_at,banned_by=excluded.banned_by;
  -- Multiple-question writers acquire row locks in the same order. Bans span
  -- rooms but take no room lock, so they cannot invert token -> room ordering.
  perform q.id from public.questions q where q.status <> 'hidden' and q.participant_id in (
    select p.id from public.participants p join public.rooms r on r.id=p.room_id
    where r.workspace_id=v_workspace and p.token_hash=v_token
  ) order by q.id for update;
  update public.questions q set status='hidden', pinned=false
    where q.status <> 'hidden' and q.participant_id in (
      select p.id from public.participants p join public.rooms r on r.id=p.room_id
      where r.workspace_id=v_workspace and p.token_hash=v_token
    );
  -- Existing cloud responses stay hidden after expiry for the same reason that
  -- existing questions do: neither table records that a ban caused the hide.
  update public.survey_text_answers a set status='hidden'
    where a.status='approved' and a.participant_id in (
      select p.id from public.participants p join public.rooms r on r.id=p.room_id
      where r.workspace_id=v_workspace and p.token_hash=v_token);
  return v_expires;
end; $$;

-- Null preserves the deployed six-argument contract so this migration can land
-- before its application build. Explicit moderator views split the active queue
-- from answered history; public/audience reads retain their existing visibility.
drop function if exists public.question_feed(uuid,uuid,boolean,text,jsonb,integer);
create or replace function public.question_feed(
  p_room_id uuid, p_participant_id uuid default null, p_moderator boolean default false,
  p_sort text default 'top', p_after jsonb default null, p_limit integer default 50,
  p_view text default null
) returns jsonb language plpgsql stable security invoker set search_path = '' as $$
begin
  if p_view is not null and (p_moderator is not true or p_view not in ('queue','answered')) then
    raise exception 'invalid_question_view';
  end if;
  if p_sort='recent' then
    return (with ranked as (
      select q.*, 0 as bucket,0 as pin_order,0 as score,(extract(epoch from q.created_at at time zone 'UTC')) * -1 as time_order from public.questions q
      where q.room_id=p_room_id and q.status <> 'hidden'
        and (case p_view
          when 'answered' then q.status='answered'
          when 'queue' then q.status in ('approved','pending')
          else q.status in ('approved','answered') or (q.status='pending' and (p_moderator or q.participant_id=p_participant_id)) end)
    ), page as (
      select * from ranked where p_after is null or (time_order,id) > ((p_after->>'time')::numeric,(p_after->>'id')::uuid)
      order by time_order,id limit least(greatest(p_limit,1),250)+1
    ) select coalesce(jsonb_agg(jsonb_build_object(
      'id',id,'body',body,'answer_body',answer_body,'answered_at',answered_at,
      'status',status,'pinned',pinned,'vote_count',vote_count,'created_at',created_at,
      'display_name',(select display_name from public.participants p where p.id=page.participant_id),
      'mine',coalesce(participant_id=p_participant_id,false),
      'voted',exists(select 1 from public.votes v where v.question_id=page.id and v.participant_id=p_participant_id),
      'participant_id',case when p_moderator then participant_id else null end,
      'cursor',jsonb_build_object('bucket',bucket,'pin',pin_order,'score',score,'time',time_order::text,'id',id)
    ) order by time_order,id), '[]'::jsonb) from page);
  else
    return (with ranked as (
      select q.*, case q.status when 'pending' then 0 when 'approved' then 1 else 2 end as bucket,case when q.pinned then 0 else 1 end as pin_order,-q.vote_count as score,(extract(epoch from q.created_at at time zone 'UTC')) * (case when q.status='pending' then -1 else 1 end) as time_order from public.questions q
      where q.room_id=p_room_id and q.status <> 'hidden'
        and (case p_view
          when 'answered' then q.status='answered'
          when 'queue' then q.status in ('approved','pending')
          else q.status in ('approved','answered') or (q.status='pending' and (p_moderator or q.participant_id=p_participant_id)) end)
    ), page as (
      select * from ranked where p_after is null or (bucket,pin_order,score,time_order,id) > ((p_after->>'bucket')::integer,(p_after->>'pin')::integer,(p_after->>'score')::integer,(p_after->>'time')::numeric,(p_after->>'id')::uuid)
      order by bucket,pin_order,score,time_order,id limit least(greatest(p_limit,1),250)+1
    ) select coalesce(jsonb_agg(jsonb_build_object(
      'id',id,'body',body,'answer_body',answer_body,'answered_at',answered_at,
      'status',status,'pinned',pinned,'vote_count',vote_count,'created_at',created_at,
      'display_name',(select display_name from public.participants p where p.id=page.participant_id),
      'mine',coalesce(participant_id=p_participant_id,false),
      'voted',exists(select 1 from public.votes v where v.question_id=page.id and v.participant_id=p_participant_id),
      'participant_id',case when p_moderator then participant_id else null end,
      'cursor',jsonb_build_object('bucket',bucket,'pin',pin_order,'score',score,'time',time_order::text,'id',id)
    ) order by bucket,pin_order,score,time_order,id), '[]'::jsonb) from page);
  end if;
end; $$;

create or replace view public.room_stats with (security_invoker = true) as
  select
    r.id as room_id,
    (select count(*) from public.participants p where p.room_id = r.id) as joined_total,
    (select count(*) from public.participants p
      where p.room_id = r.id and p.last_seen_at > now() - interval '5 minutes') as here_now,
    (select count(*) from public.questions q
      where q.room_id = r.id and q.status in ('approved', 'answered')) as question_count,
    (select count(*) from public.questions q
      where q.room_id = r.id and q.status = 'pending') as waiting_count,
    (select count(*) from public.questions q
      where q.room_id = r.id and q.status = 'answered') as answered_count
  from public.rooms r;

-- The public snapshot is the other ban read. It returns the active expiry for
-- the existing banned screen and treats a retained expired row as absent.
create or replace function public.public_room_snapshot(
  p_code text,p_token_hash text default null,p_sort text default 'top',p_after jsonb default null,p_limit integer default 50
) returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare r public.rooms; p public.participants; s record; banned boolean; banned_until timestamptz; waiting integer;
  v_survey public.surveys; v_survey_json jsonb := null; v_mine jsonb;
begin
  select * into r from public.rooms where code=upper(p_code);
  if not found then return null; end if;
  if r.status='prepared' then
    return jsonb_build_object(
      'room',jsonb_build_object('code',r.code,'name',r.name,'status',r.status,'cap',r.participant_cap,
        'moderated',r.moderated,'opened_at',r.opened_at,'closed_at',r.closed_at,
        'starts_at',r.starts_at,'starts_tz',r.starts_tz,'here',0,'questionCount',0),
      'questions','[]'::jsonb,'visitorName',null,'banned',false,'bannedUntil',null,
      'waitingOnModeration',0,'survey',null);
  end if;
  select * into p from public.participants where room_id=r.id and token_hash=p_token_hash;
  select expires_at into banned_until from public.participant_bans
    where workspace_id=r.workspace_id and token_hash=p_token_hash
      and expires_at > now();
  banned := found;
  select * into s from public.room_stats where room_id=r.id;
  select count(*) into waiting from public.questions where room_id=r.id and participant_id=p.id and status='pending';
  if not banned then
    select * into v_survey from public.surveys where room_id=r.id and status in ('live','closed')
      order by (status='live') desc,closed_at desc nulls last,id desc limit 1;
    if found and (v_survey.status='live' or v_survey.results_public) then
      select coalesce(jsonb_agg(a.option_id order by a.option_id),'[]'::jsonb) into v_mine
        from public.survey_answers a where a.survey_id=v_survey.id and a.participant_id=p.id;
      v_survey_json := jsonb_build_object('id',v_survey.id,'question',v_survey.question,'mode',v_survey.mode,'kind',v_survey.kind,
        'status',v_survey.status,'resultsPublic',v_survey.results_public,'mine',v_mine);
      if v_survey.kind='rating' then
        v_survey_json := v_survey_json || jsonb_build_object('ratingMinLabel',v_survey.rating_min_label,'ratingMaxLabel',v_survey.rating_max_label);
      end if;
      if v_survey.status='closed' and v_survey.correct_option_id is not null then
        v_survey_json := v_survey_json || jsonb_build_object('correctOptionId',v_survey.correct_option_id);
      end if;
      if v_survey.kind='word_cloud' then
        v_survey_json := v_survey_json || jsonb_build_object('answered',exists(select 1 from public.survey_text_answers a
          where a.survey_id=v_survey.id and a.participant_id=p.id));
        if v_survey.results_public then
          v_survey_json := v_survey_json || public.survey_results(v_survey.id,r.id);
        end if;
      elsif v_survey.results_public and (v_survey.status='closed' or jsonb_array_length(v_mine)>0) then
        v_survey_json := v_survey_json || public.survey_results(v_survey.id,r.id);
      else
        v_survey_json := v_survey_json || jsonb_build_object('options',(
          select coalesce(jsonb_agg(jsonb_build_object('id',o.id,'label',o.label,'position',o.position)
            || case when v_survey.kind='rating' then jsonb_build_object('score',o.score) else '{}'::jsonb end
            order by o.position,o.id),'[]'::jsonb) from public.survey_options o where o.survey_id=v_survey.id));
      end if;
    end if;
  end if;
  return jsonb_build_object(
    'room',jsonb_build_object('code',r.code,'name',r.name,'status',r.status,'cap',r.participant_cap,
      'moderated',r.moderated,'opened_at',r.opened_at,'closed_at',r.closed_at,'starts_at',r.starts_at,'starts_tz',r.starts_tz,
      'here',case when banned then 0 else coalesce(s.here_now,0) end,
      'questionCount',case when banned then 0 else coalesce(s.question_count,0) end),
    'questions',case when banned then '[]'::jsonb else public.question_feed(r.id,p.id,false,p_sort,p_after,p_limit,null) end,
    'visitorName',p.display_name,'banned',banned,'bannedUntil',banned_until,
    'waitingOnModeration',case when banned then 0 else waiting end,'survey',v_survey_json);
end; $$;

revoke all on function public.lock_participant(uuid,uuid) from public,anon,authenticated;
revoke all on function public.join_room(uuid,text) from public,anon,authenticated;
revoke all on function public.ban_participant(uuid,uuid,text) from public,anon,authenticated;
revoke all on function public.question_feed(uuid,uuid,boolean,text,jsonb,integer,text) from public,anon,authenticated;
revoke all on function public.public_room_snapshot(text,text,text,jsonb,integer) from public,anon,authenticated;
grant execute on function public.lock_participant(uuid,uuid) to service_role;
grant execute on function public.join_room(uuid,text) to service_role;
grant execute on function public.ban_participant(uuid,uuid,text) to service_role;
grant execute on function public.question_feed(uuid,uuid,boolean,text,jsonb,integer,text) to service_role;
grant execute on function public.public_room_snapshot(text,text,text,jsonb,integer) to service_role;
