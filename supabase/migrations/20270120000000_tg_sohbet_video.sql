-- TG Sohbeti'nde video (2026-12-03, kullanıcı isteği): en fazla 25 MB; diğer mesajlar gibi 48 saat sonra silinir (saklanmadıysa)
alter table tg_sohbet drop constraint if exists tg_sohbet_tur_check;
alter table tg_sohbet add constraint tg_sohbet_tur_check check (tur in ('metin', 'gorsel', 'pdf', 'excel', 'ses', 'video'));
