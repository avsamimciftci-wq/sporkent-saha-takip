-- Ödeme ve Beyan Takvimi (2026-12-02): yalnız bir yıla ait kalemler (ör. araç muayenesi) ve kaç gün önce hatırlatılacağı
alter table muhasebe_kalemleri add column if not exists yil int check (yil between 2024 and 2100);   -- null: her yıl
alter table muhasebe_kalemleri add column if not exists onceden int not null default 1 check (onceden between 1 and 60);
