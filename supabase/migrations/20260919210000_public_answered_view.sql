-- J3: the public room separates its live questions from answered history.
-- `active` is deliberately different from the moderator-only `queue`: it may
-- return approved rows and this participant's own pending rows, never another
-- participant's pending work. `answered` is public.
create or replace function public.question_feed(
  p_room_id uuid, p_participant_id uuid default null, p_moderator boolean default false,
  p_sort text default 'top', p_after jsonb default null, p_limit integer default 50,
  p_view text default null
) returns jsonb language plpgsql stable security invoker set search_path = '' as $$
begin
  if p_view is not null and (
    p_view not in ('active','queue','answered')
    or (p_view='queue' and p_moderator is not true)
  ) then
    raise exception 'invalid_question_view';
  end if;
  if p_sort='recent' then
    return (with ranked as (
      select q.*, 0 as bucket,0 as pin_order,0 as score,(extract(epoch from q.created_at at time zone 'UTC')) * -1 as time_order from public.questions q
      where q.room_id=p_room_id and q.status <> 'hidden'
        and (case p_view
          when 'answered' then q.status='answered'
          when 'queue' then q.status in ('approved','pending')
          when 'active' then q.status='approved' or (q.status='pending' and q.participant_id=p_participant_id)
          else q.status in ('approved','answered') or (q.status='pending' and (p_moderator or q.participant_id=p_participant_id)) end)
    ), page as (
      select * from ranked where p_after is null or (time_order,id) > ((p_after->>'time')::numeric,(p_after->>'id')::uuid)
      order by time_order,id limit least(greatest(p_limit,1),250)+1
    ) select coalesce(jsonb_agg(jsonb_build_object(
      'id',id,'body',body,'answer_body',answer_body,'answered_at',answered_at,
      'status',status,'pinned',pinned,'vote_count',vote_count,'created_at',created_at,
      'display_name',(select display_name from public.participants p where p.id=page.participant_id),
      'mine',coalesce(participant_id=p_participant_id,false),
      'voted',exists(select 1 from public.votes v where v.question_id=page.id and v.participant_id=p_participant_id),
      'participant_id',case when p_moderator then participant_id else null end,
      'cursor',jsonb_build_object('bucket',bucket,'pin',pin_order,'score',score,'time',time_order::text,'id',id)
    ) order by time_order,id), '[]'::jsonb) from page);
  else
    return (with ranked as (
      select q.*, case q.status when 'pending' then 0 when 'approved' then 1 else 2 end as bucket,case when q.pinned then 0 else 1 end as pin_order,-q.vote_count as score,(extract(epoch from q.created_at at time zone 'UTC')) * (case when q.status='pending' then -1 else 1 end) as time_order from public.questions q
      where q.room_id=p_room_id and q.status <> 'hidden'
        and (case p_view
          when 'answered' then q.status='answered'
          when 'queue' then q.status in ('approved','pending')
          when 'active' then q.status='approved' or (q.status='pending' and q.participant_id=p_participant_id)
          else q.status in ('approved','answered') or (q.status='pending' and (p_moderator or q.participant_id=p_participant_id)) end)
    ), page as (
      select * from ranked where p_after is null or (bucket,pin_order,score,time_order,id) > ((p_after->>'bucket')::integer,(p_after->>'pin')::integer,(p_after->>'score')::integer,(p_after->>'time')::numeric,(p_after->>'id')::uuid)
      order by bucket,pin_order,score,time_order,id limit least(greatest(p_limit,1),250)+1
    ) select coalesce(jsonb_agg(jsonb_build_object(
      'id',id,'body',body,'answer_body',answer_body,'answered_at',answered_at,
      'status',status,'pinned',pinned,'vote_count',vote_count,'created_at',created_at,
      'display_name',(select display_name from public.participants p where p.id=page.participant_id),
      'mine',coalesce(participant_id=p_participant_id,false),
      'voted',exists(select 1 from public.votes v where v.question_id=page.id and v.participant_id=p_participant_id),
      'participant_id',case when p_moderator then participant_id else null end,
      'cursor',jsonb_build_object('bucket',bucket,'pin',pin_order,'score',score,'time',time_order::text,'id',id)
    ) order by bucket,pin_order,score,time_order,id), '[]'::jsonb) from page);
  end if;
