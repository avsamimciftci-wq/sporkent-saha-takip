-- Ücretsiz plan kullanım ölçümü (2026-12-14): veritabanı boyutu ve dosya alanı (byte).
-- Yalnız sunucu (service role) çağırır; her sabah %90 sınırı kontrol edilir, aşılırsa YK Başkanına bildirim gider.
create or replace function kullanim_olcum() returns jsonb
language sql security definer set search_path = public, storage as $$
  select jsonb_build_object(
    'db', pg_database_size(current_database()),
    'dosya', coalesce((select sum((metadata->>'size')::bigint) from storage.objects), 0)
  );
$$;
revoke all on function kullanim_olcum() from public, anon, authenticated;
grant execute on function kullanim_olcum() to service_role;
