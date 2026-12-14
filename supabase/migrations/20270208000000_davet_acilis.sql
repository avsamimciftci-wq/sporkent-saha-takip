-- 2026-12-14: iPhone ana ekran uygulaması Safari'de açılan linki göremez. Link Safari'de açılınca (aynı internet bağlantısından)
-- kısa süreliğine not edilir; ana ekrandaki Sporkent simgesi açılınca davet kendiliğinden bulunur. IP açık saklanmaz (özet).
create table if not exists davet_acilis (
  id bigserial primary key,
  ip_ozet text not null,
  tur text not null check (tur in ('kisisel', 'ortak')),
  link text,
  created_at timestamptz not null default now()
);
create index if not exists davet_acilis_ip on davet_acilis (ip_ozet, created_at desc);
alter table davet_acilis enable row level security;