end; $$;

-- The trailing nullable parameter preserves the deployed five-argument call.
-- The null branch below is the J2 body verbatim: during schema-first deploys,
-- today's application receives exactly today's JSONB, including its mixed
-- approved/answered feed and the absence of `answeredCount`. The new build
-- always sends an explicit public view and receives the existing stats count.
drop function if exists public.public_room_snapshot(text,text,text,jsonb,integer);
create or replace function public.public_room_snapshot(
  p_code text,p_token_hash text default null,p_sort text default 'top',p_after jsonb default null,
  p_limit integer default 50,p_view text default null
) returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare r public.rooms; p public.participants; s record; banned boolean; banned_until timestamptz; waiting integer;
  v_survey public.surveys; v_survey_json jsonb := null; v_mine jsonb; v_snapshot jsonb;
begin
  if p_view is not null and p_view not in ('active','answered') then
    raise exception 'invalid_question_view';
  end if;
  select * into r from public.rooms where code=upper(p_code);
  if not found then return null; end if;
  if r.status='prepared' then
    v_snapshot := jsonb_build_object(
      'room',jsonb_build_object('code',r.code,'name',r.name,'status',r.status,'cap',r.participant_cap,
        'moderated',r.moderated,'opened_at',r.opened_at,'closed_at',r.closed_at,
        'starts_at',r.starts_at,'starts_tz',r.starts_tz,'here',0,'questionCount',0),
      'questions','[]'::jsonb,'visitorName',null,'banned',false,'bannedUntil',null,
      'waitingOnModeration',0,'survey',null);
    if p_view is null then return v_snapshot; end if;
    return v_snapshot || jsonb_build_object('answeredCount',0);
  end if;
  select * into p from public.participants where room_id=r.id and token_hash=p_token_hash;
  select expires_at into banned_until from public.participant_bans
    where workspace_id=r.workspace_id and token_hash=p_token_hash
      and expires_at > now();
  banned := found;
  select * into s from public.room_stats where room_id=r.id;
  select count(*) into waiting from public.questions where room_id=r.id and participant_id=p.id and status='pending';
  if not banned then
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
  end if;
  v_snapshot := jsonb_build_object(
    'room',jsonb_build_object('code',r.code,'name',r.name,'status',r.status,'cap',r.participant_cap,
      'moderated',r.moderated,'opened_at',r.opened_at,'closed_at',r.closed_at,'starts_at',r.starts_at,'starts_tz',r.starts_tz,
      'here',case when banned then 0 else coalesce(s.here_now,0) end,
      'questionCount',case when banned then 0 else coalesce(s.question_count,0) end),
    'questions',case when banned then '[]'::jsonb else public.question_feed(r.id,p.id,false,p_sort,p_after,p_limit,p_view) end,
    'visitorName',p.display_name,'banned',banned,'bannedUntil',banned_until,
    'waitingOnModeration',case when banned then 0 else waiting end,'survey',v_survey_json);
  if p_view is null then return v_snapshot; end if;
  return v_snapshot || jsonb_build_object(
    'answeredCount',case when banned then 0 else coalesce(s.answered_count,0) end
  );
end; $$;

revoke all on function public.question_feed(uuid,uuid,boolean,text,jsonb,integer,text) from public,anon,authenticated;
revoke all on function public.public_room_snapshot(text,text,text,jsonb,integer,text) from public,anon,authenticated;
grant execute on function public.question_feed(uuid,uuid,boolean,text,jsonb,integer,text) to service_role;
grant execute on function public.public_room_snapshot(text,text,text,jsonb,integer,text) to service_role;
