-- Parsel temsilcisi 12 saat içinde onaylamazsa başvuru YK Başkanına düşer; bildirim bir kez gider
alter table uyeler add column if not exists baskana_dustu_at timestamptz;
