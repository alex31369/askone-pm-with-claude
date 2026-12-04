-- Release 011, stage 1b. Apply after prepared_rooms. No public policies.
-- Lock order: workspace/token advisory lock -> room -> survey -> participant/answers.
-- Counts of N are made with the owning row locked. Row invariants are constraints;
-- option cardinality uses a deferred constraint trigger because it spans rows.

do $$ begin
  if not exists (select 1 from pg_catalog.pg_constraint where conrelid='public.participants'::regclass and conname='participants_id_room_key') then
    alter table public.participants add constraint participants_id_room_key unique(id,room_id);
  end if;
end; $$;

create table if not exists public.surveys (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.rooms(id) on delete cascade,
  question text not null constraint surveys_question_check check (char_length(question) between 1 and 200),
  mode text not null constraint surveys_mode_check check (mode in ('single','multiple')),
  results_public boolean not null default false,
  status text not null default 'draft' constraint surveys_status_check check (status in ('draft','live','closed')),
  position integer not null,
  created_at timestamptz not null default now(),
  launched_at timestamptz,
  closed_at timestamptz,
  request_id uuid,
  constraint surveys_launched_check check ((status='draft') = (launched_at is null)),
  constraint surveys_closed_check check ((status='closed') = (closed_at is not null)),
  constraint surveys_id_room_key unique(id,room_id),
  constraint surveys_id_mode_key unique(id,mode)
);
create unique index if not exists surveys_one_live_per_room on public.surveys(room_id) where status='live';
create unique index if not exists surveys_request_key on public.surveys(room_id,request_id) where request_id is not null;
create index if not exists surveys_room_position_idx on public.surveys(room_id,position,id);

create table if not exists public.survey_options (
  id uuid primary key default gen_random_uuid(),
  survey_id uuid not null references public.surveys(id) on delete cascade,
  position integer not null,
  label text not null constraint survey_options_label_check check (char_length(label) between 1 and 80 and label=btrim(label)),
  constraint survey_options_position_key unique(survey_id,position),
  constraint survey_options_label_key unique(survey_id,label),
  constraint survey_options_id_survey_key unique(id,survey_id)
);

create table if not exists public.survey_answers (
  survey_id uuid not null,
  participant_id uuid not null,
  option_id uuid not null,
  room_id uuid not null,
  mode text not null,
  created_at timestamptz not null default now(),
  constraint survey_answers_pkey primary key(survey_id,participant_id,option_id),
  constraint survey_answers_survey_room_fkey foreign key(survey_id,room_id) references public.surveys(id,room_id) on delete cascade,
  constraint survey_answers_participant_room_fkey foreign key(participant_id,room_id) references public.participants(id,room_id) on delete cascade,
  constraint survey_answers_survey_mode_fkey foreign key(survey_id,mode) references public.surveys(id,mode) on delete cascade,
  constraint survey_answers_option_survey_fkey foreign key(option_id,survey_id) references public.survey_options(id,survey_id) on delete cascade
);
create unique index if not exists survey_answers_single_key on public.survey_answers(survey_id,participant_id) where mode='single';
create index if not exists survey_answers_participant_room_idx on public.survey_answers(participant_id,room_id);
create index if not exists survey_answers_option_survey_idx on public.survey_answers(option_id,survey_id);
create index if not exists survey_answers_room_idx on public.survey_answers(room_id);

alter table public.surveys enable row level security;
alter table public.survey_options enable row level security;
alter table public.survey_answers enable row level security;
revoke all on public.surveys,public.survey_options,public.survey_answers from public,anon,authenticated;
grant all on public.surveys,public.survey_options,public.survey_answers to service_role;

-- Deferred so creation/replacement may temporarily have zero options, but a
-- committed survey always has 2..8. Locks serialize direct concurrent writers.
create or replace function public.check_survey_option_count()
returns trigger language plpgsql security invoker set search_path='' as $$
declare v_ids uuid[]; v_id uuid; v_count integer;
begin
  if tg_table_name='surveys' then
    v_ids := array[new.id];
  elsif tg_op='INSERT' then
    v_ids := array[new.survey_id];
  elsif tg_op='DELETE' then
    v_ids := array[old.survey_id];
  else
    v_ids := array[old.survey_id,new.survey_id];
  end if;
  for v_id in select distinct x from unnest(v_ids) x order by x loop
    perform 1 from public.surveys where id=v_id for no key update;
    -- A deleted parent needs no children; allow survey/workspace cascades.
    if found then
      select count(*) into v_count from public.survey_options where survey_id=v_id;
      if v_count not between 2 and 8 then
        raise exception 'survey_options_count' using errcode='23514',constraint='survey_options_count';
      end if;
    end if;
  end loop;
  return null;
