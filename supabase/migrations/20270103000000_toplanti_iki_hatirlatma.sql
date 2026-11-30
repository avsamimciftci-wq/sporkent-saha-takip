-- TG toplantısı hatırlatması iki kez: 1,5 saat önce (hatirlatma1_at) ve 20 dakika önce (hatirlatma_at)
alter table tg_toplantilar add column if not exists hatirlatma1_at timestamptz;

create or replace function toplanti_hatirlat_cagir() returns void
language plpgsql security definer set search_path = public as $$
declare
  anahtar text;
begin
  if not exists (select 1 from tg_toplantilar where zaman > now() and (
      (hatirlatma_at is null and zaman <= now() + interval '20 minutes')
      or (hatirlatma1_at is null and zaman > now() + interval '30 minutes' and zaman <= now() + interval '90 minutes'))) then
    return;
  end if;
  select decrypted_secret into anahtar from vault.decrypted_secrets where name = 'cron_anahtari';
  if anahtar is null then
    raise warning 'cron_anahtari bulunamadı, toplantı hatırlatması atlandı';
    return;
  end if;
  perform net.http_post(
    url := 'https://inhqkwuvlxhabkiulyrd.supabase.co/functions/v1/api',
    headers := jsonb_build_object('Content-Type', 'application/json'),
    body := jsonb_build_object('eylem', 'toplanti_hatirlat', 'cron', anahtar)
  );
end $$;
revoke all on function toplanti_hatirlat_cagir() from public, anon, authenticated;
