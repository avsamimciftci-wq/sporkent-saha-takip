-- TG Sohbeti ataç menüsü (2026-12-22, YK Başkanı isteği: WhatsApp gibi): konum, kişi, anket (oylama) ve etkinlik mesajları.
-- veri: türe göre ayrıntı (konum: enlem/boylam, kişi: ad/telefon, oylama: soru/seçenekler, etkinlik: ad/zaman/yer).
alter table tg_sohbet drop constraint if exists tg_sohbet_tur_check;
alter table tg_sohbet add constraint tg_sohbet_tur_check check (tur in ('metin', 'gorsel', 'pdf', 'excel', 'ses', 'video', 'anket', 'konum', 'kisi', 'oylama', 'etkinlik'));
alter table tg_sohbet add column if not exists veri jsonb;
-- Oylamada seçenek sırası ("0", "0,2" birden çok seçimde); etkinlikte evet/hayir
alter table tg_anket_oy drop constraint if exists tg_anket_oy_secim_check;
alter table tg_anket_oy add constraint tg_anket_oy_secim_check check (secim ~ '^(evet|hayir|[0-9](,[0-9])*)$');