end; $$;
drop trigger if exists surveys_options_count on public.surveys;
create constraint trigger surveys_options_count after insert on public.surveys
  deferrable initially deferred for each row execute function public.check_survey_option_count();
drop trigger if exists survey_options_count on public.survey_options;
create constraint trigger survey_options_count after insert or update or delete on public.survey_options
  deferrable initially deferred for each row execute function public.check_survey_option_count();

create or replace function public.create_survey(
  p_room_id uuid,p_question text,p_mode text,p_results_public boolean,p_options text[],p_request_id uuid default null
) returns public.surveys language plpgsql security invoker set search_path='' as $$
declare v_s public.surveys; v_options text[]; v_count integer; v_position integer;
begin
  perform 1 from public.rooms where id=p_room_id for update;
  if not found then raise exception 'room_not_found' using errcode='PT404'; end if;
  if p_request_id is not null then
    select * into v_s from public.surveys where room_id=p_room_id and request_id=p_request_id;
    -- A11: fields may have been edited since creation; replay is the resource.
    if found then return v_s; end if;
  end if;
  select count(*),coalesce(max(position),0)+1 into v_count,v_position from public.surveys where room_id=p_room_id;
  if v_count >= 50 then raise exception 'survey_limit_reached' using errcode='P0005'; end if;
  if p_options is null or coalesce(array_ndims(p_options),0) <> 1 or cardinality(p_options) not between 2 and 8 then
    raise exception 'invalid_survey_options';
  end if;
  select array_agg(btrim(label) order by ordinal) into v_options from unnest(p_options) with ordinality o(label,ordinal);
  if exists(select 1 from unnest(v_options) label where label is null or char_length(label) not between 1 and 80)
     or (select count(distinct label) from unnest(v_options) label) <> cardinality(v_options) then
    raise exception 'invalid_survey_options';
  end if;
  insert into public.surveys(room_id,question,mode,results_public,position,request_id)
    values(p_room_id,btrim(p_question),p_mode,p_results_public,v_position,p_request_id) returning * into v_s;
  insert into public.survey_options(survey_id,position,label)
    select v_s.id,ordinal::integer,label from unnest(v_options) with ordinality o(label,ordinal);
  return v_s;
end; $$;

create or replace function public.update_survey(
  p_survey_id uuid,p_room_id uuid,p_question text,p_mode text,p_results_public boolean,p_options text[]
) returns public.surveys language plpgsql security invoker set search_path='' as $$
declare v_s public.surveys; v_options text[];
begin
  perform 1 from public.rooms where id=p_room_id for share;
  select * into v_s from public.surveys where id=p_survey_id and room_id=p_room_id for update;
  if not found then raise exception 'survey_not_found' using errcode='PT404'; end if;
  if v_s.status <> 'draft' then raise exception 'survey_not_draft'; end if;
  if p_options is null or coalesce(array_ndims(p_options),0) <> 1 or cardinality(p_options) not between 2 and 8 then
    raise exception 'invalid_survey_options';
  end if;
  select array_agg(btrim(label) order by ordinal) into v_options from unnest(p_options) with ordinality o(label,ordinal);
  if exists(select 1 from unnest(v_options) label where label is null or char_length(label) not between 1 and 80)
     or (select count(distinct label) from unnest(v_options) label) <> cardinality(v_options) then
    raise exception 'invalid_survey_options';
  end if;
  update public.surveys set question=btrim(p_question),mode=p_mode,results_public=p_results_public where id=v_s.id returning * into v_s;
  delete from public.survey_options where survey_id=v_s.id;
  insert into public.survey_options(survey_id,position,label)
    select v_s.id,ordinal::integer,label from unnest(v_options) with ordinality o(label,ordinal);
  return v_s;
end; $$;

create or replace function public.set_survey_results_public(p_survey_id uuid,p_room_id uuid,p_public boolean)
returns public.surveys language plpgsql security invoker set search_path='' as $$
declare v_s public.surveys;
begin
  perform 1 from public.rooms where id=p_room_id for share;
  select * into v_s from public.surveys where id=p_survey_id and room_id=p_room_id for update;
  if not found then raise exception 'survey_not_found' using errcode='PT404'; end if;
  update public.surveys set results_public=p_public where id=v_s.id returning * into v_s;
  return v_s;
end; $$;

