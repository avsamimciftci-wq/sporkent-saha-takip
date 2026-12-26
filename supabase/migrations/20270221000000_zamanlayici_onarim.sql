-- 2026-12-25: YK Toplantıları tablosu 22.12 kaldırılınca bu 5 dakikalık zamanlayıcı her seferinde hata verip durdu
-- (TG toplantı hatırlatması, sohbet/duyuru temizliği çalışmadı). yk_toplantilar şartı çıkarıldı; bitirilmeyen devriye şartı eklendi.
create or replace function toplanti_hatirlat_cagir() returns void
language plpgsql security definer set search_path = public as $$
declare
  anahtar text;
begin
  if not exists (select 1 from tg_toplantilar where zaman > now() and (
      (hatirlatma_at is null and zaman <= now() + interval '20 minutes')
      or (hatirlatma1_at is null and zaman > now() + interval '30 minutes' and zaman <= now() + interval '90 minutes')))
    -- Bitirilmeyen (açık kalan) devriye: sunucu 30 dk konum gelmediyse ya da mesai bittiyse kapatıp YK Başkanına bildirir
    and not exists (select 1 from devriye_turlari where bitis is null)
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

-- 2026-12-25: saatlik çağrı 5 sn sonra bağlantıyı kesiyordu; uzun süren iş (Gün Sonu raporunu Drive'a kaydetme) yarıda kalıyordu (EarlyDrop).
-- Bağlantı artık 150 sn açık bekler.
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
    body := jsonb_build_object('eylem', 'rutin_saat', 'cron', anahtar),
    timeout_milliseconds := 150000
  );
end $$;
revoke all on function rutin_saat_cagir() from public, anon, authenticated;
