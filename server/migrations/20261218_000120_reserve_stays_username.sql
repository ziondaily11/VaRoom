-- /stays becomes a page (the Marketplace's Stays side,
-- docs/marketplace/STAYS_AND_PROPERTIES_PLAN.md), and public host profiles
-- live at varoom.co.ke/<username>. A page wins over a profile there, so no
-- account may take the username "stays".
--
-- The list is the one from 20261127_000090_host_calendar.sql plus "stays". It
-- must stay equal to RESERVED_USERNAMES in client/lib/profile/usernames.ts
-- (client/test/reserved-usernames.test.js checks this).
--
-- Before running, this must return no rows (a row is an account already named
-- "stays": that host has to pick another name first, or every later save of
-- their profile fails the profiles_username_allowed check):
--   select id, username, role from public.profiles where lower(username) = 'stays';
-- Safe to re-run.

create or replace function public.varoom_username_reserved(p_username text)
returns boolean
language sql
immutable
parallel safe
as $$
  select lower(p_username) = any (array[
    '404', '500', '_app', '_document', '_error', '_next', 'index', 'admin',
    'analytics', 'api', 'booking', 'bookings', 'calendar', 'chats', 'host', 'list',
    'map', 'marketplace', 'notifications', 'onboarding', 'pricing',
    'privacy', 'profile', 'properties', 'settings', 'stays', 'support', 'terms',
    'chat', 'elie', 'login', 'register', 'varoomadmin', 'assets', 'favicon',
    'about', 'account', 'accounts', 'auth', 'billing', 'blog',
    'callback', 'careers', 'checkout', 'contact', 'dashboard', 'discover',
    'download', 'explore', 'faq', 'feed', 'guest', 'guests', 'help', 'home',
    'hosts', 'inbox', 'legal', 'listing', 'listings', 'logout', 'messages',
    'new', 'news', 'null', 'official', 'payments', 'press', 'property',
    'reviews', 'root', 'search', 'security', 'signin', 'signout', 'signup',
    'static', 'staff', 'status', 'system', 'team', 'transactions',
    'undefined', 'user', 'users', 'varoom', 'verify', 'wallet', 'www'
  ]::text[]);
$$;

-- Undo: re-run varoom_username_reserved from
-- 20261127_000090_host_calendar.sql (section 6).
