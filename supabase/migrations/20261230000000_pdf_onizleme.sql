-- PDF paylaşımının ilk sayfasının görseli (listede PDF'in yerinde görünür)
alter table restoran_paylasim add column if not exists onizleme_yol text;
