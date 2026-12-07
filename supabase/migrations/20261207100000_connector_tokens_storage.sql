-- Check-in photos are only for the person's own sign-in. Tokens issued to a connected app
-- (Supabase OAuth access tokens carry client_id) get no access to them.
drop policy if exists "checkins: read own photos" on storage.objects;
drop policy if exists "checkins: add own photos" on storage.objects;
drop policy if exists "checkins: remove own photos" on storage.objects;

create policy "checkins: read own photos" on storage.objects for select to authenticated
  using (
    bucket_id = 'checkins'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and (select auth.jwt() ->> 'client_id') is null
  );

create policy "checkins: add own photos" on storage.objects for insert to authenticated
  with check (
    bucket_id = 'checkins'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and (select auth.jwt() ->> 'client_id') is null
  );

create policy "checkins: remove own photos" on storage.objects for delete to authenticated
  using (
    bucket_id = 'checkins'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and (select auth.jwt() ->> 'client_id') is null
  );
