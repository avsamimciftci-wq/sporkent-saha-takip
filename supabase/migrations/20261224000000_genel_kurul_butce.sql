-- Genel Kurul / Bütçe: yöneticinin eklediği PDF belgeler (genel kurul kararları ve bütçe). YK, TG ve Denetim Kurulu görür.
create table if not exists belgeler (
  id bigserial primary key,
  bolum text not null check (bolum in ('genelkurul', 'butce')),
  baslik text not null,
  yol text not null,
  ekleyen text,
  created_at timestamptz not null default now()
);
alter table belgeler enable row level security;

-- Başkanlık devri = program yöneticiliği devri: kişisel kodlu biri başkan olabilsin (kendi koduyla başkan olarak girer)
alter table tg_uyeleri drop constraint if exists tg_uyeleri_rol_check;
alter table tg_uyeleri add constraint tg_uyeleri_rol_check check (rol in ('uye', 'yonetim', 'restoran', 'baskan'));
