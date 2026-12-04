-- J1b: compensate J1a's private-quiz selection and add immutable word-cloud responses.
-- Never edit the applied J1a migration.
-- Explicit Unicode White_Space plus BOM matches the application's normalizer;
-- POSIX space includes the database's SQL whitespace classifications too.
create or replace function public.normalize_survey_text(p_text text)
returns text language sql immutable strict security invoker set search_path='' as $$
  select btrim(regexp_replace(p_text,
    U&'[[:space:]\0085\00A0\1680\2000-\200A\2028\2029\202F\205F\3000\FEFF]+',' ','g'));
$$;
alter table public.surveys drop constraint if exists surveys_id_room_kind_key;
alter table public.surveys add constraint surveys_id_room_kind_key unique(id,room_id,kind);

create table if not exists public.survey_text_answers (
  survey_id uuid not null,
  participant_id uuid not null,
  room_id uuid not null,
  kind text not null default 'word_cloud',
  body text not null,
  status text not null default 'approved',
  created_at timestamptz not null default clock_timestamp(),
  constraint survey_text_answers_pkey primary key(survey_id,participant_id),
  constraint survey_text_answers_survey_room_kind_fkey foreign key(survey_id,room_id,kind)
    references public.surveys(id,room_id,kind) on delete cascade,
  constraint survey_text_answers_participant_room_fkey foreign key(participant_id,room_id)
    references public.participants(id,room_id) on delete cascade,
  constraint survey_text_answers_kind_check check(kind='word_cloud'),
  constraint survey_text_answers_status_check check(status in ('approved','hidden')),
  constraint survey_text_answers_body_check check(char_length(body) between 1 and 40
    and body=public.normalize_survey_text(body))
);
create index if not exists survey_text_answers_participant_idx on public.survey_text_answers(participant_id,room_id);
alter table public.survey_text_answers enable row level security;
revoke all on table public.survey_text_answers from public,anon,authenticated;
grant all on table public.survey_text_answers to service_role;

-- Identity, content and creation order are immutable even for direct updates.
-- Status may only move approved -> hidden; retries never resurrect a hidden entry.
create or replace function public.check_survey_text_immutable()
returns trigger language plpgsql security invoker set search_path='' as $$
begin
  if new.survey_id is distinct from old.survey_id
    or new.participant_id is distinct from old.participant_id or new.room_id is distinct from old.room_id
    or new.kind is distinct from old.kind or new.body is distinct from old.body
    or new.created_at is distinct from old.created_at or (old.status='hidden' and new.status<>'hidden') then
    raise exception 'survey_text_immutable' using errcode='23514';
  end if;
  return new;
end; $$;
drop trigger if exists survey_text_answers_immutable on public.survey_text_answers;
create trigger survey_text_answers_immutable before update on public.survey_text_answers
  for each row execute function public.check_survey_text_immutable();

create or replace function public.answer_word_cloud(p_survey_id uuid,p_participant_id uuid,p_text text)
returns void language plpgsql security invoker set search_path='' as $$
declare v_room uuid; v_s public.surveys; v_text text; v_existing text;
begin
  select room_id into v_room from public.surveys where id=p_survey_id;
  if not found then raise exception 'survey_not_found' using errcode='PT404'; end if;
  begin
    perform public.lock_participant(v_room,p_participant_id);
  exception when no_data_found then
    if sqlerrm='question_not_in_room' then raise exception 'question_not_in_room' using errcode='PT404'; end if;
    raise;
  end;
  select * into v_s from public.surveys where id=p_survey_id and room_id=v_room for share;
  if not found then raise exception 'survey_not_found' using errcode='PT404'; end if;
  if v_s.kind<>'word_cloud' then raise exception 'invalid_survey_answer'; end if;
  if v_s.status<>'live' then raise exception 'survey_not_live'; end if;
  v_text := public.normalize_survey_text(p_text);
  if v_text is null or char_length(v_text) not between 1 and 40 then raise exception 'invalid_survey_text'; end if;
  select body into v_existing from public.survey_text_answers where survey_id=v_s.id and participant_id=p_participant_id;
  if found then
    if v_existing=v_text then return; end if;
    raise exception 'already_answered';
  end if;
  insert into public.survey_text_answers(survey_id,participant_id,room_id,body)
    values(v_s.id,p_participant_id,v_s.room_id,v_text);
