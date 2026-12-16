-- 2026-12-16: devriyede konumun neden alınamadığı: izin | yaklasik | zayif | kapali | sinir
alter table devriye_turlari add column if not exists konum_sorun text;
