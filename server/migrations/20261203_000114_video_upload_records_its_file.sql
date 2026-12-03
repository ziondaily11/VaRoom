-- A video upload records which picked file it is, as it is reserved.
--
-- Migration 000113 added property_media.source_fingerprint and the index that
-- keeps it unique per listing. This sets it in the same statement that creates
-- the row, so two uploads of the same file cannot both reserve one of the
-- listing's two video places: the second is refused by the index rather than
-- becoming a duplicate video, a second transcode and, after the third attempt,
-- "Property has reached maximum video limit".
--
-- The function is otherwise unchanged. Its argument list grows by one, so the
-- ten-argument version is dropped: only one reservation function exists.
--
-- Check before running (read only; the current function takes ten arguments,
-- and no listing holds the same file twice):
--   select p.proname, pg_get_function_identity_arguments(p.oid)
--   from pg_proc p join pg_namespace n on n.oid = p.pronamespace
--   where n.nspname = 'public' and p.proname = 'reserve_property_video_upload';
--   select property_id, source_fingerprint, count(*) from public.property_media
--   where source_fingerprint is not null and deleted_at is null
--   group by 1, 2 having count(*) > 1;

CREATE OR REPLACE FUNCTION public.reserve_property_video_upload(
  p_property_id uuid, p_host_id uuid, p_media_id uuid, p_upload_id text,
  p_storage_bucket text, p_storage_key text, p_original_filename text,
  p_mime_type text, p_file_size_bytes bigint, p_max_count integer,
  p_source_fingerprint text
)
 RETURNS TABLE(reserved boolean, current_count integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_listing public.listings%rowtype;
  v_count integer;
  v_visibility text;
begin
  select * into v_listing
  from public.listings
  where id = p_property_id and host_id = p_host_id
  for update;

  if not found
    or v_listing.publication_state in ('discarded', 'cleanup_pending', 'expired')
    or (
      v_listing.publication_state in ('draft', 'payment_pending', 'failed')
      and v_listing.created_at <= now() - interval '7 days'
    ) then
    return query select false, 0;
    return;
  end if;

  perform pg_advisory_xact_lock(hashtextextended(p_property_id::text, 0));
  v_visibility := case
    when v_listing.publication_state in ('draft', 'payment_pending', 'failed') then 'restricted'
    else 'public'
  end;

  if v_visibility = 'restricted' and p_storage_key not like
    'drafts/videos/%/' || p_host_id::text || '/' || p_property_id::text || '/' || p_media_id::text || '/%' then
    raise exception 'Draft videos must use the private draft prefix' using errcode = '22023';
  end if;

  select count(*)::integer into v_count
  from public.property_media
  where property_id = p_property_id
    and media_type = 'video'
    and status in ('pending', 'uploading', 'processing', 'ready')
    and deleted_at is null;
  if v_count >= p_max_count then
    return query select false, v_count;
    return;
  end if;

  insert into public.property_media (
    id, property_id, host_id, media_type, storage_provider, storage_bucket,
    storage_key, original_filename, mime_type, file_size_bytes, status,
    visibility, upload_id, sort_order, source_fingerprint
  ) values (
    p_media_id, p_property_id, p_host_id, 'video', 'r2', p_storage_bucket,
    p_storage_key, p_original_filename, p_mime_type, p_file_size_bytes,
    'pending', v_visibility, p_upload_id, v_count, nullif(p_source_fingerprint, '')
  );
  if v_visibility = 'restricted' then
    insert into public.draft_media_upload_sessions (object_key, listing_id, host_id, expires_at, completed_at)
    values
      (p_storage_key, p_property_id, p_host_id, now() + interval '30 minutes', now()),
      (regexp_replace(p_storage_key, '/original\.[^/.]+$', '/thumbnail.jpg'), p_property_id, p_host_id, now() + interval '30 minutes', now())
    on conflict (object_key) do nothing;
  end if;

  return query select true, v_count;
end;
$function$;

revoke all on function public.reserve_property_video_upload(uuid, uuid, uuid, text, text, text, text, text, bigint, integer, text)
  from public, anon, authenticated;
grant execute on function public.reserve_property_video_upload(uuid, uuid, uuid, text, text, text, text, text, bigint, integer, text)
  to service_role;

drop function if exists public.reserve_property_video_upload(uuid, uuid, uuid, text, text, text, text, text, bigint, integer);

-- Undo:
--   drop function if exists public.reserve_property_video_upload(uuid, uuid, uuid, text, text, text, text, text, bigint, integer, text);
--   and re-run migration 20261018_000040_draft_media_lifecycle.sql, which defines
--   the ten-argument version this replaces.
