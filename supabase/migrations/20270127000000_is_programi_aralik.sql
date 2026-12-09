-- İş Programı (2026-12-09, kullanıcı isteği): her işin başlangıç ve bitiş tarihi olur; tarihsiz iş de girilebilir
alter table is_programi alter column tarih drop not null;
alter table is_programi add column if not exists bitis date;
-- Eski "bu hafta her gün" işleri: haftanın pazartesi–cumartesi aralığına çevrilir
update is_programi set bitis = (date_trunc('week', tarih)::date + 5), tarih = date_trunc('week', tarih)::date, tekrar = 'yok'
  where tekrar = 'hafta';
