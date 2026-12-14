-- 2026-12-14 (YK Başkanı isteği): özel davet linki bütün görevler için (davetli, YK, TG, DK, animatör, restoran, müdür, şef, muhasebe).
-- Hepsi linke dokunup YK Başkanından SMS ile giriş kodu ister; kodla girer.
alter table tg_uyeleri drop constraint if exists tg_uyeleri_rol_check;
alter table tg_uyeleri add constraint tg_uyeleri_rol_check check (rol in ('uye', 'yonetim', 'restoran', 'baskan', 'animator', 'mudur', 'sef', 'muhasebe'));
