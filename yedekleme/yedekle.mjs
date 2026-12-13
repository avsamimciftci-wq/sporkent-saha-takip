// SPORKENT ASİSTAN: haftalık yedek.
// Kodları, veritabanının bütün tablolarını, fotoğrafları ve gizli dosyaları
// OneDrive › SPORKENT İŞLETME KOOPERATİFİ › SPORKENT ASİSTAN PROGRAMI YEDEĞİ › <tarih> klasörüne kopyalar.
// Windows Görev Zamanlayıcı her hafta çalıştırır; elle de çalıştırılabilir:  node yedekle.mjs
import { execSync, spawnSync } from "child_process";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const PROJE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const REF = "inhqkwuvlxhabkiulyrd";
const URL = `https://${REF}.supabase.co`;
const KOK = path.join(process.env.USERPROFILE || "C:/Users/HP", "OneDrive", "SPORKENT İŞLETME KOOPERATİFİ", "SPORKENT ASİSTAN PROGRAMI YEDEĞİ");
// 2026-11-30: TABLOLAR ve SAYACLI artık veritabanından okunur (aşağıdaki listeler yalnız yedek düşer)
const TABLOLAR_ESKI = ["ayarlar", "uyeler", "abonelikler", "kayitlar", "goruntulemeler", "gorev_isaretleri",
  "ortaklar", "tg_uyeleri", "aidat_resimleri", "is_programi", "bildirim_gunlugu", "ortak_rehberi", "davet_kodlari", "servis_guzergah", "devriye_turlari", "devriye_izleri", "cevap_gorulme", "parsel_temsilcileri", "plaka_talepleri", "restoran_menu", "restoran_paylasim", "kullanim", "yapildi_gorulme", "faaliyet_raporlari", "paylasim_gorulme"];
const SAYACLI_ESKI = ["kayitlar", "aidat_resimleri", "is_programi", "tg_uyeleri", "bildirim_gunlugu", "davet_kodlari", "servis_guzergah", "devriye_turlari", "devriye_izleri", "parsel_temsilcileri", "plaka_talepleri", "restoran_menu", "restoran_paylasim"];

const tarih = new Date(Date.now() + 3 * 3600e3).toISOString().slice(0, 10); // Türkiye günü
const HEDEF = path.join(KOK, tarih);
const GUNLUK = path.join(KOK, "yedek-gunlugu.txt");
const yaz = (m) => { const s = `${new Date().toLocaleString("tr-TR")}  ${m}`; console.log(s); fs.appendFileSync(GUNLUK, s + "\r\n"); };
const calistir = (k) => execSync(k, { cwd: PROJE, stdio: ["ignore", "pipe", "pipe"], shell: true }).toString();