create or replace function public.launch_survey(p_survey_id uuid,p_room_id uuid)
returns public.surveys language plpgsql security invoker set search_path='' as $$
declare v_s public.surveys; v_status text;
begin
  select status into v_status from public.rooms where id=p_room_id for share;
  select * into v_s from public.surveys where id=p_survey_id and room_id=p_room_id for update;
  if not found then raise exception 'survey_not_found' using errcode='PT404'; end if;
  if v_status <> 'open' then raise exception 'room_not_open' using errcode='P0002'; end if;
  if v_s.status='live' then return v_s; end if;
  if v_s.status <> 'draft' then raise exception 'survey_not_draft'; end if;
  update public.surveys set status='live',launched_at=now() where id=v_s.id returning * into v_s;
  return v_s;
end; $$;

create or replace function public.close_survey(p_survey_id uuid,p_room_id uuid)
returns public.surveys language plpgsql security invoker set search_path='' as $$
declare v_s public.surveys;
begin
  perform 1 from public.rooms where id=p_room_id for share;
  select * into v_s from public.surveys where id=p_survey_id and room_id=p_room_id for update;
  if not found then raise exception 'survey_not_found' using errcode='PT404'; end if;
  if v_s.status='closed' then return v_s; end if;
  if v_s.status <> 'live' then raise exception 'survey_not_live'; end if;
  update public.surveys set status='closed',closed_at=now() where id=v_s.id returning * into v_s;
  return v_s;
end; $$;

create or replace function public.delete_survey(p_survey_id uuid,p_room_id uuid)
returns void language plpgsql security invoker set search_path='' as $$
declare v_s public.surveys;
begin
  perform 1 from public.rooms where id=p_room_id for share;
  select * into v_s from public.surveys where id=p_survey_id and room_id=p_room_id for update;
  if not found then raise exception 'survey_not_found' using errcode='PT404'; end if;
  if v_s.status <> 'draft' then raise exception 'survey_not_draft'; end if;
  delete from public.surveys where id=v_s.id;
end; $$;

create or replace function public.answer_survey(p_survey_id uuid,p_participant_id uuid,p_option_ids uuid[])
returns void language plpgsql security invoker set search_path='' as $$
declare v_room uuid; v_s public.surveys; v_options uuid[]; v_existing uuid[];
begin
  select room_id into v_room from public.surveys where id=p_survey_id;
  if not found then raise exception 'survey_not_found' using errcode='PT404'; end if;
  begin
    perform public.lock_participant(v_room,p_participant_id);
  exception when no_data_found then
    -- Preserve the existing admission checks, but give a forged identity the
    -- same HTTP 404 as a missing survey rather than PostgreSQL's default 500.
    if sqlerrm='question_not_in_room' then
      raise exception 'question_not_in_room' using errcode='PT404';
    end if;
    -- Other admission refusals are lifecycle errors, not forged identities;
    -- keep their established message/code for the application error mapping.
    raise;
  end;
  select * into v_s from public.surveys where id=p_survey_id and room_id=v_room for share;
  if not found then raise exception 'survey_not_found' using errcode='PT404'; end if;
  if v_s.status <> 'live' then raise exception 'survey_not_live'; end if;
  if p_option_ids is null or coalesce(array_ndims(p_option_ids),0) <> 1 or cardinality(p_option_ids) not between 1 and 8 then
    raise exception 'invalid_survey_answer';
  end if;
  select array_agg(distinct id order by id) into v_options from unnest(p_option_ids) id;
  if cardinality(v_options) <> cardinality(p_option_ids) or array_position(v_options,null) is not null
     or (v_s.mode='single' and cardinality(v_options) <> 1) then raise exception 'invalid_survey_answer'; end if;
  if exists(select 1 from unnest(v_options) chosen(option_id) where not exists(
    select 1 from public.survey_options o where o.id=chosen.option_id and o.survey_id=v_s.id
  )) then raise exception 'survey_option_not_found' using errcode='PT404'; end if;
  select array_agg(option_id order by option_id) into v_existing from public.survey_answers
    where survey_id=v_s.id and participant_id=p_participant_id;
  if v_existing is not null then
    if v_existing=v_options then return; end if;
    raise exception 'already_answered';
  end if;
  insert into public.survey_answers(survey_id,participant_id,option_id,room_id,mode)
    select v_s.id,p_participant_id,id,v_s.room_id,v_s.mode from unnest(v_options) id;
end; $$;

create or replace function public.survey_results(p_survey_id uuid,p_room_id uuid)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
begin
  if not exists(select 1 from public.surveys where id=p_survey_id and room_id=p_room_id) then
    raise exception 'survey_not_found' using errcode='PT404';
  end if;
  return jsonb_build_object(
    'respondents',(select count(distinct participant_id) from public.survey_answers where survey_id=p_survey_id),
    'options',(select coalesce(jsonb_agg(jsonb_build_object('id',o.id,'label',o.label,'position',o.position,
      'count',(select count(*) from public.survey_answers a where a.survey_id=p_survey_id and a.option_id=o.id)) order by o.position,o.id),'[]'::jsonb)
      from public.survey_options o where o.survey_id=p_survey_id)
  );
