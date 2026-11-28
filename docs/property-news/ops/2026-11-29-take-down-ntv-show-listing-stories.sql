-- Take down three NTV stories whose published body is the raw NTV page,
-- including the station's list of shows (2026-11-29).
-- Rollback: 2026-11-29-take-down-ntv-show-listing-stories-rollback.sql
-- Cause: _complete_body swapped the editor's cleaned body for the scraped page
-- (fixed in property-news-editor-cleanup). Atomic and safe to re-run.
--
-- Check first: expect 3 rows, all 'published'.
--   select id, review_status, source_title from news_items
--    where id in ('66bb5ebd-fadf-48fb-8167-dc87e29669b3', 'da413093-fccf-46e7-ad8a-975c0cba450c',
--                 '39dd2952-66b7-484b-8865-40cd3b7b1e3f');

with taken_down as (
  update news_items
     set review_status = 'rejected', updated_at = now()
   where id in ('66bb5ebd-fadf-48fb-8167-dc87e29669b3',  -- Six dead, five rescued as building collapses along Mombasa Road
                'da413093-fccf-46e7-ad8a-975c0cba450c',  -- Kenya breached constitution in building US-backed Ebola quarantine site
                '39dd2952-66b7-484b-8865-40cd3b7b1e3f')  -- Seven years later, Jeevanjee housing project buyers still have no homes
     and review_status = 'published'
  returning id, source_id
)
insert into news_events(news_id, source_id, event_type, payload)
select id, source_id, 'item_taken_down',
       jsonb_build_object('change', 'take-down-ntv-show-listings-2026-11-29',
                          'reason', 'published body was the raw NTV page including its show listings')
  from taken_down;

select count(*) as still_published from news_items
 where review_status = 'published'
   and id in ('66bb5ebd-fadf-48fb-8167-dc87e29669b3', 'da413093-fccf-46e7-ad8a-975c0cba450c',
              '39dd2952-66b7-484b-8865-40cd3b7b1e3f');