end; $$;

create or replace function public.hide_survey_text(p_room_id uuid,p_survey_id uuid,p_participant_id uuid)
returns void language plpgsql security invoker set search_path='' as $$
begin
  update public.survey_text_answers set status='hidden'
    where participant_id=p_participant_id and survey_id=p_survey_id and room_id=p_room_id;
  if not found then raise exception 'survey_text_not_found' using errcode='PT404'; end if;
end; $$;



create or replace function public.survey_results(p_survey_id uuid,p_room_id uuid)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare v_kind text; v_result jsonb;
begin
  select kind into v_kind from public.surveys where id=p_survey_id and room_id=p_room_id;
  if not found then raise exception 'survey_not_found' using errcode='PT404'; end if;
  if v_kind='word_cloud' then
    return jsonb_build_object('kind',v_kind,'options','[]'::jsonb,
      'respondents',(select count(*) from public.survey_text_answers where survey_id=p_survey_id and status='approved'),
      'words',(select coalesce(jsonb_agg(jsonb_build_object('word',g.word,'count',g.total) order by g.total desc,lower(g.word),g.word),'[]'::jsonb)
        from (select (array_agg(body order by created_at,participant_id))[1] as word,count(*) as total
          from public.survey_text_answers where survey_id=p_survey_id and status='approved' group by lower(body)) g));
  end if;
  v_result := jsonb_build_object('kind',v_kind,
    'respondents',(select count(distinct participant_id) from public.survey_answers where survey_id=p_survey_id),
    'options',(select coalesce(jsonb_agg(jsonb_build_object('id',o.id,'label',o.label,'position',o.position,
      'count',(select count(*) from public.survey_answers a where a.survey_id=p_survey_id and a.option_id=o.id))
      || case when v_kind='rating' then jsonb_build_object('score',o.score) else '{}'::jsonb end
      order by o.position,o.id),'[]'::jsonb) from public.survey_options o where o.survey_id=p_survey_id));
  if v_kind='rating' then
    -- score is the measurement; label and presentation order never enter this calculation.
    v_result := v_result || jsonb_build_object('average',(select avg(o.score)
      from public.survey_answers a join public.survey_options o on o.id=a.option_id and o.survey_id=a.survey_id
      where a.survey_id=p_survey_id));
  end if;
  return v_result;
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
    union select a.participant_id from public.survey_text_answers a where a.room_id=p_room_id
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
    'surveys',(select coalesce(jsonb_agg(jsonb_build_object('id',s.id,'question',s.question,'mode',s.mode,'kind',s.kind,
      'correctOptionId',s.correct_option_id,'ratingMinLabel',s.rating_min_label,'ratingMaxLabel',s.rating_max_label,
      'status',s.status,'position',s.position,'resultsPublic',s.results_public) || public.survey_results(s.id,p_room_id)
      || case when s.kind='word_cloud' then jsonb_build_object('submissions',(
        select coalesce(jsonb_agg(jsonb_build_object('participantId',a.participant_id,'text',a.body,'status',a.status) order by a.created_at,a.participant_id),'[]'::jsonb)
        from public.survey_text_answers a where a.survey_id=s.id)) else '{}'::jsonb end
      order by s.position,s.id),'[]'::jsonb) from public.surveys s where s.room_id=p_room_id)
  );
end; $$;

create or replace function public.public_room_snapshot(
  p_code text,p_token_hash text default null,p_sort text default 'top',p_after jsonb default null,p_limit integer default 50
) returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare r public.rooms; p public.participants; s record; banned boolean; waiting integer;
  v_survey public.surveys; v_survey_json jsonb := null; v_mine jsonb;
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
      select coalesce(jsonb_agg(a.option_id order by a.option_id),'[]'::jsonb) into v_mine
        from public.survey_answers a where a.survey_id=v_survey.id and a.participant_id=p.id;
      v_survey_json := jsonb_build_object('id',v_survey.id,'question',v_survey.question,'mode',v_survey.mode,'kind',v_survey.kind,
        'status',v_survey.status,'resultsPublic',v_survey.results_public,'mine',v_mine);
      if v_survey.kind='rating' then
        v_survey_json := v_survey_json || jsonb_build_object('ratingMinLabel',v_survey.rating_min_label,'ratingMaxLabel',v_survey.rating_max_label);
      end if;
      -- Selection requires revealed results after closure, including quizzes.
      -- Keep the answer-key serialization guarded strictly by closure.
      if v_survey.status='closed' and v_survey.correct_option_id is not null then
        v_survey_json := v_survey_json || jsonb_build_object('correctOptionId',v_survey.correct_option_id);
      end if;
      -- A reveal cannot influence a visitor's live answer. A closed survey has
      -- no answer left to influence, so nonrespondents may read revealed totals.
      -- A private live cloud keeps its question and answered receipt so phones
      -- can still submit, but omits the aggregate from every public surface.
      -- Unticking results_public is the emergency word hide; closing stops input.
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
    'questions',case when banned then '[]'::jsonb else public.question_feed(r.id,p.id,false,p_sort,p_after,p_limit) end,
    'visitorName',p.display_name,'banned',banned,'waitingOnModeration',case when banned then 0 else waiting end,'survey',v_survey_json);
