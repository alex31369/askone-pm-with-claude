-- A durable close receipt and Q&A snapshot, without stored email addresses.
create table if not exists public.close_emails (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.rooms(id) on delete cascade,
  closed_at timestamptz not null,
  recipient_hash text not null check (recipient_hash ~ '^[a-f0-9]{64}$'),
  room_name text not null,
  questions jsonb not null,
  status text not null default 'pending' check (status in ('pending','sending','sent')),
  first_attempt_at timestamptz,
  lease_until timestamptz,
  provider_id text,
  unique(room_id, closed_at)
);
alter table public.close_emails enable row level security;
grant all on public.close_emails to service_role;

create or replace function public.close_room(p_room_id uuid, p_recipient_hash text)
returns public.close_emails language plpgsql security invoker set search_path = '' as $$
declare v_room public.rooms; v_mail public.close_emails; v_now timestamptz := clock_timestamp();
begin
  select * into v_room from public.rooms where id=p_room_id for update;
  if not found then raise exception 'room_not_found'; end if;
  if v_room.status='open' then
    update public.rooms set status='closed',closed_at=v_now,purge_after=v_now+interval '30 days'
      where id=p_room_id returning * into v_room;
  end if;
  select * into v_mail from public.close_emails where room_id=p_room_id and closed_at=v_room.closed_at;
  if found then return v_mail; end if;
  insert into public.close_emails(room_id,closed_at,recipient_hash,room_name,questions)
    select v_room.id,v_room.closed_at,p_recipient_hash,v_room.name,
      coalesce((select jsonb_agg(jsonb_build_object(
        'body',q.body,'display_name',p.display_name,'status',q.status,'vote_count',q.vote_count,
        'pinned',q.pinned,'created_at',q.created_at) order by q.created_at,q.id)
        from public.questions q left join public.participants p on p.id=q.participant_id
        where q.room_id=p_room_id and q.status in ('pending','approved','answered')), '[]'::jsonb)
    returning * into v_mail;
  return v_mail;
end; $$;

-- Retries share a provider idempotency key. Do not retry an uncertain send
-- outside its 24-hour deduplication window; the application uses 23 hours.
create or replace function public.claim_close_email(p_email_id uuid,p_recipient_hash text)
returns public.close_emails language plpgsql security invoker set search_path = '' as $$
declare v_mail public.close_emails;
begin
  update public.close_emails set status='sending',
    first_attempt_at=coalesce(first_attempt_at,clock_timestamp()),
    lease_until=clock_timestamp()+interval '60 seconds'
  where id=p_email_id and recipient_hash=p_recipient_hash and status <> 'sent'
    and (lease_until is null or lease_until < clock_timestamp())
    and (first_attempt_at is null or first_attempt_at > clock_timestamp()-interval '23 hours')
  returning * into v_mail;
  return v_mail;
end; $$;
revoke all on function public.close_room(uuid,text) from public;
revoke all on function public.claim_close_email(uuid,text) from public;
grant execute on function public.close_room(uuid,text) to service_role;
grant execute on function public.claim_close_email(uuid,text) to service_role;
