-- K1b: retain top/recent byte-for-byte behavior; FAQ order applies before keyset paging.
-- The token adapter uses moderator visibility and drops all participant identity.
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
      select q.*, case when p_sort='faq' then case q.status when 'answered' then 0 when 'approved' then 1 else 2 end else case q.status when 'pending' then 0 when 'approved' then 1 else 2 end end as bucket,case when p_sort='faq' then 0 when q.pinned then 0 else 1 end as pin_order,-q.vote_count as score,(extract(epoch from q.created_at at time zone 'UTC')) * (case when q.status='pending' then -1 else 1 end) as time_order from public.questions q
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


revoke all on function public.question_feed(uuid,uuid,boolean,text,jsonb,integer,text) from public,anon,authenticated;
grant execute on function public.question_feed(uuid,uuid,boolean,text,jsonb,integer,text) to service_role;
