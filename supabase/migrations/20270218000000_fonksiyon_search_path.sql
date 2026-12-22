-- Güvenlik (2026-12-22): Supabase denetiminin "Function Search Path Mutable" uyarısı.
-- Fonksiyonlar yalnız public şemasında arama yapsın; başka şemaya konan aynı adlı nesne araya giremesin.
alter function public.kayit_no_ver() set search_path = public;
alter function public.kullanim_say(text, text) set search_path = public;
