-- Match the stable cursor order and avoid one database HTTP request per field.
create index if not exists rooms_closed_feed_idx on public.rooms(workspace_id,closed_at desc,id desc) where status='closed';
create index if not exists questions_feed_top_idx on public.questions (
  room_id, (case status when 'pending' then 0 when 'approved' then 1 else 2 end),
  (case when pinned then 0 else 1 end), (-vote_count),
  ((extract(epoch from created_at at time zone 'UTC')) * (case when status='pending' then -1 else 1 end)), id
) where status <> 'hidden';
create index if not exists questions_feed_recent_idx on public.questions (
  room_id, ((extract(epoch from created_at at time zone 'UTC')) * -1), id
) where status <> 'hidden';

create or replace function public.question_feed(
  p_room_id uuid, p_participant_id uuid default null, p_moderator boolean default false,
  p_sort text default 'top', p_after jsonb default null, p_limit integer default 50
) returns jsonb language plpgsql stable security invoker set search_path = '' as $$
begin
  if p_sort='recent' then
    return (with ranked as (
      select q.*, 0 as bucket,0 as pin_order,0 as score,(extract(epoch from q.created_at at time zone 'UTC')) * -1 as time_order from public.questions q
      where q.room_id=p_room_id and q.status <> 'hidden'
        and (q.status in ('approved','answered') or (q.status='pending' and (p_moderator or q.participant_id=p_participant_id)))
    ), page as (
      select * from ranked where p_after is null or (time_order,id) > ((p_after->>'time')::numeric,(p_after->>'id')::uuid)
      order by time_order,id limit least(greatest(p_limit,1),250)+1
    ) select coalesce(jsonb_agg(jsonb_build_object(
      'id',id,'body',body,'status',status,'pinned',pinned,'vote_count',vote_count,'created_at',created_at,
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
        and (q.status in ('approved','answered') or (q.status='pending' and (p_moderator or q.participant_id=p_participant_id)))
    ), page as (
      select * from ranked where p_after is null or (bucket,pin_order,score,time_order,id) > ((p_after->>'bucket')::integer,(p_after->>'pin')::integer,(p_after->>'score')::integer,(p_after->>'time')::numeric,(p_after->>'id')::uuid)
      order by bucket,pin_order,score,time_order,id limit least(greatest(p_limit,1),250)+1
    ) select coalesce(jsonb_agg(jsonb_build_object(
      'id',id,'body',body,'status',status,'pinned',pinned,'vote_count',vote_count,'created_at',created_at,
      'display_name',(select display_name from public.participants p where p.id=page.participant_id),
      'mine',coalesce(participant_id=p_participant_id,false),
      'voted',exists(select 1 from public.votes v where v.question_id=page.id and v.participant_id=p_participant_id),
      'participant_id',case when p_moderator then participant_id else null end,
      'cursor',jsonb_build_object('bucket',bucket,'pin',pin_order,'score',score,'time',time_order::text,'id',id)
    ) order by bucket,pin_order,score,time_order,id), '[]'::jsonb) from page);
  end if;
end; $$;

create or replace function public.public_room_snapshot(
  p_code text, p_token_hash text default null, p_sort text default 'top', p_after jsonb default null, p_limit integer default 50
) returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare r public.rooms; p public.participants; s record; banned boolean; waiting integer;
begin
  select * into r from public.rooms where code=upper(p_code);
  if not found then return null; end if;
  select * into p from public.participants where room_id=r.id and token_hash=p_token_hash;
  select exists(select 1 from public.participant_bans where workspace_id=r.workspace_id and token_hash=p_token_hash) into banned;
  select * into s from public.room_stats where room_id=r.id;
  select count(*) into waiting from public.questions where room_id=r.id and participant_id=p.id and status='pending';
  return jsonb_build_object(
    'room',jsonb_build_object('code',r.code,'name',r.name,'status',r.status,'cap',r.participant_cap,
      'moderated',r.moderated,'opened_at',r.opened_at,'closed_at',r.closed_at,
      'here',case when banned then 0 else coalesce(s.here_now,0) end,
      'questionCount',case when banned then 0 else coalesce(s.question_count,0) end),
    'questions',case when banned then '[]'::jsonb else public.question_feed(r.id,p.id,false,p_sort,p_after,p_limit) end,
    'visitorName',p.display_name,'banned',banned,'waitingOnModeration',case when banned then 0 else waiting end
  );
end; $$;
revoke all on function public.public_room_snapshot(text,text,text,jsonb,integer) from public;
grant execute on function public.public_room_snapshot(text,text,text,jsonb,integer) to service_role;

alter table public.close_emails add column if not exists payload_hash text check (payload_hash ~ '^[a-f0-9]{64}$');
drop function if exists public.claim_close_email(uuid,text);
create or replace function public.claim_close_email(p_email_id uuid,p_recipient_hash text,p_payload_hash text)
returns public.close_emails language plpgsql security invoker set search_path = '' as $$
declare v_mail public.close_emails;
begin
  select * into v_mail from public.close_emails
  where id=p_email_id and recipient_hash=p_recipient_hash and status <> 'sent'
    and (lease_until is null or lease_until < clock_timestamp())
    and (first_attempt_at is null or first_attempt_at > clock_timestamp()-interval '23 hours') for update;
  if not found then return null; end if;
  if p_payload_hash is null or p_payload_hash !~ '^[a-f0-9]{64}$' then raise exception 'invalid_payload_hash'; end if;
  if v_mail.payload_hash is not null and v_mail.payload_hash <> p_payload_hash then raise exception 'email_payload_changed'; end if;
  update public.close_emails set status='sending',payload_hash=p_payload_hash,
    first_attempt_at=coalesce(first_attempt_at,clock_timestamp()),lease_until=clock_timestamp()+interval '60 seconds'
    where id=p_email_id returning * into v_mail;
  return v_mail;
end; $$;
revoke all on function public.claim_close_email(uuid,text,text) from public;
grant execute on function public.claim_close_email(uuid,text,text) to service_role;
