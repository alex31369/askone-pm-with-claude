-- L1 catalog follow-up. 20261001120000 is applied and stays frozen.
-- Preserve every existing metadata target and enumeration; add Zoom pins only.
-- Creator default-privilege hardening stays deferred; no defaults change here.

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
    ('workspaces','zoom_user_hash'),
    ('zoom_start_usage','request_id'),('zoom_start_usage','workspace_id'),('zoom_start_usage','day'),
    ('zoom_start_usage','user_day_hash'),('zoom_start_usage','ip_day_hash'),('zoom_start_usage','created_at'),
    ('zoom_keep_tickets','token_hash'),('zoom_keep_tickets','workspace_id'),
    ('zoom_keep_tickets','created_at'),('zoom_keep_tickets','expires_at'),
    ('job_runs','job'),('job_runs','slot'),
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
    ('workspaces','workspaces_owner_matches_kind'),
    ('zoom_start_usage','zoom_start_usage_pkey'),('zoom_start_usage','zoom_start_usage_workspace_id_fkey'),
    ('zoom_keep_tickets','zoom_keep_tickets_pkey'),('zoom_keep_tickets','zoom_keep_tickets_workspace_id_fkey'),
    ('zoom_keep_tickets','zoom_keep_tickets_workspace_id_key'),('zoom_keep_tickets','zoom_keep_tickets_expiry_check'),
    ('job_runs','job_runs_pkey'),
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
    ('workspaces_zoom_user_hash_key'),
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

revoke all on function public.schema_catalog() from public,anon,authenticated;
grant execute on function public.schema_catalog() to service_role;
