-- Muhasebe İş Takibi kalemleri (2026-12-01): YK Başkanı Ayarlar ve Veri Girişi'nden ekler, değiştirir, siler
create table if not exists muhasebe_kalemleri (
  kod        text primary key,
  tur        text not null check (tur in ('rutin', 'odeme')),
  ad         text not null,
  gun        int check (gun between 1 and 31),      -- ödemenin son günü (ayın günü)
  ayin_sonu  boolean not null default false,        -- son gün ayın son günü
  aylar      int[],                                  -- null: her ay; yoksa yalnız bu aylarda (1-12)
  sira       int not null default 0,
  created_at timestamptz not null default now()
);
alter table muhasebe_kalemleri enable row level security;
insert into muhasebe_kalemleri (kod, tur, ad, sira) values
  ('r1', 'rutin', 'Ortakların devreden bakiyesine %4 faiz işlemi uygulanması', 1),
  ('r2', 'rutin', 'Ay başında ve sonunda ortaklara bakiye bilgisi gönderilmesi', 2),
  ('r3', 'rutin', 'Çalışanların maaş hesaplaması ve bordro düzenlenmesi', 3),
  ('r4', 'rutin', 'Her ay başında kooperatif gelir-giderlerinin Excel olarak yönetime iletilmesi', 4),
  ('r5', 'rutin', 'Ortaklara ait bir değişiklik hususunda gerekli evrakların hazırlanması', 5),
  ('r6', 'rutin', 'Ortakların eksik evraklarının kontrolü ve takibinin sağlanması', 6),
  ('r7', 'rutin', 'Ortaklardan gelen aramaların ve soruların cevaplanması', 7),
  ('r8', 'rutin', 'Ortaklardan gelen itiraz yazılarının yönetime iletilip dönüşün hazırlanması', 8),
  ('r9', 'rutin', 'Bakiyesi belirlenen üst limite ulaşan ortağın icraya verilmesi', 9),
  ('r10', 'rutin', 'Gelir-gider faturalarının Luca programına işlenmesi', 10),
  ('r11', 'rutin', 'Yapılan harcama fişlerinin Luca programına işlenmesi', 11),
  ('r12', 'rutin', 'Banka gelir-giderlerinin Luca programına işlenmesi', 12),
  ('r13', 'rutin', 'Ödenmeyen faturalara karşılık cari takibi ve yönetime bilgi verilmesi', 13),
  ('r14', 'rutin', 'Yönetimin istediği paylaşımların bilgilendirme grubuna gönderilmesi', 14),
  ('r15', 'rutin', 'SGK ve vergi tahakkuk belgelerinin ödeme takibinin sağlanması', 15),
  ('r16', 'rutin', 'İcrası olan çalışanların takibi, icranın ödenmesi ve maaştan kesilmesi', 16),
  ('r17', 'rutin', 'Bankalara gerekli otomatik ödeme talimatının verilmesi', 17),
  ('r18', 'rutin', 'İşe giriş ve işten çıkışlarda evrak hazırlanması, mali müşavire iletilmesi', 18),
  ('r19', 'rutin', 'İSG uzmanına ve doktora yeni işe girişlerde bilgi verilmesi', 19),
  ('r20', 'rutin', 'Personel ücretli ya da ücretsiz izne gideceğinde belge imzalatılması', 20)
on conflict (kod) do nothing;
insert into muhasebe_kalemleri (kod, tur, ad, gun, ayin_sonu, aylar, sira) values
  ('muhtasar', 'odeme', 'Muhtasar ve Prim Hizmet Beyannamesi (stopaj + SGK bildirimi)', 26, false, null, 1),
  ('damga', 'odeme', 'Damga vergisi beyannamesi', 26, false, null, 2),
  ('sgk', 'odeme', 'SGK prim ödemesi', null, true, null, 3),
  ('kdv1', 'odeme', 'KDV beyanı ve ödemesi (KDV-1)', 28, false, null, 4),
  ('kdv2', 'odeme', 'KDV-2 (sorumlu sıfatıyla KDV)', 25, false, null, 5),
  ('gecici', 'odeme', 'Geçici vergi', 17, false, '{5,8,11}', 6),
  ('kurumlar', 'odeme', 'Yıllık kurumlar vergisi beyanı ve ödemesi', null, true, '{4}', 7),
  ('emlak1', 'odeme', 'Emlak vergisi 1. taksit', 31, false, '{5}', 8),
  ('emlak2', 'odeme', 'Emlak vergisi 2. taksit', 30, false, '{11}', 9)
on conflict (kod) do nothing;
