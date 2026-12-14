-- 2026-12-14 adres değişikliği: eski adresteki oturumun yeni adrese geçiş koduyla taşınması.
-- Yalnız sunucu (service_role) okur/yazar; kodun kendisi değil SHA-256 özeti saklanır.
create table if not exists public.cihaz_devir (
  kod_ozet text primary key,
  cihaz text not null,
  veri jsonb not null,
  son timestamptz not null,
  created_at timestamptz not null default now()
);
create index if not exists cihaz_devir_cihaz on public.cihaz_devir (cihaz);
alter table public.cihaz_devir enable row level security;
revoke all on public.cihaz_devir from anon, authenticated;
