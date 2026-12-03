-- TG kararları (2026-12-03): TG toplantısında alınan tavsiye kararları, YK kararları gibi sesli anlatılır,
-- yapay zeka karar diline çevirir ve Sporkent logolu Word belgesi olur (katılan üyeler ve imza tablosuyla).
alter table tg_toplantilar add column if not exists karar_no text;
alter table tg_toplantilar add column if not exists karar_tarihi date;
alter table tg_toplantilar add column if not exists karar_konu text;
alter table tg_toplantilar add column if not exists karar_giris text;
alter table tg_toplantilar add column if not exists kararlar text;
alter table tg_toplantilar add column if not exists ham text;
alter table tg_toplantilar add column if not exists mazeretli text[] not null default '{}';
-- Karar kaydedildiği andaki TG üyeleri saklanır: üyeler değişse de eski kararın imza tablosu değişmez
alter table tg_toplantilar add column if not exists katilimcilar jsonb;
