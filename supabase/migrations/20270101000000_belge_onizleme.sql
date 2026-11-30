-- Genel Kurul / Bütçe PDF'lerinin ilk sayfası (JPEG), duyurulardaki gibi kartta görünür
alter table public.belgeler add column if not exists onizleme_yol text;
