-- TG Sohbeti (2026-12-01): TG üyeleri, YK Başkanı ve YK üyelerinin ortak grup sohbeti
create table if not exists tg_sohbet (
  id         bigserial primary key,
  cihaz      text not null,
  ad         text,
  unvan      text,
  rol        text,
  tur        text not null default 'metin' check (tur in ('metin', 'gorsel', 'pdf', 'excel')),
  metin      text,
  yol        text,
  dosya_adi  text,
  created_at timestamptz not null default now()
);
create index if not exists tg_sohbet_tarih on tg_sohbet (id desc);
alter table tg_sohbet enable row level security;
