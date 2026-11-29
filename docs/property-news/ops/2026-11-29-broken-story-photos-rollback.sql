-- Undo 2026-11-29-broken-story-photos.sql: give each story back the photo it had,
-- while it still has none.
update news_items i
   set image_url = e.payload->>'old_image_url', updated_at = now()
  from news_events e
 where e.news_id = i.id and e.event_type = 'item_image_changed' and e.payload->>'change' = 'broken-story-photos-2026-11-29'
   and i.image_url is null;
