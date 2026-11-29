-- Personel bölümü: ad, görev, telefon, fotoğraf (depoda personel/… yolu). Mesai saatleri ayarlar tablosunda (personel_mesai).
create table if not exists personel (
  id bigserial primary key,
  ad text not null,
  gorev text,
  telefon text,
  resim text,
  sira int not null default 0,
  guncelleyen text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table personel enable row level security;

-- Personel iki bölümde: genel personel ve güvenlik personeli
alter table personel add column if not exists bolum text not null default 'genel';
alter table personel drop constraint if exists personel_bolum_check;
alter table personel add constraint personel_bolum_check check (bolum in ('genel', 'guvenlik'));

-- Varsayılan mesai saatleri (yönetici, muhasebe, müdür ve şef değiştirebilir)
insert into ayarlar (ad, deger) values ('personel_mesai',
'Başlangıç: 08:30
10:15 – 10:30 Mola
12:00 – 13:00 Ara Dinlenme
15:00 – 15:15 Mola
17:00 Mesai bitimi
Pazar: Hafta Tatili')
on conflict (ad) do nothing;
