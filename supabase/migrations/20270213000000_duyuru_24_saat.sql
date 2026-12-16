-- Duyurular ve Restoran duyuruları 24 saat sonra silinir, Restoran menüsü kalır (2026-12-16, YK Başkanı isteği): süresi dolan duyuru varken de zamanlayıcı sunucuyu çağırır.
create or replace function toplanti_hatirlat_cagir() returns void
language plpgsql security definer set search_path = public as $$
declare
  anahtar text;
begin
  if not exists (select 1 from tg_toplantilar where zaman > now() and (
      (hatirlatma_at is null and zaman <= now() + interval '20 minutes')
      or (hatirlatma1_at is null and zaman > now() + interval '30 minutes' and zaman <= now() + interval '90 minutes')))
    and not exists (select 1 from yk_toplantilar where hatirlatma_at is null and zaman > now() and zaman <= now() + interval '30 minutes')
    -- Süresi dolan TG Sohbeti mesajı (24 saat; saklanan, sabitlenen ve anketler hariç)
    and not exists (select 1 from tg_sohbet where tur <> 'anket' and saklandi_at is null and sabit_at is null
      and created_at < now() - interval '24 hours')
    -- Parsel temsilcisinin 12 saattir onaylamadığı başvuru
    and not exists (select 1 from uyeler where durum = 'bekliyor' and baskana_dustu_at is null
      and created_at <= now() - interval '12 hours')
    -- Süresi dolan duyuru ya da restoran duyurusu (24 saat; menü ve onay bekleyenler hariç)
    and not exists (select 1 from restoran_paylasim where (bolum = 'duyuru' or (bolum = 'restoran' and kategori <> 'menu')) and not onay_bekliyor
      and created_at < now() - interval '24 hours') then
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
