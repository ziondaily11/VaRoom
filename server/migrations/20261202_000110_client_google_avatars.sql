-- Clients who signed in with Google and have no profile photo get their
-- Google profile photo, once. New Google clients get it when their profile is
-- created (lib/auth/authCallback.ts); this catches the clients from before.
-- A client who later removes the photo keeps it removed: nothing re-applies it.
-- Clients without a Google photo show VaRoom's default picture in the app
-- (no row change).
--
-- Only profiles.avatar_url changes, only for role = 'client' rows whose photo
-- is empty, and only to a Google-hosted https photo from that same user's
-- sign-in details. The account-details guard (migration 000062) covers phone,
-- full name and username, not the photo.
--
-- Check first (must work; it is the number of rows this will update):
-- select count(*)
-- from public.profiles p
-- join auth.users u on u.id = p.id
-- where p.role = 'client'
--   and nullif(btrim(p.avatar_url), '') is null
--   and coalesce(nullif(u.raw_user_meta_data->>'avatar_url', ''), nullif(u.raw_user_meta_data->>'picture', '')) like 'https://%.googleusercontent.com/%';

update public.profiles p
set avatar_url = coalesce(nullif(u.raw_user_meta_data->>'avatar_url', ''), nullif(u.raw_user_meta_data->>'picture', ''))
from auth.users u
where u.id = p.id
  and p.role = 'client'
  and nullif(btrim(p.avatar_url), '') is null
  and coalesce(nullif(u.raw_user_meta_data->>'avatar_url', ''), nullif(u.raw_user_meta_data->>'picture', '')) like 'https://%.googleusercontent.com/%';

-- Undo (puts the photo back to empty for the rows that still hold the Google photo this set):
-- update public.profiles p
-- set avatar_url = null
-- from auth.users u
-- where u.id = p.id
--   and p.role = 'client'
--   and p.avatar_url = coalesce(nullif(u.raw_user_meta_data->>'avatar_url', ''), nullif(u.raw_user_meta_data->>'picture', ''))
--   and p.avatar_url like 'https://%.googleusercontent.com/%';
