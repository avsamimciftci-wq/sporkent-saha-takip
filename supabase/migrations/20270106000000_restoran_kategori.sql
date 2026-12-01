-- Restoran paylaşımları iki bölüm: Menü ve Duyurular (eski paylaşımlar Duyurular'da kalır)
alter table restoran_paylasim add column if not exists kategori text not null default 'duyuru';
