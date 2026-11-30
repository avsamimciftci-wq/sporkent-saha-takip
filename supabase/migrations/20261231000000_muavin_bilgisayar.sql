-- Muhasebe-İletişim'den doğrudan hesap özeti gönderme: bilgisayar bir kez telefondaki kodla bağlanır,
-- sonra kalıcı anahtarıyla gönderir. Anahtarın kendisi saklanmaz, yalnızca SHA-256 özeti.
create table if not exists muavin_bilgisayarlar (
  id           bigserial primary key,
  anahtar_ozet text not null unique,
  ad           text,
  baglayan     text,
  yukleme_id   text,
  son_kullanim timestamptz,
  created_at   timestamptz not null default now()
);
alter table muavin_bilgisayarlar enable row level security;
