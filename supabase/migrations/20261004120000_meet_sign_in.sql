-- Google Meet host sign-in (owner, 2026-10-02): Meet's add-on SDK gives the
-- panel no user identity, so a host signs in with Google in a pop-up. Google's
-- sign-in pages sever the pop-up's link to the Meet panel, so the panel polls
-- for the result instead: it holds a random secret, this row holds only its
-- hash, the OAuth callback fills in the keyed hash of `google:<sub>`, and the
-- panel's next poll consumes the row and receives its host cookie. Rows live
-- ten minutes; a start deletes expired ones. No email, name or Google token is
-- ever stored here.
create table if not exists public.meet_sign_ins (
  request_hash text primary key check (request_hash ~ '^[0-9a-f]{64}$'),
  user_hash text check (user_hash is null or user_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  constraint meet_sign_ins_expiry_check check (expires_at > created_at)
);
create index if not exists meet_sign_ins_expiry_idx on public.meet_sign_ins(expires_at);
alter table public.meet_sign_ins enable row level security;
revoke all on public.meet_sign_ins from public,anon,authenticated;
grant all on public.meet_sign_ins to service_role;
