-- Stage J1a. Add kind independently of choice mode and correctness.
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
    ('rooms','created_at'),('rooms','opened_at'),('rooms','starts_at'),('rooms','starts_tz'),
    ('surveys','kind'),('surveys','correct_option_id'),('surveys','rating_min_label'),('surveys','rating_max_label'),
    ('survey_options','score'),('surveys','id'),('surveys','room_id'),('surveys','question'),('surveys','mode'),
    ('surveys','results_public'),('surveys','status'),('surveys','position'),('surveys','created_at'),
    ('survey_options','id'),('survey_options','survey_id'),('survey_options','position'),('survey_options','label'),
    ('survey_answers','survey_id'),('survey_answers','participant_id'),('survey_answers','option_id'),
    ('survey_answers','room_id'),('survey_answers','mode'),('survey_answers','created_at')
  ), constraint_targets(table_name,constraint_name) as (values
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

revoke all on function public.schema_catalog() from public,anon,authenticated;
grant execute on function public.schema_catalog() to service_role;

-- Existing rows remain choice surveys. Word-cloud storage is reserved; no UI creates it.
-- Room/token/answer locking and all authorization remain the existing contracts.
alter table public.surveys add column if not exists kind text not null default 'choice';
alter table public.surveys add column if not exists correct_option_id uuid;
alter table public.surveys add column if not exists rating_min_label text;
alter table public.surveys add column if not exists rating_max_label text;
alter table public.surveys alter column mode drop not null;
alter table public.survey_options add column if not exists score integer;

alter table public.surveys drop constraint if exists surveys_kind_shape_check;
alter table public.surveys add constraint surveys_kind_shape_check check (
  (kind='choice' and mode is not null and mode in ('single','multiple')
    and (correct_option_id is null or mode='single') and rating_min_label is null and rating_max_label is null)
  or (kind='rating' and mode is not null and mode='single' and correct_option_id is null)
  or (kind='word_cloud' and mode is null and correct_option_id is null and rating_min_label is null and rating_max_label is null)
);
alter table public.surveys drop constraint if exists surveys_rating_labels_check;
alter table public.surveys add constraint surveys_rating_labels_check check (
  (rating_min_label is null or (char_length(rating_min_label) between 1 and 80 and rating_min_label=btrim(rating_min_label)))
  and (rating_max_label is null or (char_length(rating_max_label) between 1 and 80 and rating_max_label=btrim(rating_max_label)))
);
alter table public.surveys drop constraint if exists surveys_correct_option_fkey;
alter table public.surveys add constraint surveys_correct_option_fkey
  foreign key(correct_option_id,id) references public.survey_options(id,survey_id)
  deferrable initially deferred;
create index if not exists surveys_correct_option_idx on public.surveys(correct_option_id,id) where correct_option_id is not null;
create unique index if not exists survey_options_score_key on public.survey_options(survey_id,score) where score is not null;
alter table public.survey_options drop constraint if exists survey_options_score_check;
alter table public.survey_options add constraint survey_options_score_check check (score between 1 and 10);

-- Replacing the validator, not the applied migration. Survey updates matter too:
-- changing a kind must validate the existing option rows at commit.
create or replace function public.check_survey_option_count()
returns trigger language plpgsql security invoker set search_path='' as $$
declare v_ids uuid[]; v_id uuid; v_count integer; v_kind text; v_scored integer; v_min integer; v_max integer;
begin
  if tg_table_name='surveys' then v_ids := array[new.id];
  elsif tg_op='INSERT' then v_ids := array[new.survey_id];
  elsif tg_op='DELETE' then v_ids := array[old.survey_id];
  else v_ids := array[old.survey_id,new.survey_id]; end if;
  for v_id in select distinct x from unnest(v_ids) x order by x loop
    select kind into v_kind from public.surveys where id=v_id for no key update;
    -- A deleted parent needs no options; allow survey/workspace cascades.
    if found then
      select count(*),count(score),min(score),max(score) into v_count,v_scored,v_min,v_max
        from public.survey_options where survey_id=v_id;
      if (v_kind='choice' and (v_count not between 2 and 8 or v_scored<>0))
        or (v_kind='rating' and (v_count not in (5,10) or v_scored<>v_count or v_min<>1 or v_max<>v_count))
        or (v_kind='word_cloud' and v_count<>0) then
        raise exception 'survey_options_count' using errcode='23514',constraint='survey_options_count';
      end if;
    end if;
  end loop;
  return null;
end; $$;
drop trigger if exists surveys_options_count on public.surveys;
create constraint trigger surveys_options_count after insert or update on public.surveys
  deferrable initially deferred for each row execute function public.check_survey_option_count();
drop trigger if exists survey_options_count on public.survey_options;
create constraint trigger survey_options_count after insert or update or delete on public.survey_options
  deferrable initially deferred for each row execute function public.check_survey_option_count();

-- Remove old signatures; defaulted appended parameters keep existing choice callers working
-- without leaving ambiguous PostgREST overloads.
drop function if exists public.create_survey(uuid,text,text,boolean,text[],uuid);
drop function if exists public.update_survey(uuid,uuid,text,text,boolean,text[]);


create or replace function public.create_survey(
  p_room_id uuid,p_question text,p_mode text,p_results_public boolean,p_options text[],p_request_id uuid default null,
  p_kind text default 'choice',p_scores integer[] default null,p_correct_position integer default null,
  p_rating_min_label text default null,p_rating_max_label text default null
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
  if p_options is null or (cardinality(p_options)>0 and coalesce(array_ndims(p_options),0) <> 1)
    or (p_kind='choice' and cardinality(p_options) not between 2 and 8)
    or (p_kind='rating' and cardinality(p_options) not in (5,10))
    or (p_kind='word_cloud' and cardinality(p_options)<>0) then
    raise exception 'invalid_survey_options';
  end if;
  if (p_kind='rating' and (p_scores is null or coalesce(array_ndims(p_scores),0)<>1 or cardinality(p_scores)<>cardinality(p_options)))
    or (p_kind<>'rating' and p_scores is not null)
    or (p_correct_position is not null and (p_kind<>'choice' or p_mode is distinct from 'single'
      or p_correct_position not between 1 and cardinality(p_options))) then
    raise exception 'invalid_survey_options';
  end if;
  select coalesce(array_agg(btrim(label) order by ordinal),'{}'::text[]) into v_options from unnest(p_options) with ordinality o(label,ordinal);
  if exists(select 1 from unnest(v_options) label where label is null or char_length(label) not between 1 and 80)
     or (select count(distinct label) from unnest(v_options) label) <> cardinality(v_options) then
    raise exception 'invalid_survey_options';
  end if;
  insert into public.surveys(room_id,question,mode,results_public,position,request_id,kind,rating_min_label,rating_max_label)
    values(p_room_id,btrim(p_question),p_mode,p_results_public,v_position,p_request_id,p_kind,
      nullif(btrim(p_rating_min_label),''),nullif(btrim(p_rating_max_label),'')) returning * into v_s;
  insert into public.survey_options(survey_id,position,label,score)
    select v_s.id,ordinal::integer,label,case when p_kind='rating' then p_scores[ordinal] else null end
    from unnest(v_options) with ordinality o(label,ordinal);
  update public.surveys set correct_option_id=(select id from public.survey_options
    where survey_id=v_s.id and position=p_correct_position) where id=v_s.id returning * into v_s;
  return v_s;
end; $$;


create or replace function public.update_survey(
  p_survey_id uuid,p_room_id uuid,p_question text,p_mode text,p_results_public boolean,p_options text[],
  p_kind text default 'choice',p_scores integer[] default null,p_correct_position integer default null,
  p_rating_min_label text default null,p_rating_max_label text default null
) returns public.surveys language plpgsql security invoker set search_path='' as $$
declare v_s public.surveys; v_options text[];
begin
  perform 1 from public.rooms where id=p_room_id for share;
  select * into v_s from public.surveys where id=p_survey_id and room_id=p_room_id for update;
  if not found then raise exception 'survey_not_found' using errcode='PT404'; end if;
  if v_s.status <> 'draft' then raise exception 'survey_not_draft'; end if;
  if p_options is null or (cardinality(p_options)>0 and coalesce(array_ndims(p_options),0) <> 1)
    or (p_kind='choice' and cardinality(p_options) not between 2 and 8)
    or (p_kind='rating' and cardinality(p_options) not in (5,10))
    or (p_kind='word_cloud' and cardinality(p_options)<>0) then
    raise exception 'invalid_survey_options';
  end if;
  if (p_kind='rating' and (p_scores is null or coalesce(array_ndims(p_scores),0)<>1 or cardinality(p_scores)<>cardinality(p_options)))
    or (p_kind<>'rating' and p_scores is not null)
    or (p_correct_position is not null and (p_kind<>'choice' or p_mode is distinct from 'single'
      or p_correct_position not between 1 and cardinality(p_options))) then
    raise exception 'invalid_survey_options';
  end if;
  select coalesce(array_agg(btrim(label) order by ordinal),'{}'::text[]) into v_options from unnest(p_options) with ordinality o(label,ordinal);
  if exists(select 1 from unnest(v_options) label where label is null or char_length(label) not between 1 and 80)
     or (select count(distinct label) from unnest(v_options) label) <> cardinality(v_options) then
    raise exception 'invalid_survey_options';
  end if;
  update public.surveys set question=btrim(p_question),mode=p_mode,results_public=p_results_public,
    kind=p_kind,correct_option_id=null,rating_min_label=nullif(btrim(p_rating_min_label),''),rating_max_label=nullif(btrim(p_rating_max_label),'') where id=v_s.id returning * into v_s;
  delete from public.survey_options where survey_id=v_s.id;
  insert into public.survey_options(survey_id,position,label,score)
    select v_s.id,ordinal::integer,label,case when p_kind='rating' then p_scores[ordinal] else null end
    from unnest(v_options) with ordinality o(label,ordinal);
  update public.surveys set correct_option_id=(select id from public.survey_options
    where survey_id=v_s.id and position=p_correct_position) where id=v_s.id returning * into v_s;
  return v_s;
end; $$;


create or replace function public.survey_results(p_survey_id uuid,p_room_id uuid)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare v_kind text; v_result jsonb;
begin
  select kind into v_kind from public.surveys where id=p_survey_id and room_id=p_room_id;
  if not found then raise exception 'survey_not_found' using errcode='PT404'; end if;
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
    if found and (v_survey.status='live' or v_survey.results_public or v_survey.correct_option_id is not null) then
      select coalesce(jsonb_agg(a.option_id order by a.option_id),'[]'::jsonb) into v_mine
        from public.survey_answers a where a.survey_id=v_survey.id and a.participant_id=p.id;
      v_survey_json := jsonb_build_object('id',v_survey.id,'question',v_survey.question,'mode',v_survey.mode,'kind',v_survey.kind,
        'status',v_survey.status,'resultsPublic',v_survey.results_public,'mine',v_mine);
      if v_survey.kind='rating' then
        v_survey_json := v_survey_json || jsonb_build_object('ratingMinLabel',v_survey.rating_min_label,'ratingMaxLabel',v_survey.rating_max_label);
      end if;
      -- Correctness is independent of count disclosure. Never serialize the live key.
      if v_survey.status='closed' and v_survey.correct_option_id is not null then
        v_survey_json := v_survey_json || jsonb_build_object('correctOptionId',v_survey.correct_option_id);
      end if;
      -- A reveal cannot influence a visitor's live answer. A closed survey has
      -- no answer left to influence, so nonrespondents may read revealed totals.
      if v_survey.results_public and (v_survey.status='closed' or jsonb_array_length(v_mine)>0) then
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

revoke all on function public.public_room_snapshot(text,text,text,jsonb,integer) from public,anon,authenticated;
grant execute on function public.public_room_snapshot(text,text,text,jsonb,integer) to service_role;


revoke all on function public.create_survey(uuid,text,text,boolean,text[],uuid,text,integer[],integer,text,text),
  public.update_survey(uuid,uuid,text,text,boolean,text[],text,integer[],integer,text,text),
  public.check_survey_option_count(),public.survey_results(uuid,uuid),public.room_report(uuid) from public,anon,authenticated;
grant execute on function public.create_survey(uuid,text,text,boolean,text[],uuid,text,integer[],integer,text,text),
  public.update_survey(uuid,uuid,text,text,boolean,text[],text,integer[],integer,text,text),
  public.check_survey_option_count(),public.survey_results(uuid,uuid),public.room_report(uuid) to service_role;
