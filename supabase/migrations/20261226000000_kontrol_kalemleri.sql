-- Günlük Kontrol kalemleri: Yönetim Kurulu Başkanı ekler, adını değiştirir, siler (silinen kalem gizlenir, geçmiş işaretler korunur)
create table if not exists kontrol_kalemleri (
  id text primary key,
  baslik text not null,
  sira int not null default 0,
  silindi boolean not null default false,
  created_at timestamptz not null default now()
);
alter table kontrol_kalemleri enable row level security;
insert into kontrol_kalemleri (id, baslik, sira) values
  ('K-1', 'Mıntıka temizliği', 1), ('K-2', 'Şezlong ve şemsiye kontrolü', 2), ('K-3', 'İskele merdivenleri fırçalanması', 3),
  ('K-4', 'Duş, soyunma kabinleri, WC temizliği', 4), ('K-5', 'Havuz temizliği', 5), ('K-6', 'Dut Ağacı temizliği', 6)
on conflict (id) do nothing;
