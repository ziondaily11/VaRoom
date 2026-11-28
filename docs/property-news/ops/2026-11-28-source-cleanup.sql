-- Property News source clean-up (2026-11-28).
-- Rollback: 2026-11-28-source-cleanup-rollback.sql
-- Each statement is atomic and safe to re-run: only rows that actually change
-- get an audit event, and config changes record the previous values.
--
-- Check first: expect 73 active web sources now and 25 after this file.
--   select count(*) as active_web_sources_before from news_sources where active and platform = 'web';
--
-- Evidence (7 days of collector logs, 21-28 Nov): these sources only ever
-- yield site menus, marketing, listings, old posts or errors.

-- 1. Switch off 49 sources that never produce news.
with changes(id, reason) as (values
  ('0c9b1547-9ea1-4966-9bc7-e2d9ef50b95d'::uuid, 'Absa Kenya Home Loans: bank site: only banking menu links'),
  ('ace3511b-cfd3-4244-a31a-c366bcd3961b'::uuid, 'Africa Property Investment Events: events site: only menu links'),
  ('2e34e0ef-3a4a-4bf7-9723-650fe11eca1c'::uuid, 'Anjarwalla & Khanna Advocates: feed carries US law posts, not Kenyan property'),
  ('d9655923-c538-478d-a550-37d94d5b92f2'::uuid, 'Architectural Association of Kenya: only membership/menu links'),
  ('04a4c14b-6763-4e2e-9c9e-0f4156c09fe2'::uuid, 'Archstone Kenya: agency blog: marketing and menu links'),
  ('1ef1eda6-ee87-40e5-8353-44ecc5860427'::uuid, 'Boma Yangu Portal: portal: only registration/menu links, no feed'),
  ('1da99bca-3a2b-4f7f-bd55-691b9f9bc56e'::uuid, 'BORAQS: only board/menu links'),
  ('1050dc71-5915-4f7c-bf0c-756f729054ba'::uuid, 'Broll Property Group: corporate site: menu links, no Kenyan news'),
  ('6590a3c5-2606-4e97-b6e9-32f664792806'::uuid, 'Capital Markets Authority Kenya: feed is the comments feed, frequent timeouts'),
  ('18827a7d-80a4-4b4e-9f04-136bdb11e4aa'::uuid, 'Central Bank of Kenya: rates and reports, never a property story'),
  ('170ee64f-dd35-4fbd-a4cb-955a5c2f6f31'::uuid, 'Centum Real Estate: no story in 2+ months of runs'),
  ('475c30c5-aefe-409a-b522-2654001b4064'::uuid, 'Co-operative Bank Kenya: feed lists auction notices by person name'),
  ('f4bf8d44-d10c-44e8-81ca-fb926bdf0695'::uuid, 'Commercial Property Kenya: no story ever'),
  ('3aee65bd-669f-44f0-b54f-6994a58394ef'::uuid, 'Cytonn Investments: fund product pages only'),
  ('3c1e941a-1d7c-457e-a7dc-4d11f2cd4388'::uuid, 'Cytonn Real Estate: blog from 2017-2020, personal finance'),
  ('a5a46157-27bc-4cb1-b074-06601ef8f22a'::uuid, 'DLA Piper Africa (IKM Advocates): only menu links, frequent 5xx'),
  ('48ce17cc-4287-4d82-82a9-d9aaceb068e9'::uuid, 'East Africa Property Investment Summit: event site, off-host links, timeouts'),
  ('d1b81733-7da5-4ff4-8a89-835e944fa262'::uuid, 'Energy and Petroleum Regulatory Authority: robots.txt disallows, menu links only'),
  ('16af45c8-83b8-4e60-b49d-9fe9516e0d75'::uuid, 'Family Bank Kenya: bank site: only banking menu links'),
  ('7de64b30-41e8-4851-8c05-3d6a74ec9876'::uuid, 'Grit Real Estate Income Group: corporate menu links only'),
  ('caac8b15-6131-4d80-ac19-1a3ca444fcd1'::uuid, 'Institution of Engineers of Kenya: calendar/menu links only'),
  ('2f3d09d9-c17c-485c-8494-48282f123217'::uuid, 'Karengata Property Managers: only a test post'),
  ('ed6e30c9-e7fd-4969-b372-a82259311e18'::uuid, 'KCB Real Estate: bank policy pages, blocked 403'),
  ('d347f4e6-441c-4e06-8650-2352073180e2'::uuid, 'Kenya Land Alliance: only the home link'),
  ('323aa0ab-92dc-4183-bcd4-6244c51300d9'::uuid, 'Kenya Law: catalogue and tribunal menu links only'),
  ('4006bd2c-be38-4b31-b38a-bf59f8759715'::uuid, 'Kenya Power: customer service menu links only'),
  ('3ac95b0b-f51f-478c-9989-377b4cd41b7a'::uuid, 'Kenya Revenue Authority: tax guidance menu links only'),
  ('aad1566c-de56-46b1-a00b-c4eb7a2941c3'::uuid, 'Konza Technopolis: board/careers menu links only'),
  ('c3adcf16-a71c-4286-9906-ababc9750203'::uuid, 'Maploti East Africa: listing site menu links only'),
  ('dcf7c663-476b-4da5-accb-e6b9bb23c3ad'::uuid, 'MiVida Homes: developer menu links only'),
  ('d040cd69-b4b9-496b-87ad-a6bef6c927dd'::uuid, 'Nairobi Planning Innovations: static competition pages only'),
  ('e46aa82e-dc16-4cfc-9555-2d3220270355'::uuid, 'National Environment Management Authority: mostly menu links, no property stories'),
  ('914d46df-7814-40a9-968e-98f403211f9c'::uuid, 'National Housing Corporation Kenya: menu links only, no feed found'),
  ('a5e3052e-a708-49a4-8ef1-c5f5bd116b25'::uuid, 'National Land Commission: menu links only, its feed is empty'),
  ('0b541fb6-af1f-4948-a0ac-70787a9eed8c'::uuid, 'NCBA Property Hub: corporate menu links only'),
  ('00de8ebe-2492-4a33-a384-e109c982ca6b'::uuid, 'Optiven Real Estate: sales event marketing only'),
  ('1161e523-ba7a-41db-835e-c44f04b66672'::uuid, 'Pam Golding Properties Kenya: property listings only'),
  ('5a839f52-60d0-42e0-b004-d1773ee907c9'::uuid, 'Parliament of Kenya (candidate): menu links only'),
  ('e95c345a-6a5d-4ba5-b075-0f83068b9e27'::uuid, 'Real Estate Kenya: dns errors, evergreen guides'),
  ('617f7b31-e559-4cb8-b979-5c671a876645'::uuid, 'Savills Research: menu links only'),
  ('867c1260-8e0a-4bf5-8048-1ff12bb7f7ea'::uuid, 'Shelter Afrique: careers/tenders menu links only'),
  ('e5b92341-85e5-4dd8-83fd-9485ba4839c8'::uuid, 'Special Economic Zones Authority Kenya: menu links only'),
  ('90baef55-5ec4-47ba-9276-fd90e909e0ab'::uuid, 'State Dept for Housing & Urban Development: menu links only, no feed found'),
  ('2c27d95e-af29-401a-aee3-3f2d8131b366'::uuid, 'State House Kenya: presidential press releases, not property'),
  ('461dac09-6464-483c-9d30-653d675f8a86'::uuid, 'The EastAfrican: blocked 403 since 2026-11-04'),
  ('56a81c5f-e217-4c66-9187-7bffc591884e'::uuid, 'The Hass Property Index: development marketing posts only'),
  ('4d10bf48-a981-4036-bcdf-05b58b4744d3'::uuid, 'Tuko Business & Economy: jobs and visa stories, Tuko News already covered'),
  ('eccf3843-fcc2-4ed0-bba8-8282b78d3077'::uuid, 'Villa Care Kenya: no story since 2026-09-26'),
  ('ddab2dc0-00a4-4c03-a0bb-a31f09ab340a'::uuid, 'Water Services Regulatory Board: tariff and tender notices only')
), deactivated as (
  update news_sources s
     set active = false, updated_at = now()
    from changes c
   where s.id = c.id and s.active
  returning s.id, c.reason
)
insert into news_events(source_id, event_type, payload)
select id, 'source_deactivated', jsonb_build_object('reason', reason, 'change', 'source-cleanup-2026-11-28')
  from deactivated;

