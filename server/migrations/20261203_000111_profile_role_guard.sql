-- Only Become a Host changes an account's role.
--
-- Signed-in users may update their own profile row (RLS), which included
-- profiles.role: a client could make themselves a host from the browser and
-- skip Become a Host's identity check, and a host could turn into a client.
--
-- From the browser (auth.role() 'anon' or 'authenticated') the role may only
-- be set once, from empty to 'host' or 'client': the first Google sign-in
-- fills in the role chosen at sign-up (lib/auth/authCallback.ts). Every other
-- change is refused. The server (service role: POST /api/account/become-host)
-- and the new-user trigger are not affected. profiles_role_check still limits
-- the value to 'host' or 'client'.
--
-- Check first (must work; lists the roles in use):
-- select role, count(*) from public.profiles group by 1;

create or replace function public.varoom_guard_profile_role() returns trigger
language plpgsql as $$
begin
  if coalesce(auth.role(), '') in ('anon', 'authenticated')
     and old.role is not null
     and new.role is distinct from old.role then
    raise exception 'role_change_not_allowed: use Become a Host to change your account type';
  end if;
  return new;
end;
$$;

drop trigger if exists profiles_guard_role on public.profiles;
create trigger profiles_guard_role before update of role on public.profiles
  for each row execute function public.varoom_guard_profile_role();

-- Undo:
-- drop trigger if exists profiles_guard_role on public.profiles;
-- drop function if exists public.varoom_guard_profile_role();