end; $$;

create or replace function public.room_report(p_room_id uuid)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare v_participants bigint; v_engaged bigint;
begin
  if not exists(select 1 from public.rooms where id=p_room_id) then raise exception 'room_not_found' using errcode='PT404'; end if;
  select count(*) into v_participants from public.participants where room_id=p_room_id;
  select count(*) into v_engaged from (
    select q.participant_id from public.questions q join public.participants p on p.id=q.participant_id and p.room_id=p_room_id where q.room_id=p_room_id
    union select v.participant_id from public.votes v join public.questions q on q.id=v.question_id
      join public.participants p on p.id=v.participant_id and p.room_id=p_room_id where q.room_id=p_room_id
    union select a.participant_id from public.survey_answers a where a.room_id=p_room_id
  ) engaged;
  return jsonb_build_object(
    'participants',v_participants,'engaged',v_engaged,
    'engagedPercent',case when v_participants=0 then null else 100.0*v_engaged/v_participants end,
    'questions',(select jsonb_build_object('approved',count(*) filter(where status='approved'),
      'answered',count(*) filter(where status='answered'),'waiting',count(*) filter(where status='pending'),
      'hidden',count(*) filter(where status='hidden')) from public.questions where room_id=p_room_id),
    'upvotes',(select coalesce(sum(vote_count),0) from public.questions where room_id=p_room_id and status <> 'hidden'),
    'askers',(select count(distinct q.participant_id) from public.questions q join public.participants p on p.id=q.participant_id and p.room_id=p_room_id where q.room_id=p_room_id),
    'votingNow',(select count(distinct v.participant_id) from public.votes v join public.questions q on q.id=v.question_id
      join public.participants p on p.id=v.participant_id and p.room_id=p_room_id where q.room_id=p_room_id),
    'surveys',(select coalesce(jsonb_agg(jsonb_build_object('id',s.id,'question',s.question,'mode',s.mode,
      'status',s.status,'position',s.position,'resultsPublic',s.results_public) || public.survey_results(s.id,p_room_id)
      order by s.position,s.id),'[]'::jsonb) from public.surveys s where s.room_id=p_room_id)
  );
end; $$;

-- A5: same receipt contract, plus prepared refusal and atomic survey close.
create or replace function public.close_room(p_room_id uuid,p_recipient_hash text)
returns public.close_emails language plpgsql security invoker set search_path='' as $$
declare v_room public.rooms; v_mail public.close_emails; v_now timestamptz := clock_timestamp();
begin
  select * into v_room from public.rooms where id=p_room_id for update;
  if not found then raise exception 'room_not_found'; end if;
  if v_room.status='prepared' then raise exception 'room_not_open' using errcode='P0002'; end if;
  if v_room.status='open' then
    update public.rooms set status='closed',closed_at=v_now,purge_after=v_now+interval '30 days'
      where id=p_room_id returning * into v_room;
    update public.surveys set status='closed',closed_at=v_now where room_id=p_room_id and status='live';
  end if;
  select * into v_mail from public.close_emails where room_id=p_room_id and closed_at=v_room.closed_at;
  if found then return v_mail; end if;
  insert into public.close_emails(room_id,closed_at,recipient_hash,room_name,questions)
    select v_room.id,v_room.closed_at,p_recipient_hash,v_room.name,
      coalesce((select jsonb_agg(jsonb_build_object(
        'body',q.body,'display_name',p.display_name,'status',q.status,'vote_count',q.vote_count,
        'pinned',q.pinned,'created_at',q.created_at) order by q.created_at,q.id)
        from public.questions q left join public.participants p on p.id=q.participant_id
        where q.room_id=p_room_id and q.status in ('pending','approved','answered')),'[]'::jsonb)
    returning * into v_mail;
  return v_mail;
end; $$;

create or replace function public.public_room_snapshot(
  p_code text,p_token_hash text default null,p_sort text default 'top',p_after jsonb default null,p_limit integer default 50
) returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare r public.rooms; p public.participants; s record; banned boolean; waiting integer;
  v_survey public.surveys; v_survey_json jsonb := null;
