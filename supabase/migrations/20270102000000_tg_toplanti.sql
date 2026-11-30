-- Temsilciler Grubu toplantıları (Google Meet): YK Başkanı girer; YK, TG ve Denetim Kurulu üyeleri görür
create table if not exists tg_toplantilar (
  id bigserial primary key,
  zaman timestamptz not null,
  baslik text not null,
  gundem text,
  meet text,
  notlar text,
  ekleyen text,
  hatirlatma_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz
);
create index if not exists tg_toplantilar_zaman on tg_toplantilar (zaman desc);
alter table tg_toplantilar enable row level security;

-- Toplantıdan yaklaşık 15 dakika önce hatırlatma bildirimi (5 dakikada bir bakılır)
create or replace function toplanti_hatirlat_cagir() returns void
language plpgsql security definer set search_path = public as $$
declare
  anahtar text;
begin
  if not exists (select 1 from tg_toplantilar where hatirlatma_at is null and zaman > now() and zaman <= now() + interval '20 minutes') then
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

select cron.unschedule('toplanti-hatirlat') where exists (select 1 from cron.job where jobname = 'toplanti-hatirlat');
select cron.schedule('toplanti-hatirlat', '*/5 * * * *', 'select toplanti_hatirlat_cagir()');
