-- TG Üyeleri kartları (ad, görev, telefon, resim): Yönetim Kurulu kartlarıyla aynı tabloda, grup 'tg'
alter table yk_iletisim add column if not exists grup text not null default 'yk';
create index if not exists yk_iletisim_grup on yk_iletisim (grup, sira);

-- Başlangıç: kişisel kodlu TG üyeleri (TG Başkanı en üstte); telefonu parsel temsilcisi kaydında varsa oradan.
-- Resim kopyalanmaz (aynı dosya iki yerde silinmesin); YK Başkanı Veri girişi'nden ekler.
insert into yk_iletisim (ad, gorev, telefon, sira, grup, guncelleyen)
select t.ad, t.unvan,
       (select p.telefon from parsel_temsilcileri p where upper(p.ad) = upper(t.ad) and p.telefon is not null limit 1),
       case when t.unvan ilike 'TG Başkan%' then 0 else 10 end, 'tg', 'ilk kurulum'
from tg_uyeleri t
where t.unvan ilike 'TG%'
  and not exists (select 1 from yk_iletisim y where y.grup = 'tg' and upper(y.ad) = upper(t.ad));
