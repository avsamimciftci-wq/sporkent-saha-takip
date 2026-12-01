-- TG Sohbeti: sesli mesaj, düzenleme, sabitleme, okundu bilgisi (2026-12-01)
alter table tg_sohbet drop constraint if exists tg_sohbet_tur_check;
alter table tg_sohbet add constraint tg_sohbet_tur_check check (tur in ('metin', 'gorsel', 'pdf', 'excel', 'ses'));
alter table tg_sohbet add column if not exists sure int;
alter table tg_sohbet add column if not exists duzenlendi_at timestamptz;
alter table tg_sohbet add column if not exists sabit_at timestamptz;
-- Kişinin okuduğu son mesaj
create table if not exists tg_sohbet_okuma (
  cihaz      text primary key,
  son_id     bigint not null default 0,
  updated_at timestamptz not null default now()
);
alter table tg_sohbet_okuma enable row level security;
-- Bugüne kadarki mesajlar herkese okunmuş sayılır (ilk açılışta yüzlerce okunmamış çıkmasın)
insert into tg_sohbet_okuma (cihaz, son_id)
  select cihaz, (select coalesce(max(id), 0) from tg_sohbet) from uyeler where durum = 'onayli'
  on conflict (cihaz) do nothing;
