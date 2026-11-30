-- Notifications are written only by the server (service role) and the
-- security-definer functions varoom_notify_booking, varoom_notify_team and
-- varoom_team_invite. Before this, any signed-in user could insert a
-- notification with any title and text for anyone (policy "Any logged-in user
-- can create a notification for someone else"), and could rewrite one of
-- their own, recipient included (an update policy on user_id with no column
-- limit). Users keep reading, marking read and deleting their own.
-- Check first (must work): select count(*) from public.notifications where user_id is distinct from recipient_user_id;  -- 0

drop policy if exists "Any logged-in user can create a notification for someone else" on public.notifications;
drop policy if exists notifications_insert_own_or_actor on public.notifications;
drop policy if exists "Users can mark their own notifications read" on public.notifications;

revoke insert, update, delete on public.notifications from anon;
revoke insert, update on public.notifications from authenticated;
-- Marking read is the only change a user makes (notifications_update_own: their own).
grant update (read) on public.notifications to authenticated;

-- Undo:
-- grant insert, update, delete on public.notifications to anon;
-- grant insert, update on public.notifications to authenticated;
-- create policy "Any logged-in user can create a notification for someone else" on public.notifications for insert with check (auth.uid() is not null);
-- create policy notifications_insert_own_or_actor on public.notifications for insert with check ((recipient_user_id = auth.uid()) or (actor_user_id = auth.uid()));
-- create policy "Users can mark their own notifications read" on public.notifications for update using (auth.uid() = user_id);
