-- 2026-12-15 (YK Başkanı kararı): programda az veri. Aylık rapor PDF'i YK Başkanı açtıktan sonra silinir.
-- { "tum": "silineceği an", "yk": "silindi" }: her rapor türü ayrı izlenir
alter table faaliyet_raporlari add column if not exists silinecek jsonb not null default '{}'::jsonb;
