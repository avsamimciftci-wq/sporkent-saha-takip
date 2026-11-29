-- Aidat: resim yerine yönetici ve muhasebenin elle doldurduğu aylık ödeme tablosu (tek kayıt).
-- kolonlar: sütun adları; satirlar: 12 ay × sütun sayısı kadar tutar (boş = null).
create table if not exists aidat_tablosu (
  id int primary key default 1 check (id = 1),
  baslik text,
  kolonlar jsonb not null,
  satirlar jsonb not null,
  guncelleyen text,
  updated_at timestamptz not null default now()
);
alter table aidat_tablosu enable row level security;

insert into aidat_tablosu (id, kolonlar, satirlar, guncelleyen) values (1,
  '["Aidat", "Milli Emlak Ecrimisili", "Emlak Vergisi", "Belediye Ecrimisili 2023–2025", "Altyapı Katkı Payı"]',
  '[[6750,null,null,null,null],[6750,1250,null,null,null],[6750,null,null,null,6000],[6750,null,3750,15336,6000],
    [6750,null,null,null,6000],[6750,null,null,null,null],[6750,null,null,null,null],[6750,null,null,null,null],
    [6750,null,null,null,null],[4150,null,3750,null,null],[4150,2343.80,null,null,null],[4150,null,null,null,null]]',
  'İlk kayıt')
on conflict (id) do nothing;
