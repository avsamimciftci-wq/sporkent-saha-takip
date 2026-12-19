-- Gün Sonu Raporu (2026-12-19, YK Başkanı isteği): müdür, şef ve muhasebe gün içinde yapılan işleri resimli yazar.
create table if not exists gun_sonu (
  id          bigint generated always as identity primary key,
  metin       text not null,
  resimler    text[] not null default '{}',
  ekleyen     text not null,
  rol         text not null,
  cihaz       text,
  created_at  timestamptz not null default now()
);
create index if not exists gun_sonu_tarih on gun_sonu (created_at desc);
alter table gun_sonu enable row level security;
