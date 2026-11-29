-- Animatör: kişisel kodla girer; Duyurular'a paylaşım yapar, paylaşımı Yönetim Kurulu Başkanı onaylayınca yayına girer
alter table tg_uyeleri drop constraint if exists tg_uyeleri_rol_check;
alter table tg_uyeleri add constraint tg_uyeleri_rol_check check (rol in ('uye', 'yonetim', 'restoran', 'baskan', 'animator'));
alter table restoran_paylasim add column if not exists onay_bekliyor boolean not null default false;