end; $$;

create or replace function public.ban_participant(p_room_id uuid,p_participant_id uuid,p_banned_by text)
returns integer language plpgsql security invoker set search_path = '' as $$
declare v_workspace uuid; v_token text; v_count integer;
begin
  select r.workspace_id,p.token_hash into v_workspace,v_token
    from public.participants p join public.rooms r on r.id=p.room_id
    where p.id=p_participant_id and p.room_id=p_room_id;
  if v_workspace is null then raise exception 'participant_not_found' using errcode='P0002'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_workspace::text || ':' || v_token,0));
  insert into public.participant_bans(workspace_id,token_hash,banned_by)
    values(v_workspace,v_token,p_banned_by) on conflict do nothing;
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
  get diagnostics v_count = row_count;
  -- Same token lock as text writes: a concurrent response cannot escape this ban.
  update public.survey_text_answers a set status='hidden'
    where a.status='approved' and a.participant_id in (
      select p.id from public.participants p join public.rooms r on r.id=p.room_id
      where r.workspace_id=v_workspace and p.token_hash=v_token);
  return v_count;
end; $$;

create or replace function public.schema_catalog()
returns jsonb language sql stable security invoker set search_path = '' as $$
  with public_schema as (
    select oid from pg_catalog.pg_namespace where nspname='public'
  ), relations as (
    select c.oid,c.relname::text as name,c.relkind,c.relowner,c.relacl,c.relrowsecurity,c.reloptions
      from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid=c.relnamespace
      where n.nspname='public' and c.relkind in ('r','p','v','m','f')
  ), routines as (
    select p.* from pg_catalog.pg_proc p join public_schema n on n.oid=p.pronamespace
  ), creators as (
    select oid from pg_catalog.pg_roles where rolname='postgres'
    union select relowner from relations
    union select proowner from routines
    union select d.defaclrole from pg_catalog.pg_default_acl d
      where d.defaclobjtype in ('r','f') and (
        d.defaclnamespace=(select oid from public_schema)
        or (d.defaclnamespace=0 and pg_catalog.has_schema_privilege(d.defaclrole,(select oid from public_schema),'CREATE')))
  ), creator_types as (
    select c.oid as owner_id,k.kind from creators c cross join (values ('r'),('f')) k(kind)
  ), default_sources as (
    select c.owner_id,c.kind,'global'::text as scope,d.oid is not null as configured,
      coalesce(d.defaclacl,pg_catalog.acldefault(c.kind::"char",c.owner_id)) as acl
      from creator_types c left join pg_catalog.pg_default_acl d
        on d.defaclrole=c.owner_id and d.defaclobjtype::text=c.kind and d.defaclnamespace=0
    union all
    select c.owner_id,c.kind,'public'::text,d.oid is not null,
      coalesce(d.defaclacl,'{}'::pg_catalog.aclitem[])
      from creator_types c left join pg_catalog.pg_default_acl d
        on d.defaclrole=c.owner_id and d.defaclobjtype::text=c.kind and d.defaclnamespace=(select oid from public_schema)
  ), default_grants as (
    select d.owner_id,d.kind,a.grantee,a.privilege_type
      from default_sources d cross join lateral pg_catalog.aclexplode(d.acl) a
  ), column_targets(table_name,column_name) as (values
    ('survey_text_answers','survey_id'),('survey_text_answers','participant_id'),
    ('survey_text_answers','room_id'),('survey_text_answers','kind'),('survey_text_answers','body'),
    ('survey_text_answers','status'),('survey_text_answers','created_at'),
    ('rooms','created_at'),('rooms','opened_at'),('rooms','starts_at'),('rooms','starts_tz'),
    ('surveys','kind'),('surveys','correct_option_id'),('surveys','rating_min_label'),('surveys','rating_max_label'),
    ('survey_options','score'),('surveys','id'),('surveys','room_id'),('surveys','question'),('surveys','mode'),
    ('surveys','results_public'),('surveys','status'),('surveys','position'),('surveys','created_at'),
    ('survey_options','id'),('survey_options','survey_id'),('survey_options','position'),('survey_options','label'),
    ('survey_answers','survey_id'),('survey_answers','participant_id'),('survey_answers','option_id'),
    ('survey_answers','room_id'),('survey_answers','mode'),('survey_answers','created_at')
  ), constraint_targets(table_name,constraint_name) as (values
    ('surveys','surveys_id_room_kind_key'),('survey_text_answers','survey_text_answers_pkey'),
    ('survey_text_answers','survey_text_answers_survey_room_kind_fkey'),
    ('survey_text_answers','survey_text_answers_participant_room_fkey'),('survey_text_answers','survey_text_answers_kind_check'),
    ('survey_text_answers','survey_text_answers_status_check'),('survey_text_answers','survey_text_answers_body_check'),
    ('rooms','rooms_status_check'),('rooms','rooms_opened_matches_status'),('rooms','rooms_starts_pair_check'),
    ('participants','participants_id_room_key'),
    ('surveys','surveys_kind_shape_check'),('surveys','surveys_rating_labels_check'),('surveys','surveys_correct_option_fkey'),
    ('survey_options','survey_options_score_check'),('surveys','surveys_pkey'),('surveys','surveys_room_id_fkey'),('surveys','surveys_question_check'),
    ('surveys','surveys_mode_check'),('surveys','surveys_status_check'),('surveys','surveys_launched_check'),
    ('surveys','surveys_closed_check'),('surveys','surveys_id_room_key'),('surveys','surveys_id_mode_key'),
    ('survey_options','survey_options_pkey'),('survey_options','survey_options_survey_id_fkey'),
    ('survey_options','survey_options_label_check'),('survey_options','survey_options_position_key'),
    ('survey_options','survey_options_label_key'),('survey_options','survey_options_id_survey_key'),
    ('survey_answers','survey_answers_pkey'),('survey_answers','survey_answers_survey_room_fkey'),
    ('survey_answers','survey_answers_participant_room_fkey'),('survey_answers','survey_answers_survey_mode_fkey'),
    ('survey_answers','survey_answers_option_survey_fkey')
  ), index_targets(name) as (values
    ('survey_options_score_key'),('surveys_correct_option_idx'),('rooms_request_key'),('surveys_one_live_per_room'),('surveys_request_key'),('survey_answers_single_key')
  ), trigger_targets(table_name,trigger_name) as (values
    ('survey_text_answers','survey_text_answers_immutable'),
    ('surveys','surveys_options_count'),('survey_options','survey_options_count')
  )
  select jsonb_build_object(
    'relations',(select coalesce(jsonb_agg(jsonb_build_object(
      'name',r.name,'kind',r.relkind,'owner',pg_catalog.pg_get_userbyid(r.relowner),'rls',r.relrowsecurity,
      'securityInvoker',coalesce('security_invoker=true'=any(r.reloptions),false),
      'policyCount',(select count(*) from pg_catalog.pg_policy p where p.polrelid=r.oid),
      'publicPrivileges',(select coalesce(jsonb_agg(a.privilege_type order by a.privilege_type),'[]'::jsonb)
        from pg_catalog.aclexplode(coalesce(r.relacl,pg_catalog.acldefault('r',r.relowner))) a where a.grantee=0),
      'publicColumnPrivileges',(select coalesce(jsonb_agg(distinct x.privilege_type order by x.privilege_type),'[]'::jsonb)
        from pg_catalog.pg_attribute a cross join lateral pg_catalog.aclexplode(a.attacl) x
        where a.attrelid=r.oid and not a.attisdropped and x.grantee=0),
      'privileges',(select jsonb_object_agg(role_name,jsonb_build_object(
        'select',pg_catalog.has_table_privilege(role_name,r.oid,'SELECT'),
        'insert',pg_catalog.has_table_privilege(role_name,r.oid,'INSERT'),
        'update',pg_catalog.has_table_privilege(role_name,r.oid,'UPDATE'),
        'delete',pg_catalog.has_table_privilege(role_name,r.oid,'DELETE'),
        'truncate',pg_catalog.has_table_privilege(role_name,r.oid,'TRUNCATE'),
        'references',pg_catalog.has_table_privilege(role_name,r.oid,'REFERENCES'),
        'trigger',pg_catalog.has_table_privilege(role_name,r.oid,'TRIGGER')))
        from unnest(array['anon','authenticated','service_role']) roles(role_name)),
      'columnPrivileges',(select jsonb_object_agg(role_name,jsonb_build_object(
        'select',pg_catalog.has_any_column_privilege(role_name,r.oid,'SELECT'),
        'insert',pg_catalog.has_any_column_privilege(role_name,r.oid,'INSERT'),
        'update',pg_catalog.has_any_column_privilege(role_name,r.oid,'UPDATE'),
        'references',pg_catalog.has_any_column_privilege(role_name,r.oid,'REFERENCES')))
        from unnest(array['anon','authenticated','service_role']) roles(role_name))
    ) order by r.name),'[]'::jsonb) from relations r),
    'columns',(select coalesce(jsonb_agg(jsonb_build_object(
      'table',r.name,'name',a.attname,'notNull',a.attnotnull,
      'type',pg_catalog.format_type(a.atttypid,a.atttypmod),
      'default',pg_catalog.pg_get_expr(d.adbin,d.adrelid)
    ) order by r.name,a.attname),'[]'::jsonb)
      from column_targets t join relations r on r.name=t.table_name
      join pg_catalog.pg_attribute a on a.attrelid=r.oid and a.attname=t.column_name and not a.attisdropped
      left join pg_catalog.pg_attrdef d on d.adrelid=r.oid and d.adnum=a.attnum),
    'constraints',(select coalesce(jsonb_agg(jsonb_build_object(
      'table',r.name,'name',c.conname,'kind',c.contype,'validated',c.convalidated,'deferrable',c.condeferrable,'initiallyDeferred',c.condeferred,
      'columns',(select coalesce(jsonb_agg(a.attname order by k.ordinal),'[]'::jsonb)
        from unnest(c.conkey) with ordinality k(attnum,ordinal)
        join pg_catalog.pg_attribute a on a.attrelid=c.conrelid and a.attnum=k.attnum),
      'referenceSchema',rn.nspname,'referenceTable',rc.relname,
      'referenceColumns',(select coalesce(jsonb_agg(a.attname order by k.ordinal),'[]'::jsonb)
        from unnest(c.confkey) with ordinality k(attnum,ordinal)
        join pg_catalog.pg_attribute a on a.attrelid=c.confrelid and a.attnum=k.attnum),
      'deleteAction',case when c.contype='f' then c.confdeltype else null end,
      'matchType',case when c.contype='f' then c.confmatchtype else null end,
      'definition',pg_catalog.pg_get_constraintdef(c.oid)
    ) order by r.name,c.conname),'[]'::jsonb)
      from constraint_targets t join relations r on r.name=t.table_name
      join pg_catalog.pg_constraint c on c.conrelid=r.oid and c.conname=t.constraint_name
      left join pg_catalog.pg_class rc on rc.oid=c.confrelid
      left join pg_catalog.pg_namespace rn on rn.oid=rc.relnamespace),
    'indexes',(select coalesce(jsonb_agg(jsonb_build_object(
      'table',r.name,'name',ic.relname,'unique',i.indisunique,'valid',i.indisvalid,
      'columns',(select coalesce(jsonb_agg(a.attname order by k.ordinal),'[]'::jsonb)
        from unnest(i.indkey::smallint[]) with ordinality k(attnum,ordinal)
        join pg_catalog.pg_attribute a on a.attrelid=i.indrelid and a.attnum=k.attnum
        where k.ordinal <= i.indnkeyatts),
      'predicate',pg_catalog.pg_get_expr(i.indpred,i.indrelid)
    ) order by ic.relname),'[]'::jsonb)
      from index_targets t join pg_catalog.pg_class ic on ic.oid=pg_catalog.to_regclass('public.' || t.name)
      join pg_catalog.pg_index i on i.indexrelid=ic.oid join relations r on r.oid=i.indrelid),
    'triggers',(select coalesce(jsonb_agg(jsonb_build_object(
      'table',r.name,'name',g.tgname,'enabled',g.tgenabled,'internal',g.tgisinternal,
      'constraint',g.tgconstraint <> 0,'deferrable',g.tgdeferrable,'initiallyDeferred',g.tginitdeferred,
      'eventBits',g.tgtype,'functionSchema',fn.nspname,'functionName',p.proname
    ) order by r.name,g.tgname),'[]'::jsonb)
      from trigger_targets t join relations r on r.name=t.table_name
      join pg_catalog.pg_trigger g on g.tgrelid=r.oid and g.tgname=t.trigger_name
      join pg_catalog.pg_proc p on p.oid=g.tgfoid join pg_catalog.pg_namespace fn on fn.oid=p.pronamespace),
    'functions',(select coalesce(jsonb_agg(jsonb_build_object(
      'signature',p.oid::pg_catalog.regprocedure::text,'kind',p.prokind,
      'owner',pg_catalog.pg_get_userbyid(p.proowner),'securityDefiner',p.prosecdef,'volatility',p.provolatile,
      'settings',coalesce(to_jsonb(p.proconfig),'[]'::jsonb),
      'argumentNames',coalesce(to_jsonb(p.proargnames),'[]'::jsonb),
      'argumentCount',p.pronargs,'defaultCount',p.pronargdefaults,
      'defaults',pg_catalog.pg_get_expr(p.proargdefaults,0),
      'result',pg_catalog.pg_get_function_result(p.oid),
      'publicExecute',exists(select 1 from pg_catalog.aclexplode(coalesce(p.proacl,pg_catalog.acldefault('f',p.proowner))) a
        where a.grantee=0 and a.privilege_type='EXECUTE'),
      'execute',(select jsonb_object_agg(role_name,pg_catalog.has_function_privilege(role_name,p.oid,'EXECUTE'))
        from unnest(array['anon','authenticated','service_role']) roles(role_name))
    ) order by p.oid::pg_catalog.regprocedure::text),'[]'::jsonb) from routines p),
    'defaultPrivileges',(select coalesce(jsonb_agg(jsonb_build_object(
      'owner',pg_catalog.pg_get_userbyid(c.owner_id),'objectType',c.kind,
      'globalConfigured',(select d.configured from default_sources d where d.owner_id=c.owner_id and d.kind=c.kind and d.scope='global'),
      'schemaConfigured',(select d.configured from default_sources d where d.owner_id=c.owner_id and d.kind=c.kind and d.scope='public'),
      'publicPrivileges',(select coalesce(jsonb_agg(distinct g.privilege_type order by g.privilege_type),'[]'::jsonb)
        from default_grants g where g.owner_id=c.owner_id and g.kind=c.kind and g.grantee=0),
      'privileges',(select jsonb_object_agg(role_name,(
        select coalesce(jsonb_agg(distinct g.privilege_type order by g.privilege_type),'[]'::jsonb)
        from default_grants g where g.owner_id=c.owner_id and g.kind=c.kind
          and case when g.grantee=0 then true else pg_catalog.pg_has_role(role_name,g.grantee,'USAGE') end
      )) from unnest(array['anon','authenticated','service_role']) roles(role_name))
    ) order by pg_catalog.pg_get_userbyid(c.owner_id),c.kind),'[]'::jsonb) from creator_types c)
  );
$$;


revoke all on function public.normalize_survey_text(text),public.check_survey_text_immutable(),
  public.answer_word_cloud(uuid,uuid,text),public.hide_survey_text(uuid,uuid,uuid),
  public.survey_results(uuid,uuid),public.room_report(uuid),public.public_room_snapshot(text,text,text,jsonb,integer),
  public.ban_participant(uuid,uuid,text),public.schema_catalog() from public,anon,authenticated;
grant execute on function public.normalize_survey_text(text),public.check_survey_text_immutable(),
  public.answer_word_cloud(uuid,uuid,text),public.hide_survey_text(uuid,uuid,uuid),
  public.survey_results(uuid,uuid),public.room_report(uuid),public.public_room_snapshot(text,text,text,jsonb,integer),
  public.ban_participant(uuid,uuid,text),public.schema_catalog() to service_role;
