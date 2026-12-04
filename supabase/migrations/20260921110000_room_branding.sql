-- K1c: public branding is an opening-time entitlement, never a public Clerk read.
alter table public.rooms add column if not exists branding_enabled boolean not null default false;
create table if not exists public.workspace_logos (
  workspace_id uuid primary key references public.workspaces(id) on delete cascade,
  key uuid not null unique default gen_random_uuid(),
  bytes bytea not null check (octet_length(bytes) between 1 and 262144),
  content_type text not null check (content_type in ('image/png','image/jpeg','image/webp')),
  updated_at timestamptz not null default now()
);
alter table public.workspace_logos enable row level security;
revoke all on public.workspace_logos from public,anon,authenticated;
grant all on public.workspace_logos to service_role;

drop function if exists public.open_room(uuid,text,text,integer,integer,boolean,uuid);
create or replace function public.open_room(
  p_workspace_id uuid, p_code text, p_name text, p_participant_cap integer,
  p_open_limit integer, p_moderated boolean, p_request_id uuid default null, p_branding boolean default false
) returns public.rooms language plpgsql security invoker set search_path = '' as $$
declare v_room public.rooms; v_count integer;
begin
  perform 1 from public.workspaces where id=p_workspace_id for update;
  if not found then raise exception 'workspace_not_found' using errcode='P0002'; end if;
  if p_request_id is not null then
    select * into v_room from public.rooms where workspace_id=p_workspace_id and request_id=p_request_id;
    if found then
      if v_room.name <> p_name or v_room.moderated <> p_moderated then raise exception 'request_conflict'; end if;
      return v_room;
    end if;
  end if;
  if p_open_limit is null or p_open_limit < 1 then raise exception 'invalid_limit'; end if;
  select count(*) into v_count from public.rooms where workspace_id=p_workspace_id and status='open';
  if v_count >= p_open_limit then raise exception 'room_limit_reached' using errcode='P0005'; end if;
  insert into public.rooms(workspace_id,code,name,participant_cap,moderated,request_id,branding_enabled)
    values(p_workspace_id,p_code,p_name,p_participant_cap,p_moderated,p_request_id,coalesce(p_branding,false)) returning * into v_room;
  return v_room;
end; $$;

drop function if exists public.open_prepared_room(uuid,integer,integer);
create or replace function public.open_prepared_room(
  p_room_id uuid, p_participant_cap integer, p_open_limit integer, p_branding boolean default false
) returns public.rooms language plpgsql security invoker set search_path = '' as $$
declare v_room public.rooms; v_workspace uuid; v_count integer;
begin
  select workspace_id into v_workspace from public.rooms where id=p_room_id;
  if not found then raise exception 'room_not_found' using errcode='PT404'; end if;
  -- Same lock as open_room/reopen_room, before locking the room itself.
  perform 1 from public.workspaces where id=v_workspace for update;
  if not found then raise exception 'room_not_found' using errcode='PT404'; end if;
  select * into v_room from public.rooms where id=p_room_id for update;
  if not found then raise exception 'room_not_found' using errcode='PT404'; end if;
  if v_room.status='open' then return v_room; end if;
  if v_room.status <> 'prepared' then raise exception 'room_not_prepared' using errcode='P0002'; end if;
  if p_open_limit is null or p_open_limit < 1 then raise exception 'invalid_limit'; end if;
  select count(*) into v_count from public.rooms where workspace_id=v_workspace and status='open';
  if v_count >= p_open_limit then raise exception 'room_limit_reached' using errcode='P0005'; end if;
  update public.rooms set status='open',opened_at=now(),participant_cap=p_participant_cap,branding_enabled=coalesce(p_branding,false)
    where id=p_room_id returning * into v_room;
  return v_room;
end; $$;

drop function if exists public.reopen_room(uuid,integer);
create or replace function public.reopen_room(p_room_id uuid,p_open_limit integer,
  p_branding boolean default false,p_participant_cap integer default null)
