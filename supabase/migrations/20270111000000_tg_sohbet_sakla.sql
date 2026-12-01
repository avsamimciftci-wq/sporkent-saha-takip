-- TG Sohbeti: mesajlar 48 saat sonra silinir; TG Başkanı ya da YK Başkanı sakladıysa (ya da sabitlediyse) kalır
alter table tg_sohbet add column if not exists saklandi_at timestamptz;
alter table tg_sohbet add column if not exists saklayan text;
