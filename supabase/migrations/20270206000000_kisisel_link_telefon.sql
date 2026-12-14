-- 2026-12-14: Kişiye özel link tek yerden üretilir (YK, TG, DK üyesi, animatör, restoran yetkilisi).
-- Linki üretirken yazılan cep telefonu: giriş kodu SMS'i bu numaraya hazır açılır.
alter table tg_uyeleri add column if not exists telefon text;