returns public.rooms language plpgsql security invoker set search_path='' as $$
declare r public.rooms; w uuid;
begin
  select workspace_id into w from public.rooms where id=p_room_id;
  if not found then raise exception 'room_not_closed' using errcode='P0002'; end if;
  perform 1 from public.workspaces where id=w for update;
  select * into r from public.rooms where id=p_room_id for update;
  if r.status <> 'closed' then raise exception 'room_not_closed' using errcode='P0002'; end if;
  if p_open_limit is null or p_open_limit < 1 then raise exception 'invalid_limit'; end if;
  if p_participant_cap is null or p_participant_cap < 1 then raise exception 'invalid_limit'; end if;
  if (select count(*) from public.rooms where workspace_id=w and status='open') >= p_open_limit then
    raise exception 'room_limit_reached' using errcode='P0005';
  end if;
  -- A default is needed after p_branding, but an omitted quota is never an allowance.
  update public.rooms set status='open',closed_at=null,purge_after=null,
    branding_enabled=coalesce(p_branding,false),participant_cap=p_participant_cap
    where id=p_room_id returning * into r;
  return r;
end; $$;
create or replace function public.public_room_snapshot(
  p_code text,p_token_hash text default null,p_sort text default 'top',p_after jsonb default null,
  p_limit integer default 50,p_view text default null
) returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare r public.rooms; p public.participants; s record; banned boolean; banned_until timestamptz; waiting integer;
  v_survey public.surveys; v_survey_json jsonb := null; v_mine jsonb; v_snapshot jsonb;
  v_live public.surveys; v_live_json jsonb; v_live_mine jsonb; v_surveys_json jsonb := '[]'::jsonb;
  v_any_live boolean; v_batch timestamptz;
