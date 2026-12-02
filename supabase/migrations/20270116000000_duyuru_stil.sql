-- Duyuru görünümü: null normal, 'taziye' siyah kart ve taziye müziği (yalnız YK Başkanı)
alter table restoran_paylasim add column if not exists stil text check (stil in ('taziye'));
