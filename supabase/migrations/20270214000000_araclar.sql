-- Araçlar (2026-12-16, YK Başkanı isteği): kooperatif araçlarının muayene ve trafik sigortası bitiş tarihleri.
create table if not exists araclar (
  id                  bigint generated always as identity primary key,
  ad                  text not null,
  plaka               text,
  muayene             date,
  sigorta             date,
  muayene_hatirlatma  smallint not null default 0,  -- 1: 7 gün kala, 2: 1 gün kala, 3: süresi geçti bildirimi gönderildi
  sigorta_hatirlatma  smallint not null default 0,
  guncelleyen         text,
  updated_at          timestamptz not null default now(),
  created_at          timestamptz not null default now()
);
alter table araclar enable row level security;

-- Muhasebe Rutin İşler'deki araç satırları ("Araç muayenesi · PLAKA (araç)") buraya taşınır; iki yerde iki ayrı tarih kalmasın.
with kaynak as (
  select k.kod, k.ad like 'Araç muayenesi · %' as muayene_mi, trim(split_part(k.ad, ' · ', 2)) as arac,
    make_date(coalesce(k.yil, extract(year from current_date)::int), k.aylar[1], k.gun) as t, k.yil
  from muhasebe_kalemleri k
  where (k.ad like 'Araç muayenesi · %' or k.ad like 'Trafik sigortası yenileme · %') and cardinality(k.aylar) = 1 and k.gun is not null
), tarihli as (
  -- Her yıl tekrarlanan sigortada sıradaki tarih; o tarihin işi yapıldıysa bir sonraki yıl
  select kod, muayene_mi, arac, case when yil is not null then t
    when t < current_date or exists (select 1 from muhasebe_is_takip i where i.kalem = kaynak.kod and i.ay = to_char(t, 'YYYY-MM') and i.yapildi_at is not null)
      then (t + interval '1 year')::date else t end as t
  from kaynak
)
insert into araclar (ad, plaka, muayene, sigorta, guncelleyen)
select coalesce(nullif(trim(substring(arac from '\((.*)\)')), ''), arac), nullif(trim(regexp_replace(arac, '\(.*$', '')), ''),
  max(t) filter (where muayene_mi), max(t) filter (where not muayene_mi), 'Rutin İşler''den taşındı'
from tarihli where not exists (select 1 from araclar) group by arac;

delete from muhasebe_kalemleri k where (k.ad like 'Araç muayenesi · %' or k.ad like 'Trafik sigortası yenileme · %')
  and exists (select 1 from araclar a where k.ad like '%· ' || a.plaka || ' (' || a.ad || ')');
