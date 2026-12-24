-- 400 kişiye hazırlık (2026-12-24): program açılışında "gördüklerim" sorgusu (cihaz ya da ad+rol) tabloyu baştan sona taramasın
create index if not exists goruntulemeler_cihaz_idx on public.goruntulemeler (cihaz);
create index if not exists goruntulemeler_ad_rol_idx on public.goruntulemeler (ad, rol);
