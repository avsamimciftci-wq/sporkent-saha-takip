-- 2026-12-14 (YK Başkanı isteği): rutin işe saat. Son gün o saatten 1 saat sonra (saat yoksa 15:00'te) "yapıldı" işaretlenmemişse
-- YK Başkanı, YK üyeleri, müdür ve muhasebeye aynı gün bildirim gider; ertesi güne bırakılmaz.
alter table muhasebe_kalemleri add column if not exists saat text default '10:00';
alter table muhasebe_kalemleri alter column saat set default '10:00';
-- YK Başkanı kararı: bütün işlerin yapılma saati 10:00 (bildirim 11:00'de)
update muhasebe_kalemleri set saat = '10:00' where saat is null;
alter table muhasebe_kalemleri drop constraint if exists muhasebe_kalemleri_saat_bicim;
alter table muhasebe_kalemleri add constraint muhasebe_kalemleri_saat_bicim check (saat is null or saat ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$');
alter table muhasebe_is_takip add column if not exists gecikme_at timestamptz; -- aynı gün "yapılmadı" bildirimi gönderildi

create or replace function rutin_saat_cagir() returns void
language plpgsql security definer set search_path = public as $$
declare
  anahtar text;
begin
  select decrypted_secret into anahtar from vault.decrypted_secrets where name = 'cron_anahtari';
  if anahtar is null then
    raise warning 'cron_anahtari bulunamadı, rutin iş saat kontrolü atlandı';
    return;
  end if;
  perform net.http_post(
    url := 'https://inhqkwuvlxhabkiulyrd.supabase.co/functions/v1/api',
    headers := jsonb_build_object('Content-Type', 'application/json'),
    body := jsonb_build_object('eylem', 'rutin_saat', 'cron', anahtar)
  );
end $$;
revoke all on function rutin_saat_cagir() from public, anon, authenticated;

-- Türkiye saatiyle 08:00–21:00 arası saat başı (UTC 05–18)
select cron.unschedule('rutin-saat') where exists (select 1 from cron.job where jobname = 'rutin-saat');
select cron.schedule('rutin-saat', '0 5-18 * * *', 'select rutin_saat_cagir()');
