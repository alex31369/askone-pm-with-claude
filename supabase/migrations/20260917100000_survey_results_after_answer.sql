-- Release 011, design stage D. Revealed live totals are visible only after
-- this room's visitor has answered this survey. Closed revealed totals remain
-- public because answering is no longer possible. The projector has no visitor.
-- Signature and jsonb return type are unchanged; replacement is idempotent.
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
      v_survey_json := jsonb_build_object('id',v_survey.id,'question',v_survey.question,'mode',v_survey.mode,
        'status',v_survey.status,'resultsPublic',v_survey.results_public,'mine',v_mine);
      -- A reveal cannot influence a visitor's live answer. A closed survey has
      -- no answer left to influence, so nonrespondents may read revealed totals.
      if v_survey.results_public and (v_survey.status='closed' or jsonb_array_length(v_mine)>0) then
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

revoke all on function public.public_room_snapshot(text,text,text,jsonb,integer) from public,anon,authenticated;
grant execute on function public.public_room_snapshot(text,text,text,jsonb,integer) to service_role;
