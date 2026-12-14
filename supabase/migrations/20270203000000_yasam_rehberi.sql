-- 2026-12-14: Site Yaşam Rehberi maddeleri veritabanına taşındı; YK Başkanı Ayarlar ve Veri Girişi'nden ekler, düzenler, sıralar.
-- resim: depodaki yol ya da "web:" ile başlayan uygulama içi dosya (ilk üç madde)
create table if not exists yasam_rehberi (
  id bigserial primary key,
  sira int not null default 0,
  baslik text not null,
  ozet text,
  resim text,
  ekleyen text,
  created_at timestamptz not null default now()
);
alter table yasam_rehberi enable row level security;
revoke all on yasam_rehberi from anon, authenticated;
-- YK Başkanının istediği sıra: Bahçe Atıkları 1, Basit Tadilat 2, Çöp 3
insert into yasam_rehberi (sira, baslik, ozet, resim)
select * from (values
  (1, 'Bahçe Atıkları', 'Yalnız Çarşamba ve Pazar günleri sokakta uygun alana bırakılır.', 'web:yasam/3_bahce.webp'),
  (2, 'Basit Tadilat ve Tamirat', 'Yalnız Çarşamba ve Perşembe. Pazar ile millî ve dinî bayramlarda yapılmaz.', 'web:yasam/1_tadilat.webp'),
  (3, 'Çöpe Yalnızca Evsel Atık', 'Hafriyat, moloz ve benzeri malzemeler çöpe atılamaz.', 'web:yasam/2_cop.webp')
) v(sira, baslik, ozet, resim)
where not exists (select 1 from yasam_rehberi);
