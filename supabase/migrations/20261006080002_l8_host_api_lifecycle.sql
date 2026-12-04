-- L8 stage 2: token ownership plus retry semantics around console transactions.
-- No applied migration or existing console state rule is changed.
create or replace function public.api_close_survey(
  p_workspace_id uuid,p_room_id uuid,p_survey_id uuid,p_public boolean default null
) returns public.surveys language plpgsql security invoker set search_path='' as $$
declare v_s public.surveys;
begin
  perform 1 from public.rooms r join public.workspaces w on w.id=r.workspace_id
    where r.id=p_room_id and r.workspace_id=p_workspace_id and w.kind='organization' for share of r;
  if not found then raise exception 'room_not_found' using errcode='PT404'; end if;
  -- Both changes commit together: a close-and-remove must not briefly reveal
  -- a closed quiz's key between two HTTP requests.
  v_s := public.close_survey(p_survey_id,p_room_id);
  if p_public is not null and v_s.results_public is distinct from p_public then
    v_s := public.set_survey_results_public(p_survey_id,p_room_id,p_public);
  end if;
  return v_s;
end; $$;

create or replace function public.api_moderate_question(
  p_workspace_id uuid,p_room_id uuid,p_question_id uuid,p_action text
) returns public.questions language plpgsql security invoker set search_path='' as $$
declare v_q public.questions; v_to text;
begin
  if p_action is null or p_action not in ('approve','hide') then raise exception 'invalid_status'; end if;
  perform 1 from public.rooms r join public.workspaces w on w.id=r.workspace_id
    where r.id=p_room_id and r.workspace_id=p_workspace_id and w.kind='organization' for share of r;
  if not found then raise exception 'room_not_found' using errcode='PT404'; end if;
  select * into v_q from public.questions where id=p_question_id and room_id=p_room_id for update;
  if not found then raise exception 'question_not_found' using errcode='PT404'; end if;
  v_to := case when p_action='approve' then 'approved' else 'hidden' end;
  if v_q.status=v_to then return v_q; end if;
  -- Console Approve allows pending and the SQL's AI-hidden recovery exception;
  -- Hide allows only pending. Human-hidden and answered rows remain protected.
  return public.set_question_status(p_question_id,p_room_id,
    case when p_action='approve' then array['pending','hidden'] else array['pending'] end,v_to);
end; $$;

create or replace function public.api_answer_question(
  p_workspace_id uuid,p_room_id uuid,p_question_id uuid,p_answer text default null
) returns public.questions language plpgsql security invoker set search_path='' as $$
declare v_q public.questions; v_answer text := nullif(pg_catalog.btrim(p_answer),'');
begin
  perform 1 from public.rooms r join public.workspaces w on w.id=r.workspace_id
    where r.id=p_room_id and r.workspace_id=p_workspace_id and w.kind='organization' for update of r;
  if not found then raise exception 'room_not_found' using errcode='PT404'; end if;
  select * into v_q from public.questions where id=p_question_id and room_id=p_room_id for update;
  if not found then raise exception 'question_not_found' using errcode='PT404'; end if;
  -- Identical retries retain the saved timestamp, and a textless repeat never
  -- clears a comment. Different supplied text follows the console's save path.
  if v_q.status='answered' and (v_answer is null or v_answer is not distinct from v_q.answer_body) then return v_q; end if;
  if v_answer is not null then
    return public.save_question_answer(p_room_id,p_question_id,v_answer,true);
  end if;
  return public.set_question_status(p_question_id,p_room_id,array['approved'],'answered');
end; $$;

create or replace function public.api_open_room(
  p_workspace_id uuid,p_room_id uuid,p_open_limit integer,p_participant_cap integer,p_branding boolean
) returns public.rooms language plpgsql security invoker set search_path='' as $$
declare v_room public.rooms;
begin
  -- Match open/prepared/reopen's workspace-before-room quota lock order.
  perform 1 from public.workspaces where id=p_workspace_id and kind='organization' for update;
  if not found then raise exception 'room_not_found' using errcode='PT404'; end if;
  select * into v_room from public.rooms where id=p_room_id and workspace_id=p_workspace_id for update;
  if not found then raise exception 'room_not_found' using errcode='PT404'; end if;
  if v_room.status='open' then return v_room; end if;
  if v_room.status='prepared' then
    return public.open_prepared_room(p_room_id,p_participant_cap,p_open_limit,p_branding);
  end if;
  return public.reopen_room(p_room_id,p_open_limit,p_branding,p_participant_cap);
end; $$;

revoke all on function public.api_close_survey(uuid,uuid,uuid,boolean) from public,anon,authenticated;
revoke all on function public.api_moderate_question(uuid,uuid,uuid,text) from public,anon,authenticated;
revoke all on function public.api_answer_question(uuid,uuid,uuid,text) from public,anon,authenticated;
revoke all on function public.api_open_room(uuid,uuid,integer,integer,boolean) from public,anon,authenticated;
grant execute on function public.api_close_survey(uuid,uuid,uuid,boolean) to service_role;
grant execute on function public.api_moderate_question(uuid,uuid,uuid,text) to service_role;
grant execute on function public.api_answer_question(uuid,uuid,uuid,text) to service_role;
grant execute on function public.api_open_room(uuid,uuid,integer,integer,boolean) to service_role;
