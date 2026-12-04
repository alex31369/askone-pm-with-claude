-- L8: token principals use the console's transactions. No credential is widened.
-- Preserve API creation intent separately from mutable room settings/lifecycle.
alter table public.rooms add column if not exists api_creation_payload jsonb;

create or replace function public.check_api_room_creation_immutable()
returns trigger language plpgsql security invoker set search_path='' as $$
begin
  if old.api_creation_payload is not null and new.api_creation_payload is distinct from old.api_creation_payload then
    raise exception 'api_room_creation_immutable' using errcode='23514';
  end if;
  return new;
end; $$;
drop trigger if exists api_room_creation_immutable on public.rooms;
create trigger api_room_creation_immutable before update on public.rooms
  for each row execute function public.check_api_room_creation_immutable();

create or replace function public.api_create_room(
  p_workspace_id uuid,p_code text,p_name text,p_moderation text,p_open boolean,
  p_open_limit integer,p_prepared_limit integer,p_participant_cap integer,
  p_branding boolean,p_ai_allowance integer,p_request_id uuid,p_description text default null
) returns public.rooms language plpgsql security invoker set search_path='' as $$
declare v_room public.rooms; v_payload jsonb;
begin
  perform 1 from public.workspaces where id=p_workspace_id and kind='organization' for update;
  if not found then raise exception 'workspace_not_found' using errcode='PT404'; end if;
  if p_request_id is null or p_open is null or p_moderation is null or p_moderation not in ('none','manual','ai') then
    raise exception 'invalid_request';
  end if;
  v_payload := jsonb_build_object('name',p_name,'description',p_description,'moderation',p_moderation,'open',p_open);
  select * into v_room from public.rooms where workspace_id=p_workspace_id and request_id=p_request_id;
  if found then
    if v_room.api_creation_payload is distinct from v_payload then raise exception 'request_conflict'; end if;
    return v_room;
  end if;
  if p_open then
    v_room := public.open_room(p_workspace_id,p_code,p_name,p_participant_cap,p_open_limit,
      p_moderation<>'none',p_request_id,p_branding,p_moderation,p_ai_allowance);
  else
    v_room := public.prepare_room(p_workspace_id,p_code,p_name,p_moderation<>'none',null,
      p_request_id,p_prepared_limit,null,p_moderation,p_ai_allowance);
  end if;
  update public.rooms set description=p_description,api_creation_payload=v_payload
    where id=v_room.id returning * into v_room;
  return v_room;
end; $$;

-- Create and launch commit together. A failed launch leaves no orphan draft.
-- Replay returns the surviving survey, including live/closed ones; never relaunch.
create or replace function public.api_create_survey(
  p_workspace_id uuid,p_room_id uuid,p_question text,p_mode text,p_results_public boolean,
  p_options text[],p_request_id uuid,p_launch boolean,
  p_kind text default 'choice',p_scores integer[] default null,p_correct_position integer default null,
  p_rating_min_label text default null,p_rating_max_label text default null
) returns public.surveys language plpgsql security invoker set search_path='' as $$
declare v_s public.surveys;
begin
  perform 1 from public.rooms r join public.workspaces w on w.id=r.workspace_id
    where r.id=p_room_id and r.workspace_id=p_workspace_id and w.kind='organization' for update of r;
  if not found then raise exception 'room_not_found' using errcode='PT404'; end if;
  if p_request_id is null or p_launch is null then raise exception 'invalid_request'; end if;
  v_s := public.create_survey(p_room_id,p_question,p_mode,p_results_public,p_options,p_request_id,
    p_kind,p_scores,p_correct_position,p_rating_min_label,p_rating_max_label);
  if p_launch and v_s.status='draft' then v_s := public.launch_survey(v_s.id,p_room_id); end if;
  return v_s;
end; $$;

-- Same console closure. A token has no member recipient: NULL skips the receipt.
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
  if p_recipient_hash is null then return null; end if;
  select * into v_mail from public.close_emails where room_id=p_room_id and closed_at=v_room.closed_at;
  if found then return v_mail; end if;
  insert into public.close_emails(room_id,closed_at,recipient_hash,room_name,questions)
    select v_room.id,v_room.closed_at,p_recipient_hash,v_room.name,
      coalesce((select jsonb_agg(jsonb_build_object(
        'body',q.body,'answer_body',q.answer_body,'answered_at',q.answered_at,
        'display_name',p.display_name,'status',q.status,'vote_count',q.vote_count,
        'pinned',q.pinned,'created_at',q.created_at) order by q.created_at,q.id)
        from public.questions q left join public.participants p on p.id=q.participant_id
        where q.room_id=p_room_id and q.status in ('pending','approved','answered')),'[]'::jsonb)
    returning * into v_mail;
  return v_mail;
end; $$;

revoke all on function public.check_api_room_creation_immutable() from public,anon,authenticated;
revoke all on function public.api_create_room(uuid,text,text,text,boolean,integer,integer,integer,boolean,integer,uuid,text) from public,anon,authenticated;
revoke all on function public.api_create_survey(uuid,uuid,text,text,boolean,text[],uuid,boolean,text,integer[],integer,text,text) from public,anon,authenticated;
revoke all on function public.close_room(uuid,text) from public,anon,authenticated;
grant execute on function public.check_api_room_creation_immutable() to service_role;
grant execute on function public.api_create_room(uuid,text,text,text,boolean,integer,integer,integer,boolean,integer,uuid,text) to service_role;
grant execute on function public.api_create_survey(uuid,uuid,text,text,boolean,text[],uuid,boolean,text,integer[],integer,text,text) to service_role;
grant execute on function public.close_room(uuid,text) to service_role;
