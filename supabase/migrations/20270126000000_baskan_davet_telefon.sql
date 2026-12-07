-- YK Başkanının özel davetinde davet edilen kişinin cep telefonu: kişi hangi ekrandan kayıt olursa olsun
-- bu telefonu yazınca kaydı özel davet yoluna (SMS kodu yalnız YK Başkanına) yönlenir
alter table baskan_davetleri add column if not exists telefon text;
-- Davetin görevi: davetli (ortak yakını gibi görür), restoran (Restoran Yetkilisi), animator (Animatör)
alter table baskan_davetleri add column if not exists gorev text not null default 'davetli';
alter table baskan_davetleri drop constraint if exists baskan_davetleri_gorev_check;
alter table baskan_davetleri add constraint baskan_davetleri_gorev_check check (gorev in ('davetli', 'restoran', 'animator'));
