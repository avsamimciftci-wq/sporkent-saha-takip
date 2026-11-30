-- Belgelere iki bölüm daha: Ana Sözleşme ve Çalışma Yönetmeliği (YK Başkanı PDF ekler; YK, TG ve Denetim Kurulu görür)
alter table belgeler drop constraint if exists belgeler_bolum_check;
alter table belgeler add constraint belgeler_bolum_check check (bolum in ('genelkurul', 'butce', 'anasozlesme', 'yonetmelik'));
