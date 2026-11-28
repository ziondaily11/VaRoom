-- Photos on the admin page (server/routes/adminRoutes.js). Check first (must
-- work): select count(*) from public.admins;

-- An admin's own profile photo (POST /admin/me/photo), stored in R2 like
-- members' avatars; photo_key is its object key, shown through
-- /api/photos/avatars/...
alter table public.admins add column if not exists photo_key text;

-- Sign-ins now carry the account id, so the list can show each person's
-- photo. A function's columns cannot change in place: drop, then create.
drop function if exists public.admin_recent_signins(timestamptz);
create function public.admin_recent_signins(p_since timestamptz)
returns table (email text, provider text, last_sign_in_at timestamptz, id uuid)
language sql stable security definer set search_path = public, auth as $$
  select u.email::text, coalesce(u.raw_app_meta_data ->> 'provider', 'email'), u.last_sign_in_at, u.id
  from auth.users u where u.last_sign_in_at >= p_since order by u.last_sign_in_at desc limit 5000;
$$;
revoke all on function public.admin_recent_signins(timestamptz) from public, anon, authenticated;

-- Undo:
-- alter table public.admins drop column if exists photo_key;
-- drop function if exists public.admin_recent_signins(timestamptz);
-- create function public.admin_recent_signins(p_since timestamptz)
-- returns table (email text, provider text, last_sign_in_at timestamptz)
-- language sql stable security definer set search_path = public, auth as $$
--   select u.email::text, coalesce(u.raw_app_meta_data ->> 'provider', 'email'), u.last_sign_in_at
--   from auth.users u where u.last_sign_in_at >= p_since order by u.last_sign_in_at desc limit 5000;
-- $$;
-- revoke all on function public.admin_recent_signins(timestamptz) from public, anon, authenticated;
