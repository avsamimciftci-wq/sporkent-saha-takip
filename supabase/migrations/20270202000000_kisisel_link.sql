-- 2026-12-14: Kişisel link (?k=BAĞLANTI KODU). Link yalnız "giriş kodu iste" talebini açar;
-- giriş için YK Başkanının SMS ile gönderdiği tek kullanımlık 6 haneli kod gerekir.
alter table tg_uyeleri add column if not exists link text;
alter table tg_uyeleri alter column link set default upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));
update tg_uyeleri set link = upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8)) where link is null;
create unique index if not exists tg_uyeleri_link on tg_uyeleri (link);
-- SMS talebi kişisel linkten mi geldi (hangi kişi)
alter table sms_dogrulama add column if not exists tg_id int;
