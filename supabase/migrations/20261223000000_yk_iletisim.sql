-- Ortakların gördüğü Yönetim Kurulu iletişim kartları: ad, görev, telefon, fotoğraf (depoda ykiletisim/…). Yönetici girer.
create table if not exists yk_iletisim (
  id bigserial primary key,
  ad text not null,
  gorev text,
  telefon text,
  resim text,
  sira int not null default 0,
  guncelleyen text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table yk_iletisim enable row level security;
