-- Ortak yakını kendi adıyla kayıt olur; yakını olduğu ortağın adı ayrı sütunda saklanır
alter table uyeler add column if not exists ortak_adi text;
-- Eski yakın kayıtları "Ortak Adı (yakını)" biçimindeydi: ortağın adı buradan alınır
update uyeler set ortak_adi = regexp_replace(ad, '\s*\(yakını\)$', '')
  where ortak_adi is null and unvan like '%Ortağın Yakını' and ad like '%(yakını)';
