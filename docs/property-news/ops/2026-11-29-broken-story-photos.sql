-- Property News: remove story photos that no longer load for readers.
-- These sites now answer picture requests with a bot check ("One moment,
-- please...") instead of the image, so readers saw a broken photo and link
-- previews had no picture. The stories then show no photo; the daily photo
-- re-check (collector.recheck_published_photos) does this automatically from now on.
-- Run after 2026-11-29-story-images.sql (it is safe before it too): a story is
-- changed only while its picture is one of the broken addresses below.
-- Check first (must work):
--   select id, image_url from news_items where id in (
--     '9dd4dbdd-144e-41a5-a571-b98d3e5beaf4', 'f7f03663-0b33-4a42-891a-2944bd9091fa', '66d815b5-8da8-48c3-9632-486f75faf3d2',
--     '5c1b85f4-e600-4a2a-aa13-51a2a406764d', '0830dbe8-c695-4d0b-93c3-70926a275576', '4ea6c24e-68b8-46ea-8651-65c43d736bba',
--     '704532db-7a76-4354-bc5a-818e2fd2ac1b', '364fd096-7b00-4990-bf34-71cf8fae02d8');

with broken(id, url) as (values
    -- Construction Kenya: the menu logo (before story-images) or the story photo (after it).
    ('9dd4dbdd-144e-41a5-a571-b98d3e5beaf4'::uuid, 'https://constructionkenya.com/wp-content/uploads/2020/09/Nav.png'),
    ('9dd4dbdd-144e-41a5-a571-b98d3e5beaf4'::uuid, 'https://www.constructionkenya.com/wp-content/uploads/2018/07/dam-project.jpg'),
    ('f7f03663-0b33-4a42-891a-2944bd9091fa'::uuid, 'https://constructionkenya.com/wp-content/uploads/2020/09/Nav.png'),
    ('f7f03663-0b33-4a42-891a-2944bd9091fa'::uuid, 'https://www.constructionkenya.com/wp-content/uploads/2026/11/Muzi-Tulivu.jpg'),
    ('66d815b5-8da8-48c3-9632-486f75faf3d2'::uuid, 'https://constructionkenya.com/wp-content/uploads/2020/09/Nav.png'),
    ('66d815b5-8da8-48c3-9632-486f75faf3d2'::uuid, 'https://www.constructionkenya.com/wp-content/uploads/2026/11/Rosslyn-Grove-Estate.jpg'),
    -- Kenya Engineer: photos given by story-images.
    ('5c1b85f4-e600-4a2a-aa13-51a2a406764d'::uuid, 'https://www.kenyaengineer.co.ke/wp-content/uploads/2026/08/asal-water.png'),
    ('0830dbe8-c695-4d0b-93c3-70926a275576'::uuid, 'https://www.kenyaengineer.co.ke/wp-content/uploads/2026/10/9ASR-Ventures-Infinity-Industrial-Park-Artists-Impression.jpg-scaled.jpg'),
    ('4ea6c24e-68b8-46ea-8651-65c43d736bba'::uuid, 'https://www.kenyaengineer.co.ke/wp-content/uploads/2026/10/construction-safety.jpg'),
    -- Daily News Tanzania.
    ('704532db-7a76-4354-bc5a-818e2fd2ac1b'::uuid, 'https://dailynews.co.tz/wp-content/uploads/2026/10/kny.webp'),
    ('364fd096-7b00-4990-bf34-71cf8fae02d8'::uuid, 'https://dailynews.co.tz/wp-content/uploads/2026/10/IMG-20261021-WA0155.jpg')
), changed as (
  update news_items i
     set image_url = null, updated_at = now()
    from broken b
   where i.id = b.id and i.image_url = b.url
  returning i.id, i.source_id, b.url
)
insert into news_events(news_id, source_id, event_type, payload)
select id, source_id, 'item_image_changed',
       jsonb_build_object('change', 'broken-story-photos-2026-11-29', 'old_image_url', url, 'new_image_url', null)
  from changed;

select count(*) as photos_removed from news_events
 where event_type = 'item_image_changed' and payload->>'change' = 'broken-story-photos-2026-11-29';
