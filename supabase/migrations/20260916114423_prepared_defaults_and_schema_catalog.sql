-- Release 011 follow-up. The first two stage-1 migrations are already applied
-- and immutable. Defaults preserve their exact signatures and return types.
-- A missing Starts value is an undated prepared room; time and zone travel as
-- a pair. Adding the validated CHECK fails on mismatched existing rows rather
-- than inventing either half of their schedule.
do $$ begin
  if not exists(select 1 from pg_catalog.pg_constraint
    where conrelid='public.rooms'::regclass and conname='rooms_starts_pair_check') then
    alter table public.rooms add constraint rooms_starts_pair_check
      check ((starts_at is null) = (starts_tz is null));
  end if;
end; $$;
alter table public.rooms validate constraint rooms_starts_pair_check;

-- PostgreSQL requires defaults for every trailing input after starts_at. The
-- quota defaults to NULL so omitting the caller's allowance fails validation.
create or replace function public.prepare_room(
  p_workspace_id uuid, p_code text, p_name text, p_moderated boolean,
  p_starts_at timestamptz default null, p_request_id uuid default null,
  p_prepared_limit integer default null, p_starts_tz text default null
) returns public.rooms language plpgsql security invoker set search_path = '' as $$
declare v_room public.rooms; v_count integer;
begin
  perform 1 from public.workspaces where id=p_workspace_id for update;
  if not found then raise exception 'workspace_not_found' using errcode='PT404'; end if;
  if p_request_id is not null then
    select * into v_room from public.rooms where workspace_id=p_workspace_id and request_id=p_request_id;
    if found then
      if v_room.name is distinct from p_name
        or v_room.moderated is distinct from p_moderated
        or v_room.starts_at is distinct from p_starts_at
        or v_room.starts_tz is distinct from p_starts_tz then
        raise exception 'request_conflict';
      end if;
      -- Opening/closing never invalidates a surviving creation request.
      return v_room;
    end if;
  end if;
  if p_prepared_limit is null or p_prepared_limit < 1 then raise exception 'invalid_limit'; end if;
  select count(*) into v_count from public.rooms where workspace_id=p_workspace_id and status='prepared';
  if v_count >= p_prepared_limit then raise exception 'prepared_room_limit_reached' using errcode='P0005'; end if;
  -- Keep opened_at's default now() for open_room; prepared must opt out.
  -- participant_cap retains its default until the first actual opening.
  insert into public.rooms(workspace_id,code,name,moderated,status,opened_at,starts_at,starts_tz,request_id)
    values(p_workspace_id,p_code,p_name,p_moderated,'prepared',null,p_starts_at,p_starts_tz,p_request_id)
    returning * into v_room;
  return v_room;
end; $$;

create or replace function public.update_prepared_room(
  p_room_id uuid, p_name text, p_moderated boolean, p_starts_at timestamptz default null,
  p_starts_tz text default null
) returns public.rooms language plpgsql security invoker set search_path = '' as $$
declare v_room public.rooms;
begin
  select * into v_room from public.rooms where id=p_room_id for update;
  if not found then raise exception 'room_not_found' using errcode='PT404'; end if;
  if v_room.status <> 'prepared' then raise exception 'room_not_prepared' using errcode='P0002'; end if;
  update public.rooms set name=p_name,moderated=p_moderated,starts_at=p_starts_at,starts_tz=p_starts_tz
    where id=p_room_id returning * into v_room;
  return v_room;
end; $$;

-- Read-only public-schema catalog observation for the normal integration
-- harness. All relations/routines participate in the security checks, including
-- objects added in later releases. Only the 011 structural checks use fixed
-- targets. No arguments, dynamic SQL, application rows, source, or policy text.
-- Effective privileges include PUBLIC and role inheritance; PUBLIC ACL entries
-- are also reported directly, including PostgreSQL's built-in defaults.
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
    ('surveys','id'),('surveys','room_id'),('surveys','question'),('surveys','mode'),
    ('surveys','results_public'),('surveys','status'),('surveys','position'),('surveys','created_at'),
    ('survey_options','id'),('survey_options','survey_id'),('survey_options','position'),('survey_options','label'),
    ('survey_answers','survey_id'),('survey_answers','participant_id'),('survey_answers','option_id'),
    ('survey_answers','room_id'),('survey_answers','mode'),('survey_answers','created_at')
  ), constraint_targets(table_name,constraint_name) as (values
    ('rooms','rooms_status_check'),('rooms','rooms_opened_matches_status'),('rooms','rooms_starts_pair_check'),
    ('participants','participants_id_room_key'),
    ('surveys','surveys_pkey'),('surveys','surveys_room_id_fkey'),('surveys','surveys_question_check'),
    ('surveys','surveys_mode_check'),('surveys','surveys_status_check'),('surveys','surveys_launched_check'),
    ('surveys','surveys_closed_check'),('surveys','surveys_id_room_key'),('surveys','surveys_id_mode_key'),
    ('survey_options','survey_options_pkey'),('survey_options','survey_options_survey_id_fkey'),
    ('survey_options','survey_options_label_check'),('survey_options','survey_options_position_key'),
    ('survey_options','survey_options_label_key'),('survey_options','survey_options_id_survey_key'),
    ('survey_answers','survey_answers_pkey'),('survey_answers','survey_answers_survey_room_fkey'),
    ('survey_answers','survey_answers_participant_room_fkey'),('survey_answers','survey_answers_survey_mode_fkey'),
    ('survey_answers','survey_answers_option_survey_fkey')
  ), index_targets(name) as (values
    ('rooms_request_key'),('surveys_one_live_per_room'),('surveys_request_key'),('survey_answers_single_key')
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
      'table',r.name,'name',c.conname,'kind',c.contype,'validated',c.convalidated,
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

revoke all on function public.prepare_room(uuid,text,text,boolean,timestamptz,uuid,integer,text) from public,anon,authenticated;
revoke all on function public.update_prepared_room(uuid,text,boolean,timestamptz,text) from public,anon,authenticated;
revoke all on function public.schema_catalog() from public,anon,authenticated;
grant execute on function public.prepare_room(uuid,text,text,boolean,timestamptz,uuid,integer,text) to service_role;
grant execute on function public.update_prepared_room(uuid,text,boolean,timestamptz,text) to service_role;
grant execute on function public.schema_catalog() to service_role;
