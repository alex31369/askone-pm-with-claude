-- K7: display names are screened in every moderation mode. A confident reject
-- creates a workspace-wide 24-hour naming block and strips the same token's
-- current names atomically. Uncertain/provider outcomes create no punishment.

create table if not exists public.participant_name_blocks (
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  token_hash text not null check (token_hash ~ '^[0-9a-f]{64}$'),
  blocked_at timestamptz not null,
  expires_at timestamptz not null,
  model text not null,
  primary key (workspace_id,token_hash),
  constraint participant_name_blocks_positive_window check (expires_at > blocked_at)
);
alter table public.participant_name_blocks enable row level security;
revoke all on table public.participant_name_blocks from public,anon,authenticated;
grant all on table public.participant_name_blocks to service_role;

comment on column public.participant_name_blocks.model is
  'The classifier model whose confident reject caused this block. Server-only AI decision metadata.';
comment on column public.participant_name_blocks.expires_at is
  'Exclusive end of this workspace-wide naming block. Expired rows are retained but ignored by every read.';

create or replace function public.participant_name_block_expiry(p_workspace_id uuid,p_token_hash text)
returns timestamptz language sql stable security invoker set search_path='' as $$
  select b.expires_at from public.participant_name_blocks b
    where b.workspace_id=p_workspace_id and b.token_hash=p_token_hash
      and b.expires_at > now()
$$;

-- Preserve the deployed signature. A clear remains available during a block;
-- setting non-null content rechecks under the same token lock as a sanction, so
-- a race cannot put the rejected name (or a replacement) back on another room.
create or replace function public.set_participant_name(p_room_id uuid,p_participant_id uuid,p_name text)
returns void language plpgsql security invoker set search_path = '' as $$
declare v_p public.participants; v_workspace uuid; v_name text; v_blocked_until timestamptz;
begin
  v_p := public.lock_participant(p_room_id,p_participant_id);
  v_name := nullif(btrim(p_name),'');
  if v_name is not null then
    select r.workspace_id into v_workspace from public.rooms r where r.id=p_room_id;
    select public.participant_name_block_expiry(v_workspace,v_p.token_hash) into v_blocked_until;
    if v_blocked_until is not null then
      raise exception 'participant_name_blocked:%', v_blocked_until using errcode='P0004';
    end if;
  end if;
  update public.participants set display_name=v_name where id=p_participant_id and room_id=p_room_id;
end; $$;

create or replace function public.sanction_participant_name(p_room_id uuid,p_participant_id uuid,p_model text)
returns timestamptz language plpgsql security invoker set search_path = '' as $$
declare v_workspace uuid; v_token text; v_now timestamptz := clock_timestamp(); v_expires timestamptz;
begin
  select r.workspace_id,p.token_hash into v_workspace,v_token
    from public.participants p join public.rooms r on r.id=p.room_id
    where p.id=p_participant_id and p.room_id=p_room_id;
  if v_workspace is null then raise exception 'participant_not_found' using errcode='P0002'; end if;
  if p_model is null or p_model='' then raise exception 'invalid_model'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_workspace::text || ':' || v_token,0));
  v_expires := v_now + interval '24 hours';
  insert into public.participant_name_blocks(workspace_id,token_hash,blocked_at,expires_at,model)
    values(v_workspace,v_token,v_now,v_expires,p_model)
    on conflict(workspace_id,token_hash) do update
      set blocked_at=excluded.blocked_at,expires_at=excluded.expires_at,model=excluded.model;
  update public.participants p set display_name=null
    where p.token_hash=v_token and p.room_id in (
      select r.id from public.rooms r where r.workspace_id=v_workspace
    );
  return v_expires;
end; $$;

create or replace function public.public_room_snapshot(
  p_code text,p_token_hash text default null,p_sort text default 'top',p_after jsonb default null,
  p_limit integer default 50,p_view text default null
) returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare r public.rooms; p public.participants; s record; banned boolean; banned_until timestamptz; name_blocked_until timestamptz; waiting integer;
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
      'questions','[]'::jsonb,'visitorName',null,'banned',false,'bannedUntil',null,'nameBlockedUntil',null,
      'waitingOnModeration',0,'survey',null,'surveys','[]'::jsonb);
    if p_view is null then return v_snapshot; end if;
    return v_snapshot || jsonb_build_object('answeredCount',0);
  end if;
  select * into p from public.participants where room_id=r.id and token_hash=p_token_hash;
  select expires_at into banned_until from public.participant_bans
    where workspace_id=r.workspace_id and token_hash=p_token_hash
      and expires_at > now();
  banned := found;
  select public.participant_name_block_expiry(r.workspace_id,p_token_hash) into name_blocked_until;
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

    -- Cards use immutable launch order. Answering changes neither key, so
    -- polling cannot move a card under a participant's thumb. A later launch
    -- appends after cards already on screen; id is the deterministic tie-break.
    select exists(select 1 from public.surveys where room_id=r.id and status='live') into v_any_live;
    if not v_any_live then
      select max(closed_at) into v_batch from public.surveys where room_id=r.id and status='closed';
    end if;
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
    'visitorName',p.display_name,'banned',banned,'bannedUntil',banned_until,'nameBlockedUntil',name_blocked_until,
    'waitingOnModeration',case when banned then 0 else waiting end,
    'survey',v_survey_json,'surveys',v_surveys_json);
  if p_view is null then return v_snapshot; end if;
  return v_snapshot || jsonb_build_object(
    'answeredCount',case when banned then 0 else coalesce(s.answered_count,0) end
  );
end; $$;

revoke all on function public.participant_name_block_expiry(uuid,text) from public,anon,authenticated;
revoke all on function public.set_participant_name(uuid,uuid,text) from public,anon,authenticated;
revoke all on function public.sanction_participant_name(uuid,uuid,text) from public,anon,authenticated;
revoke all on function public.public_room_snapshot(text,text,text,jsonb,integer,text) from public,anon,authenticated;
grant execute on function public.participant_name_block_expiry(uuid,text) to service_role;
grant execute on function public.set_participant_name(uuid,uuid,text) to service_role;
grant execute on function public.sanction_participant_name(uuid,uuid,text) to service_role;
grant execute on function public.public_room_snapshot(text,text,text,jsonb,integer,text) to service_role;
