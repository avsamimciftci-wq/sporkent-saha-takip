-- Önceki TG kararları arşivi (2026-12-03): YK Başkanı ve TG Başkanı eski kararları PDF ya da Word olarak yükler;
-- TG Toplantıları'nı gören herkes (YK, TG) açıp indirebilir.
create table if not exists tg_karar_belgeleri (
  id bigserial primary key,
  baslik text not null,
  karar_no text,
  tarih date,
  tur text not null check (tur in ('pdf', 'word')),
  yol text not null,
  dosya_adi text,
  ekleyen text,
  created_at timestamptz not null default now()
);
create index if not exists tg_karar_belgeleri_tarih on tg_karar_belgeleri (tarih desc nulls last, id desc);
alter table tg_karar_belgeleri enable row level security;
