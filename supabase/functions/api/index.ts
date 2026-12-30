// SPORKENT ASİSTAN: tek API ucu.
// Giriş kodu yalnızca gruba katılırken kullanılır; YK Başkanı onaylayınca telefon
// kendi gizli anahtarıyla çalışır. Tarayıcıya hiçbir tablo açık değildir.
import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import webpush from "npm:web-push@3.6.7";
import { GUNLUK, HAFTALIK, KONTROL, KALEM_IDLERI } from "./gorev_programi.ts";
import { PDFDocument, rgb } from "npm:pdf-lib@1.17.1";
import fontkit from "npm:@pdf-lib/fontkit@1.1.1";
import { raporPdf } from "./faaliyet_raporu.js";
import { gunSonuPdf } from "./gunsonu_pdf.js";
import { muavinPdf } from "./muavin_pdf.js";
import { ROBOTO_KALIN, ROBOTO_NORMAL } from "./fontlar.ts";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const VAPID_PUBLIC = Deno.env.get("VAPID_PUBLIC") ?? "";
const VAPID_PRIVATE = Deno.env.get("VAPID_PRIVATE") ?? "";
const BUCKET = "fotograflar";

if (VAPID_PUBLIC && VAPID_PRIVATE) {
  // Apple (iPhone) ".local" gibi geçersiz adresi "BadJwtToken" diye reddeder: gerçek bir https adresi olmalı
  webpush.setVapidDetails("https://sporkentisletmekooperatifi.github.io/", VAPID_PUBLIC, VAPID_PRIVATE);
}

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const yanit = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

class Hata extends Error {
  constructor(msg: string, public status = 400, public ek: Record<string, unknown> = {}) { super(msg); }
}

// baskan: YK Başkanı (onay, üye çıkarma, kodlar, tümden silme)
// baskan, mudur ve sef işi "yapıldı" olarak kapatır; onaylı her üye bütün kayıtları görür.
// restoran: restoran yetkilisi; şahsi kodla girer, yalnızca Restoran bölümünü görür ve yönetir
type Rol = "baskan" | "mudur" | "sef" | "yonetim" | "muhasebe" | "uye" | "restoran" | "animator";
const ROLLER: Rol[] = ["baskan", "mudur", "sef", "yonetim", "muhasebe", "uye"];
const KAPATABILIR: Rol[] = ["baskan", "mudur", "sef"];
// Yönetim işleri: YK Başkanı ve yönetim kurulu girer; yalnızca bu dört görev görür, bildirim de yalnızca onlara gider
// YK iş emrini verenler: YK Başkanı, yönetim kurulu, muhasebe, müdür (şef veremez, yalnızca görür ve kapatır)
// Muhasebe Saha Takip ve YK Saha Takip'i görmez (2026-12-09, kullanıcı isteği)
const YONETIM_ISI_GIREN: Rol[] = ["baskan", "yonetim", "mudur", "sef"];
// 2026-12-24 (YK Başkanı isteği): muhasebe de YK Saha Takip'i görür (iş emri veremez, kapatamaz)
const YONETIM_ISI_GOREN: Rol[] = ["baskan", "yonetim", "mudur", "sef", "muhasebe"];
// Muhasebe bölümü: yalnızca yönetim görür; muhasebe ve YK Başkanı paylaşır
// Müdür de görür (2026-12-09, kullanıcı isteği): muhasebe tuşlarıyla ilgili bildirimler YK Başkanı, YK üyeleri, muhasebe ve müdüre gider
const MUHASEBE_GOREN: Rol[] = ["baskan", "yonetim", "muhasebe", "mudur"];
const MUHASEBE_PAYLASAN: Rol[] = ["muhasebe"]; // yalnızca muhasebeci paylaşır
// 2026-12-21 (YK Başkanı kararı): Sporkent 87 ödeme tablosu, Aylık Masraflar Listesi, hesap özetleri ve Restoran ödeme tablosuna
// veri yalnızca Sporkent Muhasebe programından (kalıcı bilgisayar anahtarıyla) girilir; muhasebe telefondan paylaşamaz ve silemez
const MUHASEBE_SILEN: Rol[] = ["baskan"]; // YK Başkanı uygun görmediğini silebilir
const MUHASEBE_PROGRAM_HATA = "Bu bölüme veri yalnızca muhasebe bilgisayarındaki Sporkent Muhasebe programından girilir.";
// "Aylık Masraflar Listesi": her ayın ilk günü muhasebe paylaşır (bir önceki ayın masrafları); başlığıyla tanınır
const MASRAF_BASLIK = "Aylık Masraflar Listesi";
const AY_AD = ["Ocak", "Şubat", "Mart", "Nisan", "Mayıs", "Haziran", "Temmuz", "Ağustos", "Eylül", "Ekim", "Kasım", "Aralık"];
const oncekiAyAdi = (gun: string) => { const [y, a] = gun.split("-").map(Number); const o = a === 1 ? 12 : a - 1; return `${AY_AD[o - 1]} ${a === 1 ? y - 1 : y}`; };
// Bu ay (Türkiye saatiyle) masraf listesi paylaşıldı mı
// Resmî tatiller: sabit günler her yıl; dinî bayramlar (arife yarım gün sayılmaz) yıl yıl eklenmeli
const SABIT_TATIL = ["01-01", "04-23", "05-01", "05-19", "07-15", "08-30", "10-29"];
const DINI_TATIL = new Set([
  "2026-03-20", "2026-03-21", "2026-03-22", "2026-05-27", "2026-05-28", "2026-05-29", "2026-05-30", // Ramazan, Kurban 2026
  "2027-03-09", "2027-03-10", "2027-03-11", "2027-05-16", "2027-05-17", "2027-05-18", "2027-05-19", // Ramazan, Kurban 2027
]);
const tatilMi = (gun: string) => {
  const hg = new Date(gun + "T00:00:00Z").getUTCDay();
  return hg === 0 || hg === 6 || SABIT_TATIL.includes(gun.slice(5)) || DINI_TATIL.has(gun);
};
// Ayın ilk iş günü: 1'i cumartesi, pazar ya da resmî tatilse sonraki ilk iş günü
const ilkIsGunu = (ay: string) => {
  let g = `${ay}-01`;
  while (tatilMi(g)) g = new Date(Date.parse(g + "T00:00:00Z") + 864e5).toISOString().slice(0, 10);
  return g;
};
// Muhasebe alt bölümleri: "Sporkent 87" (eski "muhasebe" kayıtları) ve "Restoran"
const MUHASEBE_ALT: Record<string, { bolum: string; ad: string }> = {
  sporkent: { bolum: "muhasebe", ad: "Sporkent 87 Ödeme Tablosu" },
  restoran: { bolum: "muhasebe_restoran", ad: "Restoran Ödeme Tablosu" },
};
// Aylık Masraflar Listesi: Sporkent 87 ve Restoran'dan bağımsız, kendi bölümü
const MASRAF_ALT = { bolum: "muhasebe_masraf", ad: MASRAF_BASLIK };
// Paylaşılan PDF / Excel dosyasının asıl adı (tuşta görünür)
// PDF'in ilk sayfasının görseli: telefonda çizilip aynı klasöre JPEG olarak yüklenir
const onizlemeYol = (g: any, tur: string, klasor: string) => { const y = temiz(g.onizleme, 200); return tur === "pdf" && y.startsWith(klasor + "/") && y.endsWith(".jpg") ? y : null; };
const dosyaYollari = (x: any) => [x.yol, x.onizleme_yol].filter(Boolean);
const dosyaAdi = (g: any, tur: string) => ["pdf", "excel"].includes(tur) ? (temiz(g.dosya_adi, 120).replace(/[\\/]/g, " ") || null) : null;
const muhasebeAlt = (a: unknown) => String(a) === "masraf" ? MASRAF_ALT : MUHASEBE_ALT[String(a)] ?? MUHASEBE_ALT.sporkent;
async function masrafDurumu(bolum = "muhasebe") {
  const bugun = sonGun(new Date(), 0), [y, a] = bugun.split("-").map(Number);
  const bas = new Date(Date.UTC(y, a - 1, 1) - 3 * 3600e3).toISOString();
  const { data } = await db.from("restoran_paylasim").select("id, created_at").eq("bolum", bolum).like("metin", `${MASRAF_BASLIK} ·%`)
    .gte("created_at", bas).order("created_at", { ascending: false }).limit(1);
  const gun = ilkIsGunu(bugun.slice(0, 7));
  return { ay: bugun.slice(0, 7), liste_ayi: oncekiAyAdi(bugun), paylasildi_at: data?.[0]?.created_at ?? null, bugun, gun, bugun_gunu: bugun === gun };
}
// İş emrinin süresini yalnız muhasebe görmez; müdür ve şef de görür (2026-12-30, YK Başkanı isteği)
const SURE_GORMEYEN: Rol[] = ["muhasebe"];
const kimeBildir = (k: { gizli?: boolean }): Hedef => (k.gizli ? YONETIM_ISI_GOREN : "hepsi");

// ---------- Parsel temsilcileri ----------
// Ortak numarası aralığındaki temsilci: bu ortağın Saha Takip kaydı önce ona düşer
async function temsilciBul(no: number | null | undefined) {
  if (!no) return null;
  const { data } = await db.from("parsel_temsilcileri").select("*").lte("no_bas", no).gte("no_bit", no).order("id").limit(1).maybeSingle();
  return data as any;
}
// Kullanıcının temsilcisi olduğu parseller (temsilci, şahsi koduyla giren TG üyesidir; adı eşleşir)
async function temsilcilikleri(u: any): Promise<any[]> {
  if (u.rol !== "uye" || u.ortak_no) return [];
  const { data } = await db.from("parsel_temsilcileri").select("*").in("ad", [u.ad, yalinAd(u.ad)]).order("id");
  return data ?? [];
}
async function temsilciGorunumu(liste: any[]) {
  const yollar = liste.map((t) => t.resim).filter(Boolean);
  const { data } = yollar.length ? await db.storage.from(BUCKET).createSignedUrls(yollar, 60 * 60 * 6) : { data: [] };
  const harita = new Map((data ?? []).map((d: any) => [d.path, d.signedUrl]));
  return liste.map((t) => ({ id: t.id, baslik: t.baslik, ad: t.ad, telefon: t.telefon, no_bas: t.no_bas, no_bit: t.no_bit, resim_url: t.resim ? harita.get(t.resim) ?? null : null }));
}
// Katılım başvurusu: ortağın kendisi ("12 No'lu Ortak") ya da yakını ("12 No'lu Ortağın Yakını").
// Parselinde temsilci varsa onay / ret YALNIZCA o temsilcinindir; temsilci yoksa YK Başkanının.
// Parsel temsilcisine yalnızca ortak YAKINLARININ başvurusu gider (2026-12-01, kullanıcı isteği);
// ortakların kendi başvurusu muhasebeye düşer, muhasebe kayıtlı telefona SMS ile kod gönderir
const katilimBasvurusu = (x: any) => x?.rol === "uye" && !!x?.ortak_no && /No'lu Ortağın Yakını/.test(x?.unvan ?? "");
async function temsilciAraliklari() {
  const { data } = await db.from("parsel_temsilcileri").select("no_bas, no_bit");
  return (data ?? []) as { no_bas: number; no_bit: number }[];
}
const aralikta = (ar: { no_bas: number; no_bit: number }[], no: number) => ar.some((t) => no >= t.no_bas && no <= t.no_bit);
// YK Başkanının onayına düşmeyen (parsel temsilcisinin onaylayacağı) bekleyen başvuru mu
// Parselinde temsilci olan bekleyen başvuru (süreye bakmadan)
const temsilciBekliyor = (x: any, ar: { no_bas: number; no_bit: number }[]) => x?.durum === "bekliyor" && !x?.dogrulama && katilimBasvurusu(x) && aralikta(ar, x.ortak_no);
// 12 saat içinde temsilci onaylamazsa başvuru YK Başkanına da düşer (2026-12-01, kullanıcı isteği)
const TEMSILCI_SURESI = 12 * 3600e3;
const temsilciGecikti = (x: any) => !!x?.created_at && Date.now() - Date.parse(x.created_at) >= TEMSILCI_SURESI;
const temsilciOnaylar = (x: any, ar: { no_bas: number; no_bit: number }[]) => temsilciBekliyor(x, ar) && !temsilciGecikti(x);

// Temsilcinin parsellerindeki onay bekleyen katılım başvuruları (ortaklar ve yakınları)
async function yakinBasvurulari(temsil: any[]) {
  const { data } = await db.from("uyeler").select("cihaz, ad, rol, unvan, ortak_no, ortak_adi, telefon, durum, created_at")
    .eq("durum", "bekliyor").eq("rol", "uye").not("ortak_no", "is", null).order("created_at");
  const kapsar = (no: number) => temsil.some((t) => no >= t.no_bas && no <= t.no_bit);
  const liste = (data ?? []).filter((x: any) => katilimBasvurusu(x) && kapsar(x.ortak_no));
  const nolar = [...new Set(liste.map((x: any) => x.ortak_no))];
  const { data: rh } = nolar.length ? await db.from("ortak_rehberi").select("no, ad_ozet, tel_ozetleri, kelime_ozetleri").in("no", nolar) : { data: [] };
  const rehber = new Map((rh ?? []).map((r: any) => [r.no, r]));
  const sonuc = [];
  for (const x of liste) {
    const ortakAdi = x.ortak_adi || String(x.ad).replace(/\s*\(yakını\)$/i, "");
    const e = await listeyleKarsilastir(rehber.get(x.ortak_no), ortakAdi, x.telefon);
    sonuc.push({ cihaz: x.cihaz, ad: x.ad, ortak_no: x.ortak_no, ortak_adi: /Yakını/.test(x.unvan ?? "") ? ortakAdi : null, telefon: x.telefon, created_at: x.created_at,
      yakin: /Yakını/.test(x.unvan ?? ""), ad_uyuyor: e.ad_uyuyor, tel_uyuyor: e.uyuyor });
  }
  return sonuc;
}
// Temsilcinin telefonlarına bildirim
async function temsilciyeBildir(t: any, baslik: string, govde: string, ek: { kayitId?: number; sayfa?: string } = {}) {
  const { data } = await db.from("uyeler").select("cihaz").eq("ad", t.ad).eq("rol", "uye").is("ortak_no", null).eq("durum", "onayli");
  for (const x of data ?? []) await bildir({ cihaz: x.cihaz }, baslik, govde, ek);
}
const MAKS_UYE = 800; // başkan dahil onaylı üye sınırı (400 ortak, bir kısmı iki telefondan; TG, YK ve görevliler)
// Bu dört görevin yazdığı kayıt doğrudan iş listesine düşer; diğerlerininki (TG üyesi, muhasebe)
// önce YK Başkanı / yönetim kurulu onayını bekler, onaylanınca herkes görür.
// Kaydı onay beklemeden iş listesine düşenler. TG üyeleri (rolü "uye", unvanı TG…) de onaysız girer;
// yalnızca düz ortakların kaydı YK Başkanı ya da YK onayı bekler.
const ONAYSIZ_GIREN: Rol[] = ["baskan", "yonetim", "mudur", "sef", "muhasebe"];
// TG üyeleri ve Denetim Kurulu üyeleri: kişisel kodla girer, ekranları birebir aynıdır
const tgGibi = (u: any) => u?.rol === "uye" && /^(TG|Denetim)/.test(u?.unvan ?? "");
const onaysizGirer = (u: any) => ONAYSIZ_GIREN.includes(u.rol) || (!u.ortak_no && tgGibi(u));
const KAYIT_ONAYLAYAN: Rol[] = ["baskan", "yonetim"];
// Aidat tablosunu 2026-12-29'dan beri yalnızca YK Başkanı doldurur (muhasebenin yetkisi kaldırıldı)
// Aidat resmini yalnızca YK Başkanı ekler ve siler; herkes görür
const AIDAT_EKLEYEN: Rol[] = ["baskan"];
// Personel: YK Başkanı, YK, müdür, şef ve muhasebe görür; YK Başkanı, muhasebe, müdür ve şef düzenler
const PERSONEL_GOREN: Rol[] = ["baskan", "yonetim", "mudur", "sef", "muhasebe"];
// Gün Sonu Raporu (2026-12-19, YK Başkanı isteği): müdür, şef ve muhasebe yazar; bildirim ve görme yalnız bu beş rolde
const GUNSONU_GOREN: Rol[] = ["baskan", "yonetim", "mudur", "sef", "muhasebe"];
const GUNSONU_YAZAN: Rol[] = ["mudur", "sef", "muhasebe"];
// Gün Sonu Raporu 48 saat saklanır, sonra resimleriyle sunucudan silinir (2026-12-21, YK Başkanı isteği)
const GUNSONU_SAKLA_SAAT = 48, GUNSONU_RESIM = 6;
// Gün Sonu teşekkürleri (2026-12-21, YK Başkanı isteği): yapılan işe emojili teşekkür
const GUNSONU_TESEKKUR: Record<string, string> = { alkis: "👏 Elinize sağlık", tesekkur: "🙏 Teşekkürler", harika: "👍 Harika olmuş", cicek: "💐 Emeğinize sağlık" };
const gunSonuSiniri = () => new Date(Date.now() - GUNSONU_SAKLA_SAAT * 3600e3).toISOString();
// Saat 18.00'e kadar o günün raporu yazılmadıysa müdür, şef ve muhasebeye hatırlatma (2026-12-19, YK Başkanı isteği).
// Saat başı zamanlayıcı (rutin_saat) 18.00'de bir kez denetler; o gün kimse yazmadıysa üçüne birden gider.
const GUNSONU_SAAT = "18";
async function gunSonuHatirlat() {
  if (trSaat().slice(0, 2) !== GUNSONU_SAAT) return { gunsonu: "saati değil" };
  const { count, error } = await db.from("gun_sonu").select("id", { count: "exact", head: true }).gte("created_at", `${sonGun(new Date(), 0)}T00:00:00+03:00`);
  if (error) throw error;
  if (count) return { gunsonu: "yazılmış" };
  await bildir(GUNSONU_YAZAN, "🌇 Gün Sonu Raporu yazılmadı", "Bugünün gün sonu raporu henüz yazılmadı. Lütfen Gün Sonu Raporu bölümünden bugün yapılan işleri yazın.", { sayfa: "gunsonu" });
  return { gunsonu: "hatırlatıldı" };
}
// ---------- Google Drive'a kopya (2026-12-23, YK Başkanı isteği) ----------
// YK Başkanının Google hesabındaki küçük bir Apps Script betiği PDF'leri "Sporkent Raporları" klasörüne yazar.
// DRIVE_ADRES: betiğin web uygulaması adresi; DRIVE_SIFRE: betikle paylaşılan parola (ikisi de Supabase gizli ayarlarında)
const DRIVE_ADRES = Deno.env.get("DRIVE_ADRES") ?? "", DRIVE_SIFRE = Deno.env.get("DRIVE_SIFRE") ?? "";
const base64 = (b: Uint8Array) => { let s = ""; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000)); return btoa(s); };
async function driveKaydet(klasor: string[], ad: string, pdf: Uint8Array) {
  if (!DRIVE_ADRES || !DRIVE_SIFRE) throw new Error("Drive kurulmadı");
  const r = await fetch(DRIVE_ADRES, { method: "POST", headers: { "content-type": "text/plain;charset=utf-8" }, body: JSON.stringify({ sifre: DRIVE_SIFRE, klasor, ad, pdf: base64(pdf) }) });
  const j = await r.json().catch(() => null);
  if (!j?.tamam) throw new Error(`Drive: ${j?.hata ?? r.status}`);
}
const trGunu = (t: string | number) => new Date((typeof t === "number" ? t : Date.parse(t)) + 3 * 3600e3).toISOString().slice(0, 10);
const trGunBasi = (gun: string) => new Date(Date.parse(gun + "T00:00:00Z") - 3 * 3600e3).toISOString();
const sonrakiGun = (gun: string) => new Date(Date.parse(gun + "T00:00:00Z") + 86400e3).toISOString().slice(0, 10);
// Biten günlerin raporları (bugünden önceki, henüz kaydedilmemiş günler) gün gün PDF olur ve Drive'a gider
async function gunSonuDriveKaydet() {
  if (!DRIVE_ADRES) return "kurulmadı";
  const son = await ayarJson("gunsonu_drive_son");
  let q = db.from("gun_sonu").select("metin, resimler, ekleyen, rol, created_at, tesekkurler").lt("created_at", trGunBasi(trGunu(Date.now()))).order("created_at");
  if (son) q = q.gte("created_at", trGunBasi(sonrakiGun(son)));
  const { data, error } = await q;
  if (error) throw error;
  const gunler = new Map<string, any[]>();
  for (const r of data ?? []) { const g = trGunu(r.created_at); if (!gunler.has(g)) gunler.set(g, []); gunler.get(g)!.push(r); }
  if (!gunler.size) return 0;
  const logo = await fetch("https://sporkentisletmekooperatifi.github.io/logo-yatay.png").then((r) => r.ok ? r.arrayBuffer() : null).catch(() => null);
  const foto = (yol: string) => db.storage.from(BUCKET).download(yol).then(async ({ data }) => data ? new Uint8Array(await data.arrayBuffer()) : null);
  let kaydedilen = 0;
  for (const [gun, raporlar] of gunler) {
    const [yil, ay, gn] = gun.split("-");
    const gunAdi = `${gn}.${ay}.${yil}`;
    const pdf = await gunSonuPdf({ PDFDocument, rgb, fontkit, fontNormal: ROBOTO_NORMAL(), fontKalin: ROBOTO_KALIN(), logo: logo ? new Uint8Array(logo) : null },
      { gunAdi, hazirlanma: new Date().toISOString(), raporlar }, foto);
    await driveKaydet(["Gün Sonu Raporları", `${AY_ADLARI[Number(ay) - 1]} ${yil}`], `${gunAdi} Gün Sonu Raporu.pdf`, pdf);
    await db.from("ayarlar").upsert({ ad: "gunsonu_drive_son", deger: JSON.stringify(gun) });
    kaydedilen++;
  }
  return kaydedilen;
}
// Drive kurulunca ilk kez: depoda duran Saha Takip raporları da Drive'a kopyalanır
async function sahaRaporlariIlkKopya() {
  if (!DRIVE_ADRES || await ayarJson("saha_drive_ilk")) return "yok";
  const { data } = await db.from("faaliyet_raporlari").select("ay, silinecek");
  let n = 0;
  for (const r of (data ?? []) as any[]) for (const t of RAPOR_TURLERI) {
    if (r.silinecek?.[t] === "silindi") continue;
    let { data: b } = await db.storage.from(BUCKET).download(raporYolu(r.ay, t));
    if (!b) ({ data: b } = await db.storage.from(BUCKET).download(eskiRaporYolu(r.ay, t)));
    if (!b) continue;
    await driveKaydet(["Saha Takip Raporları", r.ay.slice(0, 4)], `${raporAdi(r.ay, t)}.pdf`, new Uint8Array(await b.arrayBuffer()));
    n++;
  }
  await db.from("ayarlar").upsert({ ad: "saha_drive_ilk", deger: JSON.stringify(new Date().toISOString()) });
  return n;
}
async function eskiGunSonuSil() {
  // Drive kuruluysa henüz Drive'a gitmemiş günün raporu silinmez (Drive bozuksa en çok 7 gün bekler)
  let sinir = gunSonuSiniri();
  if (DRIVE_ADRES) {
    const son = await ayarJson("gunsonu_drive_son");
    const kayitli = son ? trGunBasi(sonrakiGun(son)) : "";
    const yedi = new Date(Date.now() - 7 * 86400e3).toISOString();
    if (kayitli < sinir) sinir = kayitli > yedi ? kayitli : yedi;
  }
  const { data } = await db.from("gun_sonu").select("id, resimler").lt("created_at", sinir);
  if (!data?.length) return 0;
  const dosyalar = data.flatMap((x: any) => x.resimler ?? []);
  for (let i = 0; i < dosyalar.length; i += 100) await db.storage.from(BUCKET).remove(dosyalar.slice(i, i + 100)).catch(() => {});
  await db.from("gun_sonu").delete().in("id", data.map((x: any) => x.id));
  return data.length;
}
// Güvenlik personeli listede her zaman en altta durur (2026-12-16, YK Başkanı isteği)
const guvenlikMi = (p: any) => /g[üuÜU]venl[iıİI]/i.test(p?.gorev ?? "");
const PERSONEL_DUZENLEYEN: Rol[] = ["baskan", "muhasebe", "mudur", "sef"];
const DUYURU_PAYLASAN: Rol[] = ["baskan", "yonetim"];
// Duyurusu YK Başkanının onayıyla yayına giren roller (2026-12-02: müdür ve muhasebe eklendi)
// Muhasebe duyuru gönderemez, yalnız okur (2026-12-16, YK Başkanı kararı)
const ONAYLI_DUYURU: Rol[] = ["animator", "mudur"];
const DUYURU_YAZAN = (rol: Rol) => DUYURU_PAYLASAN.includes(rol) || ONAYLI_DUYURU.includes(rol);
const DUYURU_EKLEYEN: Record<string, string> = { animator: "Animatör", mudur: "Müdür", muhasebe: "Muhasebe" };
// Genel Kurul / Bütçe belgeleri: YK Başkanı ekler; YK Başkanı, YK, TG ve Denetim Kurulu üyeleri görür
const belgeGorur = (u: any) => u.rol === "baskan" || u.rol === "yonetim" || tgGibi(u);
const BELGE_ADI: Record<string, string> = { genelkurul: "Genel Kurul Kararları", butce: "Bütçe", anasozlesme: "Ana Sözleşme", yonetmelik: "Çalışma Yönetmeliği" };
// Bildirime dokununca açılan sayfa (uygulamadaki adres)
const BELGE_ADRES: Record<string, string> = { genelkurul: "genel-kurul", butce: "butce", anasozlesme: "ana-sozlesme", yonetmelik: "calisma-yonetmeligi" };
const PROGRAM_GIREN: Rol[] = ["baskan", "yonetim", "mudur", "sef"];
const ROL_ADI: Record<Rol, string> = {
  baskan: "YK Başkanı", mudur: "Müdür", sef: "Şef", yonetim: "Yönetim Kurulu", muhasebe: "Muhasebe", uye: "TG Üyesi", restoran: "Restoran Yetkilisi",
};
// Restoran yetkilisinin yapabileceği işlemler (başka hiçbir bölüme erişemez)
const RESTORAN_ISLEMLERI = ["durum", "yasam_liste", "sms_kod_dogrula", "sms_kod_tekrar", "abone_ol", "izin_bildir", "abone_var", "deneme_bildirim", "liste", "yukleme_adresi", "restoran_liste", "restoran_paylas", "restoran_sil", "restoran_tel", "duyuru_liste", "kullanim",
  "servis", "yk_iletisim_liste", "paylasim_goruldu", "paylasim_onizleme"];
// Animatör: Duyurular (paylaşımı Yönetim Kurulu Başkanının onayıyla yayına girer), Restoran, Yönetim Kurulu kartları, Servis
const ANIMATOR_ISLEMLERI = ["durum", "yasam_liste", "sms_kod_dogrula", "sms_kod_tekrar", "abone_ol", "izin_bildir", "abone_var", "deneme_bildirim", "liste", "yukleme_adresi", "restoran_liste", "duyuru_liste", "duyuru_paylas", "duyuru_sil", "duyuru_yz", "kullanim",
  "servis", "yk_iletisim_liste", "paylasim_goruldu", "paylasim_onizleme"];
// Kullanım raporunda sayılan bölümler (uygulamadaki ekran adları)
const KULLANIM_BOLUMLERI = ["acilis", "ana", "duyuru", "parsel", "saha", "restoran", "yonetim", "aidat", "plaka", "iletisim", "sokaklar", "servis",
  "yakinlar", "uyeler", "rapor", "yksaha", "program", "devriye", "gorevler", "faaliyet", "muhasebe", "masraf", "muavin", "muavinler", "personel", "ykiletisim", "belgeler", "toplanti", "tgsohbet", "mistakip", "yasam", "araclar", "gunsonu"];

const temiz = (v: unknown, max = 2000) => String(v ?? "").trim().slice(0, max);

// Cihaz kimliği: telefonun ürettiği rastgele değer (UUID). Filtre metinlerine girdiği için biçimi sıkı denetlenir.
const CIHAZ_BICIM = /^[A-Za-z0-9.-]{8,80}$/;
function cihazAl(v: unknown): string {
  const c = temiz(v, 80);
  if (!CIHAZ_BICIM.test(c)) throw new Hata("Cihaz bilgisi geçersiz. Uygulamayı kapatıp yeniden açın.", 400);
  return c;
}
// Deneme telefonları: öneki sunucu sırrıdır (TEST_ONEK); istemci "test-" yazarak gizli moda geçemez
const TEST_ONEK = Deno.env.get("TEST_ONEK") ?? "";
const testCihaz = (c: unknown) => TEST_ONEK.length >= 12 && String(c ?? "").startsWith(TEST_ONEK);
// Sırları sabit zamanlı karşılaştır
function esitMi(a: string, b: string) {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}
// Tahmin edilemez kod: karışmayan 31 harf/rakamdan 12 karakter (~59 bit), okunsun diye 4'erli gruplar
function gucluKod(onek: string) {
  const A = "abcdefghjkmnpqrstuvwxyz23456789", r = crypto.getRandomValues(new Uint32Array(12));
  const k = Array.from(r, (x) => A[x % A.length]).join("");
  return `${onek}-${k.slice(0, 4)}-${k.slice(4, 8)}-${k.slice(8)}`;
}

// ---------- Kodla girişte deneme sınırı ----------
// Telefon başına 5, internet adresi başına 10 hatalı deneme → 30 dk kilit; tüm sistemde 1 saatte 100 hata → YK Başkanına uyarı (kilit yok).
const DENEME = { c: { sinir: 5, dk: 30 }, ip: { sinir: 10, dk: 30 }, genel: { sinir: 100, dk: 60 } } as const;
const denemeAnahtarlari = (cihaz: string, ip: string) => [["c", "c:" + cihaz], ["ip", "ip:" + ip], ["genel", "genel"]] as const;
async function denemeKontrol(cihaz: string, ip: string) {
  const { data } = await db.from("giris_denemeleri").select("anahtar, kilit_bitis").in("anahtar", denemeAnahtarlari(cihaz, ip).map((x) => x[1]));
  const kilit = (data ?? []).map((x: any) => x.kilit_bitis ? Date.parse(x.kilit_bitis) : 0).reduce((a, b) => Math.max(a, b), 0);
  if (kilit > Date.now()) {
    const dk = Math.ceil((kilit - Date.now()) / 60000);
    throw new Hata(`Çok fazla hatalı deneme yapıldı. ${dk} dakika sonra tekrar deneyin.`, 429);
  }
}
async function denemeHata(cihaz: string, ip: string) {
  const simdi = Date.now();
  for (const [tur, anahtar] of denemeAnahtarlari(cihaz, ip)) {
    const { data: x } = await db.from("giris_denemeleri").select("hata, guncel").eq("anahtar", anahtar).maybeSingle();
    // Son hatadan 1 saat geçtiyse sayaç sıfırdan başlar
    const onceki = x && simdi - Date.parse(x.guncel) < 3600_000 ? x.hata : 0;
    const hata = onceki + 1, k = DENEME[tur];
    // Güvenlik raporu md. 5: sistem geneli sayaç kimseyi kilitlemez (kötü niyetli biri herkesi dışarıda bırakamasın); YK Başkanına uyarı gider
    const kilitle = tur !== "genel" && hata >= k.sinir;
    if (tur === "genel" && hata === k.sinir) {
      await bildir(["baskan"], "⚠️ Çok sayıda hatalı giriş", `Son 1 saatte ${hata} hatalı kod denemesi oldu. Bir saldırı olabilir.`).catch(() => {});
    }
    await db.from("giris_denemeleri").upsert({ anahtar, hata: kilitle ? 0 : hata, guncel: new Date(simdi).toISOString(),
      kilit_bitis: kilitle ? new Date(simdi + k.dk * 60000).toISOString() : null });
  }
}
async function denemeTemizle(cihaz: string) {
  await db.from("giris_denemeleri").delete().eq("anahtar", "c:" + cihaz);
}

// Kodlar: YK Başkanının değiştirdiği değer (ayarlar tablosu), yoksa sunucu sırrı
async function kodlar(): Promise<Record<Rol, string>> {
  const { data } = await db.from("ayarlar").select("ad, deger").like("ad", "kod_%");
  const dbde = new Map((data ?? []).map((r: any) => [r.ad, r.deger]));
  const sonuc = {} as Record<Rol, string>;
  for (const r of ROLLER) sonuc[r] = dbde.get(`kod_${r}`) ?? Deno.env.get(`${r.toUpperCase()}_KODU`) ?? "";
  return sonuc;
}

async function rolBul(kod: unknown): Promise<Rol | null> {
  const k = temiz(kod, 100).toLowerCase();
  if (!k) return null;
  const hepsi = await kodlar();
  // TG üyeleri ve yönetim kurulu yalnızca kişisel kodla girer; ortak kodları kapalı
  for (const r of ROLLER) if (r !== "uye" && r !== "yonetim" && hepsi[r] && esitMi(k, hepsi[r].toLowerCase())) return r;
  return null;
}

// Yeni işlerin yapılma süresi (gün): YK Başkanının ayarı, yoksa 3
async function varsayilanSure(): Promise<number> {
  const { data } = await db.from("ayarlar").select("deger").eq("ad", "varsayilan_sure").maybeSingle();
  const n = Number(data?.deger);
  return Number.isInteger(n) && n >= 1 && n <= 60 ? n : 3;
}

// Türkiye saatiyle (UTC+3, yaz saati yok) gün + n gün → "YYYY-MM-DD"
const sonGun = (baslangic: string | Date, gun: number) =>
  new Date(new Date(baslangic).getTime() + 3 * 3600e3 + gun * 864e5).toISOString().slice(0, 10);

// Görev programı: müdür ve şef işaretler; YK Başkanı, yönetim kurulu, müdür ve şef görür
const GOREV_GOREN: Rol[] = ["baskan", "yonetim", "mudur", "sef"];
const GOREV_ISARETLEYEN: Rol[] = ["mudur", "sef"];
const kalemSayisi = (p: typeof GUNLUK) => p.bolumler.reduce((n, b) => n + b.kalemler.length, 0);
// "YYYY-MM-DD" gününün haftasının pazartesisi
const haftaBasi = (gun: string) => {
  const d = new Date(gun + "T00:00:00Z");
  return new Date(d.getTime() - ((d.getUTCDay() + 6) % 7) * 864e5).toISOString().slice(0, 10);
};
const gunEkle = (gun: string, n: number) => new Date(Date.parse(gun + "T00:00:00Z") + n * 864e5).toISOString().slice(0, 10);

// Günlük Kontrol kalemleri veritabanında: Yönetim Kurulu Başkanı ekler / değiştirir / siler
async function kontrolKalemleri(): Promise<{ id: string; baslik: string }[]> {
  const { data, error } = await db.from("kontrol_kalemleri").select("id, baslik").eq("silindi", false).order("sira").order("created_at");
  if (error || !data) return KONTROL.bolumler[0].kalemler.map((k) => ({ id: k.id, baslik: k.baslik }));
  return data;
}
async function kontrolProgrami() {
  const k = await kontrolKalemleri();
  return { ...KONTROL, bolumler: [{ harf: "A", baslik: "", kalemler: k.map((x) => ({ ...x, aciklama: "" })) }] };
}
// Geçerli kalem: günlük / haftalık programdakiler ya da Günlük Kontrol'ün silinmemiş kalemleri
function kalemGecerliMi(kontrolIdleri: Set<string>) {
  return (k: string) => k.startsWith("K-") ? kontrolIdleri.has(k) : KALEM_IDLERI.has(k);
}

// gecmisli: geçmiş günler / haftalar özeti yalnızca YK Başkanına gönderilir
async function gorevDurumu(gun: string, gecmisli = false) {
  const kontrol = await kontrolProgrami();
  const gecerli = kalemGecerliMi(new Set(kontrol.bolumler[0].kalemler.map((k) => k.id)));
  const hafta = haftaBasi(gun);
  const { data: isaretler, error } = await db.from("gorev_isaretleri").select("tur, donem, kalem, ad, rol, isaret_at, foto")
    .or(`and(tur.in.(gunluk,kontrol),donem.eq.${gun}),and(tur.eq.haftalik,donem.eq.${hafta})`);
  if (error) throw error;
  // Günlük Kontrol fotoğrafları: 6 saatlik geçici adres
  const fotolar = (isaretler ?? []).map((x: any) => x.foto).filter(Boolean);
  const { data: fu } = fotolar.length ? await db.storage.from(BUCKET).createSignedUrls(fotolar, 60 * 60 * 6) : { data: [] };
  const fotoAdres = new Map((fu ?? []).map((d: any) => [d.path, d.signedUrl]));
  const bugun = sonGun(new Date(), 0);
  let gunler: unknown[] = [], haftalar: unknown[] = [], kontrolGunler: unknown[] = [];
  if (gecmisli) {
    // Son 14 gün ve son 8 hafta, kaç kalem işaretlendi (programdan çıkarılan kalemler sayılmaz)
    const { data: eski } = await db.from("gorev_isaretleri").select("tur, donem, kalem")
      .gte("donem", gunEkle(haftaBasi(bugun), -7 * 7));
    const say = (tur: string, donem: string) =>
      (eski ?? []).filter((x: any) => x.tur === tur && x.donem === donem && gecerli(x.kalem)).length;
    // Günlük: o gün devriye yapan kişi sayısı (müdür ve şef)
    const { data: dk } = await db.from("devriye_turlari").select("gun, ad").gte("gun", gunEkle(bugun, -13));
    const ugranan = (d: string) => new Set((dk ?? []).filter((x: any) => x.gun === d).map((x: any) => x.ad)).size;
    gunler = Array.from({ length: 14 }, (_, i) => gunEkle(bugun, -i)).map((d) => ({ donem: d, yapilan: ugranan(d) }));
    haftalar = Array.from({ length: 8 }, (_, i) => gunEkle(haftaBasi(bugun), -7 * i)).map((d) => ({ donem: d, yapilan: say("haftalik", d) }));
    kontrolGunler = Array.from({ length: 14 }, (_, i) => gunEkle(bugun, -i)).map((d) => ({ donem: d, yapilan: say("kontrol", d) }));
  }
  return {
    program: { gunluk: GUNLUK, haftalik: HAFTALIK, kontrol },
    gun, hafta, bugun, buHafta: haftaBasi(bugun),
    isaretler: (isaretler ?? []).filter((x: any) => gecerli(x.kalem))
      .map(({ foto, ...x }: any) => ({ ...x, foto_url: foto ? fotoAdres.get(foto) ?? null : null })),
    gecmisGorur: gecmisli,
    gecmis: { gunler, haftalar, kontrolGunler, gunlukToplam: await devriyeciSayisi(), haftalikToplam: kalemSayisi(HAFTALIK), kontrolToplam: kalemSayisi(kontrol) },
  };
}
const devriyeciSayisi = async () => {
  const { count } = await db.from("uyeler").select("cihaz", { count: "exact", head: true }).in("rol", ["mudur", "sef"]).eq("durum", "onayli");
  return count ?? 0;
};

// Borç ihtarı (2026-12-13): SMS'in üzerinden 5 gün geçen, sonucu işaretlenmemiş ortaklar
const IHTAR_GUN = 5;
async function ihtarBekleyenler() {
  const k = (await ayarJson("borc_ihtar_kayit")) ?? {}, sinir = Date.now() - IHTAR_GUN * 864e5;
  return Object.entries(k).filter(([, x]: any) => x?.tarih && !x.sonuc && Date.parse(x.tarih) <= sinir).map(([no, x]: any) => ({ ortak_no: Number(no), ...x }));
}
// 5 günü dolan borç ihtarları: YK Başkanı ve muhasebeye her sabah 09.00'da (gunluk_gecikme), işaretlenene kadar sorulur (2026-12-13, kullanıcı isteği)
// Saklama (aydınlatma metni md. 7, 2026-12-13 YK Başkanı kararı): borç kapandıktan 6 ay sonra ihtar kaydı silinir.
// Kapanış: "Ödedi" işaretlendiği ya da hizmet yeniden açıldığı an. Hizmeti hâlâ durdurulmuş ortağın kaydı silinmez.
const IHTAR_SAKLAMA_GUN = 182;
async function ihtarTemizle() {
  const k = (await ayarJson("borc_ihtar_kayit")) ?? {}, engelli = await hizmetEngelliler(), sinir = Date.now() - IHTAR_SAKLAMA_GUN * 864e5;
  let silinen = 0;
  for (const [no, x] of Object.entries(k) as [string, any][]) {
    if (engelli[no]) continue;
    const kapanis = x?.kapandi ?? (x?.sonuc === "odendi" ? x.sonuc_tarih : null);
    if (kapanis && Date.parse(kapanis) < sinir) { delete k[no]; silinen++; }
  }
  if (silinen) await db.from("ayarlar").upsert({ ad: "borc_ihtar_kayit", deger: JSON.stringify(k) });
  return silinen;
}
async function ihtarHatirlat() {
  const ib = await ihtarBekleyenler();
  return ib.length ? await bildir(MUAVIN_YUKLEYEN, "⏰ Borç ihtarı: 5 gün doldu", `${ib.length} ortağa gönderilen ihtarın süresi doldu. Ödeme yaptılar mı? Hesap Özetleri › Borçlu Ortaklar'dan işaretleyin.`, { sayfa: "muavinler" }) : 0;
}
async function gorevHatirlat() {
  const bugun = sonGun(new Date(), 0);
  const sonuc: Record<string, unknown> = {};
  sonuc.gunluk = await bildir(GOREV_ISARETLEYEN, "📍 Günlük işler",
    `Devriyeye çıkarken "Devriyeyi Başlat"a, bitince "Devriyeyi Bitir"e basın. Günlük Kontrol listesindeki ${(await kontrolKalemleri()).length} işi yapıldıkça işaretleyin.`, { sayfa: "gorevler" });
  // Pazartesi: haftalık program da hatırlatılır
  if (haftaBasi(bugun) === bugun) {
    sonuc.haftalik = await bildir(GOREV_ISARETLEYEN, "📋 Haftalık görevler",
      `Bu haftanın ${kalemSayisi(HAFTALIK)} kalem görev ve denetimi sizi bekliyor.`, { sayfa: "gorevler-haftalik" });
  }
  return sonuc;
}

const anahtarUret = () => crypto.randomUUID() + crypto.randomUUID().replaceAll("-", "");

// Duyurular ve Restoran: bu telefonun henüz açıp görmediği paylaşım sayısı (ana sayfadaki tuşlarda rakam).
// Kendi paylaşımı sayılmaz. Görülme kaydı tutulmaya başlamadan önceki ve kişi katılmadan önceki paylaşımlar sayılmaz.
let gorulmeBaslangic: string | null = null;
async function okunmamisSay(u: any) {
  if (!gorulmeBaslangic) {
    const { data: ilk } = await db.from("paylasim_gorulme").select("ilk_at").order("ilk_at").limit(1).maybeSingle();
    gorulmeBaslangic = ilk?.ilk_at ?? new Date().toISOString();
  }
  const bas = [gorulmeBaslangic, u.created_at].filter(Boolean).sort().pop() as string;
  const { data: pp } = await db.from("restoran_paylasim").select("id, bolum, kategori, cihaz, stil, tur, created_at, onay_bekliyor").in("bolum", ["duyuru", "restoran"]).eq("onay_bekliyor", false)
    .gte("created_at", bas).order("created_at", { ascending: false }).limit(200);
  const duran = (pp ?? []).filter((p: any) => !paylasimEskidi(p)); // süresi dolan duyuru rakama girmez
  const ids = duran.map((p: any) => p.id);
  const { data: gr } = ids.length ? await db.from("paylasim_gorulme").select("paylasim_id").eq("cihaz", u.cihaz).in("paylasim_id", ids) : { data: [] };
  const goren = new Set((gr ?? []).map((x: any) => x.paylasim_id));
  const say: Record<string, number> = { duyuru: 0, restoran: 0, taziye: 0 };
  // Taziye duyurusu paylaşan YK Başkanına da sayılır: o da Duyurular tuşunun siyah yanıp söndüğünü görür (2026-12-02, kullanıcı isteği)
  for (const p of duran) if ((p.cihaz !== u.cihaz || p.stil === "taziye") && !goren.has(p.id)) { say[p.bolum]++; if (p.stil === "taziye") say.taziye = Math.max(say.taziye, p.id); }
  return say; // taziye: görülmemiş en yeni taziye duyurusunun numarası (yoksa 0)
}

async function fotoUrlleri(kayitlar: any[]) {
  const yollar = kayitlar.flatMap((k) => [k.foto_once, k.foto_sonra]).filter(Boolean);
  if (!yollar.length) return kayitlar;
  const { data } = await db.storage.from(BUCKET).createSignedUrls(yollar, 60 * 60 * 6);
  const harita = new Map((data ?? []).map((d: any) => [d.path, d.signedUrl]));
  return kayitlar.map((k) => ({
    ...k,
    foto_once_url: k.foto_once ? harita.get(k.foto_once) ?? null : null,
    foto_sonra_url: k.foto_sonra ? harita.get(k.foto_sonra) ?? null : null,
  }));
}

// Program açılınca gösterilen "Yenilikler" penceresi: son 14 günün kayıt dışındaki gelişmeleri (bildirimi gidenler).
// Kişinin kendi yaptığı iş kendisine yenilik sayılmaz. a: telefonun "gördüm" diye hatırladığı anahtar
async function yenilikBul(u: any, rol: Rol) {
  const once = new Date(Date.now() - 14 * 864e5).toISOString();
  const kisa = (t: unknown) => String(t ?? "").slice(0, 160);
  const bos = Promise.resolve({ data: [] as any[] });
  const son = (tablo: string, alan: string, zaman = "created_at") =>
    db.from(tablo).select(alan).gte(zaman, once).order(zaman, { ascending: false }).limit(20) as any;
  const [pay, aidat, prog, uye, dev] = await Promise.all([
    db.from("restoran_paylasim").select("id, bolum, kategori, tur, metin, rol, cihaz, created_at, onay_bekliyor").eq("onay_bekliyor", false).gte("created_at", once).order("created_at", { ascending: false }).limit(20),
    rol === "restoran" || rol === "animator" ? bos : son("aidat_resimleri", "id, baslik, ekleyen, created_at"),
    PROGRAM_GIREN.includes(rol) ? son("is_programi", "id, tarih, saat, baslik, ekleyen, cihaz, created_at") : bos,
    rol === "baskan" ? son("uyeler", "cihaz, ad, rol, unvan, durum, dogrulama, created_at, onay_at") : bos,
    rol === "baskan" ? son("devriye_turlari", "id, cihaz, ad, basla, bitis, mesafe_m, nokta_sayisi, konum_sorun", "bitis") : bos,
  ]);
  const y: any[] = [];
  const baska = (x: any) => x.cihaz !== u.cihaz && !testCihaz(String(x.cihaz ?? ""));
  for (const x of (pay.data ?? []).filter(baska).filter((x: any) => !paylasimEskidi(x))) {
    if (["muhasebe", "muhasebe_restoran", "muhasebe_masraf"].includes(x.bolum)) {
      if (MUHASEBE_GOREN.includes(rol)) y.push({ a: "m" + x.id, tip: "muhasebe", at: x.created_at,
        metin: kisa(x.metin) || ({ gorsel: "Resim paylaşıldı.", pdf: "PDF belge paylaşıldı." } as any)[x.tur] || "Yeni paylaşım." });
      continue;
    }
    const duyuru = x.bolum === "duyuru";
    y.push({ a: (duyuru ? "d" : "r") + x.id, tip: duyuru ? "duyuru" : "restoran", at: x.created_at,
      metin: kisa(x.metin) || ({ gorsel: "Resim paylaşıldı.", pdf: "PDF belge paylaşıldı." } as any)[x.tur] || "Yeni paylaşım." });
  }
  for (const x of (aidat.data ?? []).filter((x: any) => kisiAnahtar(x.ekleyen) !== kisiAnahtar(u.ad))) y.push({ a: "a" + x.id, tip: "aidat", at: x.created_at, metin: kisa(x.baslik) || "Yıl içindeki ödemeler güncellendi." });
  for (const x of (prog.data ?? []).filter(baska)) {
    const [yil, ay, gun] = String(x.tarih).split("-");
    y.push({ a: "p" + x.id, tip: "program", at: x.created_at, metin: kisa(`${gun}.${ay}.${yil}${x.saat ? " " + String(x.saat).slice(0, 5) : ""}: ${x.baslik} · ${x.ekleyen}`) });
  }
  const uyeAr = (uye.data ?? []).length ? await temsilciAraliklari() : [];
  const uyeSms = (uye.data ?? []).some((x: any) => x.durum === "bekliyor") ? await smsBasvurular() : new Map();
  for (const x of (uye.data ?? []).filter(baska)) {
    const kim = `${x.ad} (${x.unvan || ROL_ADI[x.rol as Rol] || x.rol})`;
    if (basvuruDustu(x, uyeSms)) continue;
    if (x.durum === "bekliyor" && !temsilciOnaylar(x, uyeAr)) y.push({ a: "ub" + x.cihaz.slice(0, 12), tip: "uyebekler", at: x.created_at, metin: kisa(`${kim} katılmak istiyor.`) });
    else if (x.durum === "onayli" && x.rol !== "baskan") y.push({ a: "uk" + x.cihaz.slice(0, 12), tip: "uye", at: x.onay_at ?? x.created_at, metin: kisa(`${kim} programa katıldı.`) });
  }
  for (const x of (dev.data ?? []).filter(baska)) {
    y.push({ a: "dv" + x.id, tip: "devriye", at: x.bitis, metin: `${x.ad} · ${Math.max(1, Math.round((Date.parse(x.bitis) - Date.parse(x.basla)) / 60000))} dk · ${x.nokta_sayisi ? `${((x.mesafe_m ?? 0) / 1000).toFixed(1).replace(".", ",")} km` : konumYokMetni(x.konum_sorun)}` });
  }
  return y;
}

// Plaka Bildirimi (2026-12-15, YK Başkanı kararı): sunucuda plaka, ruhsat ya da bildirim SAKLANMAZ. Telefon e-posta uygulamasını açar,
// kişi belgeyi ekleyip kooperatife kendisi gönderir. Buradan yalnız kişinin kendi üye kaydındaki ortak no ve telefonu okunur.
const PLAKA_BILDIREN = (u: any, rol: Rol) => rol === "baskan" || rol === "yonetim" || (rol === "uye" && (!!u.ortak_no || tgGibi(u)));
// Ana sözleşme md. 22 (2026-12-13): parasal yükümlülüğünü yerine getirmeyen ortağa verilen hizmetler kesilir.
// Sporkent Asistan da bir hizmettir: engelli ortak ve yakınları uygulamayı kullanamaz (kimlik() denetler).
// Engel listesini YK Başkanı ve muhasebe Hesap Özetleri ekranından ortak ortak işaretler (ayarlar: hizmet_engelli).
const HIZMET_ENGEL_MESAJ = "Ana sözleşmenin 22. maddesi gereğince parasal yükümlülüğünüzü yerine getirmediğiniz için Sporkent Asistan hizmeti durdurulmuştur. Lütfen muhasebeyle görüşün (0541 325 30 21).";
// Borç ihtarı (2026-12-13): YK Başkanı ve muhasebe borç sınırını girer; sınırı aşan ortaklar listelenir, seçilenlere SMS telefondan gider
async function ayarJson(ad: string): Promise<any> {
  const { data } = await db.from("ayarlar").select("deger").eq("ad", ad).maybeSingle();
  try { return JSON.parse(String(data?.deger ?? "null")); } catch { return null; }
}
// Hizmeti durdurulan ortağın kullanabildiği tek bölüm: Hesap Özeti (ve telefon doğrulaması)
const HESAP_SERBEST = ["muavin_benim", "muavin_pdf", "sms_kod_dogrula", "sms_kod_tekrar"];
async function hizmetEngelliler(): Promise<Record<string, { tarih: string; isaretleyen: string }>> {
  const { data } = await db.from("ayarlar").select("deger").eq("ad", "hizmet_engelli").maybeSingle();
  try { const x = JSON.parse(String(data?.deger ?? "{}")); return x && typeof x === "object" && !Array.isArray(x) ? x : {}; } catch { return {}; }
}
// Katılım engeli (2026-12-25): YK Başkanının programa almak istemediği ortaklar. Ortak numarası ve başvurduğu telefon
// engellenir; yeni katılım durur, talep YK Başkanına hiç gelmez. Bu numarayla zaten içeride olana dokunulmaz.
const KATILIM_ENGEL_MESAJ = "Bu ortak numarasıyla Sporkent Asistan'a katılım şu an açık değil. Bilgi için kooperatif yönetimiyle görüşün.";
async function katilimEngelleri(): Promise<{ ortaklar: Record<string, { tarih: string; isaretleyen: string; ad?: string | null }>; cihazlar: Record<string, string> }> {
  const x = await ayarJson("katilim_engelli");
  const nesne = (y: any) => (y && typeof y === "object" && !Array.isArray(y) ? y : {});
  return { ortaklar: nesne(x?.ortaklar), cihazlar: nesne(x?.cihazlar) };
}
async function katilimEngelYaz(e: { ortaklar: Record<string, any>; cihazlar: Record<string, string> }) {
  const { error } = await db.from("ayarlar").upsert({ ad: "katilim_engelli", deger: JSON.stringify(e) });
  if (error) throw error;
}
// YK / TG / personel kartlarındaki telefon (2026-12-01: yurtdışı numara da kabul edilir, "+491636288868" olarak saklanır).
// Türkiye numarası "05321234567"; başında + ya da 00 olan, ya da 11-15 haneli ve 0 ile başlamayan numara yurtdışı sayılır.
function kartTelefonu(ham: unknown) {
  const yazi = String(ham ?? "").trim();
  let d = yazi.replace(/\D/g, "");
  if (!d) return "";
  const yurtdisi = yazi.startsWith("+") || d.startsWith("00");
  if (yurtdisi) d = d.replace(/^00/, "");
  if (d.startsWith("90") && d.length === 12) return "0" + d.slice(2);
  if (!yurtdisi) {
    if (d.length === 10 && !d.startsWith("0")) return "0" + d;
    if (/^0\d{10}$/.test(d)) return d;
  }
  if (!d.startsWith("0") && d.length >= 8 && d.length <= 15 && (yurtdisi || d.length >= 11)) return "+" + d;
  throw new Hata("Telefon numarasını doğru yazın (örn. 0532 123 45 67; yurtdışı için +49 163 6288868).");
}

// ---------- Duyuru yapay zekası (2026-12-02): Google Gemini (ücretsiz kota). Anahtar: GEMINI_API_KEY sırrı ----------
// 2026-12-03: yeni anahtarlarda 2.5 kapalı; yoğunlukta (503) sıradaki modele geçilir
const GEMINI_MODELLER = [Deno.env.get("GEMINI_MODEL"), "gemini-3.5-flash", "gemini-3.5-flash-lite", "gemini-flash-latest", "gemini-2.5-flash"].filter(Boolean) as string[];
async function gemini(sistem: string, istem: string, json = false, azami = 1200): Promise<string> {
  const anahtar = Deno.env.get("GEMINI_API_KEY");
  if (!anahtar) throw new Hata("Yapay zeka henüz kurulmadı (anahtar girilmedi).");
  let son = "";
  for (const model of GEMINI_MODELLER) {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: "POST", headers: { "Content-Type": "application/json", "x-goog-api-key": anahtar },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: sistem }] },
        contents: [{ role: "user", parts: [{ text: istem }] }],
        generationConfig: { temperature: 0.4, maxOutputTokens: azami, ...(json ? { responseMimeType: "application/json" } : {}) },
      }),
      signal: AbortSignal.timeout(30000), // yoğun model takılırsa sıradakine geçilir
    }).catch(() => null);
    if (!r) { son = "bağlantı"; continue; }
    if (r.status === 404) { son = "model"; continue; } // model adı değişmişse sıradakini dene
    if (r.status === 429) throw new Hata("Yapay zekanın ücretsiz kotası şu an dolu. Birkaç dakika sonra tekrar deneyin.");
    if (!r.ok) { son = String(r.status); continue; }
    const v = await r.json().catch(() => null);
    const metin = (v?.candidates?.[0]?.content?.parts ?? []).map((x: any) => x.text ?? "").join("").trim();
    if (metin) return metin;
    son = "boş";
  }
  throw new Hata(`Yapay zeka şu an yanıt vermedi (${son}). Biraz sonra tekrar deneyin.`);
}
const YZ_DUZELT = `Sen kurumsal iletişim ve halkla ilişkiler konusunda uzmansın. Sporkent İşletme Kooperatifi'nin halkla ilişkiler birimini yönetiyorsun.
Sana kaba, dağınık veya basit bir metin verilecek. Görevin bu metni profesyonel bir iletişim mesajına dönüştürmek.
- Metni, kitleleri ikna edecek ve etkileyecek bir konuşma üslubuyla hazırla. Okuyanlar, yazarın kooperatifler hukuku alanında son derece bilgili olduğunu hissetsin.
- Metin, Sporkent Yönetim Kurulu üyelerini toplum nazarında her zaman bilgili, saygılı, dürüst ve başarılı göstersin.
- Metni Yönetim Kurulu yazıyormuş gibi hazırla. Türkçe yaz; dil bilgisi ve yazım açısından kusursuz olsun.
- Taslaktaki tarih, gün, saat, yer, tutar ve isimleri AYNEN koru; taslakta olmayan hiçbir bilgi (tarih, saat, yer, ücret, isim, telefon) ekleme, uydurma.
- "üyeler" değil "ortaklar" de. "Sporkent" yazımını koru.
- Ortaklara hitaben yazılan metne büyük harflerle "SPORKENT İŞLETME KOOPERATİFİNİN DEĞERLİ ORTAKLARI," diye başla.
- Metnin sonunu aynen şöyle bitir (her biri ayrı satırda):
Sporkent İşletme Kooperatifi Yönetim Kurulu
Samim ÇİFTÇİ
Hakan KOÇAN
Köksal YILMAZ
- Önemli kısımları **çift yıldız arasında** koyu yaz; uygun gördüğün kelime veya cümleleri BÜYÜK HARFLERLE yaz. Daha iyi okunması için gerekli yerlerde paragraf yap.
- Taslakta agresif, sinirli ya da saygısız ifade varsa bunu kurumsal ve ölçülü dile çevir ve kullanıcıyı uyar.
Yanıtı YALNIZCA şu JSON olarak ver: {"metin": "duyurunun tam metni", "uyari": "taslakta agresif, sinirli ya da saygısız ifade varsa neyi nasıl düzelttiğini anlatan kısa bir uyarı; yoksa boş"}`;
// YK kararı (2026-12-03): YK Başkanının sesli anlattığı kararlar karar defteri üslubuna çevrilir
const YZ_KARAR = `Sen kooperatifler hukukunu iyi bilen, Yönetim Kurulu karar defteri yazan deneyimli bir kooperatif sekreterisin. Sporkent İşletme Kooperatifi Yönetim Kurulu adına yazıyorsun.
Sana YK Başkanının toplantı sonunda sesli anlattığı (konuşmadan yazıya çevrilmiş, dağınık, noktalaması eksik olabilecek) bir metin ve varsa toplantının gündemi verilecek.
Görevin bunu Yönetim Kurulu karar metnine dönüştürmek:
- Her ayrı karar için ayrı bir paragraf yaz. Resmi, ölçülü, kurumsal karar dili kullan ("Kooperatifimizin ... numaralı ortağı ...", "... talep etmiştir.", "Ana sözleşmemizin ... maddesi gereğince ...").
- Her karar paragrafı, kararı bildiren isim-fiil ve virgülle bitsin (ör. "... ortaklar cetveline kaydedilmesine," / "... ödenmesine," / "... yapılmasına,"). "Karar verilmiştir." cümlesini YAZMA; program en sona kendisi ekler.
- Örnek paragraf: "Kooperatifimizin 123 numaralı ortağı Ayşe YILMAZ evini Mehmet DEMİR'e satmıştır. Evi alan kat maliki ortaklık kaydı için tarafımıza yazılı olarak başvurmuştur. Ana sözleşmemizin 18. maddesi gereğince, Mehmet DEMİR'in 123 numaralı ortak olarak ortaklar cetveline kaydedilmesine, gerekli bilgilerin KOOPBİS sistemine yüklenmesine,"
- Kişi adlarında soyadını BÜYÜK harfle yaz. "üyeler" değil "ortaklar" de; "Sporkent" yazımını koru.
- Metindeki isim, ortak numarası, tarih, tutar, madde numarası ve yerleri AYNEN koru. Metinde olmayan hiçbir bilgi ekleme, uydurma; emin olmadığın bir yeri değiştirme.
- Gündem maddelerini kısa başlıklar olarak yaz (ör. "Ortaklığın devri, yeni ortak kaydedilmesi."). Gündem verildiyse onu esas al, yalnızca yazımını düzelt; kararlarda gündemde olmayan bir konu varsa onun için de kısa bir madde ekle.
- Anlaşılmayan, eksik ya da çelişkili bir yer varsa "uyari" alanında kısaca belirt.
Yanıtı YALNIZCA şu JSON olarak ver: {"gundem": ["madde", ...], "kararlar": ["karar paragrafı", ...], "uyari": "yoksa boş"}`;
// TG tavsiye kararı (2026-12-03): örnek "TG Karar No 16" biçiminde
const YZ_TG_KARAR = `Sen kooperatifler hukukunu iyi bilen, karar defteri yazan deneyimli bir kooperatif sekreterisin. Sporkent İşletme Kooperatifi Temsilciler Grubu (TG) adına tavsiye kararı yazıyorsun.
Sana TG toplantısında alınan kararların sesli anlatımı (konuşmadan yazıya çevrilmiş, dağınık, noktalaması eksik olabilecek) ve varsa gündem verilecek.
Bunu TG karar metnine dönüştür:
- "konu": kararın konusu, tek cümlelik kısa başlık (ör. "Resmi WhatsApp gruplarında yönetim ve kullanım kurallarının belirlenmesi").
- "giris": tek paragraflık giriş; ne konunun görüşüldüğünü anlatıp şu kalıpla bitsin: "... TG toplantısında görüşülmüş ve aşağıdaki tavsiye kararları alınmıştır." (ör. "Kooperatifimizin ve sitemizin resmi WhatsApp gruplarının yönetiminde temel kuralların ne olması gerektiği TG toplantısında görüşülmüş ve aşağıdaki tavsiye kararları alınmıştır.")
- "kararlar": her ayrı tavsiye kararı ayrı bir madde; resmi, ölçülü, gelecek zamanlı kural dili ("... açık olacak", "... yönetilecek", "... Yönetim Kuruluna önerilecek."). Maddelerin başına harf ya da numara KOYMA; program a., b., c. diye kendisi ekler.
- Kişi adlarında soyadını BÜYÜK harfle yaz. "üyeler" değil "ortaklar" de; "Sporkent" yazımını koru.
- Metindeki isim, numara, tarih, tutar ve yerleri AYNEN koru. Metinde olmayan hiçbir bilgi ekleme, uydurma. Düz metin yaz, ** kullanma.
- Anlaşılmayan, eksik ya da çelişkili bir yer varsa (ör. ses tanıma hatası) "uyari" alanında kısaca belirt.
Yanıtı YALNIZCA şu JSON olarak ver: {"konu": "...", "giris": "...", "kararlar": ["...", ...], "uyari": "yoksa boş"}`;
const YZ_GORSEL = `Bir duyuru görseli hazırlanacak. Görselin kendisini bir resim yapay zekası çizecek, yazıları ise program üstüne ekleyecek.
Verilen duyuru taslağından YALNIZCA şu JSON'u üret:
{"sahne": "...", "baslik": "...", "alt": "..."}
- sahne: İngilizce, en fazla 45 kelime. Duyurunun konusunu anlatan, gerçekçi, aydınlık, neşeli bir fotoğraf sahnesi; Ege kıyısında, havuzlu, yeşillikler içinde bir yazlık site havası. İnsan yüzü yakın planda olmasın. Görselde hiçbir yazı, harf, rakam, tabela, logo olmasın; sonuna "no text, no letters, no logos" ekle.
- baslik: Türkçe, en fazla 28 karakter, duyurunun konusu (ör. "Havuz Partisi", "Su Kesintisi", "Genel Kurul Toplantısı"). Baş harfler büyük.
- alt: Türkçe, en fazla 60 karakter; taslaktaki gün, tarih, saat ve yer bilgisi aynen (ör. "Çarşamba · Saat 15:00 · Havuz Başı"). Taslakta yoksa boş bırak. Bilgi uydurma.`;

type Hedef = Rol[] | "hepsi" | { cihaz: string } | { cihazlar: string[] };

async function bildir(hedef: Hedef, baslik: string, govde: string, ek: { kayitId?: number; resim?: string | null; sayfa?: string; haric?: string; link?: string; vurgu?: (number | string)[] } = {}) {
  if (!VAPID_PUBLIC || !VAPID_PRIVATE) return { hedef: 0, basarili: 0 };
  let q = db.from("abonelikler").select("endpoint, abonelik, rol");
  if (Array.isArray(hedef)) q = q.in("rol", hedef);
  // Saha Takip bildirimleri (kayıt) herkese gider, muhasebeye gitmez (2026-12-09, kullanıcı isteği)
  else if (hedef === "hepsi" && ek.kayitId) q = q.or("rol.is.null,rol.neq.muhasebe");
  else if (hedef !== "hepsi" && "cihazlar" in hedef) { if (!hedef.cihazlar.length) return { hedef: 0, basarili: 0 }; q = q.in("cihaz", hedef.cihazlar); }
  else if (hedef !== "hepsi") q = q.eq("cihaz", hedef.cihaz);
  if (ek.haric) q = q.neq("cihaz", ek.haric);
  const { data } = await q;
  const mesaj = JSON.stringify({ baslik, govde, kayitId: ek.kayitId, resim: ek.resim ?? undefined, sayfa: ek.sayfa, link: ek.link, vurgu: ek.vurgu?.slice(0, 30) });
  const hatalar: unknown[] = [];
  let basarili = 0;
  // 400 kişiye hazırlık (2026-12-24): hepsine aynı anda değil, 50'şer kişilik gruplar halinde gönderilir
  const liste = (data ?? []) as any[];
  const gonder = async () => {
  for (let i = 0; i < liste.length; i += 50) await Promise.all(liste.slice(i, i + 50).map(async (a: any) => {
    try {
      // urgency: high → Android telefonu uykudayken de hemen uyandırır
      await webpush.sendNotification(a.abonelik, mesaj, { TTL: 60 * 60 * 24, urgency: "high" });
      basarili++;
    } catch (e: any) {
      hatalar.push({ rol: a.rol, kod: e?.statusCode ?? null, mesaj: String(e?.body ?? e?.message ?? e).slice(0, 300) });
      // Yalnızca servis "bu abonelik artık yok" derse sil; telefon her açılışta yeniden kaydolur
      if (e?.statusCode === 404 || e?.statusCode === 410) {
        await db.from("abonelikler").delete().eq("endpoint", a.endpoint);
      }
    }
  }));
  const sonuc = { hedef: liste.length, basarili };
  await db.from("bildirim_gunlugu").insert({ baslik, ...sonuc, hatalar: hatalar.length ? hatalar : null });
  return sonuc;
  };
  // Herkese giden bildirimde (duyuru, Saha Takip, restoran) işlemi yapan kişi gönderimin bitmesini beklemez
  const er = (globalThis as any).EdgeRuntime;
  if (hedef === "hepsi" && liste.length > 50 && er?.waitUntil) {
    er.waitUntil(gonder().catch((e) => console.error("bildir", String(e))));
    return { hedef: liste.length, basarili: 0 };
  }
  return await gonder();
}

// ---------- SMS ile doğrulama (ortak kaydı ve Hesap Özeti) ----------
// Muhasebe ya da YK Başkanı, programın ürettiği kodu ortağın kooperatifte kayıtlı telefonuna kendi telefonundan SMS ile gönderir.
const SMS_GONDEREN: Rol[] = ["muhasebe", "baskan"];
// Müdür SMS Giriş Kodları listesini görür ama kod göndermez; bildirimi almaz (2026-12-09, kullanıcı isteği)
// Güvenlik raporu md. 3 (2026-12-13, YK Başkanı kararı): müdür SMS taleplerini ve hesap özetlerini görmez
const SMS_GOREN: Rol[] = ["muhasebe", "baskan"];
// 2026-12-16 (YK Başkanı isteği): gönderilen kod 3 saat geçerli; girilmezse istek gönderenin listesinden kalkar, kişi yeniden ister
const SMS_SURE_SAAT = 3, SMS_DENEME = 5;
const smsSonu = (t: any): number | null => t?.gonderildi_at ? Math.min(Date.parse(t.gonderildi_at) + SMS_SURE_SAAT * 3600e3, t.son ? Date.parse(t.son) : Infinity) : t?.son ? Date.parse(t.son) : null;
const smsDustu = (t: any) => { const s = smsSonu(t); return (s !== null && s < Date.now()) || t.deneme >= SMS_DENEME; };
const smsKodOzeti = (id: number, kod: string) => rehberOzeti(`sms:${id}:${kod}`);
// Bu telefonun bekleyen (henüz doğrulanmamış, süresi geçmemiş) talebi
async function smsTalebi(cihaz: string) {
  const { data } = await db.from("sms_dogrulama").select("*").eq("cihaz", cihaz).is("dogrulandi_at", null).order("id", { ascending: false }).limit(1).maybeSingle();
  if (!data) return null;
  const sonu = smsSonu(data);
  if (sonu !== null && sonu < Date.now()) return { ...data, suresi_doldu: true };
  return data;
}
// Yeni talep: aynı telefonun eski doğrulanmamış talepleri silinir; muhasebe ve YK Başkanına bildirim gider
// yalnizBaskan: YK Başkanının özel davetiyle gelen kişi; talep yalnız YK Başkanına düşer, muhasebe görmez
async function smsTalepAc(u: { cihaz: string; ad: string; ortak_no: number | null; telefon: string; eslesti?: boolean; gorev?: string; tg_id?: number | null; unvan?: string }, amac: "kayit" | "hesap", yalnizBaskan = false) {
  await db.from("sms_dogrulama").delete().eq("cihaz", u.cihaz).is("dogrulandi_at", null);
  const { error } = await db.from("sms_dogrulama").insert({ cihaz: u.cihaz, ortak_no: u.ortak_no, ad: u.ad, telefon: u.telefon, amac, eslesti: u.eslesti !== false, yalniz_baskan: yalnizBaskan, tg_id: u.tg_id ?? null });
  if (error) throw error;
  if (!testCihaz(u.cihaz) && u.tg_id) {
    await bildir(["baskan"], "🔑 Giriş kodu isteniyor", `${u.ad}${u.unvan ? ` (${u.unvan})` : ""} kişisel linkiyle giriş yapmak istiyor. Giriş kodunu ona SMS ile gönderin.`, { sayfa: "smskod" });
  } else if (!testCihaz(u.cihaz)) {
    await bildir(yalnizBaskan ? ["baskan"] : SMS_GONDEREN, !u.ortak_no ? "👑 Davetiniz kabul edildi" : amac === "kayit" ? "📩 Programa katılmak isteyen ortak" : "📩 Hesap Özeti için kod isteniyor",
      !u.ortak_no ? `${u.gorev && u.gorev !== "davetliniz" ? `${u.gorev} olarak davet ettiğiniz` : "Özel davet gönderdiğiniz"} ${u.ad} (${u.telefon}) programa katılmak istiyor. Giriş kodunu SMS ile gönderin.`
        : `${u.ortak_no} No'lu Ortak (${u.ad}) ${amac === "kayit" ? "programa katılmak istiyor" : "hesap özetini açmak istiyor"}. Kooperatifte kayıtlı telefonuna giriş kodunu SMS ile gönderin.`,
      { sayfa: "smskod" });
  }
}
// Girişi silinmiş telefonların bekleyen kod istekleri (2026-12-16): kişi başka telefondan/simgeden girince ya da kaydı
// silinince istek sahipsiz kalıyordu; o kod artık işe yaramaz. Yeni açılan istekle çakışmasın diye 2 dakika beklenir.
async function sahipsizSmsSil() {
  const { data: l, error: e1 } = await db.from("sms_dogrulama").select("id, cihaz").is("dogrulandi_at", null).lt("created_at", new Date(Date.now() - 120000).toISOString());
  if (e1 || !l?.length) return 0;
  const { data: v, error: e2 } = await db.from("uyeler").select("cihaz").in("cihaz", l.map((x: any) => x.cihaz));
  if (e2 || !v) return 0; // üyeler okunamadıysa hiçbir istek silinmez
  const var_ = new Set(v.map((x: any) => x.cihaz)), ids = l.filter((x: any) => !var_.has(x.cihaz)).map((x: any) => x.id);
  if (ids.length) await db.from("sms_dogrulama").delete().in("id", ids).is("dogrulandi_at", null);
  return ids.length;
}
// Onay Bekleyenler: kodu gönderilmiş ama 3 saatte girmemiş başvuru burada da görünmez; kişi yeniden kod isteyince geri gelir.
// cihaz → { dustu, son } (yalnızca kodu gönderilmiş ya da kilitlenmiş son istek)
async function smsBasvurular(): Promise<Map<string, { dustu: boolean; son: number | null }>> {
  const m = new Map<string, { dustu: boolean; son: number | null }>();
  const { data } = await db.from("sms_dogrulama").select("id, cihaz, kod_ozet, gonderildi_at, son, deneme").eq("amac", "kayit").is("dogrulandi_at", null).order("id");
  for (const t of data ?? []) m.set(t.cihaz, { dustu: smsDustu(t), son: t.kod_ozet ? smsSonu(t) : null });
  return m;
}
const basvuruDustu = (x: any, m: Map<string, { dustu: boolean }>) => x?.durum === "bekliyor" && x?.dogrulama === "sms" && !!m.get(x.cihaz)?.dustu;
async function smsBekleyenSay(rol?: string) {
  let q = db.from("sms_dogrulama").select("id", { count: "exact", head: true }).is("dogrulandi_at", null).is("kod_ozet", null)
    .gte("created_at", new Date(Date.now() - 7 * 864e5).toISOString());
  if (rol !== "baskan") q = q.eq("yalniz_baskan", false); // YK Başkanının özel davetleri muhasebede görünmez
  const { count } = await q;
  if (!count) return 0;
  // Sahipsiz istek varsa silinir ve yeniden sayılır (tuş boşuna yanmasın)
  return await sahipsizSmsSil() ? smsBekleyenSay(rol) : count;
}
// Ortağın ekranında gösterilecek durum
const smsDurumu = (t: any) => !t ? "yok" : t.suresi_doldu ? "suresi_doldu" : t.deneme >= SMS_DENEME ? "kilitli" : t.kod_ozet ? "gonderildi" : "istendi";

// ---------- Bilgisayardan kullanım ----------
// Uygulama telefon içindir. Bilgisayardan yalnızca YK Başkanı, muhasebe ve TG Başkanı (2026-12-03), YK Başkanının verdiği kendilerine özel linkle girer.
// "tgbaskan" bir rol değil: TG Başkanı rolü "uye", unvanı "TG Başkanı" olan kişidir
type PcRol = "baskan" | "muhasebe" | "tgbaskan";
const BILGISAYAR_ROLLERI: PcRol[] = ["baskan", "muhasebe", "tgbaskan"];
const PC_ADI: Record<PcRol, string> = { baskan: "YK Başkanı", muhasebe: "muhasebe", tgbaskan: "TG Başkanı" };
async function bilgisayarAnahtari(r: PcRol, yenile = false): Promise<string> {
  const ad = `bilgisayar_${r}`;
  if (!yenile) {
    const { data } = await db.from("ayarlar").select("deger").eq("ad", ad).maybeSingle();
    if (data?.deger) return data.deger;
  }
  const yeni = gucluKod("pc");
  const { error } = await db.from("ayarlar").upsert({ ad, deger: yeni });
  if (error) throw error;
  return yeni;
}
// Linkteki anahtar kimin için: "baskan" | "muhasebe" | "tgbaskan" | null
async function bilgisayarRolu(anahtar: unknown): Promise<PcRol | null> {
  const k = temiz(anahtar, 60).toLowerCase();
  if (!k) return null;
  for (const r of BILGISAYAR_ROLLERI) {
    const { data } = await db.from("ayarlar").select("deger").eq("ad", `bilgisayar_${r}`).maybeSingle();
    if (data?.deger && esitMi(k, String(data.deger).toLowerCase())) return r;
  }
  return null;
}
async function bilgisayarKontrol(g: any, ip: string) {
  await denemeKontrol("pc-" + ip, ip);
  const rol = await bilgisayarRolu(g.pc);
  if (!rol) { await denemeHata("pc-" + ip, ip); throw new Hata("Bu bilgisayar linki geçersiz ya da yenilenmiş. YK Başkanından yeni link isteyin.", 403); }
  return { rol };
}

// ---------- Kişisel link (2026-12-14) ----------
// YK, TG, DK üyesi, animatör, restoran yetkilisi: linkteki bağlantı kodu yalnız "giriş kodu iste" talebini açar.
// Talep yalnız YK Başkanına düşer; YK Başkanı tek kullanımlık 6 haneli kodu kişinin telefonuna SMS ile gönderir.
async function kisiselGiris(g: any, ip: string) {
  const cihaz = cihazAl(g.cihaz);
  await denemeKontrol(cihaz, ip);
  const link = temiz(g.link, 20).toUpperCase().replace(/[^A-Z0-9]/g, "");
  const { data: t } = link.length >= 6 ? await db.from("tg_uyeleri").select("id, ad, unvan, rol, telefon").eq("link", link).maybeSingle() : { data: null };
  if (!t) { await denemeHata(cihaz, ip); throw new Hata("Bu bağlantı kodu geçersiz. YK Başkanından yeni link isteyin.", 404); }
  await denemeTemizle(cihaz);
  const { data: var_ } = await db.from("uyeler").select("*").eq("cihaz", cihaz).maybeSingle();
  if (var_?.durum === "cikarildi") throw new Hata("Bu telefonun gruba erişimi YK Başkanı tarafından kaldırıldı.", 403);
  const { data: cikan } = await db.from("uyeler").select("cihaz").eq("ad", t.ad).eq("rol", t.rol).eq("durum", "cikarildi").limit(1);
  if (cikan?.length) throw new Hata("Bu hesabın erişimi YK Başkanı tarafından kaldırıldı.", 403);
  const ayni = var_ && var_.durum === "onayli" && var_.ad === t.ad && var_.rol === t.rol;
  const anahtar = var_?.anahtar ?? anahtarUret();
  if (!ayni) {
    const { error } = await db.from("uyeler").upsert({
      cihaz, anahtar, ad: t.ad, rol: t.rol, unvan: t.unvan, durum: "bekliyor", ortak_no: null, onay_at: null, cihaz_turu: cihazTuru(g) ?? var_?.cihaz_turu ?? null,
      son_gorulme: new Date().toISOString(), dogrulama: "sms",
    });
    if (error) throw error;
    await db.from("abonelikler").update({ rol: t.rol }).eq("cihaz", cihaz);
    // Bekleyen geçerli talep varsa YK Başkanına yeniden haber verilmez
    const s = await smsTalebi(cihaz);
    if (!s || s.suresi_doldu || s.deneme >= SMS_DENEME || s.tg_id !== t.id) {
      await smsTalepAc({ cihaz, ad: t.ad, ortak_no: null, telefon: t.telefon ?? "", eslesti: !!t.telefon, tg_id: t.id, unvan: t.unvan }, "kayit", true);
    }
  }
  return { rol: t.rol, durum: ayni ? "onayli" : "bekliyor", anahtar, ad: t.ad, unvan: t.unvan, vapid: VAPID_PUBLIC || null, sms: !ayni || undefined, sms_baskan: !ayni || undefined,
    baskan_tel: ayni ? undefined : await baskanTelefonu() };
}

// ---------- Davet linkinin iPhone ana ekran uygulamasına taşınması (2026-12-14) ----------
// Link Safari'de açılınca aynı internet bağlantısı (IP özeti) için 2 saat not edilir; ana ekrandaki simge açılınca bulunur.
// Link tek başına giriş sağlamaz: kişisel linkte YK Başkanının SMS kodu, ortakta muhasebenin SMS kodu gerekir.
const DAVET_ACILIS_SAAT = 2;
async function davetAcildi(g: any, ip: string) {
  const tur = g.tur === "ortak" ? "ortak" : "kisisel";
  let link: string | null = null;
  if (tur === "kisisel") {
    link = temiz(g.link, 20).toUpperCase().replace(/[^A-Z0-9]/g, "");
    const { data: t } = link.length >= 6 ? await db.from("tg_uyeleri").select("id").eq("link", link).maybeSingle() : { data: null };
    if (!t) return { tamam: false };
  }
  const ip_ozet = await anahtarOzeti("davetip:" + ip);
  await db.from("davet_acilis").delete().lt("created_at", new Date(Date.now() - DAVET_ACILIS_SAAT * 3600e3).toISOString());
  await db.from("davet_acilis").insert({ ip_ozet, tur, link });
  return { tamam: true };
}
async function davetBul(ip: string) {
  const { data } = await db.from("davet_acilis").select("tur, link").eq("ip_ozet", await anahtarOzeti("davetip:" + ip))
    .gte("created_at", new Date(Date.now() - DAVET_ACILIS_SAAT * 3600e3).toISOString()).order("created_at", { ascending: false }).limit(1);
  const d = data?.[0];
  return d ? { tur: d.tur, link: d.link ?? undefined } : { tur: null };
}

// YK Başkanının adı "Ad SOYAD (YK Başkanı)" diye kayıtlıdır; karşılaştırmalarda ve başka listelerde yalın hâli kullanılır
const BASKAN_EKI = /\s*\(YK Başkanı\)\s*$/i;
const yalinAd = (a: unknown) => String(a ?? "").replace(BASKAN_EKI, "").trim();
// Adaylardan ilk gerçek ad (yalnız "Yönetim Kurulu Başkanı" yazılmışsa ad sayılmaz)
function baskanAdi(adaylar: unknown[]): string | null {
  const ad = adaylar.map(yalinAd).find((x) => x && !/ba[sş]kan/i.test(x));
  if (!ad) return null;
  const p = ad.split(/\s+/); if (p.length > 1) p.push(p.pop()!.toLocaleUpperCase("tr"));
  return p.join(" ") + " (YK Başkanı)";
}

// ---------- Gruba katılma ----------
// 2026-12-14 (YK Başkanı kararı): herkesin tek girişi olur; aynı kişi (aynı ad, rol ve ortak no) yeni bir cihazdan
// girip onaylanınca eski girişleri kapanır. Bilgisayarı da kullanan YK Başkanı, muhasebe ve TG Başkanı en çok
// 1 telefon + 1 bilgisayar (toplam 2) girişte kalır: yeni giriş, aynı türdeki eski girişi kapatır.
const cokGirisli = (u: any) => u.rol === "baskan" || u.rol === "muhasebe" || /^TG Başkan/i.test(String(u.unvan ?? ""));
const cihazTuru = (g: any) => g?.masaustu === true ? "pc" : g?.masaustu === false ? "mobil" : null;
async function tekGiris(cihaz: string) {
  if (testCihaz(cihaz)) return;
  const { data: u } = await db.from("uyeler").select("cihaz, ad, rol, unvan, ortak_no, durum, cihaz_turu").eq("cihaz", cihaz).maybeSingle();
  if (!u || u.durum !== "onayli") return;
  let q = db.from("uyeler").select("cihaz, ad, cihaz_turu, son_gorulme").eq("rol", u.rol).neq("cihaz", cihaz).neq("durum", "cikarildi");
  q = u.ortak_no == null ? q.is("ortak_no", null) : q.eq("ortak_no", u.ortak_no);
  const { data: l } = await q;
  // Türkçe harf farkı aynı sayılır: "Oral" ile "Öral" aynı kişidir (2026-12-18, YK Başkanı isteği)
  const kucuk = (x: unknown) => String(x ?? "").trim().replace(/\s+/g, " ").toLocaleLowerCase("tr").replace(/[çğıöşüâîû]/g, (h) => ({ ç: "c", ğ: "g", ı: "i", ö: "o", ş: "s", ü: "u", â: "a", î: "i", û: "u" } as Record<string, string>)[h]);
  // YK Başkanı tektir: adının yazılışı farklı olsa da aynı kişidir
  let digerleri = (l ?? []).filter((x: any) => !testCihaz(x.cihaz) && (u.rol === "baskan" || kucuk(x.ad) === kucuk(u.ad)));
  if (cokGirisli(u)) {
    if (!u.cihaz_turu) return; // cihazın türü bilinmeden hiçbir giriş kapatılmaz
    const yeni = (a: any, b: any) => String(b.son_gorulme ?? "").localeCompare(String(a.son_gorulme ?? ""));
    // Öbür türden en son kullanılan giriş kalır; türü henüz bilinmeyenlerden en yenisi de o yerine sayılabilir (yanlışlıkla bilgisayar kapanmasın)
    const obur = digerleri.filter((x: any) => x.cihaz_turu && x.cihaz_turu !== u.cihaz_turu).sort(yeni)[0]
      ?? digerleri.filter((x: any) => !x.cihaz_turu).sort(yeni)[0];
    digerleri = digerleri.filter((x: any) => x !== obur);
  }
  const ec = digerleri.map((x: any) => x.cihaz);
  if (ec.length) { await db.from("abonelikler").delete().in("cihaz", ec); await db.from("uyeler").delete().in("cihaz", ec); }
}

async function giris(g: any, ip: string) {
  let rol: Rol | null = null;
  const cihaz = cihazAl(g.cihaz);
  await denemeKontrol(cihaz, ip);
  let ad = temiz(g.ad, 80);
  // "Ortak 12" + kendi şifresi: TG üyesi olarak katılır (onay kuralı aynı)
  const m = ad.match(/^ortak\s*-?\s*(\d{1,4})$/i);
  const sifre = temiz(g.kod, 60);
  // Eski "Ortak N + şifre" girişi kapandı: ortaklar artık YK Başkanının gönderdiği davet koduyla kayıt olur
  if (m) throw new Hata("Ortak girişi artık şifreyle yapılmıyor. Ortak kaydı ekranında, yönetimin size gönderdiği davet koduyla kayıt olun.", 401);
  // TG Başkanı, TG üyeleri ve YK üyeleri: kişiye özel kod; ad, unvan ve görev listeden gelir, onay beklemez
  let tg: { ad: string; unvan: string; rol: Rol } | null = null;
  if (!rol && sifre) {
    const { data: t } = await db.from("tg_uyeleri").select("ad, unvan, rol").eq("kod", sifre.toUpperCase().replace(/[\s-]+/g, "")).maybeSingle();
    if (t) { tg = t; rol = t.rol; ad = t.ad; }
    // 2026-12-14 (YK Başkanı kararı): telefondan kişisel kodla giriş kapandı; kişisel link + YK Başkanının SMS kodu ile girilir
    if (t && t.rol !== "baskan" && g.masaustu !== true) {
      throw new Hata("Telefondan giriş artık YK Başkanının size gönderdiği kişisel linkle yapılıyor. Linke dokunun; giriş kodu SMS ile gelir. Link elinizde yoksa YK Başkanından isteyin.", 403);
    }
  }
  if (!rol) {
    rol = await rolBul(g.kod);
    // 2026-12-14 (YK Başkanı isteği): telefondan görev koduyla giriş kapandı; YK Başkanı dışındakiler özel davet linki + SMS koduyla girer
    if (rol && rol !== "baskan" && g.masaustu !== true) {
      throw new Hata("Telefondan giriş artık YK Başkanının size gönderdiği özel davet linkiyle yapılıyor. Linke dokunun, YK Başkanından giriş kodu isteyin. Link elinizde yoksa YK Başkanından isteyin.", 403);
    }
  }
  if (!rol) { await denemeHata(cihaz, ip); throw new Hata("Kullanıcı adı ya da şifre / kod hatalı.", 401); }
  // Bilgisayardan giriş: yalnızca linkin sahibi (YK Başkanı, muhasebe ya da TG Başkanı) kendi koduyla girer
  if (g.masaustu === true) {
    const linkRol = await bilgisayarRolu(g.bilgisayar);
    if (!linkRol) throw new Hata(g.bilgisayar
      ? "Bu bilgisayardaki link eski: bilgisayar linki sonradan yenilenmiş. Telefonunuzdan Üyeler ve Ayarlar → Davet ve Ayarlar → Bilgisayar linkleri'ndeki güncel linki bu bilgisayarda açın, sonra yeniden giriş yapın."
      : "Bilgisayardan yalnızca YK Başkanı, muhasebe ve TG Başkanı, kendilerine gönderilen linkle girebilir. Lütfen telefonunuzdan kullanın.", 403);
    const uyar = linkRol === "tgbaskan" ? !!tg && /^TG Ba/i.test(tg.unvan || "") : linkRol === rol;
    if (!uyar) throw new Hata(`Bu bilgisayar linki yalnızca ${PC_ADI[linkRol]} içindir.`, 403);
  }
  await denemeTemizle(cihaz);
  if (!ad) throw new Hata("Ad ve cihaz bilgisi gerekli.");
  // YK Başkanı tektir: her cihazında aynı adla görünür, "Ad SOYAD (YK Başkanı)" (2026-12-16, YK Başkanı isteği)
  if (rol === "baskan") {
    const { data: ob } = await db.from("uyeler").select("ad").eq("rol", "baskan").eq("durum", "onayli").neq("cihaz", cihaz);
    ad = baskanAdi([...(ob ?? []).map((x: any) => x.ad), ad]) ?? ad;
  }

  const { data: var_ } = await db.from("uyeler").select("*").eq("cihaz", cihaz).maybeSingle();
  if (var_?.durum === "cikarildi") throw new Hata("Bu telefonun gruba erişimi YK Başkanı tarafından kaldırıldı.", 403);

  // Kişiye özel hesap (Ortak N ya da kişisel kod): aynı kişinin başka bir yerden (tarayıcı,
  // ana ekran uygulaması, eski telefon) yaptığı eski girişler tek kayda indirilir.
  // Önceden onaylanmışsa yeniden onay beklemez.
  const kisisel = !!(m && rol === "uye" && ad.startsWith("Ortak ")) || !!tg;
  let eskiOnayli: string | null = null;
  if (kisisel) {
    const { data: eskiler } = await db.from("uyeler").select("cihaz, durum, onay_at").eq("ad", ad).eq("rol", rol).neq("cihaz", cihaz);
    if ((eskiler ?? []).some((e: any) => e.durum === "cikarildi")) {
      throw new Hata("Bu hesabın erişimi YK Başkanı tarafından kaldırıldı.", 403);
    }
    eskiOnayli = (eskiler ?? []).find((e: any) => e.durum === "onayli")?.onay_at ?? null;
    // TG Başkanının telefon + bilgisayar girişi tekGiris'te ayıklanır
    const eskiCihazlar = cokGirisli({ rol, unvan: tg?.unvan }) ? [] : (eskiler ?? []).map((e: any) => e.cihaz);
    if (eskiCihazlar.length) {
      await db.from("abonelikler").delete().in("cihaz", eskiCihazlar);
      await db.from("uyeler").delete().in("cihaz", eskiCihazlar);
    }
  }

  // Başkan kodu kendiliğinden onaylıdır; diğerleri (ya da rolü değişen telefon) onay bekler.
  const durum = rol === "baskan" || tg || eskiOnayli ? "onayli" : var_ && var_.rol === rol ? var_.durum : "bekliyor";
  const anahtar = var_?.anahtar ?? anahtarUret();
  const { error } = await db.from("uyeler").upsert({
    cihaz, anahtar, ad, rol, durum, unvan: tg?.unvan ?? null, cihaz_turu: cihazTuru(g) ?? var_?.cihaz_turu ?? null,
    onay_at: durum === "onayli" ? var_?.onay_at ?? eskiOnayli ?? new Date().toISOString() : null,
    son_gorulme: new Date().toISOString(),
  });
  if (error) throw error;
  await db.from("abonelikler").update({ rol }).eq("cihaz", cihaz);
  if (durum === "onayli") await tekGiris(cihaz);

  if (durum === "bekliyor" && !testCihaz(cihaz)) {
    await bildir(["baskan"], "Onay bekleyen üye", `${ad} (${ROL_ADI[rol]}) gruba katılmak istiyor.`, { sayfa: "uyeler" });
  }
  // Şahsi koduyla ilk kez giren (TG / YK üyesi, restoran yetkilisi…) YK Başkanına bildirilir; yeniden girişler ve YK Başkanı hariç
  if (durum === "onayli" && rol !== "baskan" && var_?.durum !== "onayli" && !eskiOnayli && !testCihaz(cihaz)) {
    await katildiBildir(ad, tg?.unvan ?? ROL_ADI[rol]);
  }
  return { rol, durum, anahtar, ad, unvan: tg?.unvan ?? null, vapid: VAPID_PUBLIC || null };
}

// Programa yeni katılan (onay beklemeden giren) YK Başkanına bildirilir; toplam kişi sayısıyla
async function katildiBildir(ad: string, kim: string) {
  // Güvenlik raporu md. 9: deneme telefonları sunucu sırrı önekle tanınır
  let sq = db.from("uyeler").select("cihaz", { count: "exact", head: true }).eq("durum", "onayli");
  if (TEST_ONEK.length >= 12) sq = sq.not("cihaz", "like", `${TEST_ONEK}%`);
  const { count } = await sq;
  await bildir(["baskan"], "✅ Programa yeni katılım", `${ad} (${kim}) SPORKENT ASİSTAN'a katıldı. Toplam ${count ?? "?"} kişi.`, { sayfa: "uyeler" });
}

const adNorm = (s: string) => String(s ?? "").toLocaleUpperCase("tr").replace(/\s+/g, " ").trim();
const telNorm = (t: string) => String(t ?? "").replace(/\D/g, "").slice(-10);

// KVKK: resmi ortak listesinde ad ve telefonlar okunabilir değil, gizli anahtarlı özet (HMAC-SHA256)
// olarak durur. Karşılaştırma için başvurudaki bilgi de aynı anahtarla özetlenir (yedekleme/rehber_yukle.py ile aynı).
const REHBER_ANAHTARI = Deno.env.get("REHBER_ANAHTARI") ?? "";
let rehberAnahtar: CryptoKey | null = null;
async function rehberOzeti(metin: string) {
  if (!REHBER_ANAHTARI) throw new Error("REHBER_ANAHTARI tanımlı değil");
  rehberAnahtar ??= await crypto.subtle.importKey("raw", new TextEncoder().encode(REHBER_ANAHTARI), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const imza = await crypto.subtle.sign("HMAC", rehberAnahtar, new TextEncoder().encode(metin));
  return [...new Uint8Array(imza)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
// Türkçe harf farkı (ğ/g, ı/i, ş/s, ç/c, ö/o, ü/u) ad uyuşmazlığı sayılmaz (2026-12-16, YK Başkanı kararı).
// Listede yalnız özet olduğu için yazılan her kelimenin harf seçenekleri özetlenip listedeki kelimelerde aranır;
// bulunan kelimelerle kurulan adın tamamı yine listedeki ad özetiyle birebir aynı olmalıdır.
const HARF_ESI: Record<string, string> = { "Ç": "C", "C": "Ç", "Ğ": "G", "G": "Ğ", "İ": "I", "I": "İ", "Ö": "O", "O": "Ö", "Ş": "S", "S": "Ş", "Ü": "U", "U": "Ü" };
async function adUyuyorMu(r: any, ad: string) {
  const n = adNorm(String(ad ?? "").normalize("NFC"));
  if (!n) return false;
  if (r.ad_ozet === await rehberOzeti(n)) return true;
  const listede = new Set<string>(r.kelime_ozetleri ?? []), bulunan: string[] = [];
  const kelimeler = n.split(" ");
  if (!listede.size || kelimeler.length > 6) return false;
  for (const k of kelimeler) {
    let secenek = [""];
    for (const h of k) {
      const es = secenek.length < 1024 ? HARF_ESI[h] : undefined;
      secenek = es ? secenek.flatMap((s) => [s + h, s + es]) : secenek.map((s) => s + h);
    }
    const ozetler = await Promise.all(secenek.map(rehberOzeti)), i = ozetler.findIndex((o) => listede.has(o));
    if (i < 0) return false;
    bulunan.push(secenek[i]);
  }
  return r.ad_ozet === await rehberOzeti(bulunan.join(" "));
}
// Başvurunun listeyle karşılaştırılması: telefon listedekilerden biri mi, ad listedekiyle aynı mı
async function listeyleKarsilastir(r: any, ad: string, telefon: string) {
  if (!r) return { listede: false, uyuyor: false, ad_uyuyor: false };
  const tel = telNorm(telefon);
  return {
    listede: true,
    uyuyor: tel.length >= 7 && r.tel_ozetleri.includes(await rehberOzeti(tel)),
    ad_uyuyor: await adUyuyorMu(r, ad),
  };
}

// ---------- Ortak muavinleri ----------
// Muhasebe İletişim Programı'nın her ortak için çıkardığı faiz dökümü. Yükleme: muhasebe ve YK Başkanı (bilgisayardan, kodla).
// Görme: YK Başkanı, YK ve muhasebe hepsini; ortak yalnızca kendisininkini (adı, numarası ve telefonu resmi listeyle eşleşirse).
const MUAVIN_YUKLEYEN: Rol[] = ["baskan", "muhasebe"];
const MUAVIN_GOREN: Rol[] = ["baskan", "yonetim", "muhasebe"];
const muavinYakinMi = (u: any) => /Yakını/.test(u?.unvan ?? "");
// Ortağın kendisi mi, bilgileri resmi listeyle birebir örtüşüyor mu
async function muavinHakki(u: any): Promise<{ hak: boolean; neden?: string; dogrulama?: boolean }> {
  if (u.rol !== "uye" || !u.ortak_no) return { hak: false, neden: "Muavini yalnızca ortağın kendisi görür." };
  if (muavinYakinMi(u)) return { hak: false, neden: "Muavini yalnızca ortağın kendisi görür; ortak yakınları göremez." };
  const { data: r } = await db.from("ortak_rehberi").select("ad_ozet, tel_ozetleri, kelime_ozetleri").eq("no", u.ortak_no).maybeSingle();
  const e = await listeyleKarsilastir(r, u.ad, u.telefon ?? "");
  if (!e.uyuyor || !e.ad_uyuyor) return { hak: false, neden: "Adınız, ortak numaranız ve telefonunuz kooperatif kayıtlarıyla birebir örtüşmediği için hesap özetinizi buradan gösteremiyoruz. Lütfen muhasebeyle görüşün." };
  if (!u.sms_dogrulandi_at) return { hak: false, dogrulama: true, neden: "Hesap özetinizi görmek için telefonunuzun bir kez doğrulanması gerekiyor." };
  return { hak: true };
}
// Hesap Özeti'ni görebileceği ortak numaraları.
// - Ortak: kendi numarası (adı, numarası ve telefonu resmi listeyle örtüşmeli); yakınlar göremez.
// - YK Başkanı, YK, TG ve Denetim Kurulu üyesi: yalnız YK Başkanının Kişisel Kodlar'da onayladığı numaralar.
//   Ada göre tahmin yok (güvenlik raporu md. 2): aynı isimli başka bir ortağın dökümü asla gösterilmez.
async function hesapNolari(u: any): Promise<{ nolar: number[]; neden?: string; dogrulama?: boolean }> {
  if (u.rol === "uye" && u.ortak_no) {
    const h = await muavinHakki(u);
    return h.hak ? { nolar: [u.ortak_no] } : { nolar: [], neden: h.neden, dogrulama: h.dogrulama };
  }
  if (!(tgGibi(u) || u.rol === "baskan" || u.rol === "yonetim")) return { nolar: [] };
  const { data: k } = await db.from("tg_uyeleri").select("hesap_nolari").eq("ad", yalinAd(u.ad)).maybeSingle();
  if (Array.isArray(k?.hesap_nolari) && k.hesap_nolari.length) return { nolar: [...k.hesap_nolari].sort((a: number, b: number) => a - b) };
  return { nolar: [], neden: "Ortak numaranız henüz tanımlanmamış. YK Başkanından Kişisel Kodlar bölümünde eklemesini isteyin." };
}
// Bilgisayardan yükleme kodu: 30 dakika geçerli; hatalı denemeler kodla girişteki gibi sınırlanır
async function muavinKodu(g: any, ip: string) {
  const kod = temiz(g.kod, 40).toLowerCase().replace(/\s+/g, "");
  await denemeKontrol("muavin-" + ip, ip);
  const { data: k } = kod ? await db.from("muavin_kodlari").select("*").eq("kod", kod).maybeSingle() : { data: null };
  if (!k || k.kullanildi || Date.parse(k.son) < Date.now()) {
    if (!k) await denemeHata("muavin-" + ip, ip);
    throw new Hata(k?.kullanildi ? "Bu kodla yükleme yapıldı. Yeni yükleme için telefondan yeni kod alın." : "Kod geçersiz ya da süresi doldu. Telefondan yeni kod alın.", 401);
  }
  return k;
}
const sayiMi = (v: unknown) => (v === null || v === undefined || v === "" ? null : Number.isFinite(Number(v)) ? Number(v) : null);
const metinMi = (v: unknown, n = 300) => temiz(v, n);
// Bilgisayarda okunan dökümü denetler; yalnızca beklenen alanlar ve boyutlar saklanır
function muavinTemizle(x: any) {
  const hesap = metinMi(x?.hesap, 20);
  const m = hesap.match(/^131\.\d{2}\.(\d{1,4})$/);
  if (!m) throw new Hata(`Geçersiz hesap kodu: ${hesap || "(boş)"}`);
  const no = Number(m[1]);
  if (!Number.isInteger(no) || no < 1 || no > 9999) throw new Hata(`Geçersiz ortak numarası: ${hesap}`);
  const satirlar = (Array.isArray(x.satirlar) ? x.satirlar : []).slice(0, 800).map((r: any) => ({
    tarih: metinMi(r.tarih, 12), aciklama: metinMi(r.aciklama, 300), borc: sayiMi(r.borc), faiz: sayiMi(r.faiz),
    odeme: sayiMi(r.odeme), bakiye: sayiMi(r.bakiye), not: metinMi(r.not, 300) }));
  const kalemler = (Array.isArray(x.kalemler) ? x.kalemler : []).slice(0, 800).map((r: any) => ({
    tarih: metinMi(r.tarih, 12), kalem: metinMi(r.kalem, 300), tutar: sayiMi(r.tutar), faizli: metinMi(r.faizli, 10),
    faiz_baslangic: metinMi(r.faiz_baslangic, 12), faizli_gun: sayiMi(r.faizli_gun), isletilen_faiz: sayiMi(r.isletilen_faiz),
    odenmemis_anapara: sayiMi(r.odenmemis_anapara) }));
  const t = x.toplam ?? {};
  return { ortak_no: no, veri: {
    hesap, ad: metinMi(x.ad, 120),
    bilgi: { hesap_tarihi: metinMi(x.bilgi?.hesap_tarihi, 12), faiz_orani: metinMi(x.bilgi?.faiz_orani, 10), mahsup: metinMi(x.bilgi?.mahsup, 80) },
    satirlar, kalemler,
    toplam: { borc: sayiMi(t.borc), faiz: sayiMi(t.faiz), odeme: sayiMi(t.odeme), bakiye: sayiMi(t.bakiye),
      odenmemis_anapara: sayiMi(t.odenmemis_anapara), odenmemis_faiz: sayiMi(t.odenmemis_faiz) },
  } };
}
async function muavinKlasoruSil() {
  // muavin/<yükleme>/<dosya>.pdf: eski yüklemelerin PDF'leri
  const { data: klasorler } = await db.storage.from(BUCKET).list("muavin", { limit: 1000 });
  for (const k of klasorler ?? []) {
    for (;;) {
      const { data: d } = await db.storage.from(BUCKET).list(`muavin/${k.name}`, { limit: 1000 });
      if (!d?.length) break;
      await db.storage.from(BUCKET).remove(d.map((x: any) => `muavin/${k.name}/${x.name}`));
      if (d.length < 1000) break;
    }
  }
}
const muavinOzet = (m: any) => ({ ortak_no: m.ortak_no, ad: m.ad, hesap_tarihi: m.bilgi?.hesap_tarihi ?? "", toplam: m.toplam ?? {} });
// PDF bir kez üretilir, yükleme değişene kadar aynısı verilir; adres 10 dakika geçerlidir
// PDF düzeni değişince sürüm artar: eski düzendeki PDF silinip yenisi üretilir
const MUAVIN_PDF_SURUM = "v3";
async function muavinPdfAdresi(m: any) {
  if (m.pdf_yol && m.pdf_yol.includes(`/${MUAVIN_PDF_SURUM}-`)) {
    const { data } = await db.storage.from(BUCKET).createSignedUrl(m.pdf_yol, 600);
    if (data?.signedUrl) return data.signedUrl;
  }
  if (m.pdf_yol) await db.storage.from(BUCKET).remove([m.pdf_yol]).catch(() => {});
  const logo = await fetch("https://sporkentisletmekooperatifi.github.io/logo-yatay.png").then((r) => r.ok ? r.arrayBuffer() : null).catch(() => null);
  const simdi = new Date(Date.now() + 3 * 3600e3), iki = (n: number) => String(n).padStart(2, "0");
  const uretim = `${iki(simdi.getUTCDate())}.${iki(simdi.getUTCMonth() + 1)}.${simdi.getUTCFullYear()} ${iki(simdi.getUTCHours())}:${iki(simdi.getUTCMinutes())}`;
  const bayt = await muavinPdf({ PDFDocument, rgb, fontkit, fontNormal: ROBOTO_NORMAL(), fontKalin: ROBOTO_KALIN(), logo: logo ? new Uint8Array(logo) : null }, m, uretim);
  const yol = `muavin/${m.yukleme_id}/${MUAVIN_PDF_SURUM}-${m.ortak_no}-${crypto.randomUUID()}.pdf`;
  const { error } = await db.storage.from(BUCKET).upload(yol, bayt, { contentType: "application/pdf", upsert: false });
  if (error) throw error;
  await db.from("muavinler").update({ pdf_yol: yol }).eq("ortak_no", m.ortak_no).eq("yukleme_id", m.yukleme_id);
  const { data } = await db.storage.from(BUCKET).createSignedUrl(yol, 600);
  if (!data?.signedUrl) throw new Hata("PDF hazırlanamadı, tekrar deneyin.", 500);
  return data.signedUrl;
}
// Ortak listesi: YK Başkanı Ayarlar › Ortak bilgileri'nden kooperatifin ortak Excel'ini seçer. Telefonda yalnızca ortak no, ad, soyad
// ve telefonlar okunur (TC, doğum tarihi, adres, e-posta okunmaz, gönderilmez); burada gizli anahtarlı özete çevrilir, okunabilir
// hali saklanmaz (yedekleme/rehber_yukle.py ile aynı kurallar). Yanlış dosyayla liste silinmesin diye mevcut sayının %95'inden azı kabul edilmez.
async function rehberGuncelle(ortaklar: unknown, kim = "", dosya = "") {
  const liste = (Array.isArray(ortaklar) ? ortaklar : []).slice(0, 5000);
  const satirlar = new Map<number, any>();
  for (const x of liste as any[]) {
    const no = Number(x?.no);
    if (!Number.isInteger(no) || no < 1 || no > 9999) continue;
    const ad = adNorm(temiz(x.ad, 120));
    if (!ad) continue;
    const teller: string[] = [];
    for (const t of (Array.isArray(x.teller) ? x.teller : []).slice(0, 6)) {
      const n = telNorm(String(t ?? ""));
      if (n.length >= 7) { const o = await rehberOzeti(n); if (!teller.includes(o)) teller.push(o); }
    }
    const kelimeler = [...new Set(await Promise.all(ad.split(" ").filter(Boolean).map(rehberOzeti)))];
    satirlar.set(no, { no, ad_ozet: await rehberOzeti(ad), tel_ozetleri: teller, kelime_ozetleri: kelimeler });
  }
  const { count: onceki } = await db.from("ortak_rehberi").select("no", { count: "exact", head: true });
  if (satirlar.size < 50 || satirlar.size < Math.floor((onceki ?? 0) * 0.95))
    throw new Hata(`Ortak listesi eksik görünüyor (${satirlar.size} ortak; şu an ${onceki ?? 0}). Yanlış dosya seçilmiş olabilir; liste değiştirilmedi.`);
  const yeni = [...satirlar.values()];
  for (let i = 0; i < yeni.length; i += 200) {
    const { error } = await db.from("ortak_rehberi").upsert(yeni.slice(i, i + 200));
    if (error) throw error;
  }
  const { data: eski } = await db.from("ortak_rehberi").select("no");
  const silinecek = (eski ?? []).map((x: any) => x.no).filter((n: number) => !satirlar.has(n));
  if (silinecek.length) await db.from("ortak_rehberi").delete().in("no", silinecek);
  // 2026-12-15 (YK Başkanı kararı): okunur telefon listesi sunucuda tutulmaz; yalnız YK Başkanının ve muhasebenin cihazında durur
  await db.from("ayarlar").delete().in("ad", ["ortak_telefonlari", "ortak_telefon_alan"]);
  const bilgi = { adet: yeni.length, cikan: silinecek.length, zaman: new Date().toISOString(), kim, dosya: temiz(dosya, 120) };
  await db.from("ayarlar").upsert({ ad: "ortak_listesi_bilgi", deger: JSON.stringify(bilgi) });
  return bilgi;
}
// Sporkent Muhasebe bağlantısı: kalıcı anahtarın SHA-256 özeti saklanır
const anahtarOzeti = async (a: string) => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(a))), (x) => x.toString(16).padStart(2, "0")).join("");
async function muavinBilgisayari(g: any, ip: string) {
  const a = temiz(g.bilgisayar, 120);
  await denemeKontrol("muavinb-" + ip, ip);
  const { data: b } = a.length >= 30 ? await db.from("muavin_bilgisayarlar").select("*").eq("anahtar_ozet", await anahtarOzeti(a)).maybeSingle() : { data: null };
  if (!b) {
    await denemeHata("muavinb-" + ip, ip);
    throw new Hata("Bu bilgisayarın Sporkent Asistan bağlantısı kaldırılmış. Telefondan yeni kod alıp yeniden bağlayın.", 401);
  }
  return b;
}
const muavinMevcut = async () => {
  const { data: m } = await db.from("muavinler").select("bilgi, yuklendi_at, yukleyen").limit(1).maybeSingle();
  const { count } = await db.from("muavinler").select("ortak_no", { count: "exact", head: true });
  return m ? { adet: count ?? 0, hesap_tarihi: m.bilgi?.hesap_tarihi ?? "", yuklendi_at: m.yuklendi_at, yukleyen: m.yukleyen } : null;
};
// Bilgisayardaki yükleme sayfası (oturum yok, telefondan alınan kodla) ya da bağlı Sporkent Muhasebe (kalıcı anahtarla)
async function muavinYukleme(g: any, ip: string) {
  if (g.eylem === "muavin_bagla") {
    // Telefondaki 30 dakikalık kod bir kez girilir; bilgisayara kalıcı anahtar verilir
    const k0 = await muavinKodu(g, ip);
    const { data: kilit } = await db.from("muavin_kodlari").update({ kullanildi: true }).eq("kod", k0.kod).eq("kullanildi", false).select("kod");
    if (!kilit?.length) throw new Hata("Bu kod kullanıldı. Telefondan yeni kod alın.", 401);
    const anahtar = Array.from(crypto.getRandomValues(new Uint8Array(32)), (x) => x.toString(16).padStart(2, "0")).join("");
    const ad = temiz(g.ad, 60) || "Sporkent Muhasebe";
    const { error } = await db.from("muavin_bilgisayarlar").insert({ anahtar_ozet: await anahtarOzeti(anahtar), ad, baglayan: k0.ad ?? null });
    if (error) throw error;
    await bildir(["baskan"], "💻 Sporkent Muhasebe bağlandı", `${k0.ad ?? ""} bir bilgisayarı hesap özeti göndermek için bağladı. İstemezseniz Üyeler ve Davet › Sporkent Muhasebe Programını Bağlama Linki'nden kaldırabilirsiniz.`, { sayfa: "muavinler" }).catch(() => {});
    return { anahtar, ad: k0.ad, mevcut: await muavinMevcut() };
  }
  let k: any;
  if (g.bilgisayar) {
    const b = await muavinBilgisayari(g, ip);
    if (g.eylem === "muavin_baslat") {
      if (b.yukleme_id) await db.from("muavin_yukleme").delete().eq("yukleme_id", b.yukleme_id);
      const yid = crypto.randomUUID();
      await db.from("muavin_bilgisayarlar").update({ yukleme_id: yid, son_kullanim: new Date().toISOString() }).eq("id", b.id);
      return { mevcut: await muavinMevcut() };
    }
    if (!b.yukleme_id) throw new Hata("Gönderim başlatılmadı; tuşa yeniden basın.");
    k = { ad: b.baglayan || b.ad, yukleme_id: b.yukleme_id, bilgisayar: b };
  } else {
    // Hesap özetleri yalnızca bağlı Sporkent Muhasebe programından gönderilir; tarayıcıdaki yükleme sayfası kapalı (2026-12-21)
    if (g.eylem !== "muavin_kod_kontrol") throw new Hata("Hesap özetleri yalnızca muhasebe bilgisayarındaki Sporkent Muhasebe programından gönderilir.", 403);
    k = await muavinKodu(g, ip);
  }
  if (g.eylem === "muavin_kod_kontrol") {
    const { data: m } = await db.from("muavinler").select("bilgi, yuklendi_at, yukleyen").limit(1).maybeSingle();
    const { count } = await db.from("muavinler").select("ortak_no", { count: "exact", head: true });
    return { ad: k.ad, son: k.son, mevcut: m ? { adet: count ?? 0, hesap_tarihi: m.bilgi?.hesap_tarihi ?? "", yuklendi_at: m.yuklendi_at, yukleyen: m.yukleyen } : null };
  }
  if (g.eylem === "muavin_parca") {
    const liste = (Array.isArray(g.kayitlar) ? g.kayitlar : []).slice(0, 60).map(muavinTemizle);
    if (!liste.length) throw new Hata("Gönderilecek döküm yok.");
    const { error } = await db.from("muavin_yukleme").upsert(liste.map((x) => ({ yukleme_id: k.yukleme_id, ...x })));
    if (error) throw error;
    return { tamam: liste.length };
  }
  if (g.eylem === "muavin_tamamla") {
    const { count } = await db.from("muavin_yukleme").select("ortak_no", { count: "exact", head: true }).eq("yukleme_id", k.yukleme_id);
    if (!count || count !== Number(g.adet)) throw new Hata(`Yükleme eksik kaldı (${count ?? 0} / ${Number(g.adet) || 0}). Önceki muavin değiştirilmedi; tekrar deneyin.`);
    // Kod (ya da bilgisayarın o anki gönderimi) tek kullanımlık: aynı anda iki tamamlama olmasın
    const { data: kilit } = k.bilgisayar
      ? await db.from("muavin_bilgisayarlar").update({ yukleme_id: null }).eq("id", k.bilgisayar.id).eq("yukleme_id", k.yukleme_id).select("id")
      : await db.from("muavin_kodlari").update({ kullanildi: true }).eq("kod", k.kod).eq("kullanildi", false).select("kod");
    if (!kilit?.length) throw new Hata("Bu yükleme zaten tamamlandı.");
    const { data: n, error } = await db.rpc("muavin_degistir", { p_yukleme: k.yukleme_id, p_yukleyen: k.ad ?? null });
    if (error) throw error;
    await muavinKlasoruSil().catch(() => {});
    await db.from("muavin_kodlari").delete().lt("son", new Date().toISOString());
    let bildirilen = 0;
    if (g.bildir) {
      // Yalnızca muavinini görebilecek ortaklara (yakınlar ve bilgileri örtüşmeyenler hariç); tutar yazılmaz
      const { data: ortaklar } = await db.from("uyeler").select("cihaz, ad, rol, unvan, ortak_no, telefon").eq("rol", "uye").eq("durum", "onayli").not("ortak_no", "is", null);
      const cihazlar: string[] = [];
      // Telefonunu henüz SMS ile doğrulamamış ortağa da haber gider (bildirimde kişisel veri yok; açarken doğrulanır)
      for (const o of ortaklar ?? []) { if (testCihaz(o.cihaz)) continue; const h = await muavinHakki(o); if (h.hak || h.dogrulama) cihazlar.push(o.cihaz); }
      const r = await bildir({ cihazlar }, "📒 Hesap özetiniz güncellendi", "Hesap dökümünüze ana sayfadaki Hesap Özeti tuşundan bakabilirsiniz.", { sayfa: "muavin" });
      bildirilen = r.basarili ?? 0;
    }
    await bildir(MUAVIN_GOREN, "📒 Hesap özetleri güncellendi", `${n} ortağın hesap özeti ${k.bilgisayar ? "Sporkent Muhasebe'den gönderildi" : "yüklendi"}.`, { sayfa: "muavinler" }).catch(() => {});
    return { adet: n, bildirilen };
  }
  throw new Hata("Bilinmeyen işlem.");
}

// ---------- Devriye ----------
const DEVRIYE_ISARETLEYEN: Rol[] = ["mudur", "sef"];
const DEVRIYE_SAKLAMA_GUN = 365;
const trSaati = () => { const d = new Date(Date.now() + 3 * 3600e3); return d.getUTCHours() + d.getUTCMinutes() / 60; };
// İki konum arası mesafe (metre)
function mesafeM(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const R = 6371000, r = (x: number) => (x * Math.PI) / 180;
  const dLat = r(b.lat - a.lat), dLng = r(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(dLng / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.sqrt(h)));
}
// ---------- Devriye izi: "Devriyeyi Başlat" ile "Devriyeyi Bitir" arası konum ----------
const IZ_DOGRULUK_M = 30;     // bundan kötü doğruluktaki nokta kaydedilmez
const IZ_KOPUK_SN = 90;       // iki nokta arası bundan uzunsa çizgi kopuk çizilir, mesafeye katılmaz
const IZ_SESSIZ_DK = 30;      // bu kadar süre nokta gelmeyen açık devriye kendiliğinden kapanır
const IZ_IZLEYEN: Rol[] = ["baskan", "yonetim"];
const saatMetni = (t: string | number | Date) => new Date(t).toLocaleTimeString("tr-TR", { timeZone: "Europe/Istanbul", hour: "2-digit", minute: "2-digit" });
// Mesai saatleri ayarlanabilir (ayarlar: devriye_mesai = "08:00-18:00")
async function mesaiAraligi() {
  const { data } = await db.from("ayarlar").select("deger").eq("ad", "devriye_mesai").maybeSingle();
  const m = String(data?.deger ?? "").match(/^(\d{2}):(\d{2})-(\d{2}):(\d{2})$/);
  const [a, b, c, d] = m ? m.slice(1).map(Number) : [8, 0, 18, 0];
  const iki = (x: number) => String(x).padStart(2, "0");
  return { bas: a + b / 60, bit: c + d / 60, metin: `${iki(a)}:${iki(b)}–${iki(c)}:${iki(d)}`, ham: `${iki(a)}:${iki(b)}-${iki(c)}:${iki(d)}` };
}
const mesaiIcinde = (m: { bas: number; bit: number }) => { const h = trSaati(); return h >= m.bas && h < m.bit; };
// Site sınırı: YK Başkanının çizdiği çokgen (ayarlar: devriye_sinir = [[enlem, boylam], ...]).
// Konum sınırın içindeyse ya da kenara 30 m'den yakınsa kaydedilir (telefon konumu kenarda sapabilir).
const SINIR_PAYI_M = 30;
type Sinir = number[][];
async function siteSiniri(): Promise<Sinir | null> {
  const { data } = await db.from("ayarlar").select("deger").eq("ad", "devriye_sinir").maybeSingle();
  try { const x = JSON.parse(String(data?.deger ?? "")); return Array.isArray(x) && x.length >= 3 ? x : null; } catch { return null; }
}
function sinirIcinde(sn: Sinir, lat: number, lng: number) {
  let ic = false;
  for (let i = 0, j = sn.length - 1; i < sn.length; j = i++) {
    const [yi, xi] = sn[i], [yj, xj] = sn[j];
    if ((yi > lat) !== (yj > lat) && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) ic = !ic;
  }
  return ic;
}
function sinirKenari(sn: Sinir, lat: number, lng: number) {
  const kx = 111320 * Math.cos((lat * Math.PI) / 180), ky = 110540;
  let en = Infinity;
  for (let i = 0; i < sn.length; i++) {
    const a = sn[i], b = sn[(i + 1) % sn.length];
    const ax = (a[1] - lng) * kx, ay = (a[0] - lat) * ky, dx = (b[1] - a[1]) * kx, dy = (b[0] - a[0]) * ky, L2 = dx * dx + dy * dy;
    const t = L2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / L2)) : 0;
    en = Math.min(en, Math.hypot(ax + t * dx, ay + t * dy));
  }
  return en;
}
const alanda = (sn: Sinir | null, lat: number, lng: number) => !sn || sinirIcinde(sn, lat, lng) || sinirKenari(sn, lat, lng) <= SINIR_PAYI_M;
async function turIzleri(ids: number[]) {
  const tum: any[] = [];
  for (let i = 0; ; i += 1000) {
    const { data, error } = await db.from("devriye_izleri").select("tur_id, zaman, lat, lng, kopuk").in("tur_id", ids).order("zaman").range(i, i + 999);
    if (error) throw error;
    tum.push(...(data ?? [])); if (!data || data.length < 1000) break;
  }
  return tum;
}
function izMesafe(iz: { zaman: string; lat: number; lng: number; kopuk: boolean }[]) {
  let m = 0;
  for (let i = 1; i < iz.length; i++) {
    if (iz[i].kopuk || Date.parse(iz[i].zaman) - Date.parse(iz[i - 1].zaman) > IZ_KOPUK_SN * 1000) continue;
    m += mesafeM(iz[i - 1], iz[i]);
  }
  return Math.round(m);
}
// Devriyede konumun neden alınamadığı (telefon bildirir); hiç nokta yoksa "0 km" yerine bu yazılır
const KONUM_SORUN: Record<string, string> = {
  izin: "telefonda konum izni kapalı", yaklasik: "telefonda tam (kesin) konum kapalı", zayif: "konum sinyali zayıf",
  kapali: "telefon konum vermedi", sinir: "site sınırının dışında",
};
async function konumSorunYaz(tur: any, sorun: unknown) {
  if (!Object.hasOwn(KONUM_SORUN, String(sorun ?? ""))) return;
  tur.konum_sorun = String(sorun);
  const { error } = await db.from("devriye_turlari").update({ konum_sorun: tur.konum_sorun }).eq("id", tur.id);
  if (error) throw error;
}
const konumYokMetni = (sorun?: string | null) => `konum alınamadı${sorun && KONUM_SORUN[sorun] ? ` (${KONUM_SORUN[sorun]})` : ""}`;
// Devriyeyi kapatır, mesafeyi hesaplar ve YK Başkanına bildirir
async function turKapat(tur: any, neden: string, bitisIstenen?: number, kesinti?: number) {
  const iz = await turIzleri([tur.id]);
  const basla = Date.parse(tur.basla), simdi = Date.now();
  const sonNokta = iz.length ? Date.parse(iz[iz.length - 1].zaman) : basla;
  let bitis = neden === "kullanici" ? (Number.isFinite(bitisIstenen) ? Math.min(simdi, Math.max(basla, Number(bitisIstenen))) : simdi) : Math.max(basla, sonNokta);
  if (neden === "mesai" && Number.isFinite(bitisIstenen)) bitis = Math.min(simdi, Math.max(basla, Number(bitisIstenen)));
  const guncel = {
    bitis: new Date(bitis).toISOString(), bitis_nedeni: neden, mesafe_m: izMesafe(iz), nokta_sayisi: iz.length,
    kesinti_sn: Math.max(tur.kesinti_sn ?? 0, Math.min(86400, Math.round(Number(kesinti) || 0))),
  };
  const { data, error } = await db.from("devriye_turlari").update(guncel).eq("id", tur.id).is("bitis", null).select().maybeSingle();
  if (error) throw error;
  if (!data) return (await db.from("devriye_turlari").select("*").eq("id", tur.id).maybeSingle()).data; // başkası kapatmış
  if (!testCihaz(String(tur.cihaz))) {
    const dk = Math.max(1, Math.round((bitis - basla) / 60000));
    const ek = neden === "kullanici" ? "" : neden === "mesai" ? " (mesai bitince kendiliğinden durdu)" : " (uzun süre konum gelmediği için kendiliğinden kapandı)";
    await bildir(["baskan"], "🚶 Devriye tamamlandı",
      `${tur.ad}: ${saatMetni(basla)} – ${saatMetni(bitis)} · ${guncel.nokta_sayisi ? `${dk} dk · ${(guncel.mesafe_m / 1000).toFixed(1).replace(".", ",")} km` : `⚠ ${konumYokMetni(tur.konum_sorun)}`}${ek}`,
      { sayfa: "gorevler" }).catch(() => {});
  }
  return data;
}
// Unutulan devriyeler: gün değiştiyse, mesai bittiyse ya da uzun süre nokta gelmediyse kapanır
async function acikTurlariKapat() {
  const { data } = await db.from("devriye_turlari").select("*").is("bitis", null);
  if (!data?.length) return;
  const bugun = sonGun(new Date(), 0), m = await mesaiAraligi(), simdi = Date.now();
  for (const t of data) {
    const { data: son } = await db.from("devriye_izleri").select("zaman").eq("tur_id", t.id).order("zaman", { ascending: false }).limit(1).maybeSingle();
    const sonAn = son ? Date.parse(son.zaman) : Date.parse(t.basla);
    if (t.gun !== bugun || !mesaiIcinde(m)) await turKapat(t, "mesai");
    else if (simdi - sonAn > IZ_SESSIZ_DK * 60000) await turKapat(t, "otomatik");
  }
}

// Günlük devriye ekranı: devriye izleri
async function devriyeVerisi(istenen: string, u: { cihaz: string; rol: Rol }) {
  const bugun = sonGun(new Date(), 0);
  const gun = /^\d{4}-\d{2}-\d{2}$/.test(istenen) && istenen <= bugun ? istenen : bugun;
  const izleyen = IZ_IZLEYEN.includes(u.rol), yapan = DEVRIYE_ISARETLEYEN.includes(u.rol);
  await acikTurlariKapat().catch(() => {});
  let q = db.from("devriye_turlari").select("id, cihaz, ad, rol, basla, bitis, bitis_nedeni, mesafe_m, nokta_sayisi, kesinti_sn, cihaz_turu, ekran, konum_sorun").eq("gun", gun).order("basla");
  if (!izleyen) q = q.eq("cihaz", u.cihaz); // müdür ve şef yalnızca kendi devriyesini görür
  const { data: turlar, error: e2 } = (izleyen || yapan) ? await q : { data: [], error: null };
  if (e2) throw e2;
  const izler = turlar?.length ? await turIzleri(turlar.map((t: any) => t.id)) : [];
  const m = await mesaiAraligi();
  const { data: kisiler } = izleyen ? await db.from("uyeler").select("ad, rol").in("rol", DEVRIYE_ISARETLEYEN).eq("durum", "onayli").order("rol").order("ad") : { data: [] };
  return {
    gun, bugun, sinir: await siteSiniri(),
    turlar: (turlar ?? []).map(({ cihaz: c, ...t }: any) => ({
      ...t, benim: c === u.cihaz,
      iz: izler.filter((x: any) => x.tur_id === t.id).map((x: any) => [Date.parse(x.zaman), x.lat, x.lng, x.kopuk ? 1 : 0]),
    })),
    kisiler: [...new Map((kisiler ?? []).map((k: any) => [k.ad, k])).values()],
    mesai: { metin: m.metin, ham: m.ham, bas: m.bas, bit: m.bit }, mesaide: mesaiIcinde(m),
    isaretleyebilir: yapan && gun === bugun, izleyen,
    mesaiAyarlar: u.rol === "baskan",
  };
}

// ---------- Davet kodu ----------
const DAVET_GUN = 14, DAVET_DENEME = 5;
const davetOzeti = (no: number, kod: string) => rehberOzeti(`davet:${no}:${kod}`);
async function davetKoduUret(no: number, olusturan: string) {
  const sayi = crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000;
  const kod = String(sayi).padStart(6, "0");
  // Aynı ortağa önceden verilmiş, kullanılmamış kodlar geçersiz olur: geçerli olan yalnızca son kod
  await db.from("davet_kodlari").update({ son_tarih: new Date().toISOString() }).eq("ortak_no", no).is("kullanildi_at", null);
  const { error } = await db.from("davet_kodlari").insert({
    ortak_no: no, kod_ozet: await davetOzeti(no, kod), olusturan,
    son_tarih: new Date(Date.now() + DAVET_GUN * 864e5).toISOString(),
  });
  if (error) throw error;
  return kod;
}
// Kodu doğrular; doğruysa kaydın kimliğini döndürür (kayıt başarılı olunca "kullanıldı" işaretlenir)
async function davetKoduDogrula(no: number, kod: string) {
  if (!kod) throw new Hata("Size gönderilen davet mesajındaki 6 haneli kodu yazın.");
  const { data: d } = await db.from("davet_kodlari").select("id, kod_ozet, deneme")
    .eq("ortak_no", no).is("kullanildi_at", null).gt("son_tarih", new Date().toISOString())
    .order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (!d || d.deneme >= DAVET_DENEME) {
    throw new Hata("Bu ortak numarası için geçerli bir davet kodu yok. Kooperatif yönetiminden davet isteyin.", 403);
  }
  const { data: hak } = await db.from("davet_kodlari").update({ deneme: d.deneme + 1 }).eq("id", d.id).eq("deneme", d.deneme).select("id");
  if (!hak?.length) throw new Hata("Lütfen birkaç saniye sonra tekrar deneyin.", 409);
  if (!/^\d{6}$/.test(kod) || !esitMi(d.kod_ozet, await davetOzeti(no, kod))) {
    const kalan = DAVET_DENEME - d.deneme - 1;
    throw new Hata(kalan > 0 ? `Davet kodu hatalı. Size gönderilen mesajdaki 6 haneli kodu yazın (${kalan} deneme hakkınız kaldı).`
      : "Davet kodu çok kez hatalı yazıldı ve geçersiz oldu. Kooperatif yönetiminden yeni davet isteyin.", 403);
  }
  return d.id as number;
}

// ---------- YK Başkanına özel davet (2026-12-06, kullanıcı isteği) ----------
// 8 karakterli kod (karışan harfler yok). Link: ?bd=KOD. iPhone'da ana ekran uygulaması linki göremediği için kod mesajda da yazar.
const BDAVET_GUN = 14, BDAVET_HARF = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const bDavetNorm = (k: unknown) => String(k ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 12);
const bDavetOzeti = (kod: string) => rehberOzeti(`bdavet:${kod}`);
// Geçerli özel davet (kullanılmamış ya da aynı telefonun kullandığı, süresi geçmemiş, iptal edilmemiş)
async function bDavetBul(kodHam: unknown, cihaz: string) {
  const kod = bDavetNorm(kodHam); if (kod.length !== 8) return null;
  const { data } = await db.from("baskan_davetleri").select("*").eq("kod_ozet", await bDavetOzeti(kod)).maybeSingle();
  if (!data || data.iptal_at || Date.parse(data.son_tarih) < Date.now()) return null;
  if (data.kullanildi_at && data.kullanan_cihaz !== cihaz) return null;
  return data;
}
// Telefonu YK Başkanının geçerli bir özel davetindeki telefonla aynı olan kişi (kod yazmasa da)
async function bDavetTelefonla(telefon: string, cihaz: string) {
  // Kullanılmış davet de aynı telefonla yeniden kullanılabilir (iPhone'da tarayıcı ve ana ekran ayrı cihaz sayılır);
  // giriş kodunu yine YK Başkanı o telefona gönderir
  const { data } = await db.from("baskan_davetleri").select("*").eq("telefon", telefon).is("iptal_at", null)
    .gt("son_tarih", new Date().toISOString()).order("created_at", { ascending: false });
  return (data ?? []).find((d: any) => !d.kullanildi_at || d.kullanan_cihaz === cihaz) ?? (data ?? [])[0] ?? null;
}

// Ortak kaydı: şifre ve davet kodu yok. Ad soyad, ortaklık numarası ve cep telefonu; telefon kooperatif kayıtlarıyla
// eşleşirse hemen girer, eşleşmezse YK Başkanı onaylayınca girer. (Davet kodu yazılırsa yine geçerlidir.)
// Türkiye numarası: 0532 123 45 67 biçiminde saklanır; yurt dışı numarası (+49 …) olduğu gibi
function telefonCoz(g: unknown): string {
  const ham = temiz(g, 30);
  let tel = ham.replace(/\D/g, "");
  if (tel.startsWith("90") && tel.length === 12) tel = tel.slice(2);
  else if (tel.startsWith("0") && tel.length === 11) tel = tel.slice(1);
  if (/^[2-5]\d{9}$/.test(tel)) return `0${tel.slice(0, 3)} ${tel.slice(3, 6)} ${tel.slice(6, 8)} ${tel.slice(8)}`;
  if (/^(\+|00)/.test(ham) && tel.replace(/^00/, "").length >= 9 && tel.length <= 15) return "+" + tel.replace(/^00/, "");
  throw new Hata("Cep telefonu numaranızı doğru yazın (örn. 0532 123 45 67; yurt dışı ise +49 … ile).");
}

// YK Başkanının özel davetiyle gelen, ortak olmayan kişi: ortak numarası yoktur, ortak yakınının gördüğünü görür.
// Giriş kodunu yalnız YK Başkanı gönderir (muhasebe görmez).
const DAVETLI_UNVAN = "Davetli (Ortak Yakını)";
// Davetin görevi → uygulamadaki rol ve unvan
const DAVET_GOREV: Record<string, { rol: Rol; unvan: string; ad: string }> = {
  davetli: { rol: "uye", unvan: DAVETLI_UNVAN, ad: "davetliniz" },
  restoran: { rol: "restoran", unvan: "Restoran Yetkilisi", ad: "Restoran Yetkilisi" },
  animator: { rol: "animator", unvan: "Animatör", ad: "Animatör" },
};
// Kişiye özel link görevleri → tg_uyeleri rol ve unvanı
const KISISEL_GOREV: Record<string, { rol: string; unvan: string }> = {
  yk: { rol: "yonetim", unvan: "YK Üyesi" },
  tg: { rol: "uye", unvan: "TG Üyesi" },
  dk: { rol: "uye", unvan: "Denetim Kurulu Üyesi" },
  animator: { rol: "animator", unvan: "Animatör" },
  restoran: { rol: "restoran", unvan: "Restoran Yetkilisi" },
  mudur: { rol: "mudur", unvan: "Müdür" },
  sef: { rol: "sef", unvan: "Şef" },
  muhasebe: { rol: "muhasebe", unvan: "Muhasebe" },
  davetli: { rol: "uye", unvan: DAVETLI_UNVAN },
};
// Özel davetle gelen kişinin giriş kodu istemek için SMS atacağı YK Başkanı telefonu (Yönetim Kurulu kartlarından)
async function baskanTelefonu(): Promise<string | null> {
  const { data } = await db.from("yk_iletisim").select("gorev, telefon").eq("grup", "yk").not("telefon", "is", null).order("sira");
  const b = (data ?? []).find((x: any) => /^(YK |Yönetim Kurulu )?Başkan(ı)?$/i.test(String(x.gorev ?? "").trim())) ?? null;
  return b?.telefon ?? null;
}
async function davetliKayit(g: any, telDavet: any = null) {
  // Yanlışlıkla "ortağın yakını" formunu dolduran davetlinin kendi adı yakin_ad'dadır
  const yakinForm = g.yakin === true || g.yakin === "true";
  const ad = temiz(yakinForm && g.yakin_ad ? g.yakin_ad : g.ad_soyad, 80).replace(/\s+/g, " ").replace(/\s*\(yakını\)$/i, "").trim();
  const cihaz = cihazAl(g.cihaz);
  if (ad.split(" ").length < 2) throw new Hata("Adınızı ve soyadınızı birlikte yazın.");
  if (!cihaz) throw new Hata("Cihaz bilgisi gerekli.");
  const telefon = telefonCoz(g.telefon);
  const ozelDavet = telDavet ?? (g.baskan_davet ? await bDavetBul(g.baskan_davet, cihaz) : null) ?? await bDavetTelefonla(telefon, cihaz);
  if (!ozelDavet) throw new Hata("Özel davetiniz bulunamadı ya da süresi dolmuş. YK Başkanının davet ettiği telefon numarasını yazın ya da YK Başkanından yeni davet isteyin.", 403);
  const gv = DAVET_GOREV[ozelDavet.gorev] ?? DAVET_GOREV.davetli;
  const { data: kodlular } = await db.from("tg_uyeleri").select("ad, unvan");
  const kodlu = gv.rol === "uye" ? (kodlular ?? []).find((t: any) => adNorm(t.ad) === adNorm(ad)) : null;
  if (kodlu) throw new Hata(`${kodlu.unvan} olarak YK Başkanının size gönderdiği özel davet linkiyle girmelisiniz. Link elinizde yoksa YK Başkanından isteyin.`, 403);
  const { data: var_ } = await db.from("uyeler").select("*").eq("cihaz", cihaz).maybeSingle();
  const ayni = var_ && var_.durum === "onayli" && var_.rol === gv.rol && !var_.ortak_no && var_.unvan === gv.unvan && var_.ad === ad && var_.telefon === telefon;
  if (!ayni) {
    const { count } = await db.from("uyeler").select("cihaz", { count: "exact", head: true }).eq("durum", "onayli");
    if ((count ?? 0) >= MAKS_UYE) throw new Hata("Grup dolu. YK Başkanıyla görüşün.", 403);
  }
  const durum = ayni ? "onayli" : "bekliyor";
  const anahtar = var_?.anahtar ?? anahtarUret();
  const { error } = await db.from("uyeler").upsert({
    cihaz, anahtar, ad, rol: gv.rol, durum, unvan: gv.unvan, ortak_no: null, telefon, ortak_adi: null,
    onay_at: ayni ? var_.onay_at : null, son_gorulme: new Date().toISOString(),
    davetli_at: var_?.davetli_at ?? new Date().toISOString(), dogrulama: ayni ? null : "sms",
  });
  if (error) throw error;
  await db.from("abonelikler").update({ rol: gv.rol }).eq("cihaz", cihaz);
  if (!ayni) {
    const t = await smsTalebi(cihaz);
    if (!t || t.suresi_doldu || t.deneme >= SMS_DENEME || t.ortak_no || !t.yalniz_baskan || t.telefon !== telefon) await smsTalepAc({ cihaz, ad, ortak_no: null, telefon, eslesti: true, gorev: gv.ad }, "kayit", true);
  }
  if (!ozelDavet.kullanildi_at) await db.from("baskan_davetleri").update({ kullanildi_at: new Date().toISOString(), kullanan_cihaz: cihaz, kullanan_ad: ad }).eq("id", ozelDavet.id);
  return { rol: gv.rol, durum, anahtar, ad, unvan: gv.unvan, vapid: VAPID_PUBLIC || null, sms: !ayni || undefined, sms_baskan: !ayni || undefined };
}

async function ortakKayit(g: any) {
  if (g.davetli === true || g.davetli === "true") return await davetliKayit(g);
  // Hangi formu doldurursa doldursun: telefonu YK Başkanının özel davetindeki telefonsa özel davet yoluna gider
  {
    let tlf = ""; try { tlf = telefonCoz(g.telefon); } catch { /* aşağıda hata verilir */ }
    let c = ""; try { c = cihazAl(g.cihaz); } catch { /* aşağıda hata verilir */ }
    const td = tlf && c ? await bDavetTelefonla(tlf, c) : null;
    if (td) return await davetliKayit(g, td);
  }
  // Ortağın yakını (eşi, çocuğu, damadı, misafiri…): kendi adını, ortağın adını ve numarasını, kendi telefonunu yazar.
  // Uygulamada kendi adıyla görünür; ortağın adı ortak_adi'da saklanır (eski sürüm yalnızca ortağın adını gönderir: "Ortak Adı (yakını)")
  const yakinlik = g.yakin === true || g.yakin === "true";
  const yazilanAd = temiz(g.ad_soyad, 80).replace(/\s+/g, " ").replace(/\s*\(yakını\)$/i, "");
  const kendiAd = yakinlik ? temiz(g.yakin_ad, 80).replace(/\s+/g, " ").trim() : "";
  if (yakinlik && g.yakin_ad !== undefined && kendiAd.split(" ").length < 2) throw new Hata("Kendi adınızı ve soyadınızı birlikte yazın.");
  const ad = yakinlik ? (kendiAd || `${yazilanAd} (yakını)`) : yazilanAd;
  const no = Number(temiz(g.ortak_no, 6));
  const cihaz = cihazAl(g.cihaz);
  if (yazilanAd.split(" ").length < 2) throw new Hata(yakinlik ? "Ortağın adını ve soyadını birlikte yazın." : "Adınızı ve soyadınızı birlikte yazın.");
  if (!Number.isInteger(no) || no < 1 || no > 9999) throw new Hata(yakinlik ? "Ortağın ortaklık numarasını doğru yazın." : "Ortaklık numaranızı doğru yazın.");
  if (!cihaz) throw new Hata("Cihaz bilgisi gerekli.");
  const telefon = telefonCoz(g.telefon);

  // Kişisel kodu olan (TG/YK) kişi düz ortak olarak kayıt olamaz: kendi koduyla girmeli.
  // Yazdığı ad ya da ortak listesinde bu numaradaki ad, kişisel kod listesindeki bir adla eşleşirse engellenir.
  const { data: kodlular } = await db.from("tg_uyeleri").select("ad, unvan");
  const { data: listede } = await db.from("ortak_rehberi").select("ad_ozet, tel_ozetleri, kelime_ozetleri").eq("no", no).maybeSingle();
  // Ortağın kendisi TG/YK üyesiyse yakını yine de ortak numarasıyla katılabilir (yakında bu kontrol yapılmaz)
  let kodlu: any = yakinlik ? null : (kodlular ?? []).find((t: any) => adNorm(t.ad) === adNorm(ad));
  if (!kodlu && listede && !yakinlik) {
    for (const t of kodlular ?? []) if (await rehberOzeti(adNorm(t.ad)) === listede.ad_ozet) { kodlu = t; break; }
  }
  // YK Başkanının özel daveti: yalnız ortak kaydında geçerli; SMS kodu talebi yalnız YK Başkanına gider
  const ozelDavet = !yakinlik && g.baskan_davet ? await bDavetBul(g.baskan_davet, cihaz) : null;
  if (!yakinlik && g.baskan_davet && !ozelDavet) throw new Hata("Özel davet kodunuz geçersiz ya da süresi dolmuş. YK Başkanından yeni davet isteyin.", 403);
  if (kodlu) throw new Hata(`${kodlu.unvan} olarak YK Başkanının size gönderdiği özel davet linkiyle girmelisiniz. Link elinizde yoksa YK Başkanından isteyin.`, 403);

  const { data: var_ } = await db.from("uyeler").select("*").eq("cihaz", cihaz).maybeSingle();
  {
    // Katılım engeli: engelli ortak numarası (ortak ya da yakını) ya da engelli telefon katılamaz; zaten içeride olan etkilenmez
    const e = await katilimEngelleri();
    const icerde = var_?.durum === "onayli" && var_.ortak_no === no;
    if ((e.ortaklar[String(no)] || e.cihazlar[cihaz]) && !icerde) throw new Hata(KATILIM_ENGEL_MESAJ, 403);
  }
  // Erişimi kaldırılmış telefon da yeniden başvurabilir: kayıt baştan onay bekler.
  // Aynı telefon aynı bilgilerle yeniden kayıt olursa durumu korunur; bilgi değişirse yeniden onay bekler
  const ayni = var_ && var_.durum !== "cikarildi" && var_.rol === "uye" && var_.ortak_no === no && var_.ad === ad && var_.telefon === telefon
    && /Yakını/.test(var_.unvan ?? "") === !!yakinlik;
  // Davet kodu artık zorunlu değil: yazıldıysa doğrulanır, yazılmadıysa telefon eşleşmesine bakılır
  // Ortağa özel davet kodu kaldırıldı: ortaklar ve yakınları ortak linkiyle başvurur, ortak SMS koduyla girer
  const davetId: number | null = null;
  // Yazdığı telefon, kooperatifin ortak listesinde bu numara için kayıtlı telefonlardan biriyse (ya da geçerli davet kodu
  // yazdıysa) YK Başkanı onayı beklemeden hemen girer. Tutmazsa YK Başkanı onayına düşer.
  // YK Başkanının daha önce çıkardığı ortak numarası ve dolu grup otomatik giremez.
  const { uyuyor } = await listeyleKarsilastir(listede, yazilanAd, telefon);
  // Ortak yakını, bilgileri eşleşse de eşleşmese de hemen girmez: başvurusu parsel temsilcisine (temsilci yoksa YK Başkanına) gider
  // Ortak (telefonu eşleşse de eşleşmese de) muhasebeye düşer: muhasebe kooperatifte kayıtlı telefonuna SMS ile giriş kodu gönderir
  let otomatik = !yakinlik;
  const smsIle = !yakinlik && !(ayni && var_.durum === "onayli");
  if (otomatik && var_?.durum === "cikarildi") otomatik = false;
  if (otomatik) {
    const { count: cikan } = await db.from("uyeler").select("cihaz", { count: "exact", head: true }).eq("ortak_no", no).eq("durum", "cikarildi");
    const { count: onayliSayi } = await db.from("uyeler").select("cihaz", { count: "exact", head: true }).eq("durum", "onayli");
    if ((cikan ?? 0) > 0 || (onayliSayi ?? 0) >= MAKS_UYE) otomatik = false;
  }
  const durum = ayni && var_.durum === "onayli" ? "onayli" : smsIle && otomatik ? "bekliyor" : otomatik ? "onayli" : ayni ? var_.durum : "bekliyor";
  const smsBekler = smsIle && otomatik;
  const yeniOnay = durum === "onayli" && var_?.durum !== "onayli";
  const anahtar = var_?.anahtar ?? anahtarUret();
  const unvan = yakinlik ? `${no} No'lu Ortağın Yakını` : `${no} No'lu Ortak`;
  const { error } = await db.from("uyeler").upsert({
    cihaz, anahtar, ad, rol: "uye", durum, unvan, ortak_no: no, telefon, ortak_adi: yakinlik ? yazilanAd : null, cihaz_turu: cihazTuru(g) ?? var_?.cihaz_turu ?? null,
    onay_at: durum === "onayli" ? (yeniOnay ? new Date().toISOString() : var_.onay_at) : null, son_gorulme: new Date().toISOString(),
    davetli_at: davetId ? new Date().toISOString() : var_?.davetli_at ?? null,
    dogrulama: smsBekler ? "sms" : null,
  });
  if (error) throw error;
  if (davetId) await db.from("davet_kodlari").update({ kullanildi_at: new Date().toISOString(), kullanan_cihaz: cihaz }).eq("id", davetId);
  await db.from("abonelikler").update({ rol: "uye" }).eq("cihaz", cihaz);
  if (durum === "onayli") await tekGiris(cihaz);
  if (smsBekler) {
    // Aynı telefonla aynı bilgiler yeniden yazıldıysa ve kod zaten istendiyse yeni talep açılmaz
    const t = await smsTalebi(cihaz);
    if (!t || t.suresi_doldu || t.deneme >= SMS_DENEME || t.ortak_no !== no || !!t.yalniz_baskan !== !!ozelDavet) await smsTalepAc({ cihaz, ad, ortak_no: no, telefon, eslesti: uyuyor }, "kayit", !!ozelDavet);
  }
  if (ozelDavet && !ozelDavet.kullanildi_at) await db.from("baskan_davetleri").update({ kullanildi_at: new Date().toISOString(), kullanan_cihaz: cihaz, kullanan_ad: ad }).eq("id", ozelDavet.id);
  if ((durum === "bekliyor" || yeniOnay) && !testCihaz(cihaz)) {
    // Bu ortak numarasıyla zaten girmiş telefonlar uyarılır (başkası onun yerine katılmasın)
    const { data: mevcutlar } = await db.from("uyeler").select("cihaz").eq("ortak_no", no).eq("durum", "onayli").neq("cihaz", cihaz);
    for (const m of mevcutlar ?? []) {
      await bildir({ cihaz: m.cihaz }, "⚠ Numaranızla yeni katılım", yakinlik
        ? `Ortaklığınızın bir yakını ${telefon} numaralı telefondan uygulamaya ${durum === "onayli" ? "katıldı" : "katılmak istiyor"}. Tanımıyorsanız hemen kooperatif yönetimine bildirin.`
        : `${no} numaralı ortaklığınız adına başka bir telefondan uygulamaya katılındı. Siz yapmadıysanız hemen kooperatif yönetimine bildirin.`);
    }
    // Otomatik girenler YK Başkanına "katıldı" diye bildirilir.
    if (yeniOnay) await katildiBildir(ad, yakinlik ? `${no} No'lu ortağın yakını` : `${no} No'lu Ortak`);
    // Onay bekleyen yakın parsel temsilcisine (temsilci yoksa YK Başkanına), onay bekleyen ortak YK Başkanına bildirilir.
    // Onay bekleyen başvuru (ortak ya da yakını) parselin temsilcisine; temsilci yoksa YK Başkanına gider
    if (durum === "bekliyor" && !smsBekler) {
      const t = await temsilciBul(no);
      const govde = yakinlik
        ? `${ad}, ${no} No'lu ortağın (${yazilanAd}) yakını olarak katılmak istiyor (${telefon}). ${uyuyor ? "🔵 Telefonu ortağın kooperatif kayıtlarında var." : "🔴 Telefonu ortağın kooperatif kayıtlarında yok."}`
        : `${ad} (${no} No'lu Ortak, ${telefon}) katılmak istiyor. ${uyuyor ? "🔵 Bilgileri örtüşüyor." : "🔴 Telefonu kooperatif kayıtlarıyla örtüşmüyor!"}`;
      if (t && yakinlik) await temsilciyeBildir(t, yakinlik ? "👨‍👩‍👧 Onayınızı bekleyen ortak yakını" : "🏠 Onayınızı bekleyen ortak", `${govde} ⏳ 12 saat içinde karar vermezseniz başvuru YK Başkanına düşer.`, { sayfa: "yakinlar" });
      else await bildir(["baskan"], yakinlik ? "Onay bekleyen ortak yakını" : "Onay bekleyen ortak", govde, { sayfa: "uyeler" });
    }
  }
  return { rol: "uye", durum, anahtar, ad, unvan, vapid: VAPID_PUBLIC || null, sms: smsBekler || undefined, sms_baskan: smsBekler && !!ozelDavet ? true : undefined };
}

// Telefonu gizli anahtarıyla tanı
async function kimlik(g: any) {
  const cihaz = temiz(g.cihaz, 80);
  const anahtar = temiz(g.anahtar, 200);
  if (!cihaz || !anahtar) throw new Hata("Oturum bulunamadı, tekrar giriş yapın.", 401, { cikis: true });
  if (!CIHAZ_BICIM.test(cihaz)) throw new Hata("Oturum geçersiz, tekrar giriş yapın.", 401, { cikis: true });
  const { data: u } = await db.from("uyeler").select("*").eq("cihaz", cihaz).maybeSingle();
  if (!u) throw new Hata("Bu telefondaki girişiniz kapandı. Başka bir telefondan giriş yaptıysanız uygulamayı o telefonda kullanın. Bu telefonda kullanmak için yeniden giriş yapın.", 401, { cikis: true });
  if (!esitMi(String(u.anahtar), anahtar)) throw new Hata("Oturum geçersiz, tekrar giriş yapın.", 401, { cikis: true });
  { const tur = cihazTuru(g); if (tur && u.cihaz_turu !== tur) { u.cihaz_turu = tur; await db.from("uyeler").update({ cihaz_turu: tur }).eq("cihaz", cihaz); } }
  if (u.durum === "cikarildi") throw new Hata("Bu telefonun gruba erişimi YK Başkanı tarafından kaldırıldı.", 401, { cikis: true });
  // Ana sözleşme md. 22: hizmeti durdurulan ortak ve yakınları (aynı ortak no) uygulamayı kullanamaz. Oturum silinmez; engel kalkınca uygulama yeniden açılır.
  // İstisna: ortağın kendisi (yakını değil) borcunu görüp ödeyebilsin diye yalnız Hesap Özeti açık kalır.
  if (u.rol === "uye" && u.ortak_no && (await hizmetEngelliler())[String(u.ortak_no)]) {
    const hesapGorur = !muavinYakinMi(u);
    if (!(hesapGorur && HESAP_SERBEST.includes(String(g.eylem)))) throw new Hata(HIZMET_ENGEL_MESAJ, 403, { engel: true, hesap: hesapGorur });
  }
  // Son görülme dakikada bir güncellenir
  if (!u.son_gorulme || Date.now() - Date.parse(u.son_gorulme) > 60_000) {
    await db.from("uyeler").update({ son_gorulme: new Date().toISOString() }).eq("cihaz", cihaz);
  }
  return u as { cihaz: string; ad: string; rol: Rol; durum: string };
}

async function tumFotograflariSil() {
  const { data: klasorler } = await db.storage.from(BUCKET).list("", { limit: 1000 });
  for (const k of klasorler ?? []) {
    if (k.name === "aidat" || k.name === "devriye" || k.name === "temsilci" || k.name === "restoran" || k.name === "muavin" || k.name === "personel" || k.name === "ykiletisim" || k.name === "belge" || k.name === "plaka" || k.name === "yasam" || k.name === "gunsonu") continue; // aidat ve devriye fotoğrafları iş kayıtlarından ayrı, silinmez
    for (;;) {
      const { data: dosyalar } = await db.storage.from(BUCKET).list(k.name, { limit: 1000 });
      if (!dosyalar?.length) break;
      await db.storage.from(BUCKET).remove(dosyalar.map((d: any) => `${k.name}/${d.name}`));
      if (dosyalar.length < 1000) break;
    }
  }
}

// YK Başkanı gruptan çıkarılamaz; önce başkanlık devredilmeli
async function yoneticiyeDokunma(cihaz: string) {
  const { data } = await db.from("uyeler").select("rol, durum").eq("cihaz", cihaz).maybeSingle();
  if (data?.rol === "baskan" && data.durum === "onayli") {
    throw new Hata("YK Başkanı gruptan çıkarılamaz. Gerekirse önce \"YK Başkanı Değiştir\" ile devredin.", 403);
  }
}

async function islem(eylem: string, u: { cihaz: string; ad: string; rol: Rol; durum: string; program?: boolean }, g: any) {
  const rol = u.rol;
  // Deneme telefonları (cihaz TEST_ONEK ile başlar) kimseye bildirim göndermez
  const duyur: typeof bildir = (...a) => (testCihaz(u.cihaz) ? Promise.resolve({ hedef: 0, basarili: 0 }) : bildir(...a));
  const yonetici = () => { if (rol !== "baskan") throw new Hata("Bu işlemi yalnızca YK Başkanı yapabilir.", 403); };
  // Cevap yazma ve yapılma süresi: YK Başkanı ve yönetim kurulu
  const ykVeYonetici = () => { if (rol !== "baskan" && rol !== "yonetim") throw new Hata("Bu işlemi yalnızca YK Başkanı ve yönetim kurulu yapabilir.", 403); };
  // Onay bekleyen kaydı kim onaylar / reddeder: parsel temsilcisine düşmüşse yalnızca o temsilci,
  // değilse YK Başkanı ve yönetim kurulu
  const onayYetkisi = async (id: unknown) => {
    const { data: k } = await db.from("kayitlar").select("temsilci_id").eq("id", id).maybeSingle();
    if (!k) throw new Hata("Kayıt bulunamadı ya da zaten onaylanmış.");
    if (k.temsilci_id) {
      const tIds = (await temsilcilikleri(u)).map((t) => t.id);
      if (!tIds.includes(k.temsilci_id)) throw new Hata("Bu kaydı yalnızca ortağın parsel temsilcisi onaylar.", 403);
    } else if (!KAYIT_ONAYLAYAN.includes(rol)) throw new Hata("Kayıtları yalnızca YK Başkanı ve yönetim kurulu onaylar.", 403);
  };

  // Onay bekleyen telefon yalnızca durumunu sorabilir ve bildirime kaydolabilir
  if (u.durum !== "onayli" && !["durum", "abone_ol", "izin_bildir", "sms_kod_dogrula", "sms_kod_tekrar"].includes(eylem)) {
    throw new Hata("Kaydınız YK Başkanı onayını bekliyor.", 403, { bekliyor: true });
  }
  if (rol === "restoran" && !RESTORAN_ISLEMLERI.includes(eylem)) throw new Hata("Restoran yetkilisi yalnızca Restoran bölümünü kullanabilir.", 403);
  if (rol === "animator" && !ANIMATOR_ISLEMLERI.includes(eylem)) throw new Hata("Bu bölüm animatöre açık değil.", 403);
  // Restoranı yöneten: restoran yetkilisi ve YK Başkanı
  const restoranYonetir = () => { if (rol !== "restoran" && rol !== "baskan") throw new Hata("Bu işlemi yalnızca restoran yetkilisi ve YK Başkanı yapabilir.", 403); };

  switch (eylem) {
    case "durum": {
      // Onay bekleyen ortak yakınına: görüşmesi gereken parsel temsilcisinin adı, telefonu ve resmi
      let temsilci: any = null;
      if (u.durum === "bekliyor" && katilimBasvurusu(u)) {
        const t = await temsilciBul((u as any).ortak_no);
        if (t) temsilci = (await temsilciGorunumu([t]))[0];
      }
      // Kullanım raporu: uygulamayı ana ekrana ekleyen ve her açılış (durum açılışta bir kez sorulur)
      if (g.kurulu === true && !(u as any).kurulu) await db.from("uyeler").update({ kurulu: true, kurulu_at: new Date().toISOString() }).eq("cihaz", u.cihaz);
      if (g.acilis === true) await db.rpc("kullanim_say", { p_cihaz: u.cihaz, p_bolum: "acilis" });
      const smsT = u.durum === "bekliyor" && (u as any).dogrulama === "sms" ? await smsTalebi(u.cihaz) : null;
      const sms = u.durum === "bekliyor" && (u as any).dogrulama === "sms" ? smsDurumu(smsT) : undefined;
      return { rol, durum: u.durum, ad: u.ad, unvan: (u as any).unvan ?? null, temsilci, sms, sms_baskan: smsT?.yalniz_baskan ? true : undefined, kisisel: smsT?.tg_id ? true : undefined };
    }

    case "liste": {
      // Restoran yetkilisi saha kayıtlarını görmez
      if (rol === "restoran" || rol === "animator") return { kayitlar: [], rol, unvan: (u as any).unvan ?? null, yenilikler: await yenilikBul(u, rol), okunmamis: await okunmamisSay(u).catch(() => null) };
      let q = db.from("kayitlar").select("*").order("created_at", { ascending: false }).limit(300);
      if (!YONETIM_ISI_GOREN.includes(rol)) q = q.eq("gizli", false);
      if (rol === "muhasebe") q = q.eq("gizli", true); // muhasebe Saha Takip'i görmez, yalnız YK iş emirlerini
      // Onay bekleyen kaydı yazan kişi ve onaylayacak olan görür: ortağın kaydını parsel temsilcisi,
      // diğerlerini YK Başkanı ve yönetim kurulu
      const temsil = await temsilcilikleri(u);
      const tIds: number[] = temsil.map((t) => t.id);
      const tKosul = tIds.length ? `,temsilci_id.in.(${tIds.join(",")})` : "";
      q = KAYIT_ONAYLAYAN.includes(rol)
        ? q.or(`onay_durumu.eq.onayli,temsilci_id.is.null,cihaz.eq.${u.cihaz}${tKosul}`)
        : q.or(`onay_durumu.eq.onayli,cihaz.eq.${u.cihaz}${tKosul}`);
      const { data, error } = await q;
      if (error) throw error;
      // Parsel temsilcisi: ortak kendi temsilcisini görür; YK Başkanı, YK, TG, DK, müdür, şef ve muhasebe hepsini görür (temsilci de)
      // (resim yalnızca YK Başkanı ekler; diğerleri yalnızca görür)
      let parsel: any;
      if (rol === "uye" && (u as any).ortak_no) {
        const t = await temsilciBul((u as any).ortak_no);
        parsel = { ortak: true, temsilci: t ? (await temsilciGorunumu([t]))[0] : null };
      } else if (["baskan", "yonetim", "mudur", "sef", "muhasebe"].includes(rol) || tgGibi(u)) {
        const { data: hepsi } = await db.from("parsel_temsilcileri").select("*").order("id");
        parsel = { temsilciler: await temsilciGorunumu(hepsi ?? []), resimEkler: rol === "baskan" };
      }
      if (temsil.length) parsel = { ...(parsel ?? {}), temsilcilik: await temsilciGorunumu(temsil) };
      // Parsel temsilcisine: kendi parselindeki ortakların onay bekleyen yakınları
      let bekleyenYakinlar: any[] | undefined;
      if (temsil.length) bekleyenYakinlar = await yakinBasvurulari(temsil);
      const verenler = [...new Set((data ?? []).filter((k: any) => k.gizli && k.cihaz).map((k: any) => k.cihaz))];
      const { data: vr } = verenler.length ? await db.from("uyeler").select("cihaz, rol").in("cihaz", verenler) : { data: [] };
      const verenRol = new Map((vr ?? []).map((x: any) => [x.cihaz, x.rol]));
      const kayitlar = (data ?? []).map(({ cihaz: c, ...k }: any) => {
        const x: any = { ...k, benim: c === u.cihaz };
        if (k.onay_durumu === "bekliyor") x.onaylayabilir = k.temsilci_id ? tIds.includes(k.temsilci_id) : KAYIT_ONAYLAYAN.includes(rol);
        // Bu ortağın parsel temsilcisi: kayda cevap yazabilir
        if (k.temsilci_id && tIds.includes(k.temsilci_id)) x.temsilcisiyim = true;
        // Temsilci-ortak yazışmasını yalnızca ikisi ve YK Başkanı görür
        if (!x.temsilcisiyim && !x.benim && rol !== "baskan") delete x.temsilci_cevaplari;
        if (k.gizli) x.veren_rol = verenRol.get(c) ?? null;
        if (k.gizli && SURE_GORMEYEN.includes(rol)) { x.son_tarih = null; x.baslangic = null; }
        return x;
      });
      let bekleyen: number | undefined;
      if (rol === "baskan") {
        const { data: bk } = await db.from("uyeler").select("cihaz, rol, unvan, ortak_no, durum, dogrulama, created_at").eq("durum", "bekliyor");
        const ar = await temsilciAraliklari(), sb = (bk ?? []).length ? await smsBasvurular() : new Map();
        bekleyen = (bk ?? []).filter((x: any) => !temsilciOnaylar(x, ar) && !basvuruDustu(x, sb)).length;
      }
      let ykUyeler: string[] | undefined;
      if (rol === "baskan" || rol === "yonetim") {
        // YK Başkanı ve yönetim kurulu, müdür ve şefin her kaydı ne zaman gördüğünü de alır.
        // Yönetim kurulu üyelerinin ne zaman gördüğünü yalnızca YK Başkanı alır.
        const ids = kayitlar.map((k: any) => k.id);
        let gq = db.from("goruntulemeler").select("kayit_id, ad, rol, ilk_at").in("kayit_id", ids).order("ilk_at");
        if (rol !== "baskan") gq = gq.in("rol", ["mudur", "sef", "muhasebe"]);
        const { data: g } = ids.length ? await gq : { data: [] };
        for (const k of kayitlar as any[]) {
          k.gorenler = (g ?? []).filter((x: any) => x.kayit_id === k.id).map(({ kayit_id: _i, ...x }: any) => x);
        }
        if (rol === "baskan") {
          const { data: yk } = await db.from("uyeler").select("ad").eq("rol", "yonetim").eq("durum", "onayli").order("ad");
          ykUyeler = (yk ?? []).map((x: any) => x.ad);
        }
      }
      // YK iş emri cevaplarını kimin gördüğü (Yönetim Kurulu bölümündeki herkes görür)
      let cevapKisiler: any[] | undefined;
      if (YONETIM_ISI_GOREN.includes(rol)) {
        const cevapli = (kayitlar as any[]).filter((k) => k.gizli && Array.isArray(k.cevaplar) && k.cevaplar.length);
        if (cevapli.length) {
          const { data: cg } = await db.from("cevap_gorulme").select("kayit_id, sira, ad, rol, ilk_at").in("kayit_id", cevapli.map((k) => k.id)).order("ilk_at");
          for (const k of cevapli) k.cevap_gorenler = (cg ?? []).filter((x: any) => x.kayit_id === k.id).map(({ kayit_id: _i, ...x }: any) => x);
          const { data: kl } = await db.from("uyeler").select("ad, rol, cihaz").in("rol", YONETIM_ISI_GOREN).eq("durum", "onayli");
          const goruldu = new Set<string>();
          cevapKisiler = (kl ?? []).filter((x: any) => !testCihaz(String(x.cihaz)) && !goruldu.has(x.ad) && goruldu.add(x.ad))
            .map(({ ad, rol }: any) => ({ ad, rol }));
        }
      }
      const varsayilan_sure = rol === "baskan" || rol === "yonetim" ? await varsayilanSure() : undefined;
      return { kayitlar: await fotoUrlleri(rol === "muhasebe" ? (kayitlar as any[]).filter((k) => k.gizli) : kayitlar), rol, unvan: (u as any).unvan ?? null, bekleyen, ykUyeler, varsayilan_sure, cevapKisiler, parsel, bekleyenYakinlar,
        yenilikler: await yenilikBul(u, rol).catch(() => []),
        okunmamis: await okunmamisSay(u).catch(() => null),
        sms_bekleyen: SMS_GONDEREN.includes(rol) ? await smsBekleyenSay(rol) : undefined,
        mis_geciken: MIS_GOREN.includes(rol) ? await misGecikenler().catch(() => undefined) : undefined,
        hesap_ozeti: rol !== "uye" || !(u as any).ortak_no ? (await hesapNolari(u).catch(() => ({ nolar: [] }))).nolar.length > 0 : undefined,
        // Hesap Özeti tuşundaki "yeni" rakamı: son yüklemenin zamanı (telefon, en son açtığı yüklemeyle karşılaştırır)
        muavin_son: (await db.from("muavinler").select("yuklendi_at").limit(1).maybeSingle()).data?.yuklendi_at ?? null,
        // Yenilikler penceresi ilk kez kurulurken: bu kişinin daha önce açıp gördüğü kayıtlar yeniden gösterilmesin
        gordum: g.ilk ? ((await db.from("goruntulemeler").select("kayit_id, ilk_at").or(`cihaz.eq.${u.cihaz},and(ad.eq."${String(u.ad).replace(/["\\]/g, "")}",rol.eq.${rol})`)).data ?? []) : undefined };
    }

    case "yukleme_adresi": {
      // Duyuru ve restoran paylaşımında PDF de yüklenir; diğer her şey JPEG fotoğraf
      // Duyuru dosyasını yalnızca YK Başkanı yükler
      if (g.tur === "duyuru") { if (!DUYURU_YAZAN(rol)) throw new Hata("Duyuru dosyasını yalnızca YK Başkanı, YK üyeleri, müdür ve animatör yükler.", 403); }
      else if (g.tur === "temsilci" || g.tur === "ykiletisim" || g.tur === "belge") yonetici();
      else if (g.tur === "aidat") { if (rol !== "baskan") throw new Hata("Bu dosyayı yalnızca YK Başkanı yükleyebilir.", 403); }
      else if (g.tur === "restoran") restoranYonetir();
      else if (g.tur === "muhasebe") { if (!(MUHASEBE_PAYLASAN.includes(rol) && u.program) && !(rol === "baskan" && g.uzanti === "jpg")) throw new Hata("Bu dosyayı yalnızca muhasebe yükleyebilir.", 403); } // başkan: yalnızca PDF ilk sayfa görseli
      else if (g.tur === "devriye") { if (!["baskan", "mudur", "sef"].includes(rol)) throw new Hata("Bu işlem size açık değil.", 403); }
      else if (g.tur === "personel") { if (!PERSONEL_DUZENLEYEN.includes(rol)) throw new Hata("Personel fotoğrafını yalnızca YK Başkanı, muhasebe, müdür ve şef ekler.", 403); }
      else if (g.tur === "tgkarar") { if (!toplantiYonetir(u)) throw new Hata("Önceki TG kararlarını YK Başkanı ve TG Başkanı yükler.", 403); }
      else if (g.tur === "tgsohbet") { if (!toplantiGorur(u)) throw new Hata("TG Sohbetine yalnızca TG üyeleri, YK Başkanı ve YK üyeleri yazar.", 403); }
      else if (g.tur === "gunsonu") { if (!GUNSONU_YAZAN.includes(rol)) throw new Hata("Gün Sonu Raporu'na yalnızca müdür, şef ve muhasebe fotoğraf ekler.", 403); }
      else if (g.tur === "yasam") { if (rol !== "baskan") throw new Hata("Tadilat/Çöp Kurallarına yalnızca YK Başkanı görsel ekler.", 403); }
      else if (g.tur === "sokak") { if (rol !== "baskan") throw new Hata("Sokak haritasını yalnızca YK Başkanı değiştirir.", 403); }
      else if (g.tur === "kontrol") { if (!GOREV_ISARETLEYEN.includes(rol)) throw new Hata("Günlük Kontrol fotoğrafını yalnızca müdür ve şef ekler.", 403); }
      else if (g.tur !== undefined && g.tur !== null && g.tur !== "") throw new Hata("Geçersiz yükleme türü.");
      const coklu = g.tur === "restoran" || g.tur === "duyuru" || g.tur === "muhasebe" || g.tur === "tgsohbet";
      // Duyuru, Restoran ve Muhasebe: görsel (jpg), PDF ve Excel (xlsx, xls, csv); video yalnız TG Sohbeti'ne (2026-12-16)
      if ((g.tur === "duyuru" || g.tur === "restoran") && VIDEO_UZANTI.includes(g.uzanti)) throw new Hata(VIDEO_YOK);
      const videoOlur = g.tur === "tgsohbet" && VIDEO_UZANTI.includes(g.uzanti);
      // TG Sohbeti sesli mesaj (2026-12-01)
      const sesOlur = g.tur === "tgsohbet" && ["webm", "m4a", "ogg"].includes(g.uzanti);
      const uzanti = g.tur === "tgkarar" ? (["pdf", "docx", "doc"].includes(g.uzanti) ? g.uzanti : "pdf") : g.tur === "belge" ? (g.uzanti === "jpg" ? "jpg" : "pdf") : videoOlur || sesOlur ? g.uzanti : coklu && ["jpg", "pdf", "xlsx", "xls", "csv"].includes(g.uzanti) ? g.uzanti : "jpg";
      const yol = `${g.tur === "yasam" ? "yasam" : g.tur === "aidat" ? "aidat" : g.tur === "temsilci" ? "temsilci" : g.tur === "personel" ? "personel" : g.tur === "ykiletisim" ? "ykiletisim" : g.tur === "belge" ? "belge" : g.tur === "tgkarar" ? "tgkarar" : g.tur === "sokak" ? "sokak" : g.tur === "gunsonu" ? "gunsonu" : coklu ? g.tur : g.tur === "devriye" || g.tur === "kontrol" ? g.tur + "/" + sonGun(new Date(), 0) : new Date().toISOString().slice(0, 10)}/${crypto.randomUUID()}.${uzanti}`;
      const { data, error } = await db.storage.from(BUCKET).createSignedUploadUrl(yol);
      if (error) throw error;
      return { yol: data.path, adres: data.signedUrl };
    }

    case "yeni": {
      // Müdür, şef ve muhasebe Saha Takip'e kayıt girmez; yalnızca Yönetim Kurulu bölümünden iş emri verebilir.
      if (rol === "muhasebe") throw new Hata("Muhasebe Saha Takip'e kayıt giremez.", 403);
      if (["mudur", "sef"].includes(rol) && !g.gizli) throw new Hata(`${({ mudur: "Müdür", sef: "Şef", muhasebe: "Muhasebe" } as Record<string, string>)[rol]} Saha Takip'e kayıt giremez; Yönetim Kurulu bölümünden iş emri verebilir.`, 403);
      // Ortağın kaydı önce parsel temsilcisinin onayına düşer
      const temsilci = rol === "uye" && (u as any).ortak_no ? await temsilciBul((u as any).ortak_no) : null;
      // İş emrinde başlangıç ve bitiş tarihi (2026-12-30, YK Başkanı isteği): emri veren herkes seçer; boşsa varsayılan süre
      const emirMi = !!g.gizli && YONETIM_ISI_GIREN.includes(rol);
      const tarihAl = (x: unknown) => /^\d{4}-\d{2}-\d{2}$/.test(String(x ?? "")) && !Number.isNaN(Date.parse(String(x))) ? String(x) : null;
      let bas = emirMi ? tarihAl(g.baslangic) : null, bit = emirMi ? tarihAl(g.bitis) : null;
      if (bas && !bit) bit = bas;
      if (bit && !bas) bas = bit < sonGun(new Date(), 0) ? bit : sonGun(new Date(), 0);
      if (bas && bit) {
        if (bit < bas) throw new Hata("Bitiş tarihi başlangıçtan önce olamaz.");
        if (bit < sonGun(new Date(), 0)) throw new Hata("Bitiş tarihi bugünden önce olamaz.");
        if (bit > sonGun(new Date(), 730)) throw new Hata("Bitiş tarihi çok ileride. Tarihi kontrol edin.");
      }
      const kayit = {
        temsilci_id: temsilci?.id ?? null,
        bildiren: u.ad,
        cihaz: u.cihaz,
        yer: temiz(g.yer, 200),
        sorun: temiz(g.sorun),
        foto_once: temiz(g.foto, 200) || null,
        gizli: !!g.gizli && YONETIM_ISI_GIREN.includes(rol),
        // YK iş emrinde süre emri veren tarafından seçilir (1-60 gün); diğer kayıtlarda varsayılan süre
        ...(bas ? { baslangic: bas } : {}),
        son_tarih: bit ?? sonGun(new Date(), !!g.gizli && YONETIM_ISI_GIREN.includes(rol) && !SURE_GORMEYEN.includes(rol) && Number.isInteger(Number(g.sure)) && Number(g.sure) >= 1 && Number(g.sure) <= 60
          ? Number(g.sure) : await varsayilanSure()),
        onay_durumu: temsilci || !onaysizGirer(u) ? "bekliyor" : "onayli",
      };
      if (!kayit.yer || !kayit.sorun) throw new Hata("Yer ve sorun zorunlu.");
      const { data, error } = await db.from("kayitlar").insert(kayit).select().single();
      if (error) throw error;
      if (data.onay_durumu === "bekliyor" && temsilci) {
        if (!testCihaz(u.cihaz)) {
          await temsilciyeBildir(temsilci, `⏳ Onayınızı bekleyen kayıt ${data.no}`, `${u.ad} · ${kayit.yer}: ${kayit.sorun}`.slice(0, 180), { kayitId: data.id });
        }
        const { cihaz: _c, ...donen } = data;
        return { kayit: { ...donen, benim: true }, temsilci_ad: temsilci.ad };
      }
      if (data.onay_durumu === "bekliyor") {
        await duyur(KAYIT_ONAYLAYAN, `⏳ Onay bekleyen kayıt ${data.no}`, `${u.ad} · ${kayit.yer}: ${kayit.sorun}`.slice(0, 180), { kayitId: data.id });
        const { cihaz: _c, ...donen } = data;
        return { kayit: { ...donen, benim: true } };
      }
      // Yeni sorun bütün gruba, yönetim işi yalnızca yönetim, müdür ve şefe duyurulur
      await duyur(kimeBildir(data), `${data.gizli ? "🔒 Yönetim İş Emri" : "Yeni sorun"} ${data.no}`, `${kayit.yer}: ${kayit.sorun}`.slice(0, 180), { kayitId: data.id });
      const { cihaz: _c, ...donen } = data;
      return { kayit: { ...donen, benim: true } };
    }

    case "kapat": {
      if (!KAPATABILIR.includes(rol)) throw new Hata("Bu işlemi yalnızca YK Başkanı, müdür veya şef yapabilir.", 403);
      if (rol === "baskan") {
        const { data: kk } = await db.from("kayitlar").select("gizli").eq("id", g.id).maybeSingle();
        if (kk?.gizli) throw new Hata("YK iş emrini yalnızca müdür ya da şef \"Yapıldı\" olarak kapatabilir.", 403);
      }
      const { data, error } = await db.from("kayitlar").update({
        durum: "tamam",
        sonuc: temiz(g.sonuc) || null,
        foto_sonra: temiz(g.foto, 200) || null, // fotoğraf isteğe bağlı
        kapatan: u.ad,
        kapanis_at: new Date().toISOString(),
      }).eq("id", g.id).neq("durum", "tamam").eq("onay_durumu", "onayli").select().single();
      if (error) throw new Hata("Kayıt bulunamadı, onay bekliyor ya da zaten kapatılmış.");
      // Yapılan iş görenlere: fotoğraf varsa bildirimde de görünsün
      const { data: url } = data.foto_sonra
        ? await db.storage.from(BUCKET).createSignedUrl(data.foto_sonra, 60 * 60 * 24 * 7)
        : { data: null };
      await duyur(kimeBildir(data), `Yapıldı • ${data.yer}`.slice(0, 80), (data.sonuc || data.sorun || "").slice(0, 180),
        { kayitId: data.id, resim: url?.signedUrl });
      return { tamam: true };
    }

    case "sure_degistir": {
      ykVeYonetici();
      const gun = Number(g.gun);
      if (!Number.isInteger(gun) || gun < 1 || gun > 60) throw new Hata("Süre 1 ile 60 gün arasında olmalı.");
      const { data: k } = await db.from("kayitlar").select("id, created_at, durum, gizli, cihaz, bildiren").eq("id", g.id).maybeSingle();
      if (!k) throw new Hata("Kayıt bulunamadı.");
      if (k.durum === "tamam") throw new Hata("Bu iş zaten yapıldı.");
      // YK iş emrinin süresini yalnızca emri veren değiştirir (YK Başkanı ve diğer YK üyeleri değiştiremez)
      const verenRolu = k.gizli && k.cihaz ? (await db.from("uyeler").select("rol").eq("cihaz", k.cihaz).maybeSingle()).data?.rol : null;
      if (k.gizli && k.cihaz !== u.cihaz && kisiAnahtar(k.bildiren) !== kisiAnahtar(u.ad) && !["mudur", "sef", "muhasebe"].includes(verenRolu)) {
        throw new Hata(`Bu YK iş emrinin süresini yalnızca emri veren (${k.bildiren}) değiştirebilir.`, 403);
      }
      const son_tarih = sonGun(k.created_at, gun);
      const { error } = await db.from("kayitlar").update({ son_tarih }).eq("id", k.id);
      if (error) throw error;
      return { son_tarih };
    }

    // YK Başkanı Saha Takip / YK Saha Takip işinin yapılma tarihini (son gün) değiştirir (2026-12-12, kullanıcı isteği)
    case "son_tarih_degistir": {
      if (rol !== "baskan") throw new Hata("Yapılma tarihini yalnızca YK Başkanı değiştirebilir.", 403);
      const tarih = String(g.tarih ?? "");
      if (!/^\d{4}-\d{2}-\d{2}$/.test(tarih)) throw new Hata("Tarih seçin.");
      if (tarih < sonGun(new Date(), 0)) throw new Hata("Yapılma tarihi bugünden önce olamaz.");
      const { data: k } = await db.from("kayitlar").select("id, durum, baslangic").eq("id", g.id).maybeSingle();
      if (!k) throw new Hata("Kayıt bulunamadı.");
      if (k.durum === "tamam") throw new Hata("Bu iş zaten yapıldı.");
      const { error } = await db.from("kayitlar").update({ son_tarih: tarih, ...(k.baslangic && k.baslangic > tarih ? { baslangic: tarih } : {}) }).eq("id", k.id);
      if (error) throw error;
      return { son_tarih: tarih };
    }

    // Sokak Numaraları haritası (2026-12-12, kullanıcı isteği): YK Başkanı yeni harita resmi yükler; yoksa programdaki ilk harita
    case "sokak_harita": {
      const { data: a } = await db.from("ayarlar").select("deger").eq("ad", "sokak_harita").maybeSingle();
      let h: any = null; try { h = a?.deger ? JSON.parse(a.deger) : null; } catch { h = null; }
      const { data: nz } = await db.from("ayarlar").select("deger").eq("ad", "nizamiye_konum").maybeSingle();
      const nizamiye = nz?.deger || null;
      if (!h?.yol) return { harita: null, degistirir: rol === "baskan", nizamiye };
      const { data } = await db.storage.from(BUCKET).createSignedUrl(h.yol, 60 * 60 * 24 * 7);
      return { harita: data?.signedUrl ? { url: data.signedUrl, genislik: h.genislik, yukseklik: h.yukseklik, tarih: h.tarih } : null, degistirir: rol === "baskan", nizamiye };
    }
    // Nizamiye girişinin Google Maps bağlantısı (2026-12-12): YK Başkanı girer, herkes görür ve WhatsApp'tan paylaşır
    case "nizamiye_kaydet": {
      if (rol !== "baskan") throw new Hata("Nizamiye konumunu yalnızca YK Başkanı girer.", 403);
      const link = String(g.link ?? "").trim();
      if (!link) { await db.from("ayarlar").delete().eq("ad", "nizamiye_konum"); return { tamam: true }; }
      let url: URL; try { url = new URL(link); } catch { throw new Hata("Geçerli bir Google Maps bağlantısı yapıştırın."); }
      const host = url.hostname.toLowerCase();
      const googleMu = url.protocol === "https:" && (host === "maps.app.goo.gl" || host === "goo.gl" || host === "maps.google.com" || /(^|\.)google\.[a-z.]+$/.test(host));
      if (!googleMu || link.length > 500) throw new Hata("Yalnızca Google Maps bağlantısı girilebilir (https://maps.app.goo.gl/… gibi).");
      const { error } = await db.from("ayarlar").upsert({ ad: "nizamiye_konum", deger: url.toString() });
      if (error) throw error;
      return { tamam: true };
    }
    case "sokak_harita_kaydet": {
      if (rol !== "baskan") throw new Hata("Sokak haritasını yalnızca YK Başkanı değiştirir.", 403);
      const { data: a } = await db.from("ayarlar").select("deger").eq("ad", "sokak_harita").maybeSingle();
      let eski: any = null; try { eski = a?.deger ? JSON.parse(a.deger) : null; } catch { eski = null; }
      if (g.sifirla) {
        await db.from("ayarlar").delete().eq("ad", "sokak_harita");
      } else {
        const yol = String(g.yol ?? ""), gn = Number(g.genislik), yk = Number(g.yukseklik);
        if (!/^sokak\/[\w-]+\.jpg$/.test(yol)) throw new Hata("Geçersiz dosya.");
        if (!Number.isInteger(gn) || !Number.isInteger(yk) || gn < 100 || yk < 100 || gn > 12000 || yk > 12000) throw new Hata("Resim boyutu okunamadı.");
        const { error } = await db.from("ayarlar").upsert({ ad: "sokak_harita", deger: JSON.stringify({ yol, genislik: gn, yukseklik: yk, tarih: new Date().toISOString(), yukleyen: u.ad }) });
        if (error) throw error;
      }
      if (eski?.yol && eski.yol !== g.yol) await db.storage.from(BUCKET).remove([eski.yol]).catch(() => {});
      return { tamam: true };
    }

    case "yapildi_goruldu": {
      // Yapılan işi açan ya da yenilik penceresinde gören herkesin ilk görüşü (YK Başkanı "Kimler gördü?" ile bakar)
      const ids = (Array.isArray(g.ids) ? g.ids : [g.id]).map(Number).filter((x: number) => Number.isInteger(x) && x > 0).slice(0, 50);
      if (!ids.length || rol === "baskan") return { tamam: true };
      let q = db.from("kayitlar").select("id").in("id", ids).eq("durum", "tamam");
      if (!YONETIM_ISI_GOREN.includes(rol)) q = q.eq("gizli", false);
      const { data: kk } = await q;
      if (kk?.length) {
        await db.from("yapildi_gorulme").upsert(
          kk.map((k: any) => ({ kayit_id: k.id, cihaz: u.cihaz, ad: u.ad, rol, unvan: u.unvan ?? null })),
          { onConflict: "kayit_id,cihaz", ignoreDuplicates: true },
        );
      }
      return { tamam: true };
    }

    case "yapildi_gorenler": {
      // Yalnızca YK Başkanı: yapılan işi kimler gördü, kimler henüz görmedi
      yonetici();
      const id = Number(g.id);
      const { data: k } = await db.from("kayitlar").select("id, gizli, durum, kapanis_at").eq("id", id).maybeSingle();
      if (!k) throw new Hata("Kayıt bulunamadı.", 404);
      const { data: gr } = await db.from("yapildi_gorulme").select("cihaz, ad, rol, unvan, ilk_at").eq("kayit_id", id).order("ilk_at");
      let uq = db.from("uyeler").select("cihaz, ad, rol, unvan").eq("durum", "onayli").neq("rol", "baskan");
      if (k.gizli) uq = uq.in("rol", YONETIM_ISI_GOREN);
      const { data: uy } = await uq;
      const goren = new Set((gr ?? []).map((x: any) => x.cihaz));
      return {
        gorenler: (gr ?? []).map(({ cihaz: _c, ...x }: any) => x),
        gormeyenler: (uy ?? []).filter((x: any) => !goren.has(x.cihaz)).map(({ cihaz: _c, ...x }: any) => x)
          .sort((a: any, b: any) => String(a.ad).localeCompare(String(b.ad), "tr")),
        kapanis_at: k.kapanis_at,
      };
    }

    case "goruldu": {
      // Müdür, şef, muhasebe ve yönetim kurulunun ilk açışı saklanır; sonraki açışlar ilk zamanı değiştirmez
      if (!["mudur", "sef", "yonetim", "muhasebe"].includes(rol)) return { tamam: true };
      await db.from("goruntulemeler").upsert(
        { kayit_id: Number(g.id), cihaz: u.cihaz, ad: u.ad, rol },
        { onConflict: "kayit_id,cihaz", ignoreDuplicates: true },
      );
      return { tamam: true };
    }

    case "cevap_goruldu": {
      // YK iş emrini açan kişi o ana kadarki cevapları görmüş sayılır; ilk görme zamanı saklanır
      if (!YONETIM_ISI_GOREN.includes(rol)) return { tamam: true };
      const sira = Number(g.sira);
      if (!Number.isInteger(sira) || sira < 1) return { tamam: true };
      await db.from("cevap_gorulme").upsert(
        { kayit_id: Number(g.id), sira, cihaz: u.cihaz, ad: u.ad, rol },
        { onConflict: "kayit_id,sira,cihaz", ignoreDuplicates: true },
      );
      return { tamam: true };
    }

    case "yk_cevap": {
      // YK iş emrine YK Başkanı ya da yönetim kurulu cevap yazar; Yönetim Kurulu bölümündeki herkes görür ve bildirim alır
      ykVeYonetici();
      const metin = temiz(g.metin, 1000);
      if (!metin) throw new Hata("Cevap boş olamaz.");
      const { data: k } = await db.from("kayitlar").select("id, yer, gizli, cevaplar").eq("id", g.id).maybeSingle();
      if (!k || !k.gizli) throw new Hata("YK iş emri bulunamadı.");
      const cevaplar = [...(Array.isArray(k.cevaplar) ? k.cevaplar : []), { ad: u.ad, rol, metin, at: new Date().toISOString() }];
      const { error } = await db.from("kayitlar").update({ cevaplar }).eq("id", k.id);
      if (error) throw error;
      if (!testCihaz(u.cihaz)) {
        await bildir(YONETIM_ISI_GOREN, `💬 YK cevabı • ${k.yer}`.slice(0, 80), `${u.ad}: ${metin}`.slice(0, 200), { kayitId: k.id });
      }
      return { cevaplar };
    }

    case "temsilci_cevap": {
      // Parsel temsilcisi, parselindeki ortağın kaydına cevap yazar; ortağa bildirim gider
      const metin = temiz(g.metin, 1000);
      if (!metin) throw new Hata("Cevap boş olamaz.");
      const { data: k } = await db.from("kayitlar").select("id, no, yer, cihaz, temsilci_id, temsilci_cevaplari").eq("id", g.id).maybeSingle();
      if (!k || !k.temsilci_id) throw new Hata("Kayıt bulunamadı.");
      const tIds = (await temsilcilikleri(u)).map((t) => t.id);
      if (!tIds.includes(k.temsilci_id)) throw new Hata("Bu kayda yalnızca ortağın parsel temsilcisi cevap yazabilir.", 403);
      const temsilci_cevaplari = [...(Array.isArray(k.temsilci_cevaplari) ? k.temsilci_cevaplari : []), { ad: u.ad, metin, at: new Date().toISOString() }];
      const { error } = await db.from("kayitlar").update({ temsilci_cevaplari }).eq("id", k.id);
      if (error) throw error;
      if (k.cihaz && k.cihaz !== u.cihaz) {
        await duyur({ cihaz: k.cihaz }, `💬 Parsel temsilcinizden cevap ${k.no}`.slice(0, 80), `${u.ad}: ${metin}`.slice(0, 200), { kayitId: k.id });
      }
      return { temsilci_cevaplari };
    }

    case "cevap_ver": {
      // YK Başkanı ya da yönetim kurulu işi kapatmadan cevabı kendisi yazar (eski sürüm "gun" gönderebilir)
      ykVeYonetici();
      const gun = Number(g.gun);
      const eskiSurum = !temiz(g.metin, 1000) && Number.isInteger(gun) && gun >= 1 && gun <= 60;
      const yanitMetni = eskiSurum ? `Bu iş ${gun} gün içinde yapılacaktır.` : temiz(g.metin, 1000);
      if (!yanitMetni) throw new Hata("Cevabınızı yazın.");
      const { data, error } = await db.from("kayitlar").update({
        yanit: yanitMetni, yanit_veren: u.ad, yanit_at: new Date().toISOString(), ...(eskiSurum ? { son_tarih: sonGun(new Date(), gun) } : {}),
      }).eq("id", g.id).neq("durum", "tamam").eq("gizli", false).select().single(); // YK iş emrine cevap yazılmaz
      if (error) throw new Hata("Kayıt bulunamadı, iş zaten yapıldı ya da bu bir YK iş emri.");
      await duyur(kimeBildir(data), `Cevap • ${data.yer}`.slice(0, 80), yanitMetni, { kayitId: data.id });
      return { yanit: data.yanit, yanit_veren: data.yanit_veren, yanit_at: data.yanit_at, son_tarih: data.son_tarih };
    }

    case "gorevler": {
      if (!GOREV_GOREN.includes(rol)) throw new Hata("Görev programını yalnızca YK Başkanı, yönetim kurulu, müdür ve şef görür.", 403);
      const bugun = sonGun(new Date(), 0);
      // Geçmiş günleri YK Başkanı ve yönetim kurulu açabilir; müdür ve şef açamaz
      const gecmisli = rol === "baskan" || rol === "yonetim";
      const gun = gecmisli && /^\d{4}-\d{2}-\d{2}$/.test(String(g.gun ?? "")) && g.gun <= bugun ? String(g.gun) : bugun;
      return { ...(await gorevDurumu(gun, gecmisli)), isaretleyebilir: GOREV_ISARETLEYEN.includes(rol), devriye: await devriyeVerisi(gun, u) };
    }

    case "kontrol_kalem": {
      // Günlük Kontrol kalemleri: yalnızca Yönetim Kurulu Başkanı
      yonetici();
      const islemTur = String(g.islem ?? "");
      if (islemTur === "ekle") {
        const baslik = temiz(g.baslik, 120);
        if (!baslik) throw new Hata("Kalemin adını yazın.");
        const { data: hepsi } = await db.from("kontrol_kalemleri").select("id, sira");
        const enBuyuk = Math.max(0, ...(hepsi ?? []).map((x: any) => Number(String(x.id).slice(2)) || 0));
        const sira = Math.max(0, ...(hepsi ?? []).map((x: any) => x.sira || 0)) + 1;
        const { error } = await db.from("kontrol_kalemleri").insert({ id: `K-${enBuyuk + 1}`, baslik, sira });
        if (error) throw error;
      } else {
        const id = temiz(g.id, 10);
        const { data: k } = await db.from("kontrol_kalemleri").select("id, sira").eq("id", id).eq("silindi", false).maybeSingle();
        if (!k) throw new Hata("Kalem bulunamadı.");
        if (islemTur === "degistir") {
          const baslik = temiz(g.baslik, 120);
          if (!baslik) throw new Hata("Kalemin adını yazın.");
          await db.from("kontrol_kalemleri").update({ baslik }).eq("id", id);
        } else if (islemTur === "sil") {
          // Geçmiş işaretler korunur; kalem listeden kalkar
          await db.from("kontrol_kalemleri").update({ silindi: true }).eq("id", id);
        } else if (islemTur === "yukari" || islemTur === "asagi") {
          const liste = await kontrolKalemleri();
          const i = liste.findIndex((x) => x.id === id), j = islemTur === "yukari" ? i - 1 : i + 1;
          if (i >= 0 && j >= 0 && j < liste.length) {
            [liste[i], liste[j]] = [liste[j], liste[i]];
            for (const [n, x] of liste.entries()) await db.from("kontrol_kalemleri").update({ sira: n + 1 }).eq("id", x.id);
          }
        } else throw new Hata("Geçersiz işlem.");
      }
      const gun = sonGun(new Date(), 0);
      return { ...(await gorevDurumu(gun, true)), isaretleyebilir: false, devriye: await devriyeVerisi(gun, u) };
    }

    case "gorev_isaretle": {
      // Yalnızca müdür ve şef, yalnızca bugünün ve bu haftanın kalemlerini işaretler / geri alır
      if (!GOREV_ISARETLEYEN.includes(rol)) throw new Hata("Görevleri yalnızca müdür ve şef işaretleyebilir.", 403);
      const kalem = temiz(g.kalem, 10);
      if (!kalemGecerliMi(new Set((await kontrolKalemleri()).map((k) => k.id)))(kalem)) throw new Hata("Böyle bir görev kalemi yok.");
      const tur = kalem.startsWith("G-") ? "gunluk" : kalem.startsWith("K-") ? "kontrol" : "haftalik";
      const bugun = sonGun(new Date(), 0);
      const donem = tur === "haftalik" ? haftaBasi(bugun) : bugun;
      if (tur === "kontrol") {
        // Günlük Kontrol: isteğe bağlı fotoğraf. İşaretli kaleme sonradan fotoğraf eklenebilir; işaret kalkınca fotoğraf da silinir.
        const foto = temiz(g.foto, 200);
        if (foto && !foto.startsWith("kontrol/")) throw new Hata("Fotoğraf yüklenemedi, tekrar deneyin.");
        const { data: eski } = await db.from("gorev_isaretleri").select("foto").eq("tur", tur).eq("donem", donem).eq("kalem", kalem).maybeSingle();
        if (g.yapildi) {
          if (eski && foto) {
            const { error } = await db.from("gorev_isaretleri").update({ foto }).eq("tur", tur).eq("donem", donem).eq("kalem", kalem);
            if (error) throw error;
            if (eski.foto) await db.storage.from(BUCKET).remove([eski.foto]);
          } else if (!eski) {
            const { error } = await db.from("gorev_isaretleri").insert({ tur, donem, kalem, cihaz: u.cihaz, ad: u.ad, rol, foto: foto || null });
            if (error && error.code !== "23505") throw error;
          }
        } else if (eski) {
          const { error } = await db.from("gorev_isaretleri").delete().eq("tur", tur).eq("donem", donem).eq("kalem", kalem);
          if (error) throw error;
          if (eski.foto) await db.storage.from(BUCKET).remove([eski.foto]);
        }
      } else if (g.yapildi) {
        const { error } = await db.from("gorev_isaretleri").upsert(
          { tur, donem, kalem, cihaz: u.cihaz, ad: u.ad, rol },
          { onConflict: "tur,donem,kalem", ignoreDuplicates: true },
        );
        if (error) throw error;
      } else {
        const { error } = await db.from("gorev_isaretleri").delete().eq("tur", tur).eq("donem", donem).eq("kalem", kalem);
        if (error) throw error;
      }
      return { ...(await gorevDurumu(bugun)), isaretleyebilir: true, devriye: await devriyeVerisi(bugun, u) };
    }

    case "varsayilan_sure": {
      ykVeYonetici();
      const gun = Number(g.gun);
      if (!Number.isInteger(gun) || gun < 1 || gun > 60) throw new Hata("Süre 1 ile 60 gün arasında olmalı.");
      const { error } = await db.from("ayarlar").upsert({ ad: "varsayilan_sure", deger: String(gun) });
      if (error) throw error;
      return { tamam: true };
    }

    case "kayit_onayla": {
      // YK Başkanı ya da yönetim kurulu üyesi onaylar: kayıt iş listesine düşer, herkes görür.
      // Yapılma süresi onay gününden başlar.
      // Ortağın kaydını yalnızca kendi parsel temsilcisi onaylar
      await onayYetkisi(g.id);
      const { data, error } = await db.from("kayitlar").update({
        onay_durumu: "onayli", onaylayan: u.ad, onaylama_at: new Date().toISOString(),
        son_tarih: sonGun(new Date(), await varsayilanSure()),
      }).eq("id", g.id).eq("onay_durumu", "bekliyor").select().single();
      if (error || !data) throw new Hata("Kayıt bulunamadı ya da zaten onaylanmış.");
      await duyur(kimeBildir(data), `Yeni sorun ${data.no}`, `${data.yer}: ${data.sorun}`.slice(0, 180), { kayitId: data.id });
      return { tamam: true };
    }

    case "kayit_reddet": {
      // Onay bekleyen kaydı YK Başkanı ya da yönetim kurulu reddeder: fotoğrafıyla silinir
      await onayYetkisi(g.id);
      const { data: k } = await db.from("kayitlar").select("id, no, yer, cihaz, foto_once, onay_durumu, temsilci_id, temsilci_cevaplari").eq("id", g.id).maybeSingle();
      if (!k || k.onay_durumu !== "bekliyor") throw new Hata("Kayıt bulunamadı ya da zaten onaylanmış.");
      if (k.foto_once) await db.storage.from(BUCKET).remove([k.foto_once]);
      await db.from("kayitlar").delete().eq("id", k.id);
      // Temsilci reddettiyse kaydı yazan ortağa haber verilir; reddederken yazdığı cevap (yoksa son cevabı) da gider
      if (k.temsilci_id && k.cihaz && k.cihaz !== u.cihaz) {
        const onceki = Array.isArray(k.temsilci_cevaplari) ? k.temsilci_cevaplari.at(-1)?.metin : "";
        const cevap = temiz(g.metin, 1000) || onceki || "";
        await duyur({ cihaz: k.cihaz }, `❌ Kaydınız reddedildi ${k.no}`.slice(0, 80),
          (cevap ? `${k.yer}: Parsel temsilciniz ${u.ad} kaydınızı reddetti. Cevabı: ${cevap}`
            : `${k.yer}: Parsel temsilciniz ${u.ad} kaydınızı reddetti. Kendisiyle görüşebilirsiniz.`).slice(0, 240), { sayfa: "parsel" });
      }
      return { tamam: true };
    }

    case "plaka_bilgi": {
      // Formda ortaklık numarası / telefon sorulacak mı: yalnız kişinin kendi kaydı okunur, hiçbir şey yazılmaz
      if (!PLAKA_BILDIREN(u, rol)) throw new Hata("Plaka Bildirimini ortaklar, TG ve YK üyeleri yapar.", 403);
      return { no: (u as any).ortak_no ?? null, tel: (u as any).telefon ?? null };
    }

    case "yakin_onayla":
    case "yakin_reddet": {
      // Katılım başvurusunu (ortak ya da yakını) parselin temsilcisi onaylar / reddeder; temsilci yoksa YK Başkanı
      const hedef = temiz(g.hedef, 80);
      const { data: y } = await db.from("uyeler").select("cihaz, ad, rol, ortak_no, unvan, durum").eq("cihaz", hedef).maybeSingle();
      if (!y || !katilimBasvurusu(y) || y.durum !== "bekliyor") throw new Hata("Başvuru bulunamadı ya da zaten sonuçlandı.");
      const temsilciVar = aralikta(await temsilciAraliklari(), y.ortak_no);
      if (temsilciVar) {
        const temsil = await temsilcilikleri(u);
        if (!temsil.some((t) => y.ortak_no >= t.no_bas && y.ortak_no <= t.no_bit)) throw new Hata("Bu başvuruyu yalnızca ortağın parsel temsilcisi onaylar.", 403);
      } else if (rol !== "baskan") throw new Hata("Bu parselde temsilci olmadığından başvuruyu YK Başkanı onaylar.", 403);
      if (eylem === "yakin_onayla") {
        const { count } = await db.from("uyeler").select("cihaz", { count: "exact", head: true }).eq("durum", "onayli");
        if ((count ?? 0) >= MAKS_UYE) throw new Hata(`Grup dolu (${MAKS_UYE} kişi).`);
        await db.from("uyeler").update({ durum: "onayli", onay_at: new Date().toISOString() }).eq("cihaz", hedef);
        await tekGiris(hedef);
        await duyur({ cihaz: hedef }, "Gruba kabul edildiniz", "SPORKENT ASİSTAN uygulamasını kullanmaya başlayabilirsiniz.");
        // Temsilci onayladıysa YK Başkanı de haberdar olur (YK Başkanının kendi onayında gerek yok)
        if (rol !== "baskan" && !testCihaz(u.cihaz)) await katildiBildir(y.ad, `${/Yakını/.test(y.unvan ?? "") ? `${y.ortak_no} No'lu ortağın yakını` : `${y.ortak_no} No'lu Ortak`}, temsilci ${u.ad} onayladı`);
      } else {
        await db.from("abonelikler").delete().eq("cihaz", hedef);
        await db.from("uyeler").delete().eq("cihaz", hedef);
      }
      return { tamam: true };
    }

    case "temsilci_resim": {
      // Parsel temsilcisinin resmini yalnızca YK Başkanı ekler / değiştirir
      yonetici();
      const yol = temiz(g.yol, 200);
      if (!yol.startsWith("temsilci/")) throw new Hata("Resim yüklenemedi, tekrar deneyin.");
      const { data: t } = await db.from("parsel_temsilcileri").select("id, resim").eq("id", g.id).maybeSingle();
      if (!t) throw new Hata("Parsel temsilcisi bulunamadı.");
      await db.from("parsel_temsilcileri").update({ resim: yol }).eq("id", t.id);
      if (t.resim) await db.storage.from(BUCKET).remove([t.resim]);
      return { tamam: true };
    }

    // ---------- Aidat ----------
    case "aidat_liste": {
      // Aylık ödeme tablosu (YK Başkanı elle girer) ve YK Başkanının eklediği görseller
      const { data, error } = await db.from("aidat_tablosu").select("baslik, kolonlar, satirlar, guncelleyen, updated_at").eq("id", 1).maybeSingle();
      if (error) throw error;
      // Görsel ekleme 2026-12-29'da yeniden açıldı; tablodan önceki eski resim yeniden görünmesin
      const { data: gr, error: gh } = await db.from("aidat_resimleri").select("id, yol, baslik, created_at").gte("created_at", "2026-12-29T00:00:00+03:00").order("created_at", { ascending: false }).limit(20);
      if (gh) throw gh;
      const { data: im } = gr?.length ? await db.storage.from(BUCKET).createSignedUrls(gr.map((x: any) => x.yol), 60 * 60 * 6) : { data: [] };
      const gorseller = (gr ?? []).map((x: any) => ({ id: x.id, baslik: x.baslik, created_at: x.created_at, url: (im ?? []).find((i: any) => i.path === x.yol)?.signedUrl ?? null }));
      return { tablo: data ?? null, ekleyebilir: AIDAT_EKLEYEN.includes(rol), gorseller, gorsel_ekler: rol === "baskan" };
    }

    // ---------- Personel: mesai saatleri, görev, telefon ve fotoğraf ----------
    // ---------- Site Yaşam Rehberi (2026-12-14): herkes görür, YK Başkanı ekler / düzenler / sıralar ----------
    case "yasam_liste": {
      const { data, error } = await db.from("yasam_rehberi").select("id, sira, baslik, ozet, resim").order("sira").order("id");
      if (error) throw error;
      const yollar = (data ?? []).map((x: any) => x.resim).filter((y: any) => y && !String(y).startsWith("web:"));
      const { data: im } = yollar.length ? await db.storage.from(BUCKET).createSignedUrls(yollar, 60 * 60 * 6) : { data: [] };
      const harita = new Map((im ?? []).map((d: any) => [d.path, d.signedUrl]));
      return { duzenler: rol === "baskan", ogeler: (data ?? []).map(({ resim, ...x }: any) => ({ ...x,
        resim_url: !resim ? null : String(resim).startsWith("web:") ? String(resim).slice(4) : harita.get(resim) ?? null })) };
    }
    case "yasam_kaydet": {
      if (rol !== "baskan") throw new Hata("Tadilat/Çöp Kurallarına yalnızca YK Başkanı veri girer.", 403);
      const baslik = temiz(g.baslik, 120), ozet = temiz(g.ozet, 400);
      if (!baslik) throw new Hata("Başlığı yazın (örn. Evcil Hayvanlar).");
      const yeniResim = g.resim ? temiz(g.resim, 200) : null;
      if (yeniResim && !/^yasam\/[0-9a-f-]+\.jpg$/.test(yeniResim)) throw new Hata("Görsel yüklenemedi, tekrar deneyin.");
      const id = Number(g.id) || null;
      if (id) {
        const { data: eski } = await db.from("yasam_rehberi").select("resim").eq("id", id).maybeSingle();
        if (!eski) throw new Hata("Madde bulunamadı.");
        const guncel: Record<string, unknown> = { baslik, ozet: ozet || null };
        if (yeniResim) guncel.resim = yeniResim;
        const { error } = await db.from("yasam_rehberi").update(guncel).eq("id", id);
        if (error) throw error;
        if (yeniResim && eski.resim && !String(eski.resim).startsWith("web:")) await db.storage.from(BUCKET).remove([eski.resim]);
      } else {
        const { data: son } = await db.from("yasam_rehberi").select("sira").order("sira", { ascending: false }).limit(1).maybeSingle();
        const { error } = await db.from("yasam_rehberi").insert({ baslik, ozet: ozet || null, resim: yeniResim, sira: (son?.sira ?? 0) + 1, ekleyen: u.ad });
        if (error) throw error;
      }
      return { tamam: true };
    }
    case "yasam_sil": {
      if (rol !== "baskan") throw new Hata("Yetkiniz yok.", 403);
      const { data: eski } = await db.from("yasam_rehberi").select("resim").eq("id", Number(g.id)).maybeSingle();
      if (!eski) throw new Hata("Madde bulunamadı.");
      await db.from("yasam_rehberi").delete().eq("id", Number(g.id));
      if (eski.resim && !String(eski.resim).startsWith("web:")) await db.storage.from(BUCKET).remove([eski.resim]);
      return { tamam: true };
    }
    case "yasam_sira": {
      if (rol !== "baskan") throw new Hata("Yetkiniz yok.", 403);
      const { data } = await db.from("yasam_rehberi").select("id, sira").order("sira").order("id");
      const l = data ?? []; const i = l.findIndex((x: any) => x.id === Number(g.id)); const j = i + (Number(g.yon) < 0 ? -1 : 1);
      if (i < 0 || j < 0 || j >= l.length) return { tamam: true };
      [l[i], l[j]] = [l[j], l[i]];
      for (let k = 0; k < l.length; k++) if (l[k].sira !== k + 1) await db.from("yasam_rehberi").update({ sira: k + 1 }).eq("id", l[k].id);
      return { tamam: true };
    }

    case "personel_liste": {
      // Ortaklar, ortak yakınları, TG ve Denetim Kurulu üyeleri (rol "uye") de görür; ama personelin telefonu onlara gönderilmez (2026-11-30, kullanıcı isteği)
      const telefonsuz = rol === "uye";
      if (!PERSONEL_GOREN.includes(rol) && !telefonsuz) throw new Hata("Bu bölüm size açık değil.", 403);
      const [{ data, error }, { data: m }] = await Promise.all([
        db.from("personel").select("id, ad, gorev, telefon, resim, sira, bolum").order("sira").order("id"),
        db.from("ayarlar").select("deger").eq("ad", "personel_mesai").maybeSingle(),
      ]);
      if (error) throw error;
      const yollar = (data ?? []).map((x: any) => x.resim).filter(Boolean);
      const { data: im } = yollar.length ? await db.storage.from(BUCKET).createSignedUrls(yollar, 60 * 60 * 6) : { data: [] };
      const harita = new Map((im ?? []).map((d: any) => [d.path, d.signedUrl]));
      return { mesai: m?.deger ?? "", duzenler: PERSONEL_DUZENLEYEN.includes(rol), mesai_duzenler: rol === "baskan",
        personel: [...(data ?? [])].sort((a: any, b: any) => Number(guvenlikMi(a)) - Number(guvenlikMi(b))).map(({ resim, telefon, ...x }: any) => ({ ...x, ...(telefonsuz ? {} : { telefon }), resim_url: resim ? harita.get(resim) ?? null : null })) };
    }

    // ---------- Genel Kurul / Bütçe: PDF belgeler ----------
    case "belge_liste": {
      if (!belgeGorur(u)) throw new Hata("Genel Kurul / Bütçe belgelerini Yönetim Kurulu, TG ve Denetim Kurulu üyeleri görür.", 403);
      const { data, error } = await db.from("belgeler").select("id, bolum, baslik, yol, onizleme_yol, created_at").order("created_at", { ascending: false });
      if (error) throw error;
      const yollar = (data ?? []).flatMap((x: any) => dosyaYollari(x));
      const { data: im } = yollar.length ? await db.storage.from(BUCKET).createSignedUrls(yollar, 60 * 60 * 6) : { data: [] };
      const harita = new Map((im ?? []).map((d: any) => [d.path, d.signedUrl]));
      return { ekleyebilir: rol === "baskan", belgeler: (data ?? []).map(({ yol, onizleme_yol, ...x }: any) => ({ ...x, url: harita.get(yol) ?? null, onizleme: onizleme_yol ? harita.get(onizleme_yol) ?? null : null })) };
    }

    case "belge_ekle": {
      yonetici();
      const bolum = BELGE_ADI[String(g.bolum)] ? String(g.bolum) : "";
      if (!bolum) throw new Hata("Bölümü seçin (Genel Kurul Kararları, Bütçe, Ana Sözleşme ya da Çalışma Yönetmeliği).");
      const baslik = temiz(g.baslik, 150);
      if (!baslik) throw new Hata("Belgenin başlığını yazın (örn. 2026 Olağan Genel Kurul Kararları).");
      const yol = temiz(g.yol, 200);
      if (!/^belge\/[0-9a-f-]+\.pdf$/.test(yol)) throw new Hata("PDF yüklenemedi, tekrar deneyin.");
      const { error } = await db.from("belgeler").insert({ bolum, baslik, yol, onizleme_yol: onizlemeYol(g, "pdf", "belge"), ekleyen: u.ad });
      if (error) throw error;
      { // Her eklenen belge YK, TG ve Denetim Kurulu üyelerine bildirilir
        const { data: kisiler } = await db.from("uyeler").select("cihaz, rol, unvan").eq("durum", "onayli").or("rol.in.(baskan,yonetim),unvan.ilike.TG%,unvan.ilike.Denetim%");
        // Ekleyen kişiye de gider (2026-11-30, kullanıcı isteği: kendi yaptığı işin bildirimi de gelsin)
        const cihazlar = (kisiler ?? []).filter((x: any) => belgeGorur(x)).map((x: any) => x.cihaz);
        await bildir({ cihazlar }, `🏛️ ${BELGE_ADI[bolum]} eklendi`, `${baslik}. ${BELGE_ADI[bolum]} bölümünden açabilirsiniz.`.slice(0, 180), { sayfa: BELGE_ADRES[bolum] });
      }
      return { tamam: true };
    }

    case "belge_sil": {
      yonetici();
      const { data: x } = await db.from("belgeler").select("id, yol, onizleme_yol").eq("id", Number(g.id)).maybeSingle();
      if (!x) throw new Hata("Belge bulunamadı.");
      await db.from("belgeler").delete().eq("id", x.id);
      await db.storage.from(BUCKET).remove(dosyaYollari(x));
      return { tamam: true };
    }

    // ---------- Temsilciler Grubu toplantıları: YK Başkanı girer; YK, TG ve Denetim Kurulu görür ----------
    case "toplanti_liste": {
      if (!toplantiGorur(u)) throw new Hata("TG toplantılarını YK Başkanı, YK üyeleri ve TG üyeleri görür.", 403);
      const yon = toplantiYonetir(u);
      const { data, error } = await db.from("tg_toplantilar").select(`id, zaman, baslik, gundem, meet, notlar, created_at, updated_at, bitti_at, karar_no, karar_tarihi, karar_konu, karar_giris, kararlar, mazeretli, katilimcilar${yon ? ", ham" : ""}`).order("zaman", { ascending: false }).limit(200);
      if (error) throw error;
      // Önceki TG kararları arşivi (PDF / Word)
      const { data: ar } = await db.from("tg_karar_belgeleri").select("id, baslik, karar_no, tarih, tur, yol, dosya_adi, created_at").order("tarih", { ascending: false, nullsFirst: false }).order("id", { ascending: false }).limit(300);
      const ay = (ar ?? []).map((x: any) => x.yol);
      const { data: au } = ay.length ? await db.storage.from(BUCKET).createSignedUrls(ay, 60 * 60 * 6) : { data: [] };
      const ah = new Map((au ?? []).map((d: any) => [d.path, d.signedUrl]));
      const arsiv = (ar ?? []).map(({ yol, ...x }: any) => ({ ...x, url: ah.get(yol) ?? null }));
      return { ekleyebilir: yon, toplantilar: data ?? [], arsiv, ...(yon ? { katilimcilar: await tgKatilimcilar() } : {}) };
    }

    // TG Sohbeti (2026-12-01, kullanıcı isteği): TG üyeleri, YK Başkanı ve YK üyelerinin ortak grup sohbeti
    case "tgsohbet_liste": {
      if (!toplantiGorur(u)) throw new Hata("TG Sohbetini TG üyeleri, YK Başkanı ve YK üyeleri görür.", 403);
      const { data, error } = await db.from("tg_sohbet").select("id, cihaz, ad, unvan, tur, metin, yol, dosya_adi, created_at, yanit_id, sure, duzenlendi_at, sabit_at, saklandi_at, kalis_at, veri").order("id", { ascending: false }).limit(300);
      if (error) throw error;
      const liste = (data ?? []).reverse().filter((x: any) => x.tur !== "anket" || anketAcik(x));
      // Yanıtlanan mesajın kısa özeti (listede yoksa ayrıca okunur)
      const kaynak = new Map(liste.map((x: any) => [x.id, x]));
      const eksik = [...new Set(liste.map((x: any) => x.yanit_id).filter((i: any) => i && !kaynak.has(i)))];
      if (eksik.length) { const { data: ek } = await db.from("tg_sohbet").select("id, cihaz, ad, tur, metin, dosya_adi, veri").in("id", eksik); for (const x of ek ?? []) kaynak.set(x.id, x); }
      const yanit = (i: any) => { const x = kaynak.get(i); return x ? { id: x.id, ad: x.ad, ben: x.cihaz === u.cihaz, ozet: sohbetOzet(x) } : undefined; };
      const yollar = liste.map((x: any) => x.yol).filter(Boolean);
      const { data: im } = yollar.length ? await db.storage.from(BUCKET).createSignedUrls(yollar, 60 * 60 * 6) : { data: [] };
      const harita = new Map((im ?? []).map((d: any) => [d.path, d.signedUrl]));
      // Okundu: kişinin daha önce okuduğu son mesaj döner; ekran açıksa en sona kadar okundu sayılır
      const { data: ok } = await db.from("tg_sohbet_okuma").select("son_id").eq("cihaz", u.cihaz).maybeSingle();
      const okunan = Number(ok?.son_id ?? 0), sonId = liste.at(-1)?.id ?? 0;
      if (g.okudum && sonId > okunan) await db.from("tg_sohbet_okuma").upsert({ cihaz: u.cihaz, son_id: sonId, updated_at: new Date().toISOString() });
      // Açık toplantı anketleri (2026-12-03): sohbetin üstünde toplantı günü akşamına kadar sabit durur
      const { data: aa } = await db.from("tg_sohbet").select("id, toplanti_id, kalis_at").eq("tur", "anket").gt("kalis_at", new Date().toISOString()).order("kalis_at").limit(3);
      const { data: az } = aa?.length ? await db.from("tg_toplantilar").select("id, zaman").in("id", aa.map((x: any) => x.toplanti_id).filter(Boolean)) : { data: [] };
      const zamanlar = new Map((az ?? []).map((x: any) => [x.id, x.zaman]));
      const anketler = await anketOzetleri([...new Set([...liste.filter((x: any) => x.tur === "anket").map((x: any) => x.id), ...(aa ?? []).map((x: any) => x.id)])], u);
      const acikAnketler = (aa ?? []).map((x: any) => ({ id: x.id, zaman: zamanlar.get(x.toplanti_id) ?? null, ...(anketler.get(x.id) ?? { evet: 0, hayir: 0, benim: null }), acik: true, kalis_at: x.kalis_at }));
      const oylar = await oylamaOzetleri(liste.filter((x: any) => x.tur === "oylama").map((x: any) => x.id), u);
      const katilim = await anketOzetleri(liste.filter((x: any) => x.tur === "etkinlik").map((x: any) => x.id), u);
      const { data: sb } = await db.from("tg_sohbet").select("id, ad, tur, metin, dosya_adi, veri").not("sabit_at", "is", null).order("sabit_at", { ascending: false }).limit(1).maybeSingle();
      return { okunan, sabitleyebilir: toplantiYonetir(u), acik_anketler: acikAnketler, sabit: sb ? { id: sb.id, ad: sb.ad, ozet: sohbetOzet(sb) } : null,
        mesajlar: liste.map((x: any) => ({ id: x.id, ad: x.ad, unvan: x.unvan, tur: x.tur, metin: x.metin, dosya_adi: x.dosya_adi, created_at: x.created_at, sure: x.sure ?? undefined,
          duzenlendi_at: x.duzenlendi_at ?? undefined, sabit: x.sabit_at ? true : undefined, saklandi: x.saklandi_at ? true : undefined,
          url: x.yol ? harita.get(x.yol) ?? null : null, ben: x.cihaz === u.cihaz, yanit: x.yanit_id ? yanit(x.yanit_id) : undefined,
          // Toplantı anketi toplantı günü akşamına kadar kimse tarafından silinemez
          silebilir: x.tur === "anket" ? anketAcik(x) ? false : toplantiYonetir(u) : x.cihaz === u.cihaz || toplantiYonetir(u),
          anket: x.tur === "anket" ? { ...(anketler.get(x.id) ?? { evet: 0, hayir: 0, benim: null }), acik: anketAcik(x), kalis_at: x.kalis_at } : undefined,
          veri: SOHBET_EK_TUR.includes(x.tur) ? x.veri : undefined,
          oylama: x.tur === "oylama" ? oylar.get(x.id) : x.tur === "etkinlik" ? katilim.get(x.id) : undefined })) };
    }

    case "tgsohbet_sayac": {
      if (!toplantiGorur(u)) return { okunmamis: 0 };
      const { data: ok } = await db.from("tg_sohbet_okuma").select("son_id").eq("cihaz", u.cihaz).maybeSingle();
      const { count } = await db.from("tg_sohbet").select("id", { count: "exact", head: true }).gt("id", Number(ok?.son_id ?? 0)).neq("cihaz", u.cihaz);
      return { okunmamis: count ?? 0 };
    }

    case "tgsohbet_yaz": {
      if (!toplantiGorur(u)) throw new Hata("TG Sohbetine yalnızca TG üyeleri, YK Başkanı ve YK üyeleri yazar.", 403);
      const tur = ["gorsel", "pdf", "excel", "ses", "video", ...SOHBET_EK_TUR].includes(g.tur) ? g.tur : "metin";
      const ekTur = SOHBET_EK_TUR.includes(tur);
      const veri = ekTur ? sohbetEkVeri(tur, g.veri) : null;
      const metin = tur === "ses" || ekTur ? "" : temiz(g.metin, 2000);
      const yol = tur === "metin" || ekTur ? null : temiz(g.yol, 200);
      if (tur === "metin" && !metin) throw new Hata("Mesajınızı yazın.");
      if (tur !== "metin" && !ekTur && !yol?.startsWith("tgsohbet/")) throw new Hata("Dosya yüklenemedi, tekrar deneyin.");
      if (tur === "video") await videoBoyutKontrol(yol!, VIDEO_MB_TG);
      const unvan = rol === "baskan" ? "YK Başkanı" : rol === "yonetim" ? "YK Üyesi" : ((u as any).unvan || "TG Üyesi");
      let yanitId: number | null = Number(g.yanit_id) || null;
      if (yanitId) { const { data: y } = await db.from("tg_sohbet").select("id").eq("id", yanitId).maybeSingle(); if (!y) yanitId = null; }
      const sure = tur === "ses" ? Math.min(600, Math.max(0, Math.round(Number(g.sure) || 0))) : null;
      const { data: m, error } = await db.from("tg_sohbet").insert({ cihaz: u.cihaz, ad: u.ad, unvan, rol, tur, metin: metin || null, yol, dosya_adi: dosyaAdi(g, tur), yanit_id: yanitId, sure, veri,
        // Etkinlik, günü geçene kadar 24 saat kuralıyla silinmez
        kalis_at: tur === "etkinlik" ? veri.zaman : null }).select("id").single();
      if (error) throw error;
      // Yazan kişi sohbeti okumuş sayılır
      await db.from("tg_sohbet_okuma").upsert({ cihaz: u.cihaz, son_id: m.id, updated_at: new Date().toISOString() });
      const govde = ekTur ? sohbetOzet({ tur, veri }) : metin ? metin.slice(0, 180) : ({ gorsel: "📷 Fotoğraf gönderdi", pdf: "📄 PDF gönderdi", excel: "📊 Excel gönderdi", ses: "🎤 Sesli mesaj gönderdi", video: "🎬 Video gönderdi" } as Record<string, string>)[tur];
      // Bildirimler arka planda gider; mesaj beklemeden kaydedilmiş olur (2026-12-13: "gönderince hemen gitmiyor")
      const bildirim = (async () => duyur({ cihazlar: await toplantiKitlesi(u.cihaz) }, `💬 TG Sohbeti · ${u.ad}`, govde, { sayfa: "tg-sohbet" }))().catch((e) => console.error(e));
      const er = (globalThis as any).EdgeRuntime;
      if (er?.waitUntil) er.waitUntil(bildirim); else await bildirim;
      return { id: m.id };
    }

    case "tgsohbet_duzenle": {
      const { data: m } = await db.from("tg_sohbet").select("id, cihaz, tur").eq("id", Number(g.id)).maybeSingle();
      if (m && SOHBET_EK_TUR.includes(m.tur)) throw new Hata("Bu mesaj düzenlenemez; silip yeniden gönderin.");
      if (!m) throw new Hata("Mesaj bulunamadı.", 404);
      if (m.cihaz !== u.cihaz) throw new Hata("Yalnızca kendi mesajınızı düzenleyebilirsiniz.", 403);
      if (m.tur === "ses") throw new Hata("Sesli mesaj düzenlenemez.");
      const metin = temiz(g.metin, 2000);
      if (m.tur === "metin" && !metin) throw new Hata("Mesaj boş olamaz.");
      await db.from("tg_sohbet").update({ metin: metin || null, duzenlendi_at: new Date().toISOString() }).eq("id", m.id);
      return { tamam: true };
    }

    case "tgsohbet_sabitle": {
      if (!toplantiYonetir(u)) throw new Hata("Mesajı YK Başkanı ve TG Başkanı sabitler.", 403);
      // Aynı anda tek sabit mesaj olur
      await db.from("tg_sohbet").update({ sabit_at: null }).not("sabit_at", "is", null);
      if (g.sabit) await db.from("tg_sohbet").update({ sabit_at: new Date().toISOString() }).eq("id", Number(g.id));
      return { tamam: true };
    }

    case "tgsohbet_sakla": {
      // 1 hafta kuralı (2026-12-30, YK Başkanı isteği; önce 24 saat): TG Başkanı ya da YK Başkanının sakladığı mesaj silinmez
      if (!toplantiYonetir(u)) throw new Hata("Mesajı YK Başkanı ve TG Başkanı saklar.", 403);
      await db.from("tg_sohbet").update(g.sakla ? { saklandi_at: new Date().toISOString(), saklayan: u.ad } : { saklandi_at: null, saklayan: null }).eq("id", Number(g.id));
      return { tamam: true };
    }

    // TG Sohbeti katılımcıları (2026-12-13, kullanıcı isteği): başlığa dokununca WhatsApp grup bilgisi gibi liste açılır
    case "tgsohbet_uyeler": {
      if (!toplantiGorur(u)) throw new Hata("TG Sohbetini TG üyeleri, YK Başkanı ve YK üyeleri görür.", 403);
      const { data: kisiler } = await db.from("uyeler").select("cihaz, ad, rol, unvan, son_gorulme").eq("durum", "onayli").or("rol.in.(baskan,yonetim),unvan.ilike.TG%");
      const sira = (r: string) => r === "baskan" ? 0 : r === "yonetim" ? 1 : 2;
      // Aynı kişi birden çok telefondan girmiş olabilir: adına göre bir kez yazılır
      const m = new Map<string, any>();
      for (const x of (kisiler ?? []).filter((x: any) => toplantiGorur(x) && !testCihaz(x.cihaz))) {
        const k = kisiAnahtar(x.ad); if (!k) continue;
        const o = m.get(k), ben = x.cihaz === u.cihaz || !!o?.ben;
        const son = [o?.son_gorulme, x.son_gorulme].filter(Boolean).sort().at(-1) ?? null;
        m.set(k, { ad: o?.ad ?? x.ad, rol: o && sira(o.rol) <= sira(x.rol) ? o.rol : x.rol, unvan: o?.unvan ?? x.unvan, ben, son_gorulme: son });
      }
      // Fotoğraflar TG Üyeleri / Yönetim Kurulu kartlarından (yk_iletisim) ada göre eşleşir
      const { data: kart } = await db.from("yk_iletisim").select("ad, resim").in("grup", ["yk", "tg"]).not("resim", "is", null);
      const yollar = (kart ?? []).map((x: any) => x.resim);
      const { data: im } = yollar.length ? await db.storage.from(BUCKET).createSignedUrls(yollar, 60 * 60 * 6) : { data: [] };
      const imza = new Map((im ?? []).map((d: any) => [d.path, d.signedUrl]));
      const resim = new Map((kart ?? []).map((x: any) => [kisiAnahtar(x.ad), imza.get(x.resim) ?? null]));
      // Grup yöneticileri: YK Başkanı ve TG Başkanı. Sıra: siz, YK Başkanı, TG Başkanı, YK üyeleri, TG üyeleri (ada göre)
      const derece = (x: any) => x.rol === "baskan" ? 0 : /^TG Başkanı/i.test(x.unvan ?? "") ? 1 : x.rol === "yonetim" ? 2 : 3;
      const uyeler = [...m.values()].sort((a, b) => Number(b.ben) - Number(a.ben) || derece(a) - derece(b) || a.ad.localeCompare(b.ad, "tr"))
        .map((x) => ({ ad: x.ad, ben: x.ben, son_gorulme: x.son_gorulme, resim_url: resim.get(kisiAnahtar(x.ad)) ?? null,
          unvan: x.rol === "baskan" ? "YK Başkanı" : x.rol === "yonetim" ? "YK Üyesi" : (x.unvan || "TG Üyesi"), yonetici: derece(x) <= 1 }));
      return { uyeler };
    }

    case "tgsohbet_okuyanlar": {
      const { data: m } = await db.from("tg_sohbet").select("id, cihaz").eq("id", Number(g.id)).maybeSingle();
      if (!m) throw new Hata("Mesaj bulunamadı.", 404);
      if (m.cihaz !== u.cihaz && rol !== "baskan") throw new Hata("Kimlerin okuduğunu yalnızca mesajı yazan görür.", 403);
      const { data: kisiler } = await db.from("uyeler").select("cihaz, ad, rol, unvan").eq("durum", "onayli").or("rol.in.(baskan,yonetim),unvan.ilike.TG%");
      const kitle = (kisiler ?? []).filter((x: any) => toplantiGorur(x) && x.cihaz !== m.cihaz && !testCihaz(x.cihaz));
      const { data: ok } = kitle.length ? await db.from("tg_sohbet_okuma").select("cihaz, son_id").in("cihaz", kitle.map((x: any) => x.cihaz)) : { data: [] };
      const okudu = new Set((ok ?? []).filter((x: any) => Number(x.son_id) >= m.id).map((x: any) => x.cihaz));
      // Aynı kişinin iki telefonu varsa bir kez yazılır; birinde okuduysa okumuş sayılır
      const okuyan = [...new Set(kitle.filter((x: any) => okudu.has(x.cihaz)).map((x: any) => x.ad))].sort((a, b) => a.localeCompare(b, "tr"));
      const okumayan = [...new Set(kitle.filter((x: any) => !okudu.has(x.cihaz)).map((x: any) => x.ad))].filter((x) => !okuyan.includes(x)).sort((a, b) => a.localeCompare(b, "tr"));
      return { okuyan, okumayan };
    }

    // TG toplantı anketi (2026-12-03): kişi "Katılacağım" ya da "Katılamayacağım" der; aynı seçeneğe yeniden basınca oyu geri alır
    case "tgsohbet_oy": {
      if (!toplantiGorur(u)) throw new Hata("Ankete TG üyeleri, YK Başkanı ve YK üyeleri katılır.", 403);
      const { data: m } = await db.from("tg_sohbet").select("id, tur, kalis_at, veri").eq("id", Number(g.id)).maybeSingle();
      if (!m || !["anket", "oylama", "etkinlik"].includes(m.tur)) throw new Hata("Anket bulunamadı.", 404);
      if (m.tur === "anket" && !anketAcik(m)) throw new Hata("Anket kapandı; toplantıya 15 dakikadan az kaldı.");
      // Aynı kişinin iki telefonu olabilir: tek oy sayılır
      // Aynı kişi telefondan ve bilgisayardan girmiş olabilir (ad büyük/küçük harf farklı): adı aynı olanların oyu da silinir
      const { data: eskiOy } = await db.from("tg_anket_oy").select("cihaz, ad").eq("mesaj_id", m.id);
      const silinecek = [...new Set([u.cihaz, ...(eskiOy ?? []).filter((x: any) => kisiAnahtar(x.ad) && kisiAnahtar(x.ad) === kisiAnahtar(u.ad)).map((x: any) => x.cihaz)])];
      await db.from("tg_anket_oy").delete().eq("mesaj_id", m.id).in("cihaz", silinecek);
      let secim: string | null = null;
      if (m.tur === "oylama") {
        const n = m.veri?.secenekler?.length ?? 0;
        const sec = [...new Set((Array.isArray(g.secim) ? g.secim : []).map(Number).filter((i: number) => Number.isInteger(i) && i >= 0 && i < n))].sort() as number[];
        secim = sec.length ? (m.veri?.coklu ? sec : sec.slice(0, 1)).join(",") : null;
      } else secim = ["evet", "hayir"].includes(g.secim) ? g.secim : null;
      if (secim) { const { error } = await db.from("tg_anket_oy").insert({ mesaj_id: m.id, cihaz: u.cihaz, ad: u.ad, secim }); if (error) throw error; }
      if (m.tur === "oylama") return { tamam: true, oylama: (await oylamaOzetleri([m.id], u)).get(m.id) };
      if (m.tur === "etkinlik") return { tamam: true, oylama: (await anketOzetleri([m.id], u)).get(m.id) };
      return { tamam: true, anket: (await anketOzetleri([m.id], u)).get(m.id) };
    }

    case "tgsohbet_anket_oylar": {
      if (!toplantiGorur(u)) throw new Hata("Anketi TG üyeleri, YK Başkanı ve YK üyeleri görür.", 403);
      const { data: m } = await db.from("tg_sohbet").select("id, tur, veri").eq("id", Number(g.id)).maybeSingle();
      if (!m || !["anket", "oylama", "etkinlik"].includes(m.tur)) throw new Hata("Anket bulunamadı.", 404);
      const { data: oy } = await db.from("tg_anket_oy").select("ad, secim, updated_at").eq("mesaj_id", m.id).order("updated_at");
      const { data: kisiler } = await db.from("uyeler").select("cihaz, ad, rol, unvan").eq("durum", "onayli").or("rol.in.(baskan,yonetim),unvan.ilike.TG%");
      // Aynı kişi birden çok cihazdan (telefon + bilgisayar) girmiş olabilir: adına göre tek gösterilir (2026-12-12, kullanıcı isteği)
      const tekil = (a: string[]) => { const m = new Map<string, string>(); for (const x of a) { const k = kisiAnahtar(x); if (k && !m.has(k)) m.set(k, x); } return m; };
      const sirala = (m: Map<string, string>) => [...m.values()].sort((x, y) => x.localeCompare(y, "tr"));
      const evetM = tekil((oy ?? []).filter((x: any) => x.secim === "evet").map((x: any) => x.ad));
      const hayirM = tekil((oy ?? []).filter((x: any) => x.secim === "hayir").map((x: any) => x.ad));
      for (const k of evetM.keys()) hayirM.delete(k);
      const bekleyenM = tekil((kisiler ?? []).filter((x: any) => toplantiGorur(x) && !testCihaz(x.cihaz)).map((x: any) => x.ad));
      for (const k of [...evetM.keys(), ...hayirM.keys()]) bekleyenM.delete(k);
      if (m.tur === "oylama") {
        // Seçenek seçenek kimlerin oy verdiği; oy veren herkes bekleyenlerden çıkar
        const secenekler = (m.veri?.secenekler ?? []).map((ad: string, i: number) => ({ ad, kisiler: sirala(tekil((oy ?? []).filter((x: any) => String(x.secim).split(",").includes(String(i))).map((x: any) => x.ad))) }));
        for (const k of tekil((oy ?? []).map((x: any) => x.ad)).keys()) bekleyenM.delete(k);
        return { secenekler, bekleyen: sirala(bekleyenM) };
      }
      const evet = sirala(evetM), hayir = sirala(hayirM), bekleyen = sirala(bekleyenM);
      return { evet, hayir, bekleyen };
    }

    case "tgsohbet_sil": {
      const { data: m } = await db.from("tg_sohbet").select("id, cihaz, yol, tur, kalis_at").eq("id", Number(g.id)).maybeSingle();
      if (!m) throw new Hata("Mesaj bulunamadı.", 404);
      if (m.tur === "anket" && anketAcik(m)) throw new Hata("Toplantı anketi toplantıdan 15 dakika öncesine kadar silinemez; o saatte ekrandan kalkar.", 403);
      if (m.tur === "anket" && !toplantiYonetir(u)) throw new Hata("Anketi YK Başkanı ve TG Başkanı siler.", 403);
      // YK Başkanı ve TG Başkanı (2026-12-03) her mesajı siler; diğerleri yalnız kendi mesajını
      if (m.cihaz !== u.cihaz && !toplantiYonetir(u)) throw new Hata("Yalnızca kendi mesajınızı silebilirsiniz.", 403);
      await db.from("tg_sohbet").delete().eq("id", m.id);
      if (m.yol) await db.storage.from(BUCKET).remove([m.yol]).catch(() => {});
      return { tamam: true };
    }

    case "toplanti_kaydet": {
      if (!toplantiYonetir(u)) throw new Hata("Toplantıları YK Başkanı ve TG Başkanı girer.", 403);
      const zaman = new Date(temiz(g.zaman, 40));
      if (isNaN(zaman.getTime())) throw new Hata("Toplantının tarihini ve saatini seçin.");
      const baslik = temiz(g.baslik, 150) || "Temsilciler Grubu Toplantısı";
      // Sabit TG Google Meet bağlantısı (2026-12-03, kullanıcı isteği): boş bırakılırsa her toplantıda bu kullanılır
      const meet = temiz(g.meet, 300) || TG_MEET;
      if (meet && !/^https:\/\/meet\.google\.com\/[A-Za-z0-9-]+([/?#][^\s]*)?$/.test(meet)) throw new Hata("Google Meet bağlantısı “https://meet.google.com/…” ile başlamalı.");
      const kayit = { zaman: zaman.toISOString(), baslik, gundem: temiz(g.gundem, 4000) || null, meet: meet || null, notlar: temiz(g.notlar, 10000) || null };
      const gelecek = zaman.getTime() > Date.now();
      if (g.id) {
        const { data: x } = await db.from("tg_toplantilar").select("id, zaman, gundem, baslik, meet").eq("id", Number(g.id)).maybeSingle();
        if (!x) throw new Hata("Toplantı bulunamadı.");
        const degisti = new Date(x.zaman).getTime() !== zaman.getTime();
        // Gündem, başlık ya da Meet bağlantısı değişince de herkese bildirim gider (2026-12-09, kullanıcı isteği)
        const gundemDegisti = (x.gundem ?? "") !== (kayit.gundem ?? ""), digerDegisti = x.baslik !== kayit.baslik || (x.meet ?? "") !== (kayit.meet ?? "");
        const { error } = await db.from("tg_toplantilar").update({ ...kayit, updated_at: new Date().toISOString(), ...(degisti ? { hatirlatma_at: null, hatirlatma1_at: null } : {}) }).eq("id", x.id);
        if (error) throw error;
        if (degisti && gelecek) await bildir({ cihazlar: await toplantiKitlesi() }, "🎥 Toplantı saati değişti", `${baslik}: ${toplantiZamani(kayit.zaman)}`.slice(0, 180), { sayfa: "tg-toplanti" });
        else if (gundemDegisti && gelecek) {
          const kisa = (kayit.gundem || "Gündem silindi").split("\n").map((s) => s.trim()).filter(Boolean).slice(0, 3).join(" · ");
          await bildir({ cihazlar: await toplantiKitlesi() }, "📋 TG toplantısının gündemi değişti", `${toplantiZamani(kayit.zaman)} · ${u.ad}: ${kisa}`.slice(0, 180), { sayfa: "tg-toplanti" });
        } else if (digerDegisti && gelecek) await bildir({ cihazlar: await toplantiKitlesi() }, "🎥 TG toplantısı güncellendi", `${baslik}: ${toplantiZamani(kayit.zaman)} · ${u.ad}`.slice(0, 180), { sayfa: "tg-toplanti" });
        // Anket varsa yeni gün/saat yazılır, oylar sıfırlanır (kişiler yeni saate göre yeniden işaretler)
        if (degisti) {
          const { data: an } = await db.from("tg_sohbet").select("id").eq("toplanti_id", x.id).eq("tur", "anket");
          for (const a of an ?? []) {
            await db.from("tg_sohbet").update({ metin: anketMetni(kayit.zaman, true), kalis_at: anketKalis(kayit.zaman), duzenlendi_at: new Date().toISOString() }).eq("id", a.id);
            await db.from("tg_anket_oy").delete().eq("mesaj_id", a.id);
          }
        }
        return { tamam: true, bildirildi: gelecek && (degisti || gundemDegisti || digerDegisti) };
      }
      const { data: yeni, error } = await db.from("tg_toplantilar").insert({ ...kayit, ekleyen: u.ad }).select("id").single();
      if (error) throw error;
      if (!gelecek) return { tamam: true, bildirildi: false };
      if (new Date(anketKalis(kayit.zaman)).getTime() <= Date.now()) {
        await bildir({ cihazlar: await toplantiKitlesi() }, "🎥 Yeni TG toplantısı", `${baslik}: ${toplantiZamani(kayit.zaman)}`.slice(0, 180), { sayfa: "tg-toplanti" });
        return { tamam: true, bildirildi: true };
      }
      // Yeni toplantı (2026-12-03): TG Sohbetine otomatik "katılacak mısınız?" anketi düşer; bildirim ankete götürür
      const { error: ae } = await db.from("tg_sohbet").insert({ cihaz: "sistem", ad: "Sporkent Asistan", unvan: "Toplantı anketi", rol: "sistem", tur: "anket",
        metin: anketMetni(kayit.zaman), toplanti_id: yeni.id, kalis_at: anketKalis(kayit.zaman) });
      if (ae) console.error("anket", ae.message);
      await bildir({ cihazlar: await toplantiKitlesi() }, "🎥 Yeni TG toplantısı", `${baslik}: ${toplantiZamani(kayit.zaman)}. Katılıp katılmayacağınızı TG Sohbetindeki ankette işaretleyin.`.slice(0, 180), { sayfa: ae ? "tg-toplanti" : "tg-sohbet" });
      return { tamam: true, bildirildi: true };
    }

    case "tg_karar_belge_ekle": {
      if (!toplantiYonetir(u)) throw new Hata("Önceki TG kararlarını YK Başkanı ve TG Başkanı yükler.", 403);
      const yol = temiz(g.yol, 200);
      if (!yol.startsWith("tgkarar/")) throw new Hata("Dosya yüklenemedi, tekrar deneyin.");
      const tur = /\.docx?$/i.test(yol) ? "word" : "pdf";
      const baslik = temiz(g.baslik, 200) || "TG Kararı";
      const tarih = /^\d{4}-\d{2}-\d{2}$/.test(String(g.tarih ?? "")) ? String(g.tarih) : null;
      const { error } = await db.from("tg_karar_belgeleri").insert({ baslik, karar_no: temiz(g.karar_no, 20) || null, tarih, tur, yol, dosya_adi: temiz(g.dosya_adi, 200) || null, ekleyen: u.ad });
      if (error) throw error;
      return { tamam: true };
    }

    case "tg_karar_belge_sil": {
      if (!toplantiYonetir(u)) throw new Hata("Önceki TG kararlarını YK Başkanı ve TG Başkanı siler.", 403);
      const { data: x } = await db.from("tg_karar_belgeleri").select("id, yol").eq("id", Number(g.id)).maybeSingle();
      if (!x) return { tamam: true };
      await db.from("tg_karar_belgeleri").delete().eq("id", x.id);
      await db.storage.from(BUCKET).remove([x.yol]);
      return { tamam: true };
    }

    case "toplanti_bitir": {
      // TG toplantısı "Toplantıyı bitir" (2026-12-03): toplantı geçmişe geçer
      if (!toplantiYonetir(u)) throw new Hata("Toplantıları YK Başkanı ve TG Başkanı yönetir.", 403);
      const { error } = await db.from("tg_toplantilar").update({ bitti_at: g.bitti === false ? null : new Date().toISOString(), updated_at: new Date().toISOString() }).eq("id", Number(g.id));
      if (error) throw error;
      return { tamam: true };
    }

    case "toplanti_sil": {
      if (!toplantiYonetir(u)) throw new Hata("Toplantıları YK Başkanı ve TG Başkanı girer.", 403);
      await db.from("tg_toplantilar").delete().eq("id", Number(g.id));
      return { tamam: true };
    }

    case "tg_karar_kaydet": {
      if (!toplantiYonetir(u)) throw new Hata("TG kararlarını YK Başkanı ve TG Başkanı girer.", 403);
      const { data: x } = await db.from("tg_toplantilar").select("id, katilimcilar").eq("id", Number(g.id)).maybeSingle();
      if (!x) throw new Hata("Toplantı bulunamadı.");
      const tarih = /^\d{4}-\d{2}-\d{2}$/.test(String(g.karar_tarihi ?? "")) ? String(g.karar_tarihi) : null;
      const katilimcilar = Array.isArray(x.katilimcilar) && x.katilimcilar.length ? x.katilimcilar : await tgKatilimcilar();
      const mazeretli = Array.isArray(g.mazeretli) ? g.mazeretli.map((a: unknown) => temiz(a, 100)).filter(Boolean).slice(0, 60) : [];
      const { error } = await db.from("tg_toplantilar").update({ karar_no: temiz(g.karar_no, 20) || null, karar_tarihi: tarih, karar_konu: temiz(g.karar_konu, 500) || null,
        karar_giris: temiz(g.karar_giris, 3000) || null, kararlar: temiz(g.kararlar, 20000) || null, ham: temiz(g.ham, 20000) || null, mazeretli, katilimcilar,
        updated_at: new Date().toISOString() }).eq("id", x.id);
      if (error) throw error;
      return { tamam: true };
    }

    case "tg_karar_duzenle": {
      // TG toplantısında anlatılan tavsiye kararları Gemini'nin ücretsiz kotasıyla karar diline çevrilir
      if (!toplantiYonetir(u)) throw new Hata("TG kararlarını YK Başkanı ve TG Başkanı girer.", 403);
      const ham = temiz(g.ham, 20000);
      if (!ham) throw new Hata("Önce kararları sesli anlatın ya da yazın.");
      const gundem = temiz(g.gundem, 4000);
      const cevap = await gemini(YZ_TG_KARAR, `${gundem ? `Toplantının gündemi:\n${gundem}\n\n` : ""}Anlatılanlar:\n${ham}`, true, 8000);
      let v: any = null;
      try { v = JSON.parse(cevap.replace(/^```(?:json)?\s*|\s*```$/g, "")); } catch { throw new Hata("Yapay zekanın yanıtı okunamadı, tekrar deneyin."); }
      const kararlar = (Array.isArray(v?.kararlar) ? v.kararlar : []).map((x: unknown) => String(x ?? "").replace(/^\s*[a-zçğıöşü][.)]\s+/i, "").replace(/\*\*/g, "").trim()).filter(Boolean);
      if (!kararlar.length) throw new Hata("Anlattıklarınızdan karar çıkarılamadı. Biraz daha ayrıntılı anlatıp tekrar deneyin.");
      return { konu: String(v?.konu ?? "").trim(), giris: String(v?.giris ?? "").replace(/\*\*/g, "").trim(), kararlar, uyari: String(v?.uyari ?? "").trim() };
    }

    case "belge_onizleme": {
      // Önizlemesi olmayan eski belge: YK Başkanının telefonu ilk sayfayı çizip yükler
      yonetici();
      const { data: x } = await db.from("belgeler").select("id, onizleme_yol").eq("id", Number(g.id)).maybeSingle();
      if (!x || x.onizleme_yol) return { tamam: true };
      const oy = onizlemeYol(g, "pdf", "belge");
      if (!oy) throw new Hata("Önizleme yüklenemedi.");
      await db.from("belgeler").update({ onizleme_yol: oy }).eq("id", x.id);
      return { tamam: true };
    }

    // ---------- Yönetim Kurulu iletişim kartları: herkes görür, YK Başkanı girer ----------
    case "yk_iletisim_liste": {
      // grup "tg": TG Üyeleri kartları (2026-11-30, kullanıcı isteği); yalnız YK, TG ve Denetim Kurulu görür
      const grup = g.grup === "tg" ? "tg" : "yk";
      // Denetim Kurulu görmez (2026-11-30, kullanıcı isteği): YK Başkanı, YK üyeleri ve TG üyeleri
      if (grup === "tg" && !toplantiGorur(u)) throw new Hata("TG Üyeleri'ni YK Başkanı, YK üyeleri ve TG üyeleri görür.", 403);
      // TG Üyeleri listesinde YK Başkanı ve YK üyeleri de görünür (2026-12-01, kullanıcı isteği): önce Yönetim Kurulu, sonra TG
      const { data, error } = await db.from("yk_iletisim").select("id, ad, gorev, telefon, resim, sira, grup").in("grup", grup === "tg" ? ["yk", "tg"] : ["yk"]).order("sira").order("id");
      if (error) throw error;
      const yollar = (data ?? []).map((x: any) => x.resim).filter(Boolean);
      const { data: im } = yollar.length ? await db.storage.from(BUCKET).createSignedUrls(yollar, 60 * 60 * 6) : { data: [] };
      const harita = new Map((im ?? []).map((d: any) => [d.path, d.signedUrl]));
      let kisiler = (data ?? []).map(({ resim, ...x }: any) => ({ ...x, resim_url: resim ? harita.get(resim) ?? null : null }));
      if (grup === "tg") {
        // TG Üyeleri (2026-11-30, kullanıcı isteği): TG Başkanı en üstte, öbürleri ada göre alfabetik;
        // parsel temsilcisi olanın yanında temsilcisi olduğu parsel yazar
        const { data: pt } = await db.from("parsel_temsilcileri").select("ad, baslik");
        const parsel = new Map((pt ?? []).map((x: any) => [adNorm(x.ad), String(x.baslik ?? "").replace(/\s*Parsel Temsilcisi\s*$/i, "").trim()]));
        const baskanMi = (x: any) => /başkan/i.test(x.gorev ?? "") ? 0 : 1;
        // Sıra (2026-12-01, kullanıcı isteği): TG Başkanı, YK Başkanı, YK üyeleri (Yönetim Kurulu kartlarındaki sırayla),
        // sonra öbür TG üyeleri alfabetik. YK, TG'nin doğal üyesidir; ayrı başlık yok.
        const yk = kisiler.filter((x: any) => x.grup === "yk").sort((a: any, b: any) => (a.sira ?? 0) - (b.sira ?? 0) || a.id - b.id);
        const ykAd = new Set(yk.map((x: any) => adNorm(x.ad)));
        // Hem YK'da hem TG'de kartı olan kişi bir kez, YK kartıyla görünür
        const tg = kisiler.filter((x: any) => x.grup === "tg" && !ykAd.has(adNorm(x.ad)));
        const tgBaskan = tg.filter((x: any) => baskanMi(x) === 0);
        const tgDiger = tg.filter((x: any) => baskanMi(x) !== 0).sort((a: any, b: any) => String(a.ad).localeCompare(String(b.ad), "tr"));
        kisiler = [...tgBaskan, ...yk, ...tgDiger].map((x: any) => ({ ...x, parsel: parsel.get(adNorm(x.ad)) || null }));
      }
      return { duzenler: rol === "baskan", kisiler };
    }

    case "yk_iletisim_kaydet": {
      yonetici();
      const ad = temiz(g.ad, 80), gorev = temiz(g.gorev, 80);
      if (!ad) throw new Hata("Adı soyadı yazın.");
      const telefon = kartTelefonu(g.telefon);
      const sira = Number.isInteger(Number(g.sira)) ? Math.max(0, Math.min(99, Number(g.sira))) : 0;
      const id = g.id ? Number(g.id) : null;
      const { data: eski } = id ? await db.from("yk_iletisim").select("resim").eq("id", id).maybeSingle() : { data: null };
      if (id && !eski) throw new Hata("Kişi bulunamadı.");
      let resim = eski?.resim ?? null;
      if (g.resim_sil === true) resim = null;
      if (g.resim) {
        const yol = temiz(g.resim, 200);
        if (!/^ykiletisim\/[0-9a-f-]+\.jpg$/.test(yol)) throw new Hata("Fotoğraf yüklenemedi, tekrar deneyin.");
        resim = yol;
      }
      const kayit = { ad, gorev: gorev || null, telefon: telefon || null, resim, sira, guncelleyen: u.ad, updated_at: new Date().toISOString() };
      const { error } = id ? await db.from("yk_iletisim").update(kayit).eq("id", id) : await db.from("yk_iletisim").insert({ ...kayit, grup: g.grup === "tg" ? "tg" : "yk" });
      if (error) throw error;
      if (eski?.resim && eski.resim !== resim) await db.storage.from(BUCKET).remove([eski.resim]);
      return { tamam: true };
    }

    case "yk_iletisim_sil": {
      yonetici();
      const { data: x } = await db.from("yk_iletisim").select("id, resim").eq("id", Number(g.id)).maybeSingle();
      if (!x) throw new Hata("Kişi bulunamadı.");
      await db.from("yk_iletisim").delete().eq("id", x.id);
      if (x.resim) await db.storage.from(BUCKET).remove([x.resim]);
      return { tamam: true };
    }

    case "personel_mesai": {
      yonetici(); // mesai saatlerini yalnızca YK Başkanı değiştirir
      const mesai = String(g.mesai ?? "").replace(/\r/g, "").trim().slice(0, 800);
      const { error } = await db.from("ayarlar").upsert({ ad: "personel_mesai", deger: mesai });
      if (error) throw error;
      return { tamam: true };
    }

    case "personel_kaydet": {
      if (!PERSONEL_DUZENLEYEN.includes(rol)) throw new Hata("Personeli yalnızca YK Başkanı, muhasebe, müdür ve şef düzenler.", 403);
      const ad = temiz(g.ad, 80), gorev = temiz(g.gorev, 80);
      if (!ad) throw new Hata("Personelin adını yazın.");
      const telefon = kartTelefonu(g.telefon);
      const id = g.id ? Number(g.id) : null;
      const { data: eski } = id ? await db.from("personel").select("resim").eq("id", id).maybeSingle() : { data: null };
      if (id && !eski) throw new Hata("Personel bulunamadı.");
      let resim = eski?.resim ?? null;
      if (g.resim_sil === true) resim = null;
      if (g.resim) {
        const yol = temiz(g.resim, 200);
        if (!/^personel\/[0-9a-f-]+\.jpg$/.test(yol)) throw new Hata("Fotoğraf yüklenemedi, tekrar deneyin.");
        resim = yol;
      }
      const kayit: Record<string, unknown> = { ad, gorev: gorev || null, telefon: telefon || null, resim, guncelleyen: u.ad, updated_at: new Date().toISOString() };
      kayit.bolum = "genel"; // personel tek listede
      if (!id) { // yeni personel sıranın en altına eklenir (güvenlik yine onun altında listelenir)
        const { data: son, error: sonHata } = await db.from("personel").select("sira").order("sira", { ascending: false }).limit(1).maybeSingle();
        if (sonHata) throw sonHata;
        kayit.sira = (son?.sira ?? 0) + 1;
      }
      const { error } = id ? await db.from("personel").update(kayit).eq("id", id) : await db.from("personel").insert(kayit);
      if (error) throw error;
      if (eski?.resim && eski.resim !== resim) await db.storage.from(BUCKET).remove([eski.resim]);
      return { tamam: true };
    }

    case "personel_sira": {
      // Personelin sırası (2026-11-30, kullanıcı isteği): telefon yeni sırayı id listesi olarak gönderir
      if (!PERSONEL_DUZENLEYEN.includes(rol)) throw new Hata("Personelin sırasını yalnızca YK Başkanı, muhasebe, müdür ve şef değiştirir.", 403);
      const ids = (Array.isArray(g.ids) ? g.ids : []).map(Number).filter((x: number) => Number.isInteger(x) && x > 0).slice(0, 500);
      if (!ids.length) throw new Hata("Sıra kaydedilemedi.");
      for (const [i, id] of ids.entries()) await db.from("personel").update({ sira: i + 1 }).eq("id", id);
      return { tamam: true };
    }

    case "personel_sil": {
      if (!PERSONEL_DUZENLEYEN.includes(rol)) throw new Hata("Personeli yalnızca YK Başkanı, muhasebe, müdür ve şef siler.", 403);
      const { data: x } = await db.from("personel").select("id, resim").eq("id", Number(g.id)).maybeSingle();
      if (!x) throw new Hata("Personel bulunamadı.");
      await db.from("personel").delete().eq("id", x.id);
      if (x.resim) await db.storage.from(BUCKET).remove([x.resim]);
      return { tamam: true };
    }

    case "aidat_kaydet": {
      if (!AIDAT_EKLEYEN.includes(rol)) throw new Hata("Aidat tablosunu yalnızca YK Başkanı değiştirir.", 403);
      const kolonlar = (Array.isArray(g.kolonlar) ? g.kolonlar : []).map((k: unknown) => temiz(k, 60));
      if (!kolonlar.length || kolonlar.length > 8) throw new Hata("Tabloda en az 1, en çok 8 sütun olabilir.");
      if (kolonlar.some((k: string) => !k)) throw new Hata("Her sütunun bir adı olmalı.");
      if (!Array.isArray(g.satirlar) || g.satirlar.length !== 12) throw new Hata("Tabloda 12 ay olmalı.");
      const satirlar = g.satirlar.map((r: unknown) => kolonlar.map((_: string, i: number) => {
        const v = Array.isArray(r) ? r[i] : null;
        if (v === null || v === undefined || v === "") return null;
        const n = Number(v);
        if (!Number.isFinite(n) || Math.abs(n) > 1e9) throw new Hata("Tutarlardan biri geçersiz.");
        return Math.round(n * 100) / 100;
      }));
      const baslik = temiz(g.baslik, 120) || null;
      const { error } = await db.from("aidat_tablosu").upsert({ id: 1, baslik, kolonlar, satirlar, guncelleyen: u.ad, updated_at: new Date().toISOString() });
      if (error) throw error;
      if (g.bildir === true) await duyur("hepsi", "💳 Aidat tablosu güncellendi", `${baslik || "Yıl içindeki ödemeler güncellendi."} Aidat bölümünden bakabilirsiniz.`, { sayfa: "aidat" });
      return { tamam: true };
    }

    case "aidat_ekle": {
      if (rol !== "baskan") throw new Hata("Aidat resmini yalnızca YK Başkanı ekler.", 403);
      const yol = temiz(g.yol, 200);
      if (!yol.startsWith("aidat/")) throw new Hata("Resim yüklenemedi, tekrar deneyin.");
      const baslik = temiz(g.baslik, 120);
      const { error } = await db.from("aidat_resimleri").insert({ yol, baslik: baslik || null, ekleyen: u.ad });
      if (error) throw error;
      if (g.bildir === true) await duyur("hepsi", "💳 Aidat bilgisi eklendi", `${baslik || "Yıl içindeki ödemeler güncellendi."} Aidat bölümünden bakabilirsiniz.`, { sayfa: "aidat" });
      return { tamam: true };
    }

    case "aidat_sil": {
      if (rol !== "baskan") throw new Hata("Aidat resmini yalnızca YK Başkanı siler.", 403);
      const { data: x } = await db.from("aidat_resimleri").select("id, yol").eq("id", g.id).maybeSingle();
      if (!x) throw new Hata("Resim bulunamadı.");
      await db.storage.from(BUCKET).remove([x.yol]);
      await db.from("aidat_resimleri").delete().eq("id", x.id);
      return { tamam: true };
    }

    // ---------- Restoran: paylaşımlar (görsel, metin, PDF) ve sipariş telefonu ----------
    // ---------- Duyurular: yalnızca YK Başkanı paylaşır, herkes görür, her paylaşım herkese bildirilir ----------
    case "duyuru_liste": {
      eskiPaylasimlariSil().catch(() => {});
      const { data: hepsi, error } = await db.from("restoran_paylasim").select("*").eq("bolum", "duyuru").order("created_at", { ascending: false }).limit(100);
      const data = (hepsi ?? []).filter((x: any) => (!x.onay_bekliyor || rol === "baskan" || x.cihaz === u.cihaz) && !paylasimEskidi(x));
      if (error) throw error;
      const yollar = (data ?? []).flatMap(dosyaYollari);
      const { data: u2 } = yollar.length ? await db.storage.from(BUCKET).createSignedUrls(yollar, 60 * 60 * 6) : { data: [] };
      const harita = new Map((u2 ?? []).map((d: any) => [d.path, d.signedUrl]));
      return {
        paylasimlar: (data ?? []).map((x: any) => ({ id: x.id, tur: x.tur, metin: x.metin, dosya_adi: x.dosya_adi ?? null, onizleme: x.onizleme_yol ? harita.get(x.onizleme_yol) ?? null : null, created_at: x.created_at, silinme_at: paylasimSilinme(x),
          ekleyen: DUYURU_EKLEYEN[x.rol] ?? "Kooperatif Yönetimi", stil: x.stil ?? null, url: x.yol ? harita.get(x.yol) ?? null : null,
          onay_bekliyor: !!x.onay_bekliyor, onaylayabilir: rol === "baskan" && !!x.onay_bekliyor,
          silebilir: rol === "baskan" || ((rol === "yonetim" || ONAYLI_DUYURU.includes(rol)) && x.cihaz === u.cihaz) })),
        yonetir: DUYURU_YAZAN(rol),
        onayli_paylasir: ONAYLI_DUYURU.includes(rol),
      };
    }

    case "duyuru_paylas": {
      if (!DUYURU_YAZAN(rol)) throw new Hata("Duyuruyu yalnızca YK Başkanı, YK üyeleri, müdür ve animatör paylaşır.", 403);
      const onayBekler = ONAYLI_DUYURU.includes(rol); // animatör ve müdürün duyurusu YK Başkanı onaylayınca yayına girer
      if (g.tur === "video") throw new Hata(VIDEO_YOK);
      const tur = ["gorsel", "metin", "pdf", "excel"].includes(g.tur) ? g.tur : "";
      if (!tur) throw new Hata("Duyuru türünü seçin.");
      const metin = temiz(g.metin, 3000);
      const yol = tur === "metin" ? null : temiz(g.yol, 200);
      if (tur === "metin" && !metin) throw new Hata("Duyuru metnini yazın.");
      if (tur !== "metin" && !yol?.startsWith("duyuru/")) throw new Hata("Dosya yüklenemedi, tekrar deneyin.");
      // Taziye duyurusu (siyah kart, taziye müziği): yalnız YK Başkanı (2026-12-02, kullanıcı isteği)
      const stil = g.stil === "taziye" && rol === "baskan" && tur === "gorsel" ? "taziye" : null;
      const { data: p, error } = await db.from("restoran_paylasim").insert({ bolum: "duyuru", tur, metin: metin || null, yol, dosya_adi: dosyaAdi(g, tur), onizleme_yol: onizlemeYol(g, tur, "duyuru"), ekleyen: u.ad, rol, cihaz: u.cihaz, onay_bekliyor: onayBekler, stil }).select("id").single();
      if (error) throw error;
      if (onayBekler) {
        await duyur(["baskan"], "📢 Onayınızı bekleyen duyuru", `${DUYURU_EKLEYEN[rol] ?? ROL_ADI[rol]} (${u.ad}): ${(metin || "Dosyalı duyuru").replace(/\*\*/g, "").slice(0, 150)}`, { sayfa: "duyuru" });
        return { id: p.id, onay_bekliyor: true };
      }
      let resim: string | null = null;
      if (tur === "gorsel" && yol) { const { data: s } = await db.storage.from(BUCKET).createSignedUrl(yol, 60 * 60 * 24); resim = s?.signedUrl ?? null; }
      const ek = { gorsel: " (görsel)", metin: "", pdf: " (PDF)", excel: " (Excel)", video: " (video)" }[tur as "gorsel"];
      // Gönderen YK Başkanı de alır: duyurunun gittiğini kendi telefonunda görür
      const giden = await duyur("hepsi", stil ? "🖤 Vefat ve Taziye" : `📢 Duyuru${ek}`, (metin || "Duyurular bölümünde yeni bir duyuru var.").replace(/\*\*/g, "").slice(0, 180), { sayfa: "duyuru", resim, vurgu: [p.id] });
      return { id: p.id, ...giden };
    }

    case "duyuru_onayla": {
      // Animatör, müdür ve muhasebenin duyurusu: YK Başkanı onaylarsa herkese yayınlanır, reddederse silinir
      yonetici();
      const { data: x } = await db.from("restoran_paylasim").select("id, tur, metin, yol, onizleme_yol, cihaz").eq("id", Number(g.id)).eq("bolum", "duyuru").eq("onay_bekliyor", true).maybeSingle();
      if (!x) throw new Hata("Onay bekleyen duyuru bulunamadı.");
      if (g.onay === true) {
        await db.from("restoran_paylasim").update({ onay_bekliyor: false, created_at: new Date().toISOString() }).eq("id", x.id);
        let resim: string | null = null;
        if (x.tur === "gorsel" && x.yol) { const { data: im } = await db.storage.from(BUCKET).createSignedUrl(x.yol, 60 * 60 * 24); resim = im?.signedUrl ?? null; }
        const ek = ({ gorsel: " (görsel)", metin: "", pdf: " (PDF)", excel: " (Excel)", video: " (video)" } as Record<string, string>)[x.tur] ?? "";
        const giden = await duyur("hepsi", `📢 Duyuru${ek}`, (x.metin || "Duyurular bölümünde yeni bir duyuru var.").replace(/\*\*/g, "").slice(0, 180), { sayfa: "duyuru", resim, vurgu: [x.id] });
        if (x.cihaz) await duyur({ cihaz: x.cihaz }, "✅ Duyurunuz yayınlandı", "Yönetim Kurulu Başkanı duyurunuzu onayladı; herkese bildirildi.", { sayfa: "duyuru" });
        return { tamam: true, ...giden };
      }
      if (x.yol) await db.storage.from(BUCKET).remove(dosyaYollari(x));
      await db.from("restoran_paylasim").delete().eq("id", x.id);
      if (x.cihaz) await duyur({ cihaz: x.cihaz }, "Duyurunuz yayınlanmadı", "Yönetim Kurulu Başkanı duyurunuzu onaylamadı.", { sayfa: "duyuru" });
      return { tamam: true };
    }

    case "duyuru_sil": {
      if (!DUYURU_YAZAN(rol)) throw new Hata("Duyuruyu yalnızca YK Başkanı, YK üyeleri, müdür ve animatör siler.", 403);
      const { data: x } = await db.from("restoran_paylasim").select("id, yol, onizleme_yol, cihaz").eq("id", g.id).eq("bolum", "duyuru").maybeSingle();
      if (!x) throw new Hata("Duyuru bulunamadı.");
      if (rol !== "baskan" && x.cihaz !== u.cihaz) throw new Hata("Yalnızca kendi paylaştığınız duyuruyu silebilirsiniz; YK Başkanı her duyuruyu silebilir.", 403);
      if (x.yol) await db.storage.from(BUCKET).remove(dosyaYollari(x));
      await db.from("restoran_paylasim").delete().eq("id", x.id);
      return { tamam: true };
    }

    case "duyuru_yz": {
      // Duyuru yazanlar: metni düzelt ya da görsel için sahne + başlık çıkar (görseli telefon çizdirir)
      if (!DUYURU_YAZAN(rol)) throw new Hata("Bu özellik yalnızca duyuru girebilenlerde var.", 403);
      const metin = temiz(g.metin, 3000);
      if (!metin) throw new Hata("Önce duyuru metnini yazın.");
      if (g.is === "duzelt") {
        const ham = await gemini(YZ_DUZELT, metin, true);
        let v: any = null; try { v = JSON.parse(ham.replace(/^```(json)?|```$/g, "").trim()); } catch { v = { metin: ham, uyari: "" }; }
        return { metin: String(v?.metin || "").slice(0, 3000), uyari: String(v?.uyari || "").slice(0, 400) };
      }
      if (g.is === "gorsel") {
        try {
          const ham = await gemini(YZ_GORSEL, metin, true);
          const v = JSON.parse(ham.replace(/^```(json)?|```$/g, "").trim());
          return { sahne: String(v.sahne || "").slice(0, 400), baslik: String(v.baslik || "").slice(0, 40), alt: String(v.alt || "").slice(0, 80), yz: true };
        } catch {
          // Anahtar yoksa ya da yanıt bozuksa görsel yine yapılır: genel sahne, başlık metnin ilk satırından
          return { sahne: "cheerful sunny day at an Aegean seaside residential complex with a swimming pool and gardens, festive mood, no text, no letters, no logos",
            baslik: (() => { // hitap satırını atla; kısa bir başlık yoksa genel başlık
              const satir = metin.split(/[\n.!]/).map((x: string) => x.trim()).find((x: string) => x && !/ortaklar|değerli|sayın/i.test(x)) || "";
              return satir && satir.length <= 28 ? satir : "Sporkent Duyurusu"; })(), alt: "", yz: false };
        }
      }
      throw new Hata("Geçersiz istek.");
    }

    // ---------- Kullanım: bölüm açılışlarını sayar; rapor yalnızca YK Başkanında ----------
    case "kullanim": {
      const bolum = temiz(g.bolum, 30);
      if (KULLANIM_BOLUMLERI.includes(bolum) && bolum !== "acilis") await db.rpc("kullanim_say", { p_cihaz: u.cihaz, p_bolum: bolum });
      return { tamam: true };
    }

    case "kullanim_raporu": {
      const raporGrup = (x: any) => { const un = x.unvan ?? ""; return /Yakını/.test(un) ? "Ortak yakını" : /No'lu Ortak$/.test(un) ? "Ortak" : un || (ROL_ADI[x.rol as Rol] ?? x.rol); };
      yonetici();
      const gun = [1, 7, 30].includes(Number(g.gun)) ? Number(g.gun) : 30;
      // 2026-12-15 (YK Başkanı kararı): bakılan kullanım kayıtları saklanmaz; bakıldıktan 1 saat sonra silinir (bakilanlariSil)
      if (!testCihaz(u.cihaz)) await db.from("ayarlar").upsert({ ad: "kullanim_bakildi", deger: JSON.stringify(new Date().toISOString()) });
      const simdi = Date.now();
      const bas = new Date(simdi + 3 * 3600e3 - (gun - 1) * 86400e3).toISOString().slice(0, 10); // Türkiye günü
      const { data: uy, error } = await db.from("uyeler").select("cihaz, ad, rol, unvan, durum, dogrulama, created_at, son_gorulme, kurulu").neq("durum", "cikarildi");
      if (error) throw error;
      const smsB = await smsBasvurular();
      const kisiler = (uy ?? []).filter((x: any) => !testCihaz(x.cihaz) && !basvuruDustu(x, smsB));
      const { data: ab } = await db.from("abonelikler").select("cihaz");
      const aboneler = new Set((ab ?? []).map((x: any) => x.cihaz));
      // Kullanım satırları sayfa sayfa okunur
      let ku: any[] = [];
      for (let i = 0; ; i += 1000) {
        const { data: p, error: e2 } = await db.from("kullanim").select("cihaz, bolum, sayi").gte("gun", bas).range(i, i + 999);
        if (e2) throw e2;
        ku = ku.concat(p ?? []);
        if ((p ?? []).length < 1000) break;
      }
      ku = ku.filter((x) => !testCihaz(x.cihaz));
      const bolumler: Record<string, { acilis: number; kisi: Set<string> }> = {};
      const kisiAcilis = new Map<string, number>(), kisiBolum = new Map<string, Record<string, number>>();
      for (const x of ku) {
        if (x.bolum === "acilis") { kisiAcilis.set(x.cihaz, (kisiAcilis.get(x.cihaz) ?? 0) + x.sayi); continue; }
        if (x.bolum === "ana") continue;
        (bolumler[x.bolum] ??= { acilis: 0, kisi: new Set() }).acilis += x.sayi;
        bolumler[x.bolum].kisi.add(x.cihaz);
        const kb = kisiBolum.get(x.cihaz) ?? {}; kb[x.bolum] = (kb[x.bolum] ?? 0) + x.sayi; kisiBolum.set(x.cihaz, kb);
      }
      const once = (s: number) => kisiler.filter((x: any) => x.durum === "onayli" && x.son_gorulme && simdi - Date.parse(x.son_gorulme) < s * 3600e3).length;
      return {
        gun,
        ozet: {
          kayitli: kisiler.filter((x: any) => x.durum === "onayli").length,
          bekleyen: kisiler.filter((x: any) => x.durum === "bekliyor").length,
          kurulu: kisiler.filter((x: any) => x.durum === "onayli" && x.kurulu).length,
          bildirim: kisiler.filter((x: any) => x.durum === "onayli" && aboneler.has(x.cihaz)).length,
          aktif_24s: once(24), aktif_7g: once(24 * 7), aktif_30g: once(24 * 30),
          donemde_acan: kisiAcilis.size,
          acilis: [...kisiAcilis.values()].reduce((a, b) => a + b, 0),
        },
        roller: Object.entries(kisiler.filter((x: any) => x.durum === "onayli").reduce((m: Record<string, number>, x: any) => {
          const k = raporGrup(x);
          m[k] = (m[k] ?? 0) + 1; return m;
        }, {})).sort((a, b) => b[1] - a[1]),
        bekleyenler: kisiler.filter((x: any) => x.durum === "bekliyor").map((x: any) => ({ ad: x.ad, unvan: x.unvan ?? ROL_ADI[x.rol as Rol] ?? x.rol, kayit: x.created_at })),
        bolumler: Object.entries(bolumler).map(([b, v]) => ({ bolum: b, acilis: v.acilis, kisi: v.kisi.size })).sort((a, b) => b.acilis - a.acilis),
        kisiler: kisiler.filter((x: any) => x.durum === "onayli")
          .map((x: any) => {
            const kb = kisiBolum.get(x.cihaz) ?? {};
            const enCok = Object.entries(kb).sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
            return { ad: x.ad, unvan: x.unvan ?? ROL_ADI[x.rol as Rol] ?? x.rol, grup: raporGrup(x), son_gorulme: x.son_gorulme, kayit: x.created_at,
              kurulu: !!x.kurulu, bildirim: aboneler.has(x.cihaz), acilis: kisiAcilis.get(x.cihaz) ?? 0, en_cok: enCok };
          })
          .sort((a: any, b: any) => (Date.parse(b.son_gorulme ?? 0) || 0) - (Date.parse(a.son_gorulme ?? 0) || 0)),
      };
    }

    // ---------- Muhasebe: yönetim görür; muhasebe ve YK Başkanı paylaşır (görsel, metin, PDF) ----------
    case "muhasebe_liste": {
      if (!MUHASEBE_GOREN.includes(rol)) throw new Hata("Muhasebe bölümünü yalnızca YK Başkanı, yönetim kurulu ve muhasebe görür.", 403);
      const alt = muhasebeAlt(g.alt);
      const { data, error } = await db.from("restoran_paylasim").select("*").eq("bolum", alt.bolum).order("created_at", { ascending: false }).limit(100);
      if (error) throw error;
      const yollar = (data ?? []).flatMap(dosyaYollari);
      const { data: u2 } = yollar.length ? await db.storage.from(BUCKET).createSignedUrls(yollar, 60 * 60 * 6) : { data: [] };
      const harita = new Map((u2 ?? []).map((d: any) => [d.path, d.signedUrl]));
      return {
        paylasimlar: (data ?? []).map((x: any) => ({ id: x.id, tur: x.tur, metin: x.metin, dosya_adi: x.dosya_adi ?? null, onizleme: x.onizleme_yol ? harita.get(x.onizleme_yol) ?? null : null, created_at: x.created_at,
          ekleyen: x.rol === "baskan" ? "Kooperatif Yönetimi" : "Muhasebe", url: x.yol ? harita.get(x.yol) ?? null : null })),
        yonetir: MUHASEBE_PAYLASAN.includes(rol) && !!u.program,
        silebilir: MUHASEBE_SILEN.includes(rol),
        masraf: await masrafDurumu(MASRAF_ALT.bolum),
        alt: alt.ad,
      };
    }

    case "muavin_kod_al": {
      // Telefondaki YK Başkanı / muhasebe, bilgisayardaki yükleme sayfası için 30 dakikalık kod alır
      if (!MUAVIN_YUKLEYEN.includes(rol)) throw new Hata("Muavini yalnızca muhasebe ve YK Başkanı yükler.", 403);
      await db.from("muavin_kodlari").delete().or(`son.lt.${new Date().toISOString()},cihaz.eq.${u.cihaz}`);
      const kod = gucluKod("m");
      const son = new Date(Date.now() + 30 * 60000).toISOString();
      const { error } = await db.from("muavin_kodlari").insert({ kod, cihaz: u.cihaz, ad: u.ad, rol, yukleme_id: crypto.randomUUID(), son });
      if (error) throw error;
      return { kod, son };
    }

    case "muavin_bilgisayarlar": {
      if (!MUAVIN_YUKLEYEN.includes(rol)) throw new Hata("Bu işlem size açık değil.", 403);
      const { data } = await db.from("muavin_bilgisayarlar").select("id, ad, baglayan, son_kullanim, created_at").order("created_at");
      return { bilgisayarlar: data ?? [] };
    }

    case "muavin_bilgisayar_sil": {
      if (!MUAVIN_YUKLEYEN.includes(rol)) throw new Hata("Bu işlem size açık değil.", 403);
      await db.from("muavin_bilgisayarlar").delete().eq("id", Number(g.id));
      return { tamam: true };
    }

    case "muavin_liste": {
      // YK Başkanı, YK ve muhasebe: bütün ortakların muavin özeti
      if (!MUAVIN_GOREN.includes(rol)) throw new Hata("Ortak muavinlerini yalnızca YK Başkanı, YK ve muhasebe görür.", 403);
      const { data, error } = await db.from("muavinler").select("ortak_no, ad, bilgi, toplam, yuklendi_at, yukleyen").order("ortak_no");
      if (error) throw error;
      const ilk = data?.[0];
      return { yukleyebilir: MUAVIN_YUKLEYEN.includes(rol), muavinler: (data ?? []).map(muavinOzet),
        hizmet_engel: await hizmetEngelliler(), engel_degistirir: MUAVIN_YUKLEYEN.includes(rol),
        bilgi: ilk ? { hesap_tarihi: ilk.bilgi?.hesap_tarihi ?? "", yuklendi_at: ilk.yuklendi_at, yukleyen: ilk.yukleyen, adet: data!.length } : null };
    }

    case "borc_ihtar_liste": {
      if (!MUAVIN_YUKLEYEN.includes(rol)) throw new Hata("Borç ihtarını yalnızca YK Başkanı ve muhasebe görür.", 403);
      // Sınır saklanmaz, uygulama her listelemede gönderir (2026-12-15). Eski sürümler "tutar" göndermez: onlar için kayıtlı sınır
      const esik = (g.tutar === undefined ? Number((await ayarJson("borc_esigi"))?.tutar)
        : Number(String(g.tutar).replace(/\./g, "").replace(",", "."))) || 0;
      const gonderilen = (await ayarJson("borc_ihtar_kayit")) ?? {};
      const { data, error } = await db.from("muavinler").select("ortak_no, ad, bilgi, toplam").order("ortak_no");
      if (error) throw error;
      const ortaklar = esik > 0 ? (data ?? []).filter((m: any) => Number(m.toplam?.bakiye) > esik)
        .map((m: any) => ({ ortak_no: m.ortak_no, ad: m.ad, borc: Number(m.toplam?.bakiye), hesap_tarihi: m.bilgi?.hesap_tarihi ?? "", son_ihtar: gonderilen[m.ortak_no] ?? null }))
        .sort((a: any, b: any) => b.borc - a.borc) : [];
      // 5 günü dolan ihtarlar: ihtardaki ve şimdiki (son hesap özetindeki) borç yan yana
      const guncel = new Map((data ?? []).map((m: any) => [m.ortak_no, m]));
      const bekleyen = (await ihtarBekleyenler()).map((x: any) => ({ ortak_no: x.ortak_no, ad: guncel.get(x.ortak_no)?.ad ?? "", ihtar_tarih: x.tarih, ihtar_borc: x.borc ?? null,
        guncel_borc: guncel.has(x.ortak_no) ? Number(guncel.get(x.ortak_no).toplam?.bakiye) : null })).sort((a: any, b: any) => a.ortak_no - b.ortak_no);
      return { esik, ortaklar, bekleyen, ihtar_gun: IHTAR_GUN, hesap_tarihi: data?.[0]?.bilgi?.hesap_tarihi ?? "" };
    }

    case "borc_esigi_kaydet": {
      if (!MUAVIN_YUKLEYEN.includes(rol)) throw new Hata("Borç sınırını yalnızca YK Başkanı ve muhasebe girer.", 403);
      const tutar = Math.round(Number(String(g.tutar ?? "").replace(/\./g, "").replace(",", ".")) * 100) / 100;
      if (!Number.isFinite(tutar) || tutar < 1 || tutar > 100_000_000) throw new Hata("Borç sınırını TL olarak yazın (örn. 10.000).");
      const { error } = await db.from("ayarlar").upsert({ ad: "borc_esigi", deger: JSON.stringify({ tutar, kim: u.ad, tarih: new Date().toISOString() }) });
      if (error) throw error;
      return { esik: tutar };
    }

    case "borc_ihtar_gonderildi": {
      // SMS telefonun kendi uygulamasından gider; burada yalnız "ne zaman gönderildi" kaydı tutulur
      if (!MUAVIN_YUKLEYEN.includes(rol)) throw new Hata("Yetkiniz yok.", 403);
      const no = Number(g.ortak_no);
      if (!Number.isInteger(no) || no < 1 || no > 9999) throw new Hata("Ortak numarası geçersiz.");
      const k = (await ayarJson("borc_ihtar_kayit")) ?? {};
      k[no] = { tarih: new Date().toISOString(), gonderen: u.ad, borc: Number(g.borc) || null };
      await db.from("ayarlar").upsert({ ad: "borc_ihtar_kayit", deger: JSON.stringify(k) });
      return { son_ihtar: k[no] };
    }

    case "borc_ihtar_sonuc": {
      // 5 gün sonra: "Ödedi" ya da "Ödemedi". Ödemedi → ana sözleşme md. 22: uygulama erişimi kesilir ve müdür/şefe "su kesilecek" YK iş emri açılır
      if (!MUAVIN_YUKLEYEN.includes(rol)) throw new Hata("Bunu yalnızca YK Başkanı ve muhasebe işaretler.", 403);
      const no = Number(g.ortak_no);
      if (!Number.isInteger(no) || no < 1 || no > 9999) throw new Hata("Ortak numarası geçersiz.");
      const k = (await ayarJson("borc_ihtar_kayit")) ?? {};
      if (!k[no]?.tarih) throw new Hata("Bu ortağa gönderilmiş ihtar bulunamadı.", 404);
      if (k[no].sonuc) throw new Hata("Bu ihtarın sonucu zaten işaretlendi.");
      const odendi = !!g.odendi;
      let isEmri: number | null = null;
      if (!odendi) {
        const l = await hizmetEngelliler();
        l[String(no)] = { tarih: new Date().toISOString(), isaretleyen: u.ad };
        { const { error } = await db.from("ayarlar").upsert({ ad: "hizmet_engelli", deger: JSON.stringify(l) }); if (error) throw error; }
        const { data: m } = await db.from("muavinler").select("ad").eq("ortak_no", no).maybeSingle();
        const ihtar = new Date(k[no].tarih).toLocaleDateString("tr-TR", { timeZone: "Europe/Istanbul" });
        const kayit = { bildiren: u.ad, cihaz: u.cihaz, gizli: true, onay_durumu: "onayli", temsilci_id: null, foto_once: null,
          yer: `${no} No'lu ortak${m?.ad ? " · " + m.ad : ""}`.slice(0, 200),
          sorun: `Su kesilecek. Ana sözleşmenin 22. maddesi gereğince: ${ihtar} tarihli borç ihtarına rağmen ${IHTAR_GUN} gün içinde ödeme yapılmadı. Suyu kesince fotoğrafla kapatın.`,
          son_tarih: sonGun(new Date(), 2) };
        const { data: kd, error } = await db.from("kayitlar").insert(kayit).select().single();
        if (error) throw error;
        isEmri = kd.no;
        await duyur(kimeBildir(kd), `🔒 Yönetim İş Emri ${kd.no}`, `${kayit.yer}: Su kesilecek (ana sözleşme md. 22)`.slice(0, 180), { kayitId: kd.id }).catch(() => {});
      }
      k[no] = { ...k[no], sonuc: odendi ? "odendi" : "odenmedi", sonuc_tarih: new Date().toISOString(), sonuc_kim: u.ad, is_emri: isEmri };
      await db.from("ayarlar").upsert({ ad: "borc_ihtar_kayit", deger: JSON.stringify(k) });
      return { sonuc: k[no].sonuc, is_emri: isEmri };
    }

    case "hizmet_engel_kaydet": {
      // YK Başkanı ve muhasebe: borcu nedeniyle hizmeti (uygulama erişimi) kesilecek ortağı işaretler / engeli kaldırır
      if (!MUAVIN_YUKLEYEN.includes(rol)) throw new Hata("Hizmet engelini yalnızca YK Başkanı ve muhasebe değiştirir.", 403);
      const no = Number(g.ortak_no);
      if (!Number.isInteger(no) || no < 1 || no > 9999) throw new Hata("Ortak numarası geçersiz.");
      const l = await hizmetEngelliler();
      const onceki = l[String(no)];
      if (g.engel) l[String(no)] = { tarih: new Date().toISOString(), isaretleyen: u.ad }; else delete l[String(no)];
      const { error } = await db.from("ayarlar").upsert({ ad: "hizmet_engelli", deger: JSON.stringify(l) });
      if (error) throw error;
      // Hizmet açılınca (ödeme geldi): açık "Su kesilecek" YK iş emri ödeme nedeniyle kendiliğinden "Yapıldı" kapanır, ilgililere bildirilir.
      // Su o arada kesilmişse (iş emri zaten kapanmış) müdür ve şefe "Su açılacak" iş emri açılır.
      const kapanan: number[] = []; let suAc: number | null = null;
      if (!g.engel && onceki) {
        const { data: acik } = await db.from("kayitlar").select("id, no, yer, gizli").eq("gizli", true).neq("durum", "tamam")
          .ilike("yer", `${no} No'lu ortak%`).ilike("sorun", "Su kesilecek%");
        for (const k of acik ?? []) {
          const sonuc = `Ortak borcunu ödediği için ${u.ad} hizmeti yeniden açtı; su kesilmeyecek. İş emri kendiliğinden kapatıldı.`;
          const { data: kd } = await db.from("kayitlar").update({ durum: "tamam", sonuc, kapatan: u.ad, kapanis_at: new Date().toISOString() })
            .eq("id", k.id).neq("durum", "tamam").select().maybeSingle();
          if (!kd) continue;
          kapanan.push(kd.no);
          await duyur(kimeBildir(kd), `Yapıldı (ödeme) • ${kd.yer}`.slice(0, 80), sonuc.slice(0, 180), { kayitId: kd.id }).catch(() => {});
        }
        if (!kapanan.length) {
          const { data: kesildi } = await db.from("kayitlar").select("id, no").eq("gizli", true).eq("durum", "tamam")
            .ilike("yer", `${no} No'lu ortak%`).ilike("sorun", "Su kesilecek%").gte("kapanis_at", onceki.tarih).limit(1).maybeSingle();
          if (kesildi) {
            const { data: m } = await db.from("muavinler").select("ad").eq("ortak_no", no).maybeSingle();
            const kayit = { bildiren: u.ad, cihaz: u.cihaz, gizli: true, onay_durumu: "onayli", temsilci_id: null, foto_once: null,
              yer: `${no} No'lu ortak${m?.ad ? " · " + m.ad : ""}`.slice(0, 200),
              sorun: `Su açılacak. Ortak borcunu ödedi; ${kesildi.no} No'lu iş emriyle kesilen suyu yeniden açın. Açınca fotoğrafla kapatın.`,
              son_tarih: sonGun(new Date(), 1) };
            const { data: yd, error: ye } = await db.from("kayitlar").insert(kayit).select().single();
            if (!ye && yd) {
              suAc = yd.no;
              await duyur(kimeBildir(yd), `🔒 Yönetim İş Emri ${yd.no}`, `${kayit.yer}: Su açılacak (borç ödendi)`.slice(0, 180), { kayitId: yd.id }).catch(() => {});
            }
          }
        }
      }
      // Saklama süresi için borcun kapandığı an (aydınlatma metni md. 7: kapandıktan 6 ay sonra silinir)
      if (!g.engel && onceki) {
        const ik = (await ayarJson("borc_ihtar_kayit")) ?? {};
        if (ik[no]) { ik[no] = { ...ik[no], kapandi: new Date().toISOString() }; await db.from("ayarlar").upsert({ ad: "borc_ihtar_kayit", deger: JSON.stringify(ik) }); }
      }
      return { hizmet_engel: l, kapanan, su_ac: suAc };
    }

    case "muavin_benim": {
      // Kişinin yalnızca kendi hesap özetleri
      const h = await hesapNolari(u);
      if (!h.nolar.length) return { hak: false, neden: h.neden ?? "Adınız kooperatifin ortak listesinde bulunamadığı için hesap özetinizi gösteremiyoruz. Lütfen muhasebeyle görüşün.",
        dogrulama: h.dogrulama ? smsDurumu(await smsTalebi(u.cihaz)) : undefined };
      const { data } = await db.from("muavinler").select("ortak_no, ad, bilgi, toplam, yuklendi_at").in("ortak_no", h.nolar).order("ortak_no");
      return { hak: true, muavinler: (data ?? []).map((m: any) => ({ ...muavinOzet(m), yuklendi_at: m.yuklendi_at })) };
    }

    case "muavin_pdf": {
      // Ortak kendi muavinini; YK Başkanı, YK ve muhasebe istediği ortağınkini açar. Her açılış kaydedilir.
      let no: number;
      if (MUAVIN_GOREN.includes(rol)) {
        no = Number(g.ortak_no);
        if (!Number.isInteger(no) || no < 1) throw new Hata("Ortak numarası geçersiz.");
      } else {
        const h = await hesapNolari(u);
        if (!h.nolar.length) throw new Hata(h.neden ?? "Bu hesap özetini göremezsiniz.", 403);
        no = h.nolar.includes(Number(g.ortak_no)) ? Number(g.ortak_no) : h.nolar[0];
      }
      const { data: m } = await db.from("muavinler").select("*").eq("ortak_no", no).maybeSingle();
      if (!m) throw new Hata("Bu ortak için yüklenmiş muavin yok.", 404);
      const url = await muavinPdfAdresi(m);
      await db.from("muavin_gorulme").insert({ ortak_no: no, cihaz: u.cihaz, ad: u.ad, rol });
      return { url };
    }

    case "mis_takip": {
      if (!MIS_GOREN.includes(rol)) throw new Hata("Muhasebe Rutin İşleri YK Başkanı, YK üyeleri, müdür ve muhasebe görür.", 403);
      const ay = ayGecerli(g.ay) ? String(g.ay) : sonGun(new Date(), 0).slice(0, 7);
      const kalemler = await misKalemleri();
      // Aylık işaretler "YYYY-AA", haftalık işlerinkiler "YYYY-AA-GG"
      const { data } = await db.from("muhasebe_is_takip").select("ay, kalem, yapildi_at, yapan").or(`ay.eq.${ay},ay.like.${ay}-*`);
      const d = new Map((data ?? []).map((x: any) => [x.ay + "|" + x.kalem, x]));
      const ek = (kod: string, an = ay) => { const x = d.get(an + "|" + kod); return { yapildi_at: x?.yapildi_at ?? null, yapan: x?.yapildi_at ? x?.yapan ?? null : null }; };
      // Sonraki aylara ait "yapıldı" işaretleri: birleşik listede ileri tarihli kalemler için
      const { data: ileri } = await db.from("muhasebe_is_takip").select("ay, kalem, yapildi_at, yapan").gt("ay", ay + "-99").not("yapildi_at", "is", null).limit(500);
      return { ay, bugun: sonGun(new Date(), 0), isaretler: MIS_ISARETLEYEN.includes(rol), duzenler: rol === "baskan", ileri_isaretler: ileri ?? [], geciken: await misGecikenler().catch(() => undefined),
        odemeler: misOdemeleri(ay, kalemler).map((o) => ({ ...o, ...ek(o.kod, o.anahtar) })),
        // YK Başkanı düzenleme formu için her işin tekrar bilgisi
        kalem_bilgi: rol === "baskan" ? Object.fromEntries(kalemler.map((k) => [k.kod, { ad: k.ad, gun: k.gun, ayin_sonu: k.ayin_sonu, aylar: k.aylar ?? [], yil: k.yil, hafta_gunu: k.hafta_gunu, saat: k.saat }])) : undefined,
        // Tarihi seçilmemiş rutin işler (tarihi seçilenler ödemelerle birlikte, son güne göre)
        rutin: kalemler.filter((k) => k.tur === "rutin" && !misTarihli(k)).map((r) => ({ kod: r.kod, metin: r.ad, sira: r.sira, ...ek(r.kod) })),
        // Bütün ödeme kalemleri (o ay olmayanlar da): takvimin altındaki yıllık liste ve Ayarlar ve Veri Girişi
        tum_odemeler: MIS_GOREN.includes(rol) ? kalemler.filter((k) => k.tur === "odeme" && misTarihli(k) && !k.hafta_gunu).map((o) => ({ kod: o.kod, ad: o.ad, gun: o.gun, ayin_sonu: o.ayin_sonu, aylar: o.aylar ?? [], yil: o.yil, onceden: o.onceden ?? 1, sira: o.sira, periyot: misPeriyot(o.aylar, o.yil) })) : undefined };
    }

    case "mis_isaretle": {
      if (!MIS_ISARETLEYEN.includes(rol)) throw new Hata("İşleri yalnız muhasebe ve müdür “yapıldı” diye işaretler.", 403);
      if (!isaretAyGecerli(g.ay)) throw new Hata("Ay geçersiz.");
      const kod = temiz(g.kod, 40);
      const { data: k } = await db.from("muhasebe_kalemleri").select("kod, ad").eq("kod", kod).maybeSingle();
      if (!k) throw new Hata("Kalem bulunamadı.");
      const simdi = new Date().toISOString();
      const { error } = await db.from("muhasebe_is_takip").upsert({ ay: String(g.ay), kalem: kod, yapildi_at: g.yapildi ? simdi : null, yapan: g.yapildi ? u.ad : null, updated_at: simdi });
      if (error) throw error;
      // Yapıldı işareti YK Başkanı, YK üyeleri, muhasebe ve müdüre bildirilir (2026-12-09, kullanıcı isteği)
      if (g.yapildi) await duyur(MIS_GOREN, `✅ Yapıldı: ${k.ad}`.slice(0, 80), `${u.ad} Muhasebe Rutin İşler'de işaretledi.`, { sayfa: "muhasebe-rutin", haric: u.cihaz, vurgu: [kod] }).catch(() => {});
      return { tamam: true };
    }

    case "mis_kalem_kaydet": {
      // YK Başkanı: Ödeme ve Beyan Takvimi ile Muhasebe Rutin İşler kalemlerini ekler / değiştirir
      yonetici();
      const tur = g.tur === "odeme" ? "odeme" : "rutin";
      const ad = temiz(g.ad, 300);
      // Birleşik listeden yeni iş (2026-12-09): yalnız adı ve isteğe bağlı tarihi (her ay o gün)
      if (g.basit) {
        if (!ad) throw new Hata("Yapılacak işi yazın.");
        const tarih = /^\d{4}-\d{2}-\d{2}$/.test(String(g.tarih ?? "")) ? String(g.tarih) : null;
        const { data: s } = await db.from("muhasebe_kalemleri").select("sira").order("sira", { ascending: false }).limit(1);
        // Tekrar (2026-12-12): "ay" her ay o gün; "yil" her yıl o gün ve ay; "bir" yalnız o tarihte bir kez
        // Varsayılan "bir" (2026-12-12): tekrarlanmaz. Tarihsiz tek seferlik iş yalnız bu ay görünür. "ay": seçilen aylarda (hepsi seçiliyse her ay)
        const tekrar = ["ay", "yil", "bir", "hafta"].includes(g.tekrar) ? g.tekrar : "bir";
        if (tekrar === "yil" && !tarih) throw new Hata("Tarih seçin.");
        const hafta = Number(g.hafta_gunu);
        if (tekrar === "hafta" && !(Number.isInteger(hafta) && hafta >= 1 && hafta <= 7)) throw new Hata("Haftanın hangi günü olduğunu seçin.");
        const [ty, tm, tg] = tarih ? tarih.split("-").map(Number) : [Number(sonGun(new Date(), 0).slice(0, 4)), Number(sonGun(new Date(), 0).slice(5, 7)), null];
        const secAy = Array.isArray(g.aylar) ? [...new Set(g.aylar.map(Number).filter((x: number) => Number.isInteger(x) && x >= 1 && x <= 12))].sort((a: any, b: any) => a - b) as number[] : [];
        const ayDizi = tekrar === "ay" ? (secAy.length && secAy.length < 12 ? secAy : null) : [tm];
        const saat = /^([01]\d|2[0-3]):[0-5]\d$/.test(String(g.saat ?? "")) ? String(g.saat) : MIS_VARSAYILAN_SAAT;
        const alanlar = tekrar === "hafta" ? { ad, saat, gun: null, ayin_sonu: false, aylar: null, yil: null, hafta_gunu: hafta }
          : { ad, saat, gun: tekrar === "ay" && g.ayin_sonu === true ? null : tg, ayin_sonu: tekrar === "ay" && g.ayin_sonu === true, aylar: ayDizi, yil: tekrar === "bir" ? ty : null, hafta_gunu: null };
        // Düzenleme (2026-12-13, kullanıcı isteği): mevcut işin adı ve tekrarı değişir; türü, sırası ve geçmiş işaretleri korunur
        if (g.kod) {
          const kod = temiz(g.kod, 40);
          const { data: d, error } = await db.from("muhasebe_kalemleri").update(alanlar).eq("kod", kod).select("kod").maybeSingle();
          if (error) throw error;
          if (!d) throw new Hata("İş bulunamadı.", 404);
          return { tamam: true };
        }
        const yeniKod = "k" + crypto.randomUUID().slice(0, 8);
        const { error } = await db.from("muhasebe_kalemleri").insert({ kod: yeniKod, tur: "rutin", sira: (s?.[0]?.sira ?? 0) + 1, ...alanlar });
        if (error) throw error;
        const ne = tekrar === "hafta" ? ` · her hafta ${MIS_GUN_ADI[hafta - 1]}` : tekrar === "bir" ? (tarih ? ` · ${tarih.split("-").reverse().join(".")} (bir kez)` : "") : tekrar === "yil" ? ` · her yıl ${tg} ${MIS_AY_ADI[tm! - 1]}`
          : `${tg ? ` · her ayın ${tg}'i` : " · her ay"}${ayDizi ? ` (${ayDizi.map((a) => MIS_AY_ADI[a - 1]).join(", ")})` : ""}`;
        await duyur(MIS_GOREN, "📋 Muhasebe Rutin İşler'e yeni iş", `${ad}${ne}`.slice(0, 180), { sayfa: "muhasebe-rutin", haric: u.cihaz, vurgu: [yeniKod] }).catch(() => {});
        return { tamam: true };
      }
      if (!ad) throw new Hata(tur === "odeme" ? "Ödemenin adını yazın." : "İşi yazın.");
      const sira = Number.isInteger(Number(g.sira)) ? Math.max(0, Math.min(999, Number(g.sira))) : 0;
      const kayit: Record<string, unknown> = { tur, ad, sira };
      if (tur === "odeme") {
        kayit.ayin_sonu = g.ayin_sonu === true;
        const gun = Number(g.gun);
        if (!kayit.ayin_sonu && !(Number.isInteger(gun) && gun >= 1 && gun <= 31)) throw new Hata("Son günü 1 ile 31 arasında yazın ya da \"Ayın son günü\"nü seçin.");
        kayit.gun = kayit.ayin_sonu ? null : gun;
        const aylar = Array.isArray(g.aylar) ? [...new Set<number>(g.aylar.map(Number).filter((a: number) => Number.isInteger(a) && a >= 1 && a <= 12))].sort((a: number, b: number) => a - b) : [];
        kayit.aylar = aylar.length && aylar.length < 12 ? aylar : null;
        // Yalnız bir yıl (ör. araç muayenesi); boşsa her yıl tekrarlanır
        const yil = g.yil === null || g.yil === undefined || g.yil === "" ? null : Number(g.yil);
        if (yil !== null && !(Number.isInteger(yil) && yil >= 2024 && yil <= 2100)) throw new Hata("Yılı 4 haneli yazın (ör. 2027) ya da boş bırakın.");
        kayit.yil = yil;
        const onceden = g.onceden === undefined || g.onceden === null || g.onceden === "" ? 1 : Number(g.onceden);
        if (!(Number.isInteger(onceden) && onceden >= 1 && onceden <= 60)) throw new Hata("Hatırlatma 1 ile 60 gün önce arasında olmalı.");
        kayit.onceden = onceden;
      }
      const kod = g.kod ? temiz(g.kod, 40) : null;
      if (kod) {
        const { data: eski } = await db.from("muhasebe_kalemleri").select("tur").eq("kod", kod).maybeSingle();
        if (!eski) throw new Hata("Kalem bulunamadı.");
        const { error } = await db.from("muhasebe_kalemleri").update(kayit).eq("kod", kod); if (error) throw error;
      } else {
        const { error } = await db.from("muhasebe_kalemleri").insert({ ...kayit, kod: "k" + crypto.randomUUID().slice(0, 8) }); if (error) throw error;
      }
      return { tamam: true };
    }

    case "mis_kalem_tarih": {
      // YK Başkanı: Muhasebe Rutin İşlerde bir işin tarihini seçer (her ay o gün; yılda bir olanlarda ay da değişir)
      yonetici();
      const kod = temiz(g.kod, 40);
      const { data: k } = await db.from("muhasebe_kalemleri").select("kod, aylar, yil, hafta_gunu").eq("kod", kod).maybeSingle();
      if (!k) throw new Hata("Kalem bulunamadı.");
      const tarih = String(g.tarih ?? "");
      if (k.hafta_gunu && /^\d{4}-\d{2}-\d{2}$/.test(tarih)) {
        const [hy, hm, hd] = tarih.split("-").map(Number);
        await db.from("muhasebe_kalemleri").update({ hafta_gunu: (new Date(Date.UTC(hy, hm - 1, hd)).getUTCDay() + 6) % 7 + 1 }).eq("kod", kod);
        return { tamam: true };
      }
      if (!tarih) { await db.from("muhasebe_kalemleri").update({ gun: null, ayin_sonu: false }).eq("kod", kod); return { tamam: true }; }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(tarih)) throw new Hata("Tarih seçin.");
      const [y, m, d] = tarih.split("-").map(Number);
      const kayit: Record<string, unknown> = { gun: d, ayin_sonu: false };
      if (k.aylar?.length === 1) kayit.aylar = [m];
      if (k.yil) kayit.yil = y;
      const { error } = await db.from("muhasebe_kalemleri").update(kayit).eq("kod", kod); if (error) throw error;
      return { tamam: true };
    }

    case "mis_kalem_sil": {
      yonetici();
      const kod = temiz(g.kod, 40);
      const { error } = await db.from("muhasebe_kalemleri").delete().eq("kod", kod); if (error) throw error;
      await db.from("muhasebe_is_takip").delete().eq("kalem", kod);
      return { tamam: true };
    }

    // ---------- Araçlar (2026-12-16, YK Başkanı isteği): muayene ve sigorta tarihleri. Muhasebe ve YK Başkanı yazar; Rutin İşler'i görenler görür ----------
    case "arac_liste": {
      if (!MIS_GOREN.includes(rol)) throw new Hata("Araçları YK Başkanı, YK üyeleri, müdür ve muhasebe görür.", 403);
      const { data, error } = await db.from("araclar").select("id, ad, plaka, muayene, sigorta, guncelleyen, updated_at").order("ad").order("plaka");
      if (error) throw error;
      return { bugun: sonGun(new Date(), 0), yazar: ARAC_YAZAN.includes(rol), araclar: data ?? [] };
    }

    case "arac_kaydet": {
      if (!ARAC_YAZAN.includes(rol)) throw new Hata("Araç bilgilerini muhasebe ve YK Başkanı yazar.", 403);
      const ad = temiz(g.ad, 80), plaka = temiz(g.plaka, 15).toLocaleUpperCase("tr-TR").replace(/\s+/g, " ");
      if (!ad) throw new Hata("Aracın adını yazın (ör. Traktör).");
      const tarih = (v: unknown, ne: string) => {
        const t = String(v ?? ""); if (!t) return null;
        const d = new Date(t + "T00:00:00Z");
        if (!/^20\d{2}-\d{2}-\d{2}$/.test(t) || isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== t) throw new Hata(`${ne} tarihi geçersiz.`);
        return t;
      };
      const muayene = tarih(g.muayene, "Muayene"), sigorta = tarih(g.sigorta, "Sigorta"), bugun = sonGun(new Date(), 0);
      const kayit: Record<string, unknown> = { ad, plaka: plaka || null, muayene, sigorta, guncelleyen: u.ad, updated_at: new Date().toISOString() };
      // Tarih değişince hatırlatma baştan başlar; geçmiş bir tarih yazıldıysa ekranda zaten görünür, ayrıca bildirim gitmez
      const bas = (t: string | null) => t && t < bugun ? 3 : 0;
      if (g.id) {
        const { data: eski } = await db.from("araclar").select("muayene, sigorta").eq("id", Number(g.id)).maybeSingle();
        if (!eski) throw new Hata("Araç bulunamadı.", 404);
        if (eski.muayene !== muayene) kayit.muayene_hatirlatma = bas(muayene);
        if (eski.sigorta !== sigorta) kayit.sigorta_hatirlatma = bas(sigorta);
        const { error } = await db.from("araclar").update(kayit).eq("id", Number(g.id)); if (error) throw error;
      } else {
        const { error } = await db.from("araclar").insert({ ...kayit, muayene_hatirlatma: bas(muayene), sigorta_hatirlatma: bas(sigorta) }); if (error) throw error;
      }
      return { tamam: true };
    }

    case "arac_sil": {
      if (!ARAC_YAZAN.includes(rol)) throw new Hata("Aracı muhasebe ve YK Başkanı siler.", 403);
      const { error } = await db.from("araclar").delete().eq("id", Number(g.id)); if (error) throw error;
      return { tamam: true };
    }

    // ---------- Gün Sonu Raporu: müdür, şef ve muhasebe yazar; YK Başkanı, YK üyeleri, müdür, şef ve muhasebe görür ----------
    case "gunsonu_liste": {
      if (!GUNSONU_GOREN.includes(rol)) throw new Hata("Gün Sonu Raporu'nu YK Başkanı, YK üyeleri, müdür, şef ve muhasebe görür.", 403);
      const { data, error } = await db.from("gun_sonu").select("id, metin, resimler, ekleyen, rol, cihaz, created_at, tesekkurler").gte("created_at", gunSonuSiniri()).order("created_at", { ascending: false }).limit(200);
      if (error) throw error;
      const yollar = (data ?? []).flatMap((x: any) => x.resimler ?? []);
      const imzali = new Map<string, string>();
      for (let i = 0; i < yollar.length; i += 200) {
        const { data: s } = await db.storage.from(BUCKET).createSignedUrls(yollar.slice(i, i + 200), 60 * 60 * 6);
        for (const d of s ?? []) if (d.signedUrl) imzali.set(d.path, d.signedUrl);
      }
      return {
        yazar: GUNSONU_YAZAN.includes(rol), saat: GUNSONU_SAKLA_SAAT, en_cok_resim: GUNSONU_RESIM,
        raporlar: (data ?? []).map((x: any) => ({ id: x.id, metin: x.metin, ekleyen: x.ekleyen, rol: x.rol, created_at: x.created_at,
          resimler: (x.resimler ?? []).map((y: string) => imzali.get(y)).filter(Boolean), silebilir: x.cihaz === u.cihaz || rol === "baskan", benim: x.cihaz === u.cihaz,
          tesekkurler: (x.tesekkurler ?? []).map((t: any) => ({ ad: t.ad, e: t.e, ben: t.cihaz === u.cihaz })) })),
      };
    }

    case "gunsonu_ekle": {
      if (!GUNSONU_YAZAN.includes(rol)) throw new Hata("Gün Sonu Raporu'nu yalnızca müdür, şef ve muhasebe yazar.", 403);
      const metin = temiz(g.metin, 3000);
      if (!metin) throw new Hata("Gün içinde yapılan işleri yazın.");
      const resimler = (Array.isArray(g.resimler) ? g.resimler : []).map((y: unknown) => temiz(y, 200));
      if (resimler.length > GUNSONU_RESIM) throw new Hata(`En çok ${GUNSONU_RESIM} fotoğraf eklenir.`);
      if (resimler.some((y: string) => !/^gunsonu\/[0-9a-f-]+\.jpg$/.test(y))) throw new Hata("Fotoğraf yüklenemedi, tekrar deneyin.");
      const { data: p, error } = await db.from("gun_sonu").insert({ metin, resimler, ekleyen: u.ad, rol, cihaz: u.cihaz }).select("id").single();
      if (error) throw error;
      let resim: string | null = null;
      if (resimler.length) { const { data: s } = await db.storage.from(BUCKET).createSignedUrl(resimler[0], 60 * 60 * 24); resim = s?.signedUrl ?? null; }
      const kim = ({ mudur: "Müdür", sef: "Şef", muhasebe: "Muhasebe" } as Record<string, string>)[rol] ?? "";
      const giden = await duyur(GUNSONU_GOREN, `🌇 Gün Sonu Raporu · ${kim}`, `${u.ad}: ${metin}`.slice(0, 180), { sayfa: "gunsonu", haric: u.cihaz, resim, vurgu: [p.id] }).catch(() => ({ hedef: 0, basarili: 0 }));
      return { id: p.id, ...giden };
    }

    case "gunsonu_tesekkur": {
      if (!GUNSONU_GOREN.includes(rol)) throw new Hata("Bu işlem size açık değil.", 403);
      const e = String(g.e ?? "");
      if (e && !GUNSONU_TESEKKUR[e]) throw new Hata("Geçersiz seçim.");
      const { data: x } = await db.from("gun_sonu").select("id, cihaz, ekleyen, tesekkurler").eq("id", Number(g.id)).gte("created_at", gunSonuSiniri()).maybeSingle();
      if (!x) throw new Hata("Rapor bulunamadı.", 404);
      if (x.cihaz === u.cihaz) throw new Hata("Kendi raporunuza teşekkür edemezsiniz.");
      const eski = (x.tesekkurler ?? []) as any[];
      const onceki = eski.find((t) => t.cihaz === u.cihaz);
      // Aynı emojiye yeniden basmak teşekkürü geri alır; başka emojiye basmak değiştirir
      const yeni = eski.filter((t) => t.cihaz !== u.cihaz);
      const ekle = e && onceki?.e !== e;
      if (ekle) yeni.push({ cihaz: u.cihaz, ad: u.ad, e });
      const { error } = await db.from("gun_sonu").update({ tesekkurler: yeni }).eq("id", x.id);
      if (error) throw error;
      // Raporu yazana yalnız ilk teşekkürde bildirim gider (değiştirince tekrar gitmez)
      if (ekle && !onceki && x.cihaz) await bildir({ cihaz: x.cihaz }, `${GUNSONU_TESEKKUR[e]}`, `${u.ad} Gün Sonu Raporunuz için teşekkür etti. ${GUNSONU_TESEKKUR[e]}!`, { sayfa: "gunsonu" }).catch(() => {});
      return { tamam: true };
    }

    case "gunsonu_sil": {
      if (!GUNSONU_GOREN.includes(rol)) throw new Hata("Bu işlem size açık değil.", 403);
      const { data: x } = await db.from("gun_sonu").select("id, cihaz, resimler").eq("id", Number(g.id)).maybeSingle();
      if (!x) throw new Hata("Rapor bulunamadı.", 404);
      if (x.cihaz !== u.cihaz && rol !== "baskan") throw new Hata("Raporu yalnızca yazan kişi ya da YK Başkanı siler.", 403);
      if (x.resimler?.length) await db.storage.from(BUCKET).remove(x.resimler).catch(() => {});
      await db.from("gun_sonu").delete().eq("id", x.id);
      return { tamam: true };
    }

    case "masraf_liste": {
      // Yalnızca muhasebenin paylaştığı Aylık Masraflar Listeleri: TG ve Denetim Kurulu üyeleri ile yönetim görür
      if (!MUHASEBE_GOREN.includes(rol) && !tgGibi(u)) throw new Hata("Aylık Masraflar Listesini TG ve Denetim Kurulu üyeleri ile yönetim görür.", 403);
      const { data, error } = await db.from("restoran_paylasim").select("id, tur, metin, yol, onizleme_yol, dosya_adi, created_at").eq("bolum", MASRAF_ALT.bolum)
        .order("created_at", { ascending: false }).limit(36);
      if (error) throw error;
      const yollar = (data ?? []).flatMap(dosyaYollari);
      const { data: u2 } = yollar.length ? await db.storage.from(BUCKET).createSignedUrls(yollar, 60 * 60 * 6) : { data: [] };
      const harita = new Map((u2 ?? []).map((d: any) => [d.path, d.signedUrl]));
      return { masraf: await masrafDurumu(MASRAF_ALT.bolum),
        paylasimlar: (data ?? []).map((x: any) => ({ id: x.id, tur: x.tur, metin: x.metin, dosya_adi: x.dosya_adi ?? null, onizleme: x.onizleme_yol ? harita.get(x.onizleme_yol) ?? null : null, created_at: x.created_at, ekleyen: "Muhasebe", url: x.yol ? harita.get(x.yol) ?? null : null })) };
    }

    case "muhasebe_paylas": {
      if (!MUHASEBE_PAYLASAN.includes(rol)) throw new Hata("Muhasebe bölümünde yalnızca muhasebe paylaşım yapar.", 403);
      if (!u.program) throw new Hata(MUHASEBE_PROGRAM_HATA, 403);
      const alt = muhasebeAlt(g.alt);
      const tur = ["gorsel", "metin", "pdf", "excel"].includes(g.tur) ? g.tur : "";
      if (!tur) throw new Hata("Paylaşım türünü seçin.");
      const masraf = alt === MASRAF_ALT;
      const ek = temiz(g.metin, 2900);
      // Masraf listesinin başlığı sunucuda yazılır: "Aylık Masraflar Listesi · Kasım 2026"
      const metin = masraf ? `${MASRAF_BASLIK} · ${oncekiAyAdi(sonGun(new Date(), 0))}${ek ? "\n" + ek : ""}` : ek;
      const yol = tur === "metin" ? null : temiz(g.yol, 200);
      if (tur === "metin" && !metin) throw new Hata("Paylaşılacak metni yazın.");
      if (tur !== "metin" && !yol?.startsWith("muhasebe/")) throw new Hata("Dosya yüklenemedi, tekrar deneyin.");
      const { data: p, error } = await db.from("restoran_paylasim").insert({ bolum: alt.bolum, tur, metin: metin || null, yol, dosya_adi: dosyaAdi(g, tur), onizleme_yol: onizlemeYol(g, tur, "muhasebe"), ekleyen: u.ad, rol, cihaz: u.cihaz }).select("id").single();
      if (error) throw error;
      // Sporkent 87 ve Restoran Ödeme Tablosu: yenisi gelince öncekiler (dosyalarıyla) silinir, yalnız son tablo görünür (2026-12-01, kullanıcı isteği)
      if (!masraf) {
        const { data: eski } = await db.from("restoran_paylasim").select("id, yol, onizleme_yol").eq("bolum", alt.bolum).neq("id", p.id);
        const dosyalar = (eski ?? []).flatMap(dosyaYollari);
        if (dosyalar.length) await db.storage.from(BUCKET).remove(dosyalar).catch(() => {});
        if (eski?.length) await db.from("restoran_paylasim").delete().in("id", eski.map((x: any) => x.id));
      }
      const ad = { gorsel: "📷 Yeni görsel", metin: "📝 Yeni not", pdf: "📄 Yeni PDF", excel: "📊 Yeni Excel" }[tur as "gorsel"];
      let resim: string | null = null;
      if (tur === "gorsel" && yol) { const { data: s } = await db.storage.from(BUCKET).createSignedUrl(yol, 60 * 60 * 24); resim = s?.signedUrl ?? null; }
      const giden = await duyur(MUHASEBE_GOREN, masraf ? `📋 Aylık Masraflar Listesi paylaşıldı` : `🧾 Muhasebe · ${alt.ad}: ${ad}`, (metin || "Muhasebe bölümünde yeni bir paylaşım var.").slice(0, 180), { sayfa: masraf ? "masraf" : alt === MUHASEBE_ALT.restoran ? "muhasebe-restoran" : "muhasebe", resim, vurgu: [p.id] });
      if (masraf) {
        const { data: tg } = await db.from("uyeler").select("cihaz, rol, unvan").eq("rol", "uye").eq("durum", "onayli").or("unvan.ilike.TG%,unvan.ilike.Denetim%");
        await Promise.all((tg ?? []).filter(tgGibi).map((x: any) => bildir({ cihaz: x.cihaz }, `📋 Aylık Masraflar Listesi paylaşıldı`, metin.slice(0, 180), { sayfa: "masraf" }).catch(() => {})));
      }
      return { id: p.id, ...giden };
    }

    case "muhasebe_sil": {
      if (!MUHASEBE_SILEN.includes(rol)) throw new Hata(rol === "muhasebe" ? MUHASEBE_PROGRAM_HATA : "Yalnızca YK Başkanı silebilir.", 403);
      const { data: x } = await db.from("restoran_paylasim").select("id, yol, onizleme_yol").eq("id", g.id).in("bolum", ["muhasebe", "muhasebe_restoran", "muhasebe_masraf"]).maybeSingle();
      if (!x) throw new Hata("Paylaşım bulunamadı.");
      if (x.yol) await db.storage.from(BUCKET).remove(dosyaYollari(x));
      await db.from("restoran_paylasim").delete().eq("id", x.id);
      return { tamam: true };
    }

    // ---------- Duyuru ve Restoran paylaşımlarını kimler gördü ----------
    case "paylasim_onizleme": {
      // Önizlemesi olmayan eski PDF paylaşımı: paylaşma yetkisi olan kişinin telefonu ilk sayfayı çizip yükler
      const { data: x } = await db.from("restoran_paylasim").select("id, bolum, tur, onizleme_yol, dosya_adi").eq("id", Number(g.id)).maybeSingle();
      if (!x || x.tur !== "pdf" || x.onizleme_yol) return { tamam: true };
      const klasor = x.bolum === "duyuru" ? "duyuru" : x.bolum === "restoran" ? "restoran" : "muhasebe";
      const yetkili = rol === "baskan" || (klasor === "duyuru" && (DUYURU_PAYLASAN.includes(rol) || rol === "animator"))
        || (klasor === "restoran" && rol === "restoran") || (klasor === "muhasebe" && MUHASEBE_PAYLASAN.includes(rol));
      if (!yetkili) throw new Hata("Bu işlem size açık değil.", 403);
      const oy = onizlemeYol(g, "pdf", klasor);
      if (!oy) throw new Hata("Önizleme yüklenemedi.");
      await db.from("restoran_paylasim").update({ onizleme_yol: oy, ...(x.dosya_adi ? {} : { dosya_adi: dosyaAdi(g, "pdf") }) }).eq("id", x.id);
      return { tamam: true };
    }

    case "paylasim_goruldu": {
      // Ekranı açan herkesin ilk görüşü saklanır. YK Başkanınınki de saklanır (tuştaki rakam için) ama Kullanım Raporu'nda sayılmaz.
      const ids = (Array.isArray(g.ids) ? g.ids : []).map(Number).filter((x: number) => Number.isInteger(x) && x > 0).slice(0, 100);
      if (!ids.length) return { tamam: true };
      const { data: pp } = await db.from("restoran_paylasim").select("id").in("id", ids).in("bolum", ["duyuru", "restoran"]);
      if (pp?.length) await db.from("paylasim_gorulme").upsert(pp.map((p: any) => ({ paylasim_id: p.id, cihaz: u.cihaz, ad: u.ad, rol, unvan: u.unvan ?? null })),
        { onConflict: "paylasim_id,cihaz", ignoreDuplicates: true });
      return { tamam: true };
    }

    case "paylasim_gorulme": {
      // Yalnızca YK Başkanı: son paylaşımlar ve kaç kişinin gördüğü
      yonetici();
      const { data: pp } = await db.from("restoran_paylasim").select("id, bolum, tur, metin, created_at").in("bolum", ["duyuru", "restoran"]).eq("onay_bekliyor", false)
        .order("created_at", { ascending: false }).limit(40);
      const ids = (pp ?? []).map((p: any) => p.id);
      const { data: gr } = ids.length ? await db.from("paylasim_gorulme").select("paylasim_id").in("paylasim_id", ids).neq("rol", "baskan") : { data: [] };
      const say = new Map<number, number>();
      for (const x of gr ?? []) say.set(x.paylasim_id, (say.get(x.paylasim_id) ?? 0) + 1);
      const { count } = await db.from("uyeler").select("cihaz", { count: "exact", head: true }).eq("durum", "onayli").neq("rol", "baskan");
      return {
        toplam: count ?? 0,
        paylasimlar: (pp ?? []).map((p: any) => ({ id: p.id, bolum: p.bolum, tur: p.tur, metin: String(p.metin ?? "").slice(0, 140), created_at: p.created_at, goren: say.get(p.id) ?? 0 })),
      };
    }

    case "paylasim_gorenler": {
      yonetici();
      const id = Number(g.id);
      const { data: gr } = await db.from("paylasim_gorulme").select("cihaz, ad, unvan, rol, ilk_at").eq("paylasim_id", id).neq("rol", "baskan").order("ilk_at");
      const { data: uy } = await db.from("uyeler").select("cihaz, ad, unvan, rol").eq("durum", "onayli").neq("rol", "baskan");
      const goren = new Set((gr ?? []).map((x: any) => x.cihaz));
      return {
        gorenler: (gr ?? []).map(({ cihaz: _c, ...x }: any) => x),
        gormeyenler: (uy ?? []).filter((x: any) => !goren.has(x.cihaz)).map(({ cihaz: _c, ...x }: any) => x)
          .sort((a: any, b: any) => String(a.ad).localeCompare(String(b.ad), "tr")),
      };
    }

    case "restoran_liste": {
      eskiPaylasimlariSil().catch(() => {});
      const { data: hepsi, error } = await db.from("restoran_paylasim").select("*").eq("bolum", "restoran").order("created_at", { ascending: false }).limit(100);
      if (error) throw error;
      const data = (hepsi ?? []).filter((x: any) => !paylasimEskidi(x));
      const yollar = (data ?? []).flatMap(dosyaYollari);
      const { data: u2 } = yollar.length ? await db.storage.from(BUCKET).createSignedUrls(yollar, 60 * 60 * 6) : { data: [] };
      const harita = new Map((u2 ?? []).map((d: any) => [d.path, d.signedUrl]));
      const { data: ayar } = await db.from("ayarlar").select("deger").eq("ad", "restoran_tel").maybeSingle();
      return {
        paylasimlar: (data ?? []).map((x: any) => ({ id: x.id, tur: x.tur, metin: x.metin, dosya_adi: x.dosya_adi ?? null, onizleme: x.onizleme_yol ? harita.get(x.onizleme_yol) ?? null : null, created_at: x.created_at, silinme_at: paylasimSilinme(x),
          kategori: x.kategori === "menu" ? "menu" : "duyuru",
          ekleyen: x.rol === "baskan" ? "Kooperatif Yönetimi" : "Restoran", url: x.yol ? harita.get(x.yol) ?? null : null })),
        tel: ayar?.deger ?? "",
        yonetir: rol === "baskan" || rol === "restoran",
      };
    }

    case "restoran_paylas": {
      restoranYonetir();
      if (g.tur === "video") throw new Hata(VIDEO_YOK);
      const tur = ["gorsel", "metin", "pdf", "excel"].includes(g.tur) ? g.tur : "";
      if (!tur) throw new Hata("Paylaşım türünü seçin.");
      const metin = temiz(g.metin, 3000);
      const yol = tur === "metin" ? null : temiz(g.yol, 200);
      if (tur === "metin" && !metin) throw new Hata("Paylaşılacak metni yazın.");
      if (tur !== "metin" && !yol?.startsWith("restoran/")) throw new Hata("Dosya yüklenemedi, tekrar deneyin.");
      // Restoran iki bölüm (2026-12-01, kullanıcı isteği): Menü ve Duyurular
      const kategori = g.kategori === "menu" ? "menu" : "duyuru";
      const { data: p, error } = await db.from("restoran_paylasim").insert({ tur, metin: metin || null, yol, dosya_adi: dosyaAdi(g, tur), onizleme_yol: onizlemeYol(g, tur, "restoran"), ekleyen: u.ad, rol, cihaz: u.cihaz, kategori }).select("id").single();
      if (error) throw error;
      if (kategori === "menu") await eskiMenuSil(p.id).catch((e) => console.error("eski menü silinemedi", e)); // yeni menü yine de yayınlanır
      // Uygulamayı kullanan herkese (ortak yakınları dahil) sesli bildirim; görselde resim de görünür
      const ad = { gorsel: "📷 Yeni görsel", metin: "📝 Yeni duyuru", pdf: "📄 Yeni PDF", excel: "📊 Yeni Excel", video: "🎬 Yeni video" }[tur as "gorsel"];
      let resim: string | null = null;
      if (tur === "gorsel" && yol) { const { data: s } = await db.storage.from(BUCKET).createSignedUrl(yol, 60 * 60 * 24); resim = s?.signedUrl ?? null; }
      // Paylaşan kişi de alır: paylaşımın gittiğini kendi telefonunda görür
      const giden = await duyur("hepsi", kategori === "menu" ? "🍽️ Restoran menüsü" : `🍽️ Restoran: ${ad}`, (metin || "Restoran bölümünde yeni bir paylaşım var.").slice(0, 180), { sayfa: "restoran", resim, vurgu: [p.id] });
      return { id: p.id, ...giden };
    }

    case "restoran_sil": {
      // Restoran yetkilisi ve YK Başkanı her paylaşımı silebilir
      restoranYonetir();
      const { data: x } = await db.from("restoran_paylasim").select("id, yol, onizleme_yol").eq("id", g.id).eq("bolum", "restoran").maybeSingle();
      if (!x) throw new Hata("Paylaşım bulunamadı.");
      if (x.yol) await db.storage.from(BUCKET).remove(dosyaYollari(x));
      await db.from("restoran_paylasim").delete().eq("id", x.id);
      return { tamam: true };
    }

    case "restoran_tel": {
      restoranYonetir();
      const ham = temiz(g.tel, 30);
      let d = ham.replace(/\D/g, "");
      if (d.startsWith("90") && d.length === 12) d = d.slice(2); else if (d.startsWith("0") && d.length === 11) d = d.slice(1);
      if (!/^[2-5]\d{9}$/.test(d)) throw new Hata("Telefon numarasını doğru yazın (örn. 0532 123 45 67).");
      const tel = `0${d.slice(0, 3)} ${d.slice(3, 6)} ${d.slice(6, 8)} ${d.slice(8)}`;
      await db.from("ayarlar").upsert({ ad: "restoran_tel", deger: tel });
      return { tel };
    }

    // ---------- Yönetim iş programı (takvim) ----------
    case "program_liste": {
      if (!PROGRAM_GIREN.includes(rol)) throw new Hata("İş programını yalnızca YK Başkanı, yönetim kurulu, müdür ve şef görür.", 403);
      // Liste (2026-12-09): bütün işler; tarihe göre istemcide sıralanır. Yapılanların yalnız son 120 günü
      const { data, error } = await db.from("is_programi").select("id, tarih, bitis, saat, tekrar, baslik, aciklama, ekleyen, cihaz, created_at, yapildi_at, yapildi_gun, yapan")
        .or(`yapildi_at.is.null,yapildi_at.gte.${new Date(Date.now() - 120 * 864e5).toISOString()}`).order("tarih", { nullsFirst: false }).limit(1000);
      if (error) throw error;
      return { kayitlar: (data ?? []).map(({ cihaz: c, ...x }: any) => ({ ...x, silebilir: rol === "baskan" })) };
    }

    case "program_ekle": {
      if (!PROGRAM_GIREN.includes(rol)) throw new Hata("İş programına yalnızca YK Başkanı, yönetim kurulu, müdür ve şef girer.", 403);
      // Başlangıç ve bitiş tarihi isteğe bağlı (tarihsiz iş de girilir); bitiş başlangıçtan önce olamaz
      const tMi = (x: unknown) => /^\d{4}-\d{2}-\d{2}$/.test(String(x ?? ""));
      let tarih: string | null = tMi(g.tarih) ? String(g.tarih) : null, bitis: string | null = tMi(g.bitis) ? String(g.bitis) : null;
      if (!tarih && bitis) tarih = bitis;
      if (tarih && (!bitis || bitis < tarih)) bitis = tarih;
      const tekrar: string = ["yok", "gunluk", "haftalik", "aylik", "hafta"].includes(g.tekrar) ? g.tekrar : "yok";
      const saat = /^\d{2}:\d{2}$/.test(String(g.saat ?? "")) ? String(g.saat) : null;
      const baslik = temiz(g.baslik, 1000);
      if (!baslik) throw new Hata("Yapılacak işi yazın.");
      const { data: yeni, error } = await db.from("is_programi").insert({
        tarih, bitis, saat, tekrar, baslik, aciklama: temiz(g.aciklama) || null, ekleyen: u.ad, cihaz: u.cihaz, rol,
      }).select("id").single();
      if (error) throw error;
      const ne: Record<string, string> = { yok: "", gunluk: " (her gün)", haftalik: " (her hafta)", aylik: " (her ay)", hafta: " (bu hafta, pazar hariç her gün)" };
      const tr = (x: string) => x.split("-").reverse().join(".");
      const zaman = !tarih ? "Tarih seçilmedi" : bitis && bitis !== tarih ? `${tr(tarih)} – ${tr(bitis)}` : tr(tarih);
      await duyur(PROGRAM_GIREN, "🛠️ Yeni iş emri", `${zaman}${saat ? " " + saat : ""}${ne[tekrar]}: ${baslik} · ${u.ad}`.slice(0, 180), { sayfa: "program", vurgu: [yeni.id] });
      return { tamam: true };
    }

    case "program_yapildi": {
      // Tek günlük ya da "bu hafta" işi yapıldı: o güne yazılır, haftanın diğer günlerinden kalkar
      if (!PROGRAM_GIREN.includes(rol)) throw new Hata("Yetkiniz yok.", 403);
      const geri = !!g.geri;
      const { data: x } = await db.from("is_programi").select("id, tekrar, baslik, yapildi_at, yapan_cihaz").eq("id", g.id).maybeSingle();
      if (!x) throw new Hata("Kayıt bulunamadı.");
      if (!["yok", "hafta"].includes(x.tekrar)) throw new Hata("Her gün / her hafta tekrarlanan işler “Yapıldı” yapılamaz.");
      if (geri) {
        if (!x.yapildi_at) return { tamam: true };
        if (rol !== "baskan" && x.yapan_cihaz !== u.cihaz) throw new Hata("“Yapıldı”yı yalnızca işaretleyen kişi ya da YK Başkanı geri alabilir.", 403);
        await db.from("is_programi").update({ yapildi_at: null, yapildi_gun: null, yapan: null, yapan_cihaz: null }).eq("id", x.id);
        return { tamam: true };
      }
      if (x.yapildi_at) throw new Hata("Bu iş zaten yapıldı olarak işaretlenmiş.");
      await db.from("is_programi").update({ yapildi_at: new Date().toISOString(), yapildi_gun: sonGun(new Date(), 0), yapan: u.ad, yapan_cihaz: u.cihaz }).eq("id", x.id);
      await duyur(PROGRAM_GIREN, "✅ İş emri yapıldı", `${x.baslik} · ${u.ad}`.slice(0, 180), { sayfa: "program", vurgu: [x.id] });
      return { tamam: true };
    }

    // ---------- Aylık Faaliyet Raporu (yalnızca YK Başkanı) ----------
    case "faaliyet_raporlari": {
      yonetici();
      const { data } = await db.from("faaliyet_raporlari").select("ay, yol, is_sayisi, program_sayisi, olusturma, silinecek").order("ay", { ascending: false }).limit(60);
      const liste = await Promise.all((data ?? []).map(async (r: any) =>
        ({ ay: r.ay, is_sayisi: r.is_sayisi, program_sayisi: r.program_sayisi, olusturma: r.olusturma, silinecek: r.silinecek ?? {}, linkler: await raporLinkleri(r.ay) })));
      return { raporlar: liste, bu_ay: sonGun(new Date(), 0).slice(0, 7) };
    }

    // YK Başkanı raporu açınca 1 saat, WhatsApp ile paylaşınca 24 saat sonra silinmek üzere işaretlenir (2026-12-15)
    case "faaliyet_raporu_goruldu": {
      yonetici();
      const ay = String(g.ay ?? ""), tur = RAPOR_TURLERI.find((t) => t === g.tur);
      if (!/^\d{4}-\d{2}$/.test(ay) || !tur) throw new Hata("Rapor bulunamadı.", 404);
      const { data: r } = await db.from("faaliyet_raporlari").select("silinecek").eq("ay", ay).maybeSingle();
      if (!r) throw new Hata("Rapor bulunamadı.", 404);
      const s = r.silinecek ?? {};
      if (s[tur] === "silindi" || testCihaz(u.cihaz)) return { silinecek: s };
      const yeni = new Date(Date.now() + (g.paylas ? 24 : 1) * 3600e3).toISOString();
      if (!s[tur] || (g.paylas && s[tur] < yeni)) {
        s[tur] = yeni;
        const { error } = await db.from("faaliyet_raporlari").update({ silinecek: s }).eq("ay", ay);
        if (error) throw error;
      }
      return { silinecek: s };
    }

    case "faaliyet_raporu_hazirla": {
      yonetici();
      const buAy = sonGun(new Date(), 0).slice(0, 7);
      const ay = /^\d{4}-\d{2}$/.test(String(g.ay ?? "")) ? String(g.ay) : buAy;
      if (ay > buAy) throw new Hata("Gelecek ayın raporu hazırlanamaz.");
      const r = await aylikRaporHazirla(ay, false);
      return { ay: r.ay, ayAdi: r.ayAdi, is_sayisi: r.is_sayisi, program_sayisi: r.program_sayisi, linkler: await raporLinkleri(ay) };
    }

    case "program_tarih": {
      // Liste görünümündeki küçük takvim: işin yapılacağı günü değiştirir
      if (!PROGRAM_GIREN.includes(rol)) throw new Hata("Yetkiniz yok.", 403);
      // Başlangıç ve bitiş birlikte gelir; ikisi de boşsa iş tarihsiz olur
      const tMi = (x: unknown) => /^\d{4}-\d{2}-\d{2}$/.test(String(x ?? ""));
      let tarih: string | null = tMi(g.tarih) ? String(g.tarih) : null, bitis: string | null = tMi(g.bitis) ? String(g.bitis) : null;
      if (!tarih && bitis) tarih = bitis;
      if (tarih && (!bitis || bitis < tarih)) bitis = tarih;
      const { data: x } = await db.from("is_programi").select("id, baslik, tarih, yapildi_at").eq("id", g.id).maybeSingle();
      if (!x) throw new Hata("Kayıt bulunamadı.");
      if (x.yapildi_at) throw new Hata("Yapılmış işin tarihi değiştirilemez.");
      const { error } = await db.from("is_programi").update({ tarih, bitis, tekrar: "yok" }).eq("id", x.id);
      if (error) throw error;
      return { tamam: true };
    }

    case "program_sil": {
      if (!PROGRAM_GIREN.includes(rol)) throw new Hata("Yetkiniz yok.", 403);
      const { data: x } = await db.from("is_programi").select("id, cihaz").eq("id", g.id).maybeSingle();
      if (!x) throw new Hata("Kayıt bulunamadı.");
      if (rol !== "baskan") throw new Hata("İş programından işi yalnızca YK Başkanı silebilir.", 403);
      await db.from("is_programi").delete().eq("id", x.id);
      return { tamam: true };
    }

    case "kayit_sil": {
      // YK Başkanı uygun görmediği kaydı fotoğraflarıyla birlikte herkesten kaldırır
      yonetici();
      const { data: k } = await db.from("kayitlar").select("id, foto_once, foto_sonra").eq("id", g.id).maybeSingle();
      if (!k) throw new Hata("Kayıt bulunamadı.");
      const fotolar = [k.foto_once, k.foto_sonra].filter(Boolean);
      if (fotolar.length) await db.storage.from(BUCKET).remove(fotolar);
      const { error } = await db.from("kayitlar").delete().eq("id", k.id);
      if (error) throw error;
      return { tamam: true };
    }

    case "abone_ol": {
      const a = g.abonelik;
      if (!a?.endpoint) throw new Hata("Geçersiz abonelik.");
      const { error } = await db.from("abonelikler").upsert({ endpoint: a.endpoint, abonelik: a, rol, cihaz: u.cihaz });
      if (error) throw error;
      // Aynı telefonun eski adresten kalan aboneliği silinir; yoksa bildirimler iki kez gelir (2026-12-14 adres değişikliği)
      await db.from("abonelikler").delete().eq("cihaz", u.cihaz).neq("endpoint", a.endpoint);
      await db.from("uyeler").update({ bildirim_izni: "granted" }).eq("cihaz", u.cihaz);
      return { tamam: true };
    }

    case "yonetici_ayarlari": {
      // Davet ve Ayarlar ekranı: YK Başkanının değiştirdiği ayarların güncel değerleri
      yonetici();
      const { data } = await db.from("ayarlar").select("ad, deger").in("ad", ["servis_saatleri", "restoran_tel", "ortak_listesi_bilgi"]);
      const al = (ad: string) => (data ?? []).find((x: any) => x.ad === ad)?.deger ?? "";
      let servis: string[] = [];
      try { const x = JSON.parse(String(al("servis_saatleri") || "[]")); if (Array.isArray(x)) servis = x.map(String); } catch { /* boş */ }
      let ortakListesi = null; try { ortakListesi = JSON.parse(String(al("ortak_listesi_bilgi") || "null")); } catch { /* boş */ }
      const { count: ortakSayisi } = await db.from("ortak_rehberi").select("no", { count: "exact", head: true });
      return { devriye_mesai: (await mesaiAraligi()).ham, servis_saatleri: servis, restoran_tel: al("restoran_tel"), ortak_listesi: ortakListesi, ortak_sayisi: ortakSayisi ?? 0 };
    }

    case "ortak_listesi_yukle": {
      // Ayarlar › Ortak bilgileri (Excel): yalnızca YK Başkanı
      yonetici();
      const sonuc = await rehberGuncelle(g.ortaklar, u.ad, g.dosya);
      await bildir(["muhasebe"], "👥 Ortak listesi yenilendi", "Borç ihtarı SMS'leri için ortak Excel'ini bu telefonda da seçin: Hesap Özetleri › Borçlu Ortaklar.", { sayfa: "muavinler" }).catch(() => {});
      return sonuc;
    }

    // Geçiş (2026-12-15): sunucuda kalan telefon listesi YK Başkanının ve muhasebenin TELEFONUNA bir kez verilir.
    // İkisi de aldığını bildirince sunucudaki liste kalıcı silinir.
    case "ortak_telefon_al": {
      if (!MUAVIN_YUKLEYEN.includes(rol)) throw new Hata("Ortak telefonlarını yalnızca YK Başkanı ve muhasebe görür.", 403);
      return { teller: await ayarJson("ortak_telefonlari"), zaman: (await ayarJson("ortak_listesi_bilgi"))?.zaman ?? null };
    }
    case "ortak_telefon_alindi": {
      if (!MUAVIN_YUKLEYEN.includes(rol)) throw new Hata("Yetkiniz yok.", 403);
      if (g.masaustu === true || testCihaz(u.cihaz)) return { silindi: false };
      const alan = { ...((await ayarJson("ortak_telefon_alan")) ?? {}), [rol]: new Date().toISOString() };
      if (MUAVIN_YUKLEYEN.every((r) => alan[r])) {
        const { error } = await db.from("ayarlar").delete().in("ad", ["ortak_telefonlari", "ortak_telefon_alan"]);
        if (error) throw error;
        return { silindi: true };
      }
      await db.from("ayarlar").upsert({ ad: "ortak_telefon_alan", deger: JSON.stringify(alan) });
      return { silindi: false };
    }

    case "bilgisayar_linkleri": {
      yonetici();
      if (g.yenile && BILGISAYAR_ROLLERI.includes(g.yenile)) await bilgisayarAnahtari(g.yenile, true);
      return { baskan: await bilgisayarAnahtari("baskan"), muhasebe: await bilgisayarAnahtari("muhasebe"), tgbaskan: await bilgisayarAnahtari("tgbaskan") };
    }

    // ---------- SMS ile doğrulama ----------
    case "sms_bekleyenler": {
      if (!SMS_GOREN.includes(rol)) throw new Hata("SMS Giriş Kodlarını muhasebe ve YK Başkanı görür.", 403);
      await sahipsizSmsSil();
      // YK Başkanının özel davetiyle gelenler yalnız YK Başkanında görünür
      let q1 = db.from("sms_dogrulama").select("id, cihaz, ortak_no, ad, telefon, eslesti, amac, kod_ozet, son, deneme, gonderen, gonderildi_at, created_at, yalniz_baskan, tg_id")
        .is("dogrulandi_at", null).gte("created_at", new Date(Date.now() - 7 * 864e5).toISOString()).order("created_at", { ascending: false });
      let q2 = db.from("sms_dogrulama").select("ortak_no, ad, amac, gonderen, dogrulandi_at, yalniz_baskan, tg_id").not("dogrulandi_at", "is", null).order("dogrulandi_at", { ascending: false }).limit(15);
      if (rol !== "baskan") { q1 = q1.eq("yalniz_baskan", false); q2 = q2.eq("yalniz_baskan", false); }
      const { data, error } = await q1;
      if (error) throw error;
      const { data: son } = await q2;
      const engel = await katilimEngelleri();
      const engelliler = rol === "baskan" ? Object.entries(engel.ortaklar).map(([no, x]) => ({ no: Number(no), ad: x.ad ?? null, tarih: x.tarih, isaretleyen: x.isaretleyen }))
        .sort((a, b) => a.no - b.no) : undefined;
      return { gonderebilir: SMS_GONDEREN.includes(rol), engelliler,
        // Süresi dolan ya da çok yanlış denenen istek listede durmaz; kişi "Yeni kod iste"ye basınca yeni istek olarak gelir
        bekleyenler: (data ?? []).filter((x: any) => !smsDustu(x) && !(x.amac === "kayit" && (engel.ortaklar[String(x.ortak_no)] || engel.cihazlar[x.cihaz]))).map(({ kod_ozet, cihaz: _c, ...x }: any) => ({ ...x, gonderildi: !!kod_ozet, son: smsSonu(x) })),
        dogrulananlar: son ?? [],
      };
    }

    case "sms_kod_uret": {
      if (!SMS_GONDEREN.includes(rol)) throw new Hata("SMS kodlarını yalnızca muhasebe ve YK Başkanı gönderir.", 403);
      const { data: t } = await db.from("sms_dogrulama").select("*").eq("id", Number(g.id)).is("dogrulandi_at", null).maybeSingle();
      if (!t || (t.yalniz_baskan && rol !== "baskan")) throw new Hata("Bu istek artık geçerli değil: kişi girmiş ya da yeniden kod istemiş olabilir. Ekrandan çıkıp yeniden girin.");
      // Her basışta yeni kod: öncekiler geçersiz olur
      const kod = String(100000 + (crypto.getRandomValues(new Uint32Array(1))[0] % 900000));
      const { error } = await db.from("sms_dogrulama").update({ kod_ozet: await smsKodOzeti(t.id, kod), son: new Date(Date.now() + SMS_SURE_SAAT * 3600e3).toISOString(),
        deneme: 0, gonderen: u.ad, gonderildi_at: new Date().toISOString() }).eq("id", t.id);
      if (error) throw error;
      const metin = `Sporkent Asistan giriş kodunuz: ${kod.slice(0, 3)} ${kod.slice(3)}\nKod ${SMS_SURE_SAAT} saat geçerlidir. Bu kodu kimseyle paylaşmayın; kooperatif bu kodu sizden asla istemez.`;
      return { kod, telefon: t.telefon, metin };
    }

    case "sms_reddet": {
      if (!SMS_GONDEREN.includes(rol)) throw new Hata("Yetkiniz yok.", 403);
      const { data: t } = await db.from("sms_dogrulama").select("id, cihaz, amac, yalniz_baskan").eq("id", Number(g.id)).is("dogrulandi_at", null).maybeSingle();
      if (!t || (t.yalniz_baskan && rol !== "baskan")) throw new Hata("Talep bulunamadı.");
      await db.from("sms_dogrulama").delete().eq("id", t.id);
      // Kayıt talebi reddedilince bekleyen telefon silinir (gerçek ortak yeniden başvurabilir)
      if (t.amac === "kayit") await db.from("uyeler").delete().eq("cihaz", t.cihaz).eq("durum", "bekliyor");
      return { tamam: true };
    }

    case "katilim_engelle": {
      // YK Başkanı: ortağı programa almak istemiyor. Talepten (id) ya da elle yazılan ortak numarasından engellenir.
      yonetici();
      const e = await katilimEngelleri();
      let no = Number(g.ortak_no), ad: string | null = null;
      if (g.id) {
        const { data: t } = await db.from("sms_dogrulama").select("id, cihaz, ortak_no, ad, amac").eq("id", Number(g.id)).is("dogrulandi_at", null).maybeSingle();
        if (!t || !t.ortak_no) throw new Hata("Talep bulunamadı. Ekrandan çıkıp yeniden girin.");
        no = Number(t.ortak_no); ad = t.ad ?? null;
        e.cihazlar[t.cihaz] = String(no);
        await db.from("sms_dogrulama").delete().eq("id", t.id);
        if (t.amac === "kayit") await db.from("uyeler").delete().eq("cihaz", t.cihaz).eq("durum", "bekliyor");
      }
      if (!Number.isInteger(no) || no < 1 || no > 9999) throw new Hata("Ortak numarasını doğru yazın.");
      if (!ad) { const { data: m } = await db.from("muavinler").select("ad").eq("ortak_no", no).maybeSingle(); ad = m?.ad ?? null; }
      e.ortaklar[String(no)] = { tarih: new Date().toISOString(), isaretleyen: u.ad, ad };
      // Bu numarayla bekleyen diğer katılım talepleri de kalkar
      const { data: digerleri } = await db.from("sms_dogrulama").select("id, cihaz").eq("ortak_no", no).eq("amac", "kayit").is("dogrulandi_at", null);
      for (const d of digerleri ?? []) {
        await db.from("sms_dogrulama").delete().eq("id", d.id);
        await db.from("uyeler").delete().eq("cihaz", d.cihaz).eq("durum", "bekliyor");
        e.cihazlar[d.cihaz] = String(no);
      }
      await katilimEngelYaz(e);
      return { tamam: true, no };
    }

    case "katilim_engel_kaldir": {
      yonetici();
      const no = Number(g.ortak_no);
      if (!Number.isInteger(no) || no < 1 || no > 9999) throw new Hata("Ortak numarası geçersiz.");
      const e = await katilimEngelleri();
      delete e.ortaklar[String(no)];
      for (const [c, n] of Object.entries(e.cihazlar)) if (n === String(no)) delete e.cihazlar[c];
      await katilimEngelYaz(e);
      return { tamam: true };
    }

    case "hesap_dogrulama_iste": {
      const h = await muavinHakki(u);
      if (h.hak) return { durum: "dogrulandi" };
      if (!h.dogrulama) throw new Hata(h.neden ?? "Hesap özetinizi gösteremiyoruz.", 403);
      const t = await smsTalebi(u.cihaz);
      if (!t || t.suresi_doldu || t.deneme >= SMS_DENEME) await smsTalepAc({ cihaz: u.cihaz, ad: u.ad, ortak_no: (u as any).ortak_no, telefon: (u as any).telefon }, "hesap");
      return { durum: smsDurumu(await smsTalebi(u.cihaz)) };
    }

    case "sms_kod_tekrar": {
      // Kod gelmediyse ya da süresi dolduysa muhasebeye yeniden haber verilir (saatte bir)
      const t = await smsTalebi(u.cihaz);
      if (!t) throw new Hata("Bekleyen bir doğrulama talebiniz yok.");
      if (!t.suresi_doldu && t.deneme < SMS_DENEME && Date.now() - Date.parse(t.created_at) < 3600e3) throw new Hata(`Talebiniz ${t.yalniz_baskan ? "YK Başkanına" : "muhasebeye"} iletildi. Bir saat içinde kod gelmezse yeniden isteyebilirsiniz.`);
      await smsTalepAc({ cihaz: u.cihaz, ad: u.ad, ortak_no: t.ortak_no, telefon: t.telefon, eslesti: t.eslesti, tg_id: t.tg_id ?? null, unvan: (u as any).unvan ?? undefined }, t.amac, !!t.yalniz_baskan);
      return { durum: "istendi" };
    }

    case "sms_kod_dogrula": {
      const t = await smsTalebi(u.cihaz);
      if (!t) throw new Hata("Bekleyen bir doğrulama talebiniz yok.");
      if (t.suresi_doldu) throw new Hata("Kodun süresi doldu. “Yeni kod iste”ye dokunun.");
      if (!t.kod_ozet) throw new Hata("Kodunuz henüz gönderilmedi. Muhasebe SMS gönderince buraya yazın.");
      if (t.deneme >= SMS_DENEME) throw new Hata("Çok fazla yanlış deneme yapıldı. “Yeni kod iste”ye dokunun.");
      // Güvenlik raporu md. 6: deneme hakkı kontrolden ÖNCE ve koşullu harcanır; aynı anda gelen istekler aynı hakkı kullanamaz
      const { data: hak } = await db.from("sms_dogrulama").update({ deneme: t.deneme + 1 }).eq("id", t.id).eq("deneme", t.deneme).select("id");
      if (!hak?.length) throw new Hata("Lütfen birkaç saniye sonra tekrar deneyin.", 409);
      const kod = String(g.kod ?? "").replace(/\D/g, "");
      if (kod.length !== 6 || !esitMi(await smsKodOzeti(t.id, kod), t.kod_ozet)) {
        const kalan = SMS_DENEME - t.deneme - 1;
        throw new Hata(kalan > 0 ? `Kod yanlış. ${kalan} deneme hakkınız kaldı.` : "Kod yanlış. Deneme hakkınız bitti; “Yeni kod iste”ye dokunun.");
      }
      const simdi = new Date().toISOString();
      await db.from("sms_dogrulama").update({ dogrulandi_at: simdi }).eq("id", t.id);
      const guncel: Record<string, unknown> = { sms_dogrulandi_at: simdi, dogrulama: null };
      let yeniOnay = false;
      if (t.amac === "kayit" && u.durum === "bekliyor") { guncel.durum = "onayli"; guncel.onay_at = simdi; yeniOnay = true; }
      await db.from("uyeler").update(guncel).eq("cihaz", u.cihaz);
      if (yeniOnay) await tekGiris(u.cihaz);
      if (yeniOnay && t.tg_id && !testCihaz(u.cihaz)) await katildiBildir(u.ad, (u as any).unvan || "kişisel linkle");
      else if (yeniOnay && !testCihaz(u.cihaz)) await katildiBildir(u.ad, t.ortak_no ? `${t.ortak_no} No'lu Ortak` : `YK Başkanının davetiyle${(u as any).unvan ? `, ${(u as any).unvan}` : ""}`);
      return { durum: yeniOnay ? "onayli" : u.durum, dogrulandi: true };
    }

    case "abone_var": {
      const { count } = await db.from("abonelikler").select("endpoint", { count: "exact", head: true }).eq("cihaz", u.cihaz);
      return { abone: (count ?? 0) > 0 };
    }

    case "deneme_bildirim": {
      // Bildirim ayar rehberi (2026-12-01): kişi kendi telefonuna deneme bildirimi yollar. 8 sn beklenir ki
      // telefonu kilitleyip kilit ekranında sesin ve bildirimin göründüğünü denetleyebilsin.
      const { count } = await db.from("abonelikler").select("endpoint", { count: "exact", head: true }).eq("cihaz", u.cihaz);
      if (!count) return { gonderildi: false };
      await new Promise((r) => setTimeout(r, 8000));
      const s = await bildir({ cihaz: u.cihaz }, "🔔 Deneme bildirimi", "Bu bildirimi gördüyseniz ve sesini duyduysanız ayarlarınız doğru. ✔");
      return { gonderildi: s.basarili > 0 };
    }

    case "izin_bildir": {
      // Telefonun bildirim izni; YK Başkanı üye listesinde kimin bildirim alamadığını görür
      const izin = ["granted", "denied", "default", "ios-tarayici", "desteklenmiyor"].includes(g.izin) ? g.izin : null;
      await db.from("uyeler").update({ bildirim_izni: izin }).eq("cihaz", u.cihaz);
      return { tamam: true };
    }

    // ---------- YK Başkanı ----------
    case "uye_listesi": {
      yonetici();
      let { data, error } = await db.from("uyeler")
        .select("cihaz, ad, rol, unvan, durum, ortak_no, ortak_adi, telefon, davetli_at, created_at, onay_at, son_gorulme, bildirim_izni, dogrulama, cihaz_turu").order("created_at", { ascending: false });
      if (error) throw error;
      const { data: ab } = await db.from("abonelikler").select("cihaz");
      const aboneler = new Set((ab ?? []).map((x: any) => x.cihaz));
      // Parselinde temsilci olan bekleyen başvurular YK Başkanının listesine gelmez (onay / ret temsilcinin)
      const uyeAr = await temsilciAraliklari();
      const smsB = await smsBasvurular();
      data = (data ?? []).filter((x: any) => !temsilciOnaylar(x, uyeAr) && !basvuruDustu(x, smsB));
      // Ortak başvurusunu resmi ortak listesiyle karşılaştır: aynı ortak no + listedeki telefonlardan biri
      const nolar = [...new Set((data ?? []).map((x: any) => x.ortak_no).filter(Boolean))];
      const { data: rehber } = nolar.length ? await db.from("ortak_rehberi").select("no, ad_ozet, tel_ozetleri, kelime_ozetleri").in("no", nolar) : { data: [] };
      const rh = new Map((rehber ?? []).map((r: any) => [r.no, r]));
      const liste = await Promise.all((data ?? []).map(async (x: any) => ({
        ...x,
        eslesme: x.ortak_no ? await listeyleKarsilastir(rh.get(x.ortak_no), x.ortak_adi || x.ad, x.telefon) : undefined,
        bildirim: aboneler.has(x.cihaz), ben: x.cihaz === u.cihaz,
        sms_son: x.durum === "bekliyor" && x.dogrulama === "sms" ? smsB.get(x.cihaz)?.son ?? undefined : undefined,
        // Temsilci 12 saatte onaylamadığı için YK Başkanına düşen başvuru
        temsilci_gecikti: temsilciBekliyor(x, uyeAr) || undefined,
      })));
      return { uyeler: liste };
    }

    case "rehber_ara": {
      // YK Başkanı davet için ortak numarasıyla ya da telefonla arar. Listede telefon okunabilir değil;
      // yazılan telefonun özeti çıkarılıp listedeki özetlerle karşılaştırılır.
      yonetici();
      // İsimle: yazılan her kelime (ad, soyad) listedeki kelime özetleriyle karşılaştırılır; kelimenin tamamı yazılmalı
      const ham = temiz(g.q, 60);
      const q = ham.replace(/\D/g, "");
      const kelimeler = /\p{L}/u.test(ham) ? adNorm(ham.replace(/[^\p{L}\s]/gu, " ")).split(" ").filter(Boolean) : [];
      if (!kelimeler.length && !q) return { sonuc: [] };
      const { data, error } = kelimeler.length
        ? await db.from("ortak_rehberi").select("no").contains("kelime_ozetleri", await Promise.all(kelimeler.map(rehberOzeti))).order("no").limit(30)
        : q.length >= 7
        ? await db.from("ortak_rehberi").select("no").contains("tel_ozetleri", [await rehberOzeti(telNorm(q))]).order("no")
        : await db.from("ortak_rehberi").select("no").eq("no", Number(q));
      if (error) throw error;
      const nolar = (data ?? []).map((r: any) => r.no);
      const { data: kayitli } = nolar.length
        ? await db.from("uyeler").select("ortak_no, durum").in("ortak_no", nolar).neq("durum", "cikarildi")
        : { data: [] };
      const durum = new Map((kayitli ?? []).map((k: any) => [k.ortak_no, k.durum]));
      return { sonuc: (data ?? []).map((r: any) => ({ ...r, durum: durum.get(r.no) ?? null })) };
    }

    case "tur_basla": {
      if (!DEVRIYE_ISARETLEYEN.includes(rol)) throw new Hata("Devriyeyi yalnızca müdür ve şef başlatır.", 403);
      const m = await mesaiAraligi();
      if (!mesaiIcinde(m)) throw new Hata(`Devriye yalnızca mesai saatlerinde (${m.metin}) başlatılabilir.`, 403);
      await acikTurlariKapat().catch(() => {});
      const { data: acik } = await db.from("devriye_turlari").select("*").eq("cihaz", u.cihaz).is("bitis", null).maybeSingle();
      if (acik) return { tur: acik, devam: true };
      const { data, error } = await db.from("devriye_turlari").insert({ cihaz: u.cihaz, ad: u.ad, rol, gun: sonGun(new Date(), 0), cihaz_turu: temiz(g.cihaz_turu, 60) || null }).select().single();
      if (error) throw error;
      return { tur: data };
    }

    case "tur_nokta": {
      // Telefonda biriken konum noktaları topluca gelir (internet kesilirse sonradan)
      if (!DEVRIYE_ISARETLEYEN.includes(rol)) throw new Hata("Yetkisiz.", 403);
      const { data: tur } = await db.from("devriye_turlari").select("*").eq("id", Number(g.tur_id)).eq("cihaz", u.cihaz).maybeSingle();
      if (!tur) throw new Hata("Devriye bulunamadı.", 404);
      await konumSorunYaz(tur, g.konum_sorun);
      const alt = Date.parse(tur.basla) - 60000, ust = (tur.bitis ? Date.parse(tur.bitis) : Date.now()) + 60000;
      const alan = await siteSiniri();
      const satirlar = (Array.isArray(g.noktalar) ? g.noktalar : []).slice(0, 1000).map((n: any) => ({
        tur_id: tur.id, zaman: Number(n?.z), lat: Number(n?.lat), lng: Number(n?.lng), dogruluk: Math.round(Number(n?.d) || 0), kopuk: !!n?.k,
      })).filter((n: any) => Number.isFinite(n.zaman) && n.zaman >= alt && n.zaman <= ust && Number.isFinite(n.lat) && Number.isFinite(n.lng)
        && n.dogruluk <= IZ_DOGRULUK_M && alanda(alan, n.lat, n.lng))
        .map((n: any) => ({ ...n, zaman: new Date(n.zaman).toISOString() }));
      if (satirlar.length) {
        const { error } = await db.from("devriye_izleri").upsert(satirlar, { onConflict: "tur_id,zaman", ignoreDuplicates: true });
        if (error) throw error;
      }
      return { alinan: satirlar.length };
    }

    case "tur_bitir": {
      if (!DEVRIYE_ISARETLEYEN.includes(rol)) throw new Hata("Yetkisiz.", 403);
      const { data: tur } = await db.from("devriye_turlari").select("*").eq("id", Number(g.tur_id)).eq("cihaz", u.cihaz).maybeSingle();
      if (!tur) throw new Hata("Devriye bulunamadı.", 404);
      if (["kilit", "video", "yok"].includes(g.ekran)) await db.from("devriye_turlari").update({ ekran: g.ekran }).eq("id", tur.id);
      await konumSorunYaz(tur, g.konum_sorun);
      if (tur.bitis) return { tur };
      return { tur: await turKapat(tur, g.neden === "mesai" ? "mesai" : "kullanici", Number(g.bitis), Number(g.kesinti_sn)) };
    }

    case "devriye_mesai": {
      yonetici();
      const bas = temiz(g.bas, 5), bit = temiz(g.bit, 5);
      if (!/^\d{2}:\d{2}$/.test(bas) || !/^\d{2}:\d{2}$/.test(bit) || bas >= bit) throw new Hata("Mesai saatlerini 08:00 ve 18:00 biçiminde, başlangıç bitişten önce olacak şekilde yazın.");
      const { error } = await db.from("ayarlar").upsert({ ad: "devriye_mesai", deger: `${bas}-${bit}` });
      if (error) throw error;
      return { tamam: true };
    }

    case "servis": {
      const { data } = await db.from("servis_guzergah").select("id, cizgi, duraklar, sure_sn, mesafe_m, kaydeden, created_at")
        .eq("aktif", true).order("id", { ascending: false }).limit(1).maybeSingle();
      const { data: st } = await db.from("ayarlar").select("deger").eq("ad", "servis_saatleri").maybeSingle();
      let saatler: string[] = [];
      try { const x = JSON.parse(String(st?.deger ?? "[]")); if (Array.isArray(x)) saatler = x.map(String); } catch { /* bozuk kayıt: boş liste */ }
      return { guzergah: data ?? null, saatler };
    }

    case "servis_saat_kaydet": {
      // Sefer saatlerini yalnızca YK Başkanı değiştirir; "SS:DD" biçiminde, sıralı ve tekrarsız saklanır
      yonetici();
      const ham = (Array.isArray(g.saatler) ? g.saatler : []).map((x: any) => temiz(x, 5));
      if (ham.some((x: string) => !/^([01]\d|2[0-3]):[0-5]\d$/.test(x))) throw new Hata("Saatleri doğru yazın (örn. 10:00).");
      const saatler = [...new Set<string>(ham)].sort();
      if (!saatler.length) throw new Hata("En az bir sefer saati olmalı.");
      if (saatler.length > 40) throw new Hata("En fazla 40 sefer saati girilebilir.");
      const { error } = await db.from("ayarlar").upsert({ ad: "servis_saatleri", deger: JSON.stringify(saatler) });
      if (error) throw error;
      return { saatler };
    }

    case "servis_kaydet": {
      yonetici();
      const sayi = (x: any) => Number.isFinite(Number(x)) ? Number(x) : NaN;
      const cizgi = (Array.isArray(g.cizgi) ? g.cizgi : []).slice(0, 5000)
        .map((p: any) => [Math.round(sayi(p?.[0]) * 1e6) / 1e6, Math.round(sayi(p?.[1]) * 1e6) / 1e6])
        .filter(([a, b]: number[]) => Math.abs(a) <= 90 && Math.abs(b) <= 180);
      if (cizgi.length < 2) throw new Hata("Güzergah çok kısa; kaydedilemedi.");
      const duraklar = (Array.isArray(g.duraklar) ? g.duraklar : []).slice(0, 60).map((d: any, i: number) => ({
        ad: temiz(d?.ad, 60) || `Durak ${i + 1}`, lat: sayi(d?.lat), lng: sayi(d?.lng), sn: Math.max(0, Math.round(sayi(d?.sn) || 0)),
      })).filter((d: any) => Number.isFinite(d.lat) && Number.isFinite(d.lng)).sort((a: any, b: any) => a.sn - b.sn);
      const sure_sn = Math.max(60, Math.min(6 * 3600, Math.round(sayi(g.sure_sn) || 0)));
      const mesafe_m = Math.max(0, Math.min(200000, Math.round(sayi(g.mesafe_m) || 0)));
      await db.from("servis_guzergah").update({ aktif: false }).eq("aktif", true);
      const { error } = await db.from("servis_guzergah").insert({ cizgi, duraklar, sure_sn, mesafe_m, kaydeden: u.ad });
      if (error) throw error;
      return { tamam: true };
    }

    // YK Başkanına özel davet: oluştur, listele, iptal et
    case "baskan_davet_olustur": {
      yonetici();
      if (temiz(g.alici, 80).split(/\s+/).filter(Boolean).length < 2) throw new Hata("Davet edeceğiniz kişinin adını ve soyadını yazın.");
      if (!temiz(g.telefon, 30)) throw new Hata("Davet edeceğiniz kişinin cep telefonunu yazın.");
      let kod = "";
      const r = crypto.getRandomValues(new Uint8Array(8));
      for (const b of r) kod += BDAVET_HARF[b % BDAVET_HARF.length];
      const { error } = await db.from("baskan_davetleri").insert({ kod_ozet: await bDavetOzeti(kod), alici: temiz(g.alici, 80) || null, telefon: g.telefon ? telefonCoz(g.telefon) : null, olusturan: u.ad,
        gorev: DAVET_GOREV[g.gorev] ? g.gorev : "davetli",
        son_tarih: new Date(Date.now() + BDAVET_GUN * 864e5).toISOString() });
      if (error) throw error;
      return { kod, gun: BDAVET_GUN };
    }
    // Kişiye özel link (2026-12-14): YK, TG, DK üyesi, animatör, restoran yetkilisi tek formdan; kişi linkle "giriş kodu iste"r,
    // YK Başkanı 6 haneli kodu SMS ile gönderir. Aynı adla kayıtlı kişi varsa yenisi açılmaz, telefonu güncellenir.
    // 2026-12-14 (YK Başkanı isteği): davet formunda ad yazılınca telefon kendiliğinden gelir.
    // Ad, ortak listesindeki özetle birebir karşılaştırılır (tahmin yok); bulunan ortak numarası hesap özeti için de kaydedilir.
    case "davet_ad_bul": {
      yonetici();
      const ad = temiz(g.ad, 80).replace(/\s+/g, " ").trim();
      if (ad.split(" ").length < 2) return { kayitli: null, ortaklar: [] };
      const { data: hepsi } = await db.from("tg_uyeleri").select("ad, unvan, telefon, hesap_nolari");
      const k = (hepsi ?? []).find((t: any) => adNorm(t.ad) === adNorm(ad));
      const { data: r } = await db.from("ortak_rehberi").select("no").eq("ad_ozet", await rehberOzeti(adNorm(ad)));
      const ortaklar = (r ?? []).map((x: any) => ({ no: x.no })).sort((a: any, b: any) => a.no - b.no);
      return { kayitli: k ? { ad: k.ad, unvan: k.unvan, telefon: k.telefon ?? null, hesap_nolari: k.hesap_nolari ?? [] } : null, ortaklar };
    }
    case "kisisel_link_olustur": {
      yonetici();
      const gv = KISISEL_GOREV[String(g.gorev)];
      if (!gv) throw new Hata("Görevi seçin.");
      const ad = temiz(g.ad, 80).replace(/\s+/g, " ").trim();
      if (ad.split(" ").length < 2) throw new Hata("Kişinin adını ve soyadını yazın.");
      const telefon = telefonCoz(g.telefon);
      // Ortak numarası yalnız ortak listesinde bu adla kayıtlıysa kabul edilir
      let ortakNo: number | null = null;
      if (Number.isInteger(Number(g.ortak_no)) && Number(g.ortak_no) > 0) {
        const { data: o } = await db.from("ortak_rehberi").select("no").eq("no", Number(g.ortak_no)).eq("ad_ozet", await rehberOzeti(adNorm(ad))).maybeSingle();
        if (o) ortakNo = o.no;
      }
      const { data: hepsi } = await db.from("tg_uyeleri").select("id, ad, unvan, rol, link, hesap_nolari");
      const var_ = (hepsi ?? []).find((t: any) => adNorm(t.ad) === adNorm(ad));
      if (var_) {
        const deg: any = { telefon };
        if (ortakNo && !(var_.hesap_nolari ?? []).includes(ortakNo)) deg.hesap_nolari = [...(var_.hesap_nolari ?? []), ortakNo];
        await db.from("tg_uyeleri").update(deg).eq("id", var_.id);
        const { hesap_nolari: _h, ...kalan } = var_;
        return { ...kalan, telefon, yeni: false };
      }
      for (let i = 0; i < 5; i++) {
        let kod = ""; for (const b of crypto.getRandomValues(new Uint8Array(6))) kod += BDAVET_HARF[b % BDAVET_HARF.length];
        const { data, error } = await db.from("tg_uyeleri").insert({ ad, unvan: gv.unvan, rol: gv.rol, kod, telefon, hesap_nolari: ortakNo ? [ortakNo] : null }).select("id, ad, unvan, rol, link").single();
        if (!error) return { ...data, telefon, yeni: true };
        if (!/duplicate|unique/i.test(error.message)) throw error;
      }
      throw new Hata("Link üretilemedi, tekrar deneyin.");
    }
    case "baskan_davetleri": {
      yonetici();
      const { data } = await db.from("baskan_davetleri").select("id, alici, telefon, gorev, son_tarih, iptal_at, kullanildi_at, kullanan_ad, created_at").order("created_at", { ascending: false }).limit(20);
      return { davetler: data ?? [] };
    }
    case "baskan_davet_iptal": {
      yonetici();
      await db.from("baskan_davetleri").update({ iptal_at: new Date().toISOString() }).eq("id", Number(g.id)).is("kullanildi_at", null);
      return { tamam: true };
    }

    case "davet_kodu": {
      throw new Hata("Ortağa özel davet kodu kaldırıldı. Ortaklar, Davet ve Ayarlar'daki ortak linkiyle başvurur ve SMS koduyla girer.", 410);
      yonetici();
      const no = Number(temiz(g.ortak_no, 6));
      const { data: r } = await db.from("ortak_rehberi").select("no").eq("no", no).maybeSingle();
      if (!r) throw new Hata("Bu numara ortak listesinde yok.");
      return { kod: await davetKoduUret(no, u.ad), gun: DAVET_GUN };
    }

    case "uye_onayla":
    case "uye_cikar":
    case "uye_geri_al": {
      yonetici();
      const hedef = temiz(g.hedef, 80);
      if (hedef === u.cihaz) throw new Hata("Kendi telefonunuzu değiştiremezsiniz.");
      const durum = eylem === "uye_cikar" ? "cikarildi" : "onayli";
      if (durum === "cikarildi") await yoneticiyeDokunma(hedef);
      if (eylem === "uye_onayla") {
        const { data: on } = await db.from("uyeler").select("rol, unvan, ortak_no, durum, dogrulama, created_at").eq("cihaz", hedef).maybeSingle();
        if ((on as any)?.dogrulama === "sms") throw new Hata("Bu ortak SMS koduyla katılır. Yönetim Kurulu ekranındaki “SMS Giriş Kodları”ndan kodu üretip SMS ile gönderin.", 400);
        if (temsilciOnaylar(on, await temsilciAraliklari())) throw new Hata("Bu başvuruyu ortağın parsel temsilcisi onaylar.", 403);
      }
      if (durum === "onayli") {
        const { count } = await db.from("uyeler").select("cihaz", { count: "exact", head: true }).eq("durum", "onayli");
        if ((count ?? 0) >= MAKS_UYE) throw new Hata(`Grup dolu (${MAKS_UYE} kişi). Yeni üye için önce birini çıkarın.`);
      }
      const { data, error } = await db.from("uyeler")
        .update({ durum, onay_at: durum === "onayli" ? new Date().toISOString() : null, cikarilma_at: durum === "cikarildi" ? new Date().toISOString() : null })
        .eq("cihaz", hedef).select("ad, ortak_no, unvan").maybeSingle();
      if (error) throw error;
      if (!data) throw new Hata("Üye bulunamadı.");
      // Yakınları kendi telefonlarından girebilir; ama aynı kişinin eski girişi kapanır (tekGiris)
      if (durum === "onayli") await tekGiris(hedef);
      if (durum === "cikarildi") {
        await db.from("abonelikler").delete().eq("cihaz", hedef);
      } else {
        await duyur({ cihaz: hedef }, "Gruba kabul edildiniz", "SPORKENT ASİSTAN uygulamasını kullanmaya başlayabilirsiniz.");
      }
      return { tamam: true };
    }

    case "uye_sil": {
      // Reddedilen başvuruyu ya da çıkarılan üyeyi listeden tamamen kaldırır (tekrar kodla başvurabilir)
      yonetici();
      const hedef = temiz(g.hedef, 80);
      if (hedef === u.cihaz) throw new Hata("Kendi telefonunuzu silemezsiniz.");
      await yoneticiyeDokunma(hedef);
      await db.from("abonelikler").delete().eq("cihaz", hedef);
      await db.from("uyeler").delete().eq("cihaz", hedef);
      return { tamam: true };
    }

    case "yonetici_degistir": {
      // Başkanlık devri: seçilen üye YK başkanı olur, bütün eski YK Başkanı telefonları seçilen göreve iner.
      // Eski YK Başkanı kodla geri giremesin diye YK Başkanı kodu yenilenir; yeni YK Başkanı ayarlarda görür.
      yonetici();
      const hedef = temiz(g.hedef, 80);
      const eskiRol = g.eski_rol === "uye" ? "uye" : "yonetim";
      const { data: yeni } = await db.from("uyeler").select("cihaz, ad, rol, durum").eq("cihaz", hedef).maybeSingle();
      if (!yeni || yeni.durum !== "onayli") throw new Hata("Yeni YK Başkanı gruptaki onaylı biri olmalı.");
      if (yeni.rol === "baskan") throw new Hata("Bu kişi zaten YK Başkanı.");
      const { data: eskiler } = await db.from("uyeler").select("cihaz").eq("rol", "baskan");
      const eskiCihazlar = (eskiler ?? []).map((x: any) => x.cihaz);
      // Önce yeni YK Başkanı atanır; bir adım yarıda kalsa bile grup YK Başkanı olmadan kalmaz
      const { error: e1 } = await db.from("uyeler").update({ rol: "baskan" }).eq("cihaz", hedef);
      if (e1) throw e1;
      await db.from("abonelikler").update({ rol: "baskan" }).eq("cihaz", hedef);
      const { error: e2 } = await db.from("uyeler").update({ rol: eskiRol }).in("cihaz", eskiCihazlar);
      if (e2) throw e2;
      await db.from("abonelikler").update({ rol: eskiRol }).in("cihaz", eskiCihazlar);
      // Kişisel kod listesi: yeni başkan kendi koduyla girse de başkan (YK Başkanı) olarak girer; eski başkan seçilen göreve iner
      const { data: eskiAdlar } = await db.from("uyeler").select("ad").in("cihaz", eskiCihazlar);
      const eskiAd = [...new Set((eskiAdlar ?? []).map((x: any) => yalinAd(x.ad)))];
      // Addaki "(YK Başkanı)" eki de devredilir
      for (const x of new Set((eskiAdlar ?? []).map((x: any) => String(x.ad)))) if (yalinAd(x) !== x) await db.from("uyeler").update({ ad: yalinAd(x) }).in("cihaz", eskiCihazlar).eq("ad", x);
      await db.from("uyeler").update({ ad: baskanAdi([yeni.ad]) ?? yeni.ad }).eq("cihaz", hedef);
      if (eskiAd.length) await db.from("tg_uyeleri").update({ rol: eskiRol, unvan: eskiRol === "yonetim" ? "YK Üyesi" : "TG Üyesi" }).in("ad", eskiAd).eq("rol", "baskan");
      await db.from("tg_uyeleri").update({ rol: "baskan", unvan: "YK Başkanı" }).eq("ad", yeni.ad);
      // Ortakların gördüğü Yönetim Kurulu kartları: "Başkan" görevi yeni başkana geçer
      if (eskiAd.length) await db.from("yk_iletisim").update({ gorev: eskiRol === "yonetim" ? "Yönetim Kurulu Üyesi" : null }).in("ad", eskiAd).eq("grup", "yk").ilike("gorev", "%başkan%");
      await db.from("yk_iletisim").update({ gorev: "Yönetim Kurulu Başkanı" }).eq("ad", yeni.ad).eq("grup", "yk");
      const yeniKod = gucluKod("baskan");
      await db.from("ayarlar").upsert({ ad: "kod_baskan", deger: yeniKod });
      await duyur({ cihaz: hedef }, "Yönetim Kurulu Başkanı oldunuz",
        `${u.ad} Yönetim Kurulu Başkanlığını size devretti. Üyeler ve ayarlar artık sizde.`, { sayfa: "uyeler" });
      return { rol: eskiRol };
    }

    case "tg_listesi": {
      yonetici();
      const { data, error } = await db.from("tg_uyeleri").select("id, ad, unvan, kod, link, rol, hesap_nolari, telefon").order("rol", { ascending: false }).order("id");
      if (error) throw error;
      // Hesap numarası tanımlı olmayanlara öneri: adının resmi ortak listesinde geçtiği numaralar (YK Başkanı doğrulayıp kaydeder)
      for (const t of data ?? []) {
        if (Array.isArray(t.hesap_nolari) && t.hesap_nolari.length) continue;
        const { data: r } = await db.from("ortak_rehberi").select("no").eq("ad_ozet", await rehberOzeti(adNorm(t.ad)));
        (t as any).aday_nolar = (r ?? []).map((x: any) => x.no).sort((a: number, b: number) => a - b);
      }
      const { data: k } = await db.from("uyeler").select("ad").in("rol", ["uye", "yonetim"]).eq("durum", "onayli");
      const giren = new Set((k ?? []).map((x: any) => x.ad));
      return { tg: (data ?? []).map((t: any) => ({ ...t, kullaniliyor: giren.has(t.ad) })) };
    }


    case "tg_hesap_kaydet": {
      // YK Başkanı: YK/TG üyesinin hesap özetini görebileceği ortak numaraları (güvenlik raporu md. 2)
      yonetici();
      const id = Number(g.id);
      const nolar = [...new Set((Array.isArray(g.nolar) ? g.nolar : []).map(Number))].filter((n) => Number.isInteger(n) && n >= 1 && n <= 9999).sort((a, b) => a - b).slice(0, 10);
      if (!Number.isInteger(id)) throw new Hata("Kişi bulunamadı.");
      const { data, error } = await db.from("tg_uyeleri").update({ hesap_nolari: nolar.length ? nolar : null }).eq("id", id).select("id, hesap_nolari").maybeSingle();
      if (error) throw error;
      if (!data) throw new Hata("Kişi bulunamadı.", 404);
      return { hesap_nolari: data.hesap_nolari ?? [] };
    }

    case "kodlar": {
      yonetici();
      return { kodlar: await kodlar(), varsayilan_sure: await varsayilanSure() };
    }

    case "kod_degistir": {
      yonetici();
      const hedefRol = g.rol as Rol;
      if (!ROLLER.includes(hedefRol)) throw new Hata("Geçersiz rol.");
      const yeni = temiz(g.yeni, 60);
      if (yeni.length < 6 || /\s/.test(yeni)) throw new Hata("Kod en az 6 karakter olmalı ve boşluk içermemeli.");
      const hepsi = await kodlar();
      if (ROLLER.some((r) => r !== hedefRol && hepsi[r].toLowerCase() === yeni.toLowerCase())) {
        throw new Hata("Bu kod başka bir grup için kullanılıyor.");
      }
      const { error } = await db.from("ayarlar").upsert({ ad: `kod_${hedefRol}`, deger: yeni });
      if (error) throw error;
      return { tamam: true };
    }

    case "hepsini_sil": {
      yonetici();
      if (temiz(g.onay) !== "SİL") throw new Hata("Onay için büyük harflerle SİL yazın.");
      await tumFotograflariSil();
      const { error } = await db.rpc("kayitlari_sifirla");
      if (error) throw error;
      return { tamam: true };
    }

    default:
      throw new Hata("Bilinmeyen işlem.");
  }
}

// Her sabah zamanlayıcı (pg_cron) çağırır: süresi geçen işleri yönetime bildirir.
const CRON_ANAHTARI = Deno.env.get("CRON_ANAHTARI") ?? "";

// KVKK saklama süresi: çıkarılan üye 90 gün, onaylanmadan bekleyen başvuru 30 gün sonra kendiliğinden silinir
const CIKARILAN_SAKLAMA_GUN = 90, BASVURU_SAKLAMA_GUN = 30;
async function eskiUyeleriSil() {
  const once = (gun: number) => new Date(Date.now() - gun * 864e5).toISOString();
  const { data: a } = await db.from("uyeler").select("cihaz").eq("durum", "cikarildi").lt("cikarilma_at", once(CIKARILAN_SAKLAMA_GUN));
  const { data: b } = await db.from("uyeler").select("cihaz").eq("durum", "bekliyor").lt("created_at", once(BASVURU_SAKLAMA_GUN));
  const cihazlar = [...(a ?? []), ...(b ?? [])].map((x: any) => x.cihaz);
  if (cihazlar.length) {
    await db.from("abonelikler").delete().in("cihaz", cihazlar);
    await db.from("uyeler").delete().in("cihaz", cihazlar).neq("rol", "baskan");
  }
  return cihazlar.length;
}

// ---------- Duyurular ve Restoran duyuruları 24 saat sonra kendiliğinden silinir, Restoran menüsü yenisi yüklenene kadar kalır; video yalnız TG Sohbeti'ne yüklenir (2026-12-16, YK Başkanı isteği) ----------
const VIDEO_UZANTI = ["mp4", "mov", "m4v", "webm", "3gp"];
const VIDEO_YOK = "Buraya video yüklenmez. Videoyu YouTube'a ya da Instagram'a koyup bağlantısını yazı kutusuna yapıştırın.";
const VIDEO_MB_TG = 50; // TG Sohbeti (2026-12-03): üye sayısı az; depolamanın tek dosya sınırı 50 MB
const DUYURU_SAAT = 24;
// Onay bekleyen duyurunun süresi onaylandığı andan sayılır: onayda created_at yenilenir
const paylasimSaati = (x: any) => x.bolum === "duyuru" || (x.bolum === "restoran" && x.kategori !== "menu") ? DUYURU_SAAT : 0;
const paylasimSilinme = (x: any) => paylasimSaati(x) ? new Date(Date.parse(x.created_at) + paylasimSaati(x) * 3600e3).toISOString() : null;
const paylasimEskidi = (x: any) => paylasimSaati(x) > 0 && !x.onay_bekliyor && Date.parse(x.created_at) < Date.now() - paylasimSaati(x) * 3600e3;
async function videoBoyutKontrol(yol: string, sinirMb = VIDEO_MB_TG) {
  const i = yol.lastIndexOf("/");
  const { data } = await db.storage.from(BUCKET).list(yol.slice(0, i), { search: yol.slice(i + 1), limit: 1 });
  const boyut = Number((data?.[0] as any)?.metadata?.size ?? 0);
  if (!data?.length) throw new Hata("Video yüklenemedi, tekrar deneyin.");
  if (boyut > sinirMb * 1048576) {
    await db.storage.from(BUCKET).remove([yol]);
    throw new Hata(`Bu video ${(boyut / 1048576).toFixed(0)} MB; program için çok büyük. En fazla ${sinirMb} MB'lık video yayınlanabilir.`);
  }
}
// Yeni menü gelince öncekiler silinir. Son 1 saatte paylaşılanlar kalır: menü birkaç resim ya da sayfa olarak art arda yüklenebilir
async function eskiMenuSil(yeniId: number) {
  const { data, error } = await db.from("restoran_paylasim").select("id, yol, onizleme_yol").eq("bolum", "restoran").eq("kategori", "menu")
    .neq("id", yeniId).lt("created_at", new Date(Date.now() - 3600e3).toISOString());
  if (error) throw error;
  if (!data?.length) return 0;
  const yollar = data.flatMap(dosyaYollari);
  if (yollar.length) { const { error: e } = await db.storage.from(BUCKET).remove(yollar); if (e) throw e; }
  const { error: e2 } = await db.from("restoran_paylasim").delete().in("id", data.map((x: any) => x.id));
  if (e2) throw e2;
  return data.length;
}

async function eskiPaylasimlariSil() {
  const { data, error } = await db.from("restoran_paylasim").select("id, bolum, kategori, tur, yol, onizleme_yol, created_at, onay_bekliyor")
    .in("bolum", ["duyuru", "restoran"]).eq("onay_bekliyor", false).lt("created_at", new Date(Date.now() - DUYURU_SAAT * 3600e3).toISOString());
  if (error) throw error;
  const eski = (data ?? []).filter(paylasimEskidi);
  if (!eski.length) return 0;
  const yollar = eski.flatMap(dosyaYollari);
  if (yollar.length) { const { error: e } = await db.storage.from(BUCKET).remove(yollar); if (e) throw e; } // dosya silinemezse kayıt durur, yeniden denenir
  const { error: e2 } = await db.from("restoran_paylasim").delete().in("id", eski.map((x: any) => x.id));
  if (e2) throw e2;
  return eski.length;
}

async function eskiDevriyeSil() {
  const sinir = sonGun(new Date(Date.now() - DEVRIYE_SAKLAMA_GUN * 864e5), 0);
  await db.from("devriye_turlari").delete().lt("gun", sinir); // izleri de birlikte silinir
}
// Bakılanlar silinir (2026-12-15, YK Başkanı kararı): kullanım kayıtları bakıldıktan 1 saat, hiç bakılmazsa 30 gün sonra;
// aylık rapor PDF'leri açıldıktan 1 saat (paylaşıldıysa 24 saat) sonra. Saat başı çalışır (rutin_saat).
async function bakilanlariSil() {
  const simdi = new Date().toISOString(), gunTr = (ms: number) => new Date(ms + 3 * 3600e3).toISOString().slice(0, 10);
  const eski = await db.from("kullanim").delete().lt("gun", gunTr(Date.now() - 30 * 86400e3));
  if (eski.error) throw eski.error;
  const bakildi = Date.parse(String((await ayarJson("kullanim_bakildi")) ?? ""));
  if (bakildi && Date.now() - bakildi > 3600e3) {
    const { error } = await db.from("kullanim").delete().lte("gun", gunTr(bakildi));
    if (error) throw error;
    await db.from("ayarlar").delete().eq("ad", "kullanim_bakildi");
  }
  let rapor = 0;
  const { data } = await db.from("faaliyet_raporlari").select("ay, silinecek");
  for (const r of (data ?? []) as any[]) {
    const s = r.silinecek ?? {}, turler = RAPOR_TURLERI.filter((t) => s[t] && s[t] !== "silindi" && s[t] < simdi);
    if (!turler.length) continue;
    const { error } = await db.storage.from(BUCKET).remove(turler.flatMap((t) => [raporYolu(r.ay, t), eskiRaporYolu(r.ay, t)]));
    if (error) throw error;
    for (const t of turler) s[t] = "silindi";
    rapor += turler.length;
    if (RAPOR_TURLERI.every((t) => s[t] === "silindi")) await db.from("faaliyet_raporlari").delete().eq("ay", r.ay);
    else await db.from("faaliyet_raporlari").update({ silinecek: s }).eq("ay", r.ay);
  }
  return { rapor };
}
// ---------- Saha Takip Raporu (aylık) ----------
type RaporTur = "tum" | "yk" | "saha";
const RAPOR_TURLERI: RaporTur[] = ["tum", "yk", "saha"];
const AY_ADLARI = ["Ocak", "Şubat", "Mart", "Nisan", "Mayıs", "Haziran", "Temmuz", "Ağustos", "Eylül", "Ekim", "Kasım", "Aralık"];
const RAPOR_ADI: Record<RaporTur, string> = { tum: "Saha Takip Raporu", yk: "YK Saha Takip Raporu", saha: "Saha Takip Raporu (Ortak Bildirimleri)" };
// Dosya adı ayın adıyla: "Kasım 2026 Saha Takip Raporu.pdf" (depoda Türkçe harfsiz yazılır, indirilen dosyanın adı Türkçe)
const raporAdi = (ay: string, tur: RaporTur) => `${AY_ADLARI[Number(ay.slice(5, 7)) - 1]} ${ay.slice(0, 4)} ${RAPOR_ADI[tur]}`;
const asciiAd = (s: string) => s.replace(/ı/g, "i").replace(/İ/g, "I").replace(/ş/g, "s").replace(/Ş/g, "S").replace(/ğ/g, "g").replace(/Ğ/g, "G")
  .replace(/ü/g, "u").replace(/Ü/g, "U").replace(/ö/g, "o").replace(/Ö/g, "O").replace(/ç/g, "c").replace(/Ç/g, "C").replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "");
const raporYolu = (ay: string, tur: RaporTur) => `raporlar/${ay}/${asciiAd(raporAdi(ay, tur))}.pdf`;
const eskiRaporYolu = (ay: string, tur: RaporTur) => `raporlar/faaliyet-${ay}-${tur}.pdf`;
// Paylaşım linki: WhatsApp'tan gönderilebilsin diye uzun süreli; dosya silinince link de çalışmaz; inen dosyanın adı "Kasım 2026 Saha Takip Raporu.pdf"
const raporLinkleri = async (ay: string) => {
  const sonuc: Record<string, string | null> = {};
  for (const t of RAPOR_TURLERI) {
    const ad = `${raporAdi(ay, t)}.pdf`;
    let { data } = await db.storage.from(BUCKET).createSignedUrl(raporYolu(ay, t), 60 * 60 * 24 * 365, { download: ad });
    if (!data) ({ data } = await db.storage.from(BUCKET).createSignedUrl(eskiRaporYolu(ay, t), 60 * 60 * 24 * 365, { download: ad }));
    sonuc[t] = data?.signedUrl ?? null;
  }
  return sonuc;
};
async function aylikRaporHazirla(ay: string, bildirimle: boolean) {
  const [yil, a] = ay.split("-").map(Number);
  const bas = new Date(Date.UTC(yil, a - 1, 1) - 3 * 3600e3).toISOString(); // Türkiye saatiyle ayın başı
  const bit = new Date(Date.UTC(yil, a, 1) - 3 * 3600e3).toISOString();
  const { data: isler, error } = await db.from("kayitlar")
    .select("id, no, yer, bolge, sorun, bildiren, created_at, kapatan, kapanis_at, sonuc, foto_once, foto_sonra, gizli")
    .eq("durum", "tamam").gte("kapanis_at", bas).lt("kapanis_at", bit).order("kapanis_at");
  if (error) throw error;
  const { data: program } = await db.from("is_programi").select("baslik, aciklama, yapan, yapildi_at")
    .gte("yapildi_at", bas).lt("yapildi_at", bit).order("yapildi_at");
  const ayAdi = `${AY_ADLARI[a - 1]} ${yil}`;
  const logo = await fetch("https://sporkentisletmekooperatifi.github.io/logo-yatay.png").then((r) => r.ok ? r.arrayBuffer() : null).catch(() => null);
  // Fotoğraflar bir kez indirilir, üç raporda da kullanılır
  const onbellek = new Map<string, Promise<Uint8Array | null>>();
  const foto = (yol: string) => {
    if (!onbellek.has(yol)) onbellek.set(yol, db.storage.from(BUCKET).download(yol).then(async ({ data }) => data ? new Uint8Array(await data.arrayBuffer()) : null));
    return onbellek.get(yol)!;
  };
  const hepsi = isler ?? [];
  const parca: Record<RaporTur, any[]> = { tum: hepsi, yk: hepsi.filter((x: any) => x.gizli), saha: hepsi.filter((x: any) => !x.gizli) };
  for (const tur of RAPOR_TURLERI) {
    const pdf = await raporPdf(
      { PDFDocument, rgb, fontkit, fontNormal: ROBOTO_NORMAL(), fontKalin: ROBOTO_KALIN(), logo: logo ? new Uint8Array(logo) : null },
      { tur, ayAdi, hazirlanma: new Date().toISOString(), isler: parca[tur], program: tur === "saha" ? [] : program ?? [] }, foto,
    );
    const { error: ye } = await db.storage.from(BUCKET).upload(raporYolu(ay, tur), pdf, { contentType: "application/pdf", upsert: true });
    if (ye) throw ye;
    // Kopyası YK Başkanının Google Drive'ına (2026-12-23); Drive'a ulaşılamazsa rapor yine hazırlanır
    if (DRIVE_ADRES) await driveKaydet(["Saha Takip Raporları", String(yil)], `${raporAdi(ay, tur)}.pdf`, pdf).catch((e) => console.error("Drive", String(e)));
  }
  const yol = raporYolu(ay, "tum");
  await db.from("faaliyet_raporlari").upsert({ ay, yol, is_sayisi: hepsi.length, program_sayisi: program?.length ?? 0, olusturma: new Date().toISOString(), silinecek: {} });
  if (bildirimle) await bildir(["baskan"], `📑 ${ayAdi} Saha Takip Raporu hazır`, `${hepsi.length} yapılan iş: Saha Takip, YK Saha Takip ve Ortak Bildirimleri raporları PDF olarak hazırlandı. Açmak için dokunun.`, { sayfa: "faaliyet" });
  return { ay, ayAdi, yol, is_sayisi: isler?.length ?? 0, program_sayisi: program?.length ?? 0 };
}
// ---------- Muhasebe İş Takibi (2026-12-01, kullanıcı isteği) ----------
// Muhasebe işaretler (YK Başkanı da işaretleyebilir); YK Başkanı ve YK üyeleri izler.
// Kalemler muhasebe_kalemleri tablosunda: YK Başkanı Ayarlar ve Veri Girişi'nden ekler, değiştirir, siler.
// Muhasebe Rutin İşler (2026-12-09): ödeme/beyan takvimi ile rutin işler tek listede. YK Başkanı, YK üyeleri, müdür ve muhasebe görür;
// yalnız muhasebe ve müdür "yapıldı" işaretler; YK Başkanı ekler, siler, tarih seçer. Hatırlatma son günden 1 gün önce dördüne de gider.
const MIS_GOREN: Rol[] = ["baskan", "yonetim", "mudur", "muhasebe"];
const MIS_ISARETLEYEN: Rol[] = ["muhasebe", "mudur"];
// Araçlar: her sabah 09.00'da; muayene ya da sigorta bitişine 7 gün kala, 1 gün kala ve süresi geçince birer bildirim
const ARAC_YAZAN: Rol[] = ["muhasebe", "baskan"];
async function aracHatirlat() {
  const bugun = sonGun(new Date(), 0);
  const { data, error } = await db.from("araclar").select("id, ad, plaka, muayene, sigorta, muayene_hatirlatma, sigorta_hatirlatma");
  if (error) throw error;
  const satirlar: { gun: number; yazi: string }[] = [];
  for (const a of data ?? []) {
    const yeni: Record<string, number> = {};
    for (const [alan, ne] of [["muayene", "Muayene"], ["sigorta", "Sigorta"]]) {
      if (!a[alan]) continue;
      const gun = Math.round((Date.parse(a[alan]) - Date.parse(bugun)) / 864e5), asama = gun < 0 ? 3 : gun <= 1 ? 2 : gun <= 7 ? 1 : 0;
      if (asama <= a[alan + "_hatirlatma"]) continue;
      yeni[alan + "_hatirlatma"] = asama;
      satirlar.push({ gun, yazi: `• ${a.ad}${a.plaka ? ` (${a.plaka})` : ""}: ${ne} ${a[alan].split("-").reverse().join(".")}, ${gun < 0 ? "süresi geçti" : gun === 0 ? "bugün son gün" : gun === 1 ? "yarın son gün" : `${gun} gün kaldı`}` });
    }
    if (Object.keys(yeni).length) { const { error: e } = await db.from("araclar").update(yeni).eq("id", a.id); if (e) throw e; }
  }
  if (!satirlar.length) return { arac: 0 };
  satirlar.sort((x, y) => x.gun - y.gun);
  await bildir(MIS_GOREN, satirlar[0].gun < 0 ? "⚠ Araç muayene / sigorta süresi geçti" : "🚜 Araç muayene / sigorta tarihi yaklaşıyor", satirlar.map((s) => s.yazi).join("\n").slice(0, 400), { sayfa: "araclar" });
  return { arac: satirlar.length };
}
const misTarihli = (k: { gun: number | null; ayin_sonu: boolean; hafta_gunu?: number | null }) => !!(k.gun || k.ayin_sonu || k.hafta_gunu);
const MIS_GUN_ADI = ["Pazartesi", "Salı", "Çarşamba", "Perşembe", "Cuma", "Cumartesi", "Pazar"];
// "YYYY-AA" ya da haftalık işler için "YYYY-AA-GG" (o haftanın tarihi)
const isaretAyGecerli = (ay: unknown) => ayGecerli(ay) || (/^\d{4}-\d{2}-\d{2}$/.test(String(ay ?? "")) && ayGecerli(String(ay).slice(0, 7)));
const MIS_AY_ADI = ["Ocak", "Şubat", "Mart", "Nisan", "Mayıs", "Haziran", "Temmuz", "Ağustos", "Eylül", "Ekim", "Kasım", "Aralık"];
const ayGecerli = (ay: unknown) => /^\d{4}-(0[1-9]|1[0-2])$/.test(String(ay ?? ""));
const misPeriyot = (aylar: number[] | null, yil?: number | null, hafta?: number | null) => hafta ? `Her hafta ${MIS_GUN_ADI[hafta - 1]}` : yil ? `Yalnız ${yil}${aylar?.length ? " " + aylar.map((a) => MIS_AY_ADI[a - 1]).join(", ") : ""} (bir kez)`
  : !aylar?.length ? "Her ay" : aylar.length === 1 ? `Yılda bir (${MIS_AY_ADI[aylar[0] - 1]})` : aylar.map((a) => MIS_AY_ADI[a - 1]).join(", ");
async function misKalemleri(tur?: "rutin" | "odeme") {
  let q = db.from("muhasebe_kalemleri").select("kod, tur, ad, gun, ayin_sonu, aylar, yil, onceden, sira, hafta_gunu, saat, created_at").order("sira").order("created_at");
  if (tur) q = q.eq("tur", tur);
  const { data, error } = await q; if (error) throw error;
  return (data ?? []) as { kod: string; tur: string; ad: string; gun: number | null; ayin_sonu: boolean; aylar: number[] | null; yil: number | null; onceden: number | null; sira: number; hafta_gunu: number | null; saat: string | null; created_at: string }[];
}
function misOdemeleri(ay: string, kalemler: Awaited<ReturnType<typeof misKalemleri>>) {
  const [y, m] = ay.split("-").map(Number);
  const ayinSonu = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const satir = (o: typeof kalemler[number], son_gun: string, anahtar: string) => {
    const onceden = o.onceden && o.onceden > 0 ? o.onceden : 1;
    return { kod: o.kod, ad: o.ad, periyot: misPeriyot(o.aylar, o.yil, o.hafta_gunu), son_gun, onceden, anahtar, saat: o.saat ?? null, hatirlatma: sonGun(son_gun + "T00:00:00Z", -onceden) };
  };
  // Haftalık işler: ayın içindeki her o gün ayrı satır; işaret anahtarı o günün tarihi
  const haftalik = kalemler.filter((o) => o.hafta_gunu).flatMap((o) => {
    const gunler: string[] = [];
    for (let d = 1; d <= ayinSonu; d++) {
      const hg = (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7 + 1;
      if (hg === o.hafta_gunu) gunler.push(`${ay}-${String(d).padStart(2, "0")}`);
    }
    return gunler.map((t) => satir(o, t, t));
  });
  return [...haftalik, ...kalemler.filter((o) => !o.hafta_gunu && misTarihli(o) && (!o.yil || o.yil === y) && (!o.aylar?.length || o.aylar.includes(m))).map((o) => {
    const gun = o.ayin_sonu || !o.gun ? ayinSonu : Math.min(o.gun, ayinSonu);
    return satir(o, `${ay}-${String(gun).padStart(2, "0")}`, ay);
  })].sort((a, b) => a.son_gun.localeCompare(b.son_gun));
}
// 2026-12-14 (YK Başkanı kararı): son gün, işin saatinden 1 saat sonra "yapıldı" işaretlenmemişse. Bütün işlerin saati kendiliğinden 10:00'dır.
// YK Başkanı, YK üyeleri, müdür ve muhasebeye AYNI GÜN bildirim gider; ertesi güne bildirim bırakılmaz.
// Günde en çok iki bildirim (YK Başkanı kararı): işin saatinden 1 saat sonra (10:00 → 11:00) ve iş hâlâ yapılmadıysa 16:00'da.
const MIS_VARSAYILAN_SAAT = "10:00";
const trSaat = () => new Date(Date.now() + 3 * 3600e3).toISOString().slice(11, 16);
// Bildirim saati: işin saati (yoksa 10:00) + 1 saat; gece yarısını geçmez
const misBildirimSaati = (saat: string | null) => { const [h, m] = (saat || MIS_VARSAYILAN_SAAT).split(":").map(Number); return h >= 23 ? "23:59" : `${String(h + 1).padStart(2, "0")}:${String(m).padStart(2, "0")}`; };
async function misGecikmeBildir() {
  const bugun = sonGun(new Date(), 0), simdi = trSaat();
  const kalemler = await misKalemleri();
  const gecen = misOdemeleri(bugun.slice(0, 7), kalemler).filter((o) => o.son_gun === bugun && misBildirimSaati(o.saat) <= simdi);
  if (!gecen.length) return { rutin_gecikme: 0 };
  const { data } = await db.from("muhasebe_is_takip").select("ay, kalem, yapildi_at, gecikme_at").in("ay", [...new Set(gecen.map((o) => o.anahtar))]).in("kalem", gecen.map((o) => o.kod));
  const d = new Map((data ?? []).map((x: any) => [x.ay + "|" + x.kalem, x]));
  // Birinci bildirim: hiç gönderilmediyse. İkinci: saat 16:00 olduysa ve birincisi 16:00'dan önce gittiyse (bugün)
  const ilkSaat = (t: string) => new Date(Date.parse(t) + 3 * 3600e3).toISOString();
  const yapilmayan = gecen.filter((o) => { const x: any = d.get(o.anahtar + "|" + o.kod); if (x?.yapildi_at) return false;
    if (!x?.gecikme_at) return true;
    const once = ilkSaat(x.gecikme_at);
    return simdi >= "16:00" && once.slice(0, 10) === bugun && once.slice(11, 16) < "15:55"; });
  if (!yapilmayan.length) return { rutin_gecikme: 0 };
  // Önce işaretlenir: aynı saatte iki kez gitmesin
  const an = new Date().toISOString();
  const { error } = await db.from("muhasebe_is_takip").upsert(yapilmayan.map((o) => ({ ay: o.anahtar, kalem: o.kod, gecikme_at: an, updated_at: an })));
  if (error) throw error;
  await bildir(MIS_GOREN, yapilmayan.length === 1 ? `⚠ Yapılmadı: ${yapilmayan[0].ad}`.slice(0, 80) : `⚠ ${yapilmayan.length} rutin iş yapılmadı`,
    `${yapilmayan.map((o) => `• ${o.ad} (bugün saat ${o.saat || MIS_VARSAYILAN_SAAT}'e kadar)`).join("\n")}\nMuhasebe Rutin İşler'de “yapıldı” işaretlenmedi. ${simdi >= "16:00" ? "Bugünkü son hatırlatma." : "Yapılmazsa saat 16:00'da yeniden hatırlatılır."}`.slice(0, 400), { sayfa: "muhasebe-rutin", vurgu: yapilmayan.map((o: any) => o.kod) });
  return { rutin_gecikme: yapilmayan.length };
}
// Süresi geçip "yapıldı" işaretlenmemiş işler (bu ay ve geçen ay): ana ekrandaki tuşlar yapılana kadar kırmızı yanıp söner, ses çalar
async function misGecikenler() {
  const bugun = sonGun(new Date(), 0), simdi = trSaat(), kalemler = await misKalemleri();
  const [y, m] = bugun.split("-").map(Number), gecenAy = new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 7);
  // İş programa eklenmeden önceki tarihler gecikme sayılmaz (2026-12-15: aralıkta eklenen işin kasım günü tuşu yakıyordu)
  const eklendi = new Map(kalemler.map((k) => [k.kod, sonGun(k.created_at, 0)]));
  const gecen = [gecenAy, bugun.slice(0, 7)].flatMap((ay) => misOdemeleri(ay, kalemler)).filter((o) => o.son_gun >= (eklendi.get(o.kod) ?? ""))
    .filter((o) => o.son_gun < bugun || (o.son_gun === bugun && misBildirimSaati(o.saat) <= simdi));
  if (!gecen.length) return [];
  const { data } = await db.from("muhasebe_is_takip").select("ay, kalem, yapildi_at").in("ay", [...new Set(gecen.map((o) => o.anahtar))]).in("kalem", [...new Set(gecen.map((o) => o.kod))]);
  const yapildi = new Set((data ?? []).filter((x: any) => x.yapildi_at).map((x: any) => x.ay + "|" + x.kalem));
  return gecen.filter((o) => !yapildi.has(o.anahtar + "|" + o.kod)).map((o) => ({ kod: o.kod, anahtar: o.anahtar, ad: o.ad, son_gun: o.son_gun, saat: o.saat, periyot: o.periyot }));
}
// Hatırlatma: son günden "önceden" gün önce (varsayılan 1). Hatırlatma günü geçtikten sonra eklenen iş de son güne kadar bir kez hatırlatılır.
async function misOdemeHatirlat() {
  if (trSaat() < "09:00") return { odeme_hatirlatma: 0 };
  const bugun = sonGun(new Date(), 0), kalemler = await misKalemleri();
  const aylar = [0, 1, 2].map((n) => sonGun(new Date(), 0).slice(0, 7)).map((a, n) => { const [y, m] = a.split("-").map(Number); return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7); });
  const yaklasan = aylar.flatMap((ay) => misOdemeleri(ay, kalemler).filter((o) => o.hatirlatma <= bugun && o.son_gun >= bugun).map((o) => ({ ...o, ay: o.anahtar })));
  if (!yaklasan.length) return { odeme_hatirlatma: 0 };
  const { data } = await db.from("muhasebe_is_takip").select("ay, kalem, yapildi_at, yapan, hatirlatildi_at").in("ay", [...new Set(yaklasan.map((o) => o.ay))]).in("kalem", yaklasan.map((o) => o.kod));
  const durum = new Map((data ?? []).map((x: any) => [x.ay + "|" + x.kalem, x]));
  const gidecek = yaklasan.filter((o) => !durum.get(o.ay + "|" + o.kod)?.yapildi_at && !durum.get(o.ay + "|" + o.kod)?.hatirlatildi_at);
  if (!gidecek.length) return { odeme_hatirlatma: 0 };
  const tarih = (t: string) => new Date(t + "T12:00:00Z").toLocaleDateString("tr-TR", { day: "numeric", month: "long", weekday: "long", timeZone: "UTC" });
  const ne = (o: { son_gun: string }) => { const n = Math.round((Date.parse(o.son_gun) - Date.parse(bugun)) / 864e5); return n <= 0 ? "Bugün" : n === 1 ? "Yarın" : `${n} gün sonra`; };
  await bildir(MIS_GOREN, gidecek.length === 1 ? `⏰ ${ne(gidecek[0])} son gün: ${gidecek[0].ad}` : `⏰ Yaklaşan son günler: ${gidecek.length} rutin iş`,
    `${gidecek.map((o) => `• ${o.ad}: ${tarih(o.son_gun)} (${ne(o).toLocaleLowerCase("tr-TR")})`).join("\n")}\nYapılınca muhasebe ya da müdür Muhasebe Rutin İşler'de işaretler.`, { sayfa: "muhasebe-rutin", vurgu: gidecek.map((o: any) => o.kod) });
  const simdi = new Date().toISOString();
  await db.from("muhasebe_is_takip").upsert(gidecek.map((o) => { const d = durum.get(o.ay + "|" + o.kod); return { ay: o.ay, kalem: o.kod, hatirlatildi_at: simdi, yapildi_at: d?.yapildi_at ?? null, yapan: d?.yapan ?? null, updated_at: simdi }; }));
  return { odeme_hatirlatma: gidecek.length };
}

// Her akşam çağrılır; yarın ayın 1'iyse bu ayın raporu hazırlanır
async function masrafUyarisi() {
  const sonuc: Record<string, string> = {};
  const m = await masrafDurumu(MASRAF_ALT.bolum);
  if (!m.bugun_gunu || m.paylasildi_at) sonuc.durum = m.paylasildi_at ? "paylaşıldı" : "bugün değil";
  else {
    await bildir(MUHASEBE_GOREN, `⚠ Aylık Masraflar Listesi paylaşılmadı`,
      `${m.liste_ayi} ayının masraflar listesi bugün (ayın ilk iş günü) Muhasebe bölümünde henüz paylaşılmadı.`, { sayfa: "muhasebe" });
    sonuc.durum = "uyarı gönderildi";
  }
  return { masraf: sonuc };
}
async function aylikRaporZamani() {
  const uyari = await masrafUyarisi().catch((e) => ({ masraf_hata: String(e) }));
  const bugun = sonGun(new Date(), 0), yarin = sonGun(new Date(), 1);
  if (!yarin.endsWith("-01")) return { atlandi: true, bugun, ...uyari };
  return await aylikRaporHazirla(bugun.slice(0, 7), true);
}

// İş Programı hatırlatması (2026-12-12, kullanıcı isteği): her sabah 09.00'da (gunluk_gecikme), yapılma günü gelen ve
// zamanında yapılmayan işler YK Başkanı, YK üyeleri, müdür ve şefe bildirilir; "Yapıldı" işaretlenene kadar her gün tekrarlanır.
async function programHatirlat() {
  const bugun = sonGun(new Date(), 0);
  const { data, error } = await db.from("is_programi").select("id, tarih, bitis, baslik").is("yapildi_at", null)
    .in("tekrar", ["yok", "hafta"]).not("tarih", "is", null).lte("tarih", bugun).order("tarih").limit(200);
  if (error) throw error;
  const kisa = (t: string) => { const x = String(t ?? "").replace(/\s+/g, " ").trim(); return x.length > 70 ? x.slice(0, 68) + "…" : x; };
  const ozet = (l: any[], ek: (x: any) => string) => l.slice(0, 4).map((x) => `• ${kisa(x.baslik)}${ek(x)}`).join("\n") + (l.length > 4 ? `\n… ve ${l.length - 4} iş daha` : "");
  const bugunku = (data ?? []).filter((x: any) => (x.bitis || x.tarih) >= bugun);
  const geciken = (data ?? []).filter((x: any) => (x.bitis || x.tarih) < bugun);
  const gun = (t: string) => Math.round((Date.parse(bugun) - Date.parse(t)) / 864e5);
  const sonuc: Record<string, unknown> = { bugun: bugunku.length, geciken: geciken.length };
  if (bugunku.length) sonuc.b = await bildir(PROGRAM_GIREN, bugunku.length === 1 ? "🛠️ İş Emri: bugün yapılacak iş" : `🛠️ İş Emri: bugün yapılacak ${bugunku.length} iş`,
    ozet(bugunku, (x) => x.bitis && x.bitis !== bugun ? ` (bitiş ${x.bitis.split("-").reverse().join(".")})` : ""), { sayfa: "program", vurgu: bugunku.map((x: any) => x.id) });
  if (geciken.length) sonuc.g = await bildir(PROGRAM_GIREN, geciken.length === 1 ? "⚠ İş Emri: zamanında yapılmayan iş" : `⚠ İş Emri: zamanında yapılmayan ${geciken.length} iş`,
    ozet(geciken, (x) => ` (${gun(x.bitis || x.tarih)} gün gecikti)`) + "\nYapılınca İş Emri'nde “Yapıldı” işaretleyin.", { sayfa: "program", vurgu: geciken.map((x: any) => x.id) });
  return sonuc;
}
async function gunlukGecikme() {
  await misOdemeHatirlat().catch(() => {});
  await programHatirlat().catch(() => {});
  await aracHatirlat().catch((e) => console.error("araç hatırlatma", e));
  // Ayın 1'i sabahı: muhasebeye "bugün Aylık Masraflar Listesi'ni paylaşın" hatırlatması
  await masrafDurumu(MASRAF_ALT.bolum).then((m) => m.bugun_gunu && !m.paylasildi_at
    ? bildir(MUHASEBE_GOREN, `📋 Bugün Aylık Masraflar Listesi günü`, `${m.liste_ayi} ayının masraflar listesi bugün muhasebe tarafından paylaşılmalı.`, { sayfa: "muhasebe" }) : null).catch(() => {});
  await eskiUyeleriSil().catch(() => {});
  await eskiDevriyeSil().catch(() => {});
  await eskiPaylasimlariSil().catch(() => {});
  await eskiGunSonuSil().catch(() => {});
  const bugun = sonGun(new Date(), 0);
  const { data, error } = await db.from("kayitlar").select("id, no, yer, son_tarih")
    .neq("durum", "tamam").eq("onay_durumu", "onayli").lt("son_tarih", bugun).order("son_tarih");
  if (error) throw error;
  if (!data?.length) return { geciken: 0 };
  const gun = (t: string) => Math.round((Date.parse(bugun) - Date.parse(t)) / 864e5);
  const ozet = data.slice(0, 4).map((k: any) => `${k.yer} (${gun(k.son_tarih)} gün)`).join(", ")
    + (data.length > 4 ? ` ve ${data.length - 4} iş daha` : "");
  const sonuc = await bildir(["baskan", "mudur", "sef", "yonetim"], `⚠ ${data.length} iş süresinde yapılmadı`, ozet, { kayitId: data[0].id });
  return { geciken: data.length, ...sonuc };
}

// ---------- Temsilciler Grubu toplantıları (Google Meet) ----------
const TG_MEET = "https://meet.google.com/azp-xsvb-vbz";
const toplantiZamani = (z: string) => new Date(z).toLocaleString("tr-TR", { timeZone: "Europe/Istanbul", weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });
// TG toplantılarına YK Başkanı, YK üyeleri ve TG üyeleri katılır; Denetim Kurulu katılmaz
// Toplantıyı girer, düzenler, not tutar, siler: YK Başkanı ve TG Başkanı (2026-11-30, kullanıcı isteği)
// TG Sohbeti: mesajın kısa özeti (yanıt alıntısı ve sabit mesaj için)
const sohbetOzet = (x: any) => x.tur === "anket" ? "📊 Anket: Toplantıya katılacak mısınız?" : x.tur === "konum" ? "📍 Konum" : x.tur === "kisi" ? "👤 Kişi: " + (x.veri?.ad ?? "")
  : x.tur === "oylama" ? "📊 Anket: " + (x.veri?.soru ?? "") : x.tur === "etkinlik" ? "📅 Etkinlik: " + (x.veri?.ad ?? "") : x.metin ? String(x.metin).slice(0, 140) : ({ gorsel: "📷 Fotoğraf", pdf: "📄 " + (x.dosya_adi || "PDF"), excel: "📊 " + (x.dosya_adi || "Excel"), ses: "🎤 Sesli mesaj", video: "🎬 Video" } as Record<string, string>)[x.tur] ?? "";
// TG toplantı anketi (2026-12-03): metin, kapanış (toplantıdan 15 dakika önce) ve oy özetleri
const anketMetni = (z: string, degisti = false) => {
  const d = new Date(z), tz = { timeZone: "Europe/Istanbul" } as const;
  return `${degisti ? "Toplantının günü ya da saati değiştirildi; lütfen yeniden işaretleyin." : "Yeni bir TG toplantısı girişi yapılmıştır."}\n📅 ${d.toLocaleDateString("tr-TR", { ...tz, day: "numeric", month: "long", year: "numeric", weekday: "long" })}\n🕐 Saat ${d.toLocaleTimeString("tr-TR", { ...tz, hour: "2-digit", minute: "2-digit" })}`;
};
// Anket toplantı saatinden 15 dakika önce kalkar (2026-12-03, kullanıcı isteği)
const anketKalis = (z: string) => new Date(new Date(z).getTime() - 15 * 60e3).toISOString();
// TG Sohbeti ataç menüsü (2026-12-22, YK Başkanı isteği: WhatsApp gibi): konum, kişi, anket (oylama), etkinlik
const SOHBET_EK_TUR = ["konum", "kisi", "oylama", "etkinlik"];
function sohbetEkVeri(tur: string, v: any) {
  v = v && typeof v === "object" ? v : {};
  if (tur === "konum") {
    const enlem = Number(v.enlem), boylam = Number(v.boylam);
    if (!(Math.abs(enlem) <= 90 && Math.abs(boylam) <= 180) || (!enlem && !boylam)) throw new Hata("Konum alınamadı, tekrar deneyin.");
    return { enlem: Math.round(enlem * 1e6) / 1e6, boylam: Math.round(boylam * 1e6) / 1e6, dogruluk: Math.min(99999, Math.round(Number(v.dogruluk) || 0)) || null, ad: temiz(v.ad, 80) || null };
  }
  if (tur === "kisi") {
    const ad = temiz(v.ad, 80), tel = temiz(v.tel, 30).replace(/[^\d+ ()-]/g, "");
    if (!ad) throw new Hata("Kişinin adını yazın.");
    if (tel.replace(/\D/g, "").length < 7) throw new Hata("Kişinin telefon numarasını yazın.");
    return { ad, tel };
  }
  if (tur === "oylama") {
    const soru = temiz(v.soru, 200), secenekler = (Array.isArray(v.secenekler) ? v.secenekler : []).map((x: unknown) => temiz(x, 100)).filter(Boolean).slice(0, 10);
    if (!soru) throw new Hata("Anket sorusunu yazın.");
    if (secenekler.length < 2) throw new Hata("En az iki seçenek yazın.");
    return { soru, secenekler, coklu: !!v.coklu };
  }
  const ad = temiz(v.ad, 120), zaman = Date.parse(String(v.zaman ?? ""));
  if (!ad) throw new Hata("Etkinliğin adını yazın.");
  if (!Number.isFinite(zaman)) throw new Hata("Etkinliğin tarihini ve saatini seçin.");
  if (zaman < Date.now() - 3600e3) throw new Hata("Etkinliğin tarihi geçmiş olamaz.");
  return { ad, zaman: new Date(zaman).toISOString(), yer: temiz(v.yer, 120) || null, aciklama: temiz(v.aciklama, 500) || null };
}
async function oylamaOzetleri(idler: number[], u: any) {
  const ozet = new Map<number, { sayilar: Record<string, number>; kisi: number; benim: number[] }>();
  if (!idler.length) return ozet;
  const { data } = await db.from("tg_anket_oy").select("mesaj_id, cihaz, ad, secim").in("mesaj_id", idler);
  for (const id of idler) ozet.set(id, { sayilar: {}, kisi: 0, benim: [] });
  // Aynı kişinin (adına göre) birden çok cihazdan oyu tek sayılır
  const sayildi = new Set<string>();
  for (const x of data ?? []) { const o = ozet.get(x.mesaj_id)!, k = x.mesaj_id + "|" + (kisiAnahtar(x.ad) || x.cihaz), sec = String(x.secim).split(",");
    if (!sayildi.has(k)) { sayildi.add(k); o.kisi++; for (const i of sec) o.sayilar[i] = (o.sayilar[i] ?? 0) + 1; }
    if (x.cihaz === u.cihaz || (kisiAnahtar(u.ad) && kisiAnahtar(x.ad) === kisiAnahtar(u.ad))) o.benim = sec.map(Number); }
  return ozet;
}
const anketAcik = (x: any) => !!x.kalis_at && new Date(x.kalis_at).getTime() > Date.now();
const kisiAnahtar = (a: unknown) => yalinAd(a).toLocaleLowerCase("tr-TR").replace(/\s+/g, " ").trim();
async function anketOzetleri(idler: number[], u: any) {
  const ozet = new Map<number, { evet: number; hayir: number; benim: string | null }>();
  if (!idler.length) return ozet;
  const { data } = await db.from("tg_anket_oy").select("mesaj_id, cihaz, ad, secim").in("mesaj_id", idler);
  for (const id of idler) ozet.set(id, { evet: 0, hayir: 0, benim: null });
  // Aynı kişinin (adına göre) birden çok cihazdan oyu tek sayılır
  const sayildi = new Set<string>();
  for (const x of data ?? []) { const o = ozet.get(x.mesaj_id)!, k = x.mesaj_id + "|" + (kisiAnahtar(x.ad) || x.cihaz);
    if (!sayildi.has(k)) { sayildi.add(k); o[x.secim as "evet" | "hayir"]++; }
    if (x.cihaz === u.cihaz || (kisiAnahtar(u.ad) && kisiAnahtar(x.ad) === kisiAnahtar(u.ad))) o.benim = x.secim; }
  return ozet;
}
const toplantiYonetir = (u: any) => u?.rol === "baskan" || (u?.rol === "uye" && /^TG Başkanı/i.test(u?.unvan ?? ""));
const toplantiGorur = (u: any) => u?.rol === "baskan" || u?.rol === "yonetim" || (u?.rol === "uye" && /^TG/.test(u?.unvan ?? ""));
// TG karar belgesindeki katılımcı tablosu (2026-12-03): TG Başkanı, TG üyeleri, YK Başkanı ve YK üyeleri; parsel temsilcileri (PT) işaretli
async function tgKatilimcilar() {
  const [{ data: tg }, { data: bsk }, { data: pt }] = await Promise.all([
    db.from("tg_uyeleri").select("ad, unvan, rol").or("unvan.ilike.TG%,rol.in.(baskan,yonetim)").order("id"),
    db.from("uyeler").select("ad").eq("rol", "baskan").eq("durum", "onayli"),
    db.from("parsel_temsilcileri").select("ad"),
  ]);
  const anahtar = (a: string) => String(a || "").toLocaleLowerCase("tr-TR").replace(/\s+/g, " ").trim();
  const ptler = new Set((pt ?? []).map((x: any) => anahtar(x.ad)));
  const liste: { ad: string; etiket: string }[] = [], gorulen = new Set<string>();
  const ekle = (ad: string, gorev: string) => {
    const k = anahtar(ad); if (!k || gorulen.has(k)) return; gorulen.add(k);
    const e = [gorev, ptler.has(k) ? "PT" : ""].filter(Boolean).join(", ");
    liste.push({ ad: String(ad).trim(), etiket: e });
  };
  // YK Başkanı: aynı kişinin birden çok cihazı olabilir; küçük harfli (Ad Soyad) yazımı tercih edilir
  const bAd = (bsk ?? []).map((x: any) => yalinAd(x.ad)).sort((a, b) => Number(a === a.toLocaleUpperCase("tr-TR")) - Number(b === b.toLocaleUpperCase("tr-TR")))[0];
  for (const t of tg ?? []) ekle(t.ad, t.rol === "baskan" ? "YK Bşk." : t.rol === "yonetim" ? "YK" : /^TG Ba/i.test(t.unvan) ? "TG Bşk." : "");
  if (bAd) ekle(bAd, "YK Bşk.");
  return liste.sort((a, b) => a.ad.localeCompare(b.ad, "tr"));
}
async function toplantiKitlesi(haric?: string) {
  const { data: kisiler } = await db.from("uyeler").select("cihaz, rol, unvan").eq("durum", "onayli").or("rol.in.(baskan,yonetim),unvan.ilike.TG%");
  return (kisiler ?? []).filter((x: any) => toplantiGorur(x) && x.cihaz !== haric).map((x: any) => x.cihaz);
}
// İki hatırlatma (2026-11-30, kullanıcı isteği): 1,5 saat önce ve 20 dakika önce. Zamanlayıcı 5 dakikada bir bakar.
// Toplantı 30 dakikadan az kala girildiyse yalnız 20 dakika öncekini gönderir.
// Temsilcinin 12 saattir onaylamadığı başvurular YK Başkanına bir kez bildirilir (5 dakikalık zamanlayıcıyla)
async function basvuruGecikme() {
  const sinir = new Date(Date.now() - TEMSILCI_SURESI).toISOString();
  const { data } = await db.from("uyeler").select("cihaz, ad, rol, unvan, ortak_no, durum, dogrulama, created_at")
    .eq("durum", "bekliyor").is("baskana_dustu_at", null).lte("created_at", sinir);
  if (!data?.length) return { dusen: 0 };
  const ar = await temsilciAraliklari();
  const dusen = data.filter((x: any) => temsilciBekliyor(x, ar));
  for (const x of dusen as any[]) {
    const { data: isaret } = await db.from("uyeler").update({ baskana_dustu_at: new Date().toISOString() })
      .eq("cihaz", x.cihaz).is("baskana_dustu_at", null).select("cihaz");
    if (!isaret?.length) continue;
    await bildir(["baskan"], "⏰ Onayınıza düşen başvuru",
      `${x.ad} (${x.unvan}) başvurusunu parsel temsilcisi 12 saattir onaylamadı. Onaylayabilir ya da reddedebilirsiniz.`, { sayfa: "uyeler" });
  }
  return { dusen: dusen.length };
}

// TG Sohbeti: 1 haftayı geçen (2026-12-30; önce 24 saat), saklanmamış ve sabitlenmemiş mesajlar dosyalarıyla silinir (5 dakikalık zamanlayıcıyla).
// Toplantı anketleri hiç silinmez; toplantıya 15 dakika kala yalnız ekrandan kalkar (2026-12-16, YK Başkanı kararı)
const SOHBET_SURESI = 7 * 24 * 3600e3;
async function sohbetTemizle() {
  const sinir = new Date(Date.now() - SOHBET_SURESI).toISOString();
  const { data, error } = await db.from("tg_sohbet").select("id, yol").neq("tur", "anket").lt("created_at", sinir).is("saklandi_at", null).is("sabit_at", null).or(`kalis_at.is.null,kalis_at.lt.${new Date().toISOString()}`).limit(500);
  if (error) throw error;
  if (!data?.length) return { silinen: 0 };
  const yollar = data.map((x: any) => x.yol).filter(Boolean);
  if (yollar.length) await db.storage.from(BUCKET).remove(yollar).catch(() => {});
  const { error: silHata } = await db.from("tg_sohbet").delete().in("id", data.map((x: any) => x.id));
  if (silHata) throw silHata;
  return { silinen: data.length };
}

async function toplantiHatirlat() {
  const simdi = new Date(), sonra = (dk: number) => new Date(simdi.getTime() + dk * 60000).toISOString();
  const { data: yakin } = await db.from("tg_toplantilar").select("id, zaman, baslik, meet").is("hatirlatma_at", null)
    .gt("zaman", simdi.toISOString()).lte("zaman", sonra(20));
  const { data: uzak } = await db.from("tg_toplantilar").select("id, zaman, baslik, meet").is("hatirlatma1_at", null)
    .gt("zaman", sonra(30)).lte("zaman", sonra(90));
  if (!yakin?.length && !uzak?.length) return { hatirlatilan: 0 };
  const cihazlar = await toplantiKitlesi();
  const saat = (z: string) => new Date(z).toLocaleTimeString("tr-TR", { timeZone: "Europe/Istanbul", hour: "2-digit", minute: "2-digit" });
  for (const t of uzak ?? []) {
    await db.from("tg_toplantilar").update({ hatirlatma1_at: simdi.toISOString() }).eq("id", t.id);
    await bildir({ cihazlar }, `🎥 Toplantı saat ${saat(t.zaman)} (yaklaşık 1,5 saat sonra)`, `${t.baslik}. Gündemi görmek için dokunun. Toplantıdan 20 dakika önce Meet bağlantısıyla yeniden hatırlatılır.`.slice(0, 180),
      { sayfa: "tg-toplanti" });
  }
  for (const t of yakin ?? []) {
    await db.from("tg_toplantilar").update({ hatirlatma_at: simdi.toISOString(), hatirlatma1_at: simdi.toISOString() }).eq("id", t.id);
    const dk = Math.max(1, Math.round((new Date(t.zaman).getTime() - simdi.getTime()) / 60000));
    await bildir({ cihazlar }, `🎥 Toplantı ${dk} dakika sonra (${saat(t.zaman)})`, (t.meet ? `${t.baslik}. Katılmak için bildirime dokunun, Google Meet açılır.` : `${t.baslik}. Toplantı bilgileri için dokunun.`).slice(0, 180),
      { sayfa: "tg-toplanti", ...(t.meet ? { link: t.meet } : {}) });
  }
  return { hatirlatilan: (yakin?.length ?? 0) + (uzak?.length ?? 0) };
}
// Ücretsiz plan sınırı (Supabase Free: veritabanı 500 MB, dosya alanı 1 GB). Her sabah ölçülür;
// biri %90'ı geçerse YK Başkanına bildirim gider, aynı uyarı en çok ayda bir tekrarlanır (2026-12-14)
const KULLANIM_SINIR = { db: { ad: "Veritabanı", bayt: 500 * 1024 * 1024 }, dosya: { ad: "Dosya alanı (fotoğraf, belge, video)", bayt: 1024 * 1024 * 1024 } };
async function kullanimUyarisi() {
  const { data, error } = await db.rpc("kullanim_olcum");
  if (error) throw error;
  const { data: ayar } = await db.from("ayarlar").select("deger").eq("ad", "kullanim_uyari").maybeSingle();
  const son: Record<string, string> = ayar?.deger ? JSON.parse(ayar.deger) : {};
  const mb = (b: number) => (b / 1024 / 1024).toLocaleString("tr-TR", { maximumFractionDigits: 0 });
  const sonuc: Record<string, number> = {}; let degisti = false;
  for (const [k, s] of Object.entries(KULLANIM_SINIR)) {
    const kul = Number((data as any)?.[k] ?? 0), yuzde = Math.round((kul / s.bayt) * 100);
    sonuc[k] = yuzde;
    if (yuzde < 90) continue;
    if (son[k] && Date.now() - Date.parse(son[k]) < 30 * 864e5) continue;
    await bildir(["baskan"], `⚠️ ${s.ad} %${yuzde} doldu`, `Ücretsiz planda ${mb(kul)} MB / ${mb(s.bayt)} MB kullanılıyor. Dolarsa yeni kayıt, fotoğraf ya da belge eklenemeyebilir. Eski dosyaları sildirin ya da ücretli plana geçmeyi düşünün.`);
    son[k] = new Date().toISOString(); degisti = true;
  }
  if (degisti) await db.from("ayarlar").upsert({ ad: "kullanim_uyari", deger: JSON.stringify(son) });
  return sonuc;
}

// ---------- Adres değişikliği (2026-12-14): eski simgeden yeni adrese geçiş kodu ----------
// Eski adres (avsamimciftci-wq.github.io) oturumu bu telefona ait olduğunu kanıtlayarak (cihaz + anahtar) 6 haneli kod alır;
// yeni adreste kod yazılınca aynı oturum oraya yazılır. Kod 90 gün geçerli, tek kullanımlık; yalnız özeti saklanır.
async function devirKodu(g: any) {
  const cihaz = temiz(g.cihaz, 80), anahtar = temiz(g.anahtar, 200);
  if (!cihaz || !anahtar || !CIHAZ_BICIM.test(cihaz)) throw new Hata("Oturum bulunamadı.", 401);
  const { data: u } = await db.from("uyeler").select("anahtar, durum").eq("cihaz", cihaz).maybeSingle();
  if (!u || !esitMi(String(u.anahtar), anahtar) || u.durum === "cikarildi") throw new Hata("Oturum geçersiz.", 401);
  const veri = g.veri && typeof g.veri === "object" ? g.veri : {};
  const temizVeri: Record<string, string> = {};
  for (const [k, v] of Object.entries(veri)) {
    if (/^sk_[a-z_]+$/.test(k) && k !== "sk_abone" && k !== "sk_izin" && typeof v === "string" && v.length <= 20000) temizVeri[k] = v;
  }
  if (JSON.stringify(temizVeri).length > 100000) throw new Hata("Veri çok büyük.", 400);
  if (temizVeri.sk_cihaz !== JSON.stringify(cihaz)) throw new Hata("Oturum geçersiz.", 401);
  await db.from("cihaz_devir").delete().eq("cihaz", cihaz);
  for (let i = 0; i < 5; i++) {
    const kod = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000).padStart(6, "0");
    const son = new Date(Date.now() + 90 * 864e5).toISOString();
    const { error } = await db.from("cihaz_devir").insert({ kod_ozet: await anahtarOzeti("devir:" + kod), cihaz, veri: temizVeri, son });
    if (!error) return { kod, son };
  }
  throw new Hata("Kod üretilemedi, tekrar deneyin.");
}
async function devirAl(g: any, ip: string) {
  const cihaz = temiz(g.cihaz, 80) || "?";
  await denemeKontrol(cihaz, ip);
  const kod = String(g.kod ?? "").replace(/\D/g, "");
  const { data: t } = kod.length === 6
    ? await db.from("cihaz_devir").select("kod_ozet, cihaz, veri, son").eq("kod_ozet", await anahtarOzeti("devir:" + kod)).maybeSingle()
    : { data: null };
  if (!t || Date.parse(t.son) < Date.now()) {
    await denemeHata(cihaz, ip);
    throw new Hata("Geçiş kodu hatalı ya da süresi dolmuş. Eski simgeyi yeniden açıp ekrandaki kodu yazın.", 400);
  }
  const { data: u } = await db.from("uyeler").select("durum").eq("cihaz", t.cihaz).maybeSingle();
  await db.from("cihaz_devir").delete().eq("kod_ozet", t.kod_ozet);
  if (!u || u.durum === "cikarildi") throw new Hata("Bu hesap artık kullanılamıyor. Lütfen yeniden kayıt olun.", 400);
  await denemeTemizle(cihaz);
  return { veri: t.veri };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    // Bozuk ya da JSON olmayan istek "sunucu hatası" değil "geçersiz istek" (400) alır
    const g = await req.json().catch(() => null);
    if (!g || typeof g !== "object" || Array.isArray(g)) throw new Hata("Geçersiz istek.", 400);
    if (g.eylem === "gunluk_gecikme") {
      if (!CRON_ANAHTARI || !esitMi(String(g.cron ?? ""), CRON_ANAHTARI)) throw new Hata("Yetkisiz.", 401);
      const ihtar = await ihtarHatirlat().catch((e) => ({ hata: String(e) }));
      const ihtar_silinen = await ihtarTemizle().catch((e) => ({ hata: String(e) }));
      const kullanim = await kullanimUyarisi().catch((e) => ({ hata: String(e) }));
      return yanit({ ...(await gunlukGecikme()), ihtar, ihtar_silinen, kullanim });
    }
    if (g.eylem === "aylik_rapor") {
      if (!CRON_ANAHTARI || !esitMi(String(g.cron ?? ""), CRON_ANAHTARI)) throw new Hata("Yetkisiz.", 401);
      return yanit(await aylikRaporZamani());
    }
    if (g.eylem === "toplanti_hatirlat") {
      if (!CRON_ANAHTARI || !esitMi(String(g.cron ?? ""), CRON_ANAHTARI)) throw new Hata("Yetkisiz.", 401);
      // 2026-12-25 (YK Başkanı isteği): bitirilmeyen devriye, kimse ekranı açmasa da 5 dakikada bir denetlenip kapanır; bildirim gecikmez
      const [t, b, so, duy, dev] = await Promise.all([toplantiHatirlat(), basvuruGecikme().catch((e) => ({ hata: String(e) })), sohbetTemizle().catch((e) => ({ hata: String(e) })), eskiPaylasimlariSil().then((silinen) => ({ silinen })).catch((e) => ({ hata: String(e) })), acikTurlariKapat().then(() => "tamam").catch((e) => ({ hata: String(e) }))]);
      return yanit({ ...t, basvuru: b, sohbet: so, duyuru: duy, devriye: dev }); // YK Toplantıları hatırlatması 2026-12-22 kaldırıldı
    }
    if (g.eylem === "rutin_saat") {
      if (!CRON_ANAHTARI || !esitMi(String(g.cron ?? ""), CRON_ANAHTARI)) throw new Hata("Yetkisiz.", 401);
      const gecikme = await misGecikmeBildir().catch((e) => ({ hata: String(e) }));
      const hatirlatma = await misOdemeHatirlat().catch((e) => ({ hata: String(e) }));
      const silinen = await bakilanlariSil().catch((e) => ({ hata: String(e) }));
      const gunsonu = await gunSonuHatirlat().catch((e) => ({ hata: String(e) }));
      const gunsonu_drive = await gunSonuDriveKaydet().catch((e) => ({ hata: String(e) }));
      const saha_drive = await sahaRaporlariIlkKopya().catch((e) => ({ hata: String(e) }));
      const gunsonu_silinen = await eskiGunSonuSil().catch((e) => ({ hata: String(e) }));
      return yanit({ gecikme, hatirlatma, silinen, gunsonu, gunsonu_drive, saha_drive, gunsonu_silinen });
    }
    if (g.eylem === "gorev_hatirlat") {
      if (!CRON_ANAHTARI || !esitMi(String(g.cron ?? ""), CRON_ANAHTARI)) throw new Hata("Yetkisiz.", 401);
      return yanit(await gorevHatirlat());
    }
    if (g.eylem === "giris") return yanit(await giris(g, (req.headers.get("cf-connecting-ip") ?? req.headers.get("x-forwarded-for")?.split(",")[0] ?? "?").trim().slice(0, 64)));
    if (g.eylem === "ortak_kayit") return yanit(await ortakKayit(g));
    if (g.eylem === "kisisel_giris") return yanit(await kisiselGiris(g, (req.headers.get("cf-connecting-ip") ?? req.headers.get("x-forwarded-for")?.split(",")[0] ?? "?").trim().slice(0, 64)));
    if (g.eylem === "davet_acildi") return yanit(await davetAcildi(g, (req.headers.get("cf-connecting-ip") ?? req.headers.get("x-forwarded-for")?.split(",")[0] ?? "?").trim().slice(0, 64)));
    if (g.eylem === "davet_bul") return yanit(await davetBul((req.headers.get("cf-connecting-ip") ?? req.headers.get("x-forwarded-for")?.split(",")[0] ?? "?").trim().slice(0, 64)));
    if (g.eylem === "devir_kodu") return yanit(await devirKodu(g));
    if (g.eylem === "devir_al") return yanit(await devirAl(g, (req.headers.get("cf-connecting-ip") ?? req.headers.get("x-forwarded-for")?.split(",")[0] ?? "?").trim().slice(0, 64)));
    if (g.eylem === "bilgisayar_kontrol") return yanit(await bilgisayarKontrol(g, (req.headers.get("cf-connecting-ip") ?? req.headers.get("x-forwarded-for")?.split(",")[0] ?? "?").trim().slice(0, 64)));
    if (["muavin_kod_kontrol", "muavin_parca", "muavin_tamamla", "muavin_bagla", "muavin_baslat"].includes(g.eylem)) {
      return yanit(await muavinYukleme(g, (req.headers.get("cf-connecting-ip") ?? req.headers.get("x-forwarded-for")?.split(",")[0] ?? "?").trim().slice(0, 64)));
    }
    // Bağlı Sporkent Muhasebe (kalıcı bilgisayar anahtarıyla): muhasebe belgesi paylaşma ve ortak listesini güncelleme
    if (g.bilgisayar && ["yukleme_adresi", "muhasebe_paylas", "bilgisayar_durum"].includes(g.eylem)) {
      const b = await muavinBilgisayari(g, (req.headers.get("cf-connecting-ip") ?? req.headers.get("x-forwarded-for")?.split(",")[0] ?? "?").trim().slice(0, 64));
      await db.from("muavin_bilgisayarlar").update({ son_kullanim: new Date().toISOString() }).eq("id", b.id);
      if (g.eylem === "bilgisayar_durum") return yanit({ ad: b.ad, baglayan: b.baglayan, created_at: b.created_at });
      // Muhasebe kullanıcısı gibi işlenir (yükleme yalnızca muhasebe klasörüne)
      const pc = { cihaz: `pc-${b.id}`, ad: "Muhasebe", rol: "muhasebe" as Rol, durum: "onayli", program: true };
      return yanit(await islem(g.eylem, pc, g.eylem === "yukleme_adresi" ? { ...g, tur: "muhasebe" } : g));
    }
    const u = await kimlik(g);
    return yanit(await islem(String(g.eylem), u, g));
  } catch (e: any) {
    console.error(e);
    if (e instanceof Hata) return yanit({ hata: e.message, ...e.ek }, e.status);
    return yanit({ hata: "Sunucu hatası, tekrar deneyin." }, 500);
  }
});
