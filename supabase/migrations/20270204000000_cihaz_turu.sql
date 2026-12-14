-- 2026-12-14: girişin telefon mu bilgisayar mı olduğu (YK Başkanı, muhasebe, TG Başkanı: en çok 1 telefon + 1 bilgisayar)
alter table uyeler add column if not exists cihaz_turu text;
