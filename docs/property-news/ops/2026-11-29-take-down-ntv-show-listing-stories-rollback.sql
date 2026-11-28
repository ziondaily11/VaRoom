-- Reverses 2026-11-29-take-down-ntv-show-listing-stories.sql. published_at was
-- left unchanged, so the stories return to their original place in the feed.
update news_items set review_status = 'published', updated_at = now()
 where id in (select news_id from news_events
               where event_type = 'item_taken_down'
                 and payload->>'change' = 'take-down-ntv-show-listings-2026-11-29');
