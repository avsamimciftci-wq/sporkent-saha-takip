-- Muhasebe Rutin İşler (2026-12-09, kullanıcı isteği): bakiye bilgisi ay başı ve ay sonu iki ayrı kalem;
-- gelir-gider kalemi "Gelir Gider Listesinin Sporkent Asistan'a gönderilmesi" oldu. Her ay kendiliğinden listede, 1 gün önce hatırlatılır.
update muhasebe_kalemleri set ad = 'Ay başında ortaklara bakiye bilgisi gönderilmesi', gun = 1, ayin_sonu = false, aylar = null, yil = null, onceden = 1 where kod = 'r2';
insert into muhasebe_kalemleri (kod, tur, ad, gun, ayin_sonu, aylar, yil, onceden, sira)
  values ('r2s', 'rutin', 'Ay sonunda ortaklara bakiye bilgisi gönderilmesi', null, true, null, null, 1, 2)
  on conflict (kod) do update set ad = excluded.ad, gun = null, ayin_sonu = true, aylar = null, yil = null, onceden = 1;
update muhasebe_kalemleri set ad = 'Her ay başında Gelir Gider Listesinin Sporkent Asistan''a gönderilmesi', gun = 1, ayin_sonu = false, aylar = null, yil = null, onceden = 1 where kod = 'r4';
