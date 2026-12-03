-- YK Toplantıları (2026-12-03): YK Başkanı toplantıyı ve kararları girer; YK Başkanı ve YK üyeleri görür.
-- Girince ve toplantıdan 30 dakika önce YK Başkanına ve YK üyelerine bildirim gider.
create table if not exists yk_toplantilar (
  id bigserial primary key,
  zaman timestamptz not null,
  gundem text,
  meet text,
  karar_no text,
  karar_tarihi date,
  karar_gundem text,
  kararlar text,
  ham text,
  ekleyen text,
  hatirlatma_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz
);
create index if not exists yk_toplantilar_zaman on yk_toplantilar (zaman desc);
alter table yk_toplantilar enable row level security;

-- 5 dakikalık zamanlayıcı TG toplantılarına ek olarak YK toplantılarına da bakar
create or replace function toplanti_hatirlat_cagir() returns void
language plpgsql security definer set search_path = public as $$
declare
  anahtar text;
begin
  if not exists (select 1 from tg_toplantilar where zaman > now() and (
      (hatirlatma_at is null and zaman <= now() + interval '20 minutes')
      or (hatirlatma1_at is null and zaman > now() + interval '30 minutes' and zaman <= now() + interval '90 minutes')))
    and not exists (select 1 from yk_toplantilar where hatirlatma_at is null and zaman > now() and zaman <= now() + interval '30 minutes') then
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
