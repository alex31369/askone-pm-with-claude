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
      'launchedAt',s.launched_at,'closedAt',s.closed_at,'status',s.status,'position',s.position,'resultsPublic',s.results_public) || public.survey_results(s.id,p_room_id)
      || case when s.kind='word_cloud' then jsonb_build_object('submissions',(
        select coalesce(jsonb_agg(jsonb_build_object('participantId',a.participant_id,'text',a.body,'status',a.status) order by a.created_at,a.participant_id),'[]'::jsonb)
        from public.survey_text_answers a where a.survey_id=s.id)) else '{}'::jsonb end
      order by s.position,s.id),'[]'::jsonb) from public.surveys s where s.room_id=p_room_id)
  );
end; $$;


revoke all on function public.room_report(uuid) from public,anon,authenticated;
grant execute on function public.room_report(uuid) to service_role;
