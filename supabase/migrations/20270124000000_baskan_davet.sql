-- YK Başkanına özel davet (2026-12-06, kullanıcı isteği): YK Başkanı dilediği kişiye özel davet linki gönderir.
-- Bu linkle kayıt olanın SMS kodu talebi yalnızca YK Başkanına düşer; muhasebe görmez.
create table if not exists baskan_davetleri (
  id bigserial primary key,
  kod_ozet text not null unique,
  alici text,
  olusturan text not null,
  son_tarih timestamptz not null,
  iptal_at timestamptz,
  kullanildi_at timestamptz,
  kullanan_cihaz text,
  kullanan_ad text,
  created_at timestamptz not null default now()
);
alter table baskan_davetleri enable row level security;
alter table sms_dogrulama add column if not exists yalniz_baskan boolean not null default false;
