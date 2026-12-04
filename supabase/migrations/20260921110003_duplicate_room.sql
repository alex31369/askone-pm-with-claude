-- K1c: copy content, never participation. Source identity binds request replay.
alter table public.rooms add column if not exists duplicated_from uuid references public.rooms(id) on delete set null;
create or replace function public.duplicate_room(
  p_workspace_id uuid,p_source_room_id uuid,p_code text,p_request_id uuid,p_prepared_limit integer
) returns public.rooms language plpgsql security invoker set search_path='' as $$
declare source public.rooms; target public.rooms; s public.surveys; copy_id uuid;
begin
  if p_request_id is null then raise exception 'invalid_request'; end if;
  if p_prepared_limit is null or p_prepared_limit < 1 then raise exception 'invalid_limit'; end if;
  perform 1 from public.workspaces where id=p_workspace_id for update;
  if not found then raise exception 'room_not_found' using errcode='PT404'; end if;
  select * into source from public.rooms where id=p_source_room_id and workspace_id=p_workspace_id for update;
  if not found then raise exception 'room_not_found' using errcode='PT404'; end if;
  select * into target from public.rooms where workspace_id=p_workspace_id and request_id=p_request_id for update;
  if found then
    if target.duplicated_from is distinct from source.id then raise exception 'request_conflict'; end if;
    -- Draft edits and later lifecycle changes never invalidate a successful copy.
    return target;
  end if;
  if (select count(*) from public.rooms where workspace_id=p_workspace_id and status='prepared') >= p_prepared_limit then
    raise exception 'prepared_room_limit_reached' using errcode='P0005';
  end if;
  insert into public.rooms(workspace_id,code,name,description,moderated,status,opened_at,request_id,duplicated_from)
    values(p_workspace_id,p_code,source.name,source.description,source.moderated,'prepared',null,p_request_id,source.id)
    returning * into target;
  -- All survey writers lock the source room before its surveys. Holding the
  -- room exclusively makes this a complete content snapshot, including options.
  for s in select * from public.surveys where room_id=source.id order by position,id loop
    insert into public.surveys(room_id,kind,mode,question,results_public,rating_min_label,rating_max_label,position)
      values(target.id,s.kind,s.mode,s.question,s.results_public,s.rating_min_label,s.rating_max_label,s.position)
      returning id into copy_id;
    insert into public.survey_options(survey_id,label,score,position)
      select copy_id,label,score,position from public.survey_options where survey_id=s.id;
    update public.surveys set correct_option_id=(
      select fresh.id from public.survey_options original join public.survey_options fresh
        on fresh.survey_id=copy_id and fresh.position=original.position where original.id=s.correct_option_id
    ) where id=copy_id;
  end loop;
  return target;
end; $$;
revoke all on function public.duplicate_room(uuid,uuid,text,uuid,integer) from public,anon,authenticated;
grant execute on function public.duplicate_room(uuid,uuid,text,uuid,integer) to service_role;
