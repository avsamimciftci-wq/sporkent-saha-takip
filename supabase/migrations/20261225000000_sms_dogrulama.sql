-- Ortak kaydı ve Hesap Özeti: muhasebe (ya da yönetici) programın ürettiği kodu ortağın kooperatifte kayıtlı telefonuna SMS ile gönderir.
-- Kod düz metin saklanmaz (gizli anahtarlı özet); 48 saat geçerli, tek kullanımlık, 5 yanlış denemede kilitlenir.
alter table uyeler add column if not exists sms_dogrulandi_at timestamptz;
alter table uyeler add column if not exists dogrulama text; -- 'sms': kaydı SMS kodunu bekliyor
create table if not exists sms_dogrulama (
  id bigserial primary key,
  cihaz text not null,
  ortak_no int not null,
  ad text,
  telefon text,
  eslesti boolean not null default true, -- telefon kooperatif kaydıyla eşleşti mi (davet koduyla gelen eşleşmeyebilir)
  amac text not null check (amac in ('kayit', 'hesap')),
  kod_ozet text,
  son timestamptz,
  deneme int not null default 0,
  gonderen text,
  gonderildi_at timestamptz,
  dogrulandi_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists sms_dogrulama_cihaz on sms_dogrulama (cihaz);
alter table sms_dogrulama enable row level security;
