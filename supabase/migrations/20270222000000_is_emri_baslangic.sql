-- İş emrinde başlangıç tarihi (2026-12-30, YK Başkanı isteği). Bitiş, var olan son_tarih alanıdır. Eski kayıtlar boş kalır.
alter table public.kayitlar add column if not exists baslangic date;