-- 2. Point The Star and Construction Kenya at pages that list articles, and
--    switch on Daily Nation with its Kenya feed (robots.txt allows the feed
--    and article pages). The previous config is kept in the event payload.
with changes(id, method, config) as (values
  ('d2c00080-3d61-4eac-8e88-2f5cf59ab065'::uuid, 'html', jsonb_build_object(
     'discovery_url', 'https://www.the-star.co.ke/business',
     'urls', jsonb_build_array('https://www.the-star.co.ke/business'),
     'url_regex', '^/business/(?:[a-z-]+/)?\d{4}-\d{2}-\d{2}-[a-z0-9-]+$',
     'max_articles', 20)),
  ('4bcff210-d0e6-4508-9fb5-f0189d94cab9'::uuid, 'rss', jsonb_build_object(
     'discovery_url', 'https://www.constructionkenya.com/feed/',
     'urls', jsonb_build_array('https://www.constructionkenya.com/feed/'),
     'max_articles', 10)),
  ('81cf69c3-82cf-4719-bd50-90935b46e93b'::uuid, 'rss', jsonb_build_object(
     'discovery_url', 'https://nation.africa/kenya/rss.xml',
     'urls', jsonb_build_array('https://nation.africa/kenya/rss.xml'),
     'max_articles', 25,
     'exclude_url_contains', jsonb_build_array('listing', 'listings', 'properties-for-sale', 'properties-for-rent',
       'for-sale', 'for-rent', 'property-listing', 'property-search',
       '/sports/', '/life-and-style/', '/videos/', '/podcasts/')))
), before as (
  select s.id, s.parser_config, s.fetch_method, s.active from news_sources s join changes c using (id)
), updated as (
  update news_sources s
     set parser_config = s.parser_config || c.config, fetch_method = c.method, active = true, updated_at = now()
    from changes c
   where s.id = c.id
     and (s.parser_config || c.config <> s.parser_config or s.fetch_method <> c.method or not s.active)
  returning s.id
)
insert into news_events(source_id, event_type, payload)
select b.id, 'source_config_updated', jsonb_build_object('change', 'source-cleanup-2026-11-28',
       'previous', jsonb_build_object('parser_config', b.parser_config, 'fetch_method', b.fetch_method, 'active', b.active))
  from before b join updated u using (id);

-- 3. The registry's default link filter matches parts of words in the URL
--    ("search" in "research", "about" in "what-we-know-about-...", "service"
--    in "civil-service", "register" in "title-deeds-registered"), so real
--    articles were dropped before they were even counted. Keep only the
--    listing terms. Applies to the still-active sources that carry it.
with before as (
  select id, parser_config->'exclude_url_contains' as previous
    from news_sources
   where active and parser_config->'exclude_url_contains' ? 'about'
), updated as (
  update news_sources s
     set parser_config = jsonb_set(s.parser_config, '{exclude_url_contains}', jsonb_build_array(
           'listing', 'listings', 'properties-for-sale', 'properties-for-rent',
           'for-sale', 'for-rent', 'property-listing', 'property-search')),
         updated_at = now()
    from before b
   where s.id = b.id
  returning s.id
)
insert into news_events(source_id, event_type, payload)
select b.id, 'source_config_updated', jsonb_build_object('change', 'source-cleanup-2026-11-28-link-filter',
       'previous_exclude_url_contains', b.previous)
  from before b join updated u using (id);

select count(*) as active_web_sources_after from news_sources where active and platform = 'web';