begin
  select * into r from public.rooms where code=upper(p_code);
  if not found then return null; end if;
  if r.status='prepared' then
    return jsonb_build_object(
      'room',jsonb_build_object('code',r.code,'name',r.name,'status',r.status,'cap',r.participant_cap,
        'moderated',r.moderated,'opened_at',r.opened_at,'closed_at',r.closed_at,
        'starts_at',r.starts_at,'starts_tz',r.starts_tz,'here',0,'questionCount',0),
      'questions','[]'::jsonb,'visitorName',null,'banned',false,'waitingOnModeration',0,'survey',null);
  end if;
  select * into p from public.participants where room_id=r.id and token_hash=p_token_hash;
  select exists(select 1 from public.participant_bans where workspace_id=r.workspace_id and token_hash=p_token_hash) into banned;
  select * into s from public.room_stats where room_id=r.id;
  select count(*) into waiting from public.questions where room_id=r.id and participant_id=p.id and status='pending';
  if not banned then
    select * into v_survey from public.surveys where room_id=r.id and status in ('live','closed')
      order by (status='live') desc,closed_at desc nulls last,id desc limit 1;
    -- Pick latest first; a private latest close must not resurrect an older poll.
    if found and (v_survey.status='live' or v_survey.results_public) then
      v_survey_json := jsonb_build_object('id',v_survey.id,'question',v_survey.question,'mode',v_survey.mode,
        'status',v_survey.status,'resultsPublic',v_survey.results_public,
        'mine',(select coalesce(jsonb_agg(a.option_id order by a.option_id),'[]'::jsonb) from public.survey_answers a
          where a.survey_id=v_survey.id and a.participant_id=p.id));
      if v_survey.results_public then
        v_survey_json := v_survey_json || public.survey_results(v_survey.id,r.id);
      else
        v_survey_json := v_survey_json || jsonb_build_object('options',(
          select coalesce(jsonb_agg(jsonb_build_object('id',o.id,'label',o.label,'position',o.position)
            order by o.position,o.id),'[]'::jsonb) from public.survey_options o where o.survey_id=v_survey.id));
      end if;
    end if;
  end if;
  return jsonb_build_object(
    'room',jsonb_build_object('code',r.code,'name',r.name,'status',r.status,'cap',r.participant_cap,
      'moderated',r.moderated,'opened_at',r.opened_at,'closed_at',r.closed_at,'starts_at',r.starts_at,'starts_tz',r.starts_tz,
      'here',case when banned then 0 else coalesce(s.here_now,0) end,
      'questionCount',case when banned then 0 else coalesce(s.question_count,0) end),
    'questions',case when banned then '[]'::jsonb else public.question_feed(r.id,p.id,false,p_sort,p_after,p_limit) end,
    'visitorName',p.display_name,'banned',banned,'waitingOnModeration',case when banned then 0 else waiting end,'survey',v_survey_json);
end; $$;

revoke all on function public.check_survey_option_count() from public,anon,authenticated;
revoke all on function public.create_survey(uuid,text,text,boolean,text[],uuid) from public,anon,authenticated;
revoke all on function public.update_survey(uuid,uuid,text,text,boolean,text[]) from public,anon,authenticated;
revoke all on function public.set_survey_results_public(uuid,uuid,boolean) from public,anon,authenticated;
revoke all on function public.launch_survey(uuid,uuid) from public,anon,authenticated;
revoke all on function public.close_survey(uuid,uuid) from public,anon,authenticated;
revoke all on function public.delete_survey(uuid,uuid) from public,anon,authenticated;
revoke all on function public.answer_survey(uuid,uuid,uuid[]) from public,anon,authenticated;
revoke all on function public.survey_results(uuid,uuid) from public,anon,authenticated;
revoke all on function public.room_report(uuid) from public,anon,authenticated;
revoke all on function public.close_room(uuid,text) from public,anon,authenticated;
revoke all on function public.public_room_snapshot(text,text,text,jsonb,integer) from public,anon,authenticated;
grant execute on function public.check_survey_option_count() to service_role;
grant execute on function public.create_survey(uuid,text,text,boolean,text[],uuid) to service_role;
grant execute on function public.update_survey(uuid,uuid,text,text,boolean,text[]) to service_role;
grant execute on function public.set_survey_results_public(uuid,uuid,boolean) to service_role;
grant execute on function public.launch_survey(uuid,uuid) to service_role;
grant execute on function public.close_survey(uuid,uuid) to service_role;
grant execute on function public.delete_survey(uuid,uuid) to service_role;
grant execute on function public.answer_survey(uuid,uuid,uuid[]) to service_role;
grant execute on function public.survey_results(uuid,uuid) to service_role;
grant execute on function public.room_report(uuid) to service_role;
grant execute on function public.close_room(uuid,text) to service_role;
grant execute on function public.public_room_snapshot(text,text,text,jsonb,integer) to service_role;
