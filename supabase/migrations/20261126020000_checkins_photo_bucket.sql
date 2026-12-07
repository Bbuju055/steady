-- Private bucket for check-in progress photos. Each person reads, adds and removes only
-- files inside the folder named after their own auth id. Prisma does not manage the storage
-- schema, so this lives here rather than in apps/api/prisma/migrations.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('checkins', 'checkins', false, 10485760, array['image/jpeg', 'image/png', 'image/heic', 'image/heif'])
on conflict (id) do nothing;

create policy "checkins: read own photos" on storage.objects for select to authenticated
  using (bucket_id = 'checkins' and (storage.foldername(name))[1] = (select auth.uid())::text);

create policy "checkins: add own photos" on storage.objects for insert to authenticated
  with check (bucket_id = 'checkins' and (storage.foldername(name))[1] = (select auth.uid())::text);

create policy "checkins: remove own photos" on storage.objects for delete to authenticated
  using (bucket_id = 'checkins' and (storage.foldername(name))[1] = (select auth.uid())::text);
