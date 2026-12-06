-- YK Başkanının özel davetiyle gelen ortak olmayan kişinin SMS talebinde ortak numarası yoktur
alter table sms_dogrulama alter column ortak_no drop not null;
