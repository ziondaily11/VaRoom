-- A video upload that can be carried on where it stopped.
--
-- The file goes to R2 in parts. R2 keeps the parts it has received until the
-- upload is completed or aborted, so it can always answer "how much of this
-- file is here?" — whatever the browser remembers, whichever tab asks, however
-- long later. These two columns are what ties a listing's video row to that
-- upload, so a reload, a new tab or a connection that came back continues the
-- same upload instead of starting the file again
-- (docs/listing-media/PLAN.md part B).
--
-- Both are nullable: a video small enough to go in one request, and every row
-- already in the table, simply has no multipart upload.
--
-- Check before running (read only; neither column exists yet):
--   select column_name from information_schema.columns
--   where table_schema = 'public' and table_name = 'property_media'
--     and column_name in ('multipart_upload_id', 'multipart_part_size');

alter table public.property_media
  add column if not exists multipart_upload_id text,
  add column if not exists multipart_part_size integer;

comment on column public.property_media.multipart_upload_id is
  'R2''s id for the upload this video is going up through, while it is still going up. Null once the upload is finished, or when the file went in one request.';
comment on column public.property_media.multipart_part_size is
  'Bytes per part for that upload, so the browser can work out which part each piece of the file is.';

-- Undo:
--   alter table public.property_media
--     drop column if exists multipart_upload_id,
--     drop column if exists multipart_part_size;
