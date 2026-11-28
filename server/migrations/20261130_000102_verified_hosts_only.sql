-- Only hosts are verified (the seal after a host's name, the roof mark on
-- their listings). Check first (must work):
-- select id, role, verified from public.profiles where verified;

-- Accounts that are not hosts lose the flag.
update public.profiles set verified = false where verified and role is distinct from 'host';

-- And can never hold it: an account that stops being a host stops being verified.
create or replace function public.profiles_verified_hosts_only() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.verified and new.role is distinct from 'host' then
    new.verified := false;
  end if;
  return new;
end;
$$;
drop trigger if exists profiles_verified_hosts_only on public.profiles;
create trigger profiles_verified_hosts_only before insert or update of verified, role on public.profiles
  for each row execute function public.profiles_verified_hosts_only();

-- Undo (the cleared flags are not restored; re-verify hosts from the admin page):
-- drop trigger if exists profiles_verified_hosts_only on public.profiles;
-- drop function if exists public.profiles_verified_hosts_only();
