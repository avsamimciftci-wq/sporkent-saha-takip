-- Paylaşılan dosyanın asıl adı (PDF / Excel tuşunda görünür)
alter table restoran_paylasim add column if not exists dosya_adi text;
