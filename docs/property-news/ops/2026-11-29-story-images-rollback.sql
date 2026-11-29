-- Undo 2026-11-29-story-images.sql: restore each story's previous picture and the two sources' config.
update news_items i
   set image_url = e.payload->>'old_image_url', updated_at = now()
  from news_events e
 where e.news_id = i.id and e.event_type = 'item_image_changed' and e.payload->>'change' = 'story-images-2026-11-29'
   and i.image_url = e.payload->>'new_image_url';
update news_sources set parser_config = parser_config - 'image_hosts' where name in ('The Star Kenya', 'Citizen Digital');
