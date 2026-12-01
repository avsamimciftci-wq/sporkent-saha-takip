-- TG Sohbeti: mesaja yanıt (WhatsApp gibi kaydırıp yanıtlama)
alter table tg_sohbet add column if not exists yanit_id bigint references tg_sohbet(id) on delete set null;
