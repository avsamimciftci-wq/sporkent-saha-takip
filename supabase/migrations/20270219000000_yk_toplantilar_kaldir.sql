-- YK Toplantıları bölümü 2026-12-22 YK Başkanı isteğiyle programdan kaldırıldı. Tablo boştu (0 kayıt);
-- yine de kayıt varsa silinmesin diye yalnız boşken kaldırılır.
do $$
begin
  if exists (select 1 from information_schema.tables where table_schema = 'public' and table_name = 'yk_toplantilar') then
    if exists (select 1 from public.yk_toplantilar) then
      raise exception 'yk_toplantilar boş değil; kaldırılmadı';
    end if;
    drop table public.yk_toplantilar;
  end if;
end $$;
