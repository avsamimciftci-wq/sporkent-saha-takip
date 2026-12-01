-- Muhasebe İş Takibi (2026-12-01): muhasebenin aylık rutin işleri ve düzenli ödeme/beyanlar; YK Başkanı ve YK üyeleri izler
create table if not exists muhasebe_is_takip (
  ay              text not null,             -- "YYYY-MM"
  kalem           text not null,             -- rutin işin ya da ödemenin kodu
  yapildi_at      timestamptz,
  yapan           text,
  hatirlatildi_at timestamptz,               -- ödemenin 1 gün önceki hatırlatması gönderildi
  updated_at      timestamptz not null default now(),
  primary key (ay, kalem)
);
alter table muhasebe_is_takip enable row level security;
