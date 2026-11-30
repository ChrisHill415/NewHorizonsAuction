-- Optional: run only when enabling organizer photo uploads.
-- This adds a new bucket record to Supabase storage metadata.
-- It does not alter existing bucket settings.
insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
  values ('auction-photos', 'auction-photos', true, 4194304, array['image/jpeg', 'image/png', 'image/webp'])
  on conflict (id) do nothing;
