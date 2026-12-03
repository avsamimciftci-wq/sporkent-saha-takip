-- TG toplantı anketi (2026-12-03, kullanıcı isteği): yeni TG toplantısı girilince TG Sohbetine otomatik
-- "katılacak mısınız?" anketi düşer; toplantı günü akşamına (23.59) kadar silinmez.
alter table tg_sohbet drop constraint if exists tg_sohbet_tur_check;
alter table tg_sohbet add constraint tg_sohbet_tur_check check (tur in ('metin', 'gorsel', 'pdf', 'excel', 'ses', 'video', 'anket'));
alter table tg_sohbet add column if not exists toplanti_id bigint references tg_toplantilar(id) on delete cascade;
alter table tg_sohbet add column if not exists kalis_at timestamptz;

create table if not exists tg_anket_oy (
  mesaj_id   bigint not null references tg_sohbet(id) on delete cascade,
  cihaz      text not null,
  ad         text,
  secim      text not null check (secim in ('evet', 'hayir')),
  updated_at timestamptz not null default now(),
  primary key (mesaj_id, cihaz)
);
alter table tg_anket_oy enable row level security;