begin
  if p_view is not null and p_view not in ('active','answered') then
    raise exception 'invalid_question_view';
  end if;
  select * into r from public.rooms where code=upper(p_code);
  if not found then return null; end if;
  if r.status='prepared' then
    v_snapshot := jsonb_build_object(
      'room',jsonb_build_object('code',r.code,'name',r.name,'status',r.status,'cap',r.participant_cap,
      'logoKey',case when r.branding_enabled then (select key from public.workspace_logos where workspace_id=r.workspace_id) else null end,
        'moderated',r.moderated,'opened_at',r.opened_at,'closed_at',r.closed_at,
        'starts_at',r.starts_at,'starts_tz',r.starts_tz,'here',0,'questionCount',0),
      'questions','[]'::jsonb,'visitorName',null,'banned',false,'bannedUntil',null,
      'waitingOnModeration',0,'survey',null,'surveys','[]'::jsonb);
    if p_view is null then return v_snapshot; end if;
    return v_snapshot || jsonb_build_object('answeredCount',0);
  end if;
  select * into p from public.participants where room_id=r.id and token_hash=p_token_hash;
  select expires_at into banned_until from public.participant_bans
    where workspace_id=r.workspace_id and token_hash=p_token_hash
      and expires_at > now();
  banned := found;
  select * into s from public.room_stats where room_id=r.id;
  select count(*) into waiting from public.questions where room_id=r.id and participant_id=p.id and status='pending';
  if not banned then
    -- Keep the deployed singular contract byte-for-byte in meaning: one live
    -- survey selected by id descending, otherwise the most recently closed.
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

    select exists(select 1 from public.surveys where room_id=r.id and status='live') into v_any_live;
    if not v_any_live then
      select max(closed_at) into v_batch from public.surveys where room_id=r.id and status='closed';
    end if;

    -- Cards use immutable launch order. Answering changes neither key, so
    -- polling cannot move a card under a participant's thumb. A later launch
    -- appends after cards already on screen; id is the deterministic tie-break.
    for v_live in
      select * from public.surveys where room_id=r.id
        and ((v_any_live and status='live')
          or (not v_any_live and status='closed' and closed_at=v_batch))
      order by launched_at,id
    loop
      if not (v_live.status='live' or v_live.results_public) then continue; end if;
      select coalesce(jsonb_agg(a.option_id order by a.option_id),'[]'::jsonb) into v_live_mine
        from public.survey_answers a where a.survey_id=v_live.id and a.participant_id=p.id;
      v_live_json := jsonb_build_object('id',v_live.id,'question',v_live.question,'mode',v_live.mode,'kind',v_live.kind,
        'status',v_live.status,'resultsPublic',v_live.results_public,'mine',v_live_mine);
      if v_live.kind='rating' then
        v_live_json := v_live_json || jsonb_build_object('ratingMinLabel',v_live.rating_min_label,'ratingMaxLabel',v_live.rating_max_label);
      end if;
      if v_live.status='closed' and v_live.correct_option_id is not null then
        v_live_json := v_live_json || jsonb_build_object('correctOptionId',v_live.correct_option_id);
      end if;
      if v_live.kind='word_cloud' then
        v_live_json := v_live_json || jsonb_build_object('answered',exists(select 1 from public.survey_text_answers a
          where a.survey_id=v_live.id and a.participant_id=p.id));
        if v_live.results_public then
          v_live_json := v_live_json || public.survey_results(v_live.id,r.id);
        end if;
      elsif v_live.results_public and (v_live.status='closed' or jsonb_array_length(v_live_mine)>0) then
        v_live_json := v_live_json || public.survey_results(v_live.id,r.id);
      else
        v_live_json := v_live_json || jsonb_build_object('options',(
          select coalesce(jsonb_agg(jsonb_build_object('id',o.id,'label',o.label,'position',o.position)
            || case when v_live.kind='rating' then jsonb_build_object('score',o.score) else '{}'::jsonb end
            order by o.position,o.id),'[]'::jsonb) from public.survey_options o where o.survey_id=v_live.id));
      end if;
      v_surveys_json := v_surveys_json || jsonb_build_array(v_live_json);
    end loop;
  end if;
  v_snapshot := jsonb_build_object(
    'room',jsonb_build_object('code',r.code,'name',r.name,'status',r.status,'cap',r.participant_cap,
      'logoKey',case when r.branding_enabled then (select key from public.workspace_logos where workspace_id=r.workspace_id) else null end,
      'moderated',r.moderated,'opened_at',r.opened_at,'closed_at',r.closed_at,'starts_at',r.starts_at,'starts_tz',r.starts_tz,
      'here',case when banned then 0 else coalesce(s.here_now,0) end,
      'questionCount',case when banned then 0 else coalesce(s.question_count,0) end),
    'questions',case when banned then '[]'::jsonb else public.question_feed(r.id,p.id,false,p_sort,p_after,p_limit,p_view) end,
    'visitorName',p.display_name,'banned',banned,'bannedUntil',banned_until,
    'waitingOnModeration',case when banned then 0 else waiting end,
    'survey',v_survey_json,'surveys',v_surveys_json);
  if p_view is null then return v_snapshot; end if;
  return v_snapshot || jsonb_build_object(
    'answeredCount',case when banned then 0 else coalesce(s.answered_count,0) end
  );
end; $$;

revoke all on function public.public_room_snapshot(text,text,text,jsonb,integer,text) from public,anon,authenticated;
grant execute on function public.public_room_snapshot(text,text,text,jsonb,integer,text) to service_role;

revoke all on function public.open_room(uuid,text,text,integer,integer,boolean,uuid,boolean) from public,anon,authenticated;
grant execute on function public.open_room(uuid,text,text,integer,integer,boolean,uuid,boolean) to service_role;

revoke all on function public.open_prepared_room(uuid,integer,integer,boolean) from public,anon,authenticated;
grant execute on function public.open_prepared_room(uuid,integer,integer,boolean) to service_role;

revoke all on function public.reopen_room(uuid,integer,boolean,integer) from public,anon,authenticated;
grant execute on function public.reopen_room(uuid,integer,boolean,integer) to service_role;
