-- Gün Sonu teşekkürleri (2026-12-21, YK Başkanı isteği): okuyanlar rapora emojili teşekkür bırakır.
-- Her öğe: {"cihaz": "...", "ad": "...", "e": "alkis|tesekkur|harika|cicek"}; kişi başına bir teşekkür.
alter table gun_sonu add column if not exists tesekkurler jsonb not null default '[]'::jsonb;
