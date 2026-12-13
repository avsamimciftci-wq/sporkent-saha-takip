-- Muhasebe Rutin İşler (2026-12-13, kullanıcı isteği): her hafta tekrarlanan işler. 1 = Pazartesi … 7 = Pazar.
-- Haftalık işin "yapıldı" işareti muhasebe_is_takip.ay alanında o haftanın tarihiyle ("YYYY-AA-GG") tutulur.
alter table muhasebe_kalemleri add column if not exists hafta_gunu smallint check (hafta_gunu between 1 and 7);
