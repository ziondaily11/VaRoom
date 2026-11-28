-- Reverses 2026-11-28-source-cleanup.sql, in reverse order. Each statement is
-- atomic and restores the values recorded in news_events when it ran.

-- 3. Restore each source's previous link filter.
update news_sources s
   set parser_config = jsonb_set(s.parser_config, '{exclude_url_contains}', e.payload->'previous_exclude_url_contains'),
       updated_at = now()
  from news_events e
 where e.source_id = s.id
   and e.event_type = 'source_config_updated'
   and e.payload->>'change' = 'source-cleanup-2026-11-28-link-filter';

-- 2. Restore The Star, Construction Kenya and Daily Nation as they were.
update news_sources s
   set parser_config = e.payload->'previous'->'parser_config',
       fetch_method = e.payload->'previous'->>'fetch_method',
       active = (e.payload->'previous'->>'active')::boolean,
       updated_at = now()
  from news_events e
 where e.source_id = s.id
   and e.event_type = 'source_config_updated'
   and e.payload->>'change' = 'source-cleanup-2026-11-28';

-- 1. Switch the 49 sources back on.
update news_sources set active = true, updated_at = now()
 where id in (select source_id from news_events
               where event_type = 'source_deactivated' and payload->>'change' = 'source-cleanup-2026-11-28');

select count(*) as active_web_sources_after_rollback from news_sources where active and platform = 'web';
