-- Plaka Bildirimi (2026-12-14): araç ruhsatı / kiralama belgesi fotoğrafı zorunlu;
-- her ortak (kendisi ve yakınları birlikte) en çok 2 araç plakası bildirir. Yeni plaka için önce biri silinir.
alter table plaka_talepleri add column if not exists belgeler text[] not null default '{}';
alter table plaka_talepleri add column if not exists silindi timestamptz;
alter table plaka_talepleri add column if not exists silen text;
create index if not exists plaka_talepleri_ortak on plaka_talepleri (ortak_no) where silindi is null;