// Veritabanına doğrudan SQL (DB_PASSWORD .gizli.env'de): bütün tablolar ve id sayaçlı olanlar
function sqlOku(sql) {
  const sifre = (fs.readFileSync(path.join(PROJE, ".gizli.env"), "utf8").match(/^DB_PASSWORD=(.*)$/m) || [])[1]?.trim();
  const cikti = execSync(`npx --no-install supabase db query --remote --read-only "${sql.replace(/"/g, '\\"')}"`,
    { cwd: PROJE, stdio: ["ignore", "pipe", "pipe"], shell: true, env: { ...process.env, SUPABASE_DB_PASSWORD: sifre || "" } }).toString();
  return JSON.parse(cikti.slice(cikti.indexOf("{"))).rows || [];
}
// Güvenlik raporu md. 7 (2026-12-13): yedek parolalı 7z olarak saklanır, açık hâli silinir.
// Parola yalnız bu bilgisayarın ortam değişkenindedir (SPORKENT_YEDEK_PAROLASI); depoda ya da yedeğin yanında tutulmaz.
const PAROLA = process.env.SPORKENT_YEDEK_PAROLASI || "";
const SEVENZIP = process.env.SEVENZIP || "C:/Program Files/7-Zip/7z.exe";
const NOT_ADI = "OKUBENI - Yeniden kurulum.md";
async function main() {
  if (PAROLA.length < 12) throw new Error("SPORKENT_YEDEK_PAROLASI tanımlı değil ya da 12 karakterden kısa; yedek alınmadı.");
  if (!fs.existsSync(SEVENZIP)) throw new Error(`7-Zip bulunamadı (${SEVENZIP}); yedek alınmadı.`);
  let TABLOLAR = TABLOLAR_ESKI, SAYACLI = SAYACLI_ESKI;
  try {
    TABLOLAR = sqlOku("select table_name t from information_schema.tables where table_schema='public' and table_type='BASE TABLE' order by 1").map((x) => x.t);
    SAYACLI = sqlOku("select table_name t from information_schema.columns where table_schema='public' and column_name='id' and column_default like 'nextval%' order by 1").map((x) => x.t);
  } catch (e) { yaz(`UYARI: tablo listesi okunamadı, eski liste kullanıldı (${e.message.slice(0, 120)})`); }
  fs.mkdirSync(KOK, { recursive: true });
  const d1 = path.join(HEDEF, "1-Program kodları"), d2 = path.join(HEDEF, "2-Veritabanı"),
    d3 = path.join(HEDEF, "3-Fotoğraflar"), d4 = path.join(HEDEF, "4-Gizli şifreler ve kodlar");
  for (const d of [d1, d2, d3, d4]) fs.mkdirSync(d, { recursive: true });

  // 1. Kodlar ve bütün geçmiş
  for (const f of calistir("git ls-files -z").split("\0").filter(Boolean)) {
    const hedef = path.join(d1, f);
    fs.mkdirSync(path.dirname(hedef), { recursive: true });
    fs.copyFileSync(path.join(PROJE, f), hedef);
  }
  const paket = path.join(PROJE, "yedekleme", "kod_gecmisi.bundle");
  calistir(`git bundle create "${paket}" --all`);
  fs.renameSync(paket, path.join(d1, "kod_gecmisi.bundle"));

  // 2. Veritabanı: her tablo JSON + tek seferde geri yükleme komutu
  const ham = calistir(`npx --yes supabase projects api-keys --project-ref ${REF} -o json`);
  const servis = JSON.parse(ham.slice(ham.indexOf("["))).find((k) => k.name === "service_role")?.api_key;
  if (!servis) throw new Error("Supabase servis anahtarı alınamadı (supabase login gerekli olabilir).");
  const h = { apikey: servis, Authorization: `Bearer ${servis}` };
  const geri = ["-- SPORKENT ASİSTAN: verileri yeni veritabanına geri yükleme", "-- Önce tablolar kurulmuş olmalı (supabase db push).", "begin;"];
  const ozet = {};
  for (const t of TABLOLAR) {
    let veri = [];
    for (let bas = 0; ; bas += 1000) {
      const r = await fetch(`${URL}/rest/v1/${t}?select=*`, { headers: { ...h, Range: `${bas}-${bas + 999}` } });
      if (!r.ok) throw new Error(`${t} tablosu okunamadı: ${r.status}`);
      const parca = await r.json();
      veri = veri.concat(parca);
      if (parca.length < 1000) break;
    }
    fs.writeFileSync(path.join(d2, `${t}.json`), JSON.stringify(veri, null, 1));
    ozet[t] = veri.length;
    if (veri.length) geri.push(`insert into ${t} select * from json_populate_recordset(null::${t}, '${JSON.stringify(veri).replaceAll("'", "''")}') on conflict do nothing;`);
  }
  for (const t of SAYACLI) geri.push(`select setval(pg_get_serial_sequence('${t}','id'), coalesce((select max(id) from ${t}), 1));`);
  geri.push("commit;");
  fs.writeFileSync(path.join(d2, "geri_yukle.sql"), geri.join("\n") + "\n");
  fs.writeFileSync(path.join(d2, "ozet.json"), JSON.stringify(ozet, null, 1));

  // 3. Fotoğraflar
  // Dosya deposu (fotoğraflar, PDF'ler, Excel'ler, hesap özetleri…): bütün alt klasörler gezilir
  const listele = async (onek, offset) => (await fetch(`${URL}/storage/v1/object/list/fotograflar`, {
    method: "POST", headers: { ...h, "Content-Type": "application/json" }, body: JSON.stringify({ prefix: onek, limit: 1000, offset }),
  })).json();
  let foto = 0;
  const gez = async (onek) => {
    for (let offset = 0; ; offset += 1000) {
      const parca = await listele(onek, offset);
      if (!Array.isArray(parca)) throw new Error("Dosya listesi okunamadı");
      for (const f of parca) {
        const yol = onek + f.name;
        if (!f.id) { await gez(yol + "/"); continue; }
        const r = await fetch(`${URL}/storage/v1/object/fotograflar/${yol.split("/").map(encodeURIComponent).join("/")}`, { headers: h });
        if (!r.ok) { yaz(`UYARI: ${yol} indirilemedi (${r.status})`); continue; }
        const hedef = path.join(d3, ...yol.split("/"));
        fs.mkdirSync(path.dirname(hedef), { recursive: true });
        fs.writeFileSync(hedef, Buffer.from(await r.arrayBuffer()));
        foto++;
      }
      if (parca.length < 1000) break;
    }
  };
  await gez("");

  // 1b. Muhasebe-İletişim kaynak kodları (Sporkent Asistan'a hesap özeti ve muhasebe belgesi gönderen program)
  const mi = path.join(process.env.USERPROFILE || "C:/Users/HP", "OneDrive", "Documents", "Faiz Hesaplama Projesi", "muhasebe_iletisim_kaynak");
  if (fs.existsSync(mi)) fs.cpSync(mi, path.join(d1, "Muhasebe-Iletisim kaynak"), { recursive: true, filter: (k) => !/__pycache__|[\\/]build[\\/]|[\\/]dist[\\/]/.test(k) });

  // 4. Gizli dosyalar ve kod listeleri
  for (const f of [".gizli.env", "supabase/functions.env", "Ortak_Sifreleri.csv", "TG_Kodlari.csv", "YK_Kodlari.csv"]) {
    const k = path.join(PROJE, f);
    if (fs.existsSync(k)) fs.copyFileSync(k, path.join(d4, path.basename(f)));
  }

  // Kurulum notu: yedek klasörünün kökünde durur (7z dışında da okunabilsin); yoksa eski açık yedek klasöründen bir kez taşınır
  const kokNot = path.join(KOK, NOT_ADI);
  if (!fs.existsSync(kokNot)) {
    const onceki = fs.readdirSync(KOK).filter((x) => /^\d{4}-\d{2}-\d{2}$/.test(x) && x !== tarih && fs.existsSync(path.join(KOK, x, NOT_ADI))).sort().pop();
    if (onceki) fs.copyFileSync(path.join(KOK, onceki, NOT_ADI), kokNot);
  }
  if (fs.existsSync(kokNot)) {
    const metin = fs.readFileSync(kokNot, "utf8").replace(/Yedek tarihi: [^\n]*/, `Yedek tarihi: ${tarih.split("-").reverse().join(".")}`);
    fs.writeFileSync(kokNot, metin); fs.writeFileSync(path.join(HEDEF, NOT_ADI), metin);
  }

  // Parolalı 7z (-mhe=on dosya adlarını da şifreler); arşiv denetlenmeden açık klasör silinmez
  const arsiv = HEDEF + ".7z";
  if (fs.existsSync(arsiv)) fs.rmSync(arsiv, { force: true });
  const a = spawnSync(SEVENZIP, ["a", "-t7z", "-mhe=on", "-mx=5", `-p${PAROLA}`, arsiv, HEDEF], { stdio: "ignore" });
  if (a.status !== 0) throw new Error(`7z arşivi oluşturulamadı (çıkış ${a.status}); açık yedek klasörü silinmedi.`);
  const t = spawnSync(SEVENZIP, ["t", `-p${PAROLA}`, arsiv], { stdio: "ignore" });
  if (t.status !== 0) throw new Error("7z arşivi denetlenemedi; açık yedek klasörü silinmedi.");
  fs.rmSync(HEDEF, { recursive: true, force: true });

  yaz(`Yedek alındı: ${tarih} · ${Object.values(ozet).reduce((a, b) => a + b, 0)} kayıt (${Object.entries(ozet).map(([t, n]) => `${t} ${n}`).join(", ")}) · ${foto} dosya (fotoğraf, PDF, Excel) · parolalı 7z`);
}

main().catch((e) => { yaz(`HATA: yedek alınamadı: ${e.message}`); process.exit(1); });
