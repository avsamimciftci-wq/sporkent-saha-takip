-- YK toplantısı "Toplantıyı bitir" (2026-12-03): biten toplantı geçmiş toplantılara geçer, kararları yazılır
alter table yk_toplantilar add column if not exists bitti_at timestamptz;
-- TG toplantılarında da "Toplantıyı bitir"
alter table tg_toplantilar add column if not exists bitti_at timestamptz;
