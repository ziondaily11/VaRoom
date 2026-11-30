-- Admin temporary passwords (server/routes/adminRoutes.js). A super admin
-- gives a locked-out admin a temporary password from the Admins page. It
-- works for one sign-in within 24 hours; that session can only set a new
-- password (must_change_password), and the temporary one stops working at
-- once. Signed-in admins can also change their own password.
-- Check first (must work): select count(*) from public.admins;

alter table public.admins
  add column if not exists must_change_password boolean not null default false,
  add column if not exists temp_password_expires_at timestamptz;

-- Undo:
-- alter table public.admins drop column if exists must_change_password, drop column if exists temp_password_expires_at;
