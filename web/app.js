// SPORKENT ASİSTAN: tek sayfa uygulama.
(() => {
  "use strict";

  const AYAR = window.SPORKENT || {};
  const $ = (s, kok = document) => kok.querySelector(s);

  // ---------- Yerel saklama (gizli pencerede atılabilir, hep try/catch) ----------
  const sakla = {
    al(k, v = null) { try { const x = localStorage.getItem(k); return x === null ? v : JSON.parse(x); } catch { return v; } },
    koy(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
    sil(k) { try { localStorage.removeItem(k); } catch {} },
  };

  // İş Programı bildirimi (2026-12-21): dokunulan bildirimdeki işler "?vurgu=3,7" ile gelir, listede kırmızı yanıp söner
  const progVurgu = new Set();
  let vurguGitti = false; // bildirim gelen işe bir kez kaydırıldı mı
  let progEkranda = false; // İş Programı ekranı açık mı (çıkınca vurgu biter)
  { const p = new URLSearchParams(location.search), v = p.get("vurgu");
    if (v !== null) { for (const x of v.split(",")) if (/^\d+$/.test(x)) progVurgu.add(Number(x)); p.delete("vurgu");
      history.replaceState(history.state, "", location.pathname + (p.toString() ? "?" + p : "") + location.hash); } }
  // 2026-12-14 adres değişikliği: eski adres (avsamimciftci-wq.github.io) oturumu "#devir=" ile buraya getirir.
  // Bu telefonda zaten oturum varsa dokunulmaz; bildirim izni yeni adreste yeniden sorulur (sk_abone/sk_izin gelmez).
  if (location.hash.startsWith("#devir=")) {
    let eskiHash = "";
    try {
      const b = location.hash.slice(7).replace(/-/g, "+").replace(/_/g, "/");
      const veri = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(b), (c) => c.charCodeAt(0))));
      eskiHash = typeof veri._hash === "string" ? veri._hash : "";
      if (!sakla.al("sk_oturum")?.anahtar) devirYaz(veri);
    } catch {}
    history.replaceState(history.state, "", location.pathname + location.search + eskiHash);
  }
  function devirYaz(veri) {
    for (const [k, v] of Object.entries(veri || {})) {
      if (/^sk_[a-z_]+$/.test(k) && k !== "sk_abone" && k !== "sk_izin" && typeof v === "string") { try { localStorage.setItem(k, v); } catch {} }
    }
    sakla.koy("sk_tasindi", 1);
  }

  // Yeni adrese taşınan ama yeni simgeyi henüz eklememiş kişiye kurulum ekranında doğru açıklama
  if (sakla.al("sk_tasindi") && sakla.al("sk_oturum")?.anahtar) {
    const yaz = () => {
      const h = document.querySelector("#kurulum h1"), alt = document.querySelector("#kurulum .kurulum-alt");
      if (h) h.textContent = "📢 Uygulamanın adresi değişti";
      if (alt) alt.innerHTML = "Yeni simgeyi ana ekrana ekleyin. <b>Yeniden kayıt olmanız gerekmez.</b> Sonra yeni simgeyi açın; <b>eski Sporkent simgesini</b> silebilirsiniz.";
    };
    document.readyState === "loading" ? document.addEventListener("DOMContentLoaded", yaz) : yaz();
  }

  let cihaz = sakla.al("sk_cihaz");
  if (!cihaz) { cihaz = (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random()); sakla.koy("sk_cihaz", cihaz); }

  // { ad, rol, durum, anahtar, vapid } — giriş kodu saklanmaz, onaydan sonra telefon kendi anahtarıyla çalışır
  let oturum = sakla.al("sk_oturum");
  let kayitlar = [];
  let filtre = "acik";
  // Parsel temsilcisi bilgisi: { ortak, temsilci } ortağa; { temsilciler, resimEkler } YK Başkanına; { temsilcilik } temsilciye
  let parsel = sakla.al("sk_parsel");
  let bekleyenYakinlar = []; // parsel temsilcisine: onayını bekleyen ortak yakınları

  // ---------- Sunucu ----------
  class SunucuHatasi extends Error {
    constructor(j) { super(j.hata || "Bağlantı hatası, tekrar deneyin."); this.bekliyor = !!j.bekliyor; this.cikis = !!j.cikis; this.engel = !!j.engel; this.hesap = !!j.hesap; }
  }

  async function api(eylem, veri = {}) {
    const govde = { eylem, cihaz, anahtar: oturum?.anahtar, masaustu: !/iphone|ipad|ipod|android/i.test(navigator.userAgent) && !(/macintosh/i.test(navigator.userAgent) && navigator.maxTouchPoints > 1), ...veri }; // telefon mu bilgisayar mı (tek giriş kuralı)
    const r = await fetch(`${AYAR.supabaseUrl}/functions/v1/api`, {
      method: "POST",
      headers: { "Content-Type": "application/json", apikey: AYAR.anonKey, Authorization: `Bearer ${AYAR.anonKey}` },
      body: JSON.stringify(govde),
    });
    let j = {};
    try { j = await r.json(); } catch {}
    if (!r.ok) {
      const h = new SunucuHatasi(j);
      if (h.cikis && eylem !== "giris") { cikisYap(); mesaj(h.message); }
      else if (h.bekliyor && oturum) { oturum.durum = "bekliyor"; sakla.koy("sk_oturum", oturum); bekleEkrani(); }
      else if (h.engel) engelEkrani(h.message, h.hesap);
      throw h;
    }
    return j;
  }

  async function fotoYukle(blob, tur) {
    const { yol, adres } = await api("yukleme_adresi", tur ? { tur } : {});
    const r = await fetch(adres, { method: "PUT", headers: { "Content-Type": "image/jpeg", "x-upsert": "false" }, body: blob });
    if (!r.ok) throw new Error("Fotoğraf yüklenemedi, tekrar deneyin.");
    return yol;
  }

  // ---------- Yardımcılar ----------
  const kac = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const tarihSaat = (t) => t ? new Date(t).toLocaleString("tr-TR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "—";
  const bugun = () => { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10); };
  const DURUM = { acik: "Henüz yapılmayan", devam: "Henüz yapılmayan", tamam: "Yapıldı" };
  const DURUM_ROZET = { acik: "yapilmayan", devam: "yapilmayan", tamam: "tamam" };
  // YK Başkanının adı "Ad SOYAD (YK Başkanı)" diye kayıtlı; yalın ad ve karşılaştırma için
  const yalinAd = (a) => String(a ?? "").replace(/\s*\(YK Başkanı\)\s*$/i, "").trim();
  const kisiAd = (a) => yalinAd(a).toLocaleLowerCase("tr");
  // Ekranda hitap: "Temsilciler Grubu Üyesi Sayın", "Yönetim Kurulu Üyesi Sayın", "Ortağımız Sayın" …
  function hitap(o = oturum) {
    const un = String(o?.unvan || "");
    if (o?.rol === "baskan") return "Yönetim Kurulu Başkanı Sayın";
    if (o?.rol === "yonetim") return "Yönetim Kurulu Üyesi Sayın";
    if (o?.rol === "uye" && /^TG/i.test(un)) return /başkan/i.test(un) ? "Temsilciler Grubu Başkanı Sayın" : "Temsilciler Grubu Üyesi Sayın";
    if (o?.rol === "uye" && /^Denetim/i.test(un)) return "Denetim Kurulu Üyesi Sayın";
    if (o?.rol === "uye" && /Yakını/.test(un)) return "Hoş geldiniz,";
    if (o?.rol === "uye") return "Ortağımız Sayın";
    return "Sayın";
  }
  const ROL_ADI = { baskan: "Yönetim Kurulu Başkanı", mudur: "Müdür", sef: "Şef", yonetim: "Yönetim Kurulu", muhasebe: "Muhasebe", uye: "Ortak", restoran: "Restoran Yetkilisi", animator: "Animatör" };
  // YK Başkanı ve yönetim kurulu, TG üyesi / muhasebe kayıtlarını onaylar; bu dört görevin kaydı onaysız düşer
  const kayitOnaylar = () => ["baskan", "yonetim"].includes(oturum?.rol);
  const onayBekliyor = (k) => k.onay_durumu === "bekliyor";
  // Bu kaydı ben onaylayabilir miyim (sunucu söyler: ortağın kaydını parsel temsilcisi, diğerlerini yönetim)
  const benOnaylarim = (k) => onayBekliyor(k) && !!k.onaylayabilir;
  const ortakMi = () => !!parsel?.ortak;
  // TG üyeleri ve Denetim Kurulu üyeleri: ekranları birebir aynı
  const tgGibi = () => oturum?.rol === "uye" && /^(TG|Denetim)/.test(oturum?.unvan || "");
  // TG toplantılarına YK Başkanı, YK üyeleri ve TG üyeleri katılır; Denetim Kurulu katılmaz
  const toplantiGorur = () => ["baskan", "yonetim"].includes(oturum?.rol) || (oturum?.rol === "uye" && /^TG/.test(oturum?.unvan || ""));
  // ---------- Yanıp sönen tuşlar (2026-11-30, kullanıcı isteği): bildirim gelen her bölümün tuşu, bölüm açılana kadar
  // kırmızı yanıp söner. Bildirimi servis çalışanı (sw.js) "yeniler" kaydına yazar; bölüm açılınca silinir. ----------
  const rozetYanar = new Set();
  let sahaGeciken = 0, ykGeciken = 0, ykYanarSay = 0, misGeciken = [];
  // Kodu gönderilmemiş SMS talebi varsa (YK Başkanı / muhasebe) SMS Giriş Kodları tuşu ve Yönetim Kurulu tuşu
  // kod gönderilene kadar kırmızı yanıp söner (2026-12-07, kullanıcı isteği)
  const smsYanar = () => (["muhasebe", "baskan"].includes(oturum?.rol) ? smsBekleyen : 0);
  function smsRozet() {
    const n = smsYanar();
    for (const el of [$("#smskod-ac"), $("#ana-kutular [data-ac=msms]")]) if (el) { if (n) rozetYanar.add(el); else rozetYanar.delete(el); }
    // 2026-12-25: YK Başkanında SMS Giriş Kodları Üyeler ve Davet'in içinde; Yönetim Kurulu tuşunu artık SMS yakmaz
    const yk = $(YK); if (yk) { if (ykYanarSay || misGeciken.length) rozetYanar.add(yk); else rozetYanar.delete(yk); }
    kutuYanipSon();
  } // süresi geçen iş sayısı (Saha Takip / YK iş emirleri)
  let yeniler = {};
  const YK = "#ana-kutular [data-ac=yonetim]", TGK = "#ana-kutular [data-ac=tg]";
  // sayfa → hangi ekran açılınca söner (e), hangi tuşlar yanar (k)
  const YENI = {
    duyuru: { e: ["duyuru"], k: ["#ana-kutular [data-ac=duyuru]"] },
    restoran: { e: ["restoran"], k: ["#ana-kutular [data-ac=restoran]"] },
    muavin: { e: ["muavin"], k: ["#ana-kutular [data-ac=muavin]"] },
    muavinler: { e: ["muavinler"], k: [YK, "#muhasebe-ac", "#muavinler-ac", "#ana-kutular [data-ac=mmuavin]"] },
    // Masraf listesi YK'da hem Yönetim Kurulu hem Temsilciler Grubu tuşunun içinde: ikisi de yanar
    masraf: { e: ["masraf", "muhasebe:masraf"], k: ["#ana-kutular [data-ac=masraf]", YK, TGK, "[data-tg-ac=masraf]", "#m-masraf-ac", "#ana-kutular [data-ac=mmasraf]"] },
    "tg-sohbet": { e: ["tgsohbet"], k: ["#ana-kutular [data-ac=tgsohbet]"] },
    "tg-toplanti": { e: ["toplanti"], k: ["#ana-kutular [data-ac=toplanti]", TGK, "[data-tg-ac=toplanti]"] },
    "genel-kurul": { e: [], k: ["#ana-kutular [data-ac=genelkurul]", TGK, "[data-tg-ac=genelkurul]"] },
    butce: { e: [], k: ["#ana-kutular [data-ac=butce]", TGK, "[data-tg-ac=butce]"] },
    "ana-sozlesme": { e: [], k: ["#ana-kutular [data-ac=anasozlesme]", TGK, "[data-tg-ac=anasozlesme]"] },
    "calisma-yonetmeligi": { e: [], k: ["#ana-kutular [data-ac=yonetmelik]", TGK, "[data-tg-ac=yonetmelik]"] },
    belgeler: { e: [], k: ["#ana-kutular [data-ac=genelkurul]", "#ana-kutular [data-ac=butce]", TGK, "[data-tg-ac=genelkurul]", "[data-tg-ac=butce]"] },
    aidat: { e: ["aidat"], k: ["#ana-kutular [data-ac=aidat]"] },
    // Sporkent 87 ve Restoran Ödeme Tablosu ayrı ayrı yanar, kendi tablosu açılınca söner (2026-12-24)
    muhasebe: { e: ["muhasebe:sporkent"], k: [YK, "#muhasebe-ac", "#m-sporkent-ac", "#ana-kutular [data-ac=msporkent]", "[data-muhasebe-alt=sporkent]"] },
    "muhasebe-restoran": { e: ["muhasebe:restoran"], k: [YK, "#muhasebe-ac", "#m-restoran-ac", "#ana-kutular [data-ac=mrestoran]", "[data-muhasebe-alt=restoran]"] },
    program: { e: ["program", "yksaha"], k: [YK, "#yksaha-ac"] },
    smskod: { e: ["smskod"], k: ["#ana-kutular [data-ac=uyeler]", "[data-uye-sms]", "#smskod-ac", "#ana-kutular [data-ac=msms]"] },
    faaliyet: { e: ["faaliyet"], k: [YK, "#faaliyet-ac"] },
    uyeler: { e: ["yonetim"], k: ["#ana-kutular [data-ac=uyeler]"] },
    kayit: { e: ["liste", "detay", "yksaha"], k: ["#ana-kutular [data-ac=saha]", "#yksaha-ac", "#ana-kutular [data-ac=myksaha]"] },
    // Eksik kalan bildirim türleri (2026-12-01): bunlarda da tuş yanıp söner
    // Devriye, Günlük Kontrol ve Haftalık Kontrol ayrı işler (2026-12-03): her bildirim yalnız kendi tuşunu yakar,
    // yalnız kendi sekmesi açılınca söner ("gorevler:<sekme>")
    gorevler: { e: ["gorevler:gunluk"], k: [YK, "#gorevler-ac"] },
    "gorevler-kontrol": { e: ["gorevler:kontrol"], k: [YK, "#kontrol-ac"] },
    "gorevler-haftalik": { e: ["gorevler:haftalik"], k: [YK, "#haftalik-ac"] },
    gunsonu: { e: ["gunsonu"], k: [YK, "#gunsonu-ac", "#ana-kutular [data-ac=gunsonu]"] },
    araclar: { e: ["araclar"], k: [YK, "#araclar-ac", "#ana-kutular [data-ac=maraclar]"] },
    "muhasebe-odeme": { e: ["mistakip"], k: [YK, "#mistakip-ac", "#ana-kutular [data-ac=mrutin]"] },
    "muhasebe-rutin": { e: ["mistakip"], k: [YK, "#mistakip-ac", "#ana-kutular [data-ac=mrutin]"] },
    "muhasebe-takip": { e: ["mistakip"], k: [YK, "#mistakip-ac", "#ana-kutular [data-ac=mrutin]"] },
    parsel: { e: ["parsel"], k: ["#ana-kutular [data-ac=parsel]"] },
    yakinlar: { e: ["yakinlar"], k: ["#ana-kutular [data-ac=yakinlar]"] },
  };
  // Muhasebe Rutin İşler (2026-12-14, YK Başkanı isteği): süresi geçip yapılmayan iş varsa Yönetim Kurulu, Muhasebe Rutin İşler
  // tuşları yapılana kadar kırmızı yanıp söner; her yeni geciken iş için bu telefonda bir kez ses çalar ve ekran yanıp söner.
  const MIS_TUSLAR = [YK, "#mistakip-ac", "#ana-kutular [data-ac=mrutin]"];
  function misGecikenIsle(l) {
    misGeciken = l;
    const duyulan = new Set(sakla.al("sk_mis_ses") || []), yeni = l.filter((x) => !duyulan.has(x.kod + "|" + x.anahtar));
    if (yeni.length) {
      sesCal(true);
      mesaj(yeni.length === 1 ? `⚠ Yapılmadı: ${yeni[0].ad}` : `⚠ ${yeni.length} rutin iş yapılmadı`);
      sakla.koy("sk_mis_ses", [...l.map((x) => x.kod + "|" + x.anahtar)].slice(-100));
    }
    smsRozet(); // Yönetim Kurulu tuşu ve diğerleri kutuYanipSon içinde (ekran yeniden çizilse de) yakılır
  }
  // Yanan tuşun altında hangi tuştan bildirim geldiği küçük yazıyla görünür (2026-12-14, YK Başkanı isteği).
  // Tuşun kendi adıyla aynıysa yazılmaz (ör. Duyurular tuşunda "Duyurular" yazmaz).
  const YENI_AD = { duyuru: "Duyurular", restoran: "Restoran", muavin: "Hesap Özeti", muavinler: "Hesap Özetleri", masraf: "Aylık Masraflar Listesi",
    "tg-sohbet": "TG Sohbeti", "tg-toplanti": "TG Toplantıları", "genel-kurul": "Genel Kurul Kararları", butce: "Bütçe", "ana-sozlesme": "Ana Sözleşme",
    "calisma-yonetmeligi": "Çalışma Yönetmeliği", belgeler: "Belgeler", aidat: "Aidat", muhasebe: "Sporkent 87 Ödeme Tablosu", "muhasebe-restoran": "Restoran Ödeme Tablosu", program: "İş Emri", smskod: "SMS Giriş Kodları",
    faaliyet: "Saha Takip Raporu", uyeler: "Üyeler ve Davet", kayit: "Saha Takip", gorevler: "Devriye", "gorevler-kontrol": "Günlük Kontrol",
    "gorevler-haftalik": "Haftalık Kontrol", araclar: "Araçlar", gunsonu: "Gün Sonu Raporu", "muhasebe-odeme": "Muhasebe Rutin İşler", "muhasebe-rutin": "Muhasebe Rutin İşler", "muhasebe-takip": "Muhasebe Rutin İşler",
    parsel: "Parsel Temsilcileri", yakinlar: "Ortak Yakınları" };
  function kutuYanipSon() {
    const yanan = new Set(rozetYanar), neden = new Map();
    const ekle = (el, ad) => { if (!neden.has(el)) neden.set(el, new Set()); if (ad) neden.get(el).add(ad); };
    const sorgu = (q, ad) => { for (const el of document.querySelectorAll(q)) { yanan.add(el); ekle(el, ad); } };
    if (misGeciken.length) for (const q of MIS_TUSLAR) sorgu(q, "Muhasebe Rutin İşler");
    for (const [s, v] of Object.entries(YENI)) if (yeniler[s]) for (const q of v.k) sorgu(q, YENI_AD[s]);
    // Yönetim Kurulu tuşunu yakan diğer nedenler
    const ykEl = $(YK);
    if (smsYanar() && oturum?.rol === "baskan") sorgu("#ana-kutular [data-ac=uyeler], [data-uye-sms]", null); // sayısı tuşta zaten yazar
    if (ykEl && rozetYanar.has(ykEl)) { if (ykYanarSay) ekle(ykEl, "İş Emri"); }
    for (const el of document.querySelectorAll(".yeni-bildirim")) if (!yanan.has(el)) el.classList.remove("yeni-bildirim");
    for (const el of yanan) el.classList.add("yeni-bildirim");
    // Neden yazısı
    for (const el of document.querySelectorAll(".ana-kutu, .yonetim-kutu")) {
      const kendi = (el.firstChild && el.childNodes ? [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join(" ") : "").trim().toLocaleLowerCase("tr");
      const adlar = yanan.has(el) ? [...(neden.get(el) || [])].filter((a) => !kendi || !kendi.includes(a.toLocaleLowerCase("tr"))) : [];
      let y = el.querySelector(":scope > .yanma-neden");
      if (!adlar.length) { y?.remove(); continue; }
      if (!y) { y = document.createElement("span"); y.className = "yanma-neden"; el.append(y); }
      y.textContent = "🔔 " + adlar.join(" · ");
    }
    const dk = document.querySelector("#ana-kutular [data-ac=duyuru]");
    try { if (dk) { const t = !!okunmamis?.taziye && (okunmamis.duyuru || 0) > 0; dk.classList.toggle("taziye-bildirim", t); if (t) dk.classList.remove("yeni-bildirim"); } } catch {}
  }
  // Bildirim gelen iş (2026-12-24, YK Başkanı isteği): yanıp sönen tuştan bölüme girilince, bildirimi gelen iş ya da paylaşım
  // içeride de kırmızı yanıp söner. Telefon bildirimdeki iş numaralarını "vurgular" kaydına yazar (sw.js); bölüm açılınca
  // buraya alınır. Üstüne dokununca ya da bölümden çıkınca söner. Ekrandaki öğe data-v ile işaretlenir.
  let vurgular = {}, vurguEkran = null, vurguKaydirildi = false;
  const ekranVurgu = new Set();
  function vurguUygula() {
    if (!vurguEkran) return;
    const ekran = $("#ekran-" + vurguEkran); if (!ekran || ekran.hidden) return;
    let ilk = null;
    for (const el of ekran.querySelectorAll("[data-v]")) {
      const var_ = ekranVurgu.has(el.dataset.v);
      if (el.classList.contains("yeni-vurgu") !== var_) el.classList.toggle("yeni-vurgu", var_);
      if (var_ && !ilk) ilk = el;
    }
    let not = ekran.querySelector(":scope > .yeni-vurgu-not");
    if (ilk && !not) { not = document.createElement("p"); not.className = "ip-vurgu-not yeni-vurgu-not"; not.textContent = "🔴 Bildirim gelen kayıt kırmızı yanıp sönüyor. Üstüne dokununca söner."; ekran.prepend(not); }
    if (!ilk && not) not.remove();
    if (ilk && !vurguKaydirildi) { vurguKaydirildi = true; setTimeout(() => ilk.scrollIntoView({ behavior: "smooth", block: "center" }), 150); }
  }
  let vurguBekliyor = false;
  new MutationObserver(() => {
    if (!ekranVurgu.size || vurguBekliyor) return;
    vurguBekliyor = true; requestAnimationFrame(() => { vurguBekliyor = false; vurguUygula(); });
  }).observe(document.body, { childList: true, subtree: true });
  document.addEventListener("click", (e) => {
    const el = e.target.closest?.(".yeni-vurgu"); if (!el) return;
    ekranVurgu.delete(el.dataset.v); el.classList.remove("yeni-vurgu");
    if (!document.querySelector(".yeni-vurgu")) document.querySelector(".yeni-vurgu-not")?.remove();
  });
  async function vurguAl(ekranAd, sayfalar) {
    if (vurguEkran !== ekranAd) { ekranVurgu.clear(); vurguKaydirildi = false; }
    vurguEkran = ekranAd;
    for (const s of sayfalar) for (const x of vurgular[s] || []) {
      ekranVurgu.add(String(x));
      if (["program", "yksaha"].includes(ekranAd) && s === "program" && /^\d+$/.test(String(x))) progVurgu.add(Number(x));
    }
    try { if (["program", "yksaha"].includes(ekranAd) && !$("#ekran-" + ekranAd).hidden && progVeri.length) programCiz(); } catch {}
    for (const s of sayfalar) delete vurgular[s];
    vurguUygula();
    try {
      const c = await caches.open("sk-durum"), r = await c.match("vurgular"), o = r ? await r.json() : {};
      for (const s of sayfalar) delete o[s];
      await c.put("vurgular", new Response(JSON.stringify(o), { headers: { "Content-Type": "application/json" } }));
    } catch {}
  }
  async function yenilerOku() {
    try { const r = await (await caches.open("sk-durum")).match("yeniler"); yeniler = r ? await r.json() : {}; } catch { yeniler = {}; }
    try { const r = await (await caches.open("sk-durum")).match("vurgular"); vurgular = r ? await r.json() : {}; } catch { vurgular = {}; }
    // Şu an açık olan bölümün bildirimi hemen söner
    const acik = [...document.querySelectorAll(".ekran")].find((x) => !x.hidden)?.id?.replace("ekran-", "");
    if (acik) yeniEkranAcildi(acik); else kutuYanipSon();
  }
  async function yeniSil(...kler) {
    kler = kler.filter((k) => yeniler[k]); if (!kler.length) return;
    for (const k of kler) delete yeniler[k];
    kutuYanipSon();
    try {
      const c = await caches.open("sk-durum"), r = await c.match("yeniler"), o = r ? await r.json() : {};
      for (const k of kler) delete o[k];
      await c.put("yeniler", new Response(JSON.stringify(o), { headers: { "Content-Type": "application/json" } }));
    } catch {}
  }
  function yeniEkranAcildi(ad) {
    const ekranAd = ad;
    if (ad === "gorevler") { try { ad = "gorevler:" + gorevSekme; } catch {} }
    if (ad === "muhasebe") ad = "muhasebe:" + muhasebeAlt;
    const vs = Object.keys(YENI).filter((s) => vurgular[s]?.length && YENI[s].e.includes(ad));
    if (vs.length) vurguAl(ekranAd, vs);
    const sil = Object.keys(YENI).filter((s) => yeniler[s] && YENI[s].e.includes(ad));
    if (sil.length) yeniSil(...sil); else kutuYanipSon();
  }
  document.addEventListener("visibilitychange", () => { if (!document.hidden) yenilerOku(); });
  setTimeout(yenilerOku, 300);
  // Yönetim Kurulu bölümüne girenler; muhasebe orada yalnızca YK Saha Takip'i görür
  const programGorur = () => ["baskan", "yonetim", "mudur", "sef", "muhasebe"].includes(oturum?.rol);
  const gorevGorur = () => ["baskan", "yonetim", "mudur", "sef"].includes(oturum?.rol);
  const KAPATABILIR = ["baskan", "mudur", "sef"];
  // İş Emri (2026-12-30, YK Başkanı isteği): YK Saha Takip ile İş Programı tek tuş ve tek liste. Muhasebe planlı işleri görmez
  const birlesikIs = () => gorevGorur();
  const kapatabilir = () => KAPATABILIR.includes(oturum?.rol);
  const yonetici = () => oturum?.rol === "baskan";
  const yeniGirebilir = () => !["mudur", "sef", "muhasebe"].includes(oturum?.rol);
  const yonetimIsiGirebilir = () => ["baskan", "yonetim", "mudur", "sef"].includes(oturum?.rol); // muhasebe yalnız görür
  const yonetimIsiRozeti = (k) => k.gizli ? `<span class="rozet gizli-rozet">🔒 Yönetim İş Emri</span>` : "";
  const onayli = () => oturum?.anahtar && oturum.durum === "onayli";

  let mesajZamani;
  function mesaj(metin) { if (hizmetEngelli) return;
    const m = $("#mesaj"); m.textContent = metin; m.hidden = false;
    clearTimeout(mesajZamani); mesajZamani = setTimeout(() => (m.hidden = true), Math.max(3500, String(metin).length * 70));
  }

  // Fotoğrafı telefonda küçültür: uzun kenar en fazla 1280 px, JPEG.
  async function kucult(dosya, enUzun = 1280) {
    const img = await new Promise((ok, hata) => {
      const i = new Image(); i.onload = () => ok(i); i.onerror = () => hata(new Error("Fotoğraf okunamadı."));
      i.src = URL.createObjectURL(dosya);
    });
    const oran = Math.min(1, enUzun / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement("canvas");
    c.width = Math.round(img.naturalWidth * oran); c.height = Math.round(img.naturalHeight * oran);
    c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
    URL.revokeObjectURL(img.src);
    return new Promise((ok) => c.toBlob(ok, "image/jpeg", enUzun > 1280 ? 0.85 : 0.72));
  }

  // girdi: kamera girdisi; galeri: (isteğe bağlı) galeriden seçme girdisi
  function fotoSecici(girdi, onizleme, yazi, galeri) {
    let blob = null;
    const girdiler = [girdi, galeri].filter(Boolean);
    for (const g of girdiler) g.addEventListener("change", async () => {
      const f = g.files?.[0]; if (!f) return;
      try {
        blob = await kucult(f);
        onizleme.src = URL.createObjectURL(blob); onizleme.hidden = false;
        if (yazi) yazi.textContent = "📷 Fotoğrafı değiştir";
      } catch (e) { mesaj(e.message); }
    });
    return { al: () => blob, sifirla: () => { blob = null; for (const g of girdiler) g.value = ""; onizleme.hidden = true; if (yazi) yazi.textContent = "📷 Fotoğraf çek"; } };
  }

  // ---------- Ekranlar ----------
  // Ekran → modül (alt menüde hangisi seçili)
  const MODUL = { aidat: "aidat", iletisim: "iletisim", yonetimisleri: "yonetim", program: "yonetim", gorevler: "yonetim", yksaha: "yonetim", sokaklar: "sokaklar", servis: "servis", ana: "" };
  // Alt menünün gerçek yüksekliği (iPhone çentiği ve iki satırlık yazılar dahil): "+ Yeni kayıt" hep menünün üstünde kalsın
  if ("ResizeObserver" in window) new ResizeObserver(() => {
    const m = $("#alt-menu"); if (!m.hidden) document.documentElement.style.setProperty("--menu-h", m.offsetHeight + "px");
  }).observe($("#alt-menu"));

  // Ana sayfa düğmeleri ekrana kaydırmadan sığsın: üst bandın (ve devriye çubuğunun) gerçek yüksekliği
  function ustYukseklik() {
    const iz = $("#iz-cubuk");
    const h = $(".ust").offsetHeight + (iz && !iz.hidden ? iz.offsetHeight : 0);
    document.documentElement.style.setProperty("--ust-h", h + "px");
    // Ekranın gerçek yüksekliği (bazı Android'lerde 100dvh alt çubuğun altını da sayıyor)
    document.documentElement.style.setProperty("--ekran-h", window.innerHeight + "px");
  }
  if ("ResizeObserver" in window) { const ro = new ResizeObserver(ustYukseklik); ro.observe($(".ust")); ro.observe($("#iz-cubuk")); }
  window.addEventListener("resize", ustYukseklik);
  ustYukseklik();

  // Ana sayfa düğmeleri: simge, yazı ve rozet düğmenin çerçevesine sığana kadar küçülür.
  // Telefonların yazı tipi ve emoji boyları farklı olduğundan gerçek ölçüme göre ayarlanır.
  function kutulariSigdir() {
    const ana = $("#ekran-ana");
    if (!ana || ana.hidden) return;
    for (const k of document.querySelectorAll("#ana-kutular .ana-kutu")) {
      if (k.hidden) continue;
      k.style.removeProperty("--olcek");
      const kr = k.getBoundingClientRect();
      if (!kr.height) continue;
      const rg = document.createRange();
      const tasiyor = () => {
        rg.selectNodeContents(k);
        const r = rg.getBoundingClientRect();
        return r.top < kr.top + 3 || r.bottom > kr.bottom - 3 || r.left < kr.left + 2 || r.right > kr.right - 2;
      };
      for (let s = 0.95; s >= 0.3 && tasiyor(); s -= 0.05) k.style.setProperty("--olcek", s.toFixed(2));
    }
  }
  let sigdirSirada = false;
  const sigdirIste = () => { if (sigdirSirada) return; sigdirSirada = true; requestAnimationFrame(() => { sigdirSirada = false; kutulariSigdir(); }); };
  if ("ResizeObserver" in window) new ResizeObserver(sigdirIste).observe($("#ana-kutular"));
  // Rozet yazısı, görünen düğmeler ya da düğme düzeni değişince yeniden ölç (style değişikliği izlenmez: döngü olmaz)
  new MutationObserver(sigdirIste).observe($("#ana-kutular"), { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["hidden", "class"] });
  document.fonts?.ready.then(() => kutulariSigdir());

  // Kullanım raporu: hangi bölüm kaç kez açıldı. Ekranda 1,5 sn kalan bölüm sayılır; aynı bölüm içinde
  // gezinmek (liste → kayıt → liste) tek açılış sayılır, ana sayfaya dönünce sıfırlanır.
  const EKRAN_BOLUM = { liste: "saha", detay: "saha", yeni: "saha", yonetim: "uyeler", yonetimisleri: "yonetim", yksaha: "yksaha", program: "program",
    gorevler: "gorevler", aidat: "aidat", iletisim: "iletisim", parsel: "parsel", restoran: "restoran", plaka: "plaka", yakinlar: "yakinlar",
    sokaklar: "sokaklar", servis: "servis", yasam: "yasam", duyuru: "duyuru", rapor: "rapor", masraf: "masraf", muavin: "muavin", muavinler: "muavinler", tgsohbet: "tgsohbet" };
  let sonSayilan = null;
  function kullanimSay(ad) {
    if (ad === "ana") { sonSayilan = null; return; }
    const bolum = EKRAN_BOLUM[ad];
    if (!bolum || !oturum?.anahtar || oturum.durum !== "onayli") return;
    setTimeout(() => {
      if (document.getElementById("ekran-" + ad)?.hidden !== false || sonSayilan === bolum) return;
      sonSayilan = bolum;
      api("kullanim", { bolum }).catch(() => {});
    }, 1500);
  }
  // YK Başkanı: ana sayfadaki tuşlar ortağın gördüğü gibi açılır; veri girişi ve ayarlar yalnızca "Ayarlar ve Veri Girişi"nden
  let veriGirisi = false;
  const VERI_EKRANLARI = ["yasam", "duyuru", "restoran", "aidat", "personel", "ykiletisim", "belgeler", "parsel", "toplanti", "mistakip", "araclar", "program"];
  const baskanGorunum = () => oturum?.rol === "baskan" && !veriGirisi;
  function gorunum(v) {
    if (!v || !baskanGorunum()) return v;
    const bekleyen = (v.paylasimlar || []).filter((p) => p.onay_bekliyor).length;
    return { ...v, yonetir: false, silebilir: false, ekleyebilir: false, duzenler: false, mesai_duzenler: false, onayli_paylasir: false, bekleyen_onay: bekleyen,
      ...(v.paylasimlar ? { paylasimlar: v.paylasimlar.filter((p) => !p.onay_bekliyor).map((p) => ({ ...p, silebilir: false, onaylayabilir: false })) } : {}) };
  }
  // 2026-12-16 (YK Başkanı isteği): Personel'deki sıra / düzenleme ve Aidat'taki "Tabloyu düzenle" ana ekrandan açınca görünmez;
  // YK Başkanı Veri Girişi'nden, müdür, muhasebe ve şef ana ekrandaki ⚙️ Ayarlar tuşundan düzenler
  const ayarRolu = () => ["mudur", "muhasebe", "sef"].includes(oturum?.rol);
  const sadeGorunum = (v) => v && ayarRolu() && !veriGirisi ? { ...v, duzenler: false, mesai_duzenler: false, ekleyebilir: false } : gorunum(v);
  // Geri tuşu: üstte kendi geri tuşu olmayan bölümlerde; bir önceki ekrana döner
  const GERI_EKRANLARI = ["yasam", "tg", "toplanti", "tgsohbet", "duyuru", "restoran", "rapor", "yonetim", "parsel", "aidat", "personel", "belgeler", "ykiletisim", "iletisim", "masraf", "muavin", "mistakip", "araclar", "gunsonu"];
  function genelGeriKoy(ad) {
    const ekran = document.getElementById("ekran-" + ad);
    if (!GERI_EKRANLARI.includes(ad) || !ekran) return;
    if (!ekran.querySelector(":scope > [data-genel-geri]")) ekran.insertAdjacentHTML("afterbegin", `<button class="geri geri-tam" type="button" data-genel-geri><span class="geri-ok" aria-hidden="true">←</span> Geri</button>`);
    // Ana sayfadaki tuştan (ya da bildirimden) açılan ekranda Geri gereksiz: "Ana Sayfaya Dön" aynı işi yapar (2026-11-30, kullanıcı isteği).
    // Geri yalnız başka bir ekranın içinden açılınca çıkar (Temsilciler Grubu, Yönetim Kurulu, Ayarlar ve Veri Girişi…)
    const s = history.state;
    ekran.querySelector(":scope > [data-genel-geri]").hidden = !s || !!s.ana;
  }
  document.addEventListener("click", (e) => {
    if (!e.target.closest("[data-genel-geri]")) return;
    const s = history.state;
    if (s?.ana || s?.ayarlar || s?.yk || s?.muh || s?.yon || s?.tg || s?.mis) return history.back();
    const ad = document.querySelector(".ekran:not([hidden])")?.id.replace("ekran-", "");
    if (veriGirisi && VERI_EKRANLARI.includes(ad)) return ayarRolu() ? ayarlarimAc() : yonetimAc("veri");
    anaAc();
  });
  let hizmetEngelli = false; // ana sözleşme md. 22: sunucu "engel" derse bütün ekranlar kapanır
  function goster(ad) {
    if (hizmetEngelli && ad !== "engel" && ad !== "muavin") return; // engelli ortağa yalnız Hesap Özeti açık
    genelGeriKoy(ad);
    setTimeout(() => yeniEkranAcildi(ad), 0);
    const bant = $("#veri-bandi");
    if (bant) {
      bant.hidden = !((oturum?.rol === "baskan" || ayarRolu()) && veriGirisi && VERI_EKRANLARI.includes(ad));
      bant.innerHTML = ayarRolu() ? "⚙️ <b>Ayarlar</b> · Burada değişiklik yapabilirsiniz." : ad === "araclar" ? "✏️ <b>Veri girişi</b> · Araç ekleyin ya da tarihleri değiştirin. Ortaklar bu bölümü görmez." : ad === "program" ? "✏️ <b>Veri girişi</b> · İş ekleyin, tarihini değiştirin ya da silin. Ortaklar bu bölümü görmez." : "✏️ <b>Veri girişi</b> · Ortaklar bu ekranı düzenleme tuşları olmadan görür.";
    }
    if (ad !== "gorevler" && typeof haritaKapat === "function") haritaKapat();
    if (ad !== "servis" && typeof servisHaritaKapat === "function") servisHaritaKapat();
    setTimeout(() => { if (typeof izCubuk === "function") izCubuk(); }, 0);
    for (const e of document.querySelectorAll(".ekran")) e.hidden = e.id !== "ekran-" + ad;
    kullanimSay(ad);
    const bolumTip = { duyuru: ["duyuru"], restoran: ["restoran"], muhasebe: ["muhasebe"], aidat: ["aidat"], program: ["program"], yksaha: birlesikIs() ? ["program"] : null, yonetim: ["uye", "uyebekler"], yakinlar: ["yakin"] }[ad];
    // İş Programı (2026-12-22, YK Başkanı isteği): ana sayfadaki yanıp sönen tuştan girilince de görülmemiş yeni işler
    // en üstte kırmızı yanıp söner; ekrandan çıkınca vurgu biter, iş tarih sırasındaki yerine geçer
    const progAd = ad === "program" || ad === "yksaha";
    if (progAd && onayli() && yenilikHazir) for (const y of gorulmemis()) if (y.tip === "program" && /^p\d+$/.test(y.a)) progVurgu.add(Number(y.a.slice(1)));
    if (!progAd && progEkranda) { progVurgu.clear(); vurguGitti = false; }
    if (vurguEkran && ad !== vurguEkran) { ekranVurgu.clear(); vurguEkran = null; vurguKaydirildi = false; document.querySelector(".yeni-vurgu-not")?.remove(); }
    progEkranda = progAd;
    if (ad === "ana" && yenilikHazir) setTimeout(yenilikKontrol, 0); // ana sayfada görülmemiş yenilik varsa pencere hep önde
    if (bolumTip && onayli() && yenilikHazir) yenilikIsaretle((y) => bolumTip.includes(y.tip));
    document.documentElement.classList.toggle("ana-acik", ad === "ana");
    if (ad === "ana") ustYukseklik();
    // Ana sayfada bölüm düğmeleri büyük kutular olarak görünür; alt menü bölüm sayfalarında çıkar
    const menulu = !["giris", "bekle", "ana"].includes(ad) && onayli();
    $("#ana-don").hidden = !menulu;
    // Alt menü kaldırıldı: bölümlere Ana Sayfa'dan geçilir
    $("#alt-menu").hidden = true;
    document.body.classList.toggle("menulu", false);
    const modul = MODUL[ad] ?? "saha";
    $("#alt-menu [data-modul=yonetim]").hidden = !programGorur();
    for (const b of document.querySelectorAll("#alt-menu [data-modul]")) b.classList.toggle("secili", b.dataset.modul === modul);
    window.scrollTo(0, 0);
  }

  let bekleyenSayisi = 0;
  let okunmamis = { duyuru: 0, restoran: 0 }; // ana sayfadaki Duyurular / Restoran rakamı
  let smsBekleyen = 0; // muhasebe ve YK Başkanı: SMS kodu bekleyen ortak sayısı
  let muavinSon = sakla.al("sk_muavin_son") || null; // en son hesap özeti yüklemesi (Hesap Özeti tuşundaki rakam için)
  const muavinYeni = () => !!muavinSon && sakla.al("sk_muavin_gordum") !== muavinSon;
  let hesapOzetiVar = !!sakla.al("sk_hesap_ozeti"); // YK Başkanı, YK, TG, Denetim Kurulu: adı ortak listesinde varsa
  let varsSure = null; // yeni işlerin yapılma süresi (YK Başkanı ve yönetim kurulu görür)
  // 400 kişiye hazırlık (2026-12-24): sunucu her yenilemede resimlere yeni imzalı adres verir; adres değişince telefon
  // resmi baştan indirir. Aynı resmin adresi 5 saat (adres 6 saat geçerli) boyunca aynı tutulur.
  const fotoAdres = new Map();
  function fotoAdresiKoru(liste) {
    const simdi = Date.now();
    for (const k of liste) for (const [yol, url] of [["foto_once", "foto_once_url"], ["foto_sonra", "foto_sonra_url"]]) {
      if (!k[yol] || !k[url]) continue;
      const eski = fotoAdres.get(k[yol]);
      if (eski && simdi - eski.at < 5 * 3600e3) k[url] = eski.url; else fotoAdres.set(k[yol], { url: k[url], at: simdi });
    }
    return liste;
  }
  // Liste aynıysa yeniden çizilmez (resimler yeniden yüklenmez)
  function htmlKoy(el, html) { if (el.__html !== html) { el.innerHTML = html; el.__html = html; } }
  async function yenile() {
    // Ekran kapalıyken (arka planda) gelen bildirimde tazeleme yapılmaz: dönünce zaten tazelenir
    if (!onayli() || document.hidden) return;
    try {
      const r = await api("liste", sakla.al("sk_yenilik") && sakla.al("sk_yenilik_kim") === oturum.ad ? {} : { ilk: true });
      gordum = r.gordum || gordum;
      kayitlar = fotoAdresiKoru(r.kayitlar || []);
      ykUyeler = r.ykUyeler || [];
      if (r.varsayilan_sure) varsSure = r.varsayilan_sure;
      cevapKisiler = r.cevapKisiler || [];
      parsel = r.parsel || null; sakla.koy("sk_parsel", parsel);
      ortakTelAl();
      if (!$("#ekran-parsel").hidden) parselCiz();
      const oncekiYakin = bekleyenYakinlar.length;
      bekleyenYakinlar = r.bekleyenYakinlar || [];
      if (bekleyenYakinlar.length > oncekiYakin && oncekiYakin >= 0 && r.bekleyenYakinlar) mesaj(`Onayınızı bekleyen ${bekleyenYakinlar.length} katılım başvurusu var.`);
      if (!$("#ekran-yakinlar").hidden) yakinCiz();
      // YK Başkanı başka bir telefondan rolü değiştirilmişse güncel rolü kullan
      if (r.rol && r.rol !== oturum.rol) { oturum.rol = r.rol; sakla.koy("sk_oturum", oturum); }
      if ((r.unvan || null) !== (oturum.unvan || null)) { oturum.unvan = r.unvan || null; sakla.koy("sk_oturum", oturum); }
      if (yonetici()) {
        if ((r.bekleyen || 0) > bekleyenSayisi) { sesCal(); mesaj(`Onay bekleyen ${r.bekleyen} kişi var.`); }
        bekleyenSayisi = r.bekleyen || 0;
      }
      sunucuYenilik = r.yenilikler || [];
      if (r.okunmamis) { okunmamis = r.okunmamis; if (!$("#ekran-ana").hidden) duyuruRozeti(); }
      if (typeof r.sms_bekleyen === "number" && r.sms_bekleyen !== smsBekleyen) { smsBekleyen = r.sms_bekleyen; if (!$("#ekran-ana").hidden) anaAc(); }
      smsRozet();
      if (Array.isArray(r.mis_geciken)) misGecikenIsle(r.mis_geciken);
      if (r.muavin_son !== undefined && r.muavin_son !== muavinSon) { muavinSon = r.muavin_son; sakla.koy("sk_muavin_son", muavinSon); if (!$("#ekran-ana").hidden) duyuruRozeti(); }
      if (typeof r.hesap_ozeti === "boolean" && r.hesap_ozeti !== hesapOzetiVar) { hesapOzetiVar = r.hesap_ozeti; sakla.koy("sk_hesap_ozeti", hesapOzetiVar); if (!$("#ekran-ana").hidden) anaAc(); }
      listeCiz();
      yenilikKontrol();
    } catch (e) {
      if (!e.cikis && !e.bekliyor) mesaj(e.message);
    }
  }

  // YK iş emrine gelen cevabı bu telefonda açıp okudu mu (okunmadıysa kırmızı yanıp söner)
  const cevapOkunan = () => sakla.al("sk_cevap_okunan") || {};
  const cevapOkunmadi = (k) => k.gizli && (k.cevaplar?.length || 0) > (cevapOkunan()[k.id] || 0);
  // Cevabı kim gördü: Yönetim Kurulu bölümündeki herkes (cevabı yazan hariç). i: cevabın sırası (1'den)
  let cevapKisiler = [];
  const ROL_KISA = { baskan: "YK Başkanı", yonetim: "YK", muhasebe: "Muhasebe", mudur: "Müdür", sef: "Şef" };
  const ROL_SIRA = ["mudur", "sef", "muhasebe", "yonetim", "baskan"];
  function cevapGorulme(k, i) {
    const c = k.cevaplar[i - 1];
    return cevapKisiler.filter((x) => x.ad !== c.ad)
      .sort((a, b) => ROL_SIRA.indexOf(a.rol) - ROL_SIRA.indexOf(b.rol) || a.ad.localeCompare(b.ad, "tr"))
      .map((x) => ({ ...x, gordu: (k.cevap_gorenler || []).find((g) => g.ad === x.ad && g.sira >= i) }));
  }
  const kisiAdi = (x) => x.ad === ROL_KISA[x.rol] ? kac(x.ad) : `${kac(x.ad)} (${ROL_KISA[x.rol]})`;
  const cevapGorulmeHtml = (k, i) => {
    const l = cevapGorulme(k, i); if (!l.length) return "";
    return `<div class="cevap-gorulme">👁 ${l.map((x) => x.gordu
      ? `<span class="cg-gordu">${kisiAdi(x)} gördü ✓ ${tarihSaat(x.gordu.ilk_at)}</span>`
      : `<span class="cg-gormedi">${kisiAdi(x)} henüz görmedi</span>`).join("")}</div>`;
  };
  const cevapGorulmeOzet = (k) => {
    const l = cevapGorulme(k, k.cevaplar.length); if (!l.length) return "";
    const n = l.filter((x) => x.gordu).length;
    return `<span class="cevap-ozet">👁 ${n}/${l.length} kişi gördü${n < l.length ? ` · görmeyen: ${l.filter((x) => !x.gordu).map((x) => kac(x.ad)).join(", ")}` : ""}</span>`;
  };
  const cevapGorulduGonderilen = new Set();
  function cevapOkundu(k) {
    if (k.gizli && k.cevaplar?.length && !cevapGorulduGonderilen.has(k.id + ":" + k.cevaplar.length)) {
      const a = k.id + ":" + k.cevaplar.length; cevapGorulduGonderilen.add(a);
      api("cevap_goruldu", { id: k.id, sira: k.cevaplar.length }).catch(() => cevapGorulduGonderilen.delete(a));
    }
    if (!k.gizli || !k.cevaplar?.length) return;
    const o = cevapOkunan(); if ((o[k.id] || 0) >= k.cevaplar.length) return;
    o[k.id] = k.cevaplar.length; sakla.koy("sk_cevap_okunan", o);
  }

  // ---------- Yenilikler penceresi ----------
  // Program açılınca, arka plandan dönünce ve açıkken yeni bir şey olunca: görülmemiş bütün gelişmeler pencerede listelenir.
  // Yalnızca kişi gerçekten görünce "görüldü" sayılır: pencerede "Tamam, gördüm" ya da o işin / bölümün açılması.
  // (Ekran kapalıyken gelen bildirim hiçbir şeyi görüldü yapmaz.)
  let sunucuYenilik = [];
  const YENILIK_TIP = {
    onay: ["⏳", "Onayınızı bekleyen kayıt", "onay"], sorun: ["🛠️", "Yeni sorun", "saha"], emir: ["🛠️", "Yeni iş emri", "yk"], yapildi: ["✅", "İş yapıldı", "yapildi"],
    cevap: ["💬", "Yeni cevap", "cevap"], gecikti: ["⚠", "Süresinde yapılmadı", "gecikti"], yakin: ["👨‍👩‍👧", "Onayınızı bekleyen ortak yakını", "onay"],
    duyuru: ["📢", "Yeni duyuru", "duyuru"], restoran: ["🍽️", "Restoran", "restoran"], muhasebe: ["🧾", "Muhasebe", "muhasebe"], aidat: ["💳", "Aidat bilgisi eklendi", "aidat"], program: ["🛠️", "Yeni iş emri", "program"],
    uyebekler: ["👤", "Onay bekleyen üye", "onay"], uye: ["🎉", "Programa yeni katılım", "uye"], devriye: ["🚶", "Devriye tamamlandı", "devriye"],
  };
  const YENILIK_AC = { duyuru: "duyuru", restoran: "restoran", muhasebe: "muhasebe", aidat: "aidat", uyebekler: "uyeler", uye: "uyeler", yakin: "yakinlar" };
  // Bir kaydın yenilikleri; kişinin kendi yaptığı iş kendisine yenilik sayılmaz
  function kayitYenilikleri(k) {
    const y = [], ben = kisiAd(oturum?.ad), ek = (son, tip, at, metin, kim) => at && y.push({ a: k.id + ":" + son, tip, at, metin, kim, kayit: k });
    if (onayBekliyor(k)) { if (benOnaylarim(k)) ek("b", "onay", k.created_at, k.sorun, k.bildiren); return y; }
    if (k.durum === "tamam") { if (kisiAd(k.kapatan) !== ben) ek("t", "yapildi", k.kapanis_at, k.sonuc || k.sorun, k.kapatan); }
    else {
      if (!k.benim && kisiAd(k.bildiren) !== ben && kisiAd(k.onaylayan) !== ben) ek("a", k.gizli ? "emir" : "sorun", k.onaylama_at || k.created_at, k.sorun, k.bildiren);
      if (k.yanit && kisiAd(k.yanit_veren) !== ben) ek("y" + k.yanit_at, "cevap", k.yanit_at, k.yanit, k.yanit_veren);
      if (gecikti(k) && ["baskan", "mudur", "sef", "yonetim"].includes(oturum?.rol) && !(k.gizli && sureGormez())) ek("g" + k.son_tarih, "gecikti", new Date(Date.parse(k.son_tarih) + 864e5).toISOString(), k.sorun);
    }
    if (k.gizli) (k.cevaplar || []).forEach((c, i) => kisiAd(c.ad) !== ben && ek("c" + (i + 1), "cevap", c.at, c.metin, c.ad));
    if (k.benim) (k.temsilci_cevaplari || []).forEach((c, i) => kisiAd(c.ad) !== ben && ek("m" + (i + 1), "cevap", c.at, c.metin, c.ad));
    return y;
  }
  const butunYenilikler = () => [...kayitlar.flatMap(kayitYenilikleri), ...sunucuYenilik,
    ...bekleyenYakinlar.map((y) => ({ a: "y" + String(y.cihaz).slice(0, 12), tip: "yakin", at: y.created_at, metin: `${y.ad} · ${y.ortak_no} No'lu ortağın${y.ortak_adi ? ` (${y.ortak_adi})` : ""} yakını` }))];
  // Görülenler: telefonda, kişiye göre saklanır (çıkıp aynı kişi girerse okudukları yeniden çıkmaz).
  // İlk seferde yalnızca son günün (yeni kuran için son 2 günün) okunmamış gelişmeleri yeni sayılır.
  let gordum = []; // sunucuya göre bu kişinin daha önce açtığı kayıtlar (yalnızca ilk seferde gelir)
  function yenilikGorulen(hepsi) {
    const g = sakla.al("sk_yenilik"), kim = sakla.al("sk_yenilik_kim");
    if (g && (!kim || kim === oturum?.ad)) { if (!kim) sakla.koy("sk_yenilik_kim", oturum?.ad); return new Set(g); }
    const sinir = new Date(Date.now() - (sakla.al("sk_gorulen") ? 1 : 2) * 864e5).toISOString(), duyuru = sakla.al("sk_duyuru_gorulen") || "", okunan = cevapOkunan();
    const okundu = (y) => (y.tip === "duyuru" && y.at <= duyuru)
      || (y.kayit && gordum.some((x) => x.kayit_id === y.kayit.id && Date.parse(x.ilk_at) >= Date.parse(y.at)))
      || (y.tip === "cevap" && y.kayit?.gizli && Number(y.a.split(":c")[1]) <= (okunan[y.kayit.id] || 0));
    const ilk = new Set(hepsi.filter((y) => Date.parse(y.at) < Date.parse(sinir) || okundu(y)).map((y) => y.a));
    sakla.koy("sk_yenilik", [...ilk]); sakla.koy("sk_yenilik_kim", oturum?.ad); sakla.sil("sk_gorulen");
    return ilk;
  }
  function yenilikIsaretle(kosul) {
    const hepsi = butunYenilikler(), g = yenilikGorulen(hepsi), once = g.size;
    for (const y of hepsi) if (kosul(y)) g.add(y.a);
    if (g.size === once) return;
    sakla.koy("sk_yenilik", [...g].slice(-1500));
    if (!$("#yenilik").hidden) yenilikCiz();
  }
  const gorulmemis = () => { const h = butunYenilikler(), g = yenilikGorulen(h); return h.filter((y) => !g.has(y.a)).sort((a, b) => b.at.localeCompare(a.at)); };
  let yenilikHazir = false; // açılıştaki ilk yönlendirme bitti mi
  const duyurulan = new Set(); // bu açılışta sesle haber verilenler
  // Yazı yazılırken, devriye sürerken ya da bildirim kilidi varken pencere araya girmez
  const mesgul = () => !$("#bildirim-kilit").hidden || !$("#bildirim-rehber").hidden || izSuruyor() || !$("#ekran-yeni").hidden || !$("#ekran-paylasilan").hidden || !$("#cikis-sor").hidden || !$("#kayit-uyari").hidden || ($("#kapat-form") && !$("#ekran-detay").hidden && ($("#kapat-form").sonuc?.value || !$("#sonra-onizleme").hidden))
    || [...document.querySelectorAll(".ekran:not([hidden]) textarea, .ekran:not([hidden]) input:not([type=checkbox]):not([type=radio]):not([type=file])")].some((x) => x === document.activeElement || (x.offsetParent && x.matches("textarea") && x.value));
  // zorla: açılış, arka plandan dönüş ve ana sayfaya dönüş; yoksa yalnızca az önce gelen yenilikte açılır
  function yenilikKontrol(zorla) {
    if (document.hidden || !onayli() || kurulumGerekli() || !yenilikHazir) return;
    const l = gorulmemis(), taze = l.filter((y) => !duyurulan.has(y.a));
    if (!l.length) { $("#yenilik").hidden = true; return; }
    if (taze.length) { for (const y of taze) duyurulan.add(y.a); sesCal(taze.some((y) => y.tip === "cevap" && y.kayit?.gizli), !zorla); } // açılışta ekran yanıp sönmez: pencere okunabilsin
    if (mesgul()) { if (taze.length) mesaj(`${yenilikBaslik(taze[0])}${taze.length > 1 ? ` (+${taze.length - 1} yeni)` : ""}`); return; }
    if (zorla || taze.length || (!$("#ekran-ana").hidden && $("#yenilik").hidden)) { $("#yenilik").hidden = false; yenilikCiz(); $("#yenilik-liste").scrollTop = 0; }
    else if (!$("#yenilik").hidden) yenilikCiz();
  }
  const yenilikBaslik = (y) => `${YENILIK_TIP[y.tip][0]} ${YENILIK_TIP[y.tip][1]}: ${y.kayit ? y.kayit.yer : y.metin}`;
  function yenilikCiz() {
    const l = gorulmemis(), kutu = $("#yenilik");
    if (!l.length) { kutu.hidden = true; return; }
    $("#yenilik-baslik").textContent = `${l.length} yeni bildirim var.`;
    $("#yenilik-liste").innerHTML = l.map((y) => {
      const [simge, ad, renk] = YENILIK_TIP[y.tip], foto = y.kayit && (y.tip === "yapildi" ? y.kayit.foto_sonra_url : y.kayit.foto_once_url);
      return `<button type="button" class="yenilik-kart yt-${renk}" data-yenilik="${kac(y.a)}">
        <span class="yenilik-ust"><b>${simge} ${ad}</b><small>${tarihSaat(y.at)}</small></span>
        <span class="yenilik-ic">${foto ? `<img src="${kac(foto)}" alt="" loading="lazy">` : ""}<span>
          ${y.kayit ? `<b class="yenilik-yer">${kac(y.kayit.yer)}</b>` : ""}<span class="yenilik-metin${y.tip === "yapildi" && y.kayit?.sonuc ? " yapildi-not" : ""}">${kac(y.metin)}</span>${y.kim ? `<small>${kac(y.kim)}${y.kayit?.gizli && y.tip !== "emir" ? " · 🔒 YK" : ""}</small>` : ""}</span></span>
        <span class="yenilik-ac">Açmak için dokunun ›</span></button>`;
    }).join("");
  }
  $("#yenilik").addEventListener("click", (e) => {
    if (e.target.closest("#yenilik-tamam")) { const gl = gorulmemis(), l = new Set(gl.map((y) => y.a)); $("#yenilik").hidden = true; setTimeout(rehberKontrol, 600);
      yapildiGorduGonder(gl.filter((y) => y.tip === "yapildi" && y.kayit).map((y) => y.kayit.id)); return yenilikIsaretle((y) => l.has(y.a)); }
    const b = e.target.closest("[data-yenilik]"); if (!b) return;
    const y = gorulmemis().find((x) => x.a === b.dataset.yenilik); if (!y) return yenilikCiz();
    $("#yenilik").hidden = true;
    history.pushState({ ana: 1 }, "", location.hash || "#ana");
    yenilikIsaretle((x) => x.a === y.a);
    if (y.kayit) {
      detayGoster(y.kayit.id);
      if (y.tip === "cevap") setTimeout(() => $(".yk-cevaplar")?.scrollIntoView({ behavior: "smooth", block: "center" }), 300);
    } else if (y.tip === "program") { if (/^p\d+$/.test(y.a)) progVurgu.add(Number(y.a.slice(1))); programAc(); }
    else if (y.tip === "devriye") gorevlerAc("gunluk");
    else if (YENILIK_AC[y.tip]) MODUL_AC[YENILIK_AC[y.tip]]();
  });

  let sesBaglam = null;
  function sesAc() {
    try {
      sesBaglam = sesBaglam || new (window.AudioContext || window.webkitAudioContext)();
      if (sesBaglam.state !== "running") sesBaglam.resume(); // iPhone arka plandan dönünce "interrupted" der
    } catch {}
  }
  // Ekran birkaç kez yanıp söner (uygulama açıkken gelen yeni iş / iş emri)
  function ekranFlas() {
    const f = document.createElement("div");
    f.className = "ekran-flas";
    f.addEventListener("animationend", () => f.remove());
    document.body.appendChild(f);
  }
  // Sohbet ekranı açıkken gelen mesaj: kısa iki nota, kısa titreşim
  function sesKisa() {
    try { navigator.vibrate?.([120, 60, 120]); } catch {}
    notaCal([[880, 0], [1175, 0.14]]);
  }
  function sesCal(herkeseFlas = false, flas = true) {
    // Ekran yanıp sönmesi müdür ve şefte; YK cevabı gelince herkeste
    if (flas && (herkeseFlas || ["mudur", "sef"].includes(oturum?.rol))) ekranFlas();
    try { navigator.vibrate?.([500, 150, 500, 150, 500, 150, 800]); } catch {}
    notaCal([[880, 0], [1175, 0.18], [880, 0.5], [1175, 0.68]]);
  }
  function notaCal(notalar) {
    if (!sesBaglam) return;
    const t = sesBaglam.currentTime;
    for (const [frek, bas] of notalar) {
      const o = sesBaglam.createOscillator(), g = sesBaglam.createGain();
      o.frequency.value = frek; o.type = "sine";
      g.gain.setValueAtTime(0.0001, t + bas);
      g.gain.exponentialRampToValueAtTime(0.4, t + bas + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + bas + 0.16);
      o.connect(g).connect(sesBaglam.destination);
      o.start(t + bas); o.stop(t + bas + 0.17);
    }
  }
  // Telefonlar sesi ancak bir dokunuştan sonra izin verir
  document.addEventListener("pointerdown", sesAc);

  // ---------- Yapılma süresi ----------
  // son_tarih "YYYY-MM-DD"; o gün bitene kadar süre var, ertesi gün gecikmiş sayılır.
  const gunFarki = (t) => Math.round((Date.parse(t + "T00:00:00") - Date.parse(bugun() + "T00:00:00")) / 864e5);
  const gecikti = (k) => k.durum !== "tamam" && k.onay_durumu !== "bekliyor" && k.son_tarih && gunFarki(k.son_tarih) < 0;
  // İş emrinin süresini yalnız muhasebe görmez; müdür ve şef 2026-12-30'dan beri görür (YK Başkanı isteği)
  const sureGormez = () => oturum?.rol === "muhasebe";
  // Kaydın açıldığı gün (İstanbul) ile son gün arasındaki gün sayısı
  const acilisGunu = (k) => new Date(Date.parse(k.created_at) + 3 * 3600e3).toISOString().slice(0, 10);
  const sureGun = (k) => k.son_tarih ? Math.round((Date.parse(k.son_tarih) - Date.parse(acilisGunu(k))) / 864e5) : null;
  function sureYazisi(k) {
    if (k.durum === "tamam" || !k.son_tarih || onayBekliyor(k) ) return ""; // muhasebeye görünmeyecek süre sunucudan hiç gelmez
    const f = gunFarki(k.son_tarih);
    if (f < 0) return `<span class="sure gecikmis">⚠ ${-f} gün gecikti</span>`;
    if (f === 0) return `<span class="sure son-gun">⏰ Bugün son gün</span>`;
    return `<span class="sure">⏰ ${f} gün kaldı</span>`;
  }

  // YK Başkanı ve yönetim kurulu için: müdür ve şef kaydı ne zaman gördü
  const gorulmeGorur = () => ["baskan", "yonetim"].includes(oturum?.rol);
  const GOREN_ROLLER = [["mudur", "Müdür"], ["sef", "Şef"]];
  const gorenRoller = (k) => k.gizli ? [...GOREN_ROLLER, ["muhasebe", "Muhasebe"]] : GOREN_ROLLER;
  const gorenler = (k, rol) => (k.gorenler || []).filter((g) => g.rol === rol);
  const gorulmeSatiri = (k) => gorenRoller(k)
    .map(([r, ad]) => `${ad} ${gorenler(k, r).length ? "gördü ✓" : "görmedi"}`).join(" · ");
  const gorulmeAlanlari = (k) => gorenRoller(k).map(([r, ad]) => {
    const g = gorenler(k, r);
    return `<dt>${ad}</dt><dd>${g.length
      ? g.map((x) => `👁 ${tarihSaat(x.ilk_at)} gördü (${kac(x.ad)})`).join("<br>")
      : `<span class="gorulmedi">Henüz görmedi</span>`}</dd>`;
  }).join("") + (yonetici() ? ykGorulme(k) : "");
  // Yalnızca YK Başkanı: yönetim kurulu üyelerinin her biri kaydı ne zaman gördü
  let ykUyeler = [];
  const ykGorulme = (k) => {
    const g = gorenler(k, "yonetim");
    const adlar = [...new Set([...ykUyeler, ...g.map((x) => x.ad)])];
    if (!adlar.length) return "";
    return `<dt>Yönetim kurulu</dt><dd>${adlar.map((ad) => {
      const x = g.find((y) => y.ad === ad);
      return x ? `👁 ${tarihSaat(x.ilk_at)} gördü (${kac(ad)})` : `<span class="gorulmedi">${kac(ad)}: henüz görmedi</span>`;
    }).join("<br>")}</dd>`;
  };
  const gorulduGonderilen = new Set();
  // Yapılan işi gören herkes (YK Başkanı "Bu işi kimler gördü?" ile bakar); YK Başkanının kendisi sayılmaz
  const yapildiGonderilen = new Set();
  function yapildiGorduGonder(ids) {
    if (yonetici()) return;
    const yeni = ids.filter((i) => !yapildiGonderilen.has(i)); if (!yeni.length) return;
    yeni.forEach((i) => yapildiGonderilen.add(i));
    api("yapildi_goruldu", { ids: yeni }).catch(() => yeni.forEach((i) => yapildiGonderilen.delete(i)));
  }
  // YK Başkanı: bütün görme bilgileri tek yerde: müdür, şef, (muhasebe), yönetim kurulu ve yapılan işi gören herkes
  async function yapildiGorenGoster(k) {
    const kutu = $("#yapildi-goren"), dugme = $("#yapildi-goren-ac");
    if (!kutu.hidden) { kutu.hidden = true; dugme.textContent = "👁 Bu işi kimler gördü?"; return; }
    kutu.hidden = false; dugme.textContent = "✖ Listeyi kapat";
    const satir = (ad, unvan, at) => `<li><b>${kac(ad || "—")}</b>${unvan ? ` <small>${kac(unvan)}</small>` : ""}<span>${at ? `👁 ${tarihSaat(at)}` : `<em class="gorulmedi">Henüz görmedi</em>`}</span></li>`;
    const roller = gorenRoller(k).flatMap(([r, ad]) => { const g = gorenler(k, r); return g.length ? g.map((x) => satir(ad, x.ad && x.ad !== ad ? x.ad : "", x.ilk_at)) : [satir(ad, "", null)]; });
    const ykG = gorenler(k, "yonetim"), ykAd = [...new Set([...ykUyeler, ...ykG.map((x) => x.ad)])];
    const yk = ykAd.map((ad) => satir(ad, "YK Üyesi", ykG.find((y) => y.ad === ad)?.ilk_at));
    const gorev = `<h3 class="goren-baslik gorev">🧑‍💼 Müdür, şef ve yönetim kurulu</h3>
      <p class="ipucu goren-not">İşi ilk açtıkları an</p>
      <ul class="goren-liste">${[...roller, ...yk].join("")}</ul>`;
    if (k.durum !== "tamam") { kutu.innerHTML = gorev + `<p class="ipucu">İş yapılınca, yapılan işi (notuyla) kimlerin gördüğü de burada çıkar. Yalnızca siz görürsünüz.</p>`; return; }
    kutu.innerHTML = gorev + `<p class="ipucu">Yapılan iş yükleniyor…</p>`;
    try {
      const r = await api("yapildi_gorenler", { id: k.id });
      if ($("#yapildi-goren") !== kutu || kutu.hidden) return;
      const kisi = (x) => `<b>${kac(x.ad || "—")}</b>${x.unvan ? ` <small>${kac(x.unvan)}</small>` : ""}`;
      kutu.innerHTML = gorev + `
        <h3 class="goren-baslik gordu">✅ Yapılan işi gördü (${r.gorenler.length})</h3>
        ${r.gorenler.length ? `<ul class="goren-liste">${r.gorenler.map((x) => `<li>${kisi(x)}<span>👁 ${tarihSaat(x.ilk_at)}</span></li>`).join("")}</ul>` : `<p class="ipucu">Henüz kimse görmedi.</p>`}
        <details class="goren-gormeyen"><summary><h3 class="goren-baslik gormedi">⏳ Yapılan işi henüz görmedi (${r.gormeyenler.length})</h3></summary>
        <ul class="goren-liste">${r.gormeyenler.map((x) => `<li>${kisi(x)}</li>`).join("")}</ul></details>
        <p class="ipucu">İşi açan ya da açılıştaki yenilik penceresinde notu gören kişi “gördü” sayılır. Yalnızca siz görürsünüz.</p>`;
    } catch (e) { kutu.innerHTML = gorev + `<p class="hata">${kac(e.message || "Liste alınamadı.")}</p>`; }
  }


  // YK Başkanı / yönetim kurulu için onay bekleyenler iş listesinde değil, ayrı düğmede
  const listede = (k) => !benOnaylarim(k);
  // YK Başkanı ve yönetim kurulunun verdiği iş emirleri (Yönetim İş Emri) genel listede değil, YK Saha Takip'te
  const genelde = (k) => !k.gizli;

  function listeCiz() {
    parselUstCiz();
    const bekleyenKayit = kayitlar.filter(benOnaylarim);
    const ou = $("#onay-uyari");
    ou.hidden = !bekleyenKayit.length;
    ou.classList.toggle("secili", filtre === "onay");
    ou.textContent = filtre === "onay" ? "⏳ Onay bekleyenler gösteriliyor · İş listesine dön" : `⏳ ${bekleyenKayit.length} kayıt onayınızı bekliyor`;
    if (filtre === "onay" && !bekleyenKayit.length) filtre = "acik";
    const genel = kayitlar.filter(genelde);
    const acik = genel.filter((k) => k.durum !== "tamam" && listede(k)).length;
    const yapilan = genel.filter((k) => k.durum === "tamam").length;
    const geciken = genel.filter(gecikti).length;
    // Alt menüdeki Saha Takip düğmesinde yapılmayan iş sayısı
    const sr = $("#saha-rozet");
    sr.textContent = acik > 99 ? "99+" : String(acik);
    sr.hidden = !acik;
    $("#ozet").innerHTML = `
      <button data-filtre="acik" class="ozet-yapilmayan ${filtre === "acik" ? "secili" : ""}"><b>${acik}</b><span>Henüz yapılmayanlar</span></button>
      <button data-filtre="tamam" class="ozet-yapilan ${filtre === "tamam" ? "secili" : ""}"><b>${yapilan}</b><span>Yapılanlar</span></button>`;
    const uyari = $("#gecikme-uyari");
    uyari.hidden = !geciken;
    uyari.textContent = `⚠ ${geciken} iş süresi içinde yapılmadı`;
    $("#gorunurluk").hidden = kapatabilir(); // YK Başkanı, müdür ve şefte açıklama yok (2026-12-16)
    $("#gorunurluk").textContent = "Bildirilen sorunları ve yapılan işleri gruptaki herkes görür.";
    // Müdür ve şef sorun bildirmez, yalnızca "Yapıldı" girer
    $("#yeni-ac").style.display = yeniGirebilir() ? "" : "none";
    if (!$("#ekran-ana").hidden) anaAc(); // ana sayfadaki "onay bekliyor" sayısı güncellensin

    const gorunen = siraya(genel
      .filter((k) => (filtre === "onay" ? benOnaylarim(k) : filtre === "tamam" ? k.durum === "tamam" : k.durum !== "tamam" && listede(k))), filtre);

    htmlKoy($("#liste"), gorunen.length ? gorunen.map(satirHtml).join("") : `<p class="bos">${filtre === "tamam" ? "Henüz yapılan iş yok." : filtre === "onay" ? "Onay bekleyen kayıt yok." : "Henüz yapılmayan iş yok. 👍"}</p>`);
    if (!$("#ekran-yksaha").hidden) ykSahaCiz();
    const ykAcik = kayitlar.filter((k) => k.gizli && k.durum !== "tamam").length;
    // Süresi geçen iş varsa ana ekrandaki Saha Takip tuşu ve Yönetim Kurulu içindeki YK Saha Takip tuşu (ve onu açan Yönetim Kurulu tuşu)
    // kırmızı yanıp söner; iş yapılana ya da süresi uzatılana kadar sürer (2026-12-06, kullanıcı isteği)
    const gecikmeGorur = kapatabilir() || kayitOnaylar();
    sahaGeciken = gecikmeGorur ? kayitlar.filter((k) => genelde(k) && gecikti(k)).length : 0;
    ykGeciken = gecikmeGorur ? kayitlar.filter((k) => k.gizli && gecikti(k)).length : 0;
    const sahaKutu = $("#ana-kutular [data-ac=saha]"), ykSahaKutu = $("#yksaha-ac"), ykAnaKutu = $(YK), mYkSaha = $("#ana-kutular [data-ac=myksaha]");
    // YK Saha Takip: yalnız süresi geçen iş emri varsa, yapılana ya da tarihi değiştirilene kadar yanıp söner (2026-12-12, kullanıcı kararı)
    const ykYanar = ykYanarSay = ykGeciken;
    for (const [el, n] of [[sahaKutu, sahaGeciken], [ykSahaKutu, ykYanar], [mYkSaha, ykYanar], [ykAnaKutu, ykYanar + misGeciken.length]]) if (el) { if (n) rozetYanar.add(el); else rozetYanar.delete(el); }
    kutuYanipSon();
    $("#yksaha-sayi").textContent = ykGeciken ? `⚠ ${ykGeciken} iş süresi içinde yapılmadı` : "";
    if (mYkSaha) mYkSaha.querySelector("small").textContent = $("#yksaha-sayi").textContent;
    // Alt menüdeki Yönetim Kurulu düğmesinde yapılmayan iş emri sayısı
    const rozet = $("#yk-rozet");
    rozet.textContent = ykAcik > 99 ? "99+" : String(ykAcik);
    rozet.hidden = !ykAcik;
  }

  // Saha Takip ve YK Saha Takip: yeniden eskiye. Yapılanlar yapılma zamanına, yapılmayanlar açılma zamanına göre.
  const siraya = (liste, f) => liste.sort((a, b) => f === "tamam"
    ? b.kapanis_at.localeCompare(a.kapanis_at) : b.created_at.localeCompare(a.created_at));

  const satirHtml = (k, sade) => `
      <button class="satir ${gecikti(k) ? "gecikti" : ""}" data-id="${k.id}">
        ${(k.foto_sonra_url || k.foto_once_url) ? `<img src="${kac(k.foto_sonra_url || k.foto_once_url)}" alt="" loading="lazy">` : `<span class="bos-foto">📝</span>`}
        <span>
          <span class="satir-ust">
            ${sade === true ? "" : `<span>${kac(k.no)}</span>`}
            ${onayBekliyor(k) ? `<span class="rozet bekliyor">⏳ Onay bekliyor</span>` : `<span class="rozet ${DURUM_ROZET[k.durum]}">${DURUM[k.durum]}</span>`}
            ${sade === true ? "" : yonetimIsiRozeti(k)}
            ${sureYazisi(k)}
          </span>
          <span class="satir-yer" style="display:block">${kac(k.yer)}</span>
          <span class="satir-sorun">${kac(k.sorun)}</span>
          ${k.yanit && k.durum !== "tamam" ? `<span class="satir-cevap">💬 ${kac(k.yanit)}</span>` : ""}
          ${k.temsilci_cevaplari?.length && (k.benim || k.temsilcisiyim) ? `<span class="satir-cevap">💬 Temsilci ${kac(k.temsilci_cevaplari.at(-1).ad)}: ${kac(k.temsilci_cevaplari.at(-1).metin)}</span>` : ""}
          ${k.gizli && k.cevaplar?.length ? `<span class="satir-cevap yk-cevap-kirmizi"><span class="cevap-verildi">✅ CEVAP VERİLDİ${k.cevaplar.length > 1 ? ` (${k.cevaplar.length})` : ""}${cevapOkunmadi(k) ? " · YENİ" : ""}</span>💬 ${kac(k.cevaplar.at(-1).ad)}: ${kac(k.cevaplar.at(-1).metin)}${cevapGorulmeOzet(k)}</span>` : ""}
          ${gorulmeGorur() && !yonetici() && k.durum !== "tamam" ? `<span class="satir-gorulme">👁 ${gorulmeSatiri(k)}</span>` : ""}
        </span>
      </button>`;

  // ---------- YK Saha Takip ----------
  let ykFiltre = "acik";
  function ykSahaAc() {
    if (!programGorur()) return;
    if (location.hash !== "#yk-saha") history.replaceState(history.state, "", "#yk-saha");
    goster("yksaha");
    ykSahaCiz();
    if (birlesikIs()) progYukle();
  }
  // ---------- İş Emri: iş emirleri (kayitlar) ile planlı işler (is_programi) tek listede; kayıtlar ayrı tablolarda kalır ----------
  let progHazir = false, progHata = "";
  async function progYukle() {
    try {
      progVeri = (await api("program_liste")).kayitlar || []; progHazir = true; progHata = ""; ykSahaCiz();
      const v = !vurguGitti && $("#yk-liste .ip-vurgu"); if (v) { vurguGitti = true; setTimeout(() => v.scrollIntoView({ behavior: "smooth", block: "center" }), 150); }
    } catch (e) { progHata = e.message; ykSahaCiz(); }
  }
  // Planlı işin kartı ve ayrıntısı iş emrininkiyle aynıdır; tür ayrımı gösterilmez (2026-12-30, YK Başkanı isteği)
  const planSure = (x) => { const d = ipDurum(x), s = ipSinif(x); return !d ? "" : s === "gec" ? `<span class="sure gecikmis">⚠ ${-ipFark(ipSon(x), bugun())} gün gecikti</span>`
    : d === "bugün son gün" ? `<span class="sure son-gun">⏰ Bugün son gün</span>` : `<span class="sure">⏰ ${ipFark(ipSon(x), bugun())} gün kaldı</span>`; };
  const planKart = (x) => `
      <button class="satir ${ipSinif(x) === "gec" ? "gecikti" : ""}${progVurgu.has(x.id) ? " ip-vurgu" : ""}" data-plan="${x.id}">
        <span class="bos-foto">📝</span>
        <span>
          <span class="satir-ust">${isRozet(!!x.yapildi_at)}${planSure(x)}</span>
          <span class="satir-yer" style="display:block">${kac(x.baslik)}</span>
        </span>
      </button>`;
  const isRozet = (bitti) => { const s = bitti ? "tamam" : "acik"; return `<span class="rozet ${DURUM_ROZET[s]}">${DURUM[s]}</span>`; };
  function planDetay(id) {
    const x = progVeri.find((y) => y.id === id); if (!x) return;
    progVurgu.delete(id);
    $("#detay").innerHTML = `
      <div class="detay-ust"><button class="geri" data-geri-yksaha><span class="geri-ok" aria-hidden="true">←</span> Geri</button>${x.yapildi_at ? isRozet(true) : ""}</div>
      <h1>${kac(x.baslik)}</h1>
      <dl class="alanlar">
        <dt>Bildiren</dt><dd>${kac(x.ekleyen || "—")}</dd>
        <dt>Bildirim</dt><dd>${tarihSaat(x.created_at)}</dd>
        <dt>Tarih</dt><dd>${kac(ipAralik(x))} ${planSure(x)}</dd>
        ${x.yapildi_at ? `<dt>Yapan</dt><dd>${kac(x.yapan || "—")}</dd><dt>Yapıldı</dt><dd>${tarihSaat(x.yapildi_at)}</dd>` : ""}
      </dl>
      ${x.yapildi_at ? `<button type="button" class="ikincil" id="plan-geri-al" style="width:100%">↩ “Yapıldı”yı geri al</button>` : `
      <div class="islem">
        <h2>📅 Tarihi değiştir</h2>
        <div class="ip-duz" style="border:0;margin:0;padding:0">
          <label>Başlangıç<input type="date" id="plan-bas" value="${x.tarih || ""}"></label>
          <label>Bitiş<input type="date" id="plan-bit" value="${x.bitis || x.tarih || ""}"></label>
        </div>
      </div>
      <button type="button" class="ana-dugme" id="plan-yapildi" style="margin-top:14px">✔ Yapıldı</button>`}
      ${x.silebilir ? `<div class="islem"><button type="button" class="ikincil tehlike" id="plan-sil" style="width:100%">🗑 Bu kaydı sil</button>
        <small class="ipucu">Yalnızca YK Başkanı görür. Kaydı herkesten kaldırır.</small></div>` : ""}`;
    goster("detay"); window.scrollTo(0, 0);
    const yap = async (d, eylem, veri, yazi, listeye) => {
      d.disabled = true;
      try { await api(eylem, { id, ...veri }); mesaj(yazi); if (listeye) return ykSahaAc(); progVeri = (await api("program_liste")).kayitlar || []; if (!$("#ekran-detay").hidden) planDetay(id); }
      catch (err) { mesaj(err.message); d.disabled = false; }
    };
    $("#plan-yapildi")?.addEventListener("click", (e) => yap(e.target, "program_yapildi", { geri: false }, "Yapıldı olarak işaretlendi. Yönetim, müdür ve şefe bildirildi.", true));
    $("#plan-geri-al")?.addEventListener("click", (e) => { if (confirm("“Yapıldı” işareti geri alınsın mı? İş yeniden açık işlere döner.")) yap(e.target, "program_yapildi", { geri: true }, "Geri alındı.", true); });
    $("#plan-sil")?.addEventListener("click", (e) => { if (confirm(`“${x.baslik}” herkesten silinsin mi? Geri alınamaz.`)) yap(e.target, "program_sil", {}, "Kayıt silindi.", true); });
    for (const s of ["#plan-bas", "#plan-bit"]) $(s)?.addEventListener("change", (e) => {
      let bas = $("#plan-bas").value, bit = $("#plan-bit").value;
      if (s === "#plan-bas") { if (!bas) bit = ""; else if (!bit || bit < bas) bit = bas; } else { if (!bas) bas = bit; if (!bit || bit < bas) bit = bas; }
      yap(e.target, "program_tarih", { tarih: bas || null, bitis: bit || null }, "Tarih değiştirildi.");
    });
  }
  function ykIsleriCiz() {
    const emir = kayitlar.filter((k) => k.gizli).map((k) => { const bitti = k.durum === "tamam", gec = !bitti && !!gecikti(k);
      return { bitti, gec, son: k.son_tarih?.slice(0, 10) || "9999", an: bitti ? k.kapanis_at : k.created_at, html: () => satirHtml(k, true) }; });
    const plan = progVeri.map((x) => ({ bitti: !!x.yapildi_at, gec: ipSinif(x) === "gec", vurgu: progVurgu.has(x.id), son: x.tarih ? ipSon(x) : "9999", an: x.yapildi_at || x.created_at, html: () => planKart(x) }));
    const hepsi = [...emir, ...plan], say = (f) => hepsi.filter(f).length;
    const SUZ = { acik: (x) => !x.bitti, gec: (x) => x.gec, tamam: (x) => x.bitti };
    $("#yk-ozet").classList.add("uclu");
    $("#yk-ozet").innerHTML = [["acik", "ozet-yapilmayan", "Yapılacaklar"], ["gec", "ozet-geciken", "Gecikenler"], ["tamam", "ozet-yapilan", "Yapılanlar"]]
      .map(([k, s, ad]) => `<button data-yk-filtre="${k}" class="${s} ${ykFiltre === k ? "secili" : ""}"><b>${say(SUZ[k])}</b><span>${ad}</span></button>`).join("");
    $("#yk-gecikme").hidden = true;
    $("#yk-aciklama").hidden = true;
    $("#yk-plan-liste").hidden = !hepsi.length;
    $("#yk-yeni").hidden = !yonetimIsiGirebilir();
    // Açık işler: bildirimi gelen, geciken, sonra son günü yakın olan; yapılanlar en yeniden eskiye
    const l = hepsi.filter(SUZ[ykFiltre]).sort((a, b) => ykFiltre === "tamam" ? String(b.an).localeCompare(String(a.an))
      : (!!b.vurgu - !!a.vurgu) || (b.gec - a.gec) || a.son.localeCompare(b.son) || String(b.an).localeCompare(String(a.an)));
    htmlKoy($("#yk-liste"), (l.length ? l.map((x) => x.html()).join("")
        : progHazir ? `<p class="bos">${ykFiltre === "tamam" ? "Henüz yapılan iş yok." : ykFiltre === "gec" ? "Geciken iş yok. 👍" : "Yapılacak iş yok. 👍"}</p>` : "")
      + (progHata ? `<p class="hata">İşlerin bir kısmı açılamadı: ${kac(progHata)}</p>` : progHazir ? "" : `<p class="bos">Yükleniyor…</p>`));
  }
  function ykSahaCiz() {
    if (birlesikIs()) return ykIsleriCiz();
    const yk = kayitlar.filter((k) => k.gizli);
    const acik = yk.filter((k) => k.durum !== "tamam").length;
    const geciken = yk.filter(gecikti).length;
    $("#yk-ozet").innerHTML = `
      <button data-yk-filtre="acik" class="ozet-yapilmayan ${ykFiltre === "acik" ? "secili" : ""}"><b>${acik}</b><span>Henüz yapılmayanlar</span></button>
      <button data-yk-filtre="tamam" class="ozet-yapilan ${ykFiltre === "tamam" ? "secili" : ""}"><b>${yk.length - acik}</b><span>Yapılanlar</span></button>`;
    $("#yk-gecikme").hidden = !geciken;
    $("#yk-gecikme").textContent = `⚠ ${geciken} iş süresi içinde yapılmadı`;
    $("#yk-yeni").hidden = !yonetimIsiGirebilir();
    const gorunen = siraya(yk.filter((k) => (ykFiltre === "tamam" ? k.durum === "tamam" : k.durum !== "tamam")), ykFiltre);
    htmlKoy($("#yk-liste"), gorunen.length ? gorunen.map(satirHtml).join("")
      : `<p class="bos">${ykFiltre === "tamam" ? "Henüz yapılan iş emri yok." : "Yapılmayan iş emri yok. 👍"}</p>`);
  }
  $("#ekran-yksaha").addEventListener("click", (e) => {
    if (e.target.closest("#yk-plan-liste")) { progListe = true; goster("program"); ipListeCiz(); return window.scrollTo(0, 0); }
    const f = e.target.closest("[data-yk-filtre]");
    if (f) { ykFiltre = f.dataset.ykFiltre; return ykSahaCiz(); }
    if (e.target.closest("#yk-gecikme")) { ykFiltre = "acik"; return ykSahaCiz(); }
    const s = e.target.closest(".satir"); if (s) s.dataset.plan ? planDetay(Number(s.dataset.plan)) : detayGoster(Number(s.dataset.id));
  });
  $("#yksaha-ac").addEventListener("click", () => { ykFiltre = "acik"; history.pushState({ yk: 1 }, "", "#yk-saha"); ykSahaAc(); });

  const fotoKutu = (url, yazi, bos, etiket = yazi) => `<figure>${url
    ? `<a href="${kac(url)}" target="_blank" rel="noopener"><img src="${kac(url)}" alt="${yazi}"></a>`
    : `<div class="foto-bos">${bos}</div>`}<figcaption>${etiket || "&nbsp;"}</figcaption></figure>`;

  function detayGoster(id) {
    const k = kayitlar.find((x) => x.id === id);
    if (!k) return;
    if (location.hash !== "#kayit-" + id) history.replaceState(null, "", "#kayit-" + id);
    const bekliyor = onayBekliyor(k);
    // YK iş emrini yalnızca müdür ve şef "Yapıldı" yapar; YK Başkanı yalnızca genel işleri kapatabilir
    const kapat = kapatabilir() && k.durum !== "tamam" && !bekliyor && !(k.gizli && !["mudur", "sef"].includes(oturum.rol));
    $("#detay").innerHTML = `
      <div class="detay-ust">
        ${k.gizli && programGorur() ? `<button class="geri" data-geri-yksaha><span class="geri-ok" aria-hidden="true">←</span> Geri</button>` : `<button class="geri" data-geri><span class="geri-ok" aria-hidden="true">←</span> İş Listesini Gör</button>`}
        ${k.durum === "tamam" ? `<span class="rozet ${DURUM_ROZET[k.durum]}">${DURUM[k.durum]}</span>` : ""}
      </div>
      ${benOnaylarim(k) ? `
      <div class="onay-kutu">
        <h2>⏳ Bu kayıt onayınızı bekliyor</h2>
        ${k.temsilci_id ? `<p style="margin:0 0 6px">Parsel temsilcisi olarak <b>${kac(k.bildiren)}</b> ortağımızın kaydı size düştü.</p>` : ""}
        <p style="margin:0 0 10px">Onaylarsanız ${k.temsilci_id ? "genel Saha Takip'e" : "iş listesine"} düşer ve herkes görür. ${k.temsilci_id ? "Onaylamazsanız silinir, ortağa bildirilir." : "Reddederseniz silinir."}</p>
        <div class="dugmeler">
          <button type="button" class="ikincil tehlike" id="kayit-reddet">${k.temsilci_id ? "✖ Onaylamıyorum" : "✖ Reddet"}</button>
          <button type="button" class="ana-dugme" id="kayit-onayla">✔ Onayla</button>
        </div>
        ${k.temsilci_id ? `
        <form id="ret-form" hidden>
          <label>Ortağa cevabınız (isteğe bağlı)
            <textarea name="metin" rows="3" maxlength="1000" placeholder="Neden reddettiğinizi yazabilirsiniz"></textarea>
          </label>
          <div class="dugmeler">
            <button type="button" class="ikincil" id="ret-vazgec">Vazgeç</button>
            <button type="submit" class="ana-dugme tehlike-dolu">✖ Reddet ve Ortağa Bildir</button>
          </div>
          <small class="ipucu">Kayıt silinir; ortağa ret bildirimi gider. Cevap yazdıysanız bildirimde görünür.</small>
        </form>` : ""}
      </div>` : bekliyor && k.temsilci_id ? `<p class="onay-kutu">⏳ Kaydınız parsel temsilcinizin${parsel?.temsilci ? ` (<b>${kac(parsel.temsilci.ad)}</b>)` : ""} onayını bekliyor. Onaylarsa genel Saha Takip'e düşer ve herkes görür.</p>`
        : bekliyor ? `<p class="onay-kutu">⏳ Kaydınız yönetimin onayını bekliyor. Onaylanınca iş listesine düşer ve herkes görür.</p>` : ""}
      ${k.gizli ? `<p class="gizli-not">🔒 İş emri: yalnızca YK Başkanı, yönetim kurulu, muhasebe, müdür ve şef görür.</p>` : ""}
      <h1>${kac(k.yer)}</h1>
      <p style="margin:0 0 6px">${kac(k.sorun)}</p>
      <div class="fotolar">
        ${fotoKutu(k.foto_once_url, "Sorun", "Fotoğraf yok")}
        ${fotoKutu(k.foto_sonra_url, "Yapıldı", k.durum === "tamam" ? "Fotoğraf eklenmedi" : "Henüz yapılmadı",
          k.durum === "tamam" && k.foto_sonra_url ? "Yapıldı" : "")}
      </div>
      <dl class="alanlar">
        <dt>Kayıt no</dt><dd>${kac(k.no)}</dd>
        <dt>Bildiren</dt><dd>${kac(k.bildiren)}</dd>
        <dt>Bildirim</dt><dd>${tarihSaat(k.created_at)}</dd>
        ${k.yanit ? `<dt>Cevap</dt><dd>💬 ${kac(k.yanit)}<br><small>${kac(k.yanit_veren || "")} · ${tarihSaat(k.yanit_at)}</small></dd>` : ""}
        ${gorulmeGorur() && !yonetici() ? gorulmeAlanlari(k) : ""}
        ${k.son_tarih && k.baslangic ? `<dt>Tarih</dt><dd>${kac(ipAralik({ tarih: k.baslangic, bitis: k.son_tarih }))} ${sureYazisi(k)}</dd>` : k.son_tarih ? `<dt>Son gün</dt><dd>${new Date(k.son_tarih + "T00:00:00").toLocaleDateString("tr-TR")} ${sureYazisi(k)}</dd>` : ""}
        ${oturum?.rol === "baskan" && k.durum !== "tamam" && !onayBekliyor(k) ? `<dt>${gecikti(k) ? "⚠ Zamanında yapılmadı" : "Yapılma tarihi"}</dt><dd>
          <label class="son-tarih-degis">📅 Yapılma tarihini değiştir <input type="date" id="son-tarih-degis" min="${new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Istanbul" })}" value="${k.son_tarih && !gecikti(k) ? k.son_tarih : ""}"></label></dd>` : ""}
        ${k.durum === "tamam" ? `
        <dt>Yapan</dt><dd>${kac(k.kapatan || "—")}</dd>
        <dt>Yapıldı</dt><dd>${tarihSaat(k.kapanis_at)}</dd>
        ${k.sonuc ? `<dt class="yapildi-not">Not</dt><dd class="yapildi-not">${kac(k.sonuc)}</dd>` : ""}` : ""}
      </dl>
      ${yonetici() ? `
      <button type="button" class="goren-dugme" id="yapildi-goren-ac">👁 Bu işi kimler gördü?</button>
      <div id="yapildi-goren" class="yapildi-goren" hidden></div>` : ""}
      ${k.gizli ? `
      <div class="islem yk-cevaplar">
        <h2>💬 Cevaplar</h2>
        ${(k.cevaplar || []).length ? k.cevaplar.map((c, i) => `
        <div class="yk-cevap"><span class="cevap-verildi">✅ CEVAP VERİLDİ</span><p>${kac(c.metin)}</p><small>${kac(c.ad)} · ${tarihSaat(c.at)}</small>${cevapGorulmeHtml(k, i + 1)}</div>`).join("")
          : `<p class="ipucu" style="margin:0">Henüz cevap yazılmadı.</p>`}
        ${kayitOnaylar() ? `
        <button type="button" class="ana-dugme" id="yk-cevap-ac">💬 Cevap Ver</button>
        <form id="yk-cevap-form" hidden>
          <textarea name="metin" rows="3" maxlength="1000" required placeholder="Cevabınızı yazın"></textarea>
          <button type="submit" class="ana-dugme">Gönder</button>
          <small class="ipucu">Yönetim Kurulu bölümündeki herkes (YK Başkanı, yönetim kurulu, muhasebe, müdür, şef) görür ve bildirim alır.</small>
        </form>` : ""}
      </div>` : ""}
      ${k.temsilci_id && (k.temsilcisiyim || (k.temsilci_cevaplari?.length && (k.benim || yonetici()))) ? `
      <div class="islem yk-cevaplar">
        <h2>💬 Parsel temsilcisinin cevabı</h2>
        ${(k.temsilci_cevaplari || []).length ? k.temsilci_cevaplari.map((c) => `
        <div class="yk-cevap"><p>${kac(c.metin)}</p><small>${kac(c.ad)} · ${tarihSaat(c.at)}</small></div>`).join("")
          : `<p class="ipucu" style="margin:0">Henüz cevap yazılmadı.</p>`}
        ${k.temsilcisiyim ? `
        <button type="button" class="ana-dugme" id="tm-cevap-ac">💬 Cevap Ver</button>
        <form id="tm-cevap-form" hidden>
          <textarea name="metin" rows="3" maxlength="1000" required placeholder="Ortağa cevabınızı yazın"></textarea>
          <button type="submit" class="ana-dugme">Gönder</button>
          <small class="ipucu">Cevabınız kaydı yazan ortağa bildirim olarak gider.</small>
        </form>` : ""}
      </div>` : ""}
      ${kapat ? `
      <form class="islem" id="kapat-form">
        <h2>Sorunu giderdiniz mi?</h2>
        <div class="foto-alan">
          <img id="sonra-onizleme" alt="" hidden>
          <label class="foto-dugme"><input id="sonra-foto" type="file" accept="image/*" capture="environment" hidden><span id="sonra-yazi">📷 Yapılan işin fotoğrafını çek</span></label>
          <small class="ipucu">Fotoğraf isteğe bağlıdır; fotoğrafsız da "Yapıldı" girebilirsiniz.</small>
          <label class="foto-dugme galeri-dugme"><input id="sonra-galeri" type="file" accept="image/*" hidden><span>🖼️ Galeriden Fotoğraf Yükle</span></label>
        </div>
        <label>Not (isteğe bağlı)
          <textarea name="sonuc" rows="2" maxlength="2000" placeholder="Örn. Batarya değiştirildi"></textarea>
        </label>
        <button class="ana-dugme" type="submit">✔ Yapıldı</button>
      </form>` : ""}
      ${kayitOnaylar() && k.durum !== "tamam" && !bekliyor ? `${k.gizli ? "" /* YK iş emrinde cevap yazılmaz: emri zaten yönetim verdi */ : `
      <div class="islem">
        <h2>Cevap yaz</h2>
        <textarea id="cevap-metin" rows="3" maxlength="1000" placeholder="Cevabınızı yazın"></textarea>
        <button type="button" class="ana-dugme" id="cevap-gonder" disabled>💬 Cevabı gönder</button>
        <small class="ipucu">Cevabınız iş "Yapıldı" olmadan herkese bildirilir.</small>
      </div>`}
` : ""}
      ${yonetici() ? `
      <div class="islem">
        <button type="button" class="ikincil tehlike" id="kayit-sil" style="width:100%">🗑 Bu kaydı sil</button>
        <small class="ipucu">Yalnızca YK Başkanı görür. Uygun olmayan kaydı fotoğraflarıyla birlikte herkesten kaldırır.</small>
      </div>` : ""}`;
    goster("detay");
    yenilikIsaretle((y) => y.kayit?.id === k.id);
    cevapOkundu(k); // açıldı: listede artık yanıp sönmez (bu ekranda okunmamışlar yanıp sönmeye devam eder)
    if (kapat) kapatBagla(k);
    if (k.durum === "tamam") yapildiGorduGonder([k.id]);
    $("#yapildi-goren-ac")?.addEventListener("click", () => yapildiGorenGoster(k));
    // Müdür ve şef kaydı açınca YK Başkanı görsün (ilk açış saklanır)
    if (["mudur", "sef", "yonetim", "muhasebe"].includes(oturum.rol) && k.durum !== "tamam" && !gorulduGonderilen.has(k.id)) {
      gorulduGonderilen.add(k.id);
      api("goruldu", { id: k.id }).catch(() => gorulduGonderilen.delete(k.id));
    }
    $("#yk-cevap-ac")?.addEventListener("click", (e) => {
      e.target.hidden = true; $("#yk-cevap-form").hidden = false; $("#yk-cevap-form textarea").focus();
    });
    $("#yk-cevap-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const d = e.target.querySelector("button[type=submit]"), metin = e.target.metin.value.trim();
      if (!metin) return;
      d.disabled = true; d.textContent = "Gönderiliyor…";
      try {
        Object.assign(k, await api("yk_cevap", { id: k.id, metin }));
        cevapOkundu(k);
        listeCiz(); detayGoster(k.id);
        mesaj("Cevap gönderildi. Yönetim Kurulu bölümündekilere bildirildi.");
      } catch (err) { mesaj(err.message); d.disabled = false; d.textContent = "Gönder"; }
    });
    $("#tm-cevap-ac")?.addEventListener("click", (e) => {
      e.target.hidden = true; $("#tm-cevap-form").hidden = false; $("#tm-cevap-form textarea").focus();
    });
    $("#tm-cevap-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const d = e.target.querySelector("button[type=submit]"), metin = e.target.metin.value.trim();
      if (!metin) return;
      d.disabled = true; d.textContent = "Gönderiliyor…";
      try {
        Object.assign(k, await api("temsilci_cevap", { id: k.id, metin }));
        detayGoster(k.id);
        mesaj("Cevabınız ortağa gönderildi.");
      } catch (err) { mesaj(err.message); d.disabled = false; d.textContent = "Gönder"; }
    });
    $("#cevap-metin")?.addEventListener("input", (e) => { $("#cevap-gonder").disabled = !e.target.value.trim(); });
    $("#cevap-gonder")?.addEventListener("click", async (e) => {
      const metin = $("#cevap-metin").value.trim();
      if (!metin) return;
      e.target.disabled = true; e.target.textContent = "Gönderiliyor…";
      try {
        Object.assign(k, await api("cevap_ver", { id: k.id, metin }));
        listeCiz(); detayGoster(k.id);
        mesaj("Cevap gönderildi. Gruptaki herkes görecek.");
      } catch (err) { mesaj(err.message); e.target.disabled = false; e.target.textContent = "💬 Cevabı gönder"; }
    });
    // YK Başkanı Saha Takip'teki işin yapılma tarihini değiştirir (2026-12-12, kullanıcı isteği); gecikme kalkar
    $("#son-tarih-degis")?.addEventListener("change", async (e) => {
      const i = e.target; if (!i.value) return;
      i.disabled = true;
      try {
        const r = await api("son_tarih_degistir", { id: k.id, tarih: i.value }); if (k.baslangic > r.son_tarih) k.baslangic = r.son_tarih;
        k.son_tarih = r.son_tarih;
        listeCiz(); detayGoster(k.id);
        mesaj(`Yapılma tarihi ${new Date(r.son_tarih + "T00:00:00").toLocaleDateString("tr-TR")} olarak değiştirildi.`);
      } catch (err) { mesaj(err.message); i.disabled = false; }
    });
    $("#sure-sec")?.addEventListener("click", async (e) => {
      const b = e.target.closest("[data-gun]"); if (!b) return;
      b.disabled = true;
      try {
        const r = await api("sure_degistir", { id: k.id, gun: Number(b.dataset.gun) });
        k.son_tarih = r.son_tarih;
        listeCiz(); detayGoster(k.id);
        mesaj(`Yapılma süresi ${b.dataset.gun} gün olarak ayarlandı.`);
      } catch (err) { mesaj(err.message); b.disabled = false; }
    });
    $("#vars-sure")?.addEventListener("click", async (e) => {
      const gun = prompt("Yeni işler kaç günde yapılsın? (1 ile 60 arası)", varsSure ?? "");
      if (!gun) return;
      e.target.disabled = true;
      try {
        await api("varsayilan_sure", { gun: Number(gun) });
        varsSure = Number(gun);
        detayGoster(k.id);
        mesaj(`Yeni işlerin süresi ${gun} gün olarak ayarlandı.`);
      } catch (err) { mesaj(err.message); e.target.disabled = false; }
    });
    $("#kayit-onayla")?.addEventListener("click", async (e) => {
      e.target.disabled = true; e.target.textContent = "Onaylanıyor…";
      try {
        await api("kayit_onayla", { id: k.id });
        await yenile();
        if (!kayitlar.some(onayBekliyor)) filtre = "acik";
        detayGoster(k.id);
        mesaj("Onaylandı. İş listesine düştü, herkese bildirildi.");
      } catch (err) { mesaj(err.message); e.target.disabled = false; e.target.textContent = "✔ Onayla"; }
    });
    const reddet = async (d, metin) => {
      d.disabled = true;
      try {
        await api("kayit_reddet", { id: k.id, metin });
        kayitlar = kayitlar.filter((x) => x.id !== k.id);
        history.replaceState(null, "", location.pathname);
        goster("liste"); listeCiz();
        mesaj(k.temsilci_id ? "Kayıt reddedildi. Ortağa bildirim gönderildi." : "Kayıt reddedildi ve silindi.");
      } catch (err) { mesaj(err.message); d.disabled = false; }
    };
    $("#kayit-reddet")?.addEventListener("click", (e) => {
      // Parsel temsilcisi: reddederken ortağa isteğe bağlı cevap yazar
      if ($("#ret-form")) {
        $("#ret-form").hidden = false; e.target.closest(".dugmeler").hidden = true;
        return $("#ret-form textarea").focus();
      }
      if (confirm(`"${k.yer}" kaydı reddedilip silinsin mi?`)) reddet(e.target);
    });
    $("#ret-vazgec")?.addEventListener("click", () => {
      $("#ret-form").hidden = true; $("#kayit-reddet").closest(".dugmeler").hidden = false;
    });
    $("#ret-form")?.addEventListener("submit", (e) => {
      e.preventDefault();
      reddet(e.target.querySelector("button[type=submit]"), e.target.metin.value.trim());
    });
    $("#kayit-sil")?.addEventListener("click", async (e) => {
      if (!confirm(`${k.no} numaralı "${k.yer}" kaydı herkesten silinsin mi? Geri alınamaz.`)) return;
      e.target.disabled = true;
      try {
        await api("kayit_sil", { id: k.id });
        kayitlar = kayitlar.filter((x) => x.id !== k.id);
        // YK iş emri silinince YK Saha Takip listesine dönülür (2026-12-24, YK Başkanı isteği)
        if (k.gizli && programGorur()) ykSahaAc();
        else { history.replaceState(null, "", location.pathname); goster("liste"); listeCiz(); }
        mesaj("Kayıt silindi.");
      } catch (err) { mesaj(err.message); e.target.disabled = false; }
    });
  }

  function kapatBagla(k) {
    const form = $("#kapat-form");
    const foto = fotoSecici($("#sonra-foto"), $("#sonra-onizleme"), $("#sonra-yazi"), $("#sonra-galeri"));
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const d = form.querySelector("button[type=submit]");
      d.disabled = true; d.textContent = "Gönderiliyor…";
      try {
        // Fotoğraf isteğe bağlı: bazı işlerin fotoğrafı olmaz
        const yol = foto.al() ? await fotoYukle(foto.al()) : null;
        await api("kapat", { id: k.id, foto: yol, sonuc: new FormData(form).get("sonuc"), ad: oturum.ad });
        form.remove();
        await yenile();
        detayGoster(k.id);
        mesaj("Yapıldı olarak gönderildi. Gruptaki herkes görecek.");
      } catch (err) { mesaj(err.message); d.disabled = false; d.textContent = "✔ Yapıldı"; }
    });
  }

  // ---------- Bildirimler ----------
  const bildirimDestek = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

  // Uygulama açılınca bildirim çubuğundaki Sporkent bildirimlerini ve simgedeki sayıyı temizle
  async function bildirimleriTemizle() {
    try { await navigator.clearAppBadge?.(); } catch {}
    if (!("serviceWorker" in navigator)) return;
    try {
      const kayit = await navigator.serviceWorker.ready;
      for (const b of await kayit.getNotifications()) b.close();
      // Android sayıyı bildirimlerden alır; kapatmayı bildirimi gösteren servis çalışanı da yapsın
      (navigator.serviceWorker.controller || kayit.active)?.postMessage({ tip: "temizle" });
    } catch {}
  }

  // İzin durumunu sunucuya bildir (yalnızca değişince): YK Başkanı kimin bildirim alamadığını görür
  function izinBildir(izin) {
    if (sakla.al("sk_izin") === izin) return;
    api("izin_bildir", { izin }).then(() => sakla.koy("sk_izin", izin)).catch(() => {});
  }

  // Bu telefonda bildirim açık mı. iPhone izni bazen "reddedildi" bildirdiği hâlde abonelik duruyor:
  // iPhone'da kayıtlı bir abonelik varsa da açık sayılır (kimse yanlışlıkla dışarıda kalmasın)
  async function bildirimAbonelik() {
    try { return (await (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription()) || null; } catch { return null; }
  }
  let izinOnay = false; // düğmeye dokununca telefon "izin verildi" dedi
  async function bildirimAcik() {
    if (!bildirimDestek()) return false;
    if (Notification.permission === "granted" || izinOnay) return true;
    return iosCihaz && !!(await bildirimAbonelik());
  }
  // Bildirimler açılmadan uygulama kullanılamaz. Ana ekrana eklenmemişse zaten kurulum ekranı çıkar; süren devriye bölünmez.
  // Bildirimi hiç desteklemeyen (eski) telefon kilitlenmez: kişinin açma imkânı yok, uygulamayı bildirimsiz kullanır.
  async function bildirimKilidi() {
    const k = $("#bildirim-kilit"), acik = kurulumGerekli() || !bildirimDestek() || izSuruyor() || (await bildirimAcik());
    k.hidden = acik;
    document.body.classList.toggle("kilitli", !acik);
    for (const e of document.body.children) if (e !== k && e.tagName !== "SCRIPT") e.inert = !acik;
    if (!acik) kilitCiz();
    return !acik;
  }
  // Düğmeye dokunulduğu hâlde telefon izin penceresini göstermediyse (Android'de daha önce kapatılan ya da
  // "sessiz bildirim" ayarı açık telefonda soru hiç çıkmaz, izin "sorulmadı" görünür) ayardan açma adımları gösterilir.
  let izinSorulmadi = false;
  // Android'de izin üç yerde: tarayıcının site ayarı, tarayıcı uygulaması, Sporkent uygulaması. "denied" çoğunlukla ilkinden gelir;
  // telefonun ayarı açık olsa da program kilitli kalır (2026-12-16, müdürün telefonu)
  function androidBildirimAdimlari() {
    const t = tarayici(), samsung = t.ad !== "Chrome", engelli = Notification.permission === "denied";
    const site = `<p class="kilit-yol">${t.ad} ayarı</p><ol><li><b>${t.ad}</b> uygulamasını açın (Sporkent'i değil).</li><li>${samsung ? "<b>☰</b> › <b>Ayarlar</b> › <b>Siteler ve indirmeler</b> › <b>Site izinleri</b> › <b>Bildirimler</b>'e girin." : "Sağ üstte <b>⋮</b> › <b>Ayarlar</b> › <b>Site ayarları</b> › <b>Bildirimler</b>'e girin."}</li><li>En üstteki <b>Bildirimler</b> açık olsun.</li><li>Listede <b>${kac(location.hostname)}</b> adresine dokunup <b>İzin ver</b>'i seçin.</li><li>Sporkent'i tamamen kapatıp yeniden açın.</li></ol>`;
    const telefon = `<p class="kilit-yol">Telefon ayarı</p><ol><li>Telefonun <b>Ayarlar</b>'ını açın › <b>Uygulamalar</b>.</li><li><b>${t.ad}</b> › <b>Bildirimler</b>: açın.</li><li><b>Sporkent</b> › <b>Bildirimler</b>: açın.</li><li>Sporkent'i tamamen kapatıp yeniden açın.</li></ol>`;
    return (engelli ? site : telefon) + `<details class="kilit-diger"><summary>Bu yol olmadıysa</summary>${engelli ? telefon : site}</details><p class="kilit-bilgi">Bilgi: ${t.ad} ${t.surum} · izin: ${kac(Notification.permission)}</p>`;
  }
  function kilitCiz() {
    const d = $("#kilit-dugme"), m = $("#kilit-metin");
    if (Notification.permission === "denied" || izinSorulmadi) {
      d.textContent = "🔄 Açtım, kontrol et";
      const neden = Notification.permission === "denied" ? "Bildirim izni kapatılmış." : "Telefonunuz izin sorusunu göstermedi.";
      m.innerHTML = `<p>${neden} ${iosCihaz ? "Telefonun ayarlarından açın:" : "Şu adımlarla açın:"}</p>` + (iosCihaz
        ? `<ol><li>Telefonun <b>Ayarlar</b>'ını açın.</li><li><b>Bildirimler</b>'e dokunun.</li><li>Listeden <b>SPORKENT ASİSTAN</b>'ı (ya da Sporkent'i) bulun.</li><li><b>Bildirimlere İzin Ver</b>'i açın.</li><li>Uygulamayı kapatıp yeniden açın.</li></ol>`
        : androidBildirimAdimlari());
    } else {
      d.textContent = "🔔 Bildirimleri Aç";
      m.innerHTML = `<p>Duyurular ve haberler size bildirimle ulaşır. Aşağıdaki düğmeye dokunun, çıkan soruya <b>“İzin Ver”</b> deyin.</p>`;
    }
  }
  $("#kilit-dugme").addEventListener("click", async () => {
    const h = $("#kilit-hata"); h.hidden = true;
    // İzin sorusu yalnızca dokunma anında çıkar: öncesinde bekleme olmamalı
    let izin; try { izin = await Notification.requestPermission(); } catch { izin = Notification.permission; }
    if (izin === "granted") izinOnay = true;
    else izinSorulmadi = true; // soru çıkmadı ya da reddedildi: bundan sonra ayardan açma adımları görünür
    if (await bildirimKilidi()) {
      h.textContent = "Bildirimler hâlâ kapalı. Yukarıdaki adımları yapın, Sporkent'i tamamen kapatıp yeniden açın."; h.hidden = false;
      if (oturum?.anahtar) izinBildir(Notification.permission);
    } else { if (oturum?.anahtar) bildirimAc(true); yenilikKontrol(true); }
  });
  // Ayarlardan dönünce kilit kendiliğinden kalkar / izin kapatıldıysa yeniden gelir
  document.addEventListener("visibilitychange", () => { if (!document.hidden) bildirimKilidi(); });
  for (const olay of ["pageshow", "focus"]) window.addEventListener(olay, () => bildirimKilidi());
  try { navigator.permissions?.query({ name: "notifications" }).then((x) => { x.onchange = () => { if (x.state !== "granted") izinOnay = false; bildirimKilidi(); }; }).catch(() => {}); } catch {}

  // Açılışta: bildirim açıksa sunucuya yeniden kaydol (kayıt silinmişse kendiliğinden düzelir), kapalıysa YK Başkanına bildir
  async function bildirimKutusu() {
    if (!oturum?.vapid) return;
    if (!bildirimDestek()) return izinBildir("desteklenmiyor");
    if (await bildirimAcik()) {
      // Bildirim servisi eski kaydı reddedince sunucu onu siler; telefon ise aynı kaydı tutmaya devam eder.
      // Sunucuda bu telefonun kaydı yoksa telefondakini bırakıp yepyeni kayıt alınır.
      const { abone } = await api("abone_var").catch(() => ({ abone: true }));
      if (!abone) { try { await (await bildirimAbonelik())?.unsubscribe(); } catch {} }
      return bildirimAc(true);
    }
    izinBildir(Notification.permission);
  }

  function base64Bayt(s) {
    const p = "=".repeat((4 - (s.length % 4)) % 4);
    const b = atob((s + p).replace(/-/g, "+").replace(/_/g, "/"));
    return Uint8Array.from(b, (c) => c.charCodeAt(0));
  }

  async function bildirimAc(sessiz) {
    try {
      // Sessiz çağrıda izin SORULMAZ: iPhone dokunma dışındaki soruyu reddedebiliyor
      const izin = !sessiz && Notification.permission !== "granted" ? await Notification.requestPermission() : izinOnay ? "granted" : Notification.permission;
      const kayit = await navigator.serviceWorker.ready;
      let abonelik = await kayit.pushManager.getSubscription();
      if (izin !== "granted" && !(iosCihaz && abonelik)) {
        izinBildir(izin);
        if (!sessiz) mesaj("Bildirim izni verilmedi. Telefon ayarlarından açabilirsiniz.");
        return;
      }
      if (!abonelik) abonelik = await kayit.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: base64Bayt(oturum.vapid) });
      await api("abone_ol", { abonelik: abonelik.toJSON() });
      sakla.koy("sk_abone", oturum.rol); sakla.koy("sk_izin", "granted");
      if (!sessiz) mesaj("Bildirimler açıldı.");
    } catch (e) { if (!sessiz) mesaj("Bildirim açılamadı: " + e.message); }
  }


  // ---------- Bildirim ayar rehberi (2026-12-01) ----------
  // İzin açık olsa da iPhone bildirimi birkaç saniyede kaldırır, sesi kapalı olabilir. Bunlar telefonun kendi ayarında:
  // herkese bir kez gösterilir, ana ekrandaki tuşu kaldırıldı (2026-12-01, kullanıcı isteği). Deneme bildirimiyle sınanır.
  function rehberCiz() {
    const ios = `
      <p class="rehber-giris">Telefonunuzda <b>bir kez</b> şu ayarı yapın; bildirimler <b>sesli</b> gelsin ve siz bakana kadar <b>ekranda kalsın</b>.</p>
      <ol class="rehber-adim">
        <li>Telefonun <b>⚙️ Ayarlar</b>'ını açın, <b>Bildirimler</b>'e dokunun.</li>
        <li>Aşağıdaki listeden <b>SPORKENT ASİSTAN</b>'ı bulup dokunun.</li>
        <li><b>Bildirimlere İzin Ver</b> <span class="rehber-acik">açık</span> olsun.</li>
        <li><b>Kilit Ekranı</b>, <b>Bildirim Merkezi</b> ve <b>Afişler</b>'in üçü de <b>işaretli</b> olsun.</li>
        <li><b>Afiş Stili</b>'ne dokunun, <b>Kalıcı</b>'yı seçin. <small>(Bildirim siz dokunana kadar ekranda durur.)</small></li>
        <li><b>Sesler</b> <span class="rehber-acik">açık</span> olsun.</li>
        <li><b>Önizlemeleri Göster</b>: <b>Her Zaman</b> olsun.</li>
      </ol>
      <details class="rehber-ek"><summary>Hâlâ ses gelmiyorsa</summary><ul>
        <li>Telefonun yanındaki <b>sessiz düğmesi</b> kapalı olsun (turuncu görünmesin).</li>
        <li>Ekranın sağ üstünden aşağı çekin; <b>🌙 Odak / Rahatsız Etme</b> açıksa kapatın.</li>
        <li><b>Ayarlar › Bildirimler › Zamanlanmış Özet</b> açıksa listede Sporkent olmasın.</li>
      </ul></details>`;
    const android = `
      <p class="rehber-giris">Telefonunuzda <b>bir kez</b> şu ayarı yapın; bildirimler <b>sesli</b> ve <b>ekranın üstünde</b> görünsün.</p>
      <ol class="rehber-adim">
        <li>Ana ekrandaki <b>Sporkent</b> simgesine <b>uzun basın</b>, <b>ⓘ Uygulama bilgisi</b>'ne dokunun.</li>
        <li><b>Bildirimler</b>'e dokunun; <b>Bildirimlere izin ver</b> <span class="rehber-acik">açık</span> olsun.</li>
        <li>Bildirim türü olarak <b>Uyarı / Sesli</b>'yi seçin (<b>Sessiz</b> değil).</li>
        <li><b>Açılır pencere olarak göster</b> ve <b>Kilit ekranında göster</b> <span class="rehber-acik">açık</span> olsun.</li>
        <li>Uygulama bilgisine geri dönün, <b>Pil</b>'e dokunun, <b>Kısıtlanmamış</b>'ı seçin. <small>(Telefon uyurken de bildirim gelir.)</small></li>
      </ol>
      <details class="rehber-ek"><summary>Hâlâ ses gelmiyorsa</summary><ul>
        <li>Telefon <b>sessiz / titreşim</b> modunda olmasın.</li>
        <li>Ekranın üstünden aşağı çekin; <b>Rahatsız etmeyin</b> açıksa kapatın.</li>
        <li>Chrome'da <b>⋮ › Ayarlar › Site ayarları › Bildirimler</b>: “Daha sessiz mesajlaşma” kapalı olsun.</li>
      </ul></details>`;
    const pc = `<p class="rehber-giris">Bilgisayarda bildirimler tarayıcının ve Windows'un bildirim ayarlarından açılır. <b>Odaklanma yardımı / Rahatsız etmeyin</b> kapalı olsun.</p>`;
    $("#rehber-ic").innerHTML = (iosCihaz ? ios : androidCihaz ? android : pc)
      + `<p class="rehber-sinama">Ayarı yaptıktan sonra aşağıdaki tuşla <b>deneyin</b>: telefonu kilitleyin, 10 saniye içinde sesli bildirim gelmeli.</p>`;
    $("#rehber-durum").hidden = true;
    $("#rehber-deneme").disabled = false;
    $("#rehber-deneme").textContent = "📳 Deneme bildirimi gönder";
  }
  function rehberGoster() { rehberCiz(); $("#bildirim-rehber").hidden = false; $(".rehber-kutu").scrollTop = 0; }
  // Açılışta bir kez (Sonra denirse ertesi gün yeniden); başka pencere açıkken araya girmez
  function rehberKontrol() {
    if (hizmetEngelli) return;
    if (sakla.al("sk_rehber") || Date.now() < (sakla.al("sk_rehber_sonra") || 0)) return;
    if (masaustu || !bildirimDestek() || !onayli() || kurulumGerekli() || document.hidden) return;
    if ($("#ekran-ana").hidden || !$("#yenilik").hidden || mesgul()) return;
    rehberGoster();
  }
  $("#rehber-tamam").addEventListener("click", () => { sakla.koy("sk_rehber", 1); $("#bildirim-rehber").hidden = true; });
  $("#rehber-sonra").addEventListener("click", () => { sakla.koy("sk_rehber_sonra", Date.now() + 864e5); $("#bildirim-rehber").hidden = true; });
  $("#rehber-deneme").addEventListener("click", async () => {
    const d = $("#rehber-deneme"), m = $("#rehber-durum");
    d.disabled = true; d.textContent = "⏳ Gönderiliyor…";
    m.hidden = false; m.className = "rehber-durum";
    m.innerHTML = "<b>Şimdi telefonu kilitleyin</b> (yan tuşa basın). 10 saniye içinde deneme bildirimi gelecek.";
    try {
      if (!(await bildirimAcik())) throw new Error("kapali");
      await bildirimAc(true); // sunucudaki kayıt eksikse yenilensin
      const { gonderildi } = await api("deneme_bildirim");
      if (!gonderildi) throw new Error("kayit");
      m.className = "rehber-durum iyi";
      m.innerHTML = "✔ Deneme bildirimi gönderildi. <b>Ses geldi ve bildirim ekranda kaldıysa</b> ayarlarınız doğru. Gelmediyse yukarıdaki adımları kontrol edin.";
    } catch (e) {
      m.className = "rehber-durum kotu";
      m.innerHTML = e.message === "kapali" || e.message === "kayit"
        ? "✖ Bu telefonda bildirimler kapalı görünüyor. Yukarıdaki adımlarla açın, sonra uygulamayı kapatıp yeniden açın."
        : "✖ Deneme gönderilemedi: " + kac(e.message);
    }
    d.disabled = false; d.textContent = "📳 Yeniden dene";
  });


  // ---------- Duyuru yapay zekası (2026-12-02) ----------
  // ✨ Metni düzelt: Gemini taslağı Sporkent üslubuyla düzeltir (sunucu). 🎨 Görsel yap: sunucu sahneyi tarif eder,
  // telefon ücretsiz görsel servisinden resmi alır, başlığı ve tarih/saati programın kendisi yazar (Türkçe harfler bozulmasın).
  const YZ_RESIM = "https://image.pollinations.ai/prompt/";
  const yzBekle = (ms) => new Promise((r) => setTimeout(r, ms));
  async function yzTikla(kutu, t) {
    const f = t.closest("form"), d = f.querySelector("[data-yz-durum]"), geri = f.querySelector("[data-yz=geri]");
    const durum = (m, tur = "") => { d.hidden = !m; d.className = "yz-durum " + tur; d.innerHTML = m || ""; };
    if (t.dataset.yz === "geri") { f.metin.value = f._yzEski ?? f.metin.value; geri.hidden = true; durum(""); return; }
    const metin = f.metin.value.trim();
    if (!metin) { durum("Önce kısaca ne duyurmak istediğinizi yazın. Örn: <i>çarşamba 15:00 havuz partisi var herkesi bekliyoruz</i>", "kotu"); f.metin.focus(); return; }
    const tuslar = f.querySelectorAll(".yz-tus"); for (const x of tuslar) x.disabled = true;
    try {
      if (t.dataset.yz === "duzelt") {
        durum("✨ Metin düzeltiliyor…");
        const v = await api("duyuru_yz", { is: "duzelt", metin });
        f._yzEski = f.metin.value; f.metin.value = v.metin; geri.hidden = false;
        f.metin.dispatchEvent(new Event("input", { bubbles: true }));
        durum((v.uyari ? `⚠️ <b>Uyarı:</b> ${kac(v.uyari)}<br>` : "") + "✔ Metin düzeltildi. <b>**</b> arasındaki yerler duyuruda <b>koyu</b> görünür. Okuyun, isterseniz değiştirin. Beğenmezseniz <b>↩ Eski metne dön</b>.", v.uyari ? "uyari" : "iyi");
      } else {
        durum("🎨 Görsel hazırlanıyor… (yarım dakika kadar sürebilir)");
        const v = await api("duyuru_yz", { is: "gorsel", metin });
        const resim = await yzResimAl(v.sahne, durum);
        durum("🖌️ Yazılar ekleniyor…");
        const blob = await duyuruGorseliCiz(resim, v.baslik, v.alt);
        const dosya = new File([blob], "duyuru-gorseli.jpg", { type: "image/jpeg" });
        for (const i of f.querySelectorAll("[data-paylasim-dosya]")) i.value = "";
        f._yzDosya = dosya;
        const o = f.querySelector("[data-paylasim-onizleme]"), y = f.querySelector("[data-paylasim-secilen]");
        if (f._yzAdres) URL.revokeObjectURL(f._yzAdres);
        f._yzAdres = URL.createObjectURL(blob);
        o.innerHTML = `<small>Paylaşılacak görsel (yapay zeka):</small><img src="${f._yzAdres}" alt="Yapay zekanın hazırladığı görsel"><button type="button" class="kucuk-dugme tehlike onizleme-kaldir" data-dosya-kaldir>✖ Kaldır</button>`; o.hidden = false;
        y.textContent = "Seçilen: yapay zeka görseli"; y.classList.remove("hata"); y.hidden = false;
        durum("✔ Görsel hazır. Beğenmezseniz <b>🎨 Görsel yap</b>'a yeniden dokunun, başka bir görsel gelir. Kendi fotoğrafınızı seçerseniz o kullanılır.", "iyi");
      }
    } catch (e) { durum("✖ " + kac(e.message), "kotu"); }
    for (const x of tuslar) x.disabled = false;
  }

  // Telefondaki Claude / Gemini uygulamasına köprü (2026-12-02): program uygulamaya bağlanamaz; Sporkent kurallarıyla
  // hazır istek panoya kopyalanır ve uygulama açılır. Kişi yapıştırır, çıkan metni ya da görseli geri getirir.
  const YZ_DIS_KURAL = `Sen kurumsal iletişim ve halkla ilişkiler konusunda uzmansın. Sporkent İşletme Kooperatifi'nin halkla ilişkiler birimini yönetiyorsun.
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
- Yalnızca duyuru metnini yaz; uyarın varsa metinden önce ayrıca belirt.`;
  const YZ_DIS_GORSEL = `Aşağıdaki duyuru için kare (1:1) bir duyuru görseli çiz.
- Ege kıyısında, havuzlu, yeşillikler içinde bir yazlık site havası; aydınlık, neşeli, gerçekçi.
- Sağ üst köşede küçük, yarı saydam "Sporkent" logosu filigranı için boş alan bırak (logoyu sonradan ben ekleyeceğim).
- Görselin alt kısmında okunaklı, büyük harflerle iki satır yazı olsun: üstte duyurunun konusu kısa başlık (ör. "Havuz Partisi"), altında taslaktaki gün, tarih, saat ve yer bilgisi aynen.
- Türkçe harfleri (ş, ğ, ı, ç, ö, ü, İ) doğru yaz. Taslakta olmayan bilgi yazma. Başka yazı, logo ya da filigran ekleme.`;
  function panoyaYaz(t) {
    try { navigator.clipboard?.writeText(t).catch(() => yedekKopya(t)); } catch { yedekKopya(t); }
    function yedekKopya(x) { try { const a = document.createElement("textarea"); a.value = x; a.style.position = "fixed"; a.style.opacity = "0"; document.body.append(a); a.select(); document.execCommand("copy"); a.remove(); } catch {} }
  }
  function yzDisaAc(e, a) {
    const f = a.closest("form"), d = f.querySelector("[data-yz-durum]"), metin = f.metin.value.trim();
    const durum = (m, tur = "") => { d.hidden = false; d.className = "yz-durum " + tur; d.innerHTML = m; };
    if (!metin) { e.preventDefault(); durum("Önce kısaca ne duyurmak istediğinizi yazın, sonra tuşa basın.", "kotu"); f.metin.focus(); return; }
    const tur = a.dataset.yzDis, istek = `${tur === "gorsel" ? YZ_DIS_GORSEL : YZ_DIS_KURAL}\n\nTaslak:\n${metin}`;
    panoyaYaz(istek); // dokunma anında kopyalanır; bağlantı ardından uygulamayı açar
    if (tur === "claude") a.href = "https://claude.ai/new?q=" + encodeURIComponent(istek);
    const ad = tur === "claude" ? "Claude" : "Gemini";
    durum(tur === "gorsel"
      ? `📋 İstek kopyalandı, <b>Gemini</b> açılıyor. Yazı kutusuna <b>uzun basıp Yapıştır</b> deyin ve gönderin. Çıkan görseli <b>telefona kaydedin</b>, buraya dönüp <b>🖼️ Galeri</b>'den seçin.`
      : `📋 İstek kopyalandı, <b>${ad}</b> açılıyor. ${tur === "claude" ? "İstek kutuda hazır değilse yazı kutusuna" : "Yazı kutusuna"} <b>uzun basıp Yapıştır</b> deyin ve gönderin. Çıkan metni <b>kopyalayın</b>, buraya dönüp duyuru kutusuna yapıştırın.`, "iyi");
  }
  // Ücretsiz servis yoğunken bekletir ("45 sn'de bir görsel"): en fazla 3 deneme, kalan süre gösterilir
  async function yzResimAl(sahne, durum) {
    for (let deneme = 1; deneme <= 3; deneme++) {
      const ab = new AbortController(), zaman = setTimeout(() => ab.abort(), 90000);
      let r = null;
      try { r = await fetch(`${YZ_RESIM}${encodeURIComponent(sahne)}?width=1080&height=1080&nologo=true&seed=${Math.floor(Math.random() * 1e6)}`, { signal: ab.signal }); }
      catch { r = null; } finally { clearTimeout(zaman); }
      if (r?.ok && /^image\//.test(r.headers.get("content-type") || "")) {
        const blob = await r.blob();
        return await new Promise((ok, hata) => { const im = new Image(); im.onload = () => ok(im); im.onerror = () => hata(new Error("Görsel açılamadı.")); im.src = URL.createObjectURL(blob); });
      }
      if (deneme === 3) break;
      let sn = Number(r?.headers.get("retry-after")) || 0;
      if (!sn && r) { const j = await r.json().catch(() => null); sn = Number(String(j?.error?.message || "").match(/(\d+)\s*s/)?.[1]) || 0; }
      sn = Math.min(Math.max(sn, 8), 50);
      for (let k = sn; k > 0; k--) { durum(`⏳ Ücretsiz görsel servisi yoğun. ${k} saniye sonra yeniden denenecek…`); await yzBekle(1000); }
      durum("🎨 Görsel yeniden isteniyor…");
    }
    throw new Error("Görsel servisi şu an yanıt vermiyor. Biraz sonra tekrar deneyin ya da kendi fotoğrafınızı ekleyin.");
  }
  // 1080×1080: resim tam kaplar; altta koyu bant üstünde başlık ve tarih/saat, sol üstte Sporkent logosu
  async function duyuruGorseliCiz(im, baslik, alt) {
    const W = 1080, c = document.createElement("canvas"); c.width = c.height = W;
    const x = c.getContext("2d");
    // %8 yakınlaştırıp üstten hizalanır: servisin sağ alttaki filigranı kenardan dışarıda kalır
    const o = Math.max(W / im.naturalWidth, W / im.naturalHeight) * 1.08, iw = im.naturalWidth * o, ih = im.naturalHeight * o;
    x.drawImage(im, (W - iw) / 2, 0, iw, ih);
    const g = x.createLinearGradient(0, 600, 0, W);
    g.addColorStop(0, "rgba(8,28,58,0)"); g.addColorStop(0.35, "rgba(8,28,58,.82)"); g.addColorStop(1, "rgba(8,28,58,.95)");
    x.fillStyle = g; x.fillRect(0, 600, W, W - 600);
    const yazi = '"Segoe UI", -apple-system, Roboto, Arial, sans-serif';
    const sigdir = (t, boy, kalin, enFazla) => { let b = boy; do { x.font = `${kalin} ${b}px ${yazi}`; b -= 4; } while (x.measureText(t).width > enFazla && b > 30); };
    // Başlık en fazla iki satır
    const kelimeler = String(baslik || "").trim().split(/\s+/).filter(Boolean);
    let satirlar = [kelimeler.join(" ")];
    x.font = `800 104px ${yazi}`;
    if (kelimeler.length > 1 && x.measureText(satirlar[0]).width > 980) {
      let enIyi = 1, fark = Infinity;
      for (let i = 1; i < kelimeler.length; i++) { const a = kelimeler.slice(0, i).join(" "), b2 = kelimeler.slice(i).join(" "), f = Math.abs(x.measureText(a).width - x.measureText(b2).width); if (f < fark) { fark = f; enIyi = i; } }
      satirlar = [kelimeler.slice(0, enIyi).join(" "), kelimeler.slice(enIyi).join(" ")];
    }
    x.textAlign = "center"; x.textBaseline = "alphabetic"; x.shadowColor = "rgba(0,0,0,.45)"; x.shadowBlur = 12;
    const enUzun = satirlar.reduce((a, b) => (b.length > a.length ? b : a), "");
    sigdir(enUzun, 104, 800, 980);
    const boy = parseInt(x.font.match(/(\d+)px/)[1], 10);
    let y = alt ? 960 - (satirlar.length - 1) * boy * 1.05 - 40 : 1000 - (satirlar.length - 1) * boy * 1.05;
    x.fillStyle = "#ffffff";
    for (const s of satirlar) { x.fillText(s, W / 2, y); y += boy * 1.05; }
    if (alt) { sigdir(alt, 54, 700, 1000); x.fillStyle = "#ffd54f"; x.fillText(alt, W / 2, 1010); }
    x.shadowBlur = 0;
    // Sağ üstte Sporkent Yönetim Kurulu logosu filigran olarak (2026-12-02, kullanıcı isteği)
    try {
      const logo = await new Promise((ok, hata) => { const l = new Image(); l.onload = () => ok(l); l.onerror = hata; l.src = "logo-yk.png"; });
      const lw = 230, lh = logo.naturalHeight * (lw / logo.naturalWidth), lx = W - lw - 26, ly = 22;
      x.save(); x.globalAlpha = 0.55; x.fillStyle = "#ffffff"; x.beginPath(); x.ellipse(lx + lw / 2, ly + lh / 2, lw / 2 + 6, lh / 2 + 6, 0, 0, Math.PI * 2); x.fill();
      x.globalAlpha = 0.9; x.drawImage(logo, lx, ly, lw, lh); x.restore();
    } catch {}
    return await new Promise((ok) => c.toBlob(ok, "image/jpeg", 0.9));
  }

  // ---------- Giriş / onay bekleme / çıkış ----------
  function cikisYap() {
    try { caches.delete("sk-resim").catch(() => {}); } catch {} // girişi silinen telefonda resim kopyası kalmaz
    oturum = null; sakla.sil("sk_oturum"); sakla.sil("sk_abone"); sakla.sil("sk_gorulen"); sakla.sil("sk_ortak_tel"); sunucuYenilik = []; duyurulan.clear(); $("#yenilik").hidden = true; sakla.sil("sk_parsel"); parsel = null;
    kayitlar = []; bekleyenSayisi = 0; clearInterval(bekleZamani); girisEkrani(); goster("giris");
  }

  // Kodu girdikten sonra YK Başkanı onaylayana kadar bu ekran görünür; onaylanınca kendiliğinden açılır.
  let bekleZamani = null;
  // Ana sözleşme md. 22: hizmeti durdurulan ortak ve yakını yalnız bu ekranı görür; engel kalkınca "Tekrar dene" uygulamayı açar
  // İstisna: ortağın kendisi (yakını değil) borcunu görüp ödeyebilsin diye Hesap Özeti tuşu çıkar
  function engelEkrani(metin, hesap) {
    if (hizmetEngelli) return; // arka plandaki istekler Hesap Özeti ekranındaki ortağı geri atmasın
    hizmetEngelli = true;
    document.querySelectorAll(".perde").forEach((p) => { p.hidden = true; });
    goster("engel");
    $("#engel-metin").textContent = metin;
    $("#engel-hesap").hidden = !hesap;
    document.body.classList.add("hizmet-engelli");
  }
  $("#engel-hesap")?.addEventListener("click", () => muavinAc());
  $("#engel-tekrar")?.addEventListener("click", () => location.reload());
  function bekleEkrani() {
    goster("bekle");
    $("#bekle-ad").textContent = oturum.ad;
    $("#bekle-rol").textContent = oturum.unvan || ROL_ADI[oturum.rol] || "";
    // Ortağın ve yakınının başvurusu parsel temsilcisine (temsilci yoksa YK Başkanına), diğerleri YK Başkanına gider
    const yakin = oturum.rol === "uye" && /No'lu (Ortak$|Ortağın Yakını)/.test(oturum.unvan || "");
    $("#bekle-not").hidden = !yakin;
    $("#bekle-metin").textContent = yakin
      ? "Parsel temsilciniz onay verdikten sonra uygulama bu telefonda kendiliğinden açılır."
      : "Kaydınız YK Başkanına iletildi. Onaylandığında bu ekran kendiliğinden açılır.";
    if (!yakin) $("#bekle-temsilci").innerHTML = "";
    $("#bekle-metin").hidden = false;
    $("#bekle-baslik").textContent = "Onay bekleniyor"; $("#bekle-sms").hidden = true; $("#ekran-bekle").classList.remove("sms-bekle");
    if (oturum.sms) smsBekleCiz(oturum.sms);
    bildirimKutusu();
    clearInterval(bekleZamani);
    bekleZamani = setInterval(durumKontrol, 10000);
    if (yakin) durumKontrol(); // temsilci bilgisi hemen gelsin
  }
  // Onay bekleyen yakına parsel temsilcisinin kartı (resim, ad, telefon, Ara / WhatsApp / Mesaj)
  function bekleTemsilciCiz(t) {
    // Temsilci yoksa tek parça not; altında yalnızca müdür ve muhasebenin telefonları
    // Ortak yakınının başvurusu (bilgileri eşleşse de) her zaman parsel temsilcisinin onayına gider
    const yakinim = /Yakını/.test(oturum?.unvan || "");
    $("#bekle-not").innerHTML = yakinim
      ? (t ? `📨 Başvurunuz ortağın <b>parsel temsilcisine</b> iletildi. Temsilci onaylamadan uygulama açılmaz.<br><b>Lütfen parsel temsilciniz ile görüşün.</b>`
          : `📨 Başvurunuz <b>Kooperatif yönetimine</b> iletildi (bu ortağın parselinde temsilci belirlenmemiş). Onaylanmadan uygulama açılmaz.`)
      : t
      ? `⚠️ Girilen bilgiler kooperatifteki bilgilerle eşleşmiyor.<br><b>Lütfen parsel temsilciniz ile görüşün.</b>`
      : `⚠️ Girilen bilgiler kooperatifteki bilgilerle eşleşmiyor. Bu ortağın bulunduğu parselde <b>PARSEL TEMSİLCİSİ</b> belirlenmemiş. Bu nedenle <b>Kooperatif yönetimiyle görüşün.</b>`;
    $("#bekle-metin").textContent = "Parsel temsilciniz onay verdikten sonra uygulama bu telefonda kendiliğinden açılır.";
    $("#bekle-metin").hidden = !t;
    $("#bekle-temsilci").innerHTML = t ? temsilciKart(t)
      : `<a class="iletisim-satir" href="tel:+905413253019"><span class="iletisim-ikon ara">📞</span><span><small>Müdür</small><b>0541 325 30 19</b><em>Aramak için dokunun</em></span></a>
        <a class="iletisim-satir" href="tel:+905413253021"><span class="iletisim-ikon ara">📞</span><span><small>Muhasebe</small><b>0541 325 30 21</b><em>Aramak için dokunun</em></span></a>`;
  }

  async function durumKontrol() {
    if (!oturum?.anahtar) return clearInterval(bekleZamani);
    try {
      const r = await api("durum");
      if (r.durum === "bekliyor" && r.sms) { oturum.sms_baskan = r.sms_baskan || undefined; oturum.kisisel = r.kisisel || undefined; if (r.sms !== oturum.sms || $("#bekle-sms").hidden) smsBekleCiz(r.sms); }
      else if (r.durum === "bekliyor" && /No'lu (Ortak$|Ortağın Yakını)/.test(r.unvan || "")) bekleTemsilciCiz(r.temsilci);
      if (r.durum === "onayli") {
        clearInterval(bekleZamani);
        Object.assign(oturum, { durum: "onayli", rol: r.rol });
        sakla.koy("sk_oturum", oturum);
        await basla();
        mesaj("Gruba kabul edildiniz.");
      }
    } catch {}
  }

  // ---------- Giriş ekranı: ana ekrana ekleme, ortak kaydı, görevli girişi ----------
  const ua = navigator.userAgent;
  const iosCihaz = /iphone|ipad|ipod/i.test(ua) || (/macintosh/i.test(ua) && navigator.maxTouchPoints > 1);
  const androidCihaz = /android/i.test(ua);
  const anaEkranda = () => window.matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
  // WhatsApp, Instagram, Facebook gibi uygulamaların içindeki tarayıcı ana ekrana ekleyemez
  const uygulamaIci = /FBAN|FBAV|Instagram|WhatsApp|Line\/|; wv\)|GSA\//i.test(ua);
  let kurulumIstegi = null;
  window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); kurulumIstegi = e; });
  window.addEventListener("appinstalled", () => kurAdim(`✅ <b>Eklendi.</b> Şimdi bu sayfayı kapatın ve ana ekrandaki <b>Sporkent</b> simgesine dokunun.`));

  // Telefonda ana ekrana eklenmemiş (tarayıcıda açılmış) uygulama kullanılamaz: ortak, görevli, YK Başkanı herkes için
  // Bilgisayarda (telefon ya da tablet değil) yalnızca YK Başkanı ve muhasebe, YK Başkanının verdiği kendilerine özel linkle kullanır
  const masaustu = !(iosCihaz || androidCihaz);
  const BILGISAYAR_ADI = { baskan: "YK Başkanı", muhasebe: "Muhasebe", tgbaskan: "TG Başkanı" };
  const bilgisayarRol = () => masaustu ? sakla.al("sk_bilgisayar_rol") : null;
  const kurulumGerekli = () => masaustu ? !bilgisayarRol() : !anaEkranda();
  // Link: …/?bilgisayar=pc-xxxx-xxxx-xxxx → anahtar saklanır, sunucuda doğrulanır, adres çubuğundan silinir
  const pcLinki = location.search.match(/[?&]bilgisayar=([\w-]{6,60})/);
  if (pcLinki && masaustu) {
    sakla.koy("sk_bilgisayar", pcLinki[1]);
    history.replaceState(null, "", location.pathname + location.hash);
  }
  async function bilgisayarDogrula() {
    const anahtar = sakla.al("sk_bilgisayar");
    if (!masaustu || !anahtar) return;
    try {
      const { rol } = await api("bilgisayar_kontrol", { pc: anahtar });
      if (sakla.al("sk_bilgisayar_rol") !== rol) { sakla.koy("sk_bilgisayar_rol", rol); sakla.koy("sk_tg", 1); location.reload(); }
    } catch (e) {
      // Link yenilendiyse ya da geçersizse bilgisayar izni kalkar
      if (/geçersiz|yenilenmiş/.test(e?.message || "")) { sakla.sil("sk_bilgisayar"); sakla.sil("sk_bilgisayar_rol"); if (oturum) cikisYap(); else location.reload(); mesaj(e.message); }
    }
  }

  // Linkten gelen seçim (…?giris=ortak / ?giris=tg, eski TG linki …?tg=1).
  // iPhone ana ekran uygulaması Safari'nin hafızasını görmez; orada seçim ekranı çıkar.
  if (/[?&](tg|giris=tg)/.test(location.search)) sakla.koy("sk_tg", 1);
  // YK Başkanının özel daveti (?bd=KOD): ortak kaydı açılır, SMS kodu talebi yalnız YK Başkanına gider (2026-12-06)
  let davetliForm = false, davetliElle = false;
  const DAVET_GOREV_ADI = { davetli: "Davetli", restoran: "Restoran Yetkilisi", animator: "Animatör" }; // özel davetle (ortak olmayan) kayıt formu
  const bdLinki = location.search.match(/[?&]bd=([A-Za-z0-9]{8})(?![A-Za-z0-9])/);
  if (bdLinki) { sakla.koy("sk_baskan_davet", bdLinki[1].toUpperCase()); sakla.koy("sk_tg", 0); sakla.koy("sk_yakin", 0); sakla.koy("sk_ortak_linki", 1); }
  // Davetin görevi (?davet=restoran / animator / davetli): ana ekrandan açılan uygulama da bunu bilir (manifest-davet-*.json)
  const davetLinki = location.search.match(/[?&]davet=(davetli|restoran|animator)(?![A-Za-z])/);
  if (davetLinki || bdLinki) { sakla.koy("sk_davet_gorev", davetLinki ? davetLinki[1] : "davetli"); sakla.koy("sk_tg", 0); sakla.koy("sk_yakin", 0); sakla.koy("sk_ortak_linki", 1); }
  if (/[?&]giris=ortaklar\b/.test(location.search)) { sakla.sil("sk_tg"); sakla.koy("sk_ortak_linki", 1); sakla.sil("sk_kisisel"); sakla.sil("sk_kisisel_link"); if (!bdLinki && !davetLinki) { sakla.sil("sk_davet_gorev"); sakla.sil("sk_baskan_davet"); } }
  else if (/[?&]giris=ortak\b/.test(location.search)) sakla.koy("sk_tg", 0);
  else if (/[?&](tg|giris=tg)/.test(location.search)) sakla.sil("sk_ortak_linki");
  // 2026-12-14 (YK Başkanı isteği): eski özel davet linkleri (?bd= / ?davet=) de özel davet ekranını açar; ortağım / yakınıyım sorulmaz
  if (bdLinki || davetLinki) { sakla.koy("sk_kisisel", 1); sakla.sil("sk_kisisel_link"); sakla.sil("sk_ortak_linki"); sakla.sil("sk_davet_gorev"); sakla.sil("sk_baskan_davet"); sakla.sil("sk_tg"); }
  // Kişisel link (?k=KOD, 2026-12-14): TG / YK / DK üyesi, animatör, restoran yetkilisi soru görmeden girer.
  // Kod adres çubuğunda kalmasın diye ?kisisel=1 ile değiştirilir; iPhone ana ekran uygulaması da ?kisisel=1 ile açılır (manifest-kisisel.json).
  const kisiselLink = location.search.match(/[?&]k=([A-Za-z0-9]{6,12})(?![A-Za-z0-9])/);
  if (kisiselLink || /[?&]kisisel=1\b/.test(location.search)) {
    if (kisiselLink) { sakla.koy("sk_kisisel_link", kisiselLink[1].toUpperCase()); history.replaceState(history.state, "", location.pathname + "?kisisel=1" + location.hash); }
    sakla.koy("sk_kisisel", 1); sakla.sil("sk_ortak_linki"); sakla.sil("sk_davet_gorev"); sakla.sil("sk_baskan_davet"); sakla.sil("sk_tg");
  }
  let kisiselDenendi = false;
  // iPhone (2026-12-14): Safari'de açılan link ana ekran uygulamasına geçmez. Link açılınca sunucuya not edilir;
  // linksiz açılan ana ekran uygulaması aynı internet bağlantısından açılan daveti bulur (ortağım / yakınıyım sorulmaz).
  if (!oturum?.anahtar && !anaEkranda()) {
    if (kisiselLink) api("davet_acildi", { tur: "kisisel", link: kisiselLink[1] }).catch(() => {});
    else if (/[?&]giris=ortaklar\b/.test(location.search)) api("davet_acildi", { tur: "ortak" }).catch(() => {});
  }
  let davetArandi = false;
  async function davetAra() {
    if (davetArandi) return; davetArandi = true;
    try {
      const r = await api("davet_bul");
      if (oturum?.anahtar || !$("#giris-secim") || $("#giris-secim").hidden) return;
      if (r.tur === "kisisel" && r.link) { sakla.koy("sk_kisisel", 1); sakla.koy("sk_kisisel_link", r.link); girisEkrani(); }
      else if (r.tur === "ortak") { sakla.koy("sk_ortak_linki", 1); girisEkrani(null); }
    } catch { /* seçim ekranı kalır */ }
  }
  // kodla: true = şahsi kodla giriş, false = ortak kaydı, null = önce seçim ekranı
  function girisEkrani(kodla = ({ 1: true, 0: false })[sakla.al("sk_tg")] ?? null) {
    const kurulmali = kurulumGerekli();
    $("#kurulum").hidden = !kurulmali;
    $("#devir-form").hidden = true;
    // Kişisel linkle gelen: yalnız kod kutusu; kod biliniyorsa (Android) kendiliğinden giriş
    const kisisel = !!sakla.al("sk_kisisel") && !bilgisayarRol();
    $("#kisisel-form").hidden = kurulmali || !kisisel;
    if (kisisel) {
      for (const id of ["#giris-secim", "#kayit-form", "#giris-form"]) $(id).hidden = true;
      if (kurulmali && iosCihaz) { $("#kur-dugme").hidden = true; kurAdim(iosAdimlari()); }
      if (kurulmali && !sakla.al("sk_tasindi")) { const km = $("#kurulum .kurulum-metin"); if (km) km.innerHTML = "👑 <b>Özel davetiniz var.</b><br>Telefonunuzda <b>Sporkent simgesi zaten varsa</b> bu sayfayı kapatıp simgeyi açın; davetiniz orada açılır.<br>Simge yoksa önce ana ekrana ekleyin:"; }
      const alt = $("#kurulum .kurulum-alt");
      if (alt && !sakla.al("sk_tasindi")) alt.innerHTML = "Ekledikten sonra bu sayfayı kapatın ve ana ekrandaki <b>Sporkent</b> simgesine dokunun. <b>Sporkent simgesi telefonunuzda zaten varsa</b> eklemeden doğrudan onu açın; özel davetiniz kendiliğinden açılır.";
      // Android: bağlantı kodu linkten gelir, kutu gizli; iPhone ana ekran uygulaması linki görmez, kutu açılır
      const link = sakla.al("sk_kisisel_link");
      if (link) $("#kisisel-kod").value = link;
      $("#kisisel-kutu").hidden = !!link;
      $("#kisisel-geri").hidden = !sakla.al("sk_kisisel_elle");
      return;
    }
    // Eski simgeden geçiş tuşu yalnız linksiz açılan uygulamada (ortak / davet linkinde görünmez)
    $("#sec-devir").hidden = !!sakla.al("sk_ortak_linki") || !!sakla.al("sk_davet_gorev");
    $("#giris-secim").hidden = kurulmali || kodla !== null;
    // Linksiz açılan ana ekran uygulaması: az önce açılan davet ya da ortak linki varsa ona geçer
    if (!$("#giris-secim").hidden && anaEkranda() && !sakla.al("sk_ortak_linki")) davetAra();
    // Ortak linkiyle gelende TG / YK / görevli girişi gösterilmez (onların kendi linki ve kişisel kodu var)
    $("#sec-tg").hidden = true; // 2026-12-14: görevliler özel davet linkiyle girer
    // Ortaklar linkiyle gelende davet seçeneği gerekmez; linksiz açılan (iPhone ana ekran) uygulamada görünür
    $("#sec-davet").hidden = !!sakla.al("sk_ortak_linki") && !sakla.al("sk_baskan_davet") && !sakla.al("sk_davet_gorev");
    $("#kayit-form").hidden = kurulmali || kodla !== false;
    $("#giris-form").hidden = kurulmali || kodla !== true;
    kayitModu(!!sakla.al("sk_yakin"));
    // iPhone'da hiçbir site kendini ana ekrana ekleyemez: tuş yerine adımlar hemen görünsün
    if (kurulmali && iosCihaz) { $("#kur-dugme").hidden = true; kurAdim(iosAdimlari()); }
    if (kurulmali && masaustu) {
      $("#kurulum").innerHTML = `<div class="kurulum-simge"><img src="icons/sk-mavi-192.png" alt="" width="84" height="84"></div>
        <h1>Telefonunuzdan açın</h1>
        <p class="kurulum-metin">Bu otomasyon <b>yalnızca telefondan</b> kullanılabilir. Bilgisayardan yalnızca YK Başkanı, muhasebe ve TG Başkanı, kendilerine gönderilen <b>bilgisayar linkiyle</b> girer.</p>
        <p class="kur-adim">Aşağıdaki bağlantıyı telefonunuzda açın, sonra ana ekranınıza ekleyin:<br><b class="masaustu-link">sporkentisletmekooperatifi.github.io</b></p>`;
    }
    // Bilgisayar linkiyle gelen YK Başkanı / muhasebe: doğrudan kodla giriş, isterse bilgisayara uygulama olarak kurar
    const pc = $("#pc-giris"), pcRol = bilgisayarRol();
    if (pc) {
      pc.hidden = !pcRol;
      if (pcRol) {
        $("#giris-secim").hidden = true; $("#kayit-form").hidden = true; $("#giris-form").hidden = false;
        pc.querySelector("b").textContent = `💻 ${BILGISAYAR_ADI[pcRol]} — bilgisayar girişi`;
        $("#pc-kur").hidden = anaEkranda();
      }
      const geri = $("#kayda-don"); if (geri) geri.hidden = !!pcRol;
    }
  }

  // Kayıt formu iki biçimde: kooperatif ortağı ya da ortağın yakını (eşi, çocuğu, damadı, misafiri…)
  function kayitModu(yakin) {
    $("#kayit-baslik").textContent = yakin ? "Ortak yakını kaydı" : "Ortak kaydı";
    $("#kayit-aciklama").innerHTML = yakin
      ? "Önce kendi adınızı, sonra yakını olduğunuz ortağın adını ve ortaklık numarasını, en son kendi cep telefonunuzu yazın. Başvurunuz ortağın <b>parsel temsilcisine</b> gider; temsilci onaylayınca uygulama açılır."
      : sakla.al("sk_baskan_davet") ? "👑 <b>YK Başkanının özel davetiyle</b> katılıyorsunuz. Bilgilerinizi yazıp “Kayıt ol”a basın; YK Başkanı <b>telefonunuza SMS ile 6 haneli giriş kodu</b> gönderir. Kodu girince uygulama açılır."
      : "Bilgilerinizi yazın. Bilgileriniz kooperatif kayıtlarıyla eşleşirse muhasebe, <b>kooperatifte kayıtlı telefonunuza SMS ile 6 haneli giriş kodu</b> gönderir. Kodu girince uygulama açılır. Muhasebe kodları mesai saatleri içinde gönderir.";
    const bd = sakla.al("sk_baskan_davet");
    if (bd) $("#kayit-form").baskan_davet.value = bd;
    $("#ad-etiket").textContent = yakin ? "Yakını olduğunuz ortağın adı ve soyadı" : "Adınız ve soyadınız";
    $("#yakin-ad-kutu").hidden = !yakin; $("#kayit-form").yakin_ad.required = !!yakin;
    $("#kayit-form").ad_soyad.autocomplete = yakin ? "off" : "name";
    $("#no-etiket").textContent = yakin ? "Ortağın ortaklık numarası" : "Ortaklık numaranız";
    $("#tel-etiket").textContent = yakin ? "Kendi cep telefonunuz" : "Cep telefonunuz";
    $("#kayit-form").ad_soyad.placeholder = yakin ? "Örn. Ahmet Yılmaz (ortağın adı)" : "Örn. Ayşe Yılmaz";
    $("#tel-ipucu").textContent = yakin
      ? "Kendi cep telefonunuzu yazın. Yurt dışı numarası ise başına + koyun (örn. +49 …)."
      : "Kooperatifte kayıtlı cep telefonunuzu yazın. Başka bir numara yazarsanız kaydınız yönetimin onayına gider. Yurt dışı numarası ise başına + koyun (örn. +49 …).";
    davetliForm = !yakin && (!!sakla.al("sk_davet_gorev") || !!sakla.al("sk_baskan_davet") || davetliElle);
    const linkle = !!sakla.al("sk_davet_gorev");
    const fm = $("#kayit-form");
    // Seçim ekranından "Özel Davetle Geldim" diyen (linki görmeyen iPhone uygulaması): mesajdaki kodu yazar
    const elleKod = davetliElle && !yakin && !sakla.al("sk_baskan_davet");
    $("#bd-kutu").hidden = !elleKod; $("#bd-ac").hidden = true; $("#bd-vazgec").hidden = !davetliElle || linkle;
    fm.ortak_no.closest("label").hidden = davetliForm; fm.ortak_no.required = !davetliForm;
    $("#mod-degistir").hidden = davetliForm;
    if (davetliForm) {
      const gorevAdi = DAVET_GOREV_ADI[sakla.al("sk_davet_gorev")];
      $("#kayit-baslik").textContent = "Kayıt";
      $("#kayit-aciklama").innerHTML = `${gorevAdi ? `<span class="davet-gorev">Görevi: <b>${gorevAdi}</b></span>` : ""}Adınızı soyadınızı ve cep telefonunuzu yazın. Giriş kodunu YK Başkanı SMS ile gönderir.`;
      $("#tel-ipucu").textContent = "";
    }
    { const k = $("#kayit-form .kvkk"); if (k) k.hidden = davetliForm;
    }
    $("#mod-degistir").innerHTML = yakin ? "⚠️ <b>Ortağın kendisi misiniz?</b> Bu form ortağın yakını (eşi, çocuğu, misafiri…) içindir. Ortaksanız <b>buraya dokunup</b> “Ortak kaydı” yapın." : "👨‍👩‍👧 Ortağın yakınıysanız (eşi, çocuğu, misafiri…) <b>buraya dokunun</b>";
  }
  $("#kayit-uyari-tamam").addEventListener("click", () => { $("#kayit-uyari").hidden = true; });
  // iPhone'da ana ekran uygulaması linkteki özel daveti göremez: kişi mesajdaki 8 haneli kodu kendisi yazar
  $("#bd-ac").addEventListener("click", () => { davetliElle = true; kayitModu(false); $("#kayit-form").baskan_davet.focus(); });
  $("#bd-vazgec").addEventListener("click", () => { davetliElle = false; sakla.sil("sk_tg"); girisEkrani(null); kayitModu(!!sakla.al("sk_yakin")); window.scrollTo(0, 0); });
  $("#mod-degistir").addEventListener("click", () => { const y = !sakla.al("sk_yakin"); sakla.koy("sk_yakin", y ? 1 : 0); kayitModu(y); window.scrollTo(0, 0); });

  function iosAdimlari() {
    if (uygulamaIci) return `<ol class="ios-adim">
        <li>Bu sayfa WhatsApp gibi bir uygulamanın içinde açıldı. Sağ alttaki <b>pusula 🧭</b> ya da <b>⋯</b> simgesine dokunup <b>“Safari'de Aç”</b>ı seçin.</li>
        <li>Safari'de açılınca buradaki adımlar çıkar.</li></ol>`;
    if (/CriOS/i.test(ua)) return `<p class="kur-not">iPhone'da Chrome ile 3 adım:</p><ol class="ios-adim">
        <li>Sağ üstte, adres çubuğundaki <b>Paylaş</b> <span class="paylas-simge">⬆</span> simgesine dokunun.</li>
        <li>Açılan listede <b>“Ana Ekrana Ekle”</b>ye dokunun.</li>
        <li>Sağ üstteki <b>“Ekle”</b>ye dokunun.</li></ol>`;
    // Diğer tarayıcılarda (Edge, Firefox, Opera, DuckDuckGo, Yandex) menüler başka: Safari'ye yönlendir
    if (/EdgiOS|FxiOS|OPiOS|OPT\/|OPX\/|DuckDuckGo|Ddg\/|YaBrowser/i.test(ua)) return `<p class="kur-not">Bu sayfayı <b>Safari ile açın</b>:</p><ol class="ios-adim">
        <li>Aşağıdaki tuşa basın, bağlantı kopyalanır.</li>
        <li>Telefonunuzdaki <b>Safari</b> 🧭 uygulamasını açın.</li>
        <li>Adres çubuğuna basılı tutup <b>“Yapıştır ve Git”</b>e dokunun. Adımlar orada çıkar.</li></ol>
      <button id="link-kopyala" class="ana-dugme" type="button">🔗 Bağlantıyı kopyala</button>`;
    const ekle = `<li>Listeyi yukarı kaydırıp <b>“Ana Ekrana Ekle”</b>ye dokunun.<br><small>Listede yoksa en alttaki <b>“Eylemleri Düzenle”</b>ye dokunup oradan ekleyin.</small></li>
        <li>Sağ üstteki <b>“Ekle”</b>ye dokunun. Sporkent simgesi ana ekranınıza gelir.</li>`;
    const paylas = `<span class="paylas-simge">⬆</span>`;
    const altOrta = `<li>Ekranın en altında, <b>tam ortadaki</b> ${paylas} <b>Paylaş</b> simgesine dokunun.<br><small>Görünmüyorsa sayfayı biraz aşağı çekin.</small></li>`;
    const ucNokta = `<li>Ekranın en altında, sağdaki <b class="ios-uc">⋯</b> (üç nokta) simgesine dokunun.<br><small>⋯ görünmüyor, ${paylas} Paylaş görünüyorsa ona dokunup 3. adıma geçin.</small></li>
        <li>Açılan menüde <b>“Paylaş”</b>a dokunun.</li>`;
    if (/ipad|macintosh/i.test(ua)) return `<p class="kur-not">iPad'de <b>3 adım:</b></p><ol class="ios-adim">
        <li>Sağ üstteki ${paylas} <b>Paylaş</b> simgesine dokunun.</li>${ekle}</ol>`;
    // Safari'nin yeri iOS 26'da değişti. "iPhone OS" numarası orada donuk (18_x) olduğundan Version/ okunur.
    const safari = +(ua.match(/Version\/(\d+)/)?.[1] || 0);
    if (!safari) return `<p class="kur-not">Ekranınızın en altına bakın:</p>
      <p class="kur-not"><b>⋯ (üç nokta) yoksa:</b></p><ol class="ios-adim">${altOrta}${ekle}</ol>
      <p class="kur-not"><b>⋯ (üç nokta) varsa:</b></p><ol class="ios-adim">${ucNokta}${ekle}</ol>`;
    if (safari < 26) return `<p class="kur-not">iPhone'da ekleme, telefonun kendi menüsünden yapılır. <b>3 adım:</b></p>
      <ol class="ios-adim">${altOrta}${ekle}</ol>
      <div class="ios-ok orta">↓</div>`;
    return `<p class="kur-not">iPhone'da ekleme, telefonun kendi menüsünden yapılır. <b>4 adım:</b></p>
      <ol class="ios-adim">${ucNokta}${ekle}</ol>
      <div class="ios-ok">↘</div>`;
  }
  $("#kur-adim").addEventListener("click", async (e) => {
    if (!e.target.closest("#link-kopyala")) return;
    const adres = location.href.split("#")[0];
    try { await navigator.clipboard.writeText(adres); mesaj("Bağlantı kopyalandı. Şimdi Safari'yi açıp yapıştırın."); }
    catch { prompt("Bağlantıyı seçip kopyalayın:", adres); }
  });
  // Şahsi kodla giriş düğmesi ortaklara gösterilmez: TG / YK üyeleri kendi linkiyle gelir.
  // Link bilgisi kaybolursa (iPhone ana ekran uygulaması), giriş ekranlarında üst banttaki logoya art arda 5 kez dokunulunca açılır.
  let gizliDokunus = 0, gizliZaman = null;
  $(".ust").addEventListener("click", () => {
    if (onayli() || !$("#ekran-giris") || $("#ekran-giris").hidden) return;
    gizliDokunus++; clearTimeout(gizliZaman); gizliZaman = setTimeout(() => (gizliDokunus = 0), 2500);
    if (gizliDokunus >= 5) { gizliDokunus = 0; sakla.koy("sk_tg", 1); girisEkrani(true); window.scrollTo(0, 0); }
  });
  $("#kayda-don").addEventListener("click", () => { sakla.sil("sk_tg"); girisEkrani(null); window.scrollTo(0, 0); });
  $("#sec-ortak").addEventListener("click", () => { sakla.koy("sk_tg", 0); sakla.koy("sk_yakin", 0); girisEkrani(false); window.scrollTo(0, 0); });
  $("#sec-tg").addEventListener("click", () => { sakla.koy("sk_tg", 1); sakla.koy("sk_yakin", 0); girisEkrani(true); window.scrollTo(0, 0); });
  // Eski simgeden geçiş kodu (2026-12-14 adres değişikliği): eski uygulamanın oturumu sunucudan alınıp bu telefona yazılır
  $("#sec-devir").addEventListener("click", () => {
    $("#giris-secim").hidden = true; $("#devir-form").hidden = false; window.scrollTo(0, 0);
    setTimeout(() => $("#devir-kod").focus(), 50);
  });
  $("#devir-geri").addEventListener("click", () => girisEkrani(null));
  // Kişisel link: "Giriş kodu iste" → talep yalnız YK Başkanına gider → SMS'teki 6 haneli kod ile giriş (2026-12-14)
  $("#kisisel-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const kutu = $("#kisisel-kod"), hata = $("#kisisel-hata"), dugme = e.target.querySelector("[type=submit]");
    // Davet mesajının tamamı yapıştırılsa da kod bulunur (linkteki k=… ya da mesajın sonundaki 8 haneli kod)
    const ham = kutu.value.trim(), m = ham.match(/[?&]k=([A-Za-z0-9]{6,12})/) || ham.match(/kodu?[^:]*:\s*([A-Za-z0-9]{6,12})\s*$/i);
    const link = (m ? m[1] : ham).toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 12);
    hata.hidden = true;
    if (!link) { hata.textContent = "Önce YK Başkanının mesajındaki 8 haneli bağlantı kodunu kutuya yazın."; hata.hidden = false; $("#kisisel-kutu").hidden = false; kutu.focus(); return; }
    if (dugme.disabled) return;
    dugme.disabled = true; $("#kisisel-bekle").hidden = false;
    try {
      const r = await api("kisisel_giris", { link });
      oturum = { ad: r.ad, rol: r.rol, unvan: r.unvan, durum: r.durum, anahtar: r.anahtar, vapid: r.vapid, sms: r.sms ? "istendi" : undefined, sms_baskan: r.sms_baskan || undefined, kisisel: true, baskan_tel: r.baskan_tel || undefined };
      sakla.koy("sk_oturum", oturum); sakla.sil("sk_kisisel_elle");
      await basla();
      if (r.durum === "onayli") mesaj(`Hoş geldiniz${r.ad ? ", " + r.ad : ""}.`);
      // Kişinin kendi telefonundan YK Başkanına hazır SMS: giriş kodunu ister
      else if (r.baskan_tel) setTimeout(() => { location.href = baskanaSms(); }, 400);
    } catch (err) {
      oturum = null;
      hata.textContent = err.message; hata.hidden = false;
      if (/geçersiz/.test(err.message)) { sakla.sil("sk_kisisel_link"); kutu.value = ""; $("#kisisel-kutu").hidden = false; }
    } finally { dugme.disabled = false; $("#kisisel-bekle").hidden = true; }
  });
  $("#devir-kod").addEventListener("input", (e) => { if (e.target.value.replace(/\D/g, "").length === 6) e.target.form.requestSubmit(); });
  $("#devir-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = e.target, kutu = $("#devir-kod"), dugme = f.querySelector("[type=submit]");
    const kod = kutu.value.replace(/\D/g, "");
    if (kod.length !== 6) { mesaj("Eski simgede gördüğünüz 6 haneli geçiş kodunu kutuya yazın."); kutu.focus(); return; }
    if (dugme.disabled) return;
    dugme.disabled = true; const eski = dugme.textContent; dugme.textContent = "⏳ Kontrol ediliyor…";
    try {
      const r = await api("devir_al", { kod });
      devirYaz(r.veri);
      location.replace(location.pathname);
    } catch (h) {
      mesaj(h.message); kutu.value = ""; kutu.focus();
      dugme.disabled = false; dugme.textContent = eski;
    }
  });
  // Özel davetle gelen (linki görmeyen iPhone ana ekran uygulaması): davet kodunu yazar, YK Başkanından giriş kodu ister
  $("#sec-davet").addEventListener("click", () => { sakla.koy("sk_kisisel", 1); sakla.koy("sk_kisisel_elle", 1); girisEkrani(); window.scrollTo(0, 0); });
  $("#kisisel-geri").addEventListener("click", () => { sakla.sil("sk_kisisel"); sakla.sil("sk_kisisel_elle"); sakla.sil("sk_kisisel_link"); girisEkrani(null); window.scrollTo(0, 0); });
  $("#sec-yakin").addEventListener("click", () => { sakla.koy("sk_tg", 0); sakla.koy("sk_yakin", 1); girisEkrani(false); window.scrollTo(0, 0); });
  // Davet kodu kutusuna harfli şahsi kod yazılırsa (TG / YK üyesi yanlış forma geldi): şahsi kodla girişe geç
  $("#kayit-form [name=davet_kodu]")?.addEventListener("input", (e) => {
    const v = e.target.value.trim();
    if (!/\p{L}/u.test(v)) return;
    const ad = $("#kayit-form [name=ad_soyad]").value.trim();
    e.target.value = "";
    sakla.koy("sk_tg", 1); girisEkrani(true); window.scrollTo(0, 0);
    const f = $("#giris-form");
    if (ad && !f.ad.value) f.ad.value = ad;
    f.kod.value = v; (f.ad.value ? f.kod : f.ad).focus();
    mesaj("Harfli kod şahsi koddur: şahsi kodla giriş ekranına geçildi.");
  });

  function kurAdim(html) { const k = $("#kur-adim"); k.innerHTML = html; k.hidden = false; }

  // Bilgisayara kurulum (Chrome / Edge "uygulama olarak yükle")
  $("#pc-kur").addEventListener("click", async () => {
    const a = $("#pc-kur-adim"); a.hidden = false;
    if (kurulumIstegi) {
      kurulumIstegi.prompt();
      const { outcome } = await kurulumIstegi.userChoice;
      kurulumIstegi = null;
      a.innerHTML = outcome === "accepted" ? "✅ Kuruldu. Masaüstündeki ya da Başlat menüsündeki <b>Sporkent Asistan</b> simgesinden açabilirsiniz." : "Kurmadınız. İsterseniz kurmadan da buradan giriş yapabilirsiniz.";
      return;
    }
    a.innerHTML = `Bu tarayıcı kurulum penceresini açmadı. <b>Google Chrome</b> ya da <b>Microsoft Edge</b> ile açın; adres çubuğunun sağındaki <b>🖥️ “Uygulamayı yükle”</b> simgesine tıklayın (Edge'de <b>⋯ → Uygulamalar → Bu siteyi uygulama olarak yükle</b>). Kurmadan da buradan giriş yapabilirsiniz.`;
  });
  bilgisayarDogrula();
  $("#kur-dugme").addEventListener("click", async () => {
    const adres = location.href.split("#")[0];
    if (kurulumIstegi) {
      kurulumIstegi.prompt();
      const { outcome } = await kurulumIstegi.userChoice;
      kurulumIstegi = null;
      if (outcome === "accepted") kurAdim(`✅ <b>Ekleniyor…</b> Birkaç saniye sonra bu sayfayı kapatın ve ana ekrandaki <b>Sporkent</b> simgesine dokunun.`);
      else kurAdim(`Eklemediniz. Uygulamayı kullanmak için <b>📲 Ana Ekrana Ekle</b> tuşuna tekrar basıp <b>Yükle</b>'yi seçin.`);
      return;
    }
    if (iosCihaz) return kurAdim(iosAdimlari());
    // Android: Chrome ekleme penceresini açmadıysa (başka tarayıcı, uygulama içi ya da zaten ekli)
    const chrome = `intent://${adres.replace(/^https?:\/\//, "")}#Intent;scheme=https;package=com.android.chrome;end`;
    kurAdim(`<ol>
      <li>Sağ üstteki <b>⋮</b> (üç nokta) menüsüne dokunun.</li>
      <li><b>“Ana ekrana ekle”</b> ya da <b>“Uygulamayı yükle”</b>yi seçin, sonra <b>Ekle / Yükle</b>'ye dokunun.</li>
    </ol>
    <p class="kur-not">Menüde bu seçenek yoksa sayfayı Chrome'da açın:</p>
    <a class="ikincil chrome-ac" href="${kac(chrome)}">Chrome'da aç</a>
    <p class="kur-not">Daha önce eklediyseniz ana ekrandaki <b>Sporkent</b> simgesinden açın.</p>`);
  });

  $("#kayit-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    const hata = $("#kayit-hata"); hata.hidden = true;
    // Ortağın kendisi yanlışlıkla "yakını" seçmesin: gönderirken bir kez sorulur
    if (sakla.al("sk_yakin") && !confirm(`Bu kayıt ortağın YAKINI içindir (eşi, çocuğu, misafiri…).

${String(f.get("ortak_no") || "").trim()} numaralı ortağın kendisi sizseniz “İptal”e dokunun, sonra en üstteki uyarıya dokunup “Ortak kaydı” yapın.

Ortağın yakınıysanız “Tamam”a dokunun.`)) return;
    const d = e.target.querySelector("button[type=submit]"); d.disabled = true;
    try {
      const r = davetliForm
        ? await api("ortak_kayit", { davetli: true, ad_soyad: String(f.get("ad_soyad")), telefon: String(f.get("telefon")), baskan_davet: ((s) => (s.match(/bd=([A-Za-z0-9]{8})/) || [, s])[1])(String(f.get("baskan_davet") || "").trim()) })
        : await api("ortak_kayit", { ad_soyad: String(f.get("ad_soyad")), ortak_no: String(f.get("ortak_no")), telefon: String(f.get("telefon")),
        yakin: !!sakla.al("sk_yakin"), ...(sakla.al("sk_yakin") ? { yakin_ad: String(f.get("yakin_ad") || "") } : {}),
      });
      oturum = { ad: r.ad, rol: r.rol, unvan: r.unvan, durum: r.durum, anahtar: r.anahtar, vapid: r.vapid, sms: r.sms ? "istendi" : undefined, sms_baskan: r.sms_baskan || undefined };
      sakla.koy("sk_oturum", oturum);
      await basla();
      if (r.durum === "onayli") mesaj("Hoş geldiniz.");
    } catch (err) {
      oturum = null; hata.textContent = err.message; hata.hidden = false;
    } finally { d.disabled = false; }
  });

  async function girisYap(ad, kod) {
    let r;
    try { r = await api("giris", { ad, kod, ...(masaustu ? { masaustu: true, bilgisayar: sakla.al("sk_bilgisayar") } : {}) }); }
    catch (e) {
      // Bilgisayar linki sonradan yenilenmişse bu bilgisayardaki eski link silinir; güncel link açılınca yeniden tanınır
      if (masaustu && /link eski/.test(e?.message || "")) { sakla.sil("sk_bilgisayar"); sakla.sil("sk_bilgisayar_rol"); }
      throw e;
    }
    oturum = { ad: r.ad || ad, rol: r.rol, unvan: r.unvan || null, durum: r.durum, anahtar: r.anahtar, vapid: r.vapid };
    sakla.koy("sk_oturum", oturum);
    return r;
  }

  let swHazir = false, temizleZamani = null;
  async function basla() {
    if (!swHazir && "serviceWorker" in navigator) {
      swHazir = true;
      // Yeni sürüm yüklenince sayfayı bir kez yenile, eski ekran kalmasın.
      const ilkKontrol = !!navigator.serviceWorker.controller;
      navigator.serviceWorker.addEventListener("controllerchange", () => {
        if (!ilkKontrol) return;
        // SMS kodu yazılırken yeni sürüm gelirse ekran yazının ortasında yenilenmez; kod bitince yenilenir
        const bekle = () => [...document.querySelectorAll(".ekran:not([hidden]) .sms-kod")].some((x) => x === document.activeElement || x.value) ? setTimeout(bekle, 3000) : location.reload();
        bekle();
      });
      navigator.serviceWorker.register("sw.js", { updateViaCache: "none" }).then((k) => k.update()).catch(() => {});
      // Uygulama açıkken bildirim gelirse hemen tazele (pencere ve ses yenilikKontrol'den)
      navigator.serviceWorker.addEventListener("message", (e) => {
        if (e.data?.tip !== "bildirim" || !oturum) return;
        yenilerOku();
        if (!onayli()) return durumKontrol();
        // Uygulama önündeyken gelen bildirim zaten ekranda açılıyor; çubukta ve simgede birikmesin
        // Duyuru ve restoran bildirimi çubukta kalır: paylaşan kişi de bildirimin geldiğini görür
        // Bildirim hemen kapatılırsa telefonun sesi de kesilir (2026-12-15, TG Sohbeti sessiz geliyordu): iş kayıtlarında sesi
        // yenilikKontrol çalar; ötekilerde uygulama da ses verir ve telefonun bildirimi birkaç saniye çubukta kalır
        if (!document.hidden && !["duyuru", "restoran"].includes(e.data.sayfa)) {
          const sohbetAcik = e.data.sayfa === "tg-sohbet" && !$("#ekran-tgsohbet").hidden;
          if (!e.data.sayfa) bildirimleriTemizle();
          else if (sohbetAcik) { sesKisa(); bildirimleriTemizle(); } // sohbet zaten önünde: kısa ses yeter
          else { sesCal(false, false); clearTimeout(temizleZamani); temizleZamani = setTimeout(() => { if (!document.hidden) bildirimleriTemizle(); }, 6000); }
        }
        if (e.data.sayfa === "uyeler") yonetimAc("uyeler");
        else if (e.data.sayfa === "smskod") { if (!$("#ekran-smskod").hidden) smsKodlariAc(); else yenile(); }
        else if (e.data.sayfa === "aidat") { if (!$("#ekran-aidat").hidden) aidatAc(); }
        else if (e.data.sayfa === "masraf") { if (!$("#ekran-masraf").hidden) masrafListeAc(); }
        else if (["muhasebe-takip", "muhasebe-odeme", "muhasebe-rutin"].includes(e.data.sayfa)) { if (!$("#ekran-mistakip").hidden) misTakipAc(); }
        else if (e.data.sayfa === "gunsonu") { if (!$("#ekran-gunsonu").hidden && !gsYaziyor()) gunSonuAc(); }
        else if (e.data.sayfa === "araclar") { if (!$("#ekran-araclar").hidden && !aracDuzen) araclarAc(); }
        else if (e.data.sayfa === "tg-sohbet") { if (!$("#ekran-tgsohbet").hidden) sohbetYenile(false); }
        else if (e.data.sayfa === "tg-toplanti") { if (!$("#ekran-toplanti").hidden) toplantiAc(); }
        else if (e.data.sayfa === "muavin") { if (!$("#ekran-muavin").hidden) muavinAc(); }
        else if (e.data.sayfa === "program") { if (!$("#ekran-program").hidden ? veriGirisi : !$("#ekran-yksaha").hidden) programAc(); }
        else if (e.data.sayfa === "faaliyet") { if (yonetici()) faaliyetAc(); }
        else if (["duyuru", "restoran", "muhasebe"].includes(e.data.sayfa)) { if (!$("#ekran-" + e.data.sayfa).hidden) paylasimAc(e.data.sayfa); else yenile(); }
        else yenile();
      });
    }
    bildirimKilidi();
    if (!oturum || kurulumGerekli()) { girisEkrani(); return goster("giris"); }
    // Eski sürümden kalan oturum (kodla çalışıyordu): bir kez kodla katılım isteği gönder
    if (!oturum.anahtar) {
      if (!oturum.kod) return cikisYap();
      try { await girisYap(oturum.ad, oturum.kod); } catch { return cikisYap(); }
    }
    if (oturum.durum !== "onayli") return bekleEkrani();
    clearInterval(bekleZamani);
    bildirimleriTemizle();
    try { devriyeDevam(); } catch {}
    // Kullanım raporu için: açılış sayılır, ana ekrana eklenmişse bildirilir
    api("durum", { acilis: true, kurulu: anaEkranda() }).then((r) => {
      if (!r || r.durum !== "onayli") return;
      const once = JSON.stringify([oturum.ad, oturum.rol, oturum.unvan]);
      // Kişinin adı yönetimce değiştirildiyse okudukları yine onun sayılır
      if (r.ad && r.ad !== oturum.ad && sakla.al("sk_yenilik_kim") === oturum.ad) sakla.koy("sk_yenilik_kim", r.ad);
      Object.assign(oturum, { ad: r.ad || oturum.ad, rol: r.rol || oturum.rol, unvan: r.unvan ?? null });
      if (once === JSON.stringify([oturum.ad, oturum.rol, oturum.unvan])) return;
      sakla.koy("sk_oturum", oturum);
      if (!$("#ekran-ana").hidden) anaAc();
    }).catch(() => {});
    if (!location.hash || location.hash === "#ana") anaAc(); else goster("liste");
    bildirimKutusu();
    await yenile();
    if (!oturum) return; // açılışta oturum kapandıysa (ör. başka telefondan giriş) giriş ekranında kalır
    acilisSayfasi();
    yenilikHazir = true;
    // Bildirime dokunarak açılan bölümün yeniliği görülmüş sayılır
    const acik = { "#duyuru": ["duyuru"], "#restoran": ["restoran"], "#aidat": ["aidat"], "#program": ["program"], "#uyeler": ["uye", "uyebekler"], "#yakinlar": ["yakin"] }[location.hash];
    if (acik) yenilikIsaretle((y) => acik.includes(y.tip));
    yenilikKontrol(true);
    setTimeout(rehberKontrol, 1500);
  }
  function acilisSayfasi() {
    if (!location.hash || location.hash === "#ana") return anaAc();
    if (location.hash === "#paylasilan") return paylasilanAc();
    if (location.hash === "#servis") return servisAc();
    if (location.hash === "#parsel") return parselAc();
    if (location.hash === "#yakinlar") return yakinlarAc();
    if (location.hash === "#plaka") return plakaAc();
    if (location.hash === "#restoran") return restoranAc();
    if (location.hash === "#muhasebe" && MUHASEBE_GOREN.includes(oturum?.rol)) return muhasebeAc();
    if (location.hash === "#duyuru") return duyuruAc();
    if (location.hash === "#rapor" && yonetici()) return raporAc();
    if (location.hash === "#uyeler" && yonetici()) return yonetimAc("uyeler");
    if (location.hash === "#ayarlar" && yonetici()) return yonetimAc("ayarlar");
    if (location.hash === "#veri-girisi" && yonetici()) return yonetimAc("veri");
    if (location.hash === "#aidat") return aidatAc();
    if (location.hash === "#personel") return personelAc();
    if (location.hash === "#ayarlarim") return ayarlarimAc();
    if (location.hash === "#yk-iletisim") return ykIletisimAc("yk");
    if (location.hash === "#tg-uyeleri") return ykIletisimAc("tg");
    if (location.hash === "#belgeler") return belgelerAc(null);
    if (location.hash === "#genel-kurul") return belgelerAc("genelkurul");
    if (location.hash === "#butce") return belgelerAc("butce");
    if (location.hash === "#ana-sozlesme") return belgelerAc("anasozlesme");
    if (location.hash === "#calisma-yonetmeligi") return belgelerAc("yonetmelik");
    if (location.hash === "#smskod") return smsKodlariAc(); if (location.hash === "#taziye") return taziyeAc();
    if (location.hash === "#masraf") return masrafListeAc();
    if (location.hash === "#muhasebe-takip") return misTakipAc(null, null);
    if (location.hash === "#muhasebe-odeme") return misTakipAc(null, "odeme");
    if (location.hash === "#muhasebe-rutin") return misTakipAc(null, "rutin"); if (location.hash === "#araclar") return araclarAc(); if (location.hash === "#gun-sonu") return gunSonuAc();
    if (location.hash === "#tg-sohbet") return tgSohbetAc();
    if (location.hash === "#tg-toplanti") return toplantiAc();
    if (location.hash === "#yk-toplanti") return anaAc(); // YK Toplantıları 2026-12-22 kaldırıldı; eski bildirim ana sayfaya açılır
    if (location.hash === "#temsilciler-grubu") return tgAc();
    if (location.hash === "#muavin") return muavinAc();
    if (location.hash === "#muavinler") return muavinlerAc();
    if (location.hash === "#iletisim") return iletisimAc();
    if (location.hash === "#site-yasam") return yasamAc();
    if (location.hash === "#yonetim-isleri") return yonetimIsleriAc();
    if (location.hash === "#yk-saha") return ykSahaAc();
    if (location.hash === "#program") return programAc();
    if (location.hash === "#faaliyet" && yonetici()) return faaliyetAc();
    if (location.hash === "#sokak-numaralari") return sokaklarAc();
    if (location.hash === "#devriye") return devriyeAc();
    if (location.hash.startsWith("#gorevler")) return gorevlerAc(gorevHashSekme(location.hash));
    const m = location.hash.match(/^#kayit-(\d+)$/);
    if (m) detayGoster(Number(m[1]));
  }

  $("#giris-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    const hata = $("#giris-hata"); hata.hidden = true;
    const d = e.target.querySelector("button"); d.disabled = true;
    try {
      const r = await girisYap(String(f.get("ad")).trim(), String(f.get("kod")).trim());
      await basla();
      if (r.durum === "onayli") mesaj(r.rol === "uye" ? "Hoş geldiniz." : `${ROL_ADI[r.rol]} olarak giriş yapıldı.`);
    } catch (err) {
      oturum = null; hata.textContent = err.message; hata.hidden = false;
    } finally { d.disabled = false; }
  });

  // ---------- YK Başkanı paneli (YK başkanı) ----------
  const ROL_SIRASI = ["baskan", "mudur", "sef", "yonetim", "muhasebe", "uye"];
  const MAKS_UYE = 400; // sunucudaki sınırla aynı
  const sonGorulme = (t) => t ? "Son görülme: " + tarihSaat(t) : "";

  const VERI_TUSLARI = [["duyuru", "📢", "Duyurular"], ["restoran", "🍽️", "Restoran"], ["aidat", "💳", "Aidat"], ["personel", "👷", "Personel ve mesai"],
    ["belgeler", "🏛️", "Belgeler (PDF)"], ["toplanti", "🎥", "TG Toplantıları"], ["kisiler", "🗂️", "Kişi kartları ve resimleri"], ["kontrol", "✅", "Günlük Kontrol kalemleri"],
    ["misrutin", "📋", "Muhasebe Rutin İşler"], ["araclar", "🚜", "Araçlar (muayene ve sigorta)"], ["siteharitasi", "🗺️", "Site Haritası ve Konumu"], ["yasam", "🏡", "Tadilat/Çöp Kuralları"], ["program", "📅", "İş Emri"]]; // Plaka Bildirimleri 2026-12-15 kaldırıldı (YK Başkanı isteği)
  // YK, TG ve parsel temsilcisi kartları tek tuşta (2026-12-13, kullanıcı isteği): tuşa dokununca altında üç bölüm açılır
  const KISI_TUSLARI = [["ykiletisim", "🗂️", "Yönetim Kurulu iletişim kartları", "Ortakların gördüğü YK kartları: resim, görev, telefon"],
    ["tguyeleri", "👥", "TG Üyeleri kartları", "Temsilciler Grubu üyelerinin resmi ve bilgileri"],
    ["parsel", "👤", "Parsel temsilcisi resimleri", "Her parselin temsilcisi ve resmi"]];
  let kisiAcik = false;
  // Veri girişi tuşları; kişi kartları kutusu, tuşun bulunduğu satırın hemen altında tam genişlikte açılır
  function veriTuslariHtml() {
    const l = VERI_TUSLARI.map(([k, e, ad]) => k === "kisiler"
      ? `<button type="button" class="veri-tus kisi-tus${kisiAcik ? " secili" : ""}" data-kisi-tus><span>${e}</span>${ad}</button>`
      : `<button type="button" class="veri-tus" data-veri-ac="${k}"><span>${e}</span>${ad}</button>`);
    const i = VERI_TUSLARI.findIndex(([k]) => k === "kisiler"), sonra = Math.min(l.length - 1, i % 2 === 0 ? i + 1 : i);
    l.splice(sonra + 1, 0, `<div class="kisi-alt" data-kisi-alt ${kisiAcik ? "" : "hidden"}><b>🗂️ Kişi kartları ve resimleri</b>
      <p class="ipucu">Resim eklemek, bilgileri düzeltmek için bölüme dokunun.</p>
      ${KISI_TUSLARI.map(([k, e, ad, alt]) => `<button type="button" class="kisi-alt-tus" data-veri-ac="${k}"><span>${e}</span><b>${ad}</b><small>${alt}</small></button>`).join("")}</div>`);
    return l.join("");
  }
  document.addEventListener("click", (e) => {
    const t = e.target.closest("[data-kisi-tus]"); if (!t) return;
    kisiAcik = !kisiAcik; t.classList.toggle("secili", kisiAcik);
    const a = document.querySelector("[data-kisi-alt]"); if (a) { a.hidden = !kisiAcik; if (kisiAcik) a.scrollIntoView({ behavior: "smooth", block: "nearest" }); }
  });
  const VERI_AC = { duyuru: () => paylasimAc("duyuru"), restoran: () => paylasimAc("restoran"), aidat: () => aidatAc(), personel: () => personelAc(),
    belgeler: () => belgelerAc(null), toplanti: () => toplantiAc(), ykiletisim: () => ykIletisimAc("yk"), tguyeleri: () => ykIletisimAc("tg"), parsel: () => parselAc(), kontrol: () => gorevlerAc("kontrol"),
    misrutin: () => { misVeri = null; misTakipAc(null, "rutin"); }, siteharitasi: () => sokaklarAc(), yasam: () => yasamAc(), araclar: () => { aracDuzen = null; araclarAc(); }, program: () => { progListe = false; progAcik = {}; programAc(); } };
  const VERI_ADRES = { duyuru: "duyuru", restoran: "restoran", aidat: "aidat", personel: "personel", belgeler: "belgeler", toplanti: "tg-toplanti", ykiletisim: "yk-iletisim", tguyeleri: "tg-uyeleri", parsel: "parsel", kontrol: "gorevler", misrutin: "muhasebe-rutin", siteharitasi: "sokak-numaralari", yasam: "site-yasam", araclar: "araclar", program: "program" };
  // Ayarlar ve Veri Girişi'ndeki bir tuşa (ya da Duyurular'daki onay notuna) dokununca bölüm düzenleme tuşlarıyla açılır
  document.addEventListener("click", (e) => {
    const t = e.target.closest("[data-veri-ac]"); if (!t || oturum?.rol !== "baskan") return;
    const k = t.dataset.veriAc; if (!VERI_AC[k]) return;
    veriGirisi = true;
    history.pushState({ ayarlar: 1 }, "", "#" + VERI_ADRES[k]);
    VERI_AC[k]();
  });
  // Müdür ve muhasebenin ⚙️ Ayarlar ekranı (2026-12-16)
  const AYARLARIM = { mudur: [["personel", "👷", "Personel", "Ekle, düzenle, sırasını değiştir"]], sef: [["personel", "👷", "Personel", "Ekle, düzenle, sırasını değiştir"]],
    muhasebe: [["personel", "👷", "Personel", "Ekle, düzenle, sırasını değiştir"]] };
  function ayarlarimAc() {
    if (!ayarRolu()) return anaAc();
    veriGirisi = false;
    if (location.hash !== "#ayarlarim") history.replaceState(history.state, "", "#ayarlarim");
    goster("ayarlarim");
    $("#ayarlarim").innerHTML = `<h1>⚙️ Ayarlar</h1><p class="ipucu">Değiştirmek istediğiniz bölüme dokunun.</p>
      ${AYARLARIM[oturum.rol].map(([k, e, ad, alt]) => `<button type="button" class="kisi-alt-tus ayarlarim-tus" data-ayarim="${k}"><span>${e}</span><b>${ad}</b><small>${alt}</small></button>`).join("")}`;
  }
  $("#ayarlarim").addEventListener("click", (e) => {
    const t = e.target.closest("[data-ayarim]"); if (!t || !ayarRolu()) return;
    const k = t.dataset.ayarim;
    veriGirisi = true;
    history.pushState({ ayarlar: 1 }, "", "#" + VERI_ADRES[k]);
    VERI_AC[k]();
  });
  // 2026-12-15 (YK Başkanı isteği): Ayarlar ve Veri Girişi iki ayrı tuş
  let yonetimModu = "uyeler"; // "uyeler": Üyeler ve Davet · "ayarlar": Ayarlar · "veri": Veri Girişi
  async function yonetimAc(mod) {
    if (!yonetici()) return;
    if (mod) yonetimModu = mod === "veri" ? "ayarlar" : mod; // 2026-12-22: Veri Girişi ile Ayarlar tek ekran
    veriGirisi = false;
    const adres = { ayarlar: "#ayarlar" }[yonetimModu] || "#uyeler";
    if (location.hash !== adres) history.replaceState(null, "", adres);
    goster("yonetim");
    $("#yonetim").innerHTML = `<p class="bos">Yükleniyor…</p>`;
    try {
      const [{ uyeler }, { kodlar, varsayilan_sure }, { tg }, ay] = await Promise.all([api("uye_listesi"), api("kodlar"), api("tg_listesi"), api("yonetici_ayarlari").catch(() => ({}))]);
      ayarlar = ay || {};
      yonetimCiz(uyeler, kodlar, varsayilan_sure, tg);
      kutuYanipSon();
    } catch (e) { $("#yonetim").innerHTML = `<p class="hata">${kac(e.message)}</p>`; }
  }

  function bildirimDurumu(u) {
    // İzin sonradan kapatıldıysa eski bildirim kaydı dursa da bildirim gitmez
    if (u.bildirim && u.bildirim_izni !== "denied") return `<br><small class="bildirim-acik">🔔 Bildirim açık</small>`;
    // İzni kapalı olan, bildirim kilidi ekranından ileri geçemez (son görülme yine de yenilenir)
    if (["denied", "default"].includes(u.bildirim_izni)) return `<br><small class="bildirim-kilitli">🔒 Bildirimi kapalı, programı kullanamıyor</small>`;
    const neden = {
      "ios-tarayici": "iPhone'da ana ekrana eklenmemiş",
      desteklenmiyor: "telefonu desteklemiyor, programı bildirimsiz kullanıyor",
    }[u.bildirim_izni] || (u.bildirim_izni === "granted" ? "telefonda izin var, kaydı yenilenecek (uygulamayı açınca kendiliğinden düzelir)" : "bildirimleri açmamış");
    return `<br><small class="bildirim-kapali">🔕 Bildirim kapalı · ${neden}</small>`;
  }

  // Telefon + bilgisayar kullanabilenlerde (YK Başkanı, muhasebe, TG Başkanı) girişin hangisinden olduğu yazılır (2026-12-16)
  const girisCihazi = (u) => !(["baskan", "muhasebe"].includes(u.rol) || /^TG Başkan/i.test(u.unvan || "")) ? ""
    : u.cihaz_turu === "pc" ? ` <span class="giris-cihaz pc">💻 Bilgisayar</span>` : u.cihaz_turu === "mobil" ? ` <span class="giris-cihaz">📱 Telefon</span>` : "";
  // YK Başkanı tek kişidir: telefon ve bilgisayar girişi tek satırda, altında iki cihaz (2026-12-16)
  const soyadBuyuk = (ad) => { const p = String(ad || "").trim().split(/\s+/); if (p.length > 1) p.push(p.pop().toLocaleUpperCase("tr")); return p.join(" "); };
  function baskanSatiri(l) {
    const s = [...l].sort((a, b) => (a.cihaz_turu === "pc") - (b.cihaz_turu === "pc")), ad = yalinAd((s.find((u) => !/ba[sş]kan/i.test(yalinAd(u.ad))) || s[0]).ad);
    return `<div class="uye tek-satir"><div><b>${kac(soyadBuyuk(ad))} (YK Başkanı)</b>
      ${s.map((u) => `<div class="baskan-cihaz">${girisCihazi(u)}${u.ben ? " <small>(şu an bu cihazdasınız)</small>" : ""}<br><small>${kac(sonGorulme(u.son_gorulme))}</small>${bildirimDurumu(u)}</div>`).join("")}</div></div>`;
  }
  function uyeSatiri(u, dugmeler, uyari = "", sinif = "") {
    const tel = u.telefon ? ` · <a href="tel:${kac(u.telefon.replace(/\s/g, ""))}">📞 ${kac(u.telefon)}</a>` : "";
    return `<div class="uye${sinif}">
      <div><b>${kac(u.ad)}</b>${u.ben ? " (siz)" : ""}${girisCihazi(u)}<br><small>${kac(u.unvan || ROL_ADI[u.rol] || u.rol)}${u.ortak_adi ? ` (${kac(u.ortak_adi)})` : ""}${tel} · ${kac(sonGorulme(u.son_gorulme) || "Başvuru: " + tarihSaat(u.created_at))}</small>
        ${u.durum === "onayli" ? bildirimDurumu(u) : ""}</div>
      ${uyari ? `<div class="uye-uyari">${uyari}</div>` : ""}
      <div class="uye-dugmeler${uyari ? " altta" : ""}">${u.ben ? "" : dugmeler}</div>
    </div>`;
  }

  // Üyeler ve Ayarlar: bölümler ayrı tuşlarda; seçili bölüm yeniden çizimde korunur
  let uyeBolum; // açık bölüm (undefined: ilk açılış)
  const UYE_BOLUMLER = [["onay", "⏳", "Onay Bekleyenler"], ["grup", "👥", "Gruptakiler"], ["cikan", "🚫", "Çıkarılanlar"],
    ["davet", "📨", "Davet"], ["pc", "💻", "Bilgisayar Linkleri"], ["bagla", "🔗", "Sporkent Muhasebe Programını Bağlama Linki"], ["giris", "🔑", "Giriş Kodları"]];
  function uyeBolumGoster(b) {
    uyeBolum = b || null;
    const izgara = $("#yonetim .uye-sekmeler"); if (!izgara) return;
    let panel = $("#uye-panel");
    if (!panel) { panel = document.createElement("div"); panel.id = "uye-panel"; panel.className = "uye-panel"; }
    // Önceki bölümün içeriği yerine döner (gizli)
    const depo = $("#uye-depo");
    for (const x of [...panel.children]) { x.hidden = true; depo.append(x); }
    for (const x of document.querySelectorAll("#yonetim [data-uye-bolum]")) { const sec = x.dataset.uyeBolum === uyeBolum; x.classList.toggle("secili", sec); x.setAttribute("aria-expanded", sec); }
    if (!uyeBolum) { panel.remove(); return; }
    const tus = izgara.querySelector(`[data-uye-bolum="${uyeBolum}"]`);
    panel.className = `uye-panel sekme-${uyeBolum}`;
    for (const x of [...depo.querySelectorAll(`[data-bolum="${uyeBolum}"]`)]) { x.hidden = false; panel.append(x); }
    tus.after(panel);
    if (uyeBolum === "pc") pcLinkleriCiz();
    if (uyeBolum === "bagla") muavinBagliYukle();
  }
  let ayarlar = {}; // YK Başkanı ayarlarının güncel değerleri (devriye mesaisi, servis saatleri, restoran telefonu)
  function yonetimCiz(uyeler, kodlar, varsSure, tg = []) {
    const bekleyen = uyeler.filter((u) => u.durum === "bekliyor");
    const gruptakiler = uyeler.filter((u) => u.durum === "onayli")
      .sort((a, b) => ROL_SIRASI.indexOf(a.rol) - ROL_SIRASI.indexOf(b.rol) || a.ad.localeCompare(b.ad, "tr"));
    const baskanlar = gruptakiler.filter((u) => u.rol === "baskan"), grupSayisi = gruptakiler.length - Math.max(0, baskanlar.length - 1);
    const cikan = uyeler.filter((u) => u.durum === "cikarildi");
    bekleyenSayisi = bekleyen.length;
    // Aynı ortaklık numarasıyla gruptaki biri varsa onaylamadan önce uyar
    const yakinMi = (x) => /Yakını/.test(x.unvan || "");
    const ayniNo = (u) => {
      const ayniNoluar = u.ortak_no ? uyeler.filter((x) => x.cihaz !== u.cihaz && x.ortak_no === u.ortak_no && x.durum !== "cikarildi") : [];
      let ek = "";
      if (yakinMi(u)) {
        // Yakın onaylanınca kimse silinmez; ortağın gruptaki kayıtları bilgi olarak gösterilir
        const ortak = ayniNoluar.filter((x) => !yakinMi(x));
        ek = ortak.length ? `<br><small class="ayni-no">ℹ️ Ortağın kendisi grupta: <b>${ortak.map((x) => kac(x.ad)).join(", ")}</b></small>` : `<br><small class="ayni-no">ℹ️ Bu ortağın kendisi henüz uygulamada değil.</small>`;
      } else {
        // Bir ortak birden fazla telefondan girebilir: onaylamak eski kayıtları silmez
        const k = ayniNoluar.filter((x) => !yakinMi(x));
        ek = k.length ? `<br><small class="ayni-no">ℹ️ Bu ortak başka telefonla da kayıtlı: ${k.map((x) => `<b>${kac(x.ad)}</b>${x.telefon ? " · " + kac(x.telefon) : ""}`).join(", ")}. Onaylamak onu silmez.</small>` : "";
      }
      if (u.dogrulama === "sms" && u.sms_son) ek += `<p class="sms-bekliyor">✅ Kod gönderildi, girmesi bekleniyor. Saat <b>${saatYazisi(u.sms_son)}</b> olana kadar girmezse bu başvuru kendiliğinden kalkar. Yeniden kod isterse yine burada görürsünüz.</p>`;
      else if (u.dogrulama === "sms") ek += `<br><small class="ayni-no">📩 Bilgileri eşleşti; <b>SMS kodu bekliyor</b>. “SMS kodunu gönder”e dokunun, kodu üretip telefonunuzdan SMS ile gönderin. Ortak kodu girince kendiliğinden katılır; ayrıca onaylamanız gerekmez.</small>`;
      return eslesmeKutusu(u) + ek;
    };
    // Resmi ortak listesiyle karşılaştırma: mavi örtüşüyor, kırmızı örtüşmüyor
    function eslesmeKutusu(u) {
      const e = u.eslesme;
      if (!e) return "";
      return listeKutusu(u, e) + (u.davetli_at
        ? `<div class="eslesme eslesme-uyuyor">✔ Davet kodu doğru<small>Size gönderdiğiniz kodla kayıt oldu</small></div>` : "");
    }
    function listeKutusu(u, e) {
      if (yakinMi(u)) {
        return e.uyuyor
          ? `<div class="eslesme eslesme-uyuyor">✔ Telefonu ortağın kayıtlarında var<small>${kac(u.ortak_no)} numaralı ortağın listedeki telefonlarından biri</small></div>`
          : `<div class="eslesme eslesme-uymuyor">✖ Telefonu ortağın kayıtlarında yok<small>${e.listede ? "Ortağa sorarak onaylayabilirsiniz" : `${kac(u.ortak_no)} numaralı ortak listede yok`}</small></div>`;
      }
      if (e.uyuyor) return `<div class="eslesme eslesme-uyuyor">✔ Ortağın bilgileri örtüşüyor<small>${kac(u.ortak_no)} numaralı ortağın listedeki telefonu${e.ad_uyuyor ? " ve adı" : ""} ile aynı${e.ad_uyuyor ? "" : " (ad listedekinden farklı yazılmış)"}</small></div>`;
      const neden = e.listede ? `Telefon listedekiyle aynı değil${e.ad_uyuyor ? " (ad tutuyor)" : ", ad da tutmuyor"}` : `${kac(u.ortak_no)} numaralı ortak listede yok`;
      return `<div class="eslesme eslesme-uymuyor">✖ Ortağın bilgileri örtüşmüyor<small>${neden}</small></div>`;
    }
    const d = (eylem, hedef, yazi, sinif = "") => `<button class="kucuk-dugme ${sinif}" data-eylem="${eylem}" data-hedef="${kac(hedef)}">${yazi}</button>`;
    const sayilar = { onay: bekleyen.length, grup: grupSayisi, cikan: cikan.length, giris: "", ayar: "", davet: "", pc: "", bagla: "" };
    $("#yonetim").innerHTML = `
      <div class="uye-sekmeler" role="group" aria-label="Bölümler">
        ${UYE_BOLUMLER.map(([k, e, ad]) => `<button type="button" class="uye-sekme sekme-${k}${k === "onay" && bekleyen.length ? " dikkat" : ""}" data-uye-bolum="${k}" aria-expanded="false"><span>${e}</span><b>${ad}</b><small>${sayilar[k] === "" ? "" : k === "grup" ? `${sayilar[k]} / ${MAKS_UYE}` : sayilar[k]}</small><i class="uye-ok" aria-hidden="true">▾</i></button>`
          // 2026-12-25 (YK Başkanı isteği): SMS Giriş Kodları Yönetim Kurulu'ndan buraya, Onay Bekleyenler'in yanına taşındı
          + (k === "onay" ? `<button type="button" class="uye-sekme sekme-sms${smsBekleyen ? " dikkat" : ""}" data-uye-sms><span>📩</span><b>SMS Giriş Kodları</b><small>${smsBekleyen ? `${smsBekleyen} kişi bekliyor` : ""}</small></button>` : "")).join("")}
      </div>
      <div id="uye-depo" hidden>

      <div data-bolum="davet" hidden>
      <section class="davet-bolum">
        <h2>🔗 Kurulum linkleri</h2>
        ${sadeLinkKarti("🏠 Ortaklar ve ortak yakınları", UYGULAMA_ADRESI, genelDavetMetni)}
        <!-- 2026-12-14 (YK Başkanı isteği): ortak dışındaki herkes özel davet linkiyle; hepsi YK Başkanından SMS koduyla girer -->
        <div class="tg-link-kutu bd-kutu">
          <b>👑 Özel davet linki</b>
          <small class="kl-aciklama">Ortak dışındaki herkes için: davetli, YK, TG, DK üyeleri, animatör, restoran, müdür, şef, muhasebe. Kişi linke dokunur, <b>kendi telefonundan size SMS atarak</b> giriş kodu ister; <b>SMS Giriş Kodları</b>'ndan 6 haneli kodu siz gönderirsiniz.</small>
          <form class="bd-form" data-bd-form>
            <select name="gorev" aria-label="Görevi" required>
              <option value="" selected disabled>Görevini seçin…</option>
              <option value="davetli">Davetli</option>
              <option value="yk">YK Üyesi</option>
              <option value="tg">TG Üyesi</option>
              <option value="dk">DK Üyesi</option>
              <option value="animator">Animatör</option>
              <option value="restoran">Restoran Yetkilisi</option>
              <option value="mudur">Müdür</option>
              <option value="sef">Şef</option>
              <option value="muhasebe">Muhasebe</option>
            </select>
            <input name="alici" maxlength="80" required placeholder="Adı soyadı" aria-label="Adı soyadı">
            <div class="bd-bulunan" data-bd-bulunan hidden></div>
            <input name="telefon" type="tel" maxlength="20" required placeholder="Cep telefonu" aria-label="Cep telefonu">
            <input name="ortak_no" type="hidden">
            <button type="submit" class="ana-dugme">🔗 Link oluştur</button>
          </form>
          <div data-bd-sonuc></div>
          <div data-kl-liste>${kisiselListeHtml(tg)}</div>
        </div>
      </section>
      </div>

      <div data-bolum="pc" hidden>
      <div class="uye-ic-kutu"><h2>💻 Bilgisayar kurulum linkleri</h2>
        <p class="ipucu">Program yalnızca telefondan kullanılır. Bilgisayardan yalnızca <b>YK Başkanı</b>, <b>muhasebe</b> ve <b>TG Başkanı</b>, aşağıdaki kendilerine özel linkle girer. Link bilgisayarda (Chrome ya da Edge) açılınca “Bilgisayara kur” tuşu çıkar; kişi adını ve kendi giriş kodunu yazar. Başkası bu linkle giremez: YK Başkanı linkine yalnızca YK Başkanı kodu, muhasebe linkine yalnızca muhasebe kodu, TG Başkanı linkine yalnızca TG Başkanının kendi kodu geçer.</p>
        ${tg.filter((t) => /^TG Ba/i.test(t.unvan || "")).map((t) => `<p class="ipucu">🔑 <b>${kac(t.ad)}</b> (TG Başkanı) bilgisayarda kendi kodunu yazar: <code>${kac(t.kod)}</code></p>`).join("")}
        <div data-pc-linkler><p class="ipucu">Yükleniyor…</p></div>
      </div>
      </div>

      <div data-bolum="bagla" hidden>
      <div class="uye-ic-kutu muavin-bagli"><h2>🔗 Sporkent Muhasebe programını bağlama</h2>
        <p class="ipucu">Sporkent Muhasebe programı, <b>2 · Muavin Defter Gönder</b> sayfasındaki <b>Sporkent Asistan</b> simgesiyle ortakların hesap özetlerini Asistan'a gönderir. Yeni bir bilgisayar yalnız bir kez bağlanır: aşağıdan kod alın, programda ilk basışta istenen yere yazın.</p>
        <div data-muavin-bagli-liste><p class="ipucu">Bağlı bilgisayarlar yükleniyor…</p></div>
        <button type="button" class="ana-dugme" data-muavin-kod data-bagla="1">🔗 Bağlama kodu al</button>
        <div data-muavin-kod-kutu></div>
      </div>
      </div>

      <div data-bolum="ayar" hidden>
      <details class="ayar-kutu" data-veri-ayar><summary>🚶 Devriye mesai saatleri</summary>
        <p class="ipucu">Müdür ve şef devriyeyi yalnızca bu saatler arasında başlatabilir.</p>
        <form class="ayar-form" data-ayar-form="devriye">
          <div class="ayar-saatler"><label>Başlangıç<input type="time" name="bas" required value="${kac((ayarlar.devriye_mesai || "08:00-18:00").split("-")[0])}"></label>
          <label>Bitiş<input type="time" name="bit" required value="${kac((ayarlar.devriye_mesai || "08:00-18:00").split("-")[1])}"></label></div>
          <button type="submit" class="ana-dugme">💾 Kaydet</button>
        </form>
      </details>
      <details class="ayar-kutu" data-veri-ayar><summary>🚐 Servis sefer saatleri</summary>
        <p class="ipucu">Servis ekranında herkesin gördüğü sefer saatleri.</p>
        <div data-ayar-servis></div>
      </details>
      <details class="ayar-kutu" data-veri-ayar data-ayar-ortak><summary>👥 Ortak bilgileri (Excel)</summary>
        <p class="ipucu">Kooperatifin ortak Excel'i (Sporkent Muhasebe'nin kullandığı dosya). Program, katılmak isteyen ortağın bilgilerini bu listeyle doğrular. Dosyadan yalnızca <b>ortak numarası, ad, soyad ve telefonlar</b> alınır; TC kimlik no, doğum tarihi, adres, e-posta gibi öbür sütunlar okunmaz ve hiçbir yere gönderilmez. Ad ve telefonlar sunucuda okunamayan özetler olarak durur; <b>okunur telefon listesi yalnız bu cihazda</b> saklanır. Excel'de değişiklik olunca yeni dosyayı buradan ekleyin.</p>
        <p class="ortak-durum">${ayarlar.ortak_listesi ? `✅ Son yükleme: <b>${tarihSaat(ayarlar.ortak_listesi.zaman)}</b> · ${kac(ayarlar.ortak_listesi.adet)} ortak${ayarlar.ortak_listesi.dosya ? ` · ${kac(ayarlar.ortak_listesi.dosya)}` : ""}${ayarlar.ortak_listesi.kim ? ` · ${kac(ayarlar.ortak_listesi.kim)}` : ""}` : `Şu an listede <b>${kac(ayarlar.ortak_sayisi || 0)}</b> ortak var.`}</p>
        <input type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" data-ortak-excel hidden>
        <button type="button" class="ana-dugme" data-ortak-sec>👥 Ortak bilgilerini ekle (Excel)</button>
        <div data-ortak-sonuc></div>
      </details>
      <details class="ayar-kutu" data-veri-ayar><summary>🍽️ Restoran sipariş telefonu</summary>
        <p class="ipucu">Restoran bölümündeki “Sipariş için ara” tuşunun aradığı numara. Restoran yetkilisi de kendi ekranından değiştirebilir.</p>
        <form class="ayar-form" data-ayar-form="restoran">
          <label>Telefon<input name="tel" type="tel" inputmode="tel" maxlength="20" value="${kac(ayarlar.restoran_tel ? telefonYaz(ayarlar.restoran_tel) : "")}" placeholder="0532 123 45 67"></label>
          <button type="submit" class="ana-dugme">💾 Kaydet</button>
        </form>
      </details>
      </div>

      <div data-bolum="onay" hidden>
      <h2>Onay bekleyenler (${bekleyen.length})</h2>
      <p class="ipucu">Parsel temsilcisi olan parsellerin başvurularını önce temsilci onaylar, size “katıldı” bildirimi gelir. Temsilci 12 saat içinde onaylamazsa başvuru buraya düşer; onaylamak ya da reddetmek size kalır.</p>
      ${bekleyen.length ? bekleyen.map((u) => uyeSatiri(u, (u.dogrulama === "sms" ? d("sms_git", u.cihaz, u.sms_son ? "📩 Kodu yeniden gönder" : "📩 SMS kodunu gönder") : d("uye_onayla", u.cihaz, "✔ Onayla")) + d("uye_sil", u.cihaz, "Reddet", "tehlike"), (u.temsilci_gecikti ? `<small class="temsilci-gecikti">⏰ Parsel temsilcisi 12 saattir onaylamadı; karar sizde.</small>` : "") + ayniNo(u))).join("")
        : `<p class="ipucu">Onay bekleyen kimse yok. 👍</p>`}
      </div>

      <div data-bolum="grup" hidden>
      <h2>Gruptakiler (${grupSayisi} / ${MAKS_UYE})</h2>
      ${baskanlar.length ? baskanSatiri(baskanlar) : ""}${gruptakiler.filter((u) => u.rol !== "baskan").map((u) => uyeSatiri(u, d("uye_cikar", u.cihaz, "Çıkar", "tehlike"), "", " tek-satir")).join("")}
      </div>

      <div data-bolum="ayar" hidden>
      <details class="ayar-kutu"><summary>👑 Yönetim Kurulu Başkanını değiştir</summary>
      <p class="ipucu">Yönetim Kurulu Başkanlığı devredilir. Yeni başkan bütün ayarları ve yetkileri alır, kendi kişisel koduyla girse de başkan olarak girer. Ortakların gördüğü Yönetim Kurulu kartlarında “Yönetim Kurulu Başkanı” görevi de ona geçer. Sizin yetkiniz kalkar, başkan giriş kodu yenilenir.</p>
      <button class="ikincil" id="devret-ac" type="button">👑 Yeni başkanı seç</button>
      <div id="devret" class="devret" hidden>
        <label>Yeni Yönetim Kurulu Başkanı
          <select id="devret-kim">
            <option value="">Kişi seçin…</option>
            ${gruptakiler.filter((u) => u.rol !== "baskan").map((u) => `<option value="${kac(u.cihaz)}">${kac(u.ad)} (${kac(ROL_ADI[u.rol] || u.rol)})</option>`).join("")}
          </select>
        </label>
        <label>Sizin yeni göreviniz
          <select id="devret-rol">
            <option value="yonetim">Yönetim Kurulu</option>
            <option value="uye">TG Üyesi</option>
          </select>
        </label>
        <button class="ana-dugme" type="button" data-eylem="yonetici_degistir">Başkanlığı devret</button>
      </div>
      </details>
      </div>

      <div data-bolum="cikan" hidden>
      <h2>Çıkarılanlar (${cikan.length})</h2>
      ${cikan.length ? `<p class="ipucu">Bu telefonlar kodu bilse de gruba giremez.</p>
      ${cikan.map((u) => uyeSatiri(u, d("uye_geri_al", u.cihaz, "Geri al") + d("uye_sil", u.cihaz, "Sil", "tehlike"))).join("")}` : `<p class="ipucu">Çıkarılan kimse yok.</p>`}
      </div>

      <!-- 2026-12-14 (YK Başkanı isteği): Hesap Özeti No. tuşu kaldırıldı; ortak numarası özel davet formunda ad yazılınca ortak listesinden gelir -->

      <div data-bolum="ayar" hidden>
      <details class="ayar-kutu" data-veri-ayar><summary>⏱️ Yeni işlerin yapılma süresi</summary>
      <div class="uye">
        <div><b>${varsSure} gün</b><br><small>Her yeni kayda kendiliğinden verilir.</small></div>
        <div class="uye-dugmeler">${d("varsayilan_sure", "", "Değiştir")}</div>
      </div>
      </details>
      </div>

      <div data-bolum="giris" hidden>
      <div class="uye-ic-kutu"><h2>🔑 Giriş kodları</h2>
      <p class="ipucu">Kodu değiştirmek gruptakileri çıkarmaz; yalnızca yeni katılacaklar yeni kodu kullanır.</p>
      ${ROL_SIRASI.filter((r) => r !== "uye" && r !== "yonetim").map((r) => `<div class="uye">
        <div><b>${kac(ROL_ADI[r])}</b><br><code>${kac(kodlar[r] || "—")}</code></div>
        <div class="uye-dugmeler">${d("kod_degistir", r, "Değiştir")}</div>
      </div>`).join("")}
      </div>
      </div>

      <div data-bolum="ayar" hidden>
      <details class="ayar-kutu tehlikeli"><summary>🗑️ Tüm kayıtları sil</summary>
      <p class="ipucu">Bütün sorunlar ve fotoğraflar kalıcı olarak silinir, numaralar 001'den başlar. Üyeler silinmez. Geri alınamaz.</p>
      <button class="ikincil tehlike" style="width:100%" data-eylem="hepsini_sil">Tüm kayıtları sil</button>
      </details>
      </div>
      </div>`;
    // 2026-12-21 (YK Başkanı isteği): devriye mesai saatleri, servis sefer saatleri, restoran sipariş telefonu ve
    // yeni işlerin yapılma süresi Ayarlar'dan Veri Girişi'ne alındı; tuşa dokununca kutusu tuşların altında açılır
    // 2026-12-21 (YK Başkanı isteği): Ortak bilgileri (Excel) de Ayarlar'dan Veri Girişi'ne alındı
    const veriAyar = [...$("#yonetim").querySelectorAll("details[data-veri-ayar]")];
    // 2026-12-22 (YK Başkanı isteği): Veri Girişi ile Ayarlar tek ekranda; üstte veri girişi, altta ayarlar
    if (yonetimModu === "ayarlar") {
      const ayarlar = [...$("#yonetim").querySelectorAll("[data-bolum=ayar]")];
      const kap = document.createElement("div"); kap.className = "ayar-ekran";
      // Üstteki "Ayarlar ve Veri Girişi" başlığı 2026-12-22 kaldırıldı (YK Başkanı isteği): grup başlıkları yeter
      kap.innerHTML = `<h3 class="ayar-grup-baslik">✏️ Veri girişi</h3>
        <p class="ipucu ayar-ust">Ortakların gördüğü bölümlere bilgi buradan girilir. Ana sayfadaki tuşlara dokununca o bölümü ortağın gördüğü gibi görürsünüz.</p>
        <div class="veri-tuslari" data-veri-tuslari>${veriTuslariHtml()}</div>
        <h3 class="ayar-grup-baslik">⚙️ Ayarlar</h3>
        <p class="ipucu ayar-ust">Bir tuşa dokunun, ayar tuşların altında açılır; yeniden dokununca kapanır.</p>
        <div class="veri-tuslari ayar-tuslari" data-ayar-tuslari></div>`;
      // Kutular tuş gruplarının altında açılır: veri girişi kutuları veri tuşlarının, ayar kutuları ayar tuşlarının altında
      const veriYer = kap.querySelector("[data-veri-tuslari]"), ayarYer = kap.querySelector("[data-ayar-tuslari]");
      for (const d of veriAyar.reverse()) veriYer.after(d);
      for (const x of ayarlar.reverse()) { x.hidden = false; ayarYer.after(x); }
      const kutular = [...kap.querySelectorAll("details.ayar-kutu")];
      const tus = (d) => { const i = kutular.indexOf(d), [simge, ...ad] = d.querySelector("summary").textContent.trim().split(/\s+/);
        return `<button type="button" class="veri-tus ayar-tus${d.classList.contains("tehlikeli") ? " tehlikeli" : ""}" data-ayar-tus="${i}"><span>${kac(simge)}</span>${kac(ad.join(" "))}</button>`; };
      veriYer.insertAdjacentHTML("beforeend", kutular.filter((d) => d.matches("[data-veri-ayar]")).map(tus).join(""));
      ayarYer.innerHTML = kutular.filter((d) => !d.matches("[data-veri-ayar]")).map(tus).join("");
      for (const d of kutular) { d.open = false; d.hidden = true; }
      $("#yonetim").innerHTML = ""; $("#yonetim").append(kap);
      ayarServisCiz();
      return;
    }
    for (const d of veriAyar) d.remove();
    ayarServisCiz();
    if (uyeBolum === "ayar") uyeBolum = null;
    uyeBolumGoster(uyeBolum === undefined ? (bekleyen.length ? "onay" : null) : uyeBolum);
  }
  $("#yonetim").addEventListener("click", (e) => {
    if (e.target.closest("[data-uye-sms]")) { history.pushState({ yk: 1 }, "", "#smskod"); return smsKodlariAc(); }
    const b = e.target.closest("[data-uye-bolum]"); if (!b) return;
    uyeBolumGoster(uyeBolum === b.dataset.uyeBolum ? null : b.dataset.uyeBolum);
    if (uyeBolum) b.scrollIntoView({ block: "start", behavior: "smooth" });
    if (uyeBolum === "davet") bdListeCiz();
  });

  // ---------- Özel davet linki (2026-12-14): bütün görevler tek formdan ----------
  let bdSon = null; // son oluşturulan davet ya da kişisel link ({ kl: true, ... })
  // Kişiye özel link: WhatsApp / SMS kişinin telefonuna hazır açılır
  const klDugmeler = (t) => { const m = encodeURIComponent(kisiselMetni(t)), tel = t.telefon ? smsTel(t.telefon) : "";
    return `<div class="davet-tel">
      <a class="davet-dugme wa" href="https://wa.me/${tel.replace("+", "")}?text=${m}" target="_blank" rel="noopener">WhatsApp</a>
      <a class="davet-dugme sms" href="sms:${tel}${iosCihaz ? "&" : "?"}body=${m}">SMS</a>
      <button type="button" class="davet-dugme kopya" data-link-kopya="${m}">📋 Kopyala</button></div>`; };
  function kisiselListeHtml(tg) {
    const l = (tg || []).filter((t) => t.link && t.rol !== "baskan");
    if (!l.length) return "";
    return `<details class="kl-liste"><summary>📋 Gönderilen özel davet linkleri (${l.length})</summary>
      ${l.map((t) => `<div class="kl-satir"><span><b>${kac(t.ad)}</b><small>${kac(t.unvan)}${t.telefon ? ` · 📞 ${kac(t.telefon)}` : ""} · ${t.kullaniliyor ? "✔ Giriş yaptı" : "⏳ Henüz girmedi"}</small></span>${klDugmeler(t)}</div>`).join("")}</details>`;
  }
  const bdDurum = (d) => d.kullanildi_at ? `✅ Kullanıldı${d.kullanan_ad ? ` · ${kac(d.kullanan_ad)}` : ""}` : d.iptal_at ? "⛔ İptal edildi" : Date.parse(d.son_tarih) < Date.now() ? "⌛ Süresi doldu" : `⏳ Bekliyor · ${tarihSaat(d.son_tarih).slice(0, 10)} tarihine kadar`;
  function bdListeCiz() {
    const so = $("[data-bd-sonuc]"); if (!so) return;
    so.innerHTML = bdSon?.kl ? `<div class="bd-yeni">
        <p class="kl-hazir">${bdSon.yeni ? "✅" : "ℹ️"} <b>${kac(bdSon.ad)}</b> (${kac(bdSon.unvan)}) ${bdSon.yeni ? "için özel davet linki hazır." : "zaten kayıtlı; linki aşağıda. Telefonu güncellendi."} Gönderin:</p>
        ${klDugmeler(bdSon)}</div>` : "";
  }
  document.addEventListener("submit", async (e) => {
    const f = e.target.closest("[data-bd-form]"); if (!f) return;
    e.preventDefault();
    const d = f.querySelector("button[type=submit]"); d.disabled = true;
    try {
      const alici = f.alici.value.trim(), telefon = f.telefon.value.trim(), gorev = f.gorev.value;
      if (!gorev) throw new Error("Görevini seçin.");
      const r = await api("kisisel_link_olustur", { ad: alici, telefon, gorev, ortak_no: Number(f.ortak_no.value) || undefined });
      bdSon = { kl: true, ...r };
      try { const { tg } = await api("tg_listesi"); const k = $("[data-kl-liste]"); if (k) k.innerHTML = kisiselListeHtml(tg); } catch { /* liste eski kalır */ }
      f.reset(); f.ortak_no.value = ""; bdBulunanGizle(f);
      bdListeCiz(); mesaj("Özel davet linki hazır. WhatsApp ya da SMS ile gönderin.");
    } catch (err) { mesaj(err.message); }
    d.disabled = false;
  });
  // Ad yazılınca telefon kendiliğinden gelir (2026-12-14): ortak listesi ya da daha önce kayıtlı kişi
  let bdAdSaat = null, bdAdSira = 0;
  const bdBulunanGizle = (f) => { const k = f.querySelector("[data-bd-bulunan]"); if (k) { k.hidden = true; k.innerHTML = ""; } };
  const bdTelKoy = (f, tel, no) => { f.telefon.value = tel ? telefonYaz(tel) : ""; f.telefon.dataset.oto = "1"; f.ortak_no.value = no || ""; };
  document.addEventListener("input", (e) => {
    const f = e.target.closest("[data-bd-form]"); if (!f) return;
    if (e.target.name === "telefon") { delete f.telefon.dataset.oto; return; }
    if (e.target.name !== "alici") return;
    clearTimeout(bdAdSaat);
    if (f.telefon.dataset.oto) { f.telefon.value = ""; f.ortak_no.value = ""; delete f.telefon.dataset.oto; }
    bdBulunanGizle(f);
    const ad = f.alici.value.trim().replace(/\s+/g, " ");
    if (ad.split(" ").length < 2) return;
    bdAdSaat = setTimeout(async () => {
      const sira = ++bdAdSira;
      let r; try { r = await api("davet_ad_bul", { ad }); } catch { return; }
      if (sira !== bdAdSira || f.alici.value.trim().replace(/\s+/g, " ") !== ad) return;
      const k = f.querySelector("[data-bd-bulunan]"); if (!k) return;
      const elle = f.telefon.value.trim() && !f.telefon.dataset.oto; // YK Başkanı telefonu kendisi yazdıysa dokunulmaz
      const ortaklar = (r.ortaklar || []).map((o) => ({ ...o, telefonlar: ortakTelleri(o.no) }));
      if (ortaklar.length === 1) {
        const o = ortaklar[0];
        if (!elle) bdTelKoy(f, o.telefonlar?.[0] || r.kayitli?.telefon, o.no); else f.ortak_no.value = o.no;
        k.innerHTML = `✅ Ortak listesinde: <b>${kac(o.no)} No'lu ortak</b>${o.telefonlar?.length ? "" : " · listede cep telefonu yok, telefonu yazın"}`;
        k.hidden = false;
      } else if (ortaklar.length > 1) {
        k.innerHTML = `Bu adla ${ortaklar.length} ortak var, hangisi?<div class="bd-secenek">${ortaklar.map((o) => `<button type="button" class="kucuk-dugme" data-bd-ortak="${kac(o.no)}" data-bd-tel="${kac(o.telefonlar?.[0] || "")}">${kac(o.no)} No'lu${o.telefonlar?.[0] ? ` · ${kac(telefonYaz(o.telefonlar[0]))}` : ""}</button>`).join("")}</div>`;
        k.hidden = false;
      } else if (r.kayitli?.telefon) {
        if (!elle) bdTelKoy(f, r.kayitli.telefon, "");
        k.innerHTML = `ℹ️ Daha önce kayıtlı: <b>${kac(r.kayitli.unvan || "")}</b>`; k.hidden = false;
      } else {
        k.innerHTML = "Ortak listesinde bu ad yok; telefonu yazın."; k.hidden = false;
      }
    }, 500);
  });
  document.addEventListener("click", (e) => {
    const b = e.target.closest("[data-bd-ortak]"); if (!b) return;
    const f = b.closest("[data-bd-form]"); if (!f) return;
    bdTelKoy(f, b.dataset.bdTel, b.dataset.bdOrtak);
    const k = f.querySelector("[data-bd-bulunan]");
    k.innerHTML = `✅ Ortak listesinde: <b>${kac(b.dataset.bdOrtak)} No'lu ortak</b>${b.dataset.bdTel ? "" : " · listede cep telefonu yok, telefonu yazın"}`;
  });
  // ---------- Davet ve Ayarlar: YK Başkanının ayarları ----------
  let ayarServis = null; // düzenlenen servis saatleri
  function ayarServisCiz() {
    const k = $("[data-ayar-servis]"); if (!k) return;
    const liste = ayarServis || ayarlar.servis_saatleri || [];
    k.innerHTML = `<ul class="saat-duzen">${liste.map((x) => `<li>${kac(x)}<button type="button" data-ayar-saat-sil="${kac(x)}" aria-label="${kac(x)} seferini sil">✖</button></li>`).join("") || "<li class=\"bos\">Saat yok</li>"}</ul>
      <div class="saat-ekle"><input data-ayar-saat-yeni type="time" aria-label="Yeni sefer saati"><button type="button" class="kucuk-dugme" data-ayar-saat-ekle>＋ Saat ekle</button></div>
      ${ayarServis ? `<div class="dugmeler"><button type="button" class="ikincil" data-ayar-saat-vazgec>Vazgeç</button><button type="button" class="ana-dugme" data-ayar-saat-kaydet>💾 Kaydet</button></div>` : ""}`;
  }
  const pcLink = (anahtar) => `${SITE_ADRESI}?bilgisayar=${anahtar}`;
  const pcMetni = (rol, anahtar) => `Sporkent Asistan — ${BILGISAYAR_ADI[rol]} bilgisayar girişi

Bu link yalnızca sizin içindir, kimseyle paylaşmayın:
${pcLink(anahtar)}

1. Linki bilgisayarınızda Google Chrome ya da Microsoft Edge ile açın.
2. "🖥️ Bilgisayara kur" tuşuna basıp "Yükle"yi seçin. Masaüstünde Sporkent Asistan simgesi oluşur.
3. Adınızı ve size ait giriş kodunu yazıp "Giriş yap"a basın.

Sporkent İşletme Kooperatifi Yönetim Kurulu`;
  async function pcLinkleriCiz(yenile) {
    const k = $("[data-pc-linkler]"); if (!k) return;
    try {
      const r = await api("bilgisayar_linkleri", yenile ? { yenile } : {});
      k.innerHTML = [["baskan", "👑 YK Başkanı"], ["muhasebe", "🧾 Muhasebe"], ["tgbaskan", "🎖️ TG Başkanı"]].map(([rol, ad]) => `
        <div class="tg-link-kutu pc-link">
          <b>${ad} için bilgisayar linki</b>
          <div class="tg-link">${kac(pcLink(r[rol]).replace(/^https:\/\//, ""))}</div>
          <div class="davet-tel">
            <a class="davet-dugme wa" href="https://wa.me/?text=${encodeURIComponent(pcMetni(rol, r[rol]))}" target="_blank" rel="noopener">WhatsApp</a>
            <a class="davet-dugme sms" href="sms:?&body=${encodeURIComponent(pcMetni(rol, r[rol]))}">SMS</a>
            <button type="button" class="davet-dugme kopya" data-pc-kopya="${rol}" data-pc-anahtar="${kac(r[rol])}">📋 Kopyala</button></div>
          <button type="button" class="ikincil pc-yenile" data-pc-yenile="${rol}">🔄 Linki yenile (eskisi geçersiz olur)</button>
        </div>`).join("");
    } catch (e) { k.innerHTML = `<p class="hata">${kac(e.message)}</p>`; }
  }
  $("#yonetim").addEventListener("toggle", (e) => {
    if (e.target.matches?.("[data-ayar-pc]") && e.target.open) pcLinkleriCiz();
    // Ayar kutusu başlığından kapatılınca kutu gizlenir, tuşun seçimi kalkar
    if (e.target.matches?.("details.ayar-kutu") && !e.target.open && $("#yonetim [data-ayar-tuslari]")) {
      e.target.hidden = true;
      const i = [...$("#yonetim").querySelectorAll("details.ayar-kutu")].indexOf(e.target);
      $(`#yonetim [data-ayar-tus="${i}"]`)?.classList.remove("secili");
    }
  }, true);
  $("#yonetim").addEventListener("click", (e) => {
    const t = e.target.closest("[data-ayar-tus]"); if (!t) return;
    const kutular = [...$("#yonetim").querySelectorAll("details.ayar-kutu")], d = kutular[Number(t.dataset.ayarTus)];
    const acik = t.classList.contains("secili");
    for (const x of kutular) { x.open = false; x.hidden = true; }
    for (const x of $("#yonetim").querySelectorAll("[data-ayar-tus]")) x.classList.remove("secili");
    if (acik || !d) return;
    t.classList.add("secili"); d.hidden = false; d.open = true;
    setTimeout(() => d.scrollIntoView({ behavior: "smooth", block: "start" }), 50);
  });
  $("#yonetim").addEventListener("click", async (e) => {
    const b = e.target.closest("button"); if (!b) return;
    if (b.matches("[data-ykiletisim-git]")) { history.pushState({ uyeler: 1 }, "", "#yk-iletisim"); return ykIletisimAc("yk"); }
    if (b.dataset.pcKopya) {
      try { await navigator.clipboard.writeText(pcMetni(b.dataset.pcKopya, b.dataset.pcAnahtar)); mesaj("Bilgisayar linki ve açıklaması kopyalandı."); }
      catch { mesaj("Kopyalanamadı; WhatsApp ya da SMS düğmesini kullanın."); }
    } else if (b.dataset.pcYenile) {
      if (!confirm(`${BILGISAYAR_ADI[b.dataset.pcYenile]} için yeni link hazırlansın mı? Eski link çalışmaz; o linkle kurulmuş bilgisayar bir sonraki açılışta girişten çıkar.`)) return;
      b.disabled = true; await pcLinkleriCiz(b.dataset.pcYenile); mesaj("Yeni link hazırlandı.");
    } else if (b.matches("[data-ayar-saat-sil]")) {
      ayarServis = (ayarServis || [...(ayarlar.servis_saatleri || [])]).filter((x) => x !== b.dataset.ayarSaatSil); ayarServisCiz();
    } else if (b.matches("[data-ayar-saat-ekle]")) {
      const v = $("[data-ayar-saat-yeni]").value; if (!v) return mesaj("Önce saati seçin.");
      const l = ayarServis || [...(ayarlar.servis_saatleri || [])];
      if (l.includes(v)) return mesaj("Bu saat zaten var.");
      ayarServis = [...l, v].sort(); ayarServisCiz();
    } else if (b.matches("[data-ayar-saat-vazgec]")) { ayarServis = null; ayarServisCiz(); }
    else if (b.matches("[data-ayar-saat-kaydet]")) {
      b.disabled = true;
      try { const r = await api("servis_saat_kaydet", { saatler: ayarServis }); ayarlar.servis_saatleri = r.saatler; sakla.koy("sk_servis_saat", r.saatler); ayarServis = null; ayarServisCiz(); mesaj("Servis saatleri kaydedildi."); }
      catch (err) { mesaj(err.message); b.disabled = false; }
    }
  });
  $("#yonetim").addEventListener("submit", async (e) => {
    const f = e.target.closest("[data-ayar-form]"); if (!f) return;
    e.preventDefault();
    const d = f.querySelector("button[type=submit]"); d.disabled = true;
    try {
      if (f.dataset.ayarForm === "devriye") {
        await api("devriye_mesai", { bas: f.bas.value, bit: f.bit.value });
        ayarlar.devriye_mesai = `${f.bas.value}-${f.bit.value}`; mesaj("Devriye mesai saatleri kaydedildi.");
      } else if (f.dataset.ayarForm === "restoran") {
        const x = await api("restoran_tel", { tel: f.tel.value }); ayarlar.restoran_tel = x.tel; mesaj(`Sipariş telefonu kaydedildi: ${x.tel}`);
      }
    } catch (err) { mesaj(err.message); }
    d.disabled = false;
  });

  // ---------- Ortağa davet (YK Başkanı) ----------
  // Ortaklar ve ortak yakınları için tek link: seçim ekranında yalnızca "Kooperatif Ortağıyım" ve "Ortağın Yakınıyım" çıkar
  const UYGULAMA_ADRESI = "https://sporkentisletmekooperatifi.github.io/?giris=ortaklar";
  // Bütün ortaklara tek mesaj: kod yok, kooperatifte kayıtlı telefonla hemen girilir
  const SITE_ADRESI = "https://sporkentisletmekooperatifi.github.io/";
  const genelDavetMetni = `Sporkent Asistan kurulum linki (ortaklar ve ortak yakınları):
${UYGULAMA_ADRESI}`;
  // Sade link kartı: başlık, link, WhatsApp / SMS / Kopyala
  const sadeLinkKarti = (baslik, url, metin) => `<div class="tg-link-kutu link-karti">
      <b>${baslik}</b>
      <div class="tg-link">${kac(url.replace(/^https:\/\//, ""))}</div>
      <div class="davet-tel">
        <a class="davet-dugme wa" href="https://wa.me/?text=${encodeURIComponent(metin)}" target="_blank" rel="noopener">WhatsApp</a>
        <a class="davet-dugme sms" href="sms:?&body=${encodeURIComponent(metin)}">SMS</a>
        <button type="button" class="davet-dugme kopya" data-link-kopya="${encodeURIComponent(metin)}">📋 Kopyala</button></div>
    </div>`;
  document.addEventListener("click", async (e) => {
    const b = e.target.closest("[data-link-kopya]"); if (!b) return;
    try { await navigator.clipboard.writeText(decodeURIComponent(b.dataset.linkKopya)); mesaj("Link kopyalandı."); }
    catch { mesaj("Kopyalanamadı; WhatsApp ya da SMS düğmesini kullanın."); }
  });
  document.addEventListener("click", async (e) => {
    if (!e.target.closest(".genel-davet-kopyala")) return;
    try { await navigator.clipboard.writeText(genelDavetMetni); mesaj("Genel davet mesajı kopyalandı."); }
    catch { mesaj("Kopyalanamadı; WhatsApp ya da SMS düğmesini kullanın."); }
  });
  const davetMetni = (r) => `Sayın Ortağımız,

SPORKENT ASİSTAN uygulamasına aşağıdaki bağlantıdan katılabilirsiniz:

${UYGULAMA_ADRESI}

1. Bağlantıya dokunun, açılan sayfada "📲 Ana Ekrana Ekle" düğmesine basın. (iPhone'da bu düğme yerine adımlar çıkar; ekrandaki adımları izleyin.)
2. Telefonunuzun ana ekranındaki Sporkent simgesinden uygulamayı açın.
3. "Kooperatif Ortağıyım" seçeneğine dokunun. Adınızı soyadınızı, ortaklık numaranızı (${r.no}), kooperatifte kayıtlı cep telefonu numaranızı ve aşağıdaki davet kodunu yazıp "Kayıt ol"a basın.

Davet kodunuz: ${r.kod.slice(0, 3)} ${r.kod.slice(3)}
(Bu kod yalnızca size özeldir, ${r.gun} gün geçerlidir. Kimseyle paylaşmayın.)

Kayıt olduktan sonra muhasebe, kooperatifte kayıtlı telefonunuza SMS ile 6 haneli bir giriş kodu gönderir; kodu uygulamaya yazınca uygulama açılır. Muhasebe kodları mesai saatleri içinde gönderir. Kooperatif bu kodu sizden asla istemez, kimseyle paylaşmayın.

Sporkent İşletme Kooperatifi Yönetim Kurulu`;

  // Davet kodu: her basışta yeni kod üretilir, öncekiler geçersiz olur
  $("#yonetim").addEventListener("click", async (e) => {
    const b = e.target.closest(".davet-hazirla"); if (!b) return;
    const kutu = b.closest(".davet-kisi"); const no = Number(kutu.dataset.no);
    b.disabled = true;
    try {
      const { kod, gun } = await api("davet_kodu", { ortak_no: no });
      const duz = davetMetni({ no, kod, gun });
      const metin = encodeURIComponent(duz);
      b.textContent = "🔑 Yeni kod hazırla (öncekini geçersiz kılar)";
      kutu.querySelector(".davet-gonder").innerHTML = `<div class="davet-hazir">
          <div class="davet-satir"><span>Link</span><b>${kac(UYGULAMA_ADRESI.replace(/^https:\/\//, ""))}</b></div>
          <div class="davet-satir"><span>Davet kodu</span><b class="davet-kod-sayi">${kod.slice(0, 3)} ${kod.slice(3)}</b></div>
          <small>Link ve kod aşağıdaki mesajın içinde birlikte gider.</small>
        </div>
        <details class="davet-onizle"><summary>Gidecek mesajı göster</summary><pre>${kac(duz)}</pre></details>
        <button type="button" class="ikincil davet-kopyala" style="width:100%;margin-top:8px">📋 Mesajı kopyala</button>
        <div class="davet-tel">
          <a class="davet-dugme wa" href="https://wa.me/?text=${metin}" target="_blank" rel="noopener">WhatsApp ile gönder</a>
          <a class="davet-dugme sms" href="sms:?&body=${metin}">SMS ile gönder</a></div>`;
    } catch (err) { mesaj(err.message); } finally { b.disabled = false; }
  });
  $("#yonetim").addEventListener("click", async (e) => {
    const b = e.target.closest(".davet-kopyala"); if (!b) return;
    const metin = b.closest(".davet-kisi").querySelector(".davet-onizle pre").textContent;
    try { await navigator.clipboard.writeText(metin); mesaj("Mesaj kopyalandı. WhatsApp'ta sohbete yapıştırabilirsiniz."); }
    catch { mesaj("Kopyalanamadı; WhatsApp ya da SMS düğmesini kullanın."); }
  });

  // Kişisel link (2026-12-14): her YK / TG / DK üyesine, animatöre, restoran yetkilisine kendi kodlu linki
  const kisiselMetni = (t) => `Sayın ${t.ad},
Sporkent Asistan özel davetiniz (${t.unvan}):
${SITE_ADRESI}?k=${t.link}

1. Linke dokunun.
2. Telefonunuzda Sporkent simgesi yoksa "Ana Ekrana Ekle"ye dokunun. (iPhone'da: alttaki Paylaş → Ana Ekrana Ekle)
3. Ana ekrandaki Sporkent simgesini açın, "YK Başkanından giriş kodu iste"ye dokunun ve açılan mesajı gönderin.
4. Size SMS ile gelen 6 haneli kodu yazın.
Davet kodu sorulursa: ${t.link}`;
  // TG / YK üyesine davet: TG giriş linki + şahsi kod
  const TG_ADRESI = "https://sporkentisletmekooperatifi.github.io/?giris=tg";
  const tgLinkMetni = `Sporkent Asistan kurulum linki (TG ve YK üyeleri):
${TG_ADRESI}`;

  $("#yonetim").addEventListener("click", async (e) => {
    if (!e.target.closest(".tg-link-kopyala")) return;
    try { await navigator.clipboard.writeText(tgLinkMetni); mesaj("TG davet mesajı kopyalandı."); }
    catch { mesaj("Kopyalanamadı; WhatsApp ya da SMS düğmesini kullanın."); }
  });

  let davetZamani = null;
  $("#yonetim").addEventListener("input", (e) => {
    if (e.target.id !== "davet-ara") return;
    clearTimeout(davetZamani);
    const q = e.target.value.trim();
    const kutu = $("#davet-sonuc");
    if (!q) { kutu.innerHTML = ""; return; }
    davetZamani = setTimeout(async () => {
      kutu.innerHTML = `<p class="ipucu">Aranıyor…</p>`;
      try {
        const { sonuc } = await api("rehber_ara", { q });
        if ($("#davet-ara")?.value.trim() !== q) return;
        kutu.innerHTML = sonuc.length ? sonuc.map((r) => {
          const durum = r.durum === "onayli" ? `<span class="davet-durum katildi">✔ Uygulamada</span>`
            : r.durum === "bekliyor" ? `<span class="davet-durum bekliyor">⏳ Onay bekliyor</span>` : "";
          return `<div class="davet-kisi" data-no="${kac(r.no)}">
            <div><b>${kac(r.no)} numaralı ortak</b> ${durum}</div>
            <p class="ipucu">Davet kodu hazırlanınca mesajı bu ortağın <b>kooperatifte kayıtlı telefonuna</b> gönderin.</p>
            <button type="button" class="ikincil davet-hazirla" style="width:100%">🔑 Davet kodu hazırla</button>
            <div class="davet-gonder"></div>
          </div>`;
        }).join("") : `<p class="ipucu">${/\p{L}/u.test(q) ? "Bu isimde ortak bulunamadı. Adın ya da soyadın tamamını, listedeki gibi yazın." : q.replace(/\D/g, "").length >= 7 ? "Bu telefon numarası ortak listesinde kayıtlı değil." : "Bu ortaklık numarası listede yok."}</p>`;
      } catch (err) { kutu.innerHTML = `<p class="hata">${kac(err.message)}</p>`; }
    }, 350);
  });

  $("#yonetim").addEventListener("click", async (e) => {
    const b = e.target.closest("[data-eylem]"); if (!b) return;
    const { eylem, hedef } = b.dataset;
    if (eylem === "sms_git") { history.pushState({ yk: 1 }, "", "#smskod"); return smsKodlariAc(); }
    let veri = { hedef };
    const ad = b.closest(".uye")?.querySelector("b")?.textContent || "";
    if (eylem === "uye_cikar" && !confirm(`${ad} gruptan çıkarılsın mı? Bu telefon bir daha giremez (geri alabilirsiniz).`)) return;
    if (eylem === "yonetici_degistir") {
      const kim = $("#devret-kim");
      if (!kim.value) return mesaj("Yeni Yönetim Kurulu Başkanını seçin.");
      const kimAd = kim.selectedOptions[0].textContent;
      if (!confirm(`Yönetim Kurulu Başkanlığı ${kimAd} kişisine devredilsin mi? Siz artık YK Başkanı olmayacaksınız. Bunu yalnızca yeni başkan geri verebilir.`)) return;
      b.disabled = true;
      try {
        const r = await api("yonetici_degistir", { hedef: kim.value, eski_rol: $("#devret-rol").value });
        oturum.rol = r.rol; sakla.koy("sk_oturum", oturum);
        history.replaceState(null, "", location.pathname);
        goster("liste"); listeCiz();
        mesaj("Başkanlık devredildi. Yeni başkana haber gitti.");
      } catch (err) { mesaj(err.message); b.disabled = false; }
      return;
    }
    if (eylem === "uye_sil" && !confirm(`${ad} listeden silinsin mi?`)) return;
    if (eylem === "varsayilan_sure") {
      const gun = prompt("Yeni işler kaç günde yapılsın? (1 ile 60 arası)");
      if (!gun) return;
      veri = { gun: Number(gun) };
    }
    if (eylem === "kod_degistir") {
      const yeni = prompt(`${ROL_ADI[hedef]} için yeni kod (en az 6 karakter, boşluksuz):`);
      if (!yeni) return;
      veri = { rol: hedef, yeni: yeni.trim() };
    }
    if (eylem === "hepsini_sil") {
      const onay = prompt("Bütün kayıtlar ve fotoğraflar silinecek. Onaylamak için büyük harflerle SİL yazın:");
      if (onay === null) return;
      veri = { onay: onay.trim().toLocaleUpperCase("tr-TR") };
    }
    b.disabled = true;
    try {
      await api(eylem, veri);
      mesaj({ uye_onayla: "Onaylandı, kişiye haber gitti.", uye_cikar: "Gruptan çıkarıldı.", uye_geri_al: "Gruba geri alındı.",
        uye_sil: "Silindi.", kod_degistir: "Kod değiştirildi.", hepsini_sil: "Tüm kayıtlar silindi.",
        varsayilan_sure: "Yeni işlerin süresi değiştirildi." }[eylem]);
      if (eylem === "hepsini_sil") { kayitlar = []; }
      await yonetimAc();
    } catch (err) { mesaj(err.message); b.disabled = false; }
  });



  // ---------- Günlük / haftalık görev programı ----------
  // Müdür ve şef bugünün ve bu haftanın kalemlerini işaretler; YK Başkanı ve yönetim kurulu izler.
  let gorevSekme = "gunluk";
  let gorevVeri = null;
  const gunYazisi = (g) => new Date(g + "T00:00:00").toLocaleDateString("tr-TR");
  const saatYazisi = (t) => new Date(t).toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit" });
  const haftaSonu = (g) => { const d = new Date(g + "T00:00:00"); d.setDate(d.getDate() + 6); return d.toLocaleDateString("tr-TR"); };

  // Sekmeler: gunluk = Devriye, kontrol = Günlük Kontrol, haftalik = Haftalık Kontrol (eski "#gorevler-isler" bildirimi Devriye'yi açar)
  const GOREV_HASH = { gunluk: "#gorevler", kontrol: "#gorevler-kontrol", haftalik: "#gorevler-haftalik" };
  function gorevHashSekme(h) { return Object.keys(GOREV_HASH).find((k) => GOREV_HASH[k] === h) || "gunluk"; }
  async function gorevlerAc(sekme = gorevSekme, gun) {
    if (!gorevGorur()) return;
    gorevSekme = sekme;
    const hash = GOREV_HASH[sekme] || "#gorevler";
    if (location.hash !== hash) history.replaceState(history.state, "", hash);
    goster("gorevler");
    if (!gorevVeri) $("#gorevler").innerHTML = `<p class="bos">Yükleniyor…</p>`;
    try { gorevVeri = await api("gorevler", gun ? { gun } : {}); gorevCiz(); }
    catch (e) { $("#gorevler").innerHTML = `<p class="hata">${kac(e.message)}</p>`; }
  }

  function gorevCiz() {
    if (gorevSekme === "kontrol") return kontrolCiz();
    const v = gorevVeri, p = v.program[gorevSekme];
    const gunluk = gorevSekme === "gunluk";
    const donem = gunluk ? v.gun : v.hafta;
    const isaret = new Map(v.isaretler.filter((x) => x.tur === gorevSekme).map((x) => [x.kalem, x]));
    const toplam = gunluk ? v.gecmis.gunlukToplam : v.gecmis.haftalikToplam;
    const guncel = gunluk ? v.gun === v.bugun : v.hafta === v.buHafta;
    const duzenler = v.isaretleyebilir && guncel;
    const dv = v.devriye;
    const ugranan = dv ? new Set(dv.turlar.map((t) => t.ad)).size : 0;
    const yapilan = gunluk ? ugranan : isaret.size;
    let no = 0;
    $("#gorevler").innerHTML = `
      <button class="geri geri-tam" data-geri-yk><span class="geri-ok" aria-hidden="true">←</span> Geri</button>
      ${gunluk ? "" : `<p class="gorev-donem">Hafta: ${gunYazisi(donem)} – ${haftaSonu(donem)} · <b>${yapilan} / ${toplam} yapıldı</b></p>
      <div class="gorev-cubuk"><span style="width:${toplam ? Math.round((yapilan / toplam) * 100) : 0}%"></span></div>`}
      ${!guncel ? `<p class="bilgi">Geçmiş ${gunluk ? "gün" : "hafta"}: yalnızca görüntüleme. <button type="button" class="kucuk-dugme" data-gun="">${gunluk ? "Bugüne" : "Bu haftaya"} dön</button></p>` : ""}
      ${gunluk ? devriyeGovde(dv) : `
      ${!v.isaretleyebilir ? `<p class="ipucu">Görevleri müdür ve şef işaretler; siz kimin, ne zaman yaptığını görürsünüz.</p>`
        : `<p class="ipucu">Yaptığınız kalemin üstüne dokunun, "yapıldı" işaretlensin. Yanlışlıkla işaretlediyseniz tekrar dokunun.</p>`}
      <p class="ipucu">${kac(p.giris)}</p>
      ${p.bolumler.map((b) => `
        ${b.baslik ? `<h2 class="gorev-bolum">${b.harf}. ${kac(b.baslik)}${b.saat ? ` <small>(${b.saat})</small>` : ""}</h2>` : ""}
        ${b.kalemler.map((k) => {
          const i = isaret.get(k.id); no++;
          return `<button type="button" class="gorev ${i ? "yapildi" : ""}" data-kalem="${k.id}" ${duzenler ? "" : "disabled"}>
            <span class="gorev-no">${i ? "✓" : no}</span>
            <span><b>${kac(k.baslik)}</b><small>${kac(k.aciklama)}</small>
              ${i ? `<em>✓ Yapıldı · ${kac(i.ad || "")} · ${gunluk ? "" : gunYazisi(i.isaret_at.slice(0, 10)) + " "}${saatYazisi(i.isaret_at)}</em>` : ""}</span>
          </button>`;
        }).join("")}`).join("")}`}
      ${v.gecmisGorur ? `<h2>Geçmiş ${gunluk ? "günler" : "haftalar"}</h2>
      <div class="gorev-gecmis">
        ${(gunluk ? v.gecmis.gunler : v.gecmis.haftalar).map((x) => `<button type="button" data-gun="${x.donem}" class="${x.donem === donem ? "secili" : ""} ${x.yapilan === toplam ? "tam" : x.yapilan ? "" : "bos-gun"}">
          ${gunluk ? gunYazisi(x.donem).slice(0, 5) : gunYazisi(x.donem).slice(0, 5) + "–" + haftaSonu(x.donem).slice(0, 5)}<br><b>${x.yapilan}/${toplam}</b></button>`).join("")}
      </div>` : ""}`;
    devriyeHaritaKur(gunluk ? dv : null);
  }

  // ---------- Günlük Kontrol: müdür / şef işaretler, isterse fotoğraf ekler ----------
  function kontrolCiz() {
    const v = gorevVeri, p = v.program.kontrol;
    const isaret = new Map(v.isaretler.filter((x) => x.tur === "kontrol").map((x) => [x.kalem, x]));
    const toplam = v.gecmis.kontrolToplam, yapilan = isaret.size;
    const guncel = v.gun === v.bugun, duzenler = v.isaretleyebilir && guncel;
    // Kalem düzenleme (ad, sıra, sil, ekle) yalnız Ayarlar ve Veri Girişi'nden açılınca (2026-12-01, kullanıcı isteği)
    const kalemDuzenler = yonetici() && veriGirisi && guncel;
    const fotoDugme = (id, yazi) => `<label class="kontrol-foto-dugme"><input type="file" accept="image/*" data-kontrol-foto="${id}" hidden><span>${yazi}</span></label>`;
    let no = 0;
    $("#gorevler").innerHTML = `
      <button class="geri geri-tam" data-geri-yk><span class="geri-ok" aria-hidden="true">←</span> Geri</button>
      <p class="gorev-donem">${gunYazisi(v.gun)} · <b>${yapilan} / ${toplam} yapıldı</b></p>
      <div class="gorev-cubuk"><span style="width:${toplam ? Math.round((yapilan / toplam) * 100) : 0}%"></span></div>
      ${!guncel ? `<p class="bilgi">Geçmiş gün: yalnızca görüntüleme. <button type="button" class="kucuk-dugme" data-gun="">Bugüne dön</button></p>` : ""}
      <p class="ipucu">${duzenler ? "Yapılan işin altındaki <b>✓ Yapıldı</b>'ya dokunun. İsterseniz <b>📷 Fotoğrafla</b> ile fotoğraf da ekleyin."
        : "Listeyi müdür ve şef işaretler; siz kimin, ne zaman yaptığını ve fotoğrafları görürsünüz."}</p>
      ${kalemDuzenler ? `<p class="kontrol-duzen-not">✏️ Kalemleri siz düzenlersiniz: adını değiştirmek, sırasını değiştirmek ya da silmek için kalemin üstündeki tuşları kullanın; yeni kalemi en alttan ekleyin.</p>` : ""}
      ${p.bolumler.flatMap((b) => b.kalemler).map((k, ki, tumu) => {
        const i = isaret.get(k.id); no++;
        const kalemDuzen = kalemDuzenler ? `<div class="kontrol-kalem-duzen">
            <button type="button" class="kucuk-dugme" data-kalem-islem="degistir" data-kalem-id="${k.id}" data-kalem-ad="${kac(k.baslik)}">✏️ Adını değiştir</button>
            <button type="button" class="kucuk-dugme" data-kalem-islem="yukari" data-kalem-id="${k.id}" ${ki === 0 ? "disabled" : ""} aria-label="Yukarı taşı">⬆</button>
            <button type="button" class="kucuk-dugme" data-kalem-islem="asagi" data-kalem-id="${k.id}" ${ki === tumu.length - 1 ? "disabled" : ""} aria-label="Aşağı taşı">⬇</button>
            <button type="button" class="kucuk-dugme tehlike" data-kalem-islem="sil" data-kalem-id="${k.id}" data-kalem-ad="${kac(k.baslik)}">🗑 Sil</button></div>` : "";
        return `<div class="kontrol ${i ? "yapildi" : ""}">${kalemDuzen}
          <div class="kontrol-ust"><span class="gorev-no">${i ? "✓" : no}</span>
            <span><b>${kac(k.baslik)}</b>${i ? `<em>✓ Yapıldı · ${kac(i.ad || "")} · ${saatYazisi(i.isaret_at)}</em>` : `<small class="kontrol-bekliyor">Henüz işaretlenmedi</small>`}</span></div>
          ${i?.foto_url ? `<button type="button" class="kontrol-resim" data-resim="${kac(i.foto_url)}" aria-label="Fotoğrafı tam ekran aç"><img src="${kac(i.foto_url)}" alt="${kac(k.baslik)} fotoğrafı"></button>` : ""}
          ${!duzenler ? "" : i
            ? `<div class="kontrol-dugmeler">${i.foto_url ? "" : fotoDugme(k.id, "📷 Fotoğraf ekle")}<button type="button" class="kucuk-dugme kontrol-kaldir" data-kontrol-kaldir="${k.id}">İşareti kaldır</button></div>`
            : `<div class="kontrol-dugmeler"><button type="button" class="ana-dugme" data-kontrol-yap="${k.id}">✓ Yapıldı</button>${fotoDugme(k.id, "📷 Fotoğrafla")}</div>`}
        </div>`;
      }).join("")}
      ${kalemDuzenler ? `<button type="button" class="ana-dugme kontrol-kalem-ekle" data-kalem-islem="ekle">➕ Kontrol kalemi ekle</button>` : ""}
      ${v.gecmisGorur ? `<h2>Geçmiş günler</h2>
      <div class="gorev-gecmis">
        ${v.gecmis.kontrolGunler.map((x) => `<button type="button" data-gun="${x.donem}" class="${x.donem === v.gun ? "secili" : ""} ${x.yapilan === toplam ? "tam" : x.yapilan ? "" : "bos-gun"}">
          ${gunYazisi(x.donem).slice(0, 5)}<br><b>${x.yapilan}/${toplam}</b></button>`).join("")}
      </div>` : ""}`;
    devriyeHaritaKur(null);
  }

  // Yönetim Kurulu Başkanı: Günlük Kontrol kalemi ekle / adını değiştir / sırala / sil
  $("#gorevler").addEventListener("click", async (e) => {
    const b = e.target.closest("[data-kalem-islem]"); if (!b) return;
    const islem = b.dataset.kalemIslem, id = b.dataset.kalemId, eskiAd = b.dataset.kalemAd || "";
    let baslik;
    if (islem === "ekle") { baslik = prompt("Yeni kontrol kaleminin adı (örn. Otopark temizliği):", ""); if (!baslik?.trim()) return; }
    if (islem === "degistir") { baslik = prompt("Kalemin yeni adı:", eskiAd); if (!baslik?.trim() || baslik.trim() === eskiAd) return; }
    if (islem === "sil" && !confirm(`“${eskiAd}” kontrol listesinden silinsin mi? Geçmiş günlerdeki işaretler kayıtlarda kalır.`)) return;
    b.disabled = true;
    try {
      gorevVeri = await api("kontrol_kalem", { islem, id, baslik: baslik?.trim() });
      mesaj({ ekle: "Kalem eklendi. Müdür ve şefin listesinde de görünür.", degistir: "Kalemin adı değiştirildi.", sil: "Kalem silindi." }[islem] || "Sıra değiştirildi.");
      gorevCiz();
    } catch (err) { mesaj(err.message); b.disabled = false; }
  });
  async function kontrolIsaretle(kalem, yapildi, foto) {
    try { gorevVeri = await api("gorev_isaretle", { kalem, yapildi, ...(foto ? { foto } : {}) }); if (gorevSekme === "kontrol") gorevCiz(); }
    catch (err) { mesaj(err.message); if (gorevSekme === "kontrol") gorevCiz(); }
  }
  $("#gorevler").addEventListener("click", async (e) => {
    const r = e.target.closest("[data-resim]"); if (r) return resimGoster(r.dataset.resim);
    const y = e.target.closest("[data-kontrol-yap]");
    if (y) { y.disabled = true; y.textContent = "Kaydediliyor…"; return kontrolIsaretle(y.dataset.kontrolYap, true); }
    const k = e.target.closest("[data-kontrol-kaldir]");
    if (k) {
      if (!confirm('Bu işin "yapıldı" işareti kaldırılsın mı? Varsa fotoğrafı da silinir.')) return;
      k.disabled = true; return kontrolIsaretle(k.dataset.kontrolKaldir, false);
    }
  });
  $("#gorevler").addEventListener("change", async (e) => {
    const g = e.target.closest("[data-kontrol-foto]"); if (!g) return;
    const f = g.files?.[0]; if (!f) return;
    const etiket = g.nextElementSibling; etiket.textContent = "Fotoğraf yükleniyor…";
    for (const b of document.querySelectorAll("#gorevler .kontrol-dugmeler button")) b.disabled = true;
    try {
      const yol = await fotoYukle(await kucult(f), "kontrol");
      await kontrolIsaretle(g.dataset.kontrolFoto, true, yol);
    } catch (err) { mesaj(err.message); gorevCiz(); }
  });

  $("#gorevler").addEventListener("click", async (e) => {
    const sekme = e.target.closest("[data-sekme]");
    if (sekme) {
      gorevSekme = sekme.dataset.sekme;
      history.replaceState(history.state, "", gorevSekme === "haftalik" ? "#gorevler-haftalik" : "#gorevler");
      yeniEkranAcildi("gorevler");
      return gorevCiz();
    }
    const gunB = e.target.closest("[data-gun]");
    if (gunB) return gorevlerAc(gorevSekme, gunB.dataset.gun || undefined);
    const b = e.target.closest("[data-kalem]"); if (!b || b.disabled) return;
    const yapildi = !b.classList.contains("yapildi");
    if (!yapildi && !confirm('Bu kalemin "yapıldı" işareti kaldırılsın mı?')) return;
    b.disabled = true;
    try { gorevVeri = await api("gorev_isaretle", { kalem: b.dataset.kalem, yapildi }); gorevCiz(); }
    catch (err) { mesaj(err.message); b.disabled = false; }
  });
  // Eski "#devriye" adresi: Günlük Devriye'ye gider
  const devriyeAc = (gun) => gorevlerAc("gunluk", gun);

  // ---------- Devriye izi: "Devriyeyi Başlat" ile "Devriyeyi Bitir" arasında konum kaydı ----------
  // Konum yalnızca bu aralıkta, mesai saatinde ve devriye alanında alınır. Noktalar telefonda birikir,
  // internet olunca topluca gönderilir. Ekran açık tutulur; uygulama arka plana düşerse kesinti kaydedilir.
  const IZ_ANAHTAR = "sk_devriye_izi", IZ_ARALIK_MS = 12000, IZ_ADIM_M = 10, IZ_DOGRULUK_M = 30, IZ_KOPUK_MS = 90000, IZ_GIZLI_MS = 15000;
  const trSaat = () => { const p = new Intl.DateTimeFormat("tr-TR", { timeZone: "Europe/Istanbul", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date());
    return Number(p.find((x) => x.type === "hour").value) % 24 + Number(p.find((x) => x.type === "minute").value) / 60; };
  const mesaiBilgi = () => gorevVeri?.devriye?.mesai || sakla.al("sk_mesai") || { bas: 8, bit: 18, metin: "08:00–18:00" };
  const mesaideMi = () => { const m = mesaiBilgi(), h = trSaat(); return h >= m.bas && h < m.bit; };
  // Site sınırı: YK Başkanının çizdiği çokgen [[enlem, boylam], ...]; içinde ya da kenara 30 m'den yakınsa kaydedilir
  const SINIR_PAYI_M = 30;
  const siteSiniri = () => gorevVeri?.devriye?.sinir || sakla.al("sk_sinir") || null;
  function sinirIcinde(sn, lat, lng) {
    let ic = false;
    for (let i = 0, j = sn.length - 1; i < sn.length; j = i++) {
      const [yi, xi] = sn[i], [yj, xj] = sn[j];
      if ((yi > lat) !== (yj > lat) && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) ic = !ic;
    }
    return ic;
  }
  function sinirKenari(sn, lat, lng) {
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
  const alanIcinde = (lat, lng) => { const sn = siteSiniri(); return !sn || sinirIcinde(sn, lat, lng) || sinirKenari(sn, lat, lng) <= SINIR_PAYI_M; };
  const metre = (a, b) => { const kx = 111320 * Math.cos((a[0] * Math.PI) / 180); return Math.hypot((b[1] - a[1]) * kx, (b[0] - a[0]) * 110540); };
  const izSure = (ms) => { const dk = Math.max(0, Math.round(ms / 60000)); return dk < 60 ? `${dk} dk` : `${Math.floor(dk / 60)} sa ${dk % 60} dk`; };
  const kmYazisi = (m) => m >= 1000 ? (m / 1000).toFixed(2).replace(".", ",") + " km" : Math.round(m) + " m";

  // iz: { tur, basla, son:[lat,lng,t], kuyruk:[{z,lat,lng,d,k}], cizgi:[[lat,lng,k]], mesafe, sayi, kopukSonraki, kesinti, gizli, bitis, neden, uyarilar:[[bas,bit]] }
  let iz = sakla.al(IZ_ANAHTAR);
  let izIzle = null, izZaman = null, izKilit = null, izGonderiliyor = false, izSonDurum = "";
  const izSakla = () => { if (iz) sakla.koy(IZ_ANAHTAR, iz); else sakla.sil(IZ_ANAHTAR); };
  const izSuruyor = () => !!iz && !iz.bitis;
  const izYapar = () => ["mudur", "sef"].includes(oturum?.rol);

  // Ekranı açık tutma: önce Wake Lock. iPhone'da ana ekran uygulamasında Wake Lock eski iOS sürümlerinde
  // hata vermeden çalışmayabildiği için ayrıca görünmez, sessiz, döngüde oynayan küçük bir video da çalışır.
  let izUyanik = null, izEkranYontemi = "";
  const iPhoneMu = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (/macintosh/i.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
  function izVideoBaslat() {
    if (!izUyanik) {
      const v = document.createElement("video");
      v.src = "veri/uyanik.mp4"; v.muted = true; v.loop = true; v.playsInline = true;
      v.setAttribute("muted", ""); v.setAttribute("playsinline", ""); v.setAttribute("aria-hidden", "true");
      v.className = "iz-uyanik"; document.body.appendChild(v); izUyanik = v;
    }
    const p = izUyanik.play();
    if (p) p.then(() => { if (!izKilit || iPhoneMu()) izEkranYontemi = izKilit ? "kilit" : "video"; izDurumYaz(); }).catch(() => {});
  }
  async function izEkranAcik() {
    if (document.visibilityState !== "visible") return;
    try {
      if ("wakeLock" in navigator && !izKilit) {
        izKilit = await navigator.wakeLock.request("screen");
        izKilit.addEventListener("release", () => { izKilit = null; if (!izUyanik || izUyanik.paused) izEkranYontemi = ""; izDurumYaz(); });
      }
    } catch { izKilit = null; }
    if (izKilit) izEkranYontemi = "kilit";
    if (!izKilit || iPhoneMu()) izVideoBaslat();
    izDurumYaz();
  }
  const cihazTuru = () => {
    const u = navigator.userAgent, ios = u.match(/OS (\d+)[_.](\d+)/), an = u.match(/Android (\d+(?:\.\d+)?)/);
    return iPhoneMu() ? `iPhone · iOS ${ios ? ios[1] + "." + ios[2] : "?"}` : an ? `Android ${an[1]}` : "Diğer";
  };
  // ---------- Konum denetimi (2026-12-16): konum alınmadan devriye başlamaz; 2 dk konum gelmezse telefon sesli uyarır ----------
  const IZ_DENE_MS = 40000, IZ_SESSIZ_MS = 100000, YAKLASIK_M = 500;
  const KONUM_SORUN = { izin: "telefonda konum izni kapalı", yaklasik: "telefonda tam (kesin) konum kapalı", zayif: "konum sinyali zayıf", kapali: "telefon konum vermedi", sinir: "site sınırının dışında" };
  let izIyiAn = 0, izSorun = "", izBekciMesgul = false, izDeneniyor = false;
  const zayifTuru = (m) => m >= YAKLASIK_M ? "yaklasik" : "zayif";
  // İlk konumu bekler: { tamam } ya da { sorun }
  const konumDene = () => new Promise((ok) => {
    let en = Infinity, no = null, bitti = false;
    const bitir = (r) => { if (bitti) return; bitti = true; clearTimeout(zaman); if (no != null) navigator.geolocation.clearWatch(no); ok(r); };
    const zaman = setTimeout(() => bitir({ sorun: en === Infinity ? "kapali" : zayifTuru(en) }), IZ_DENE_MS);
    no = navigator.geolocation.watchPosition((p) => { en = Math.min(en, p.coords.accuracy); if (en <= IZ_DOGRULUK_M) bitir({ tamam: true }); },
      (e) => { if (e.code === 1) bitir({ sorun: "izin" }); }, { enableHighAccuracy: true, maximumAge: 0, timeout: IZ_DENE_MS });
    if (bitti) navigator.geolocation.clearWatch(no);
  });
  // Android'de konum izni iki yerde: telefonun ayarında (tarayıcı uygulaması) ve tarayıcının site ayarında. "denied" = site tarayıcıda engelli,
  // telefonun ayarı açık olsa da konum gelmez (2026-12-16, şefin telefonu)
  let konumIzni = "";
  async function konumIzniOku() { try { konumIzni = (await navigator.permissions.query({ name: "geolocation" })).state; } catch { konumIzni = ""; } }
  function tarayici() { const u = navigator.userAgent, m = u.match(/SamsungBrowser\/(\d+)/) || u.match(/Chrome\/(\d+)/); return { ad: /SamsungBrowser/.test(u) ? "Samsung İnternet" : "Chrome", surum: m ? m[1] : "?" }; }
  function androidKonumIzni() {
    const t = tarayici(), samsung = t.ad !== "Chrome";
    const site = `<ol><li>Telefonda <b>${t.ad}</b> uygulamasını açın (Sporkent'i değil).</li><li>${samsung ? "Alttaki <b>☰</b> › <b>Ayarlar</b> › <b>Siteler ve indirmeler</b> › <b>Site izinleri</b> › <b>Konum</b>'a girin." : "Sağ üstte <b>⋮</b> › <b>Ayarlar</b> › <b>Site ayarları</b> › <b>Konum</b>'a girin."}</li><li>En üstteki <b>Konum</b> açık olsun.</li><li>Listede <b>${kac(location.hostname)}</b> adresine dokunup <b>İzin ver</b>'i seçin.</li><li>Sporkent'i tamamen kapatıp yeniden açın.</li></ol>`;
    const telefon = `<ol><li>Telefonun <b>Ayarlar</b>'ını açın › <b>Uygulamalar</b> › <b>${t.ad}</b>.</li><li><b>İzinler</b> › <b>Konum</b>'a dokunun.</li><li><b>Uygulamayı kullanırken izin ver</b>'i seçin, <b>Kesin konum</b>'u açın.</li><li>Sporkent'i tamamen kapatıp yeniden açın.</li></ol>`;
    const engelli = konumIzni === "denied";
    return (engelli ? `<p><b>${t.ad}</b>, Sporkent'in konumunu <b>engellemiş</b>. Telefonun uygulama izni açık olsa da bunu ayrıca açmak gerekir:</p>${site}` : `<p>Telefon, <b>${t.ad}</b> uygulamasına konum vermiyor:</p>${telefon}`)
      + `<details class="iz-diger"><summary>Bu yol olmadıysa</summary>${engelli ? telefon : site}</details><p class="iz-ek">Bilgi: ${t.ad} ${t.surum} · izin: ${kac(konumIzni || "bilinmiyor")}</p>`;
  }
  const konumYardimi = (sorun) => {
    if (sorun === "izin" && !iPhoneMu()) return androidKonumIzni();
    if (sorun === "zayif") return `<p>Telefonun konum sinyali zayıf.</p><ol><li><b>Açık alana çıkın</b>, bina içinde ya da çatı altında durmayın.</li><li>Bir dakika bekleyip yeniden deneyin.</li></ol>`;
    if (sorun === "kapali") return `<p>Telefon konum vermedi.</p><ol><li>${iPhoneMu() ? "Ayarlar › Gizlilik ve Güvenlik › <b>Konum Servisleri</b>'ni açın." : "Ekranın üstünden aşağı çekin, <b>Konum</b> tuşunu açın."}</li><li>Açık alana çıkıp yeniden deneyin.</li></ol>`;
    return `<p>${sorun === "izin" ? "Sporkent'in <b>konum izni kapalı</b>." : "Telefon yalnız <b>yaklaşık konum</b> veriyor."}</p>` + (iPhoneMu()
      ? `<ol><li>Ayarlar › Gizlilik ve Güvenlik › <b>Konum Servisleri</b>'ni açın.</li><li>Aynı yerde <b>Safari Web Siteleri</b>'ne dokunun.</li><li><b>Uygulamayı Kullanırken</b>'i seçin, <b>Kesin Konum</b>'u açın.</li><li>Sporkent'e dönüp yeniden deneyin.</li></ol>`
      : `<ol><li>Ana ekranda <b>Sporkent simgesine uzun basın</b>.</li><li><b>Uygulama bilgisi</b> (ⓘ) › <b>İzinler</b> › <b>Konum</b>'a dokunun.</li><li><b>Uygulamayı kullanırken izin ver</b>'i seçin, <b>Kesin konum</b>'u açın.</li><li>Sporkent'e dönüp yeniden deneyin.</li></ol><p class="iz-ek">İzinler'de Konum yoksa aynı izni <b>Chrome</b> uygulamasına verin.</p>`);
  };
  function izPerde(baslik, govde, dugme) {
    const k = $("#iz-uyari-perde");
    k.querySelector("h2").textContent = baslik; $("#iz-uyari-govde").innerHTML = govde; $("#iz-uyari-tamam").textContent = dugme; k.hidden = false;
  }
  async function izAlarm(sorun) {
    izIyiAn = Date.now(); // sürerse yaklaşık 2 dakikada bir yeniden uyarır
    iz.sorun = sorun; izSakla();
    api("tur_nokta", { tur_id: iz.tur, noktalar: [], konum_sorun: sorun }).catch(() => {});
    sesCal();
    await konumIzniOku();
    izPerde("⚠ Konum alınamıyor", `<p><b>Devriyeniz şu an kaydedilmiyor.</b></p>${konumYardimi(sorun)}`, "Anladım, yeniden dene");
  }
  // Telefon yerinde dururken konum göndermeyebilir: uyarmadan önce konum bir kez daha sorulur
  function izBekci() {
    if (izIzle == null || izBekciMesgul || document.visibilityState !== "visible" || Date.now() - izIyiAn < IZ_SESSIZ_MS) return;
    izBekciMesgul = true;
    const son = () => { izBekciMesgul = false; if (izSuruyor() && izIzle != null && document.visibilityState === "visible" && Date.now() - izIyiAn >= IZ_SESSIZ_MS) izAlarm(izSorun || "kapali"); };
    navigator.geolocation.getCurrentPosition((p) => { izKonum(p); son(); }, (e) => { if (e.code === 1) izSorun = "izin"; son(); }, { enableHighAccuracy: true, maximumAge: 0, timeout: 18000 });
  }
  function izYenile() {
    if (!izSuruyor()) return;
    if (izIzle != null) navigator.geolocation.clearWatch(izIzle);
    izIzle = null; izIzlemeyiAc();
  }
  function izKonum(p) {
    if (!izSuruyor()) return;
    const { latitude: lat, longitude: lng, accuracy } = p.coords;
    if (accuracy <= IZ_DOGRULUK_M) { izIyiAn = Date.now(); izSorun = ""; } else izSorun = zayifTuru(accuracy);
    if (accuracy > IZ_DOGRULUK_M) { izSonDurum = `Konum zayıf (±${Math.round(accuracy)} m); açık alanda düzelir.`; return izDurumYaz(); }
    if (!alanIcinde(lat, lng)) { iz.kopukSonraki = true; iz.disarida = true; izSonDurum = "Site sınırının dışındasınız; burada konum kaydedilmiyor."; izSakla(); return izDurumYaz(); }
    izSonDurum = "";
    const t = Date.now(), son = iz.son, d = son ? metre(son, [lat, lng]) : Infinity, dt = son ? t - son[2] : Infinity;
    if (!son || (d >= IZ_ADIM_M && dt >= 3000) || dt >= IZ_ARALIK_MS) {
      const kopuk = iz.kopukSonraki || (son && dt > IZ_KOPUK_MS);
      iz.kuyruk.push({ z: t, lat, lng, d: Math.round(accuracy), k: kopuk ? 1 : 0 });
      iz.cizgi.push([lat, lng, kopuk ? 1 : 0]); if (iz.cizgi.length > 4000) iz.cizgi.splice(0, 1000);
      if (son && !kopuk) iz.mesafe += d;
      iz.son = [lat, lng, t]; iz.kopukSonraki = false; iz.sayi++;
      izSakla(); izCanliCiz(lat, lng, kopuk);
    }
    izDurumYaz();
  }
  async function izGonder() {
    if (izGonderiliyor || !iz || !iz.kuyruk.length) return true;
    izGonderiliyor = true;
    const parti = iz.kuyruk.slice(0, 300);
    try {
      await api("tur_nokta", { tur_id: iz.tur, noktalar: parti });
      if (iz) { iz.kuyruk.splice(0, parti.length); iz.cevrimdisi = false; izSakla(); }
      return true;
    } catch { if (iz) iz.cevrimdisi = true; return false; }
    finally { izGonderiliyor = false; izDurumYaz(); }
  }
  function izZamanlayici() {
    clearInterval(izZaman);
    izZaman = setInterval(async () => {
      if (!iz) return clearInterval(izZaman);
      if (izSuruyor() && !mesaideMi()) return devriyeBitir("mesai");
      if (iz.kuyruk.length) await izGonder();
      if (iz?.bitis) izTamamla();
      izDurumYaz();
    }, 20000);
  }
  function izIzlemeyiAc() {
    if (izIzle != null || !navigator.geolocation) return;
    izIyiAn = Date.now(); izSorun = "";
    izEkranAcik();
    izIzle = navigator.geolocation.watchPosition(izKonum, (e) => {
      izSonDurum = e.code === 1 ? "Konum izni verilmedi. Telefonun ayarlarından bu uygulamaya konum izni verin." : "Konum alınamadı; açık alanda bekleyin.";
      if (e.code === 1) { izSorun = "izin"; if (izSuruyor() && iz.sorun !== "izin") izAlarm("izin"); }
      else if (!izSorun) izSorun = "kapali";
      izDurumYaz();
    }, { enableHighAccuracy: true, maximumAge: 0, timeout: 30000 });
    izZamanlayici(); izCubuk();
  }
  function izIzlemeyiKapat() {
    if (izIzle != null) navigator.geolocation.clearWatch(izIzle);
    izIzle = null;
    try { izKilit?.release(); } catch {} izKilit = null;
    if (izUyanik) { izUyanik.pause(); izUyanik.remove(); izUyanik = null; }
    if (izCanli.ben) { izCanli.ben.remove(); izCanli.ben = null; }
  }
  async function devriyeBaslat(b) {
    if (!navigator.geolocation) return mesaj("Bu telefon konum vermiyor.");
    if (!mesaideMi()) return mesaj(`Devriye yalnızca mesai saatlerinde (${mesaiBilgi().metin}) başlatılabilir.`);
    if (izDeneniyor) return;
    izDeneniyor = true;
    b.disabled = true; b.textContent = "📍 Konum alınıyor…";
    if (iPhoneMu()) izVideoBaslat(); // iPhone: dokunma anında başlatılmalı
    const k = await konumDene();
    if (!k.tamam) await konumIzniOku();
    izDeneniyor = false;
    if (!k.tamam) {
      izIzlemeyiKapat();
      b.disabled = false; b.textContent = "▶ Devriyeyi Başlat"; gorevCizGuvenli();
      return izPerde("📍 Konum alınamadı", `<p><b>Devriye başlatılmadı.</b></p>${konumYardimi(k.sorun)}`, "Anladım");
    }
    try {
      const r = await api("tur_basla", { cihaz_turu: cihazTuru() });
      iz = { tur: r.tur.id, basla: Date.parse(r.tur.basla), son: null, kuyruk: [], cizgi: [], mesafe: 0, sayi: 0,
        kopukSonraki: !!r.devam, kesinti: 0, gizli: null, bitis: null, neden: null, uyarilar: [] };
      izSakla(); izIzlemeyiAc();
      mesaj("Devriye başladı. Ekran açık kalsın, uygulamadan çıkmayın.");
      gorevlerAc("gunluk");
    } catch (e) { mesaj(e.message); b.disabled = false; b.textContent = "▶ Devriyeyi Başlat"; }
  }
  async function devriyeBitir(neden = "kullanici") {
    if (!izSuruyor()) return;
    izIzlemeyiKapat();
    iz.bitis = Date.now(); iz.neden = neden; iz.ekran = iz.ekranGordu ? (iz.ekranGordu === "video" ? "video" : "kilit") : "yok";
    if (!iz.sayi) iz.sorun = iz.sorun || izSorun || (iz.disarida ? "sinir" : "kapali");
    izSakla();
    if (neden === "mesai") mesaj("Mesai saati bitti; devriye kaydı kendiliğinden durduruldu.");
    await izTamamla(true);
  }
  // Biten devriyenin kalan noktaları ve bitişi gönderilir; internet yoksa sonra yeniden denenir
  async function izTamamla(ekrandan) {
    if (!iz?.bitis || izGonderiliyor) return;
    for (let i = 0; i < 10 && iz?.kuyruk.length; i++) if (!(await izGonder())) break;
    if (iz?.kuyruk.length) { izZamanlayici(); izCubuk(); if (ekrandan) mesaj("Devriye bitti. İnternet gelince bilgiler kendiliğinden gönderilecek."); return gorevCizGuvenli(); }
    try {
      const r = await api("tur_bitir", { tur_id: iz.tur, bitis: iz.bitis, neden: iz.neden, kesinti_sn: Math.round(iz.kesinti), ekran: iz.ekran || "yok", konum_sorun: iz.sorun });
      const noktasiz = !iz.sayi;
      iz = null; izSakla(); clearInterval(izZaman); izCubuk();
      mesaj(`✓ Devriye kaydedildi: ${izSure(Date.parse(r.tur.bitis) - Date.parse(r.tur.basla))} · ${noktasiz ? "konum alınamadı" : kmYazisi(r.tur.mesafe_m)}. YK Başkanına bildirildi.`);
      if (!$("#ekran-gorevler").hidden) gorevlerAc("gunluk");
    } catch {
      izZamanlayici(); izCubuk();
      if (ekrandan) mesaj("Devriye bitti. İnternet gelince bilgiler kendiliğinden gönderilecek.");
      gorevCizGuvenli();
    }
  }
  const gorevCizGuvenli = () => { if (!$("#ekran-gorevler").hidden && gorevVeri && gorevSekme === "gunluk") gorevCiz(); };
  // Uygulama arka plana düşerse kayıt durur: döndüğünde belirgin uyarı ve kesinti kaydı
  document.addEventListener("visibilitychange", () => {
    if (!izSuruyor()) return;
    if (document.visibilityState === "hidden") { iz.gizli = Date.now(); izSakla(); return; }
    const gizli = iz.gizli; iz.gizli = null;
    if (gizli && Date.now() - gizli > IZ_GIZLI_MS) {
      iz.kesinti += (Date.now() - gizli) / 1000; iz.kopukSonraki = true; iz.uyarilar.push([gizli, Date.now()]);
      izUyari([gizli, Date.now()]);
    }
    izIyiAn = Date.now();
    if (izSorun === "izin") izYenile(); // telefon ayarından izin verip dönmüş olabilir
    izSakla(); izEkranAcik(); izGonder(); izDurumYaz();
  });
  window.addEventListener("online", () => { if (iz) { izGonder(); if (iz.bitis) izTamamla(); } });
  function izUyari([a, b]) {
    try { navigator.vibrate?.([300, 120, 300]); } catch {}
    izPerde("⚠ Konum kaydı durdu", `<p>Uygulama <b>${saatYazisi(a)} – ${saatYazisi(b)}</b> arasında arka plandaydı ya da ekran kapandı.<br>Bu sürede <b>konum kaydedilemedi</b>; haritada bu aralık boş görünecek.<br><br>Devriye sürerken ekranı açık tutun, başka uygulamaya geçmeyin.</p>`, "Anladım, devam et");
  }
  // Açılışta yarım kalan devriye: aynı gün ve mesaideyse devam eder, değilse kapatılır
  function devriyeDevam() {
    if (!iz || !izYapar()) return;
    if (iz.bitis) return izTamamla();
    const ayniGun = new Date(iz.basla).toDateString() === new Date().toDateString();
    if (!ayniGun || !mesaideMi()) {
      iz.bitis = iz.son?.[2] || iz.basla; iz.neden = "mesai"; izSakla(); return izTamamla();
    }
    if (iz.gizli) { iz.kesinti += (Date.now() - iz.gizli) / 1000; iz.uyarilar.push([iz.gizli, Date.now()]); izUyari([iz.gizli, Date.now()]); iz.gizli = null; }
    iz.kopukSonraki = true; izSakla(); izIzlemeyiAc();
  }
  // Devriye sürerken başka ekrandayken üstte ince kırmızı şerit: dokununca devriyeye döner
  function izCubuk() {
    const c = $("#iz-cubuk"); if (!c) return;
    const goster_ = !!iz && $("#ekran-gorevler").hidden;
    c.hidden = !goster_;
    if (goster_) c.innerHTML = iz.bitis ? "⏳ Devriye bitti · bilgiler gönderilmeyi bekliyor" : `<span class="kayit-nokta"></span> Devriye sürüyor · dönmek için dokunun`;
  }
  function izDurumYaz() {
    izCubuk();
    const k = document.getElementById("iz-durum"); if (!k || !iz) return;
    const ms = (iz.bitis || Date.now()) - iz.basla, s = Math.floor(ms / 1000);
    k.innerHTML = `<b>${String(Math.floor(s / 3600)).padStart(2, "0")}:${String(Math.floor(s / 60) % 60).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}</b>
      <span>${kmYazisi(iz.mesafe)} · ${iz.sayi} nokta${iz.kuyruk.length ? ` · ${iz.kuyruk.length} gönderilmeyi bekliyor` : ""}</span>
      ${izSonDurum ? `<small class="iz-uyari-satir">${kac(izSonDurum)}</small>` : !iz.son ? `<small>Konum bekleniyor… İlk seferde telefon izin sorarsa <b>İzin ver</b>'e dokunun.</small>` : ""}
      ${iz.cevrimdisi ? `<small class="iz-uyari-satir">İnternet yok: noktalar telefonda saklanıyor, bağlantı gelince gönderilecek.</small>` : ""}
      ${iz.bitis ? "" : izEkranYontemi ? `<small class="iz-ekran-ok">🔆 Ekran açık tutuluyor</small>`
        : `<small class="iz-uyari-satir">⚠ Bu telefon ekranı kendiliğinden açık tutamadı. ${iPhoneMu()
          ? "Ayarlar › Ekran ve Parlaklık › Otomatik Kilit › <b>Hiçbir Zaman</b> yapın (devriyeden sonra eski haline alabilirsiniz)."
          : "Ayarlar › Ekran › Ekran zaman aşımı › <b>10 dakika</b> yapın."}</small>`}`;
    if (izSuruyor() && izEkranYontemi && iz.ekranGordu !== izEkranYontemi && iz.ekranGordu !== "kilit") { iz.ekranGordu = izEkranYontemi; izSakla(); }
  }
  setInterval(() => { if (izSuruyor()) { izDurumYaz(); izBekci(); } }, 1000);
  $("#iz-uyari-tamam").addEventListener("click", () => { $("#iz-uyari-perde").hidden = true; if (izSorun) izYenile(); });
  $("#iz-cubuk").addEventListener("click", () => { history.pushState({ yk: 1 }, "", "#gorevler"); gorevlerAc("gunluk"); });

  // ---------- Devriye haritası ----------
  let leafletYukle = null;
  const leaflet = () => leafletYukle ??= new Promise((ok, red) => {
    const css = document.createElement("link"); css.rel = "stylesheet"; css.href = "vendor/leaflet/leaflet.css"; document.head.appendChild(css);
    const js = document.createElement("script"); js.src = "vendor/leaflet/leaflet.js"; js.onload = () => ok(window.L); js.onerror = () => { leafletYukle = null; red(new Error("Harita yüklenemedi.")); };
    document.head.appendChild(js);
  });
  let devHarita = null;
  const izCanli = { cizgi: null, ben: null };
  function haritaKapat() {
    if (devHarita) { devHarita.remove(); devHarita = null; }
    izCanli.cizgi = null; izCanli.ben = null;
  }
  // İz noktalarını kopuk yerlerden bölerek çizgi parçalarına ayırır (kesinti düz çizgiyle birleştirilmez)
  function izParcalari(nokta) {
    const parcalar = []; let p = [];
    nokta.forEach(([t, lat, lng, k], i) => {
      if (i && (k || t - nokta[i - 1][0] > IZ_KOPUK_MS)) { if (p.length) parcalar.push(p); p = []; }
      p.push([lat, lng]);
    });
    if (p.length) parcalar.push(p);
    return parcalar;
  }
  const izGorunen = (v) => v.turlar;
  // İz rengi göreve göre: müdür mavi, şef mor
  const izRengi = (rol) => rol === "sef" ? "#8e24aa" : "#1565c0";
  async function devriyeHaritaKur(v) {
    haritaKapat();
    const kutu = document.getElementById("devriye-harita");
    if (!v || !kutu) return;
    let L;
    try { L = await leaflet(); } catch (e) { kutu.innerHTML = `<p class="hata">${kac(e.message)}</p>`; return; }
    if (!document.body.contains(kutu)) return;
    // Telefonda tek parmak sayfayı kaydırır; harita iki parmakla büyütülüp kaydırılır (+ / − düğmeleri de var)
    const h = L.map(kutu, { zoomControl: true, attributionControl: true, tap: true, zoomSnap: 0.25, zoomDelta: 0.5, dragging: !L.Browser.mobile });
    const sokak = L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: "© OpenStreetMap" }).addTo(h);
    const uydu = L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}", { maxZoom: 19, attribution: "Uydu © Esri" });
    // Sağ üstte yazılı seçici: Harita / Uydu
    const secici = L.control({ position: "topright" });
    secici.onAdd = () => {
      const d = L.DomUtil.create("div", "altlik-sec");
      d.innerHTML = `<button type="button" data-altlik="harita" class="secili">Harita</button><button type="button" data-altlik="uydu">🛰 Uydu</button>`;
      L.DomEvent.disableClickPropagation(d);
      d.addEventListener("click", (e) => {
        const b = e.target.closest("[data-altlik]"); if (!b) return;
        const u = b.dataset.altlik === "uydu";
        if (u) { h.removeLayer(sokak); uydu.addTo(h); } else { h.removeLayer(uydu); sokak.addTo(h); }
        d.querySelectorAll("button").forEach((x) => x.classList.toggle("secili", x === b));
      });
      return d;
    };
    secici.addTo(h);
    const sinir = [];
    // Site sınırı: ince turuncu kesik çizgi
    if (v.sinir) L.polygon(v.sinir, { color: "#ef6c00", weight: 2, dashArray: "6 6", fill: false, interactive: false }).addTo(h);
    // Devriye izleri: mavi çizgi, kesintiler boş
    for (const t of izGorunen(v)) {
      const canli = izSuruyor() && t.benim && t.id === iz.tur;
      const nokta = canli ? [...t.iz, ...iz.kuyruk.map((x) => [x.z, x.lat, x.lng, x.k])] : t.iz;
      const parcalar = izParcalari(nokta.sort((a, b) => a[0] - b[0]));
      parcalar.forEach((p) => { L.polyline(p, { color: izRengi(t.rol), weight: 5, opacity: .9 }).addTo(h); sinir.push(...p); });
      if (nokta.length) {
        L.circleMarker([nokta[0][1], nokta[0][2]], { radius: 7, color: "#fff", weight: 2, fillColor: "#2e7d32", fillOpacity: 1 }).addTo(h)
          .bindPopup(`<b>${kac(t.ad)}</b><br>Başladı: ${saatYazisi(t.basla)}`);
        const s = nokta[nokta.length - 1];
        if (t.bitis) L.circleMarker([s[1], s[2]], { radius: 7, color: "#fff", weight: 2, fillColor: "#c62828", fillOpacity: 1 }).addTo(h)
          .bindPopup(`<b>${kac(t.ad)}</b><br>Bitti: ${saatYazisi(t.bitis)}`);
      }
      if (canli) { izCanli.cizgi = L.polyline([], { color: izRengi(t.rol), weight: 5, opacity: .9 }).addTo(h); izCanli.son = nokta.length ? [nokta[nokta.length - 1][1], nokta[nokta.length - 1][2]] : null; }
    }
    if (izSuruyor() && v.isaretleyebilir && !izCanli.cizgi) izCanli.cizgi = L.polyline([], { color: izRengi(oturum?.rol), weight: 5, opacity: .9 }).addTo(h);
    const hedef = sinir.length ? sinir : v.sinir || [];
    const sigdir = () => { h.invalidateSize(); if (hedef.length) h.fitBounds(hedef, { padding: [28, 28], maxZoom: 18 }); else h.setView([37.136, 27.322], 16); };
    sigdir(); requestAnimationFrame(() => setTimeout(sigdir, 60));
    devHarita = h;
    if (izSuruyor() && iz.son) izCanliCiz(iz.son[0], iz.son[1], false, true);
  }
  // Devriye sürerken yeni nokta haritaya eklenir; mavi nokta müdürün o anki yeri
  function izCanliCiz(lat, lng, kopuk, yalnizIsaret) {
    if (!devHarita || !izCanli.cizgi) return;
    const L = window.L;
    if (!yalnizIsaret) {
      if (kopuk) izCanli.cizgi = L.polyline([], { color: izRengi(oturum?.rol), weight: 5, opacity: .9 }).addTo(devHarita);
      izCanli.cizgi.addLatLng([lat, lng]);
    }
    if (izCanli.ben) izCanli.ben.setLatLng([lat, lng]);
    else izCanli.ben = L.circleMarker([lat, lng], { radius: 9, color: "#fff", weight: 3, fillColor: "#1a73e8", fillOpacity: 1 }).addTo(devHarita).bindPopup("Buradasınız");
    devHarita.panTo([lat, lng], { animate: true });
  }
  // ---------- Günlük Devriye ekranı ----------
  const turSatiri = (t, izleyen) => {
    const bas = Date.parse(t.basla), bit = t.bitis ? Date.parse(t.bitis) : null;
    const neden = t.bitis_nedeni === "mesai" ? " · mesai bitince kendiliğinden durdu" : t.bitis_nedeni === "otomatik" ? " · uzun süre konum gelmediği için kapandı" : "";
    return `<div class="iz-tur ${bit ? "" : "suruyor"}">
      <div class="iz-tur-ust"><span class="iz-renk" style="background:${izRengi(t.rol)}"></span>${izleyen ? `<b>${kac(t.ad)}</b> <small>${kac(ROL_ADI[t.rol] || t.rol)}</small>` : `<b>Devriye</b>`}
        <span class="iz-tur-saat">${saatYazisi(bas)} – ${bit ? saatYazisi(bit) : "sürüyor"}</span></div>
      <div class="iz-tur-alt">${bit && !t.iz.length ? `<span class="iz-kesinti">📍 Konum alınamadı${KONUM_SORUN[t.konum_sorun] ? `: ${KONUM_SORUN[t.konum_sorun]}` : ""}</span>${bit - bas >= 60000 ? ` · ⏱ ${izSure(bit - bas)}` : ""}`
        : bit ? `⏱ ${izSure(bit - bas)} · 🚶 ${kmYazisi(t.mesafe_m)}${KONUM_SORUN[t.konum_sorun] ? ` · <span class="iz-kesinti">⚠ bir süre konum alınamadı: ${KONUM_SORUN[t.konum_sorun]}</span>` : ""}` : `● Devam ediyor · ${t.iz.length} nokta`}
        ${t.kesinti_sn >= 30 ? ` · <span class="iz-kesinti">⚠ ${izSure(t.kesinti_sn * 1000)} kayıt yapılamadı</span>` : ""}${kac(neden)}</div>
      ${izleyen && t.cihaz_turu ? `<div class="iz-tur-cihaz">📱 ${kac(t.cihaz_turu)}${t.ekran ? ` · ${t.ekran === "yok" ? "⚠ ekran açık tutulamadı" : "🔆 ekran açık tutuldu"}` : ""}</div>` : ""}
    </div>`;
  };
  // Telefona göre bir kerelik ayar bilgisi (iPhone ya da Android)
  const telefonAyarlari = () => iPhoneMu() ? `
    <details class="tel-ayar"><summary>📱 iPhone ayarları (ilk kullanımda bir kez)</summary><ol>
      <li>"Devriyeyi Başlat"a ilk basışta konum izni sorulur: <b>İzin Ver</b>'e dokunun.</li>
      <li>Konum gelmiyorsa: Ayarlar › Gizlilik ve Güvenlik › Konum Servisleri açık olsun; aynı yerde <b>Safari Web Siteleri</b> › <b>Uygulamayı Kullanırken</b> ve <b>Kesin Konum</b> açık olsun.</li>
      <li>Devriyede ekran kararırsa: Ayarlar › Ekran ve Parlaklık › Otomatik Kilit › <b>Hiçbir Zaman</b>.</li>
      <li>Düşük Güç Modu açıksa devriye süresince kapatın (pil simgesi sarıysa açıktır).</li>
      <li>Devriye sürerken başka uygulamaya geçmeyin, telefonu kilitlemeyin.</li></ol></details>` : `
    <details class="tel-ayar"><summary>📱 Android ayarları (ilk kullanımda bir kez)</summary><ol>
      <li>"Devriyeyi Başlat"a ilk basışta konum izni sorulur: <b>Uygulamayı kullanırken</b> ve <b>Tam konum</b>'u seçin.</li>
      <li>Telefonun üstten açılan menüsünde <b>Konum</b> açık olsun.</li>
      <li>Güç tasarrufu modu açıksa devriye süresince kapatın.</li>
      <li>Devriye sürerken başka uygulamaya geçmeyin, telefonu kilitlemeyin.</li></ol></details>`;
  function devriyeGovde(v) {
    if (!v) return `<p class="bos">Yükleniyor…</p>`;
    sakla.koy("sk_mesai", v.mesai); if (v.sinir) sakla.koy("sk_sinir", v.sinir);
    if (v.isaretleyebilir) {
      // Müdür ve şef: yalnızca Başlat / Bitir, harita ve bugünkü kendi devriyeleri
      const kendi = v.turlar.filter((t) => t.benim && !(izSuruyor() && t.id === iz.tur));
      return `
      <div class="iz-kart">
        ${izSuruyor() ? `
          <div class="servis-kayit-bant"><span class="kayit-nokta"></span> DEVRİYE SÜRÜYOR</div>
          <div id="iz-durum" class="iz-durum"></div>
          <button id="iz-bitir" class="ana-dugme iz-bitir" type="button">■ Devriyeyi Bitir</button>
          <p class="iz-not">📱 Ekran açık kalsın, başka uygulamaya geçmeyin. Telefon kilitlenirse ya da uygulamadan çıkılırsa kayıt durur.</p>`
        : iz?.bitis ? `
          <div class="iz-bekliyor">⏳ Devriye bitti. Bilgiler internet gelince kendiliğinden gönderilecek.</div>
          <div id="iz-durum" class="iz-durum"></div>`
        : mesaideMi() ? `<button id="iz-basla" class="ana-dugme iz-basla" type="button">▶ Devriyeyi Başlat</button>
          <p class="iz-not">Devriyeye çıkarken basın. Bitirince "Devriyeyi Bitir"e basın; konum yalnızca bu arada alınır.</p>
          ${telefonAyarlari()}`
        : `<button class="ana-dugme iz-basla" type="button" disabled>🔒 Devriyeyi Başlat</button>
          <p class="iz-neden">Devriye yalnızca mesai saatlerinde (<b>${kac(v.mesai.metin)}</b>) başlatılabilir. Şu an mesai dışı.</p>`}
      </div>
      <div class="devriye-harita" id="devriye-harita" aria-label="Devriye haritası"></div>
      ${kendi.length ? `<h2 class="iz-baslik">Bugünkü devriyeleriniz</h2>${kendi.map((t) => turSatiri(t, false)).join("")}` : ""}`;
    }
    // YK Başkanı ve yönetim kurulu: gün ve kişi seçilir, iz haritada mavi çizgi
    const gorunen = izGorunen(v);
    return `
      <div class="devriye-harita" id="devriye-harita" aria-label="Devriye haritası"></div>
      ${gorunen.map((t) => turSatiri(t, true)).join("")}
`;
  }


  $("#gorevler").addEventListener("click", async (e) => {
    const bas = e.target.closest("#iz-basla"); if (bas && !bas.disabled) return devriyeBaslat(bas);
    if (e.target.closest("#iz-bitir")) {
      if (!confirm("Devriye bitirilsin mi? Konum kaydı durur.")) return;
      return devriyeBitir("kullanici");
    }
  });

  $("#gorevler").addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    const d = e.target.querySelector("button[type=submit]"); d.disabled = true;
    try {
      if (e.target.id === "mesai-form") {
        await api("devriye_mesai", { bas: f.get("bas"), bit: f.get("bit") });
        mesaj("Mesai saatleri kaydedildi."); return devriyeAc(gorevVeri?.gun);
      }
    } catch (err) { mesaj(err.message); d.disabled = false; }
  });

  // Yönetim Kurulu ekranından açılan sayfalar geçmişe eklenir: telefonun geri tuşu da Yönetim Kurulu'na döner
  $("#gorevler-ac").addEventListener("click", () => { history.pushState({ yk: 1 }, "", "#gorevler"); gorevlerAc("gunluk"); });
  $("#kontrol-ac").addEventListener("click", () => { history.pushState({ yk: 1 }, "", "#gorevler-kontrol"); gorevlerAc("kontrol"); });
  $("#haftalik-ac").addEventListener("click", () => { history.pushState({ yk: 1 }, "", "#gorevler-haftalik"); gorevlerAc("haftalik"); });
  document.addEventListener("click", (e) => {
    if (e.target.closest("[data-geri-yksaha]")) return ykSahaAc();
    if (!e.target.closest("[data-geri-yk]")) return;
    if (history.state?.yk || history.state?.ayarlar) history.back(); else if (oturum?.rol === "muhasebe") anaAc();
    else if (oturum?.rol === "baskan" && !$("#ekran-smskod").hidden) yonetimAc("uyeler"); else yonetimIsleriAc(); // muhasebenin tuşları ana ekranda
  });

  $("#yonetim").addEventListener("click", (e) => {
    if (e.target.closest("#devret-ac")) $("#devret").hidden = !$("#devret").hidden;
  });

  // ---------- Servis Güzergahı: YK Başkanı servisle bir tur atarken telefon güzergahı ve durakları kaydeder ----------
  // Ham konumlar yalnızca bu telefonda tutulur; "Kaydet"te sadeleştirilmiş çizgi ve duraklar gönderilir.
  var SERVIS_ANAHTAR = "sk_servis_kayit";
  var DURAK_SN = 20, DURAK_M = 15, NOKTA_M = 4, DOGRULUK_M = 40;
  var servisKayit = sakla.al(SERVIS_ANAHTAR);   // { bas, noktalar: [[lat,lng,ms]], duraklar: [{ad,lat,lng,sn}], bitti }
  var servisIzle = null, servisHarita = null, servisCizgi = null, servisBen = null, servisSaat = null, ekranKilidi = null;
  var durgun = null; // { lat, lng, bas, isaretli }
  var servisVeri = null;

  var metreArasi = (a, b) => {
    const kx = 111320 * Math.cos((a[0] * Math.PI) / 180);
    return Math.hypot((b[1] - a[1]) * kx, (b[0] - a[0]) * 110540);
  };
  var dkYazisi = (sn) => sn < 60 ? `${sn} sn` : `${Math.round(sn / 60)} dk`;
  function sadelestir(ns, tol = NOKTA_M) {   // Douglas-Peucker
    if (ns.length < 3) return ns.slice();
    const kx = 111320 * Math.cos((ns[0][0] * Math.PI) / 180), xy = (p) => [p[1] * kx, p[0] * 110540];
    const tut = new Array(ns.length).fill(false); tut[0] = tut[ns.length - 1] = true;
    const yigin = [[0, ns.length - 1]];
    while (yigin.length) {
      const [i, j] = yigin.pop(); const [ax, ay] = xy(ns[i]), [bx, by] = xy(ns[j]);
      const dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy; let en = -1, k = -1;
      for (let m = i + 1; m < j; m++) {
        const [px, py] = xy(ns[m]); const t = L2 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / L2)) : 0;
        const d = Math.hypot(px - ax - t * dx, py - ay - t * dy); if (d > en) { en = d; k = m; }
      }
      if (en > tol) { tut[k] = true; yigin.push([i, k], [k, j]); }
    }
    return ns.filter((_, i) => tut[i]);
  }
  var toplamMesafe = (ns) => ns.reduce((t, p, i) => i ? t + metreArasi(ns[i - 1], p) : 0, 0);
  const durakAdi = async (lat, lng, sira) => `Durak ${sira}`;

  var servisSakla = () => sakla.koy(SERVIS_ANAHTAR, servisKayit);

  async function ekranAcikTut() {
    try { if ("wakeLock" in navigator && !ekranKilidi) { ekranKilidi = await navigator.wakeLock.request("screen"); ekranKilidi.addEventListener("release", () => { ekranKilidi = null; }); } } catch {}
  }
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && servisIzle != null) ekranAcikTut(); });

  function servisKonum(p) {
    if (!servisKayit || servisKayit.bitti) return;
    const { latitude: lat, longitude: lng, accuracy } = p.coords;
    if (accuracy > DOGRULUK_M) { servisDurumYaz(`Konum zayıf (±${Math.round(accuracy)} m), bekleniyor…`); return; }
    const t = Date.now(), yer = [lat, lng], ns = servisKayit.noktalar, son = ns[ns.length - 1];
    if (!son) {
      ns.push([lat, lng, t]);
      durakAdi(lat, lng, 1).then((ad) => { servisKayit.duraklar.unshift({ ad, lat, lng, sn: 0, kalkis: true }); servisSakla(); servisListeYaz(); });
    } else if (metreArasi(son, yer) >= NOKTA_M) { ns.push([lat, lng, t]); servisCizgi?.addLatLng(yer); }
    // Durak: aynı yerde (15 m içinde) 20 saniyeden uzun beklenirse kendiliğinden işaretlenir
    if (durgun && metreArasi([durgun.lat, durgun.lng], yer) <= DURAK_M) {
      if (!durgun.isaretli && t - durgun.bas >= DURAK_SN * 1000) { durgun.isaretli = true; durakEkle(durgun.lat, durgun.lng, durgun.bas); }
    } else durgun = { lat, lng, bas: t, isaretli: false };
    if (servisBen) servisBen.setLatLng(yer); else if (servisHarita) servisBen = window.L.circleMarker(yer, { radius: 9, color: "#fff", weight: 3, fillColor: "#1a73e8", fillOpacity: 1 }).addTo(servisHarita);
    servisHarita?.panTo(yer, { animate: true });
    servisSakla(); servisDurumYaz();
  }
  async function durakEkle(lat, lng, zaman) {
    const sn = Math.round((zaman - servisKayit.bas) / 1000);
    // Az önce (30 m / 60 sn içinde) işaretlenmiş durağı ikinci kez ekleme
    if (servisKayit.duraklar.some((d) => metreArasi([d.lat, d.lng], [lat, lng]) < 30 && Math.abs(d.sn - sn) < 60)) return false;
    const d = { ad: await durakAdi(lat, lng, servisKayit.duraklar.length + 1), lat, lng, sn };
    servisKayit.duraklar.push(d); servisKayit.duraklar.sort((a, b) => a.sn - b.sn);
    servisSakla(); servisListeYaz();
    if (servisHarita) durakIsareti(d, servisKayit.duraklar.indexOf(d)).addTo(servisHarita);
    return true;
  }
  var durakIsareti = (d, i) => window.L.marker([d.lat, d.lng], { icon: window.L.divIcon({ className: "", iconSize: [30, 30], iconAnchor: [15, 15],
    html: `<div class="hn hn-servis">${i + 1}</div>` }) }).bindPopup(`<b>${i + 1}. ${kac(d.ad)}</b><br>${d.sn ? `Kalkıştan ${dkYazisi(d.sn)} sonra` : "Kalkış"}`);

  function servisBaslat() {
    if (!navigator.geolocation) return mesaj("Bu telefon konum vermiyor.");
    servisKayit = { bas: Date.now(), noktalar: [], duraklar: [], bitti: false }; durgun = null;
    servisSakla(); servisIzlemeyiAc(); servisCiz();
  }
  function servisIzlemeyiAc() {
    if (servisIzle != null) return;
    ekranAcikTut();
    servisIzle = navigator.geolocation.watchPosition(servisKonum, (e) => {
      mesaj(e.code === 1 ? "Konum izni verilmedi. Telefonun ayarlarından bu uygulamaya konum izni verin." : "Konum alınamadı; açık alanda bekleyin.");
    }, { enableHighAccuracy: true, maximumAge: 0, timeout: 30000 });
    clearInterval(servisSaat); servisSaat = setInterval(() => servisDurumYaz(), 1000);
  }
  function servisIzlemeyiKapat() {
    if (servisIzle != null) navigator.geolocation.clearWatch(servisIzle);
    servisIzle = null; clearInterval(servisSaat); servisSaat = null;
    try { ekranKilidi?.release(); } catch {} ekranKilidi = null;
  }
  function servisBitir() {
    if (!servisKayit) return;
    if (servisKayit.noktalar.length < 2) return mesaj("Henüz yol kaydedilmedi. Servis hareket edince çizgi oluşur.");
    servisIzlemeyiKapat();
    servisKayit.bitti = true; servisKayit.son = servisKayit.noktalar[servisKayit.noktalar.length - 1][2];
    servisSakla(); servisCiz();
  }
  function servisKayitSil() { servisIzlemeyiKapat(); servisKayit = null; sakla.sil(SERVIS_ANAHTAR); servisCiz(); }
  async function servisGonder(d) {
    const ns = servisKayit.noktalar.map(([a, b]) => [a, b]);
    const cizgi = sadelestir(ns);
    d.disabled = true;
    try {
      await api("servis_kaydet", { cizgi, duraklar: servisKayit.duraklar.map(({ ad, lat, lng, sn }) => ({ ad, lat, lng, sn })),
        sure_sn: Math.round((servisKayit.son - servisKayit.bas) / 1000), mesafe_m: Math.round(toplamMesafe(ns)) });
      servisKayit = null; sakla.sil(SERVIS_ANAHTAR); servisVeri = null;
      mesaj("Servis güzergahı kaydedildi."); servisAc();
    } catch (e) { mesaj(e.message); d.disabled = false; }
  }

  function servisDurumYaz(not) {
    const k = $("#servis-durum"); if (!k || !servisKayit) return;
    const sn = Math.round(((servisKayit.bitti ? servisKayit.son : Date.now()) - servisKayit.bas) / 1000);
    const m = toplamMesafe(servisKayit.noktalar);
    k.innerHTML = `<b>${String(Math.floor(sn / 60)).padStart(2, "0")}:${String(sn % 60).padStart(2, "0")}</b>
      <span>${m >= 1000 ? (m / 1000).toFixed(2).replace(".", ",") + " km" : Math.round(m) + " m"} · ${servisKayit.duraklar.length} durak</span>
      ${not ? `<small>${kac(not)}</small>` : servisKayit.noktalar.length ? "" : `<small>Konum bekleniyor…</small>`}`;
  }
  function servisListeYaz() {
    const k = $("#servis-duraklar"); if (!k || !servisKayit) return;
    const duzen = servisKayit.bitti;
    k.innerHTML = servisKayit.duraklar.length ? servisKayit.duraklar.map((d, i) => `
      <li><span class="sd-no">${i + 1}</span>
        ${duzen ? `<input data-durak-ad="${i}" value="${kac(d.ad)}" maxlength="60" aria-label="Durak adı">` : `<b>${kac(d.ad)}</b>`}
        <small>${d.sn ? "+" + dkYazisi(d.sn) : "kalkış"}</small>
        ${duzen && i ? `<button type="button" class="sd-sil" data-durak-sil="${i}" aria-label="Durağı sil">✕</button>` : ""}</li>`).join("")
      : `<li class="bos">Henüz durak yok. Servis bir yerde 20 saniyeden uzun durunca kendiliğinden eklenir.</li>`;
  }

  async function servisHaritaKur(cizgi, duraklar, takip) {
    servisHaritaKapat();
    const kutu = $("#servis-harita"); if (!kutu) return;
    let L; try { L = await leaflet(); } catch (e) { kutu.innerHTML = `<p class="hata">${kac(e.message)}</p>`; return; }
    if (!document.body.contains(kutu)) return;
    const h = L.map(kutu, { zoomControl: true, tap: true, zoomSnap: 0.25, zoomDelta: 0.5, dragging: !L.Browser.mobile });
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: "© OpenStreetMap" }).addTo(h);
    servisCizgi = L.polyline(cizgi, { color: "#ef6c00", weight: 6, opacity: .9 }).addTo(h);
    duraklar.forEach((d, i) => durakIsareti(d, i).addTo(h));
    const yer = cizgi.length ? cizgi : [[37.1335, 27.3235]];
    const sigdir = () => { h.invalidateSize(); if (yer.length > 1 && !takip) h.fitBounds(yer, { padding: [26, 26] }); else h.setView(yer[yer.length - 1], 17); };
    sigdir(); requestAnimationFrame(() => setTimeout(sigdir, 60));
    servisHarita = h; servisBen = null;
  }
  function servisHaritaKapat() { if (servisHarita) { servisHarita.remove(); servisHarita = null; servisCizgi = null; servisBen = null; } }

  async function servisAc() {
    if (location.hash !== "#servis") history.replaceState(history.state, "", "#servis");
    goster("servis");
    saatDuzen = null; servisSaatCiz();
    if (servisKayit) return servisCiz();
    $("#servis").innerHTML = `<p class="bos">Yükleniyor…</p>`;
    try {
      const r = await api("servis"); servisVeri = r.guzergah;
      if (Array.isArray(r.saatler)) { sakla.koy("sk_servis_saat", r.saatler); if (!saatDuzen) servisSaatCiz(); }
    } catch (e) { $("#servis").innerHTML = `<p class="hata">${kac(e.message)}</p>`; return; }
    servisCiz();
  }
  // ---------- Sefer saatleri: herkes görür, YK Başkanı değiştirir ----------
  var saatDuzen = null; // düzenlenirken geçici liste
  function servisSaatCiz() {
    const k = $("#servis-saatler"), liste = saatDuzen || sakla.al("sk_servis_saat");
    if (!liste) { k.innerHTML = `<p class="bos">Yükleniyor…</p>`; return; }
    k.innerHTML = saatDuzen ? `
      <ul class="saat-duzen">${liste.map((x) => `<li>${kac(x)}<button type="button" data-saat-sil="${kac(x)}" aria-label="${kac(x)} seferini sil">✖</button></li>`).join("")}</ul>
      <div class="saat-ekle"><input id="saat-yeni" type="time" aria-label="Yeni sefer saati"><button type="button" class="kucuk-dugme" id="saat-ekle">＋ Saat ekle</button></div>
      <div class="dugmeler"><button type="button" class="ikincil" id="saat-vazgec">Vazgeç</button><button type="button" class="ana-dugme" id="saat-kaydet">Kaydet</button></div>` : `
      <ul>${liste.map((x) => `<li>${kac(x)}</li>`).join("")}</ul>
      ${yonetici() ? `<p class="ipucu">Saatleri Üyeler ve Ayarlar → Davet ve Ayarlar'dan değiştirebilirsiniz.</p>` : ""}`;
  }
  $("#servis-saatler").addEventListener("click", async (e) => {
    const b = e.target.closest("button"); if (!b) return;
    if (b.id === "saat-degistir") { saatDuzen = [...(sakla.al("sk_servis_saat") || [])]; return servisSaatCiz(); }
    if (b.id === "saat-vazgec") { saatDuzen = null; return servisSaatCiz(); }
    if (b.dataset.saatSil) { saatDuzen = saatDuzen.filter((x) => x !== b.dataset.saatSil); return servisSaatCiz(); }
    if (b.id === "saat-ekle") {
      const v = $("#saat-yeni").value.slice(0, 5);
      if (!/^\d\d:\d\d$/.test(v)) return mesaj("Önce eklenecek saati seçin.");
      if (saatDuzen.includes(v)) return mesaj("Bu saat zaten var.");
      saatDuzen = [...saatDuzen, v].sort(); return servisSaatCiz();
    }
    if (b.id === "saat-kaydet") {
      // Seçilip "Saat ekle"ye basılmamış saat kaybolmasın
      if ($("#saat-yeni").value) return mesaj("Seçtiğiniz saati eklemek için önce “Saat ekle”ye basın.");
      b.disabled = true; b.textContent = "Kaydediliyor…";
      try {
        const r = await api("servis_saat_kaydet", { saatler: saatDuzen });
        sakla.koy("sk_servis_saat", r.saatler); saatDuzen = null; servisSaatCiz(); mesaj("Servis saatleri değiştirildi.");
      } catch (err) { mesaj(err.message); b.disabled = false; b.textContent = "Kaydet"; }
    }
  });
  function servisCiz() {
    const k = $("#servis"); if (!k) return;
    if (servisKayit && !servisKayit.bitti) {
      // Kayıt sürüyor (sayfa yenilendiyse kaldığı yerden devam eder)
      k.innerHTML = `
        <div class="servis-kayit-bant"><span class="kayit-nokta"></span> KAYIT SÜRÜYOR</div>
        <div id="servis-durum" class="servis-durum"></div>
        <div id="servis-harita" class="servis-harita"></div>
        <button id="servis-durak" class="ana-dugme servis-durak-dugme" type="button">📍 Burada durak var</button>
        <button id="servis-bitir" class="ana-dugme servis-bitir" type="button">⏹ Turu bitir</button>
        <p class="servis-not">Ekran açık kalsın, uygulamadan çıkmayın. Servis 20 saniyeden uzun durunca durak kendiliğinden eklenir; isterseniz düğmeyle de ekleyebilirsiniz.</p>
        <h3 class="servis-baslik">Duraklar</h3><ol id="servis-duraklar" class="servis-duraklar"></ol>`;
      servisDurumYaz(); servisListeYaz();
      servisHaritaKur(servisKayit.noktalar.map(([a, b]) => [a, b]), servisKayit.duraklar, true);
      servisIzlemeyiAc();
      return;
    }
    if (servisKayit && servisKayit.bitti) {
      // Tur bitti: durak adları düzeltilir, gereksiz durak silinir, sonra kaydedilir
      k.innerHTML = `
        <div class="devriye-ozet tam"><b>✅ Tur tamamlandı</b><span id="servis-durum" class="servis-durum-ic"></span></div>
        <div id="servis-harita" class="servis-harita"></div>
        <h3 class="servis-baslik">Durakları kontrol edin</h3>
        <p class="servis-not">Durak adlarını düzeltebilir, gereksiz olanları ✕ ile silebilirsiniz.</p>
        <ol id="servis-duraklar" class="servis-duraklar"></ol>
        <button id="servis-kaydet" class="ana-dugme" type="button">💾 Güzergahı kaydet</button>
        <button id="servis-yeniden" class="ikincil servis-ikincil" type="button">🔁 Kaydı sil, yeniden kaydet</button>`;
      servisDurumYaz(); servisListeYaz();
      servisHaritaKur(sadelestir(servisKayit.noktalar.map(([a, b]) => [a, b])), servisKayit.duraklar, false);
      return;
    }
    const v = servisVeri;
    k.innerHTML = v ? `
      <div class="devriye-ozet tam"><b>🚐 Bir tur ${dkYazisi(v.sure_sn)} · ${(v.mesafe_m / 1000).toFixed(1).replace(".", ",")} km</b>
        <span>${v.duraklar.length} durak · ${kac(v.kaydeden)} · ${gunYazisi(v.created_at.slice(0, 10))}</span></div>
      <div id="servis-harita" class="servis-harita"></div>
      <h3 class="servis-baslik">Duraklar ve kalkıştan sonraki süre</h3>
      <ol class="servis-duraklar">${v.duraklar.map((d, i) => `<li><span class="sd-no">${i + 1}</span><b>${kac(d.ad)}</b><small>${d.sn ? "+" + dkYazisi(d.sn) : "kalkış"}</small></li>`).join("")}</ol>
      ${yonetici() ? `<p class="servis-not">Ring saatlerini girdiğimizde bu süreler, her sokak için "servis ne zaman geçer" tarifesine dönüşecek.</p>` : ""}
      ${yonetici() ? `<button id="servis-basla" class="ikincil servis-ikincil" type="button">🔴 Yeni tur kaydet (bunun yerine geçer)</button>` : ""}`
      : !yonetici() ? `<div class="servis-bos"><div class="servis-ikon">🚐</div><h2>Servis güzergahı yakında</h2>
        <p class="servis-not">Yönetim servis güzergahını kaydettiğinde burada haritada görünecek.</p></div>`
      : `
      <div class="servis-bos">
        <div class="servis-ikon">🚐</div>
        <h2>Güzergah henüz kaydedilmedi</h2>
        <ol class="servis-adimlar">
          <li>Servise binin, kalkış noktasında <b>Kaydı başlat</b>'a basın.</li>
          <li>Tur boyunca ekran açık kalsın; telefon geçilen yolu çizer.</li>
          <li>Servis 20 saniyeden uzun durduğunda durak kendiliğinden eklenir. İsterseniz <b>Burada durak var</b> düğmesine de basabilirsiniz.</li>
          <li>Kalkış noktasına dönünce <b>Turu bitir</b>, durak adlarını kontrol edip <b>Kaydet</b>.</li>
        </ol>
        <p class="servis-not">Konum yalnızca kayıt sırasında, bu telefonda alınır. Sunucuya sadece güzergah çizgisi ve duraklar gider.</p>
      </div>
      <button id="servis-basla" class="ana-dugme servis-basla" type="button">🔴 Kaydı başlat</button>`;
    if (v) servisHaritaKur(v.cizgi, v.duraklar, false);
  }
  $("#servis").addEventListener("click", async (e) => {
    const d = e.target.closest("button"); if (!d) return;
    if (d.id === "servis-basla") {
      if (servisVeri && !confirm("Yeni kayıt, kayıtlı güzergahın yerine geçecek. Başlatılsın mı?")) return;
      return servisBaslat();
    }
    if (d.id === "servis-durak") {
      const son = servisKayit?.noktalar[servisKayit.noktalar.length - 1];
      if (!son) return mesaj("Konum bekleniyor…");
      return mesaj(await durakEkle(son[0], son[1], Date.now()) ? "Durak eklendi." : "Bu durak az önce eklendi.");
    }
    if (d.id === "servis-bitir") { if (confirm("Tur bitirilsin mi?")) servisBitir(); return; }
    if (d.id === "servis-yeniden") { if (confirm("Bu tur silinsin mi?")) servisKayitSil(); return; }
    if (d.id === "servis-kaydet") return servisGonder(d);
    if (d.dataset.durakSil) { servisKayit.duraklar.splice(Number(d.dataset.durakSil), 1); servisSakla(); servisCiz(); }
  });
  $("#servis").addEventListener("input", (e) => {
    const i = e.target.dataset.durakAd; if (i == null || !servisKayit) return;
    servisKayit.duraklar[Number(i)].ad = e.target.value; servisSakla();
  });

  // ---------- Modüller: alt menü ----------
  function sahaAc() {
    history.replaceState(null, "", location.pathname);
    goster("liste"); listeCiz();
  }
  // Parsel Temsilcisi: ayrı ekran; temsilcinin resmi, adı, telefonu ve iletişim düğmeleri
  function parselAc() {
    if (location.hash !== "#parsel") history.replaceState(null, "", "#parsel");
    goster("parsel"); parselCiz();
  }
  const telefonYaz = (t) => {
    if (/^\+/.test(String(t || "")) && !/^\+90/.test(String(t))) return String(t); // yurtdışı numara olduğu gibi
    const d = String(t || "").replace(/\D/g, "").replace(/^90(?=5\d{9}$)/, "");
    return /^5\d{9}$/.test(d) ? `0${d.slice(0, 3)} ${d.slice(3, 6)} ${d.slice(6, 8)} ${d.slice(8)}` : String(t || "");
  };
  const telefonUluslararasi = (t) => { const d = String(t || "").replace(/\D/g, ""); return d.startsWith("0") ? "90" + d.slice(1) : d.length === 10 ? "90" + d : d; };
  const parselFotoHtml = (t) => t?.resim_url ? `<img src="${kac(t.resim_url)}" alt="${kac(t.ad)}">` : `<span>👤</span>`;
  function temsilciKart(t, resimEkler) {
    const tel = t.telefon ? telefonUluslararasi(t.telefon) : "";
    return `
      <div class="parsel-kart">
        <div class="parsel-kimlik">
          <div class="parsel-resim">${parselFotoHtml(t)}</div>
          <div>
            <small>${kac(t.baslik)}</small>
            <b>${kac(t.ad)}</b>
            ${t.telefon ? `<span class="parsel-tel">📞 ${kac(telefonYaz(t.telefon))}</span>` : ""}
          </div>
        </div>
        ${tel ? `<div class="parsel-dugmeler">
          <a class="parsel-ara" href="tel:+${kac(tel)}">📞 Ara</a>
          <a class="parsel-wp" href="https://wa.me/${kac(tel)}" target="_blank" rel="noopener"><span>💬</span>WhatsApp</a>
          <a class="parsel-sms" href="sms:+${kac(tel)}">✉️ Mesaj</a>
        </div>` : ""}
        ${resimEkler ? `<label class="foto-dugme parsel-resim-ekle"><input type="file" accept="image/*" data-temsilci-resim="${t.id}" hidden><span>📷 ${t.resim_url ? "Resmi değiştir" : "Resim ekle"}</span></label>
          <small class="ipucu">Ortaklar ${t.no_bas}–${t.no_bit} numaralar. Resim ana sayfadaki "Parsel Temsilcisi" düğmesinde görünür.</small>` : ""}
      </div>`;
  }
  // ---------- Paylaşım bölümleri: Duyurular ve Restoran (görsel, metin, PDF) ----------
  // Duyuruyu yalnızca YK Başkanı, restoran paylaşımını restoran yetkilisi ve YK Başkanı yapar ve siler;
  // herkes görür, her paylaşım uygulamayı kullanan herkese sesli bildirimle duyurulur.
  // Paylaşımda tür seçilmez: dosya eklenirse türü dosyadan anlaşılır (görsel, PDF, Excel), eklenmezse metindir. Video kabul edilmez.
  const DOSYA_KABUL = "image/*,application/pdf,.pdf,.xlsx,.xls,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,text/csv";
  const excelMi = (f) => /\.(xlsx|xls|csv)$/i.test(f?.name || "");
  // Video yalnız TG Sohbeti'ne yüklenir (en fazla 50 MB). Duyurular ve Restoran'a YouTube / Instagram bağlantısı konur (2026-12-16, YK Başkanı isteği)
  const VIDEO_MB_TG = 50, LINK_BOLUM = ["duyuru", "restoran"];
  const VIDEO_YOK = "Buraya video yüklenmez.\n\nVideoyu YouTube'a ya da Instagram'a koyun, bağlantısını kopyalayıp yazı kutusuna yapıştırın.";
  // Büyük PDF uyarısı: yalnız bilgi verir, göndermeye engel olmaz
  const PDF_UYARI_MB = 2;
  const pdfUyari = (b, f) => LINK_BOLUM.includes(b) && f.size > PDF_UYARI_MB * 1048576 ? `<div class="pdf-uyari"><b>⚠️ Bu PDF büyük: ${(f.size / 1048576).toFixed(1).replace(".", ",")} MB</b>Çok kişi açınca aylık indirme hakkı çabuk biter. Olabiliyorsa küçültün. İsterseniz böyle de gönderebilirsiniz.</div>` : "";
  const videoBuyukMesaj = (f, mb = VIDEO_MB_TG) => `Bu video ${(f.size / 1048576).toFixed(0)} MB. Program için çok büyük olduğundan yayınlanamaz.\n\nEn fazla ${mb} MB'lık video yayınlanabilir (telefonla çekilmiş yaklaşık ${mb > 25 ? "30-40" : "15-20"} saniyelik video). Daha kısa bir video seçin ya da videoyu kısaltın.`;
  const videoMu = (f) => /^video\//.test(f?.type || "") || /\.(mp4|mov|m4v|avi|3gp|webm|mkv|hevc)$/i.test(f?.name || "");
  function dosyaTuru(f) {
    if (!f) return "metin";
    if (videoMu(f)) return "video";
    if (/^image\//.test(f.type) || /\.(jpe?g|png|heic|heif|webp|gif)$/i.test(f.name)) return "gorsel";
    if (f.type === "application/pdf" || /\.pdf$/i.test(f.name)) return "pdf";
    if (excelMi(f)) return "excel";
    return null;
  }
  const URL_RE = /https?:\/\/[^\s<>"']+/g;
  const urlTemiz = (u) => u.replace(/[).,;:!?]+$/, "");
  const youtubeId = (u) => (u.match(/(?:youtube\.com\/(?:watch\?(?:.*&)?v=|shorts\/|embed\/|live\/)|youtu\.be\/)([\w-]{11})/) || [])[1];
  function linkKarti(u) {
    let alan = ""; try { alan = new URL(u).hostname.replace(/^www\./, ""); } catch { return ""; }
    const yt = youtubeId(u);
    if (yt) return `<a class="link-kart youtube" href="${kac(u)}" target="_blank" rel="noopener"><span class="link-resim"><img src="https://i.ytimg.com/vi/${yt}/hqdefault.jpg" alt="" loading="lazy"><b>▶</b></span><span class="link-yazi"><b>▶ YouTube'da izle</b><small>${kac(alan)}</small></span></a>`;
    const ig = /instagram\.com$/.test(alan), fb = /facebook\.com$|fb\.watch$/.test(alan), tt = /tiktok\.com$/.test(alan);
    const [ikon, ad] = ig ? ["📸", "Instagram'da aç"] : fb ? ["📘", "Facebook'ta aç"] : tt ? ["🎵", "TikTok'ta aç"] : ["🌐", "Bağlantıyı aç"];
    return `<a class="link-kart ${ig ? "instagram" : ""}" href="${kac(u)}" target="_blank" rel="noopener"><span class="link-ikon">${ikon}</span><span class="link-yazi"><b>${ad}</b><small>${kac(alan)}</small></span></a>`;
  }
  // Metindeki adresler tıklanır olur; ilk adres ayrıca kart olarak gösterilir
  function linkliMetin(m) {
    let html = "", son = 0;
    for (const x of String(m).matchAll(URL_RE)) {
      const u = urlTemiz(x[0]);
      html += kac(m.slice(son, x.index)) + `<a href="${kac(u)}" target="_blank" rel="noopener">${kac(u)}</a>`;
      son = x.index + u.length;
    }
    html += kac(m.slice(son));
    // **koyu** yazı (yapay zekanın vurguladığı yerler)
    return html.replace(/\*\*([^*\n][^*]*?)\*\*/g, "<b>$1</b>");
  }
  const PAYLASIM_BOLUMU = {
    restoran: { ornekMetin: "Örn. Bu akşam balık günü!", ornekAciklama: "Örn. Haftanın menüsü", bos: "Henüz paylaşım yok." },
    duyuru: { ornekMetin: "Örn. Cumartesi günü saat 10.00'da sitede ilaçlama yapılacaktır.", ornekAciklama: "Örn. Genel Kurul daveti", bos: "Henüz duyuru yok." },
    muhasebe: { ornekMetin: "Örn. Kasım ayı gelir-gider tablosu hazırlandı.", ornekAciklama: "Örn. Kasım ayı mizanı", bos: "Henüz paylaşım yok." },
  };
  const MUHASEBE_GOREN = ["baskan", "yonetim", "muhasebe", "mudur"];
  const MASRAF_BASLIK = "Aylık Masraflar Listesi";
  // Muhasebe alt tuşları: Sporkent 87 ve Restoran (her birinin ayrı paylaşımları ve masraf listesi)
  let muhasebeAlt = "sporkent";
  const MUHASEBE_ALTLAR = [["sporkent", "🏢", "Sporkent 87 Ödeme Tablosu"], ["restoran", "🍽️", "Restoran Ödeme Tablosu"]];
  // Restoran: Menü / Duyurular (2026-12-01, kullanıcı isteği)
  let restoranSekme = "duyuru"; // 2026-12-12: restoran açılınca önce duyurular
  const paylasimSon = {};
  const altParam = (b) => b === "muhasebe" ? { alt: muhasebeAlt } : b === "restoran" ? { kategori: restoranSekme } : {};
  async function paylasimAc(b) {
    if (location.hash !== "#" + b) history.replaceState(null, "", "#" + b);
    goster(b);
    const kutu = $("#" + b);
    if (!kutu.innerHTML) kutu.innerHTML = `<p class="bos">Yükleniyor…</p>`;
    try { const v0 = await api(b + "_liste", altParam(b)); const v = b === "muhasebe" ? v0 : gorunum(v0); paylasimSon[b] = v; paylasimCiz(b, v); kutuYanipSon(); if (b === "duyuru") duyuruGorulduIsaretle(v); paylasimGorulduGonder(b, v); if (v0.yonetir || (b === "muhasebe" && oturum?.rol === "baskan")) eskiPdfOnizle(b, v0); }
    catch (e) { kutu.innerHTML = `<p class="hata">${kac(e.message)}</p>`; }
  }
  // Duyuru ve Restoran'da ekranda görülen paylaşımlar "gördü" sayılır (Kullanım Raporu'nda yalnızca YK Başkanı görür)
  const paylasimGorulenler = new Set();
  function paylasimGorulduGonder(b, v) {
    if (!["duyuru", "restoran"].includes(b)) return;
    okunmamis[b] = 0; if (b === "duyuru") okunmamis.taziye = 0;
    const yeni = v.paylasimlar.map((p) => p.id).filter((i) => !paylasimGorulenler.has(i));
    if (!yeni.length) return;
    yeni.forEach((i) => paylasimGorulenler.add(i));
    api("paylasim_goruldu", { ids: yeni }).catch(() => yeni.forEach((i) => paylasimGorulenler.delete(i)));
  }
  function restoranAc() { return paylasimAc("restoran"); }
  function duyuruAc() { return paylasimAc("duyuru"); }
  function muhasebeAc() { if (MUHASEBE_GOREN.includes(oturum?.rol)) return paylasimAc("muhasebe"); }
  // Muhasebeci: Yönetim Kurulu ekranındaki Sporkent 87 / Restoran / Aylık Masraflar tuşu doğrudan o bölümü açar
  // Ödeme tabloları ve Aylık Masraflar Listesi, Yönetim Kurulu ekranında ayrı tuşlar; Muhasebe tuşu kalktı (2026-11-30, kullanıcı isteği)
  const muhasebeDogrudan = () => MUHASEBE_GOREN.includes(oturum?.rol);
  const MUHASEBE_BASLIK = { sporkent: "🏢 Sporkent 87 Ödeme Tablosu", restoran: "🍽️ Restoran Ödeme Tablosu", masraf: "📋 " + "Aylık Masraflar Listesi" };
  // Duyurular ve Restoran WhatsApp görünümünde (2026-12-12, kullanıcı isteği): her paylaşım bir mesaj balonu
  const WA_BOLUM = ["duyuru", "restoran"];
  function paylasimHtml(b, p, yonetir, wa = false) {
    let ic = "";
    if (p.tur === "gorsel") ic = p.url ? `<button type="button" class="aidat-buyut" data-resim="${kac(p.url)}" aria-label="Tam ekran aç"><img src="${kac(p.url)}" alt=""></button>` : `<div class="foto-bos">Görsel açılamadı</div>`;
    else if (p.tur === "pdf" && p.url && p.onizleme) ic = `<a class="pdf-onizleme" href="${kac(p.url)}" target="_blank" rel="noopener">
        <img src="${kac(p.onizleme)}" alt="" loading="lazy"><span class="pdf-ad">📄 ${kac(p.dosya_adi || "PDF belgesi")}<small>Tamamını açmak için dokunun</small></span></a>`;
    else if (["pdf", "excel"].includes(p.tur)) ic = p.url ? `<a class="paylasim-pdf dosya-${p.tur}" href="${kac(p.url)}" target="_blank" rel="noopener">
        <span class="dosya-ikon">${p.tur === "excel" ? "📊" : "📄"}</span><span class="dosya-ad">${kac(p.dosya_adi || (p.tur === "excel" ? "Excel tablosu" : "PDF belgesi"))}</span></a>` : "";
    else if (p.tur === "video") {
      const kalan = p.silinme_at ? Math.max(1, Math.ceil((Date.parse(p.silinme_at) - Date.now()) / 3600e3)) : null;
      ic = p.url ? `<video class="paylasim-video" src="${kac(p.url)}#t=0.1" controls playsinline preload="metadata"></video>` : `<div class="foto-bos">Video açılamadı</div>`;
      if (kalan) ic += `<small class="video-sure">🎬 Video ${p.onay_bekliyor ? "onaylandıktan 24 saat sonra" : `${kalan} saat sonra`} kendiliğinden silinecek</small>`;
    }
    const masrafKart = b === "muhasebe" && String(p.metin || "").startsWith(MASRAF_BASLIK + " ·");
    if (wa && !(b === "duyuru" && p.stil === "taziye")) {
      const saat = new Date(p.created_at).toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit" });
      const sil = p.silebilir ?? yonetir;
      const ilkLink = p.metin ? String(p.metin).match(URL_RE)?.[0] : null;
      return `<div class="sohbet-mesaj ilk wa-pay${b === "restoran" ? " adsiz" : ""}${["gorsel", "video"].includes(p.tur) && p.url ? " medya" : ""}" data-pid="${p.id}" data-v="${p.id}">
        ${sil ? `<button type="button" class="wa-pay-menu" data-wa-pay-menu="${p.id}" aria-label="Mesaj seçenekleri">⌄</button>` : ""}
        ${p.onay_bekliyor ? `<div class="onay-bekleyen-duyuru">⏳ <b>Onay bekliyor</b> — Yönetim Kurulu Başkanı onaylayınca herkese yayınlanır.${p.onaylayabilir ? `
          <div class="dugmeler"><button type="button" class="kucuk-dugme tehlike" data-duyuru-onay="${p.id}" data-onay="0">✖ Reddet</button><button type="button" class="ana-dugme" data-duyuru-onay="${p.id}" data-onay="1">✔ Onayla ve yayınla</button></div>` : ""}</div>` : ""}
        ${b === "restoran" ? "" : `<b class="sohbet-ad" style="color:${sohbetRenk(p.ekleyen || "")}">${kac(p.ekleyen || "")}</b>`}
        ${ic}
        ${ilkLink ? linkKarti(urlTemiz(ilkLink)) : ""}
        ${p.metin ? `<p>${linkliMetin(p.metin)}</p>` : ""}
        <span class="wa-alt">${saat}</span>
      </div>`;
    }
    // Resimli duyuru çerçevesiz (2026-12-01, kullanıcı isteği); Aylık Masraflar Listesi'nde başlık kırmızı alanda yazdığı için alttaki yazı tekrarlanmaz
    const taziye = b === "duyuru" && p.stil === "taziye";
    return `<article class="paylasim${wa ? " wa-taziye" : ""}${b === "duyuru" ? " duyuru" : ""}${taziye ? " taziye" : ""}${masrafKart ? " masraf" : ""}${["gorsel", "video"].includes(p.tur) && p.url ? " gorselli" : ""}" data-v="${p.id}">
      ${p.onay_bekliyor ? `<div class="onay-bekleyen-duyuru">⏳ <b>Onay bekliyor</b> — Yönetim Kurulu Başkanı onaylayınca herkese yayınlanır.${p.onaylayabilir ? `
        <div class="dugmeler"><button type="button" class="kucuk-dugme tehlike" data-duyuru-onay="${p.id}" data-onay="0">✖ Reddet</button><button type="button" class="ana-dugme" data-duyuru-onay="${p.id}" data-onay="1">✔ Onayla ve yayınla</button></div>` : ""}</div>` : ""}
      <div class="paylasim-ust"><span>${kac(p.ekleyen)} · ${tarihSaat(p.created_at)}</span>
        ${(p.silebilir ?? yonetir) ? `<button type="button" class="kucuk-dugme tehlike" data-paylasim-sil="${p.id}">🗑 Sil</button>` : ""}</div>
      ${ic}
      ${p.metin && !taziye && !(masrafKart && p.tur === "pdf" && p.onizleme) ? (() => { const ilk = String(p.metin).match(URL_RE)?.[0]; return `${ilk ? linkKarti(urlTemiz(ilk)) : ""}<p class="paylasim-metin">${linkliMetin(p.metin)}</p>`; })() : ""}
    </article>`;
  }
  function paylasimCiz(b, v) {
    const ayar = PAYLASIM_BOLUMU[b];
    let siparis = "";
    if (b === "restoran") {
      const uluslar = v.tel ? telefonUluslararasi(v.tel) : "";
      const wpMetin = encodeURIComponent(`Merhaba, Sporkent sitesinden sipariş vermek istiyorum.\n${oturum?.unvan ? oturum.unvan + " · " : ""}${oturum?.ad || ""}\n\nSiparişim:\n`);
      // En üstte sipariş telefonu; hemen yanında Menü ve Duyurular tuşları
      const say = (k) => v.paylasimlar.filter((p) => (p.kategori || "duyuru") === k).length;
      // Sıra (2026-12-12, kullanıcı isteği): solda Duyurular, ortada sipariş hattı, sağda Menü
      const sekme = (k, e, ad) => `<button type="button" class="restoran-sekme sekme-${k}${restoranSekme === k ? " secili" : ""}" data-restoran-sekme="${k}"><span>${e}</span>${ad}<small>${say(k)}</small></button>`;
      siparis = `<div class="restoran-ust">
        ${sekme("duyuru", "📢", "Duyurular")}
        ${v.tel ? `<div class="restoran-siparis">
          <div class="siparis-yazi"><small>📞 Sipariş için</small>
          <span class="tel">${kac(v.tel)}</span></div>
          <div class="restoran-dugmeler">
            <a class="ara" href="tel:+${kac(uluslar)}"><span>📞</span>Ara</a>
            <a class="wp" href="https://wa.me/${kac(uluslar)}?text=${wpMetin}" target="_blank" rel="noopener"><span>💬</span>WhatsApp</a>
          </div>
        </div>` : `<div class="restoran-siparis bos-tel"><small>📞 Sipariş için</small><span class="ipucu">Telefon henüz girilmedi.</span></div>`}
        ${sekme("menu", "🍽️", "Menü")}
      </div>`;
    }
    const masraf = b === "muhasebe" && muhasebeAlt === "masraf";
    const form = v.yonetir ? `
      <form class="kart restoran-yonet ${masraf ? "masraf-form" : ""}" data-paylasim-form>
        <b class="restoran-form-baslik">${masraf ? `📋 ${MASRAF_BASLIK} · ${kac(v.masraf?.liste_ayi || "")}` : `➕ ${b === "duyuru" ? "Yeni duyuru" : b === "muhasebe" ? `Yeni paylaşım · ${kac(v.alt || "")}` : b === "restoran" ? (restoranSekme === "menu" ? "Menüye ekle" : "Yeni restoran duyurusu") : "Yeni paylaşım"}`}</b>
        ${masraf ? `<small class="ipucu">Listenin dosyasını ekleyin. Başlık kendiliğinden yazılır.</small>` : ""}
        <!-- Telefon tek "dosya" kutusunda galeriyi göstermiyor (Kamera / Dosyalar çıkıyor); bu yüzden üç ayrı tuş (2026-11-30, kullanıcı isteği) -->
        <small class="ipucu">${masraf ? "Listenin dosyasını ekleyin:" : `Eklemek isterseniz fotoğraf ya da dosya seçin (isteğe bağlı):`}</small>
        <div class="paylasim-kaynaklar">
          <label class="foto-dugme kaynak-tus"><input data-paylasim-dosya type="file" accept="image/*" capture="environment" hidden><span>📷<b>Kamera</b></span></label>
          <label class="foto-dugme kaynak-tus"><input data-paylasim-dosya type="file" accept="image/*" hidden><span>🖼️<b>Galeri</b></span></label>
          <label class="foto-dugme kaynak-tus"><input data-paylasim-dosya type="file" accept="${DOSYA_KABUL.replace("image/*,", "")}" hidden><span>📎<b>PDF / Excel</b></span></label>
        </div>
        <p data-paylasim-secilen class="ipucu" hidden></p>
        <div data-paylasim-onizleme class="paylasim-onizleme" hidden></div>
        <label>${masraf ? "Açıklama (isteğe bağlı)" : b === "duyuru" ? "Duyuru metni" : "Metin"}
          <textarea name="metin" rows="${masraf ? 2 : 4}" maxlength="3000" placeholder="${masraf ? ayar.ornekAciklama : ayar.ornekMetin}"></textarea>
        </label>
        <div data-link-onizleme class="paylasim-onizleme" hidden></div>
        <button class="ana-dugme" type="submit">📣 ${b === "duyuru" ? (v.onayli_paylasir ? "Onaya gönder" : "Duyur ve herkese bildir") : b === "muhasebe" ? "Paylaş ve yönetime bildir" : "Paylaş ve herkese bildir"}</button>
        ${b === "duyuru" && v.onayli_paylasir ? `<small class="ipucu">Duyurunuz önce Yönetim Kurulu Başkanının onayına gider; onaylanınca herkese yayınlanır ve bildirim gider.</small>` : ""}
        ${b === "muhasebe" ? `<small class="ipucu">Muhasebe bölümünü yalnızca YK Başkanı, yönetim kurulu üyeleri ve muhasebe görür; ortaklar görmez.</small>` : ""}
        ${b === "restoran" && oturum?.rol === "restoran" ? `<details class="restoran-tel-ayar"><summary>📞 Sipariş telefonunu değiştir</summary>
          <input name="tel" type="tel" maxlength="20" value="${kac(v.tel)}" placeholder="0532 123 45 67">
          <button type="button" class="ikincil" data-restoran-tel-kaydet style="width:100%;margin-top:8px">Telefonu kaydet</button>
        </details>` : ""}
      </form>` : b === "muhasebe" ? `<p class="ipucu muhasebe-not">📎 Bu bölüme paylaşımları <b>muhasebe</b>, yalnızca bilgisayardaki <b>Sporkent Muhasebe</b> programından yapar. Ödeme tablolarına ya da Aylık Masraflar Listesi'ne dokunarak paylaşımları görürsünüz${v.silebilir ? "; uygun görmediğinizi silebilirsiniz" : ""}. Ortakların hesap dökümleri <b>📒 Hesap Özetleri</b> tuşundadır.</p>` : "";
    const gorunen = b === "restoran" ? v.paylasimlar.filter((p) => (p.kategori || "duyuru") === restoranSekme) : v.paylasimlar;
    if (WA_BOLUM.includes(b)) return waPaylasimCiz(b, v, gorunen, siparis);
    const liste = gorunen.length ? gorunen.map((p) => paylasimHtml(b, p, v.silebilir ?? v.yonetir)).join("") : `<p class="bos">${masraf ? "Henüz masraf listesi paylaşılmadı." : b === "restoran" ? (restoranSekme === "menu" ? "Henüz menü paylaşılmadı." : "Henüz duyuru yok.") : ayar.bos}</p>`;
    // Muhasebe: üstte Sporkent 87 / Restoran alt tuşları, altında seçilenin masraf listesi durumu
    if (b === "muhasebe" && v.masraf) {
      const m = v.masraf;
      siparis = `${muhasebeDogrudan() ? (masraf ? `<p class="ipucu muhasebe-ay">📅 ${kac(m.liste_ayi)}</p>` : "") : `<div class="muhasebe-altlar">${MUHASEBE_ALTLAR.map(([k, i, ad]) => `<button type="button" class="muhasebe-alt alt-${k} ${k === muhasebeAlt ? "secili" : ""}" data-muhasebe-alt="${k}"><span>${i}</span>${ad}</button>`).join("")}</div>
      <button type="button" class="masraf-tus ${m.paylasildi_at ? "tamam" : "bekliyor"} ${masraf ? "secili" : ""}" data-masraf-ac>
        <span>📋</span><b>${MASRAF_BASLIK}</b><small>${kac(m.liste_ayi)} · ${m.paylasildi_at ? "✅ Paylaşıldı" : "⏳ Henüz paylaşılmadı"}</small></button>
      ${MUAVIN_GOREN.includes(oturum?.rol) ? `<button type="button" class="masraf-tus muavin-tus" data-muavinler-ac><span>📒</span><b>Hesap Özetleri</b><small>Ortakların hesap dökümleri</small></button>` : ""}`}
      ${masraf ? `<div class="masraf-durum ${m.paylasildi_at ? "tamam" : "bekliyor"}">
        <span>${m.paylasildi_at ? `✅ Paylaşıldı: ${tarihSaat(m.paylasildi_at)}` : `⏳ Bu ay henüz paylaşılmadı. Her ayın ilk iş gününde paylaşılır (1'i cumartesi, pazar ya da resmî tatilse sonraki ilk iş günü). Bu ay: <b>${m.gun ? new Date(m.gun + "T00:00:00").toLocaleDateString("tr-TR", { day: "numeric", month: "long", weekday: "long" }) : "ayın 1'i"}</b>. O gün paylaşılmazsa akşam 20.00'de muhasebeye, YK Başkanına ve YK üyelerine bildirim gider.`}</span>
      </div>` : ""}`;
    }
    // Restoran ve Muhasebe: paylaşımlar (en yenisi üstte) önce, yeni paylaşım penceresi en altta
    const onayNotu = v.bekleyen_onay ? `<button type="button" class="onay-bekleyen-duyuru veri-git" data-veri-ac="duyuru">⏳ Onayınızı bekleyen <b>${v.bekleyen_onay}</b> animatör duyurusu var. Onaylamak için dokunun (Veri Girişi).</button>` : "";
    // Sporkent 87 / Restoran Ödeme Tablosu: yenisi gelince öncekiler silinir (2026-12-01)
    const yenileNotu = b === "muhasebe" && !masraf && v.yonetir ? `<p class="ipucu tablo-yenile">♻️ Yeni tablo paylaştığınızda öncekiler herkesin ekranından kendiliğinden silinir; yalnız en son tablo görünür.</p>` : "";
    $("#" + b).innerHTML = b === "duyuru" ? onayNotu + form + siparis + liste : siparis + liste + yenileNotu + form;
  }
  // WhatsApp görünümü (2026-12-12, kullanıcı isteği): yeşil başlık, duvar kâğıdı, eskiden yeniye balonlar, gün etiketleri,
  // altta "Mesaj" kutusu (📎 galeri / kamera / belge, yeşil gönder tuşu). Yalnız paylaşım yetkisi olanlar yazar; ötekilere WhatsApp'taki gibi not çıkar.
  function waPaylasimCiz(b, v, gorunen, ust) {
    const menu = b === "restoran" && restoranSekme === "menu";
    const baslik = b === "duyuru" ? ["📢", "Duyurular", "Sporkent İşletme Kooperatifi · tüm ortaklar"]
      : menu ? ["🍽️", "Restoran Menüsü", "Palmiye Restoran"] : ["📢", "Restoran Duyuruları", "Palmiye Restoran"];
    const sirali = gorunen.slice().sort((a, c) => String(a.created_at).localeCompare(String(c.created_at)));
    let gun = "", balonlar = "";
    for (const p of sirali) {
      const g = sohbetGun(p.created_at);
      if (g !== gun) { gun = g; balonlar += `<div class="sohbet-gun"><span>${kac(g)}</span></div>`; }
      balonlar += paylasimHtml(b, p, v.silebilir ?? v.yonetir, true);
    }
    if (!sirali.length) balonlar = `<p class="wa-bilgi">${b === "restoran" ? (menu ? "Henüz menü paylaşılmadı." : "Henüz duyuru yok.") : "Henüz duyuru yok."}</p>`;
    const yazar = !!v.yonetir;
    const yazi = b === "duyuru" ? ("Duyuru yazın") : menu ? "Menüye ekleyin" : "Duyuru yazın";
    const kutu = yazar ? `<form class="sohbet-form wa-yaz" data-paylasim-form>
        ${b === "restoran" && oturum?.rol === "restoran" ? `<details class="restoran-tel-ayar wa-tel"><summary>📞 Sipariş telefonunu değiştir</summary>
          <input name="tel" type="tel" maxlength="20" value="${kac(v.tel)}" placeholder="0532 123 45 67">
          <button type="button" class="ikincil" data-restoran-tel-kaydet style="width:100%;margin-top:8px">Telefonu kaydet</button></details>` : ""}
        <p data-paylasim-secilen class="wa-secilen" hidden></p>
        <div data-paylasim-onizleme class="paylasim-onizleme wa-onizleme" hidden></div>
        <div data-link-onizleme class="paylasim-onizleme wa-onizleme" hidden></div>
        <div class="wa-ek-panel" data-wa-ek-panel hidden>
          <label class="wa-ek-tus galeri"><span>${SIMGE.galeri}</span>Galeri<input data-paylasim-dosya type="file" accept="image/*" hidden></label>
          <label class="wa-ek-tus kamera"><span>${SIMGE.kamera}</span>Kamera<input data-paylasim-dosya type="file" accept="image/*" capture="environment" hidden></label>
          <label class="wa-ek-tus belge"><span>${SIMGE.belge}</span>Belge<input data-paylasim-dosya type="file" accept="${DOSYA_KABUL.replace("image/*,", "")}" hidden></label>
        </div>
        ${b === "duyuru" && v.onayli_paylasir ? `<small class="wa-onay-not">Duyurunuz YK Başkanı onaylayınca yayınlanır.</small>` : ""}
        <small class="wa-onay-not">🎬 Video için YouTube ya da Instagram bağlantısını yapıştırın.</small>
        <div class="sohbet-satir">
          <div class="wa-kutu">
            <textarea name="metin" rows="1" maxlength="3000" placeholder="${yazi}"></textarea>
            <button type="button" class="wa-ikon" data-wa-ek-ac aria-label="Ekle: galeri, kamera, belge">${SIMGE.atac}</button>
            <label class="wa-ikon" aria-label="Fotoğraf çek">${SIMGE.kamera}<input data-paylasim-dosya type="file" accept="image/*" capture="environment" hidden></label>
          </div>
          <button type="submit" class="sohbet-gonder" aria-label="Gönder">${SIMGE.gonder}</button>
        </div>
      </form>` : "";
    const onayNotu = b === "duyuru" && v.bekleyen_onay ? `<button type="button" class="onay-bekleyen-duyuru veri-git" data-veri-ac="duyuru">⏳ Onayınızı bekleyen <b>${v.bekleyen_onay}</b> animatör duyurusu var. Onaylamak için dokunun (Veri Girişi).</button>` : "";
    $("#" + b).innerHTML = `${ust}${onayNotu}<div class="wa-sayfa">
      <div class="sohbet-liste wa-kanal"><p class="wa-bilgi">${menu ? "🍽️ Menü, yenisi yüklenene kadar burada kalır." : "🕒 Duyurular 24 saat sonra kendiliğinden silinir."}</p>${balonlar}</div>
      ${kutu}
    </div>`;
    // WhatsApp gibi en yeni mesaj altta görünsün
    requestAnimationFrame(() => $("#" + b).querySelector(".wa-kanal")?.lastElementChild?.scrollIntoView({ block: "end" }));
  }
  function waPaylasimMenu(b, id) {
    document.querySelector(".wa-menu-perde")?.remove();
    const p = document.createElement("div"); p.className = "wa-menu-perde";
    p.innerHTML = `<div class="wa-menu" role="menu">
      <button type="button" class="wa-menu-satir tehlike" data-sil><span>🗑</span>Herkesten sil</button>
      <button type="button" class="wa-menu-satir vazgec" data-vazgec>Vazgeç</button></div>`;
    p.addEventListener("click", async (e) => {
      if (e.target === p || e.target.closest("[data-vazgec]")) return p.remove();
      if (!e.target.closest("[data-sil]")) return;
      p.remove();
      if (!confirm(b === "duyuru" ? "Bu duyuru herkesten silinsin mi?" : "Bu paylaşım herkesten silinsin mi?")) return;
      try { await api(b + "_sil", { id }); mesaj(b === "duyuru" ? "Duyuru silindi." : "Paylaşım silindi."); await paylasimAc(b); }
      catch (err) { mesaj(err.message); }
    });
    document.body.appendChild(p);
  }
  // ---------- PDF önizleme: ilk sayfa JPEG'e çizilir, sayfadaki en büyük yazı başlık sayılır ----------
  const PDFJS = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/";
  let pdfjsYuk = null;
  function pdfjsAl() {
    if (window.pdfjsLib) return Promise.resolve(window.pdfjsLib);
    return pdfjsYuk ||= new Promise((ok, red) => {
      const s = document.createElement("script"); s.src = PDFJS + "pdf.min.js";
      s.onload = () => { window.pdfjsLib.GlobalWorkerOptions.workerSrc = PDFJS + "pdf.worker.min.js"; ok(window.pdfjsLib); };
      s.onerror = () => { pdfjsYuk = null; red(new Error("PDF okuyucu yüklenemedi")); };
      document.head.append(s);
    });
  }
  async function sayfaBasligi(sayfa) {
    const t = await sayfa.getTextContent();
    const o = t.items.filter((x) => x.str && x.str.trim()).map((x) => ({ s: x.str, h: Math.hypot(x.transform[2], x.transform[3]), y: x.transform[5] }));
    if (!o.length) return "";
    const enBuyuk = Math.max(...o.map((x) => x.h));
    const sec = o.filter((x) => x.h >= enBuyuk * 0.85);
    const ustY = Math.max(...sec.map((x) => x.y));
    const b = sec.filter((x) => ustY - x.y <= enBuyuk * 2.6).map((x) => x.s).join(" ").replace(/\s+/g, " ").trim();
    return b.length >= 3 && b.length <= 120 ? b : "";
  }
  async function pdfOnizle(kaynak) {
    const lib = await pdfjsAl();
    const doc = await lib.getDocument(kaynak instanceof Blob ? { data: new Uint8Array(await kaynak.arrayBuffer()) } : { url: kaynak }).promise;
    try {
      const sayfa = await doc.getPage(1);
      const v = sayfa.getViewport({ scale: Math.min(2, 1100 / sayfa.getViewport({ scale: 1 }).width) });
      const c = document.createElement("canvas"); c.width = Math.round(v.width); c.height = Math.round(v.height);
      const cx = c.getContext("2d"); cx.fillStyle = "#fff"; cx.fillRect(0, 0, c.width, c.height);
      await sayfa.render({ canvasContext: cx, viewport: v }).promise;
      const resim = await new Promise((ok) => c.toBlob(ok, "image/jpeg", 0.82));
      let baslik = await sayfaBasligi(sayfa).catch(() => "");
      if (!baslik) { try { const m = await doc.getMetadata(); const t = String(m?.info?.Title || "").trim(); if (t && !/untitled|microsoft|\.(docx?|pdf|xlsx?)$/i.test(t)) baslik = t.slice(0, 120); } catch {} }
      return { resim, baslik };
    } finally { doc.destroy(); }
  }
  async function onizlemeYukle(b, resim) {
    const { yol, adres } = await api("yukleme_adresi", { tur: b, uzanti: "jpg" });
    const r = await fetch(adres, { method: "PUT", headers: { "Content-Type": "image/jpeg", "x-upsert": "false" }, body: resim });
    if (!r.ok) throw new Error("Önizleme yüklenemedi.");
    return yol;
  }
  const pdfDenenen = new Set();
  async function eskiPdfOnizle(b, v) {
    const eksik = (v.paylasimlar || []).filter((p) => p.tur === "pdf" && p.url && !p.onizleme && !pdfDenenen.has(p.id));
    if (!eksik.length) return;
    let oldu = false;
    for (const p of eksik) {
      pdfDenenen.add(p.id);
      try { const o = await pdfOnizle(p.url); const yol = await onizlemeYukle(b, o.resim); await api("paylasim_onizleme", { id: p.id, onizleme: yol, dosya_adi: o.baslik }); oldu = true; } catch {}
    }
    if (oldu && !$("#ekran-" + b).hidden) paylasimAc(b);
  }
  // Görsel küçültülüp JPEG olarak, PDF olduğu gibi yüklenir (en fazla 50 MB)
  async function paylasimDosyaYukle(b, f) {
    const tur = dosyaTuru(f);
    let blob = f, uzanti, tip;
    if (tur === "gorsel") { blob = await kucult(f, 2400); uzanti = "jpg"; tip = "image/jpeg"; }
    else if (tur === "video") {
      if (b !== "tgsohbet") throw new Error(VIDEO_YOK);
      if (f.size > VIDEO_MB_TG * 1048576) throw new Error(videoBuyukMesaj(f));
      uzanti = (f.name.split(".").pop() || "").toLowerCase();
      if (!["mp4", "mov", "m4v", "webm", "3gp"].includes(uzanti)) uzanti = /quicktime/.test(f.type) ? "mov" : "mp4";
      // Tür, sunucudaki izin listesiyle uyumlu olsun diye uzantıdan belirlenir (güvenlik raporu md. 8)
      tip = { mp4: "video/mp4", mov: "video/quicktime", m4v: "video/x-m4v", webm: "video/webm", "3gp": "video/3gpp" }[uzanti];
    }
    else if (tur === "excel") {
      uzanti = f.name.split(".").pop().toLowerCase();
      tip = { xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", xls: "application/vnd.ms-excel", csv: "text/csv" }[uzanti];
    } else { uzanti = "pdf"; tip = "application/pdf"; }
    if (blob.size > 50 * 1048576) throw new Error("Dosya çok büyük (en fazla 50 MB).");
    const { yol, adres } = await api("yukleme_adresi", { tur: b, uzanti });
    const r = await fetch(adres, { method: "PUT", headers: { "Content-Type": tip, "x-upsert": "false" }, body: blob });
    if (!r.ok) throw new Error("Dosya yüklenemedi, tekrar deneyin.");
    return yol;
  }
  // ---------- Taziye Mesajı: YK Başkanı vefat görselini hazırlar, duyurularda siyah kartla ve müzikle paylaşır (2026-12-02, kullanıcı isteği) ----------
  let taziyeFoto = null, taziyeBlob = null, taziyeAdres = null;
  const trBuyuk = (s) => String(s || "").toLocaleUpperCase("tr-TR");
  const trBaslik = (s) => String(s || "").trim().split(/\s+/).filter(Boolean).map((k) => k.charAt(0).toLocaleUpperCase("tr-TR") + k.slice(1).toLocaleLowerCase("tr-TR")).join(" ");
  // "süleyman yaşar" → "Süleyman YAŞAR": soyadı her zaman büyük harf (2026-12-02, kullanıcı isteği)
  const trAdSoyad = (s) => { const k = trBaslik(s).split(" ").filter(Boolean); if (k.length > 1) k[k.length - 1] = trBuyuk(k.at(-1)); return k.join(" "); };
  const TAZIYE_YAKINLIK = ["annesi", "babası", "eşi", "kızı", "oğlu", "kardeşi", "ablası", "ağabeyi", "kayınvalidesi", "kayınpederi", "anneannesi", "babaannesi", "dedesi"];
  function taziyeAc() {
    if (oturum?.rol !== "baskan") return anaAc();
    if (location.hash !== "#taziye") history.replaceState(history.state, "", "#taziye");
    goster("taziye");
    if ($("#taziye form")) return taziyeListe();
    $("#taziye").innerHTML = `
      <button class="geri geri-tam" type="button" data-geri-yk><span class="geri-ok" aria-hidden="true">←</span> Geri</button>
      <form class="kart taziye-form" data-taziye-form>
        <b class="restoran-form-baslik">🖤 Taziye Mesajı</b>
        <p class="ipucu">Bilgileri yazın, varsa fotoğrafı seçin ve <b>Görseli oluştur</b>'a basın. Görsel kooperatifin taziye formatında hazırlanır; Duyurular'da siyah kartla paylaşılır, açan ortaklarda taziye müziği çalar.</p>
        <fieldset class="taziye-grup"><legend>Vefat eden</legend>
          <label>Adı soyadı<input name="ad" maxlength="60" autocomplete="off" data-ad-soyad></label>
          <div class="taziye-cinsiyet"><label><input type="radio" name="cins" value="k" checked> Kadın</label><label><input type="radio" name="cins" value="e"> Erkek</label></div>
          <label class="foto-dugme kaynak-tus taziye-foto-tus"><input data-taziye-foto type="file" accept="image/*" hidden><span>🖼️<b>Fotoğrafını seç (isteğe bağlı)</b></span></label>
          <p class="ipucu" data-taziye-foto-ad hidden></p>
          <button type="button" class="kucuk-dugme tehlike" data-taziye-foto-kaldir hidden>✖ Fotoğrafı kaldır</button>
        </fieldset>
        <fieldset class="taziye-grup"><legend>Ortakla yakınlığı</legend>
          <label>Ortağın nesi?<input name="yakinlik" list="taziye-yakinlik" maxlength="30" autocomplete="off"></label>
          <datalist id="taziye-yakinlik"><option value="Ortağın kendisi">${TAZIYE_YAKINLIK.map((y) => `<option value="${y}">`).join("")}</datalist>
          <small class="ipucu">Vefat eden ortağın kendisiyse “Ortağın kendisi” seçin.</small>
          <label>Ortak numarası<input name="no" inputmode="numeric" maxlength="5" autocomplete="off"></label>
          <div data-taziye-ortak>
            <label>Ortağın adı soyadı<input name="ortak" maxlength="60" autocomplete="off" data-ad-soyad></label>
            <div class="taziye-cinsiyet"><label><input type="radio" name="ocins" value="k" checked> Hanımefendi</label><label><input type="radio" name="ocins" value="e"> Beyefendi</label></div>
          </div>
        </fieldset>
        <fieldset class="taziye-grup"><legend>Cenaze töreni</legend>
          <label>Gün<input name="gun" maxlength="40" autocomplete="off" autocapitalize="characters"></label>
          <label>Yer ve saat<textarea name="yer" rows="4" maxlength="260">Merhumenin cenazesi, İstanbul, Şakirin Camii'nde öğle namazından sonra kılınacak cenaze namazının ardından Çamlıca Mezarlığı'na defnedilecektir.</textarea></label>
        </fieldset>
        <button class="ana-dugme" type="submit">🖼️ Görseli oluştur</button>
        <div data-taziye-sonuc hidden>
          <img class="taziye-onizleme" alt="Taziye görseli">
          <button type="button" class="ana-dugme taziye-paylas" data-taziye-paylas>🖤 Duyurularda paylaş ve herkese bildir</button>
          <a class="ikincil taziye-indir" data-taziye-indir download="taziye.jpg">⬇️ Telefona kaydet (WhatsApp için)</a>
          <small class="ipucu">Bildirim “🖤 Vefat ve Taziye” başlığıyla gider. Duyuruyu açan ortakların telefonunda taziye müziği 4 saniye çalar.</small>
        </div>
      </form>
      <div data-taziye-liste></div>`;
    taziyeListe();
  }
  // Paylaşılmış taziye mesajları: YK Başkanı istediğinde siler; duyurulardan ve sunucudan kalkar (2026-12-02, kullanıcı isteği)
  async function taziyeListe() {
    const k = $("#taziye [data-taziye-liste]"); if (!k) return;
    try {
      const v = await api("duyuru_liste"), t = (v.paylasimlar || []).filter((p) => p.stil === "taziye");
      k.innerHTML = t.length ? `<h3 class="taziye-liste-baslik">🖤 Paylaşılan taziye mesajları (${t.length})</h3>
        ${t.map((p) => `<div class="kart taziye-satir">
          ${p.url ? `<img src="${kac(p.url)}" alt="" loading="lazy">` : ""}
          <div><small>${tarihSaat(p.created_at)}</small>
          <button type="button" class="kucuk-dugme tehlike" data-taziye-sil="${p.id}">🗑 Sil</button></div></div>`).join("")}` : "";
    } catch { k.innerHTML = ""; }
  }
  function taziyeBilgi(f) {
    const kadin = f.cins.value === "k", kendisi = /kendisi/i.test(f.yakinlik.value);
    return {
      ad: trAdSoyad(f.ad.value), kadin, kendisi, no: f.no.value.replace(/\D/g, ""),
      yakinlik: f.yakinlik.value.trim().toLocaleLowerCase("tr-TR"), ortak: trAdSoyad(f.ortak.value), okadin: f.ocins.value === "k",
      gun: trBuyuk(f.gun.value.trim()), yer: f.yer.value.trim().replace(/\s+/g, " "),
    };
  }
  function taziyeMetin(b) {
    const hitap = (k) => (k ? "hanımefendinin" : "beyefendinin");
    const kim = b.kendisi ? `Kooperatifimizin ${b.no} numaralı ortağı ${b.ad} ${hitap(b.kadin)}` : `Kooperatifimizin ${b.no} numaralı ortağı ${b.ortak} ${hitap(b.okadin)} sevgili ${b.yakinlik} ${b.ad} ${hitap(b.kadin)}`;
    return `${kim} vefatını derin bir üzüntüyle öğrendik.\n\nCenaze: ${b.gun.toLocaleLowerCase("tr-TR").replace(/(^|[\s(])(\p{L})/gu, (m, o, h) => o + h.toLocaleUpperCase("tr-TR"))}. ${b.yer}\n\nHak'ın rahmetine kavuşan ${b.kadin ? "merhumeye" : "merhuma"} yüce Allah'tan rahmet, kederli ailesi ve sevenlerine başsağlığı diliyoruz.\n\nSporkent İşletme Kooperatifi Yönetim Kurulu`;
  }
  const resimYukle = (src) => new Promise((ok, hata) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => hata(new Error("Resim açılamadı.")); i.src = src; });
  // 1080×1350, örnek taziye görselinin düzeni: siyah zemin, üstte logo + VEFAT ve TAZİYE + siyah kurdele, kemerli fotoğraf, cenaze kutusu
  async function taziyeCiz(b, foto) {
    const d = foto ? 0 : -330, W = 1080, H = 1350 + d, c = document.createElement("canvas"); c.width = W; c.height = H;
    const x = c.getContext("2d"), yazi = '"Segoe UI", "Open Sans", -apple-system, Roboto, Arial, sans-serif';
    x.fillStyle = "#000"; x.fillRect(0, 0, W, H);
    try { const bas = await resimYukle("taziye-baslik.png"); const o = 1.2; x.drawImage(bas, 80, 26, bas.naturalWidth * o, bas.naturalHeight * o); } catch {}
    const kemer = (kx, ky, w, h, r = 14) => { x.beginPath(); x.moveTo(kx, ky + w / 2); x.arc(kx + w / 2, ky + w / 2, w / 2, Math.PI, 0); x.lineTo(kx + w, ky + h - r); x.quadraticCurveTo(kx + w, ky + h, kx + w - r, ky + h); x.lineTo(kx + r, ky + h); x.quadraticCurveTo(kx, ky + h, kx, ky + h - r); x.closePath(); };
    if (foto) {
      kemer(360, 238, 360, 370, 18); x.strokeStyle = "#9a9a9a"; x.lineWidth = 2; x.stroke();
      x.save(); kemer(372, 250, 336, 347); x.clip();
      const o = Math.max(336 / foto.naturalWidth, 347 / foto.naturalHeight), iw = foto.naturalWidth * o, ih = foto.naturalHeight * o; x.drawImage(foto, 372 + (336 - iw) / 2, 250 + (347 - ih) * 0.3, iw, ih);
      x.restore(); kemer(372, 250, 336, 347); x.strokeStyle = "#fff"; x.lineWidth = 5; x.stroke();
    }
    x.textAlign = "center"; x.textBaseline = "alphabetic"; x.fillStyle = "#fff";
    const font = (boy, kalin = 700) => { x.font = `${kalin} ${boy}px ${yazi}`; };
    const sigdir = (t, boy, kalin, enFazla) => { let b2 = boy; do { font(b2, kalin); b2 -= 2; } while (x.measureText(t).width > enFazla && b2 > 20); };
    const aralikli = (t, y, aralik) => { const harf = [...t], gen = harf.reduce((a, h) => a + x.measureText(h).width, 0) + aralik * (harf.length - 1); let px = W / 2 - gen / 2; x.textAlign = "left"; for (const h of harf) { x.fillText(h, px, y); px += x.measureText(h).width + aralik; } x.textAlign = "center"; };
    const sar = (t, enFazla) => { const s = []; let a = ""; for (const k of t.split(" ")) { const d = a ? a + " " + k : k; if (x.measureText(d).width > enFazla && a) { s.push(a); a = k; } else a = d; } if (a) s.push(a); return s; };
    // Ad SOYAD (soyadı büyük harf)
    const baslik = b.ad || "Ad SOYAD";
    sigdir(baslik, 66, 800, 960); x.fillText(baslik, W / 2, 682 + d);
    x.fillStyle = "#8a8a8a"; x.fillRect(W / 2 - 80, 700 + d, 160, 3); x.fillStyle = "#fff";
    let y = 750 + d;
    font(31, 600); x.fillText(`Kooperatifimizin ${b.no || "…"} numaralı ortağı`, W / 2, y); y += 42;
    if (!b.kendisi) { const s = `${b.ortak || "…"} ${b.okadin ? "hanımefendinin" : "beyefendinin"} sevgili ${b.yakinlik || "…"}`; sigdir(s, 31, 600, 960); x.fillText(s, W / 2, y); y += 56; } else y += 14;
    const cumle = `${b.ad || "…"} ${b.kadin ? "hanımefendinin" : "beyefendinin"} vefatını derin bir üzüntüyle öğrendik.`; sigdir(cumle, 28, 400, 960); x.fillText(cumle, W / 2, y);
    // Cenaze kutusu
    font(27, 400); const yer = sar(b.yer || "Cenaze yeri ve saati", 860).slice(0, 4);
    const kutuUst = y + 31, kutuH = 84 + yer.length * 37;
    x.fillStyle = "#0b0b0b"; x.fillRect(70, kutuUst, 940, kutuH); x.strokeStyle = "#7a7a7a"; x.lineWidth = 2; x.strokeRect(70, kutuUst, 940, kutuH);
    x.fillStyle = "#fff"; sigdir(b.gun || "BUGÜN", 34, 800, 880); x.fillText(b.gun || "BUGÜN", W / 2, kutuUst + 50);
    x.fillStyle = "#e2e2e2"; font(27, 400); yer.forEach((s, i) => x.fillText(s, W / 2, kutuUst + 97 + i * 37));
    y = kutuUst + kutuH + 51;
    x.fillStyle = "#fff"; font(28, 700);
    x.fillText(`Hak’ın rahmetine kavuşan ${b.kadin ? "merhumeye" : "merhuma"} yüce Allah’tan rahmet,`, W / 2, y);
    x.fillText("kederli ailesi ve sevenlerine başsağlığı diliyoruz.", W / 2, y + 38);
    const alt = y + 110;
    x.fillStyle = "#b9b9b9"; font(30, 700); aralikli("SPORKENT İŞLETME KOOPERATİFİ", alt, 4);
    x.fillStyle = "#fff"; aralikli("YÖNETİM KURULU", alt + 43, 4);
    // Görsel içeriğe göre kısalır: altta boşluk kalmaz, çerçeve en son çizilir
    const son = document.createElement("canvas"); son.width = W; son.height = Math.min(H, alt + 43 + 66);
    const sx = son.getContext("2d"); sx.drawImage(c, 0, 0);
    sx.strokeStyle = "#5a5a5a"; sx.lineWidth = 2; sx.strokeRect(23, 23, W - 46, son.height - 46);
    return await new Promise((ok) => son.toBlob(ok, "image/jpeg", 0.92));
  }
  $("#taziye").addEventListener("change", async (e) => {
    if (e.target.matches("[data-taziye-foto]")) {
      const f = e.target.files?.[0]; if (!f) return;
      try { taziyeFoto = await resimYukle(URL.createObjectURL(f)); const n = $("#taziye [data-taziye-foto-ad]"); n.textContent = "✅ Fotoğraf seçildi: " + f.name; n.hidden = false; $("#taziye [data-taziye-foto-kaldir]").hidden = false; }
      catch (err) { mesaj(err.message); }
    }
    // Hazır cenaze metni: kadın → "Merhumenin", erkek → "Merhumun" (2026-12-02, kullanıcı isteği)
    if (e.target.name === "cins") { const y = e.target.form.yer; y.value = y.value.replace(/^Merhum(enin|un)(?=\s)/, e.target.value === "k" ? "Merhumenin" : "Merhumun"); }
    if (e.target.name === "yakinlik" || e.target.name === "no") $("#taziye [data-taziye-ortak]").hidden = /kendisi/i.test(e.target.form.yakinlik.value);
  });
  $("#taziye").addEventListener("input", (e) => {
    if (e.target.name === "yakinlik") $("#taziye [data-taziye-ortak]").hidden = /kendisi/i.test(e.target.value);
    // Gün her zaman büyük harf; klavye küçük harfte olsa da
    if (e.target.name === "gun") { const i = e.target, a = i.selectionStart, b2 = i.selectionEnd, v = trBuyuk(i.value); if (v !== i.value) { i.value = v; try { i.setSelectionRange(a, b2); } catch {} } }
  });
  // Ad soyad kutusundan çıkınca soyadı büyük harfe çevrilir
  $("#taziye").addEventListener("focusout", (e) => { if (e.target.matches?.("[data-ad-soyad]") && e.target.value.trim()) e.target.value = trAdSoyad(e.target.value); });
  $("#taziye").addEventListener("click", async (e) => {
    const sil = e.target.closest("[data-taziye-sil]");
    if (sil) {
      if (!confirm("Bu taziye mesajı Duyurular'dan herkesten silinsin mi?")) return;
      sil.disabled = true;
      try { await api("duyuru_sil", { id: Number(sil.dataset.taziyeSil) }); mesaj("Taziye mesajı silindi."); taziyeListe(); }
      catch (err) { mesaj(err.message); sil.disabled = false; }
      return;
    }
    if (!e.target.closest("[data-taziye-foto-kaldir]")) return;
    taziyeFoto = null; $("#taziye [data-taziye-foto]").value = "";
    $("#taziye [data-taziye-foto-ad]").hidden = true; e.target.closest("[data-taziye-foto-kaldir]").hidden = true;
  });
  $("#taziye").addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = e.target, b = taziyeBilgi(f);
    const eksik = !b.ad ? "Vefat edenin adını soyadını yazın." : !b.no ? "Ortak numarasını yazın." : !b.kendisi && !b.ortak ? "Ortağın adını soyadını yazın." : !b.kendisi && !b.yakinlik ? "Ortakla yakınlığını yazın." : !b.yer ? "Cenaze yerini ve saatini yazın." : "";
    if (eksik) return mesaj(eksik);
    taziyeBlob = await taziyeCiz(b, taziyeFoto);
    if (taziyeAdres) URL.revokeObjectURL(taziyeAdres);
    taziyeAdres = URL.createObjectURL(taziyeBlob);
    const s = $("#taziye [data-taziye-sonuc]"); s.hidden = false;
    s.querySelector("img").src = taziyeAdres; s.querySelector("[data-taziye-indir]").href = taziyeAdres;
    s.querySelector("[data-taziye-indir]").download = `Taziye - ${b.ad}.jpg`;
    f._metin = taziyeMetin(b);
    s.scrollIntoView({ behavior: "smooth", block: "start" });
  });
  $("#taziye").addEventListener("click", async (e) => {
    const t = e.target.closest("[data-taziye-paylas]"); if (!t) return;
    const f = $("#taziye [data-taziye-form]");
    if (!taziyeBlob || !f._metin) return mesaj("Önce görseli oluşturun.");
    if (!confirm("Taziye duyurusu herkese yayınlansın ve bildirim gitsin mi?")) return;
    t.disabled = true; t.textContent = "Gönderiliyor…";
    try {
      const { yol, adres } = await api("yukleme_adresi", { tur: "duyuru", uzanti: "jpg" });
      const r = await fetch(adres, { method: "PUT", headers: { "Content-Type": "image/jpeg", "x-upsert": "false" }, body: taziyeBlob });
      if (!r.ok) throw new Error("Görsel yüklenemedi, tekrar deneyin.");
      await api("duyuru_paylas", { tur: "gorsel", yol, metin: f._metin, stil: "taziye" });
      mesaj("Taziye duyurusu yayınlandı; herkese bildirildi.");
      taziyeFoto = taziyeBlob = null; $("#taziye").innerHTML = "";
      // Ana sayfaya dönülür: paylaşan da Duyurular tuşunun siyah yanıp söndüğünü görür, müziği duyar
      history.replaceState(null, "", "#ana"); anaAc(); yenile();
    } catch (err) { mesaj(err.message); t.disabled = false; t.textContent = "🖤 Duyurularda paylaş ve herkese bildir"; }
  });
  $("#duyuru").addEventListener("click", async (e) => {
    const o = e.target.closest("[data-duyuru-onay]"); if (!o) return;
    const onay = o.dataset.onay === "1";
    if (!onay && !confirm("Bu duyuru reddedilsin mi? Yayınlanmaz ve silinir; animatöre bildirilir.")) return;
    o.disabled = true;
    try {
      await api("duyuru_onayla", { id: Number(o.dataset.duyuruOnay), onay });
      mesaj(onay ? "Duyuru onaylandı ve herkese yayınlandı." : "Duyuru reddedildi.");
      await paylasimAc("duyuru");
    } catch (err) { mesaj(err.message); o.disabled = false; }
  });
  for (const b of ["restoran", "duyuru", "muhasebe"]) {
    const kutu = $("#" + b);
    kutu.addEventListener("click", async (e) => {
      const r = e.target.closest("[data-resim]"); if (r) return resimGoster(r.dataset.resim);
      const wm = e.target.closest("[data-wa-pay-menu]"); if (wm) return waPaylasimMenu(b, Number(wm.dataset.waPayMenu));
      const we = e.target.closest("[data-wa-ek-ac]"); if (we) { const pn = kutu.querySelector("[data-wa-ek-panel]"); if (pn) pn.hidden = !pn.hidden; return; }
      if (e.target.closest("[data-masraf-ac]")) { muhasebeAlt = "masraf"; yeniSil("masraf"); return paylasimAc(b); }
      if (e.target.closest("[data-muavinler-ac]")) { history.pushState({ muh: 1 }, "", "#muavinler"); return muavinlerAc(); }
      const rs = e.target.closest("[data-restoran-sekme]");
      if (rs) { restoranSekme = rs.dataset.restoranSekme; return paylasimSon[b] ? paylasimCiz(b, paylasimSon[b]) : paylasimAc(b); }
      const ma = e.target.closest("[data-muhasebe-alt]");
      if (ma) { muhasebeAlt = ma.dataset.muhasebeAlt; return paylasimAc(b); }
      if (e.target.closest("[data-restoran-tel-kaydet]")) {
        try { const x = await api("restoran_tel", { tel: kutu.querySelector("[data-paylasim-form]").tel.value }); mesaj(`Sipariş telefonu kaydedildi: ${x.tel}`); await paylasimAc(b); }
        catch (err) { mesaj(err.message); }
        return;
      }
      // Seçilen ya da yapay zekanın yaptığı görseli / dosyayı paylaşmadan kaldır (2026-12-02, kullanıcı isteği)
      const kl = e.target.closest("[data-dosya-kaldir]");
      if (kl) {
        const f = kl.closest("form");
        for (const i of f.querySelectorAll("[data-paylasim-dosya]")) i.value = "";
        f._yzDosya = null;
        const o = f.querySelector("[data-paylasim-onizleme]"), y = f.querySelector("[data-paylasim-secilen]");
        if (o) { o.innerHTML = ""; o.hidden = true; } if (y) y.hidden = true;
        const d = f.querySelector("[data-yz-durum]"); if (d) d.hidden = true;
        return;
      }
      const yzd = e.target.closest("[data-yz-dis]"); if (yzd) return yzDisaAc(e, yzd);
      const yz = e.target.closest("[data-yz]"); if (yz) return yzTikla(kutu, yz);
      const s = e.target.closest("[data-paylasim-sil]"); if (!s) return;
      if (!confirm(b === "duyuru" ? "Bu duyuru herkesten silinsin mi?" : "Bu paylaşım herkesten silinsin mi?")) return;
      s.disabled = true;
      try { await api(b + "_sil", { id: Number(s.dataset.paylasimSil) }); mesaj(b === "duyuru" ? "Duyuru silindi." : "Paylaşım silindi."); await paylasimAc(b); }
      catch (err) { mesaj(err.message); s.disabled = false; }
    });
    // Seçilen görsel paylaşılmadan önce görünür; PDF'in adı ve boyutu yazılır
    let onizlemeAdres = null;
    kutu.addEventListener("change", (e) => {
      if (!e.target.matches("[data-paylasim-dosya]")) return;
      const pn = kutu.querySelector("[data-wa-ek-panel]"); if (pn) pn.hidden = true;
      if (e.target.files?.[0]) e.target.form._yzDosya = null;
      // Üç tuştan yalnız sonuncu seçilen geçerli: öbürlerinin seçimi silinir
      if (e.target.files?.[0]) for (const i of e.target.form.querySelectorAll("[data-paylasim-dosya]")) if (i !== e.target) i.value = "";
      const f = e.target.files?.[0], y = kutu.querySelector("[data-paylasim-secilen]"), o = kutu.querySelector("[data-paylasim-onizleme]");
      if (onizlemeAdres) { URL.revokeObjectURL(onizlemeAdres); onizlemeAdres = null; }
      y.classList.remove("hata");
      if (!f) { y.hidden = true; if (o) o.hidden = true; return; }
      const tur = dosyaTuru(f);
      if (tur === "video" || !tur) {
        const uyari = tur === "video" ? (LINK_BOLUM.includes(b) ? VIDEO_YOK : "Buraya video ekleyemezsiniz.") : "Bu dosya eklenemez.";
        e.target.value = ""; y.textContent = "⚠️ " + uyari; y.classList.add("hata"); y.hidden = false; if (o) o.hidden = true;
        alert(uyari); return;
      }
      y.textContent = `Seçilen: ${f.name} (${(f.size / 1048576).toFixed(1)} MB)`; y.hidden = false;
      if (o) {
        if (tur === "gorsel") { onizlemeAdres = URL.createObjectURL(f); o.innerHTML = `<small>Paylaşılacak görsel:</small><img src="${onizlemeAdres}" alt="Seçilen görsel"><button type="button" class="kucuk-dugme tehlike onizleme-kaldir" data-dosya-kaldir>✖ Kaldır</button>`; }
        else o.innerHTML = `<div class="paylasim-pdf">📎 ${kac(f.name)}</div>${tur === "pdf" ? pdfUyari(b, f) : ""}<button type="button" class="kucuk-dugme tehlike onizleme-kaldir" data-dosya-kaldir>✖ Kaldır</button>`;
        o.hidden = false;
      }
    });
    // Link yazılırken nasıl görüneceği hemen gösterilir
    kutu.addEventListener("input", (e) => {
      if (!e.target.matches("[data-paylasim-form] textarea[name=metin]")) return;
      if (e.target.closest(".wa-yaz")) { e.target.style.height = "auto"; e.target.style.height = Math.min(e.target.scrollHeight, 150) + "px"; }
      const o = kutu.querySelector("[data-link-onizleme]"), u = e.target.value.match(URL_RE)?.[0];
      const kart = u && /^https?:\/\/\S+\.\S+/.test(urlTemiz(u)) ? linkKarti(urlTemiz(u)) : "";
      o.innerHTML = kart ? `<small>Paylaşılacak bağlantı:</small>${kart}` : ""; o.hidden = !kart;
    });
    kutu.addEventListener("submit", async (e) => {
      if (!e.target.matches("[data-paylasim-form]")) return;
      e.preventDefault();
      const f = e.target, d = f.querySelector("button[type=submit]"), eski = d.textContent, eskiHtml = d.innerHTML;
      const yuvarlak = d.classList.contains("sohbet-gonder");
      const dosya = [...f.querySelectorAll("[data-paylasim-dosya]")].map((i) => i.files?.[0]).find(Boolean) || f._yzDosya || null, tur = dosyaTuru(dosya), metin = f.metin.value;
      if (tur === "video") return alert(LINK_BOLUM.includes(b) ? VIDEO_YOK : "Buraya video ekleyemezsiniz.");
      if (!tur) return alert("Bu dosya eklenemez.");
      const masraf = b === "muhasebe" && muhasebeAlt === "masraf";
      if (masraf && !dosya) return mesaj("Önce listenin dosyasını ekleyin.");
      if (!dosya && !metin.trim()) return mesaj(b === "duyuru" ? "Duyuru metnini yazın ya da dosya ekleyin." : "Metin yazın ya da dosya ekleyin.");
      d.disabled = true; d.textContent = yuvarlak ? "⏳" : "Yükleniyor…";
      try {
        const yol = dosya ? await paylasimDosyaYukle(b, dosya) : null;
        // PDF: ilk sayfa görsel olarak, başlığı da dosyanın adı olarak paylaşılır
        let onizleme = null, dosyaAd = dosya?.name || "";
        if (tur === "pdf") {
          try { if (!yuvarlak) d.textContent = "İlk sayfa hazırlanıyor…"; const o = await pdfOnizle(dosya); onizleme = await onizlemeYukle(b, o.resim); dosyaAd = o.baslik || dosyaAd.replace(/\.pdf$/i, ""); }
          catch { dosyaAd = dosyaAd.replace(/\.pdf$/i, ""); }
        }
        if (!yuvarlak) d.textContent = "Gönderiliyor…";
        const r = await api(b + "_paylas", { tur, metin, yol, masraf, ...altParam(b), ...(dosya ? { dosya_adi: dosyaAd } : {}), ...(onizleme ? { onizleme } : {}) });
        mesaj(b === "duyuru" && r?.onay_bekliyor ? "Duyurunuz Yönetim Kurulu Başkanının onayına gönderildi. Onaylanınca herkese yayınlanır."
          : b === "duyuru"
          ? (typeof r?.basarili === "number" ? `Duyuru yayımlandı. ${r.basarili} telefona bildirim gönderildi (sizinki dahil).` : "Duyuru yayımlandı. Herkese bildirim gönderildi.")
          : (typeof r?.basarili === "number" ? `Paylaşıldı. ${r.basarili} telefona bildirim gönderildi${b === "muhasebe" ? "" : " (sizinki dahil)"}.` : b === "muhasebe" ? "Paylaşıldı. Yönetime bildirim gönderildi." : "Paylaşıldı. Herkese bildirim gönderildi."));
        await paylasimAc(b);
      } catch (err) { mesaj(err.message); d.disabled = false; if (yuvarlak) d.innerHTML = eskiHtml; else d.textContent = eski; }
    });
  }

  // Ana sayfadaki Duyurular düğmesinde okunmamış duyuru sayısı (dakikada en çok bir kez sorulur)
  // Duyurular ve Restoran tuşunda henüz açıp görülmemiş paylaşım sayısı (sunucu bu telefona göre sayar)
  // Hesap Özeti: yeni yükleme açılıp görülene kadar 1. Rakamı olan tuş açılana kadar kırmızı yanıp söner.
  function duyuruRozeti() {
    for (const b of ["duyuru", "restoran", "muavin"]) {
      const kutu = $(`#ana-kutular [data-ac=${b}]`), k = kutu?.querySelector("small"); if (!k) continue;
      const n = b === "muavin" ? (muavinYeni() ? 1 : 0) : okunmamis[b] || 0;
      k.textContent = n ? (n > 99 ? "99+" : String(n)) : "";
      if (n) rozetYanar.add(kutu); else rozetYanar.delete(kutu);
    }
    kutuYanipSon();
  }
  // Duyurular açılınca hepsi okunmuş sayılır
  const duyuruGorulduIsaretle = (v) => { yenilikIsaretle((y) => y.tip === "duyuru"); if (v.paylasimlar[0]) sakla.koy("sk_duyuru_gorulen", v.paylasimlar[0].created_at); };

  // ---------- Kullanım raporu (yalnızca YK Başkanı) ----------
  const BOLUM_ADI = { yasam: "🏡 Tadilat/Çöp Kuralları", duyuru: "📢 Duyurular", parsel: "👤 Parsel Temsilcisi", saha: "🛠️ Saha Takip", restoran: "🍽️ Restoran", yonetim: "🗂️ Yönetim Kurulu",
    aidat: "💳 Aidat", personel: "👷 Personel", ykiletisim: "🗂️ Yönetim Kurulu (iletişim)", belgeler: "🏛️ Genel Kurul / Bütçe", toplanti: "🎥 TG Toplantıları", plaka: "🚗 Plaka Bildirimi", iletisim: "☎️ İletişim", sokaklar: "🗺️ Sokak Numaraları", servis: "🚐 Servis",
    yakinlar: "👨‍👩‍👧 Katılım Onayları", muhasebe: "🧾 Muhasebe", faaliyet: "📑 Saha Takip Raporu", uyeler: "👥 Üyeler ve Ayarlar", rapor: "📊 Kullanım Raporu", yksaha: "🛠️ İş Emri",
    program: "📅 İş Programı", devriye: "🚶 Devriye", gorevler: "📋 Günlük İşler", masraf: "📋 Aylık Masraflar Listesi", muavin: "📒 Hesap Özeti", muavinler: "📒 Ortak Muavinleri", tgsohbet: "💬 TG Sohbeti", mistakip: "📋 Muhasebe Rutin İşler", araclar: "🚜 Araçlar", gunsonu: "🌇 Gün Sonu Raporu" };
  const RAPOR_DONEM = { 1: "Bugün", 7: "Son 7 gün", 30: "Son 30 gün" };
  let raporGun = 1, raporVeri = null, raporAra = "", raporFiltre = null;
  const sonGorulmeKisa = (t) => {
    if (!t) return "Hiç";
    const dk = Math.round((Date.now() - Date.parse(t)) / 60000);
    if (dk < 5) return "Şu an";
    if (dk < 60) return `${dk} dk önce`;
    if (dk < 1440) return `${Math.round(dk / 60)} saat önce`;
    if (dk < 2880) return "Dün";
    return `${Math.round(dk / 1440)} gün önce`;
  };
  async function raporAc() {
    if (!yonetici()) return;
    raporPaylasim = null; paylasimAcik.clear();
    if (location.hash !== "#rapor") history.replaceState(history.state, "", "#rapor");
    goster("rapor");
    $("#rapor").innerHTML = `<p class="bos">Rapor hazırlanıyor…</p>`;
    try { raporVeri = await api("kullanim_raporu", { gun: raporGun }); raporCiz(); }
    catch (e) { $("#rapor").innerHTML = `<p class="hata">${kac(e.message)}</p>`; }
  }
  function raporCiz() {
    const v = raporVeri, o = v.ozet;
    const enFazla = Math.max(1, ...v.bolumler.map((b) => b.acilis));
    const ara = raporAra.toLocaleLowerCase("tr");
    const kisiler = v.kisiler.filter((k) => !ara || `${k.ad} ${k.unvan}`.toLocaleLowerCase("tr").includes(ara));
    const kisiSatir = raporKisiSatir;
    const kutu = (sayi, ad, alt = "", f = "") => `<button type="button" class="rapor-kutu${raporFiltre === f ? " secili" : ""}" data-rapor-filtre="${f}"><b>${sayi}</b><span>${ad}</span>${alt ? `<small>${alt}</small>` : ""}</button>`;
    const tileFiltre = raporFiltre && !raporFiltre.startsWith("rol:");
    $("#rapor").innerHTML = `
      <div class="rapor-donem">${Object.entries(RAPOR_DONEM).map(([g, ad]) => `<button type="button" data-rapor-gun="${g}" class="${Number(g) === v.gun ? "secili" : ""}">${ad}</button>`).join("")}</div>
      <p class="ipucu rapor-tarih">Rapor tarihi: ${tarihSaat(new Date())} · Dönem: ${RAPOR_DONEM[v.gun]}</p>
      <p class="silinir-not">🗑️ Açılış sayıları siz baktıktan <b>1 saat sonra</b> programdan silinir ve yeniden sayılmaya başlar. Saklamak isterseniz en alttan <b>PDF olarak kaydedin</b>.</p>
      <h3 class="rapor-baslik">Kaç kişi kullanıyor?</h3>
      <div class="rapor-kutular">
        ${kutu(o.kayitli, "Kayıtlı kişi", o.bekleyen ? `+ ${o.bekleyen} onay bekliyor` : "", "kayitli")}
        ${kutu(o.kurulu, "Telefonuna yükleyen", "ana ekrana eklemiş", "kurulu")}
        ${kutu(o.bildirim, "Bildirimi açık", "", "bildirim")}
        ${kutu(o.aktif_24s, "Son 24 saatte giren", "", "24s")}
        ${kutu(o.aktif_7g, "Son 7 günde giren", "", "7g")}
        ${kutu(o.aktif_30g, "Son 30 günde giren", "", "30g")}
      </div>
      <div class="rapor-kutular iki">
        ${kutu(o.donemde_acan, "Bu dönemde uygulamayı açan", "", "acan")}
        ${kutu(o.acilis, "Bu dönemde toplam açılış", "", "acilis")}
      </div>
      ${tileFiltre ? raporFiltreHtml(v) : ""}
      <h3 class="rapor-baslik">Kimler kayıtlı?</h3>
      <div class="kart rapor-roller">${v.roller.map(([ad, n]) => `<button type="button" class="${raporFiltre === "rol:" + ad ? "secili" : ""}" data-rapor-filtre="rol:${kac(ad)}"><span>${kac(ad)}</span><b>${n} ›</b></button>${raporFiltre === "rol:" + ad ? raporFiltreHtml(v) : ""}`).join("") || `<p class="bos">Kayıt yok.</p>`}</div>
      <h3 class="rapor-baslik">En çok kullanılan bölümler <small>(${RAPOR_DONEM[v.gun].toLocaleLowerCase("tr")})</small></h3>
      <div class="kart rapor-bolumler">${v.bolumler.length ? v.bolumler.map((b, i) => `
        <div class="rapor-bolum">
          <div class="rapor-bolum-ust"><span>${i + 1}. ${BOLUM_ADI[b.bolum] || kac(b.bolum)}</span><b>${b.acilis} açılış · ${b.kisi} kişi</b></div>
          <div class="rapor-cubuk"><i style="width:${Math.max(3, Math.round(b.acilis / enFazla * 100))}%"></i></div>
        </div>`).join("") : `<p class="bos">Son baktığınızdan beri kullanım kaydı yok.</p>`}</div>
      <h3 class="rapor-baslik">Kim, ne zaman kullandı? <small>(${v.kisiler.length} kişi)</small></h3>
      <input class="rapor-ara" type="search" placeholder="🔍 İsimle ara" value="${kac(raporAra)}">
      <div class="rapor-kisiler">${kisiler.map(kisiSatir).join("") || `<p class="bos">Bulunamadı.</p>`}</div>
      <p class="ipucu">📲 telefonuna yüklemiş · 🔔 bildirimi açık · 🔕 bildirimi kapalı. "Açılış": seçilen dönemde uygulamayı kaç gün/kez açtığı.</p>
      <h3 class="rapor-baslik">📢 Duyuru ve 🍽️ Restoran paylaşımlarını kimler gördü?</h3>
      <div id="rapor-paylasim">${paylasimRaporHtml()}</div>
      <button type="button" class="ikincil rapor-yazdir" data-rapor-yazdir>🖨️ Yazdır / PDF olarak kaydet</button>`;
    if (!raporPaylasim) api("paylasim_gorulme").then((r) => { raporPaylasim = r; const k = $("#rapor-paylasim"); if (k) k.innerHTML = paylasimRaporHtml(); })
      .catch((e) => { const k = $("#rapor-paylasim"); if (k) k.innerHTML = `<p class="hata">${kac(e.message)}</p>`; });
  }
  function raporKisiSatir(k) {
    return `
        <div class="rapor-kisi">
          <div><b>${kac(k.ad)}</b><small>${kac(k.unvan)}</small></div>
          <div class="rapor-kisi-sag"><span class="${k.son_gorulme && Date.now() - Date.parse(k.son_gorulme) < 7 * 86400e3 ? "aktif" : "pasif"}">${sonGorulmeKisa(k.son_gorulme)}</span>
            <small>${k.kurulu ? "📲" : ""}${k.bildirim ? "🔔" : "🔕"} ${k.acilis ? `${k.acilis} açılış` : ""}${k.en_cok ? ` · ${BOLUM_ADI[k.en_cok] || k.en_cok}` : ""}</small></div>
        </div>`;
  }
  // Dokunulan kutunun ya da rolün kişileri; kutunun hemen altında açılır, tekrar dokununca kapanır
  function raporFiltreHtml(v) {
    const f = raporFiltre, K = v.kisiler, icinde = (k, saat) => k.son_gorulme && Date.now() - Date.parse(k.son_gorulme) < saat * 3600e3;
    const liste = (dizi) => `<div class="rapor-kisiler">${dizi.map(raporKisiSatir).join("") || `<p class="bos">Kimse yok.</p>`}</div>`;
    const digerleri = (baslik, dizi) => dizi.length ? `<details class="rapor-digerleri"><summary>${baslik} (${dizi.length})</summary>${liste(dizi)}</details>` : "";
    let baslik, ic;
    if (f.startsWith("rol:")) { const r = f.slice(4), d = K.filter((k) => k.grup === r); baslik = `${r} (${d.length})`; ic = liste(d); }
    else if (f === "kayitli") {
      baslik = `Kayıtlı kişiler (${K.length})`;
      ic = liste(K) + (v.bekleyenler?.length ? `<details class="rapor-digerleri" open><summary>⏳ Onay bekleyenler (${v.bekleyenler.length})</summary><div class="rapor-kisiler">${v.bekleyenler.map((k) => `<div class="rapor-kisi"><div><b>${kac(k.ad || "—")}</b><small>${kac(k.unvan || "")}</small></div><div class="rapor-kisi-sag"><small>Başvuru: ${tarihSaat(k.kayit)}</small></div></div>`).join("")}</div></details>` : "");
    }
    else if (f === "kurulu") { const a = K.filter((k) => k.kurulu); baslik = `📲 Telefonuna yükleyenler (${a.length})`; ic = liste(a) + digerleri("Yüklemeyenler", K.filter((k) => !k.kurulu)); }
    else if (f === "bildirim") { const a = K.filter((k) => k.bildirim); const kapali = K.filter((k) => !k.bildirim); baslik = `🔔 Açık: ${a.length} · 🔕 Kapalı: ${kapali.length}`;
      ic = digerleri("🔕 Bildirimi kapalı olanlar", kapali).replace("<details", "<details open") + `<p class="rapor-alt-baslik">🔔 Bildirimi açık olanlar (${a.length})</p>` + liste(a); }
    else if (["24s", "7g", "30g"].includes(f)) {
      const saat = { "24s": 24, "7g": 168, "30g": 720 }[f], ad = { "24s": "Son 24 saatte", "7g": "Son 7 günde", "30g": "Son 30 günde" }[f];
      const a = K.filter((k) => icinde(k, saat)); baslik = `${ad} girenler (${a.length})`; ic = liste(a) + digerleri(`${ad} girmeyenler`, K.filter((k) => !icinde(k, saat)));
    }
    else { const a = K.filter((k) => k.acilis).sort((x, y) => y.acilis - x.acilis); baslik = f === "acilis" ? `En çok açanlar (${a.length} kişi)` : `Bu dönemde açanlar (${a.length})`; ic = liste(a) + digerleri("Bu dönemde açmayanlar", K.filter((k) => !k.acilis)); }
    return `<div class="rapor-filtre" id="rapor-filtre"><div class="rapor-filtre-ust"><b>${kac(baslik)}</b><button type="button" class="kucuk-dugme" data-rapor-filtre="${kac(f)}">✖ Kapat</button></div>${ic}</div>`;
  }
  let raporPaylasim = null; const paylasimAcik = new Map();
  function paylasimRaporHtml() {
    const v = raporPaylasim;
    if (!v) return `<p class="bos">Yükleniyor…</p>`;
    if (!v.paylasimlar.length) return `<p class="bos">Henüz paylaşım yok.</p>`;
    return `<p class="ipucu">Paylaşımı Duyurular ya da Restoran ekranında açıp gören kişi “gördü” sayılır. Sayım bu güncellemeyle başladı. Bir satıra dokunun, isimler açılsın.</p>
      ${v.paylasimlar.map((p) => {
        const ad = p.bolum === "duyuru" ? "📢 Duyuru" : "🍽️ Restoran", yuzde = v.toplam ? Math.round(p.goren / v.toplam * 100) : 0, ac = paylasimAcik.get(p.id);
        const kisa = p.metin ? kac(p.metin.replace(/\s+/g, " ")) : { gorsel: "Görsel", pdf: "PDF belge" }[p.tur] || "Paylaşım";
        return `<div class="rapor-paylasim">
          <button type="button" class="rapor-paylasim-ust" data-paylasim-gor="${p.id}">
            <span><b>${ad}</b> · ${tarihSaat(p.created_at)}<small>${kisa}</small></span>
            <span class="rapor-paylasim-sayi"><b>👁 ${p.goren}</b><small>/ ${v.toplam} kişi</small></span>
          </button>
          <div class="rapor-cubuk"><i style="width:${Math.max(2, yuzde)}%"></i></div>
          ${ac === "yukleniyor" ? `<p class="ipucu">Yükleniyor…</p>` : ac ? `<div class="rapor-paylasim-kisiler">
            <b class="gordu">✅ Gördü (${ac.gorenler.length})</b>
            ${ac.gorenler.map((x) => `<div><span>${kac(x.ad || "—")}${x.unvan ? ` <small>${kac(x.unvan)}</small>` : ""}</span><small>${tarihSaat(x.ilk_at)}</small></div>`).join("") || `<p class="ipucu">Henüz kimse görmedi.</p>`}
            <details><summary><b class="gormedi">⏳ Görmedi (${ac.gormeyenler.length})</b></summary>
            ${ac.gormeyenler.map((x) => `<div><span>${kac(x.ad || "—")}${x.unvan ? ` <small>${kac(x.unvan)}</small>` : ""}</span></div>`).join("")}</details>
          </div>` : ""}
        </div>`;
      }).join("")}`;
  }
  $("#rapor").addEventListener("click", (e) => {
    const g = e.target.closest("[data-rapor-gun]");
    if (g) { raporGun = Number(g.dataset.raporGun); return raporAc(); }
    const rf = e.target.closest("[data-rapor-filtre]");
    if (rf) {
      raporFiltre = raporFiltre === rf.dataset.raporFiltre ? null : rf.dataset.raporFiltre;
      raporCiz();
      if (raporFiltre) $("#rapor-filtre")?.scrollIntoView({ behavior: "smooth", block: "nearest" });
      return;
    }
    if (e.target.closest("[data-rapor-yazdir]")) window.print();
    const pg = e.target.closest("[data-paylasim-gor]");
    if (pg) {
      const id = Number(pg.dataset.paylasimGor), cizP = () => { const k = $("#rapor-paylasim"); if (k) k.innerHTML = paylasimRaporHtml(); };
      if (paylasimAcik.has(id)) { paylasimAcik.delete(id); return cizP(); }
      paylasimAcik.set(id, "yukleniyor"); cizP();
      api("paylasim_gorenler", { id }).then((r) => { paylasimAcik.set(id, r); cizP(); }).catch((err) => { paylasimAcik.delete(id); cizP(); mesaj(err.message); });
    }
  });
  $("#rapor").addEventListener("input", (e) => {
    if (!e.target.matches(".rapor-ara")) return;
    raporAra = e.target.value;
    const yer = e.target.selectionStart;
    raporCiz();
    const a = $("#rapor .rapor-ara"); a.focus(); a.setSelectionRange(yer, yer);
  });

  // ---------- Ortak: plaka bildirimi (2026-12-15, YK Başkanı kararı) ----------
  // Programda ve sunucuda hiçbir plaka bilgisi saklanmaz: form telefonda e-posta metnine çevrilir, telefonun e-posta uygulaması açılır.
  // Ruhsat / kiralama sözleşmesini kişi e-postaya kendisi ekler. Telefon izin vermediği için ek otomatik konulamaz.
  const PLAKA_EPOSTA = "kooperatif@sporkentsitesi.com";
  let plakaBilgi = null; // { no, tel }: üye kaydındaki ya da bu telefonda hatırlanan ortaklık numarası ve telefon
  let plakaDegistir = false, plakaSonMail = null;
  async function plakaAc() {
    if (location.hash !== "#plaka") history.replaceState(history.state, "", "#plaka");
    goster("plaka");
    plakaDegistir = false; plakaSonMail = null;
    $("#plaka-sonra").hidden = true; $("#plaka-form").hidden = false;
    let k = {}; try { k = await api("plaka_bilgi"); } catch { /* bilinmiyorsa sorulur */ }
    const t = sakla.al("sk_plaka_kimlik") || {};
    plakaBilgi = { no: k.no ?? t.no ?? null, tel: k.tel ?? t.tel ?? null, sabitNo: !!k.no, sabitTel: !!k.tel };
    const f = $("#plaka-form"); f.daire.value = plakaBilgi.no ?? ""; f.kendi_tel.value = plakaBilgi.tel ?? "";
    plakaAlanlari();
  }
  // Ortaklık numarası ve telefon kayıttaysa sorulmaz. Yakının aracında yakının adı ve telefonu;
  // ortak yakınının kendi aracında kendi adı sorulur (kaydında ortağın adı durur)
  function plakaAlanlari() {
    const f = $("#plaka-form"), arac = f.arac.value, yakinArac = arac === "yakin";
    const ad = yakinArac || (arac === "kendi" && /Yakını/.test(oturum?.unvan || ""));
    for (const [alan, kutu, gerek] of [["#plaka-ad-alan", f.arac_sahibi, ad], ["#plaka-tel-alan", f.arac_sahibi_tel, yakinArac]]) {
      $(alan).hidden = !gerek; kutu.required = gerek;
    }
    $("#plaka-ad-etiket").textContent = yakinArac ? "Aracın sahibi olan yakınınızın adı ve soyadı" : "Adınız ve soyadınız";
    $("#plaka-sahibi").hidden = !ad;
    const b = plakaBilgi || {}, sorNo = !b.sabitNo && (!b.no || plakaDegistir), sorTel = !b.sabitTel && arac === "kendi" && (!b.tel || plakaDegistir);
    $("#plaka-kimlik").hidden = !(sorNo || sorTel);
    for (const [alan, kutu, gerek] of [["#plaka-no-alan", f.daire, sorNo], ["#plaka-kendi-tel-alan", f.kendi_tel, sorTel]]) { $(alan).hidden = !gerek; kutu.required = gerek; }
    const oz = $("#plaka-kimlik-ozet");
    oz.hidden = b.sabitNo || !b.no || sorNo;
    if (!oz.hidden) oz.innerHTML = `Ortaklık numaranız: <b>${kac(b.no)}</b>${b.tel ? ` · Telefonunuz: <b>${kac(b.tel)}</b>` : ""} · <button type="button" class="metin-dugme" id="plaka-kimlik-degistir">Değiştir</button>`;
  }
  const plakaCep = (t) => { let d = String(t || "").replace(/\D/g, ""); if (d.startsWith("90") && d.length === 12) d = d.slice(2); if (d.length === 10) d = "0" + d; return /^05\d{9}$/.test(d) ? d : ""; };
  // Formdan e-posta: satır sırası kooperatifin araç listesiyle aynı (Plaka, Adı, Soyadı, Gsm, Daire)
  function plakaMail(f) {
    const arac = f.arac.value, yakinArac = arac === "yakin", yakinKayitli = /Yakını/.test(oturum?.unvan || "");
    const plaka = (f.plaka.value.toLocaleUpperCase("tr").replace(/[^0-9A-ZÇĞİÖŞÜ]+/g, "").match(/\d+|[A-ZÇĞİÖŞÜ]+/g) ?? []).join(" ");
    if (plaka.replace(/\s/g, "").length < 4 || !/\d/.test(plaka) || !/[A-ZÇĞİÖŞÜ]/.test(plaka)) throw new Error("Plaka numarasını doğru yazın (örn. 34 ABC 123).");
    const sahibi = yakinArac || yakinKayitli ? f.arac_sahibi.value.trim().replace(/\s+/g, " ") : "";
    if ((yakinArac || yakinKayitli) && sahibi.split(" ").filter(Boolean).length < 2) throw new Error(yakinArac ? "Aracın sahibi olan yakınınızın adını ve soyadını yazın." : "Adınızı ve soyadınızı yazın.");
    const no = plakaBilgi?.sabitNo ? plakaBilgi.no : Number(f.daire.value.replace(/\D/g, ""));
    if (!Number.isInteger(no) || no < 1 || no > 9999) throw new Error("Ortaklık numaranızı doğru yazın (örn. 12).");
    const tel = plakaCep(yakinArac ? f.arac_sahibi_tel.value : plakaBilgi?.sabitTel ? plakaBilgi.tel : f.kendi_tel.value);
    if (!tel) throw new Error(`${yakinArac ? "Yakınınızın cep telefonunu" : "Cep telefonunuzu"} doğru yazın (örn. 0532 123 45 67).`);
    const ad = trBaslik(sahibi || (oturum?.ad || "").replace(/\s*\(yakını\)$/i, "")).split(" "), soyad = ad.length > 1 ? ad.pop() : "-";
    if (!plakaBilgi?.sabitNo) { const t = { no, tel: yakinArac ? plakaBilgi?.tel ?? null : tel }; sakla.koy("sk_plaka_kimlik", t); Object.assign(plakaBilgi ||= {}, t); }
    return { plaka, konu: `Plaka Bildirimi: ${plaka} (${no} No'lu Ortak)`, metin: [
      `Plaka: ${plaka.replace(/\s/g, "")}`, `Adı: ${ad.join(" ")}`, `Soyadı: ${soyad}`, `Gsm: ${tel}`, `Daire: SPORKENT${String(no).padStart(3, "0")}`, "",
      `Araç: ${yakinArac ? "Bildirenin yakınının aracı" : "Bildirenin kendi aracı"}`, `Bildiren: ${oturum?.ad || ""} (${no} No'lu Ortak${oturum?.unvan && !/Ortak/.test(oturum.unvan) ? `, ${oturum.unvan}` : ""})`, "",
      "Araç ruhsatı / kiralama sözleşmesi ektedir." ].join("\n") };
  }
  const plakaMailAdresi = (m) => `mailto:${PLAKA_EPOSTA}?subject=${encodeURIComponent(m.konu)}&body=${encodeURIComponent(m.metin.replace(/\n/g, "\r\n"))}`;
  function plakaSonraCiz(m) {
    $("#plaka-form").hidden = true;
    const k = $("#plaka-sonra"); k.hidden = false;
    k.innerHTML = `<h2>📧 ${kac(m.plaka)} için e-postanız hazır</h2>
      <p>Bildiriminiz <b>henüz gitmedi</b>. Açılan e-postada şu iki adımı yapın:</p>
      <ol><li><b>📎 Ataç</b> tuşuna basıp <b>ruhsatın ya da kiralama sözleşmesinin</b> fotoğrafını ekleyin.</li><li><b>Gönder</b>'e basın.</li></ol>
      <a class="ana-dugme" href="${kac(plakaMailAdresi(m))}">📧 E-postayı yeniden aç</a>
      <details class="plaka-acilmadi"><summary>E-posta açılmadı mı?</summary>
        <p>Metni kopyalayın, kendi e-postanızdan şu adrese gönderin:<br><b>${PLAKA_EPOSTA}</b></p>
        <pre>${kac(m.metin)}</pre>
        <button type="button" class="ikincil" data-plaka-kopya="metin">📋 Metni kopyala</button>
        <button type="button" class="ikincil" data-plaka-kopya="adres">📋 E-posta adresini kopyala</button></details>
      <button type="button" class="ikincil" data-plaka-duzelt>✏️ Bilgileri düzelt</button>`;
    window.scrollTo(0, 0);
  }
  $("#plaka-sonra").addEventListener("click", async (e) => {
    if (e.target.closest("[data-plaka-duzelt]")) { $("#plaka-sonra").hidden = true; $("#plaka-form").hidden = false; return; }
    const b = e.target.closest("[data-plaka-kopya]"); if (!b || !plakaSonMail) return;
    const adres = b.dataset.plakaKopya === "adres";
    try { await navigator.clipboard.writeText(adres ? PLAKA_EPOSTA : plakaSonMail.metin); mesaj(adres ? "E-posta adresi kopyalandı." : "Metin kopyalandı."); }
    catch { mesaj("Kopyalanamadı. Lütfen metne basılı tutup kopyalayın."); }
  });
  $("#plaka-form").addEventListener("click", (e) => { if (e.target.closest("#plaka-kimlik-degistir")) { plakaDegistir = true; plakaAlanlari(); } });
  $("#plaka-form").addEventListener("change", (e) => { if (e.target.name === "arac") plakaAlanlari(); });
  $("#plaka-form").addEventListener("submit", (e) => {
    e.preventDefault();
    try { plakaSonMail = plakaMail(e.target); } catch (err) { return mesaj(err.message); }
    plakaSonraCiz(plakaSonMail);
    location.href = plakaMailAdresi(plakaSonMail);
  });

  // ---------- Parsel temsilcisi: ortak yakınlarının katılma başvuruları ----------
  function yakinlarAc() {
    if (location.hash !== "#yakinlar") history.replaceState(null, "", "#yakinlar");
    goster("yakinlar"); yakinCiz();
  }
  function yakinCiz() {
    const liste = bekleyenYakinlar;
    // 12 saat kuralı (2026-12-01): temsilci karar vermezse başvuru YK Başkanına da düşer
    const sure = (y) => {
      const kalan = Date.parse(y.created_at) + 12 * 3600e3 - Date.now();
      if (!(kalan > 0)) return `<span class="sure-uyari doldu">⏰ 12 saat doldu: başvuru YK Başkanının ekranına da düştü. Onaylama ve reddetme yetkisi artık onda da var.</span>`;
      const sa = Math.floor(kalan / 3600e3), dk = Math.floor((kalan % 3600e3) / 60000);
      return `<span class="sure-uyari">⏳ Karar için kalan süre: <b>${sa ? `${sa} saat ` : ""}${dk} dakika</b></span>`;
    };
    const kural = `<p class="temsilci-kural">⏳ Gelen başvuruları <b>12 saat içinde</b> onaylayın ya da reddedin. 12 saat içinde karar vermezseniz başvuru <b>Yönetim Kurulu Başkanının</b> ekranına düşer; onaylama ve reddetme yetkisi onda da olur.</p>`;
    $("#yakin-liste").innerHTML = kural + (liste.length ? liste.map((y) => {
      const yk = y.yakin !== false;
      return `
      <div class="yakin-kart">
        <b>${kac(y.ad)}</b>
        ${sure(y)}
        <span>${yk ? `${kac(y.ortak_no)} No'lu ortağın${y.ortak_adi ? ` (<span style="font-weight:700">${kac(y.ortak_adi)}</span>)` : ""} yakını` : `🏠 ${kac(y.ortak_no)} No'lu Ortak (kendisi)`} · ${tarihSaat(y.created_at)}</span>
        <span class="${y.ad_uyuyor ? "eslesme-uyuyor" : "eslesme-uymuyor"} yakin-eslesme">${y.ad_uyuyor ? (yk ? "✔ Yazdığı ortak adı kooperatif kaydıyla aynı" : "✔ Adı kooperatif kaydıyla aynı") : (yk ? "✖ Yazdığı ortak adı kooperatif kaydından farklı" : "✖ Adı kooperatif kaydından farklı")}</span>
        <span class="${y.tel_uyuyor ? "eslesme-uyuyor" : "eslesme-uymuyor"} yakin-eslesme">${y.tel_uyuyor ? "✔ Telefonu kooperatif kaydında var" : yk ? "✖ Telefonu ortağın kooperatif kaydında yok" : "✖ Telefonu kooperatif kaydında yok"}</span>
        <a class="yakin-tel" href="tel:${kac(String(y.telefon).replace(/\s/g, ""))}">📞 ${kac(y.telefon)} · Ara</a>
        <div class="dugmeler">
          <button type="button" class="ikincil tehlike" data-yakin-reddet="${kac(y.cihaz)}">✖ Reddet</button>
          <button type="button" class="ana-dugme" data-yakin-onayla="${kac(y.cihaz)}">✔ Onayla</button>
        </div>
      </div>`; }).join("") : `<p class="bos">Onay bekleyen başvuru yok. 👍</p>`);
  }
  $("#yakin-liste").addEventListener("click", async (e) => {
    const b = e.target.closest("[data-yakin-onayla],[data-yakin-reddet]"); if (!b) return;
    const onay = !!b.dataset.yakinOnayla, hedef = b.dataset.yakinOnayla || b.dataset.yakinReddet;
    if (!onay && !confirm("Bu başvuru reddedilsin mi? Kişi uygulamaya giremez.")) return;
    b.disabled = true;
    try {
      await api(onay ? "yakin_onayla" : "yakin_reddet", { hedef });
      await yenile(); yakinCiz();
      mesaj(onay ? "Onaylandı. Uygulama kişinin telefonunda açıldı." : "Başvuru reddedildi.");
    } catch (err) { mesaj(err.message); b.disabled = false; }
  });

  // Parsel Temsilcisi ekranı: ortağa kendi temsilcisi, YK Başkanına bütün temsilciler (resim ekleyerek)
  function parselCiz() {
    let html;
    if (ortakMi()) {
      html = parsel.temsilci
        ? temsilciKart(parsel.temsilci) + `<p class="parsel-not">Saha Takip'e yazdığınız yeni kayıt önce parsel temsilcinize gider. Onaylarsa genel Saha Takip'e düşer ve herkes görür.</p>`
        : `<p class="parsel-not">Ortak numaranız için parsel temsilcisi henüz belirlenmedi.</p>`;
    } else if (parsel?.temsilcilik?.length && !parsel?.temsilciler) {
      // Parsel temsilcisinin kendisi: kendi kartı, ortakların onu nasıl gördüğü
      html = parsel.temsilcilik.map((t) => temsilciKart(t)).join("") + `<p class="parsel-not">Siz ${parsel.temsilcilik.map((t) => `<b>${kac(t.baslik.replace(/ Parsel Temsilcisi$/, ""))}</b> parselinin (${t.no_bas}–${t.no_bit} numaralı ortaklar)`).join(", ")} temsilcisisiniz. Bu ortaklar sizi böyle görür. Saha Takip'e yazdıkları kayıt ve yakınlarının başvurusu önce size gelir.</p>`;
    } else if (parsel?.temsilciler) {
      html = parsel.temsilciler.length ? parsel.temsilciler.map((t) => temsilciKart(t, parsel.resimEkler && !baskanGorunum())).join("")
        : `<p class="parsel-not">Henüz parsel temsilcisi tanımlanmadı.</p>`;
    } else html = `<p class="bos">Yükleniyor…</p>`;
    $("#parsel-icerik").innerHTML = html;
  }
  // Saha Takip'te ortağa kısa hatırlatma: yeni kaydı önce temsilcisine gider
  function parselUstCiz() {
    const kutu = $("#parsel-ust");
    const t = ortakMi() ? parsel.temsilci : null;
    kutu.innerHTML = t ? `<p class="parsel-not">Yeni kaydınız önce parsel temsilciniz <b>${kac(t.ad)}</b> onaylayınca genel Saha Takip'e düşer.</p>` : "";
    kutu.hidden = !t;
    $("#yeni-temsilci-not").hidden = !t;
  }
  $("#parsel-icerik").addEventListener("change", async (e) => {
    const id = e.target.dataset?.temsilciResim; if (!id) return;
    const f = e.target.files?.[0]; if (!f) return;
    const etiket = e.target.nextElementSibling;
    etiket.textContent = "Yükleniyor…";
    try {
      const blob = await kucult(f, 1024);
      const yol = await fotoYukle(blob, "temsilci");
      await api("temsilci_resim", { id: Number(id), yol });
      await yenile();
      parselCiz();
      mesaj("Parsel temsilcisinin resmi eklendi.");
    } catch (err) { mesaj(err.message); etiket.textContent = "📷 Resim ekle"; e.target.value = ""; }
  });
  function yonetimIsleriAc() {
    if (!programGorur()) return;
    for (const id of ["#gorevler-ac", "#kontrol-ac", "#haftalik-ac"]) $(id).hidden = !gorevGorur();
    $("#faaliyet-ac").hidden = !yonetici();
    const muhasebeci = oturum?.rol === "muhasebe";
    $("#muhasebe-ac").hidden = true;
    for (const id of ["#m-sporkent-ac", "#m-restoran-ac", "#m-masraf-ac"]) $(id).hidden = !MUHASEBE_GOREN.includes(oturum?.rol);
    $("#muavinler-ac").hidden = !MUAVIN_GOREN.includes(oturum?.rol);
    $("#mistakip-ac").hidden = !MIS_GOREN.includes(oturum?.rol);
    $("#araclar-ac").hidden = !MIS_GOREN.includes(oturum?.rol);
    $("#smskod-ac").hidden = oturum?.rol !== "muhasebe"; // YK Başkanında Üyeler ve Davet'in içinde (2026-12-25)
    $("#taziye-ac").hidden = oturum?.rol !== "baskan";
    // Gün Sonu Raporu Yönetim Kurulu tuşunun içinde (2026-12-23, YK Başkanı isteği); muhasebede ana sayfada kalır
    $("#gunsonu-ac").hidden = !GUNSONU_GOREN.includes(oturum?.rol) || muhasebeci;
    $("#smskod-sayi").textContent = smsBekleyen ? `${smsBekleyen} kişi bekliyor` : "";
    if (location.hash !== "#yonetim-isleri") history.replaceState(null, "", "#yonetim-isleri");
    goster("yonetimisleri"); kutuYanipSon();
    // İkili ızgarada tek kalan son tuş tam genişlik olsun. YK Toplantıları 2026-12-22 kaldırıldı; YK Saha Takip öbür tuşlar gibi ızgarada
    const ikili = [...document.querySelectorAll("#ekran-yonetimisleri .yonetim-kutu")].filter((k) => !k.hidden);
    ikili.forEach((k, i) => k.classList.toggle("tek-son", i === ikili.length - 1 && ikili.length % 2 === 1));
  }
  // İletişim açılınca siteyle bağlantı önceden kurulsun: dokununca daha çabuk açılır
  let siteHazir = false;
  function siteyeHazirlan() {
    if (siteHazir) return;
    siteHazir = true;
    for (const rel of ["dns-prefetch", "preconnect"]) {
      const l = document.createElement("link");
      l.rel = rel; l.href = "https://sporkentsitesi.com";
      document.head.appendChild(l);
    }
  }
  // ---------- Site Yaşam Rehberi: Yönetim Kurulunun görselleri (dokununca tam ekran büyür) ----------
  // 2026-12-14: maddeler sunucuda (yasam_rehberi); YK Başkanı Ayarlar ve Veri Girişi → Site Yaşam Rehberi'nden ekler, düzenler, sıralar.
  // Sunucuya ulaşılamazsa ilk üç madde gösterilir.
  const YASAM_YEDEK = [
    { baslik: "Bahçe Atıkları", ozet: "Yalnız Çarşamba ve Pazar günleri sokakta uygun alana bırakılır.", resim_url: "yasam/3_bahce.webp" },
    { baslik: "Basit Tadilat ve Tamirat", ozet: "Yalnız Çarşamba ve Perşembe. Pazar ile millî ve dinî bayramlarda yapılmaz.", resim_url: "yasam/1_tadilat.webp" },
    { baslik: "Çöpe Yalnızca Evsel Atık", ozet: "Hafriyat, moloz ve benzeri malzemeler çöpe atılamaz.", resim_url: "yasam/2_cop.webp" },
  ];
  let yasamVeri = null, yasamDuzen = null; // yasamDuzen: düzenlenen maddenin id'si, "yeni" ya da null
  async function yasamAc() {
    siteyeHazirlan();
    if (location.hash !== "#site-yasam") history.replaceState(history.state, "", "#site-yasam");
    goster("yasam");
    if (!yasamVeri) $("#yasam").innerHTML = `<p class="bos">Yükleniyor…</p>`;
    try { yasamVeri = await api("yasam_liste"); } catch { yasamVeri = yasamVeri || { ogeler: YASAM_YEDEK, duzenler: false }; }
    yasamCiz();
  }
  const yasamFormu = (y) => `<form class="kart yasam-form" data-yasam-form="${y?.id ?? "yeni"}">
      <h2>${y ? "✏️ Maddeyi düzenle" : "➕ Yeni madde"}</h2>
      <label>Başlık<input name="baslik" required maxlength="120" value="${kac(y?.baslik || "")}" placeholder="örn. Evcil Hayvanlar"></label>
      <label>Kısa açıklama<textarea name="ozet" rows="3" maxlength="400" placeholder="örn. Ortak alanlarda tasmalı gezdirilir.">${kac(y?.ozet || "")}</textarea></label>
      <div class="yasam-onizle" data-yasam-onizle>${y?.resim_url ? `<img src="${kac(y.resim_url)}" alt="">` : ""}</div>
      <label class="ikincil dosya-dugme">🖼️ ${y?.resim_url ? "Görseli değiştir" : "Görsel seç"}<input type="file" name="gorsel" accept="image/*" hidden></label>
      <div class="dugmeler"><button type="button" class="ikincil" data-yasam-vazgec>Vazgeç</button><button type="submit" class="ana-dugme">Kaydet</button></div>
    </form>`;
  function yasamCiz() {
    const k = $("#yasam"), v = yasamVeri || { ogeler: [] };
    const duzen = veriGirisi && v.duzenler;
    const l = v.ogeler || [];
    k.innerHTML = (duzen ? `<p class="ipucu yasam-ust">Ortaklar bu maddeleri sırasıyla görür. Madde eklemek için en alttaki tuşa, düzenlemek ya da sırasını değiştirmek için maddenin altındaki tuşlara dokunun.</p>` : "")
      + l.map((y, i) => duzen && yasamDuzen === y.id ? yasamFormu(y) : `<section class="kart yasam-kart">
        <h2><span class="yasam-no">${i + 1}</span>${kac(y.baslik)}</h2>
        ${y.ozet ? `<p class="yasam-ozet">${kac(y.ozet)}</p>` : ""}
        ${y.resim_url ? `<button type="button" class="yasam-resim" data-resim="${kac(y.resim_url)}" aria-label="${kac(y.baslik)}: görseli tam ekran aç"><img src="${kac(y.resim_url)}" alt="${kac(y.baslik)}" loading="lazy"></button>` : ""}
        ${duzen ? `<div class="yasam-duzen">
          <button type="button" class="kucuk-dugme" data-yasam-sira="${y.id}" data-yon="-1" ${i === 0 ? "disabled" : ""} aria-label="Yukarı taşı">▲ Yukarı</button>
          <button type="button" class="kucuk-dugme" data-yasam-sira="${y.id}" data-yon="1" ${i === l.length - 1 ? "disabled" : ""} aria-label="Aşağı taşı">▼ Aşağı</button>
          <button type="button" class="kucuk-dugme" data-yasam-duzenle="${y.id}">✏️ Düzenle</button>
          <button type="button" class="kucuk-dugme tehlike" data-yasam-sil="${y.id}">Sil</button></div>` : ""}
      </section>`).join("")
      + (!l.length ? `<p class="bos">Henüz madde yok.</p>` : "")
      + (duzen ? (yasamDuzen === "yeni" ? yasamFormu(null) : `<button type="button" class="ana-dugme yasam-ekle" data-yasam-yeni>➕ Yeni madde ekle</button>`) : "");
  }
  $("#yasam").addEventListener("click", async (e) => {
    const r = e.target.closest("[data-resim]"); if (r) return resimGoster(r.dataset.resim);
    if (e.target.closest("[data-yasam-yeni]")) { yasamDuzen = "yeni"; yasamCiz(); $("#yasam [data-yasam-form] input[name=baslik]")?.focus(); return; }
    if (e.target.closest("[data-yasam-vazgec]")) { yasamDuzen = null; return yasamCiz(); }
    const d = e.target.closest("[data-yasam-duzenle]"); if (d) { yasamDuzen = Number(d.dataset.yasamDuzenle); yasamCiz(); $("#yasam [data-yasam-form]")?.scrollIntoView({ block: "start", behavior: "smooth" }); return; }
    const s = e.target.closest("[data-yasam-sira]");
    if (s) { s.disabled = true; try { await api("yasam_sira", { id: Number(s.dataset.yasamSira), yon: Number(s.dataset.yon) }); await yasamAc(); } catch (err) { mesaj(err.message); s.disabled = false; } return; }
    const x = e.target.closest("[data-yasam-sil]");
    if (x) {
      const y = yasamVeri.ogeler.find((o) => o.id === Number(x.dataset.yasamSil));
      if (!confirm(`“${y?.baslik || ""}” maddesi Tadilat/Çöp Kurallarından silinsin mi? Geri alınamaz.`)) return;
      x.disabled = true;
      try { await api("yasam_sil", { id: Number(x.dataset.yasamSil) }); mesaj("Madde silindi."); await yasamAc(); } catch (err) { mesaj(err.message); x.disabled = false; }
    }
  });
  $("#yasam").addEventListener("change", (e) => {
    if (e.target.name !== "gorsel") return;
    const f = e.target.files?.[0]; if (!f) return;
    e.target.closest("form").querySelector("[data-yasam-onizle]").innerHTML = `<img src="${URL.createObjectURL(f)}" alt="">`;
  });
  $("#yasam").addEventListener("submit", async (e) => {
    const f = e.target.closest("[data-yasam-form]"); if (!f) return;
    e.preventDefault();
    const b = f.querySelector("[type=submit]"); b.disabled = true; b.textContent = "Kaydediliyor…";
    try {
      const dosya = f.gorsel.files?.[0];
      const resim = dosya ? await fotoYukle(await kucult(dosya, 1800), "yasam") : undefined;
      const id = f.dataset.yasamForm === "yeni" ? null : Number(f.dataset.yasamForm);
      await api("yasam_kaydet", { id, baslik: f.baslik.value, ozet: f.ozet.value, resim });
      mesaj(id ? "Madde kaydedildi." : "Madde eklendi."); yasamDuzen = null; await yasamAc();
    } catch (err) { mesaj(err.message); b.disabled = false; b.textContent = "Kaydet"; }
  });
  function iletisimAc() {
    siteyeHazirlan();
    if (location.hash !== "#iletisim") history.replaceState(null, "", "#iletisim");
    goster("iletisim");
    iletisimSigdir();
  }
  // İletişim: bütün satırlar kaydırmadan tek ekrana sığsın; sığmazsa yazı ve simgeler birlikte küçülür (2026-12-16)
  function iletisimSigdir() {
    const e = $("#ekran-iletisim"); if (e.hidden) return;
    const tasar = () => e.scrollHeight > e.clientHeight + 1 || [...e.querySelectorAll(".iletisim-satir")].some((s) => s.scrollHeight > s.clientHeight + 1 || s.scrollWidth > s.clientWidth + 1);
    for (let o = 1; o >= .5; o -= .05) { e.style.setProperty("--ilt", o.toFixed(2)); if (!tasar()) return; }
  }
  window.addEventListener("resize", () => requestAnimationFrame(iletisimSigdir));
  // Kooperatifin IBAN'ı: dokununca kopyalanır
  $("#ekran-iletisim").addEventListener("click", async (e) => {
    const b = e.target.closest("[data-iban]"); if (!b) return;
    try { await navigator.clipboard.writeText(b.dataset.iban); mesaj("IBAN kopyalandı. Banka uygulamanıza yapıştırabilirsiniz."); }
    catch { mesaj("IBAN kopyalanamadı. Lütfen numarayı elle yazın."); }
  });
  const MODUL_AC = { ayarlarim: () => ayarlarimAc(), kayitonay: () => { filtre = "onay"; sahaAc(); }, duyuru: duyuruAc, rapor: () => { raporGun = 1; raporAc(); }, restoran: restoranAc, gunsonu: () => gunSonuAc(), muhasebe: muhasebeAc, plaka: plakaAc, yakinlar: yakinlarAc, parsel: parselAc, saha: sahaAc, yonetim: yonetimIsleriAc, aidat: aidatAc, personel: personelAc, ykiletisim: () => ykIletisimAc("yk"), tguyeleri: () => ykIletisimAc("tg"), belgeler: () => belgelerAc(null), genelkurul: () => belgelerAc("genelkurul"), butce: () => belgelerAc("butce"), anasozlesme: () => belgelerAc("anasozlesme"), yonetmelik: () => belgelerAc("yonetmelik"), smskod: smsKodlariAc, iletisim: iletisimAc, yasam: yasamAc, sokaklar: sokaklarAc, servis: servisAc, uyeler: () => yonetimAc("uyeler"), ayarlar: () => yonetimAc("ayarlar"), veri: () => yonetimAc("veri"), masraf: () => masrafListeAc(), muavin: () => muavinAc(), tg: () => tgAc(), tgsohbet: () => tgSohbetAc(), toplanti: () => toplantiAc() };
  $("#alt-menu").addEventListener("click", (e) => {
    const b = e.target.closest("[data-modul]"); if (!b) return;
    veriGirisi = false;
    MODUL_AC[b.dataset.modul]();
  });
  document.getElementById("acilis")?.remove(); // eski sürümden kalan açılış ekranı
  // ---------- Ana sayfa: bölümler büyük düğmeler halinde ----------
  function anaAc() {
    if (location.hash !== "#ana") history.replaceState(null, "", "#ana");
    goster("ana");
    // Muhasebe (2026-12-09, kullanıcı isteği): Yönetim Kurulu tuşu YK üyelerinin kartlarını açar; muhasebe tuşları ana ekranda;
    // Saha Takip ve Parsel Temsilcileri yok
    const muhasebeci = oturum?.rol === "muhasebe";
    $("#ana-kutular [data-ac=yonetim]").hidden = !programGorur() || muhasebeci;
    for (const k of ["myksaha", "msporkent", "mrestoran", "mmasraf", "mrutin", "maraclar", "msms", "mmuavin"]) $(`#ana-kutular [data-ac=${k}]`).hidden = !muhasebeci;
    if (muhasebeci) api("arac_liste").then(aracRozeti).catch(() => {});
    // Plaka girişi talebi: yalnızca ortaklar (ve ortak yakınları)
    // Ortaklar (ve yakınları), TG ve YK üyeleri, YK Başkanı. 2026-12-15: programda veri tutulmaz, e-posta uygulaması açılır
    $("#ana-kutular [data-ac=plaka]").hidden = !(ortakMi() || ["baskan", "yonetim"].includes(oturum?.rol) || tgGibi());
    // Restoran herkese açık (paylaşımları herkese bildirilir)
    $("#ana-kutular [data-ac=restoran]").hidden = false;
    // Parsel temsilcisine: ortak yakını onayları
    const yk = $("#ana-kutular [data-ac=yakinlar]");
    yk.hidden = !parsel?.temsilcilik;
    yk.querySelector("small").textContent = bekleyenYakinlar.length ? `⏳ ${bekleyenYakinlar.length} onay bekliyor` : "Bekleyen yok";
    // Parselindeki ortakların Saha Takip'e yazdığı, temsilcinin onayını bekleyen kayıtlar
    const ko = $("#ana-kutular [data-ac=kayitonay]"), koSay = kayitlar.filter((k) => k.temsilci_id && benOnaylarim(k)).length;
    ko.hidden = !parsel?.temsilcilik;
    ko.querySelector("small").textContent = koSay ? `⏳ ${koSay} kayıt onay bekliyor` : "Bekleyen yok";
    // Parsel Temsilcisi düğmesi ortaklarda ve YK Başkanında (resmi o ekler); Saha Takip herkeste ayrı düğme
    const pk = $("#ana-kutular [data-ac=parsel]");
    // Yönetim, TG ve DK üyeleri (parsel temsilcileri dahil) bütün temsilcileri görür; temsilcinin tuşunda kendi resmi çıkar
    const hepsiniGorur = ["baskan", "yonetim", "mudur", "sef", "muhasebe"].includes(oturum?.rol) || tgGibi() || !!parsel?.temsilciler;
    const benTemsilci = !ortakMi() && !hepsiniGorur ? parsel?.temsilcilik?.[0] : null;
    pk.hidden = !(ortakMi() || hepsiniGorur || benTemsilci);
    // YK Başkanı, YK üyeleri, TG Başkanı ve TG üyelerinde Parsel Temsilcileri tuşu yok (2026-11-30, kullanıcı isteği:
    // parsel temsilcileri aynı zamanda TG üyesi; onlara TG Üyeleri'nden ulaşılır)
    const pkYok = ["baskan", "yonetim"].includes(oturum?.rol) || (oturum?.rol === "uye" && /^TG/.test(oturum?.unvan || ""));
    if (pkYok || muhasebeci) pk.hidden = true;
    $("#ana-kutular [data-ac=saha]").hidden = muhasebeci;
    if (muhasebeci) ko.hidden = true;
    pk.querySelector(".parsel-yazi b").textContent = hepsiniGorur ? "Parsel Temsilcileri" : "Parsel Temsilcisi";
    const pt = ortakMi() ? parsel.temsilci : parsel?.temsilcilik?.[0] || benTemsilci || parsel?.temsilciler?.[0];
    $("#ana-parsel-foto").innerHTML = pt?.resim_url ? `<img src="${kac(pt.resim_url)}" alt="">` : "👤";
    pk.querySelector("small").textContent = ortakMi() || benTemsilci ? (pt ? `${pt.ad} · ${telefonYaz(pt.telefon)}` : "Henüz belirlenmedi")
      : parsel?.temsilciler?.length ? `${parsel.temsilciler.length} temsilci` : "";
    // Üyeler ve Ayarlar yalnızca YK Başkanında; onay bekleyen üye varsa sayısı yazar
    $("#ana-kutular [data-ac=uyeler]").hidden = !yonetici();
    $("#ana-kutular [data-ac=ayarlar]").hidden = !yonetici();
    $("#ana-kutular [data-ac=ayarlarim]").hidden = !ayarRolu();
    // TG Başkanı ve TG üyeleri (2026-12-01, kullanıcı isteği): YK gibi tek bir Temsilciler Grubu tuşu; TG tuşları onun içinde.
    // Denetim Kurulu üyelerinde tuşlar eskisi gibi ana ekranda.
    const tgUyesi = oturum?.rol === "uye" && /^TG/.test(oturum?.unvan || "");
    // TG Başkanı ve TG üyeleri (2026-12-09, kullanıcı isteği): Temsilciler Grubu tuşunun içindekiler ana ekranda; o tuş yok
    // 2026-12-13 (kullanıcı isteği): TG üyelerinde de YK'daki gibi tek "Temsilciler Grubu" tuşu; TG Üyeleri, Aylık Masraflar,
    // Genel Kurul Kararları, Bütçe, Ana Sözleşme, Çalışma Yönetmeliği ve TG Toplantıları onun içinde. Denetim Kurulu'nda değişmedi.
    $("#ana-kutular [data-ac=masraf]").hidden = !tgGibi() || tgUyesi;
    $("#ana-kutular [data-ac=toplanti]").hidden = true;
    // Tuşta yaklaşan toplantının günü yazsın
    if (toplantiGorur()) api("toplanti_liste").then((v) => { if (!toplantiDuzen) toplantiVeri = gorunum(v); toplantiRozeti(); }).catch(() => {});
    $("#ana-kutular [data-ac=personel]").hidden = !PERSONEL_GOREN.includes(oturum?.rol);
    $("#ana-kutular [data-ac=gunsonu]").hidden = oturum?.rol !== "muhasebe"; // diğerlerinde Yönetim Kurulu içinde (2026-12-23)
    $("#ana-kutular [data-ac=ykiletisim]").hidden = !["uye", "restoran", "animator", "muhasebe"].includes(oturum?.rol);
    // YK Başkanı ve YK üyeleri: TG'nin gördüğü tuşlar (Aylık Masraflar, Genel Kurul / Bütçe) Temsilciler Grubu tuşunun içinde
    const ykGorunum = ["baskan", "yonetim"].includes(oturum?.rol);
    $("#ana-kutular [data-ac=tg]").hidden = !(ykGorunum || tgUyesi);
    $("#ana-kutular [data-ac=tgsohbet]").hidden = !(ykGorunum || tgUyesi);
    if (ykGorunum || tgUyesi) sohbetSayac();
    $("#ana-kutular [data-ac=belgeler]").hidden = true;
    // TG Üyeleri: TG üyelerinde var, Denetim Kurulu üyelerinde yok
    $("#ana-kutular [data-ac=tguyeleri]").hidden = true;
    for (const k of ["genelkurul", "butce", "anasozlesme", "yonetmelik"]) $(`#ana-kutular [data-ac=${k}]`).hidden = !belgeGorur() || ykGorunum || tgUyesi;
    $("#ana-kutular [data-ac=muavin]").hidden = !(muavinOrtagi() || hesapOzetiVar);
    $("#ana-kutular [data-ac=rapor]").hidden = !yonetici();
    $("#ana-kutular [data-ac=uyeler] small").textContent = yonetici() && bekleyenSayisi ? `${bekleyenSayisi} onay bekliyor` : "";
    // Restoran yetkilisi yalnızca Restoran bölümünü görür
    // (duyuruları o da görür)
    // Restoran yetkilisi ve animatör: Duyurular, Restoran, Yönetim Kurulu kartları, Servis, Sokak Numaraları, İletişim
    if (["restoran", "animator"].includes(oturum?.rol)) for (const k of document.querySelectorAll("#ana-kutular .ana-kutu"))
      k.hidden = !["ykiletisim", "duyuru", "restoran", "servis", "sokaklar", "iletisim", "yasam"].includes(k.dataset.ac);
    // Restoran yetkilisi ve animatörde tuş adları: Kooperatif Duyuruları / Restoran Duyuruları
    const restoranGibi = ["restoran", "animator"].includes(oturum?.rol);
    for (const [ac, ozel, olagan] of [["duyuru", "Kooperatif Duyuruları", "Duyurular"], ["restoran", "Restoran Duyuruları", "Restoran"]]) {
      const yazi = [...$(`#ana-kutular [data-ac=${ac}]`).childNodes].find((n) => n.nodeType === 3 && n.textContent.trim());
      if (yazi) yazi.textContent = restoranGibi ? ozel : olagan;
    }
    duyuruRozeti();
    // Yönetim Kurulu'nu görenlerde o en üstte tam genişlik, Parsel Temsilcisi hemen arkasında yarım kutu.
    // Ortaklarda Parsel Temsilcisi en üstte tam genişlik kalır.
    const kutular = $("#ana-kutular"), ykKutu = $("#ana-kutular [data-ac=yonetim]"), rsKutu = $("#ana-kutular [data-ac=restoran]");
    const ykVar = !ykKutu.hidden, takas = ykVar && !pk.hidden;
    // Servis hep Restoran'ın hemen yanında
    const svKutu = $("#ana-kutular [data-ac=servis]");
    rsKutu.after(svKutu);
    const ykIl = $("#ana-kutular [data-ac=ykiletisim]");
    if (!ykIl.hidden) { kutular.prepend(pk); kutular.prepend(ykIl); ykIl.classList.add("sabit-tam", "tam"); }
    else if (ykVar) {
      kutular.prepend(ykKutu);
      ykKutu.after(pk);
      if (takas && !ortakMi() && parsel?.temsilciler?.length) pk.querySelector("small").textContent = `${parsel.temsilciler.length} temsilci`;
    } else kutular.prepend(pk);
    ykKutu.classList.toggle("sabit-tam", ykVar); ykKutu.classList.toggle("tam", ykVar);
    pk.classList.toggle("sabit-tam", !takas); pk.classList.toggle("tam", !takas); pk.classList.toggle("yarim", takas);
    // Temsilciler Grubu tuşu Parsel Temsilcileri'nin hemen arkasında (2026-11-30, kullanıcı isteği)
    const tgKutu = $("#ana-kutular [data-ac=tg]"); if (!tgKutu.hidden) pk.after(tgKutu);
    // Parsel tuşu olmayan YK'da Temsilciler Grubu, TG'de TG Üyeleri onun yerinde: Yönetim Kurulu'nun hemen altında, tam genişlik
    const tguKutu = $("#ana-kutular [data-ac=tguyeleri]");
    const yerine = pkYok ? (!tgKutu.hidden ? tgKutu : !tguKutu.hidden ? tguKutu : null) : null;
    for (const k of [tgKutu, tguKutu]) if (k !== yerine) k.classList.remove("sabit-tam", "tam");
    if (yerine) { (ykVar ? ykKutu : ykIl).after(yerine); yerine.classList.add("sabit-tam", "tam"); }
    const skKutu = $("#ana-kutular [data-ac=tgsohbet]");
    // TG'de Yönetim Kurulu'nun altında yan yana TG Üyeleri ve TG Sohbeti, ardından TG Toplantıları
    for (const k of [tguKutu, skKutu]) k.classList.remove("tg-cift");
    if (!tgKutu.hidden) {
      tgKutu.after(skKutu);
      // TG tam genişlikse yarıma iner; Parsel Temsilcileri yarımsa tam genişliğe çıkar ki TG ile TG Sohbeti aynı satırda olsun
      tgKutu.classList.remove("sabit-tam", "tam");
      if (takas && pk.nextElementSibling === tgKutu) { pk.classList.remove("yarim"); pk.classList.add("sabit-tam", "tam"); }
      tgKutu.classList.add("tg-cift"); skKutu.classList.add("tg-cift");
    }
    // Alfabetik sıra (2026-12-13, kullanıcı isteği): baştaki sabit tuşlardan sonrakiler Türkçe alfabeye göre.
    // Sabitler: Yönetim Kurulu; ortakta Parsel Temsilcileri; TG'de TG Üyeleri ve TG Sohbeti; YK'da Temsilciler Grubu ve TG Sohbeti.
    {
      const sabit = new Set([ykKutu, ykIl, pk, tgKutu, skKutu].filter((k) => !k.hidden));
      const kutuAdi = (k) => ([...k.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join("").trim()
        || k.querySelector(".parsel-yazi b, .parsel-yazi")?.firstChild?.textContent || k.textContent).trim();
      const kalan = [...kutular.children].filter((k) => k.classList.contains("ana-kutu") && !sabit.has(k) && !k.matches(".ak-yakinlar, .ak-kayitonay"));
      kutular.append(...kalan.sort((x, y) => kutuAdi(x).localeCompare(kutuAdi(y), "tr")));
      // YK Başkanının yönetim tuşları her zaman en altta (2026-12-15, YK Başkanı isteği)
      kutular.append(...["rapor", "uyeler", "ayarlar", "ayarlarim"].map((k) => kutular.querySelector(`[data-ac=${k}]`)));
    }
    // Görünen kutu sayısı tekse son kutu tam genişlik olsun (en üstteki büyük kutu ve Ortak Yakını Onayları hep tam genişlik)
    const gorunen = [...document.querySelectorAll("#ana-kutular .ana-kutu:not(.sabit-tam):not(.ak-yakinlar):not(.ak-kayitonay):not(.tg-cift)")].filter((k) => !k.hidden);
    gorunen.forEach((k, i) => k.classList.toggle("tam", i === gorunen.length - 1 && gorunen.length % 2 === 1));
    // Yönetim Kurulu tuşunda yapılmamış iş sayısı yazmaz (2026-12-15, YK Başkanı isteği)
    $("#ana-kutular [data-ac=yonetim] small").textContent = "";
    // Saha Takip tuşunda yapılmamış iş sayısı yazmaz (2026-12-21, YK Başkanı isteği); süresi geçen ve onay bekleyen yazısı kalır
    $("#ana-kutular [data-ac=saha] small").textContent = "";
    // Muhasebe ve YK Başkanı: SMS kodu bekleyen ortak varsa Yönetim Kurulu tuşunda yazar
    if (smsBekleyen && muhasebeci) $("#ana-kutular [data-ac=msms] small").textContent = `${smsBekleyen} kişi bekliyor`;
    // 2026-12-25: YK Başkanında SMS Giriş Kodları Üyeler ve Davet'in içinde; bekleyen sayısı o tuşta yazar
    if (smsBekleyen && oturum?.rol === "baskan") { const k = $("#ana-kutular [data-ac=uyeler] small"); if (k) k.textContent = [k.textContent, `📩 ${smsBekleyen} SMS kodu bekliyor`].filter(Boolean).join(" · "); }
    // Onayımı bekleyen kayıt (parsel temsilcisi / yönetim) varsa Saha Takip düğmesinde yazsın
    // Temsilcinin onayına düşen kayıtlar "Saha Takip Onayları" tuşunda yazar; Saha Takip tuşunda tekrar yazmaz
    const onayimda = kayitlar.filter((k) => benOnaylarim(k) && !(parsel?.temsilcilik && k.temsilci_id)).length;
    if (sahaGeciken) $("#ana-kutular [data-ac=saha] small").textContent = `⚠ ${sahaGeciken} iş süresi içinde yapılmadı`;
    if (onayimda) $("#ana-kutular [data-ac=saha] small").textContent = `⏳ ${onayimda} kayıt onayınızı bekliyor`;
    kutulariSigdir();
  }
  // Ana sayfadan açılan bölüm geçmişe eklenir: telefonun geri tuşu ana sayfaya döner
  const MODUL_ADRES = { ayarlarim: "ayarlarim", yasam: "site-yasam", kayitonay: "saha", duyuru: "duyuru", rapor: "rapor", restoran: "restoran", plaka: "plaka", yakinlar: "yakinlar", parsel: "parsel", saha: "saha", yonetim: "yonetim-isleri", aidat: "aidat", personel: "personel", ykiletisim: "yk-iletisim", tguyeleri: "tg-uyeleri", belgeler: "belgeler", genelkurul: "genel-kurul", butce: "butce", anasozlesme: "ana-sozlesme", yonetmelik: "calisma-yonetmeligi", iletisim: "iletisim", sokaklar: "sokak-numaralari", servis: "servis", gunsonu: "gun-sonu", uyeler: "uyeler", ayarlar: "ayarlar", veri: "veri-girisi", masraf: "masraf", muavin: "muavin", tg: "temsilciler-grubu", tgsohbet: "tg-sohbet", toplanti: "tg-toplanti" };
  $("#ana-kutular").addEventListener("click", (e) => {
    const b = e.target.closest("[data-ac]"); if (!b) return;
    veriGirisi = false;
    // Muhasebenin ana ekrandaki tuşları, Yönetim Kurulu panelindeki aynı tuşu açar (geri tuşu ana ekrana döner)
    if (b.dataset.tik) return $(b.dataset.tik).click();
    history.pushState({ ana: 1 }, "", "#" + MODUL_ADRES[b.dataset.ac]);
    MODUL_AC[b.dataset.ac]();
  });
  document.addEventListener("click", (e) => { if (e.target.closest("[data-ana]")) anaAc(); });
  $("#onay-uyari").addEventListener("click", () => { filtre = filtre === "onay" ? "acik" : "onay"; listeCiz(); });

  // ---------- Sokak Numaraları: numaratör resmi, iki parmakla büyütülür ----------
  const NUMARATOR = { genislik: 3685, yukseklik: 5392 };
  let numHarita = null, sokakOzel = false, numSigdir = null;
  // Harita kutusu, üstündeki şeritlerden alt menüye kadar kalan yüksekliğin tamamını kaplar
  function numBoyut() {
    const k = $("#numarator"); if (!k || $("#ekran-sokaklar").hidden) return;
    const m = $("#alt-menu"), alt = m && !m.hidden && getComputedStyle(m).display !== "none" ? m.getBoundingClientRect().height : 0;
    k.style.height = Math.max(260, Math.floor(window.innerHeight - k.getBoundingClientRect().top - alt)) + "px";
  }
  let numBoyutZaman = 0;
  window.addEventListener("resize", () => { clearTimeout(numBoyutZaman); numBoyutZaman = setTimeout(() => { if (numHarita && !$("#ekran-sokaklar").hidden) numSigdir?.(); }, 150); });
  async function sokaklarAc() {
    if (location.hash !== "#sokak-numaralari") history.replaceState(null, "", "#sokak-numaralari");
    goster("sokaklar");
    // Haritayı değiştirme ve konum girme yalnız Ayarlar ve Veri Girişi'nden açılınca (2026-12-12); ana sayfadan herkes gibi
    const duzenle = () => veriGirisi && oturum?.rol === "baskan";
    if (numHarita) { sokakAraclari(duzenle(), sokakOzel); sokakPaylasCiz(duzenle()); numSigdir?.(); return; }
    let L, h0 = null, degistirir = false;
    try { L = await leaflet(); } catch (e) { $("#numarator").innerHTML = `<p class="hata">${kac(e.message)}</p>`; return; }
    // YK Başkanının yüklediği harita varsa o; yoksa programdaki ilk harita (2026-12-12)
    let nizamiye = null;
    try { const r = await api("sokak_harita"); h0 = r.harita; degistirir = !!r.degistirir && duzenle(); nizamiye = r.nizamiye || null; } catch { h0 = null; }
    sokakOzel = !!h0;
    sokakAraclari(degistirir, sokakOzel);
    sokakPaylasim = { url: h0?.url || "veri/sokak_numarator.jpg", nizamiye };
    sokakPaylasCiz(degistirir);
    const gn = h0?.genislik || NUMARATOR.genislik, yk = h0?.yukseklik || NUMARATOR.yukseklik;
    const sinir = [[0, 0], [yk, gn]];
    numBoyut();
    const h = L.map($("#numarator"), { crs: L.CRS.Simple, zoomControl: false, minZoom: -6, maxZoom: 2, zoomSnap: 0, zoomDelta: 0.5,
      attributionControl: false, maxBounds: [[-yk, -400], [yk + 400, gn + 400]], maxBoundsViscosity: 0.9 });
    L.control.zoom({ position: "bottomright" }).addTo(h); // + − tuşları haritanın başlığını örtmesin
    if (h0) L.imageOverlay(h0.url, sinir).addTo(h);
    else {
      // Önce küçük resim anında görünür, büyük resim yüklenince üstüne gelir
      L.imageOverlay("veri/sokak_numarator_kucuk.jpg", sinir).addTo(h);
      L.imageOverlay("veri/sokak_numarator.jpg", sinir).addTo(h);
    }
    // Harita ekranı doldurur (2026-12-12): genişliğe sığar, üstten başlar; geniş ekranda (katlanır telefon, tablet) da boşluk kalmaz
    const sigdir = () => {
      numBoyut(); h.invalidateSize();
      const b = h.getSize(); if (!b.x || !b.y) return;
      // Harita ekranı enine tam doldurur, üstten (başlığından) başlar; başlık ve kenarlar kesilmez.
      // Ekran haritadan uzunsa alt kısım haritanın kâğıdı gibi beyaz kalır; geniş ekranda aşağısı kaydırılarak görülür.
      const zEn = Math.log2(b.x / gn), zTam = Math.log2(Math.min(b.x / gn, b.y / yk));
      h.setMinZoom(zTam - 0.5);
      const yari = b.y / 2 / Math.pow(2, zEn);
      h.setView([yk - yari, gn / 2], zEn, { animate: false });
    };
    numSigdir = sigdir;
    sigdir(); requestAnimationFrame(() => setTimeout(sigdir, 60));
    numHarita = h;
  }
  // YK Başkanı: "Haritayı değiştir" (galeriden resim) ve "İlk haritaya dön"
  function sokakAraclari(degistirir, ozel) {
    const u = $("#ekran-sokaklar .numarator-ust");
    u.querySelector(".sokak-arac")?.remove();
    if (!degistirir) return;
    u.insertAdjacentHTML("beforeend", `<span class="sokak-arac">
      <label class="kucuk-dugme">🗺️ Haritayı değiştir<input type="file" accept="image/*" data-sokak-dosya hidden></label>
      ${ozel ? `<button type="button" class="kucuk-dugme" data-sokak-sifirla>↩ İlk harita</button>` : ""}</span>`);
  }
  // Haritayı ve nizamiye konumunu WhatsApp'tan paylaşma (2026-12-12)
  let sokakPaylasim = { url: "veri/sokak_numarator.jpg", nizamiye: null };
  const waAc = (metin) => window.open(`https://wa.me/?text=${encodeURIComponent(metin)}`, "_blank", "noopener");
  function sokakPaylasCiz(degistirir) {
    $("#ekran-sokaklar .sokak-paylas")?.remove();
    const n = sokakPaylasim.nizamiye;
    // Tek tuş (2026-12-12): harita ve site konumu birlikte gider
    $("#numarator").insertAdjacentHTML("beforebegin", `<div class="sokak-paylas">
      <button type="button" class="sp-dugme sp-wa sp-tek" data-sokak-paylas><span>📲</span>${n ? "Site Konumu/Haritasını WhatsApp'tan Gönder" : "Site Haritasını WhatsApp'tan Gönder"}</button>
      ${degistirir ? `<form class="sp-nizamiye-form" data-nizamiye-form>
        <label>📍 Site konumu (nizamiye girişi) Google Maps bağlantısı
          <input type="url" name="link" inputmode="url" placeholder="https://maps.app.goo.gl/…" value="${kac(n || "")}"></label>
        <button type="submit" class="kucuk-dugme">Kaydet</button></form>` : ""}
    </div>`);
  }
  $("#ekran-sokaklar").addEventListener("submit", async (e) => {
    const f = e.target.closest("[data-nizamiye-form]"); if (!f) return;
    e.preventDefault();
    try {
      const link = f.link.value.trim();
      await api("nizamiye_kaydet", { link });
      sokakPaylasim.nizamiye = link || null; sokakPaylasCiz(true);
      mesaj(link ? "Nizamiye konumu kaydedildi." : "Nizamiye konumu kaldırıldı.");
    } catch (err) { mesaj(err.message); }
  });
  $("#ekran-sokaklar").addEventListener("click", async (e) => {
    if (e.target.closest("[data-nizamiye-paylas]")) { waAc(`Sporkent site konumu (nizamiye girişi):\n${sokakPaylasim.nizamiye}`); return; }
    const d = e.target.closest("[data-sokak-paylas]"); if (!d) return;
    const yazi = `Sporkent site haritası${sokakPaylasim.nizamiye ? `\nSite konumu (nizamiye girişi): ${sokakPaylasim.nizamiye}` : ""}`;
    d.disabled = true;
    try {
      // Telefonda resim doğrudan paylaşım menüsüne gider (WhatsApp seçilir)
      const r = await fetch(sokakPaylasim.url); if (!r.ok) throw new Error("Harita alınamadı.");
      const dosya = new File([await r.blob()], "Sporkent_site_haritasi.jpg", { type: "image/jpeg" });
      if (navigator.canShare?.({ files: [dosya] })) { await navigator.share({ files: [dosya], text: yazi }); return; }
      // Bilgisayarda: resim indirilir, WhatsApp açılır; resim ataçla eklenir
      const a = document.createElement("a"); a.href = URL.createObjectURL(dosya); a.download = dosya.name; a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
      mesaj("Harita indirildi. Açılan WhatsApp'ta kişiyi seçip 📎 ile resmi ekleyin.");
      waAc(yazi);
    } catch (err) { if (err?.name !== "AbortError") mesaj(err.message); }
    finally { d.disabled = false; }
  });
  async function sokakYenile() { if (numHarita) { numHarita.remove(); numHarita = null; } $("#numarator").innerHTML = ""; $("#numarator").className = "numarator"; await sokaklarAc(); }
  $("#ekran-sokaklar").addEventListener("change", async (e) => {
    const i = e.target.closest("[data-sokak-dosya]"); const f = i?.files?.[0]; if (!f) return;
    if (!confirm("Site Haritası bu resimle değiştirilsin mi? Herkes yeni haritayı görür.")) { i.value = ""; return; }
    mesaj("Harita yükleniyor, bekleyin…");
    try {
      const blob = await kucult(f, 5400);
      const b = await createImageBitmap(blob); const genislik = b.width, yukseklik = b.height; b.close?.();
      const yol = await fotoYukle(blob, "sokak");
      await api("sokak_harita_kaydet", { yol, genislik, yukseklik });
      mesaj("Sokak haritası değiştirildi."); await sokakYenile();
    } catch (err) { mesaj(err.message); i.value = ""; }
  });
  $("#ekran-sokaklar").addEventListener("click", async (e) => {
    if (!e.target.closest("[data-sokak-sifirla]")) return;
    if (!confirm("Yüklediğiniz harita kaldırılıp programdaki ilk haritaya dönülsün mü?")) return;
    try { await api("sokak_harita_kaydet", { sifirla: true }); mesaj("İlk haritaya dönüldü."); await sokakYenile(); }
    catch (err) { mesaj(err.message); }
  });

  // ---------- Muavin: ortak yalnızca kendisininkini; YK Başkanı, YK ve muhasebe hepsini görür ----------
  // Ortağın kendisi (yakını değil). Bilgilerinin resmi listeyle örtüşüp örtüşmediğine sunucu karar verir.
  const muavinOrtagi = () => ortakMi() && oturum?.rol === "uye" && !/Yakını/.test(oturum?.unvan || "");
  const MUAVIN_GOREN = ["baskan", "yonetim", "muhasebe"]; // müdür görmez (güvenlik raporu md. 3, 2026-12-13)
  const tlYaz = (n) => n === null || n === undefined || n === "" ? "—" : `${Number(n).toLocaleString("tr-TR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ₺`;
  const bakiyeYaz = (n) => n === null || n === undefined || n === "" ? "—" : Number(n) === 0 ? "0,00 ₺" : `${tlYaz(Math.abs(Number(n)))} ${Number(n) > 0 ? "borç" : "alacak"}`;
  // PDF adresi kısa süreli; gelince dokunulacak bağlantı olur (telefon açılır pencereyi engellemesin)
  async function muavinPdfHazirla(kutu, no) {
    const d = kutu.querySelector("[data-muavin-pdf]"), l = kutu.querySelector("[data-muavin-link]");
    if (d) { d.disabled = true; d.textContent = "PDF hazırlanıyor…"; }
    try {
      const { url } = await api("muavin_pdf", no ? { ortak_no: no } : {});
      if (d) d.hidden = true;
      l.innerHTML = `<a class="ana-dugme muavin-ac" href="${kac(url)}" target="_blank" rel="noopener">📄 PDF hazır · açmak için dokunun</a><small class="ipucu">Bağlantı 10 dakika geçerlidir.</small>`;
    } catch (e) { mesaj(e.message); if (d) { d.disabled = false; d.textContent = "📄 PDF olarak aç"; } }
  }
  async function muavinAc() {
    if (muavinSon) sakla.koy("sk_muavin_gordum", muavinSon); // açıldı: tuştaki rakam ve yanıp sönme kalkar
    if (location.hash !== "#muavin") history.replaceState(history.state, "", "#muavin");
    goster("muavin");
    const k = $("#muavin");
    k.innerHTML = `<p class="bos">Yükleniyor…</p>`;
    // Hizmeti durdurulan ortak: üstte engel ekranına dönen Geri tuşu
    const engelGeri = hizmetEngelli ? `<button class="geri geri-tam" type="button" data-engel-geri><span class="geri-ok" aria-hidden="true">←</span> Geri</button>` : "";
    try {
      const r = await api("muavin_benim");
      if (!r.hak && r.dogrulama) { k.innerHTML = engelGeri + smsKodFormu(r.dogrulama, "hesap"); return; }
      if (!r.hak) {
        k.innerHTML = engelGeri + `<div class="kart muavin-kart"><p class="muavin-uyari">⚠️ ${kac(r.neden)}</p>
          <a class="iletisim-satir" href="tel:+905413253021"><span class="iletisim-ikon ara">📞</span><span><small>Muhasebe</small><b>0541 325 30 21</b><em>Aramak için dokunun</em></span></a></div>`;
        return;
      }
      if (!r.muavinler.length) { k.innerHTML = engelGeri + `<p class="bos">Henüz hesap özeti yüklenmedi. Muhasebe yüklediğinde size bildirim gelir.</p>`; return; }
      k.innerHTML = engelGeri + r.muavinler.map((m) => { const t = m.toplam || {}; return `
        <div class="kart muavin-kart" data-muavin-kart="${m.ortak_no}">
          <small>${kac(m.ortak_no)} No'lu Ortak</small><b class="muavin-ad">${kac(m.ad)}</b>
          <div class="muavin-bakiye ${Number(t.bakiye) > 0 ? "borc" : "alacak"}"><small>Güncel bakiye</small><b>${bakiyeYaz(t.bakiye)}</b></div>
          <dl class="muavin-ozet">
            <dt>Ödenmemiş anapara</dt><dd>${tlYaz(t.odenmemis_anapara)}</dd>
            <dt>Ödenmemiş faiz</dt><dd>${tlYaz(t.odenmemis_faiz)}</dd>
            <dt>Toplam borç</dt><dd>${tlYaz(t.borc)}</dd>
            <dt>Toplam faiz</dt><dd>${tlYaz(t.faiz)}</dd>
            <dt>Toplam ödeme</dt><dd>${tlYaz(t.odeme)}</dd>
          </dl>
          <small class="ipucu">Hesap tarihi: <b>${kac(m.hesap_tarihi)}</b></small>
          <button type="button" class="ana-dugme" data-muavin-pdf>📄 Hesap dökümümü PDF olarak aç</button>
          <div data-muavin-link></div>
        </div>`; }).join("") + `
        <p class="ipucu">🔒 Hesap özetinizi ortaklardan yalnızca siz görürsünüz. Kooperatif yönetimi ve muhasebe de görebilir.</p>`;
    } catch (e) { k.innerHTML = `<p class="hata">${kac(e.message)}</p>`; }
  }
  $("#muavin").addEventListener("click", (e) => {
    const k = e.target.closest("[data-muavin-kart]");
    if (k && e.target.closest("[data-muavin-pdf]")) muavinPdfHazirla(k, Number(k.dataset.muavinKart));
    if (e.target.closest("[data-engel-geri]")) goster("engel");
  });

  let muavinVeri = null, muavinAra = "";
  // YK Başkanı ve muhasebe: Hesap Özetleri iki bölüme ayrılır (2026-12-13): "ozet" normal liste, "borc" borçlu ortak işlemleri; null = seçim ekranı
  let muavinBolum = null, engelAra = "";
  // ---------- Ortak bilgileri (Excel): yalnızca YK Başkanı; dosya telefonda okunur, yalnızca no / ad / soyad / telefonlar gönderilir ----------
  async function xlsxSatirlari(file) {
    const bytes = new Uint8Array(await file.arrayBuffer()), v = new DataView(bytes.buffer), td = new TextDecoder();
    let son = bytes.length - 22; for (; son >= Math.max(0, bytes.length - 65557); son--) if (v.getUint32(son, true) === 0x06054b50) break;
    if (son < 0) throw new Error("Excel dosyası açılamadı. Dosyanın .xlsx olduğundan emin olun.");
    const adet = v.getUint16(son + 10, true), girdiler = {}; let pos = v.getUint32(son + 16, true);
    for (let i = 0; i < adet; i++) {
      const yontem = v.getUint16(pos + 10, true), boy = v.getUint32(pos + 20, true), nl = v.getUint16(pos + 28, true), xl = v.getUint16(pos + 30, true), cl = v.getUint16(pos + 32, true), off = v.getUint32(pos + 42, true);
      girdiler[td.decode(bytes.slice(pos + 46, pos + 46 + nl))] = { yontem, boy, off }; pos += 46 + nl + xl + cl;
    }
    const xml = async (ad) => {
      const e = girdiler[ad]; if (!e) return null;
      const bas = e.off + 30 + v.getUint16(e.off + 26, true) + v.getUint16(e.off + 28, true);
      let b = bytes.slice(bas, bas + e.boy);
      if (e.yontem === 8) b = new Uint8Array(await new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream("deflate-raw"))).arrayBuffer());
      return new DOMParser().parseFromString(td.decode(b), "application/xml");
    };
    const ss = await xml("xl/sharedStrings.xml");
    const yazilar = ss ? Array.from(ss.getElementsByTagName("si"), (s) => Array.from(s.getElementsByTagName("t"), (t) => t.textContent).join("")) : [];
    const wb = await xml("xl/workbook.xml"), rels = await xml("xl/_rels/workbook.xml.rels");
    const hedef = {}; for (const r of Array.from(rels.getElementsByTagName("Relationship"))) hedef[r.getAttribute("Id")] = r.getAttribute("Target").replace(/^\/?(xl\/)?/, "xl/");
    const sh = wb.getElementsByTagName("sheet")[0];
    const rid = sh.getAttribute("r:id") || sh.getAttributeNS("http://schemas.openxmlformats.org/officeDocument/2006/relationships", "id");
    const d = await xml(hedef[rid]);
    const satirlar = [];
    for (const row of Array.from(d.getElementsByTagName("row"))) {
      const h = {};
      for (const c of Array.from(row.getElementsByTagName("c"))) {
        const kol = c.getAttribute("r").replace(/[0-9]/g, ""), t = c.getAttribute("t");
        let val = c.getElementsByTagName("v")[0]?.textContent ?? "";
        if (t === "s") val = yazilar[Number(val)] ?? "";
        else if (t === "inlineStr") val = Array.from(c.getElementsByTagName("t"), (x) => x.textContent).join("");
        h[kol] = val;
      }
      satirlar.push(h);
    }
    return satirlar;
  }
  // SporkentContactsFinal biçimi: contact_key ("sporkent001"), name, surname, gsm, tel1-3 (aynı adlı ikinci name/surname sütunları alınmaz)
  function ortakListesiOku(satirlar) {
    const bas = satirlar[0] || {}, kol = {};
    for (const [k, v] of Object.entries(bas)) { const a = String(v).trim().toLocaleLowerCase("tr"); if (a && !(a in kol)) kol[a] = k; }
    for (const g of ["contact_key", "name", "surname", "gsm"]) if (!kol[g]) throw new Error(`Excel'de “${g}” sütunu bulunamadı. Kooperatifin ortak Excel'ini (SporkentContactsFinal) seçin.`);
    const telK = ["gsm", "tel1", "tel2", "tel3"].map((x) => kol[x]).filter(Boolean);
    const liste = [], gorulen = new Set();
    for (const r of satirlar.slice(1)) {
      const m = String(r[kol.contact_key] ?? "").match(/(\d+)\s*$/); if (!m) continue;
      const no = Number(m[1]), ad = [r[kol.name], r[kol.surname]].map((x) => String(x ?? "").trim()).filter(Boolean).join(" ");
      if (!ad || gorulen.has(no)) continue;
      gorulen.add(no);
      liste.push({ no, ad, teller: telK.map((k) => String(r[k] ?? "").trim()).filter(Boolean) });
    }
    return liste;
  }
  $("#yonetim").addEventListener("click", (e) => { if (e.target.closest("[data-ortak-sec]")) $("#yonetim [data-ortak-excel]").click(); });
  $("#yonetim").addEventListener("change", async (e) => {
    if (!e.target.matches("[data-ortak-excel]")) return;
    const f = e.target.files?.[0]; e.target.value = ""; if (!f) return;
    const kutu = $("#yonetim [data-ortak-sonuc]");
    kutu.innerHTML = `<p class="ipucu">Okunuyor…</p>`;
    try {
      const liste = ortakListesiOku(await xlsxSatirlari(f));
      if (liste.length < 50) throw new Error(`Dosyada yalnızca ${liste.length} ortak bulundu. Kooperatifin ortak Excel'ini seçin.`);
      const nolar = liste.map((x) => x.no);
      if (!confirm(`${f.name}\n\n${liste.length} ortak okundu (ortak no ${Math.min(...nolar)}–${Math.max(...nolar)}).\nYalnızca ortak no, ad, soyad ve telefonlar gönderilecek; Asistan'daki ortak listesi bununla değişecek.\n\nDevam edilsin mi?`)) { kutu.innerHTML = ""; return; }
      kutu.innerHTML = `<p class="ipucu">Gönderiliyor…</p>`;
      const r = await api("ortak_listesi_yukle", { ortaklar: liste, dosya: f.name });
      ortakTelYaz(liste, r.zaman);
      kutu.innerHTML = `<p class="tamam-yazi">✅ Ortak listesi güncellendi: <b>${kac(r.adet)}</b> ortak${r.cikan ? ` · ${kac(r.cikan)} numara listeden çıktı` : ""}.</p>`;
      const d = $("#yonetim .ortak-durum"); if (d) d.innerHTML = `✅ Son yükleme: <b>${tarihSaat(r.zaman)}</b> · ${kac(r.adet)} ortak · ${kac(f.name)}`;
    } catch (err) { kutu.innerHTML = `<p class="hata">${kac(err.message)}</p>`; }
  });

  // ---------- Ortak telefonları (2026-12-15, YK Başkanı kararı): okunur liste sunucuda durmaz ----------
  // Yalnız YK Başkanının ve muhasebenin cihazında saklanır: { teller: { ortakNo: ["05…"] }, zaman }. Excel bu cihazda okunur, gönderilmez.
  const ortakTelYetki = () => ["baskan", "muhasebe"].includes(oturum?.rol);
  const ortakTelleri = (no) => (ortakTelYetki() && sakla.al("sk_ortak_tel")?.teller?.[no]) || [];
  let ortakTelEski = false, ortakTelSoruldu = false;
  function ortakTelKoy(teller, zaman) {
    sakla.koy("sk_ortak_tel", { teller, zaman });
    return Object.keys(sakla.al("sk_ortak_tel")?.teller || {}).length === Object.keys(teller).length;
  }
  function ortakTelYaz(liste, zaman) {
    const teller = {};
    for (const x of liste) { const t = [...new Set(x.teller.map(plakaCep).filter(Boolean))]; if (t.length) teller[x.no] = t; }
    if (!ortakTelKoy(teller, zaman || new Date().toISOString())) throw new Error("Telefon listesi bu cihaza kaydedilemedi. Cihazda yer açıp yeniden deneyin.");
    ortakTelEski = false;
    return Object.keys(teller).length;
  }
  // Açılışta bir kez: sunucuda hâlâ liste varsa bu cihaza alınır, sonra sunucudan silinmesi için bildirilir
  async function ortakTelAl() {
    if (!ortakTelYetki() || ortakTelSoruldu) return;
    ortakTelSoruldu = true;
    try {
      const r = await api("ortak_telefon_al"), bende = sakla.al("sk_ortak_tel");
      if (r.teller && Object.keys(r.teller).length) {
        if (bende?.zaman === r.zaman || ortakTelKoy(r.teller, r.zaman)) await api("ortak_telefon_alindi");
      } else ortakTelEski = !!(bende && r.zaman && bende.zaman < r.zaman);
      if (borcVeri && !$("#ekran-muavinler").hidden) borcCiz();
    } catch { ortakTelSoruldu = false; }
  }

  // Üyeler ve Davet › Sporkent Muhasebe Programını Bağlama Linki (2026-12-15, YK Başkanı isteği: Hesap Özetleri'nden buraya taşındı)
  $("#yonetim").addEventListener("click", async (e) => {
    const bs = e.target.closest("[data-muavin-bagli-sil]");
    if (bs) {
      if (!confirm("Bu bilgisayarın bağlantısı kaldırılsın mı? Sporkent Muhasebe'den gönderebilmesi için yeniden bağlanması gerekir.")) return;
      try { await api("muavin_bilgisayar_sil", { id: Number(bs.dataset.muavinBagliSil) }); mesaj("Bağlantı kaldırıldı."); await muavinBagliYukle(); } catch (err) { mesaj(err.message); }
      return;
    }
    const kb = e.target.closest("[data-muavin-kod]");
    if (kb && kb.dataset.bagla) {
      kb.disabled = true;
      try {
        const r = await api("muavin_kod_al");
        $("#yonetim [data-muavin-kod-kutu]").innerHTML = `<div class="kart muavin-kod">
          <p>Sporkent Muhasebe'de <b>2 · Muavin Defter Gönder</b> sayfasındaki <b>Sporkent Asistan</b> simgesine basın. Sorulan yere bu kodu yazın:</p>
          <b class="muavin-kod-yazi">${kac(r.kod)}</b>
          <small class="ipucu">Kod ${new Date(r.son).toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit" })}'e kadar (30 dakika) geçerlidir. Bir kez yazılır; bilgisayar bundan sonra kod sormadan gönderir.</small>
          <div class="davet-tel"><button type="button" class="davet-dugme kopya" data-muavin-kopya="${kac(r.kod)}" data-kopya-mesaj="Kod kopyalandı. Programda sorulan yere yapıştırın (Ctrl+V).">📋 Kodu kopyala</button>
          <a class="davet-dugme wa" href="https://wa.me/?text=${encodeURIComponent("Sporkent Asistan bağlantı kodu: " + r.kod)}" target="_blank" rel="noopener">WhatsApp ile gönder</a></div></div>`;
      } catch (err) { mesaj(err.message); }
      kb.disabled = false;
      return;
    }
    const ko = e.target.closest("[data-muavin-kopya]");
    if (ko) { try { await navigator.clipboard.writeText(ko.dataset.muavinKopya); mesaj(ko.dataset.kopyaMesaj || "Kopyalandı."); } catch { mesaj("Kopyalanamadı; kodu elle yazın."); } }
  });
  let muavinBagli = null;
  function muavinBagliHtml() {
    if (!muavinBagli) return `<p class="ipucu">Bağlı bilgisayarlar yükleniyor…</p>`;
    return muavinBagli.length ? muavinBagli.map((x) => `<div class="muavin-bagli-satir"><span><b>💻 ${kac(x.ad || "Sporkent Muhasebe")}</b><small>Bağlayan: ${kac(x.baglayan || "—")} · ${tarihSaat(x.created_at)}${x.son_kullanim ? ` · Son gönderim: ${tarihSaat(x.son_kullanim)}` : ""}</small></span>
      <button type="button" class="kucuk-dugme tehlike" data-muavin-bagli-sil="${x.id}">Kaldır</button></div>`).join("") : `<p class="ipucu">Henüz bağlı bilgisayar yok.</p>`;
  }
  async function muavinBagliYukle() {
    try { muavinBagli = (await api("muavin_bilgisayarlar")).bilgisayarlar; } catch { muavinBagli = []; }
    const k = $("#yonetim [data-muavin-bagli-liste]"); if (k) k.innerHTML = muavinBagliHtml();
  }
  async function muavinlerAc() {
    if (!MUAVIN_GOREN.includes(oturum?.rol)) return;
    if (location.hash !== "#muavinler") history.replaceState(history.state, "", "#muavinler");
    muavinBolum = null; engelAra = "";
    goster("muavinler");
    if (!muavinVeri) $("#muavinler").innerHTML = `<p class="bos">Yükleniyor…</p>`;
    try { muavinVeri = await api("muavin_liste"); muavinlerCiz(); }
    catch (e) { $("#muavinler").innerHTML = `<p class="hata">${kac(e.message)}</p>`; }
    if (["baskan", "muhasebe"].includes(oturum?.rol)) borcIhtarYukle();
  }
  // ---------- Borç ihtarı (2026-12-13, YK Başkanı isteği) ----------
  // YK Başkanı ve muhasebe borç sınırını girer; son hesap özetinde bu sınırın üzerinde borcu olan ortaklar sıralanır.
  // Çentikle seçilenlere ihtar SMS'i, borç tutarı yazılı olarak telefonun kendi SMS uygulamasında sırayla açılır (ücretsiz; "Gönder"e kişi basar).
  let borcVeri = null, borcSecili = new Set(), borcSira = null;
  // Borç sınırı saklanmaz (2026-12-15, YK Başkanı isteği): bölüme her girişte ve her işlemden sonra ekran boş başlar
  let borcSinir = "";
  function borcSifirla() {
    borcSinir = ""; borcSira = null; borcSecili.clear();
    if (borcVeri && !borcVeri.hata) { borcVeri.esik = 0; borcVeri.ortaklar = []; }
  }
  const borcTl = (n) => Number(n).toLocaleString("tr-TR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const borcSmsMetni = (o) => `Sayın ortağımız, parasal yükümlülüğünüzü süresinde yerine getirmediğiniz tespit edilmiştir. Bugün itibariyle borcunuz ${borcTl(o.borc)} TL'dir. Borcunuzun 5 gün içinde ödenmesi, aksi takdirde ana sözleşmemizin 22. maddesi gereğince kooperatifin vermekte olduğu başta su hizmeti olmak üzere kooperatifimizin verdiği tüm hizmetlerin kesileceğini üzülerek ihtar ederiz.\nSporkent İşletme Kooperatifi`;
  async function borcIhtarYukle() {
    const tutar = borcSinir; let v;
    try { v = await api("borc_ihtar_liste", { tutar }); } catch (e) { v = { hata: e.message }; }
    if (tutar !== borcSinir) return; // bu arada ekran sıfırlandı ya da yeni sınır yazıldı
    borcVeri = v;
    borcSecili = new Set([...borcSecili].filter((n) => borcVeri.ortaklar?.some((o) => o.ortak_no === n)));
    if (muavinBolum === null && muavinVeri?.yukleyebilir && location.hash === "#muavinler") muavinlerCiz(); else borcCiz();
  }
  function borcCiz() {
    const k = $("#muavinler [data-borc-kutu]"); if (!k || !borcVeri) return;
    if (borcVeri.hata) { k.innerHTML = `<p class="hata">${kac(borcVeri.hata)}</p>`; return; }
    const v = borcVeri, l = (v.ortaklar || []).map((o) => Object.assign(o, { telefon: ortakTelleri(o.ortak_no)[0] || null })).sort((a, b) => a.ortak_no - b.ortak_no), telVar = !!sakla.al("sk_ortak_tel"), telli = l.filter((o) => o.telefon);
    const secilen = l.filter((o) => borcSecili.has(o.ortak_no));
    if (borcSira) return borcSiraCiz();
    // 5 günü dolan ihtarlar en üstte sorulur (2026-12-13): Ödedi / Ödemedi
    const bk = v.bekleyen || [];
    const bekleyenHtml = bk.length ? `<div class="borc-bekleyen"><b class="borc-baslik kirmizi">⏰ ${v.ihtar_gun || 5} gün doldu: ödeme yaptılar mı?</b>
      <p class="ipucu">"Ödemedi" derseniz ana sözleşmenin 22. maddesi gereğince ortağın ve yakınlarının uygulama erişimi kesilir, müdür ve şefe <b>su kesilecek</b> iş emri açılır.</p>
      ${bk.map((o) => `<div class="borc-bk-satir" data-borc-bk="${o.ortak_no}">
        <div class="borc-bk-kim"><b>${o.ortak_no} · ${kac(o.ad || "")}</b>
          <small>İhtar: ${kac(tarihSaat(o.ihtar_tarih))}${o.ihtar_borc != null ? ` · o günkü borç ${kac(borcTl(o.ihtar_borc))} TL` : ""}</small>
          <small class="${o.guncel_borc > 0 ? "borc-tutar" : "borc-odendi"}">Son hesap özetinde (${kac(v.hesap_tarihi || "—")}): ${o.guncel_borc == null ? "—" : o.guncel_borc > 0 ? kac(borcTl(o.guncel_borc)) + " TL borç" : "borcu yok"}</small></div>
        <div class="borc-bk-tus"><button type="button" class="kucuk-dugme borc-odedi" data-borc-sonuc="1">✅ Ödedi</button><button type="button" class="kucuk-dugme borc-odemedi" data-borc-sonuc="0">🚫 Ödemedi</button></div>
      </div>`).join("")}</div>` : "";
    k.innerHTML = bekleyenHtml + `<b class="borc-baslik">⚠️ Borç ihtarı (SMS)</b>
      <form class="borc-esik" data-borc-esik>
        <label>Borç sınırı<span><input name="tutar" inputmode="decimal" placeholder="örn. 10.000,00" data-tl-bicim value="${v.esik ? kac(borcTl(v.esik)) : ""}" autocomplete="off"> TL</span></label>
        <button type="submit" class="ana-dugme">Listele</button>
      </form>
      <input type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" data-borc-excel hidden>
      ${!telVar || ortakTelEski ? `<div class="borc-uyari">📵 ${telVar ? "Ortak listesi yenilendi; bu cihazdaki telefonlar eski." : "Ortakların telefonları bu cihazda yok."} Kooperatifin ortak Excel'ini seçin. Telefonlar <b>yalnız bu cihazda</b> saklanır, programa gönderilmez.
        <button type="button" class="ana-dugme" data-borc-excel-sec>👥 Ortak Excel'ini seç</button></div>` : ""}
      ${!v.esik ? `<p class="ipucu">Sınırı yazıp <b>Listele</b>'ye basın; son hesap özetinde (${kac(v.hesap_tarihi || "—")}) bu tutarın üzerinde borcu olan ortaklar sıralanır.</p>`
      : !l.length ? `<p class="bos">${kac(borcTl(v.esik))} TL üzerinde borcu olan ortak yok.</p>`
      : `<p class="borc-ozet"><b>${l.length} ortak</b>, ${kac(borcTl(v.esik))} TL üzerinde borçlu · Hesap tarihi: ${kac(v.hesap_tarihi || "—")}</p>
        <label class="borc-hepsi"><input type="checkbox" data-borc-hepsi ${secilen.length && secilen.length === telli.length ? "checked" : ""}> Telefonu olanların hepsini seç (${telli.length})</label>
        <div class="borc-liste">${l.map((o) => `<label class="borc-satir${o.telefon ? "" : " telsiz"}">
          <input type="checkbox" data-borc-sec="${o.ortak_no}" ${borcSecili.has(o.ortak_no) ? "checked" : ""} ${o.telefon ? "" : "disabled"}>
          <span class="borc-no">${o.ortak_no}</span>
          <span class="borc-bilgi"><b>${kac(o.ad)}</b><small class="borc-tutar">${kac(borcTl(o.borc))} TL borç</small>
            <small>${o.telefon ? "📱 " + kac(o.telefon) : "📵 Telefon yok"}${o.son_ihtar ? ` · ✉️ İhtar: ${kac(tarihSaat(o.son_ihtar.tarih))}` : ""}</small></span></label>`).join("")}</div>
        <button type="button" class="ana-dugme borc-gonder" data-borc-gonder ${secilen.length ? "" : "disabled"}>📩 Seçilen ${secilen.length} ortağa SMS gönder</button>
        <details class="borc-ornek"><summary>Gidecek mesajı gör</summary><p>${kac(borcSmsMetni(secilen[0] || l[0])).replace(/\n/g, "<br>")}</p></details>`}`;
  }
  // Sıralı gönderim: her ortak için SMS uygulaması mesaj ve numara dolu açılır; kişi Gönder'e basıp geri döner, "Sıradaki"ne geçer
  function borcSiraCiz() {
    const k = $("#muavinler [data-borc-kutu]"), q = borcSira; if (!k || !q) return;
    const o = q.liste[q.i];
    if (!o) {
      k.innerHTML = `<b class="borc-baslik">✅ Gönderim bitti</b><p>${q.acilan} ortağın SMS'i açıldı.</p><button type="button" class="ana-dugme" data-borc-bitir>Tamam</button>`;
      return;
    }
    k.innerHTML = `<b class="borc-baslik">📩 SMS gönderimi · ${q.i + 1} / ${q.liste.length}</b>
      <div class="borc-sira-kisi"><b>${o.ortak_no} · ${kac(o.ad)}</b><span>${kac(borcTl(o.borc))} TL · 📱 ${kac(o.telefon)}</span></div>
      <a class="ana-dugme borc-sms-ac" href="sms:${encodeURIComponent(o.telefon)}?&body=${encodeURIComponent(borcSmsMetni(o))}" data-borc-acildi>📩 Mesajı aç</a>
      <p class="ipucu">Telefonunuzun mesaj uygulaması, mesaj yazılı olarak açılır. Orada <b>Gönder</b>'e basın, sonra buraya dönün.</p>
      <div class="borc-sira-tus"><button type="button" class="kucuk-dugme" data-borc-atla>Bunu atla</button><button type="button" class="kucuk-dugme" data-borc-bitir>Durdur</button></div>`;
  }
  const aramaNorm = (s) => String(s || "").toLocaleLowerCase("tr").replace(/\s+/g, " ").trim();
  function muavinListeHtml() {
    const a = aramaNorm(muavinAra);
    const l = muavinVeri.muavinler.filter((m) => !a || String(m.ortak_no) === a || aramaNorm(m.ad).includes(a));
    return l.length ? l.map((m) => `<div class="muavin-satir" data-muavin-satir="${m.ortak_no}">
        <span class="muavin-no">${m.ortak_no}</span>
        <span class="muavin-bilgi"><b>${kac(m.ad)}</b><small class="${Number(m.toplam?.bakiye) > 0 ? "borc" : "alacak"}">${bakiyeYaz(m.toplam?.bakiye)}</small>${muavinVeri.hizmet_engel?.[m.ortak_no] ? `<small class="plaka-engelli">🚫 Hizmet durduruldu</small>` : ""}</span>
        <button type="button" class="kucuk-dugme" data-muavin-pdf>📄 PDF</button><span data-muavin-link></span></div>`).join("")
      : `<p class="bos">Aranan ortak bulunamadı.</p>`;
  }
  // Borçlu ortaklar bölümü: hizmeti durdurma / açma. Arama boşken yalnız hizmeti durdurulanlar listelenir.
  function engelListeHtml() {
    const a = aramaNorm(engelAra), he = muavinVeri.hizmet_engel || {};
    const l = muavinVeri.muavinler.filter((m) => a ? String(m.ortak_no) === a || aramaNorm(m.ad).includes(a) : he[m.ortak_no]).slice(0, 50);
    if (!l.length) return `<p class="bos">${a ? "Aranan ortak bulunamadı." : "Şu an hizmeti durdurulmuş ortak yok."}</p>`;
    return l.map((m) => `<div class="muavin-satir" data-muavin-satir="${m.ortak_no}">
        <span class="muavin-no">${m.ortak_no}</span>
        <span class="muavin-bilgi"><b>${kac(m.ad)}</b><small class="${Number(m.toplam?.bakiye) > 0 ? "borc" : "alacak"}">${bakiyeYaz(m.toplam?.bakiye)}</small>${he[m.ortak_no] ? `<small class="plaka-engelli">🚫 Hizmet durduruldu</small>` : ""}</span>
        <button type="button" class="kucuk-dugme plaka-engel-dugme${he[m.ortak_no] ? " acik" : ""}" data-plaka-engel>${he[m.ortak_no] ? "✅ Hizmeti aç" : "🚫 Hizmeti durdur"}</button></div>`).join("");
  }
  function muavinlerCiz() {
    const v = muavinVeri, b = v.bilgi;
    const geri = `<button class="geri geri-tam" type="button" data-muavin-geri><span class="geri-ok" aria-hidden="true">←</span> Geri</button>`;
    if (v.yukleyebilir && muavinBolum === null) {
      const bk = borcVeri?.bekleyen?.length || 0, durdu = Object.keys(v.hizmet_engel || {}).length;
      $("#muavinler").innerHTML = geri + `
      <div class="muavin-bolum-sec">
        <button type="button" class="muavin-bolum-tus ozet" data-muavin-bolum="ozet"><span aria-hidden="true">📒</span><b>Hesap Özetleri</b><small>${b ? `${b.adet} ortak · ${kac(b.hesap_tarihi)}` : "Henüz yüklenmedi"}</small></button>
        <button type="button" class="muavin-bolum-tus borc" data-muavin-bolum="borc"><span aria-hidden="true">⚠️</span><b>Borçlu Ortaklar</b><small>İhtar SMS'i · Hizmet durdurma</small>
          ${bk ? `<em class="muavin-bolum-uyari">⏰ ${bk} ortak cevap bekliyor</em>` : ""}${durdu ? `<em class="muavin-bolum-bilgi">🚫 ${durdu} ortağın hizmeti durduruldu</em>` : ""}</button>
      </div>`;
      return;
    }
    if (v.yukleyebilir && muavinBolum === "borc") {
      $("#muavinler").innerHTML = `<button class="geri geri-tam" type="button" data-muavin-bolum-geri><span class="geri-ok" aria-hidden="true">←</span> Geri</button>
      <h2 class="muavin-bolum-baslik">⚠️ Borçlu Ortaklar</h2>
      <div class="kart borc-ihtar" data-borc-kutu>${borcVeri ? "" : `<p class="bos">Yükleniyor…</p>`}</div>
      <div class="kart borc-engel"><b class="borc-baslik">🚫 Hizmet durdurma (ana sözleşme md. 22)</b>
        <p class="ipucu">Hizmeti durdurulan ortak ve yakınları Sporkent Asistan'ı kullanamaz. Durdurmak ya da açmak için ortağı arayın; aşağıda şu an hizmeti durdurulanlar görünür.</p>
        <input class="davet-ara" type="search" placeholder="Ortak no ya da isim" data-engel-ara value="${kac(engelAra)}" autocomplete="off">
        <div class="muavin-liste" data-engel-liste>${engelListeHtml()}</div></div>`;
      borcCiz();
      return;
    }
    $("#muavinler").innerHTML = (v.yukleyebilir ? `<button class="geri geri-tam" type="button" data-muavin-bolum-geri><span class="geri-ok" aria-hidden="true">←</span> Geri</button>` : geri) + `
      <div class="muavin-ust">${b ? `<b>📒 ${b.adet} ortağın muavini</b><span>Hesap tarihi: ${kac(b.hesap_tarihi)} · Yüklendi: ${tarihSaat(b.yuklendi_at)}${b.yukleyen ? " · " + kac(b.yukleyen) : ""}</span>` : `<b>📒 Henüz muavin yüklenmedi</b>`}</div>
      ${v.muavinler.length ? `<input class="davet-ara" type="search" placeholder="Ortak no ya da isim" data-muavin-ara value="${kac(muavinAra)}" autocomplete="off">
      <div class="muavin-liste" data-muavin-liste>${muavinListeHtml()}</div>` : ""}
      <p class="ipucu">🔒 Her muavin açılışı kaydedilir. Ortaklar yalnızca kendi muavinlerini görür.</p>`;
    borcCiz();
  }
  $("#muavinler").addEventListener("input", (e) => {
    if (e.target.matches("[data-engel-ara]")) { engelAra = e.target.value; $("#muavinler [data-engel-liste]").innerHTML = engelListeHtml(); return; }
    if (!e.target.matches("[data-muavin-ara]")) return;
    muavinAra = e.target.value; $("#muavinler [data-muavin-liste]").innerHTML = muavinListeHtml();
  });
  $("#muavinler").addEventListener("submit", async (e) => {
    if (!e.target.matches("[data-borc-esik]")) return;
    e.preventDefault();
    const yazi = e.target.tutar.value.trim(), tutar = Number(yazi.replace(/\./g, "").replace(",", "."));
    if (!(tutar >= 1 && tutar <= 1e8)) return mesaj("Borç sınırını TL olarak yazın (örn. 10.000).");
    borcSecili.clear(); borcSinir = yazi; await borcIhtarYukle();
  });
  // Borç sınırı yazılırken binlik (.) ve kuruş (,) ayracı kendiliğinden gelir: 1234567,5 → 1.234.567,5
  $("#muavinler").addEventListener("input", (e) => {
    if (!e.target.matches("[data-tl-bicim]")) return;
    const t = e.target, eski = t.value, sondan = eski.length - (t.selectionStart ?? eski.length);
    let [tam, kurus] = eski.replace(/[^\d,]/g, "").split(/,(.*)/s);
    tam = (tam || "").replace(/^0+(?=\d)/, "");
    const yeni = tam.replace(/\B(?=(\d{3})+(?!\d))/g, ".") + (kurus !== undefined ? "," + kurus.replace(/,/g, "").slice(0, 2) : "");
    if (yeni !== eski) { t.value = yeni; const k = Math.max(0, yeni.length - sondan); t.setSelectionRange(k, k); }
    // Sınır silinince liste de kalkar; klavye açık kalsın diye kutuya yeniden odaklanılır
    if (!yeni && borcSinir) { borcSifirla(); borcCiz(); $("#muavinler [data-tl-bicim]")?.focus(); }
  });
  $("#muavinler").addEventListener("change", async (e) => {
    const l = borcVeri?.ortaklar || [];
    if (e.target.matches("[data-borc-excel]")) {
      const f = e.target.files?.[0]; e.target.value = ""; if (!f) return;
      try {
        const liste = ortakListesiOku(await xlsxSatirlari(f));
        if (liste.length < 50) throw new Error(`Dosyada yalnızca ${liste.length} ortak bulundu. Kooperatifin ortak Excel'ini seçin.`);
        const n = ortakTelYaz(liste); borcCiz(); mesaj(`${n} ortağın telefonu bu cihaza kaydedildi.`);
      } catch (err) { mesaj(err.message); }
      return;
    }
    if (e.target.matches("[data-borc-sec]")) { const n = Number(e.target.dataset.borcSec); e.target.checked ? borcSecili.add(n) : borcSecili.delete(n); borcCiz(); }
    if (e.target.matches("[data-borc-hepsi]")) { borcSecili = new Set(e.target.checked ? l.filter((o) => o.telefon).map((o) => o.ortak_no) : []); borcCiz(); }
  });
  $("#muavinler").addEventListener("click", async (e) => {
    if (e.target.closest("[data-borc-excel-sec]")) { $("#muavinler [data-borc-excel]").click(); return; }
    if (e.target.closest("[data-borc-gonder]")) {
      const liste = (borcVeri?.ortaklar || []).filter((o) => borcSecili.has(o.ortak_no) && o.telefon);
      if (!liste.length || !confirm(`${liste.length} ortağa borç ihtarı SMS'i gönderilecek. Her biri için mesaj uygulaması sırayla açılacak. Başlansın mı?`)) return;
      borcSira = { liste, i: 0, acilan: 0 }; borcSiraCiz(); return;
    }
    if (e.target.closest("[data-borc-acildi]")) {
      // Bağlantı SMS uygulamasını açar; kayıt tutulur, ekran bir sonrakine geçer
      const q = borcSira, o = q.liste[q.i];
      api("borc_ihtar_gonderildi", { ortak_no: o.ortak_no, borc: o.borc }).then((r) => { o.son_ihtar = r.son_ihtar; }).catch(() => {});
      q.acilan++; q.i++; setTimeout(borcSiraCiz, 800); return;
    }
    if (e.target.closest("[data-borc-atla]")) { borcSira.i++; borcSiraCiz(); return; }
    const bsn = e.target.closest("[data-borc-sonuc]");
    if (bsn) {
      const sat = bsn.closest("[data-borc-bk]"), no = Number(sat.dataset.borcBk), o = borcVeri.bekleyen.find((x) => x.ortak_no === no), odendi = bsn.dataset.borcSonuc === "1";
      if (!confirm(odendi ? `${no} No'lu ortak ${o?.ad || ""} ödeme yaptı olarak işaretlensin mi?`
        : `${no} No'lu ortak ${o?.ad || ""} ödeme YAPMADI.\n\nAna sözleşmenin 22. maddesi gereğince:\n• Ortağın ve yakınlarının uygulama erişimi kesilecek,\n• Müdür ve şefe "su kesilecek" iş emri açılacak.\n\nOnaylıyor musunuz?`)) return;
      bsn.disabled = true;
      try {
        const r = await api("borc_ihtar_sonuc", { ortak_no: no, odendi });
        mesaj(odendi ? "Ödeme yaptı olarak işaretlendi." : `Erişim kesildi; su kesme iş emri açıldı (No ${r.is_emri}).`);
        borcSifirla();
        try { muavinVeri = await api("muavin_liste"); muavinlerCiz(); } catch {}
        await borcIhtarYukle();
      } catch (err) { mesaj(err.message); bsn.disabled = false; }
      return;
    }
    if (e.target.closest("[data-borc-bitir]")) { borcSifirla(); borcCiz(); scrollTo(0, 0); await borcIhtarYukle(); return; }
    const bt = e.target.closest("[data-muavin-bolum]");
    if (bt) { muavinBolum = bt.dataset.muavinBolum; if (muavinBolum === "borc") borcSifirla(); muavinlerCiz(); scrollTo(0, 0); return; }
    if (e.target.closest("[data-muavin-bolum-geri]")) { muavinBolum = null; engelAra = ""; muavinlerCiz(); scrollTo(0, 0); return; }
    if (e.target.closest("[data-muavin-geri]")) { if (history.state?.yk || history.state?.muh) history.back(); else yonetimIsleriAc(); return; }
    const satir = e.target.closest("[data-muavin-satir]");
    if (satir && e.target.closest("[data-muavin-pdf]")) return muavinPdfHazirla(satir, Number(satir.dataset.muavinSatir));
    // Ana sözleşme md. 22: borcu olan ortağın (ve yakınlarının) uygulama hizmeti durdurulur / yeniden açılır
    if (satir && e.target.closest("[data-plaka-engel]")) {
      const no = Number(satir.dataset.muavinSatir), m = muavinVeri.muavinler.find((x) => x.ortak_no === no), kes = !muavinVeri.hizmet_engel?.[no];
      if (!confirm(kes ? `${no} No'lu ortak ${m?.ad || ""} için hizmet durdurulsun mu?\n(Ana sözleşme md. 22)\nBu ortak ve yakınları Sporkent Asistan'ı kullanamaz.` : `${no} No'lu ortak ${m?.ad || ""} için hizmet yeniden açılsın mı?\nBu ortak ve yakınları Sporkent Asistan'ı yeniden kullanabilir.\nAçık "Su kesilecek" iş emri varsa ödeme nedeniyle yapıldı olarak kapatılır ve ilgililere bildirilir.`)) return;
      try { const r = await api("hizmet_engel_kaydet", { ortak_no: no, engel: kes }); muavinVeri.hizmet_engel = r.hizmet_engel; const el = $("#muavinler [data-engel-liste]"); if (el) el.innerHTML = engelListeHtml(); mesaj(kes ? "Hizmet durduruldu." : "Hizmet açıldı." + (r.kapanan?.length ? ` "Su kesilecek" iş emri (No ${r.kapanan.join(", ")}) ödeme nedeniyle yapıldı olarak kapatıldı; ilgililere bildirildi.` : "") + (r.su_ac ? ` Su kesilmiş olduğu için müdür ve şefe "Su açılacak" iş emri verildi (No ${r.su_ac}).` : "")); }
      catch (err) { mesaj(err.message); }
      return;
    }
    const kb = e.target.closest("[data-muavin-kod]");
    if (kb) {
      kb.disabled = true;
      try {
        const r = await api("muavin_kod_al");
        const adres = new URL("muavin-yukle.html", location.href).href.split("#")[0];
        const link = `${adres}#kod=${r.kod}`;
        $("#muavinler [data-muavin-kod-kutu]").innerHTML = `<div class="kart muavin-kod">
          <p>Bilgisayarınızda şu adresi açın:</p><b class="muavin-adres">${kac(adres.replace(/^https:\/\//, ""))}</b>
          <p>Sayfada istenen kod:</p><b class="muavin-kod-yazi">${kac(r.kod)}</b>
          <small class="ipucu">Kod ${new Date(r.son).toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit" })}'e kadar (30 dakika) geçerlidir ve tek yüklemede kullanılır.</small>
          <div class="davet-tel"><button type="button" class="davet-dugme kopya" data-muavin-kopya="${kac(link)}">📋 Bağlantıyı kopyala</button>
          <a class="davet-dugme wa" href="https://wa.me/?text=${encodeURIComponent("Sporkent muavin yükleme: " + link)}" target="_blank" rel="noopener">WhatsApp ile kendime gönder</a></div></div>`;
      } catch (err) { mesaj(err.message); kb.disabled = false; }
      return;
    }
    const kp = e.target.closest("[data-muavin-kopya]");
    if (kp) {
      const metin = kp.dataset.muavinKopya, tamam = kp.dataset.kopyaMesaj || "Bağlantı kopyalandı.";
      try { await navigator.clipboard.writeText(metin); mesaj(tamam); }
      catch {
        // Pano izni yoksa eski yöntem: geçici kutudan seçip kopyala
        const t = document.createElement("textarea"); t.value = metin; t.setAttribute("readonly", ""); t.style.cssText = "position:fixed;top:0;left:0;opacity:0";
        document.body.append(t); t.select(); t.setSelectionRange(0, metin.length);
        const ok = document.execCommand("copy"); t.remove();
        mesaj(ok ? tamam : "Kopyalanamadı; kodu elle yazın.");
      }
    }
  });

  // ---------- Temsilciler Grubu (2026-11-30, kullanıcı isteği): YK Başkanı ve YK üyeleri, TG üyelerinin ana ekranında
  // öbür ortaklardan farklı olarak gördüğü tuşları burada görür ve açar (TG üyesinin gördüğü sayfanın aynısı) ----------
  function tgAc() {
    if (!toplantiGorur()) return anaAc(); // YK Başkanı, YK üyeleri, TG Başkanı ve TG üyeleri
    if (location.hash !== "#temsilciler-grubu") history.replaceState(history.state, "", "#temsilciler-grubu");
    goster("tg");
    $("#tg-ekran").innerHTML = `
      <div class="ana-kutular tg-kutular">
        <button type="button" class="ana-kutu ak-tguyeleri" data-tg-ac="tguyeleri"><span class="kalabalik tg-kalabalik" aria-hidden="true"><i>👩‍💼</i><i>👨‍💼</i><i>🧑‍💼</i><i>👩‍💼</i><i>👨‍💼</i></span>TG Üyeleri</button>
        <button type="button" class="ana-kutu ak-masraf" data-tg-ac="masraf"><span>📋</span>Aylık Masraflar Listesi</button>
        <button type="button" class="ana-kutu ak-belgeler" data-tg-ac="genelkurul"><span>📜</span>Genel Kurul Kararları</button>
        <button type="button" class="ana-kutu ak-butce" data-tg-ac="butce"><span>💰</span>Bütçe</button>
        <button type="button" class="ana-kutu ak-anasozlesme" data-tg-ac="anasozlesme"><span>📘</span>Ana Sözleşme</button>
        <button type="button" class="ana-kutu ak-yonetmelik" data-tg-ac="yonetmelik"><span>📗</span>Çalışma Yönetmeliği</button>
        <button type="button" class="ana-kutu ak-toplanti" data-tg-ac="toplanti"><span>🎥</span>TG Toplantıları<small></small></button>
      </div>
      ${oturum?.rol === "uye" ? "" : `<div class="kart tg-not"><b>TG üyelerinde ayrıca farklı olanlar</b>
        <ul>
          <li><b>👤 Parsel Temsilcileri:</b> ortak yalnızca kendi parsel temsilcisini görür; TG üyesi bütün parsel temsilcilerini görür.</li>
          <li>Parsel temsilcisi olan TG üyesi, kendi parseli için <b>👨‍👩‍👧 Katılım Onayları</b> ve <b>📝 Saha Takip Onayları</b> tuşlarını da görür (ortak yakınlarının katılımını ve parselindeki Saha Takip kayıtlarını onaylar).</li>
          <li><b>📒 Hesap Özeti:</b> TG üyesi de öbür ortaklar gibi yalnızca kendi hesap özetini görür.</li>
          <li><b>🎥 TG Toplantıları:</b> TG üyeleri, YK Başkanı ve YK üyeleri görür ve katılır; Denetim Kurulu üyeleri görmez.</li>
          <li><b>👥 TG Üyeleri:</b> TG üyeleri, YK Başkanı ve YK üyeleri görür; Denetim Kurulu üyeleri görmez.</li>
        </ul></div>`}`;

    toplantiRozeti(); kutuYanipSon();
  }
  $("#tg-ekran").addEventListener("click", (e) => {
    const b = e.target.closest("[data-tg-ac]"); if (!b) return;
    const k = b.dataset.tgAc;
    history.pushState({ tg: 1 }, "", { masraf: "#masraf", genelkurul: "#genel-kurul", butce: "#butce", anasozlesme: "#ana-sozlesme", yonetmelik: "#calisma-yonetmeligi", toplanti: "#tg-toplanti", tguyeleri: "#tg-uyeleri", sohbet: "#tg-sohbet" }[k]);
    if (k === "sohbet") tgSohbetAc(); else if (k === "masraf") masrafListeAc(); else if (k === "toplanti") toplantiAc(); else if (k === "tguyeleri") ykIletisimAc("tg"); else belgelerAc(k);
  });

  // ---------- TG Sohbeti (2026-12-01, kullanıcı isteği): TG üyeleri, YK Başkanı ve YK üyelerinin ortak grup sohbeti.
  // Yazı, fotoğraf, PDF ve Excel gönderilir; her mesaj öbürlerine bildirim olarak gider. ----------
  // Görünüm WhatsApp'a benzer (2026-12-01, kullanıcı isteği): tam ekran, yeşil üst bant, desenli zemin, konuşma balonları, altta sabit yazı kutusu.
  // Basılı tutunca menü (Yanıtla, Kopyala, Düzenle, Sabitle, Okuyanlar, Sil); sağa kaydırınca yanıt; sesli mesaj; okunmamış çizgisi; sabitlenmiş mesaj
  let sohbetVeri = null, sohbetZamanlayici = null, sohbetDosya = null, sohbetYanit = null, sohbetDuzenle = null;
  let sohbetOkunan = null, sohbetAcilisSon = null, sohbetImza = "";
  const SOHBET_RENK = ["#1f7a52", "#b4385e", "#6a4bb3", "#c0601a", "#1d6fa5", "#8a6d00", "#a23ba3", "#2e7d32", "#c62828", "#00838f"];
  const sohbetRenk = (ad) => { let h = 0; for (const c of String(ad)) h = (h * 31 + c.charCodeAt(0)) >>> 0; return SOHBET_RENK[h % SOHBET_RENK.length]; };
  // TG toplantılarının sabit Google Meet bağlantısı (2026-12-03, kullanıcı isteği)
  const TG_MEET = "https://meet.google.com/azp-xsvb-vbz";
  const sohbetOzet = (m) => m.tur === "anket" ? "📊 Anket: Toplantıya katılacak mısınız?" : m.tur === "konum" ? "📍 Konum" : m.tur === "kisi" ? "👤 Kişi: " + (m.veri?.ad || "")
    : m.tur === "oylama" ? "📊 Anket: " + (m.veri?.soru || "") : m.tur === "etkinlik" ? "📅 Etkinlik: " + (m.veri?.ad || "") : m.metin ? m.metin.slice(0, 140) : { gorsel: "📷 Fotoğraf", pdf: "📄 " + (m.dosya_adi || "PDF"), excel: "📊 " + (m.dosya_adi || "Excel"), ses: "🎤 Sesli mesaj", video: "🎬 Video" }[m.tur] || "";
  // Çizgi simgeler (WhatsApp'a benzer sade görünüm)
  const SVG = (d, ek = "") => `<svg viewBox="0 0 24 24" width="26" height="26" aria-hidden="true" ${ek}>${d}</svg>`;
  const SIMGE = {
    atac: SVG(`<path d="M16.5 7.5l-7.6 7.6a2 2 0 0 0 2.8 2.8l8-8a4 4 0 0 0-5.7-5.7l-8.2 8.2a6 6 0 0 0 8.5 8.5l7-7" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>`),
    kamera: SVG(`<path d="M4 8h3l2-3h6l2 3h3a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><circle cx="12" cy="13.5" r="3.6" fill="none" stroke="currentColor" stroke-width="2"/>`),
    mikrofon: SVG(`<rect x="9" y="2.5" width="6" height="12" rx="3" fill="currentColor"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>`),
    gonder: SVG(`<path d="M3.4 20.4l17.4-7.5a1 1 0 0 0 0-1.8L3.4 3.6a.7.7 0 0 0-1 .8L4.6 11l9 1-9 1-2.2 6.6a.7.7 0 0 0 1 .8z" fill="currentColor"/>`),
    galeri: SVG(`<rect x="3" y="4" width="18" height="16" rx="2.5" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="8.5" cy="9.5" r="1.8" fill="currentColor"/><path d="M4 18l5-5 3.5 3.5L16 13l4 4" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/>`),
    belge: SVG(`<path d="M6 2.5h8l5 5V20a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 5 20V4a1.5 1.5 0 0 1 1-1.5z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><path d="M14 2.5V8h5M8.5 13h7M8.5 17h5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>`),
    cop: SVG(`<path d="M4 7h16M9 7V4.5h6V7M6.5 7l1 13h9l1-13" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`),
    konum: SVG(`<path d="M12 2.5a7 7 0 0 0-7 7c0 5.2 7 12 7 12s7-6.8 7-12a7 7 0 0 0-7-7z" fill="currentColor"/><circle cx="12" cy="9.5" r="2.6" fill="#fff"/>`),
    kisi: SVG(`<circle cx="12" cy="7.5" r="4.2" fill="currentColor"/><path d="M3.5 21a8.5 7 0 0 1 17 0z" fill="currentColor"/>`),
    anket: SVG(`<rect x="3" y="4.5" width="18" height="3.4" rx="1.7" fill="currentColor"/><rect x="3" y="10.3" width="11" height="3.4" rx="1.7" fill="currentColor"/><rect x="3" y="16.1" width="15" height="3.4" rx="1.7" fill="currentColor"/>`),
    etkinlik: SVG(`<rect x="3" y="4.5" width="18" height="16.5" rx="2.5" fill="currentColor"/><rect x="5" y="9.5" width="14" height="9.5" rx="1" fill="#fff"/><path d="M8 2.5v4M16 2.5v4" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/><rect x="7" y="11.5" width="3" height="2.6" rx=".5" fill="currentColor"/>`),
  };
  const sureYaz = (s) => { s = Math.max(0, Math.round(s || 0)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };
  // Klavye açılınca ekran klavyenin üstüne sığsın (Android ve iPhone)
  function sohbetBoy() {
    const e = $("#ekran-tgsohbet"), v = window.visualViewport; if (!e || !v) return;
    e.style.height = v.height + "px"; e.style.top = v.offsetTop + "px";
  }
  window.visualViewport?.addEventListener("resize", () => { if (!$("#ekran-tgsohbet").hidden) { sohbetBoy(); const l = $("#sohbet-liste"); if (l) l.scrollTop = l.scrollHeight; } });
  window.visualViewport?.addEventListener("scroll", () => { if (!$("#ekran-tgsohbet").hidden) sohbetBoy(); });
  async function tgSohbetAc() {
    if (!toplantiGorur()) return anaAc();
    if (location.hash !== "#tg-sohbet") history.replaceState(history.state, "", "#tg-sohbet");
    goster("tgsohbet");
    sohbetBoy();
    if (!$("#sohbet-liste")) $("#tgsohbet").innerHTML = `
      <div class="wa-ust">
        <button type="button" class="wa-geri" data-genel-geri aria-label="Geri"><span class="geri-ok" aria-hidden="true">←</span></button>
        <button type="button" class="wa-grup-tus" data-sohbet-bilgi aria-label="TG üyeleri: ara ya da WhatsApp'tan yaz">
          <span class="wa-avatar tg-filigran"><span class="kalabalik tg-kalabalik" aria-hidden="true"><i>👩‍💼</i><i>👨‍💼</i><i>🧑‍💼</i><i>👩‍💼</i><i>👨‍💼</i></span></span>
          <span class="wa-baslik"><b>TG Sohbeti</b><small id="sohbet-kisiler">Üyeler için dokunun</small></span>
        </button>
      </div>
      <div id="sohbet-bilgi" class="wa-grup-bilgi" hidden></div>
      <div id="sohbet-anket-sabit" class="wa-anket-sabit" hidden></div>
      <button type="button" id="sohbet-sabit" class="wa-sabit" hidden></button>
      <div id="sohbet-liste" class="sohbet-liste"><p class="wa-bilgi">Yükleniyor…</p></div>
      <form id="sohbet-form" class="sohbet-form">
        <div id="sohbet-yanit" class="sohbet-yanit" hidden></div>
        <div id="sohbet-ek" class="sohbet-ek" hidden></div>
        <div id="sohbet-kayit" class="wa-kayit" hidden>
          <button type="button" class="wa-kayit-iptal" data-ses-iptal aria-label="Sesli mesajı iptal et">${SIMGE.cop}</button>
          <span class="wa-kayit-nokta"></span><b id="sohbet-kayit-sure">0:00</b><span class="wa-kayit-yazi">Kaydediliyor…</span>
          <button type="button" class="sohbet-gonder" data-ses-gonder aria-label="Sesli mesajı gönder">${SIMGE.gonder}</button>
        </div>
        <div class="sohbet-satir">
          <div class="wa-kutu">
            <textarea name="metin" rows="1" maxlength="2000" placeholder="Mesaj"></textarea>
            <button type="button" class="wa-ikon" data-ek-panel aria-label="Ekle: galeri, kamera, konum, kişi, belge, anket, etkinlik">${SIMGE.atac}</button>
            <label class="wa-ikon" aria-label="Fotoğraf çek">${SIMGE.kamera}<input type="file" accept="image/*" capture="environment" hidden></label>
          </div>
          <button type="submit" class="sohbet-gonder mikrofon" aria-label="Sesli mesaj kaydet">${SIMGE.mikrofon}</button>
        </div>
        <!-- 📎'ya basınca yazı kutusunun altında açılan panel (2026-12-22, WhatsApp'taki gibi 7 tuş) -->
        <div id="sohbet-ek-panel" class="wa-ek-panel" hidden>
          <label class="wa-ek-tus galeri"><span>${SIMGE.galeri}</span>Galeri<input type="file" accept="image/*,video/*" hidden></label>
          <label class="wa-ek-tus kamera"><span>${SIMGE.kamera}</span>Kamera<input type="file" accept="image/*" capture="environment" hidden></label>
          <button type="button" class="wa-ek-tus konum" data-ek-tur="konum"><span>${SIMGE.konum}</span>Konum</button>
          <button type="button" class="wa-ek-tus kisi" data-ek-tur="kisi"><span>${SIMGE.kisi}</span>Kişi</button>
          <label class="wa-ek-tus belge"><span>${SIMGE.belge}</span>Belge<input type="file" accept="application/pdf,.pdf,.xlsx,.xls,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel" hidden></label>
          <button type="button" class="wa-ek-tus anket" data-ek-tur="oylama"><span>${SIMGE.anket}</span>Anket</button>
          <button type="button" class="wa-ek-tus etkinlik" data-ek-tur="etkinlik"><span>${SIMGE.etkinlik}</span>Etkinlik</button>
        </div>
      </form>`;
    $("#sohbet-bilgi").hidden = true;
    sohbetUyeleriYukle();
    // Her açılışta okunmamış çizgisi yeniden hesaplanır
    sohbetVeri = null; sohbetImza = ""; sohbetOkunan = null; sohbetAcilisSon = null;
    await sohbetYenile(true);
    clearInterval(sohbetZamanlayici);
    sohbetZamanlayici = setInterval(() => {
      if ($("#ekran-tgsohbet").hidden) return clearInterval(sohbetZamanlayici);
      if (!document.hidden) sohbetYenile(false);
    }, 15000);
  }
  function sohbetGun(t) {
    const g = new Date(t), b = new Date(); b.setHours(0, 0, 0, 0);
    const fark = Math.round((b - new Date(g.getFullYear(), g.getMonth(), g.getDate())) / 864e5);
    return fark === 0 ? "Bugün" : fark === 1 ? "Dün" : g.toLocaleDateString("tr-TR", { day: "numeric", month: "long", year: "numeric" });
  }
  // TG Sohbeti katılımcıları (2026-12-13, kullanıcı isteği): WhatsApp grubu gibi başlıkta isimler, dokununca grup bilgisi
  let sohbetUyeler = null;
  async function sohbetUyeleriYukle() {
    try { sohbetUyeler = (await api("tgsohbet_uyeler")).uyeler; } catch { return; }
    const k = $("#sohbet-kisiler"); if (!k) return;
    k.textContent = sohbetUyeler.map((x) => x.ben ? "Siz" : x.ad.split(" ")[0]).join(", ");
  }
  const basHarf = (ad) => String(ad || "?").trim().split(/\s+/).slice(0, 2).map((x) => x.charAt(0).toLocaleUpperCase("tr")).join("");
  // Grup bilgisi (2026-12-30, YK Başkanı isteği): Temsilciler Grubu'ndaki TG Üyeleri listesinin aynısı; Ara / WhatsApp tuşlarıyla
  let sohbetKartlar = null, sohbetKartHata = "";
  async function sohbetKartlariYukle() {
    sohbetKartHata = "";
    try { sohbetKartlar = (await api("yk_iletisim_liste", { grup: "tg" })).kisiler; } catch (e) { sohbetKartHata = e.message; }
    if (!$("#sohbet-bilgi").hidden) sohbetBilgiCiz();
  }
  function sohbetBilgiCiz() {
    const l = sohbetKartlar;
    $("#sohbet-bilgi").innerHTML = `
      <div class="wa-ust"><button type="button" class="wa-geri" data-sohbet-bilgi-kapat aria-label="Geri"><span class="geri-ok" aria-hidden="true">←</span></button>
        <span class="wa-baslik"><b>TG Üyeleri</b><small>${l ? l.length + " kişi" : ""}</small></span></div>
      <div class="wa-uye-liste">${l ? l.map((p) => tgSatir(p, false)).join("") || `<p class="bos">Bilgiler yakında eklenecek.</p>`
        : sohbetKartHata ? `<p class="hata">${kac(sohbetKartHata)}</p>` : `<p class="wa-bilgi">Yükleniyor…</p>`}</div>`;
  }
  // ilk: gönderen değişti (ad yazılır, balonun köşesinde kuyruk olur)
  function sohbetBalon(m, ilk) {
    let ic = "";
    if (m.tur === "gorsel") ic = m.url ? `<button type="button" class="sohbet-resim" data-resim="${kac(m.url)}" aria-label="Fotoğrafı büyüt"><img src="${kac(m.url)}" alt="" loading="lazy" draggable="false"></button>` : `<div class="foto-bos">Fotoğraf açılamadı</div>`;
    else if (["pdf", "excel"].includes(m.tur)) ic = m.url ? `<a class="wa-dosya" href="${kac(m.url)}" target="_blank" rel="noopener" draggable="false"${m.tur === "pdf" ? " data-pdf" : ""}>
        <span class="wa-dosya-ikon ${m.tur}">${m.tur === "excel" ? "XLS" : "PDF"}</span><span class="wa-dosya-ad">${kac(m.dosya_adi || (m.tur === "excel" ? "Excel tablosu" : "PDF belgesi"))}</span></a>` : "";
    else if (m.tur === "video") ic = m.url ? `<video class="sohbet-video" src="${kac(m.url)}#t=0.1" controls playsinline preload="metadata"></video>` : `<div class="foto-bos">Video açılamadı</div>`;
    else if (m.tur === "ses") ic = m.url ? `<div class="wa-ses" data-ses="${kac(m.url)}" data-sure="${Number(m.sure) || 0}">
        <button type="button" class="wa-ses-oynat" data-ses-oynat aria-label="Sesli mesajı dinle">▶</button>
        <span class="wa-ses-cubuk"><i></i></span><span class="wa-ses-sure">${sureYaz(m.sure)}</span></div>` : `<div class="foto-bos">Sesli mesaj açılamadı</div>`;
    else if (m.tur === "anket") ic = sohbetAnket(m);
    else if (m.tur === "konum") ic = sohbetKonumKart(m);
    else if (m.tur === "kisi") ic = sohbetKisiKart(m);
    else if (m.tur === "oylama") ic = sohbetOylamaKart(m);
    else if (m.tur === "etkinlik") ic = sohbetEtkinlikKart(m);
    const saat = new Date(m.created_at).toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit" });
    const alt = `<span class="wa-alt">${m.saklandi ? `<span class="wa-saklandi" title="Saklandı: 1 hafta sonra silinmez">💾</span> ` : ""}${m.sabit ? "📌 " : ""}${m.duzenlendi_at ? "düzenlendi " : ""}${saat}${m.ben ? ` <span class="wa-tik">✓</span>` : ""}</span>`;
    const y = m.yanit ? `<button type="button" class="wa-alinti" data-sohbet-git="${m.yanit.id}" style="--r:${m.yanit.ben ? "#06cf9c" : sohbetRenk(m.yanit.ad || "")}">
        <b>${m.yanit.ben ? "Siz" : kac(m.yanit.ad || "")}</b><span>${kac(m.yanit.ozet || "")}</span></button>` : "";
    if (m.tur === "anket") return `<div class="sohbet-mesaj anket${ilk ? " ilk" : ""}" data-mesaj-id="${m.id}"><span class="wa-yanit-ok" aria-hidden="true">↩</span>
      ${ilk ? `<b class="sohbet-ad" style="color:#00a884">📊 ${kac(m.ad || "Sporkent Asistan")} <small>${kac(m.unvan || "")}</small></b>` : ""}
      ${y}<p class="wa-anket-metin">${kac(m.metin || "").replace(/\n/g, "<br>")}</p>${ic}${alt}</div>`;
    return `<div class="sohbet-mesaj${m.ben ? " ben" : ""}${ilk ? " ilk" : ""}${m.tur === "ses" ? " ses" : ""}" data-mesaj-id="${m.id}"><span class="wa-yanit-ok" aria-hidden="true">↩</span>
      ${!m.ben && ilk ? `<b class="sohbet-ad" style="color:${sohbetRenk(m.ad || "")}">${kac(m.ad || "")}${m.unvan && !String(m.ad).includes(`(${m.unvan})`) ? ` <small>${kac(m.unvan)}</small>` : ""}</b>` : ""}
      ${y}${ic}${m.metin ? `<p>${linkliMetin(m.metin)}${alt}</p>` : alt}
    </div>`;
  }
  // ---- Ataç menüsünden gelen kartlar (2026-12-22, YK Başkanı isteği: WhatsApp gibi) ----
  // Küçük harita: OpenStreetMap karolarından, nokta ortada
  function haritaKucuk(enlem, boylam, z = 16, G = 260, Y = 150) {
    const n = 2 ** z, r = (enlem * Math.PI) / 180;
    const px = ((boylam + 180) / 360) * n * 256, py = ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n * 256;
    let k = "";
    for (let x = Math.floor((px - G / 2) / 256); x <= Math.floor((px + G / 2) / 256); x++)
      for (let y = Math.floor((py - Y / 2) / 256); y <= Math.floor((py + Y / 2) / 256); y++)
        k += `<img src="https://tile.openstreetmap.org/${z}/${((x % n) + n) % n}/${y}.png" alt="" loading="lazy" draggable="false" style="left:${Math.round(x * 256 - px + G / 2)}px;top:${Math.round(y * 256 - py + Y / 2)}px">`;
    return `<span class="wa-harita" style="width:${G}px;height:${Y}px">${k}<i class="wa-harita-igne">${SIMGE.konum}</i><small>© OpenStreetMap</small></span>`;
  }
  function sohbetKonumKart(m) {
    const v = m.veri || {}, adres = `https://www.google.com/maps/search/?api=1&query=${v.enlem},${v.boylam}`;
    return `<a class="wa-konum" href="${kac(adres)}" target="_blank" rel="noopener" draggable="false">${haritaKucuk(v.enlem, v.boylam)}
      <span class="wa-konum-yazi"><b>📍 ${kac(v.ad || "Konum")}</b><small>${v.dogruluk ? `±${v.dogruluk} m · ` : ""}Haritada açmak için dokunun</small></span></a>`;
  }
  function sohbetKisiKart(m) {
    const v = m.veri || {};
    return `<div class="wa-kisi-kart"><div class="wa-kisi-ust"><span class="wa-kisi-av" style="background:${sohbetRenk(v.ad || "")}">${kac(basHarf(v.ad))}</span>
        <span><b>${kac(v.ad || "")}</b><small>${kac(v.tel || "")}</small></span></div>
      <div class="wa-kart-tuslar"><a href="tel:${kac(String(v.tel || "").replace(/[^\d+]/g, ""))}">📞 Ara</a><button type="button" data-kisi-kaydet>💾 Kişilere ekle</button></div></div>`;
  }
  function sohbetOylamaKart(m) {
    const v = m.veri || {}, o = m.oylama || { sayilar: {}, kisi: 0, benim: [] }, en = Math.max(1, o.kisi || 0);
    return `<div class="wa-anket wa-oylama" data-oylama="${m.id}">
      <b class="wa-anket-soru">${kac(v.soru || "")}</b>
      <small class="wa-anket-not">${v.coklu ? "☑️ Birden çok seçenek işaretleyebilirsiniz" : "Bir seçenek işaretleyin"}</small>
      ${(v.secenekler || []).map((ad, i) => { const n = o.sayilar?.[i] || 0, benim = (o.benim || []).includes(i);
        return `<button type="button" class="wa-anket-sec${benim ? " secili" : ""}${v.coklu ? " coklu" : ""}" data-oy-sec="${i}">
          <span class="wa-anket-daire" aria-hidden="true">${benim ? "✓" : ""}</span><span class="wa-anket-ad">${kac(ad)}</span><span class="wa-anket-sayi">${n}</span>
          <span class="wa-anket-cubuk"><i style="width:${n ? Math.round((n / en) * 100) : 0}%"></i></span></button>`; }).join("")}
      <button type="button" class="wa-anket-gor" data-oylar>Oyları gör${o.kisi ? ` (${o.kisi})` : ""}</button></div>`;
  }
  function sohbetEtkinlikKart(m) {
    const v = m.veri || {}, o = m.oylama || { evet: 0, hayir: 0, benim: null }, z = new Date(v.zaman), gecti = z < Date.now();
    const gun = z.toLocaleDateString("tr-TR", { weekday: "long", day: "numeric", month: "long", year: "numeric" }), saat = z.toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit" });
    const d = (k, ad) => `<button type="button" class="wa-etk-sec${o.benim === k ? " secili" : ""}" data-oy-sec="${k}"${gecti ? " disabled" : ""}>${ad} <b>${o[k] || 0}</b></button>`;
    return `<div class="wa-etkinlik" data-oylama="${m.id}">
      <div class="wa-etk-ust"><span class="wa-etk-ikon">${SIMGE.etkinlik}</span><span><b>${kac(v.ad || "")}</b><small>${gecti ? "Etkinlik sona erdi" : "Etkinlik"}</small></span></div>
      <p class="wa-etk-satir">🗓️ ${kac(gun)}<br>🕓 Saat ${kac(saat)}</p>
      ${v.yer ? `<p class="wa-etk-satir">📍 ${kac(v.yer)}</p>` : ""}
      ${v.aciklama ? `<p class="wa-etk-aciklama">${kac(v.aciklama).replace(/\n/g, "<br>")}</p>` : ""}
      <div class="wa-etk-secenek">${d("evet", "✅ Katılacağım")}${d("hayir", "❌ Katılmayacağım")}</div>
      <div class="wa-kart-tuslar"><button type="button" data-oylar>👥 Katılımcılar</button>${gecti ? "" : `<button type="button" data-takvim-ekle>📆 Takvime ekle</button>`}</div></div>`;
  }
  async function sohbetOylamaOylar(id) {
    const m = sohbetVeri?.mesajlar?.find((x) => x.id === id);
    const p = sohbetPerde(`<div class="wa-menu-ozet">Yükleniyor…</div>`);
    try {
      const v = await api("tgsohbet_anket_oylar", { id });
      const liste = (a, bos) => a.length ? `<ul>${a.map((x) => `<li>${kac(x)}</li>`).join("")}</ul>` : `<p class="bos">${bos}</p>`;
      p.querySelector(".wa-menu").innerHTML = `<div class="wa-okuyan">${m?.tur === "oylama"
        ? `<div class="wa-menu-ozet">📊 ${kac(m.veri?.soru || "")}</div>` + v.secenekler.map((s) => `<h3>${kac(s.ad)} <span>${s.kisiler.length}</span></h3>${liste(s.kisiler, "Kimse seçmedi.")}`).join("")
        : `<h3>✅ Katılacak <span>${v.evet.length}</span></h3>${liste(v.evet, "Henüz kimse işaretlemedi.")}<h3 class="kirmizi">❌ Katılmayacak <span>${v.hayir.length}</span></h3>${liste(v.hayir, "Henüz kimse işaretlemedi.")}`}
        <h3 class="soluk">⏳ Henüz işaretlemeyen <span>${v.bekleyen.length}</span></h3>${liste(v.bekleyen, "Herkes işaretledi. 👍")}
      </div><button type="button" class="wa-menu-satir vazgec" data-menu-kapat>Kapat</button>`;
    } catch (e) { p.remove(); mesaj(e.message); }
  }
  // Telefona dosya indir (kişi kartı .vcf, etkinlik .ics): Android ve iPhone bunları rehbere / takvime ekler
  function dosyaIndir(ad, tip, metin) {
    const u = URL.createObjectURL(new Blob([metin], { type: tip })), a = document.createElement("a");
    a.href = u; a.download = ad; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 60000);
  }
  const icsKac = (t) => String(t || "").replace(/[\\;,]/g, (c) => "\\" + c).replace(/\n/g, "\\n");
  // ---- Ataç menüsü formları ----
  async function sohbetEkGonder(tur, veri, p) {
    const d = p?.querySelector("[data-ek-gonder]"); if (d) { d.disabled = true; d.textContent = "Gönderiliyor…"; }
    try {
      await api("tgsohbet_yaz", { tur, veri, yanit_id: sohbetYanit });
      p?.remove(); sohbetBantKapat(); await sohbetYenile(true);
      return true;
    } catch (e) { mesaj(e.message); if (d) { d.disabled = false; d.textContent = "Gönder"; } return false; }
  }
  function sohbetKonumAc() {
    const p = sohbetPerde(`<div class="wa-ek-form"><h3>📍 Konum gönder</h3><div data-konum-alan><p class="ipucu">Konumunuz alınıyor… Telefon izin sorarsa <b>İzin ver</b>'e dokunun.</p></div></div>`);
    if (!navigator.geolocation) { p.querySelector("[data-konum-alan]").innerHTML = `<p class="hata">Bu telefon konum vermiyor.</p>`; return; }
    navigator.geolocation.getCurrentPosition((k) => {
      const veri = { enlem: k.coords.latitude, boylam: k.coords.longitude, dogruluk: Math.round(k.coords.accuracy) };
      const a = p.querySelector("[data-konum-alan]"); if (!a) return;
      a.innerHTML = `${haritaKucuk(veri.enlem, veri.boylam, 16, 320, 170)}
        <p class="ipucu">Konumunuz yaklaşık <b>${veri.dogruluk} m</b> doğrulukla bulundu.</p>
        <label>Yer adı <small>(isteğe bağlı)</small><input data-konum-ad maxlength="80" placeholder="Örn. Havuz başı"></label>
        <button type="button" class="ana-dugme" data-ek-gonder>📍 Mevcut konumunuzu gönderin</button>`;
      a.querySelector("[data-ek-gonder]").onclick = () => sohbetEkGonder("konum", { ...veri, ad: a.querySelector("[data-konum-ad]").value.trim() }, p);
    }, (e) => {
      const a = p.querySelector("[data-konum-alan]"); if (!a) return;
      a.innerHTML = `<p class="hata">${e.code === 1 ? "Konum izni verilmedi. Telefonun ayarlarından Sporkent Asistan'a (ya da tarayıcıya) konum izni verin ve telefonun Konum'unu açın." : "Konum bulunamadı. Telefonun Konum'unu açıp tekrar deneyin."}</p>`;
    }, { enableHighAccuracy: true, timeout: 20000, maximumAge: 30000 });
  }
  // Kişi gönder (2026-12-22, YK Başkanı isteği): WhatsApp'taki gibi doğrudan telefon rehberi açılır, seçilen kişi hemen gönderilir.
  // Rehberi açamayan telefonda (iPhone, bilgisayar) ad ve numara elle yazılır.
  function sohbetKisiAc() {
    if (navigator.contacts?.select) {
      navigator.contacts.select(["name", "tel"], { multiple: false }).then(([k] = []) => {
        if (!k) return;
        const tel = (k.tel || []).map((x) => String(x || "").trim()).find((x) => x.replace(/\D/g, "").length >= 7);
        if (!tel) return mesaj("Bu kişinin rehberde telefon numarası yok.");
        const ad = String((k.name || [])[0] || "").trim() || tel;
        sohbetEkGonder("kisi", { ad: ad.slice(0, 80), tel: tel.slice(0, 30) });
      }).catch(() => {});
      return;
    }
    const p = sohbetPerde(`<form class="wa-ek-form" data-ek-form><h3>👤 Kişi gönder</h3>
      <p class="ipucu">Bu telefon rehberi açmaya izin vermiyor. Kişinin adını ve numarasını yazın.</p>
      <label>Ad soyad<input name="ad" required maxlength="80" autocomplete="off"></label>
      <label>Telefon<input name="tel" type="tel" inputmode="tel" required maxlength="20" placeholder="0532 123 45 67" autocomplete="off"></label>
      <button type="submit" class="ana-dugme" data-ek-gonder>Gönder</button></form>`);
    const f = p.querySelector("form");
    f.addEventListener("submit", (e) => { e.preventDefault(); sohbetEkGonder("kisi", { ad: f.ad.value.trim(), tel: f.tel.value.trim() }, p); });
    f.ad.focus();
  }
  function sohbetAnketAc() {
    const p = sohbetPerde(`<form class="wa-ek-form" data-ek-form><h3>📊 Anket oluştur</h3>
      <label>Soru<input name="soru" required maxlength="200" placeholder="Soru sorun" autocomplete="off"></label>
      <div class="wa-ek-secenekler"><b>Seçenekler</b>
        <input data-secenek maxlength="100" placeholder="+ Ekle" autocomplete="off"><input data-secenek maxlength="100" placeholder="+ Ekle" autocomplete="off"></div>
      <label class="wa-ek-coklu"><input type="checkbox" name="coklu" checked> Birden çok yanıta izin ver</label>
      <button type="submit" class="ana-dugme" data-ek-gonder>Gönder</button></form>`);
    const f = p.querySelector("form"), k = p.querySelector(".wa-ek-secenekler");
    // Son kutu dolunca yenisi açılır (en çok 10 seçenek), WhatsApp'taki gibi
    k.addEventListener("input", () => { const l = [...k.querySelectorAll("[data-secenek]")];
      if (l.at(-1).value.trim() && l.length < 10) k.insertAdjacentHTML("beforeend", `<input data-secenek maxlength="100" placeholder="+ Ekle" autocomplete="off">`); });
    f.addEventListener("submit", (e) => { e.preventDefault();
      const secenekler = [...k.querySelectorAll("[data-secenek]")].map((x) => x.value.trim()).filter(Boolean);
      if (secenekler.length < 2) return mesaj("En az iki seçenek yazın.");
      sohbetEkGonder("oylama", { soru: f.soru.value.trim(), secenekler, coklu: f.coklu.checked }, p); });
    f.soru.focus();
  }
  function sohbetEtkinlikAc() {
    const y = new Date(Date.now() + 864e5), gun = `${y.getFullYear()}-${String(y.getMonth() + 1).padStart(2, "0")}-${String(y.getDate()).padStart(2, "0")}`;
    const p = sohbetPerde(`<form class="wa-ek-form" data-ek-form><h3>📅 Etkinlik oluştur</h3>
      <label>Etkinlik adı<input name="ad" required maxlength="120" placeholder="Örn. Bahar şenliği" autocomplete="off"></label>
      <div class="wa-ek-iki"><label>Tarih<input name="gun" type="date" required value="${gun}"></label><label>Saat<input name="saat" type="time" required value="18:00"></label></div>
      <label>Yer <small>(isteğe bağlı)</small><input name="yer" maxlength="120" placeholder="Örn. Havuz başı" autocomplete="off"></label>
      <label>Açıklama <small>(isteğe bağlı)</small><textarea name="aciklama" rows="2" maxlength="500"></textarea></label>
      <button type="submit" class="ana-dugme" data-ek-gonder>Gönder</button></form>`);
    const f = p.querySelector("form");
    f.addEventListener("submit", (e) => { e.preventDefault();
      const z = new Date(`${f.gun.value}T${f.saat.value}`);
      if (isNaN(z)) return mesaj("Tarih ve saati seçin.");
      if (z < Date.now()) return mesaj("Etkinliğin tarihi geçmiş olamaz.");
      sohbetEkGonder("etkinlik", { ad: f.ad.value.trim(), zaman: z.toISOString(), yer: f.yer.value.trim(), aciklama: f.aciklama.value.trim() }, p); });
    f.ad.focus();
  }
  // TG toplantı anketi (2026-12-03): WhatsApp anketi gibi iki seçenek, oy sayısı ve çubuk
  function sohbetAnket(m) {
    const a = m.anket || { evet: 0, hayir: 0 }, top = a.evet + a.hayir;
    const sec = (k, ad) => {
      const n = a[k] || 0, benim = a.benim === k;
      return `<button type="button" class="wa-anket-sec${benim ? " secili" : ""}" data-anket-oy="${k}"${a.acik ? "" : " disabled"}>
        <span class="wa-anket-daire" aria-hidden="true">${benim ? "✓" : ""}</span><span class="wa-anket-ad">${ad}</span><span class="wa-anket-sayi">${n}</span>
        <span class="wa-anket-cubuk"><i style="width:${top ? Math.round((n / top) * 100) : 0}%"></i></span></button>`;
    };
    const kapanis = a.kalis_at ? new Date(a.kalis_at).toLocaleString("tr-TR", { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" }) : "";
    return `<div class="wa-anket" data-anket="${m.id}">
      <b class="wa-anket-soru">Toplantıya katılacak mısınız?</b>
      <small class="wa-anket-not">${a.acik ? (a.benim ? "Seçiminizi değiştirebilirsiniz" : "Bir seçenek işaretleyin") : "Anket kapandı"}</small>
      ${sec("evet", "✅ Katılacağım")}${sec("hayir", "❌ Katılamayacağım")}
      <button type="button" class="wa-anket-gor" data-anket-oylar>Oyları gör${top ? ` (${top})` : ""}</button>
      ${a.acik && kapanis ? `<small class="wa-anket-not alt">🔒 Anket toplantıdan 15 dakika önce (${kac(kapanis)}) kapanır</small>` : ""}
    </div>`;
  }
  // Açık toplantı anketi sohbetin üstünde sabit durur (2026-12-03): yeni mesajlar gelince kaybolmaz, oradan da işaretlenir
  function sohbetAnketSabitCiz() {
    const k = $("#sohbet-anket-sabit"); if (!k) return;
    const aa = sohbetVeri?.acik_anketler || [];
    k.hidden = !aa.length;
    k.innerHTML = aa.map((a) => {
      const z = a.zaman ? new Date(a.zaman) : null;
      const ne = z ? `${z.toLocaleDateString("tr-TR", { day: "numeric", month: "long", weekday: "long" })} · ${z.toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit" })}` : "TG toplantısı";
      const d = (s, ad) => `<button type="button" class="wa-as-sec${a.benim === s ? " secili" : ""}" data-anket-oy="${s}">${a.benim === s ? "✓ " : ""}${ad} <b>${a[s] || 0}</b></button>`;
      return `<div class="wa-as" data-anket="${a.id}" data-anket-sabit>
        <button type="button" class="wa-as-baslik" data-sohbet-git="${a.id}"><span>📊</span><div><b>TG toplantısı: ${kac(ne)}</b><small>Toplantıya katılacak mısınız?</small></div></button>
        <div class="wa-as-secenek">${d("evet", "✅ Katılacağım")}${d("hayir", "❌ Katılamayacağım")}<button type="button" class="wa-as-oylar" data-anket-oylar>Oylar</button></div>
      </div>`;
    }).join("");
  }
  async function sohbetAnketOylar(id) {
    const p = sohbetPerde(`<div class="wa-menu-ozet">Yükleniyor…</div>`);
    try {
      const v = await api("tgsohbet_anket_oylar", { id });
      const liste = (a, bos) => a.length ? `<ul>${a.map((x) => `<li>${kac(x)}</li>`).join("")}</ul>` : `<p class="bos">${bos}</p>`;
      p.querySelector(".wa-menu").innerHTML = `<div class="wa-okuyan">
        <h3>✅ Katılacak <span>${v.evet.length}</span></h3>${liste(v.evet, "Henüz kimse işaretlemedi.")}
        <h3 class="kirmizi">❌ Katılamayacak <span>${v.hayir.length}</span></h3>${liste(v.hayir, "Henüz kimse işaretlemedi.")}
        <h3 class="soluk">⏳ Henüz işaretlemeyen <span>${v.bekleyen.length}</span></h3>${liste(v.bekleyen, "Herkes işaretledi. 👍")}
      </div><button type="button" class="wa-menu-satir vazgec" data-menu-kapat>Kapat</button>`;
    } catch (e) { p.remove(); mesaj(e.message); }
  }
  async function sohbetYenile(asagi) {
    const l = $("#sohbet-liste"); if (!l) return;
    let v;
    const gorunur = !document.hidden && !$("#ekran-tgsohbet").hidden;
    try { v = await api("tgsohbet_liste", { okudum: gorunur }); } catch (e) { if (!sohbetVeri) l.innerHTML = `<p class="wa-bilgi hata">${kac(e.message)}</p>`; return; }
    const eskiSon = sohbetVeri?.mesajlar?.at(-1)?.id, yeniSon = v.mesajlar.at(-1)?.id;
    const dipte = l.scrollTop + l.clientHeight >= l.scrollHeight - 160;
    // Düzenleme ve sabitleme de yeniden çizdirir
    const imza = v.mesajlar.map((m) => `${m.id}.${m.duzenlendi_at || ""}.${m.sabit ? 1 : 0}.${m.saklandi ? 1 : 0}${m.anket ? `.${m.anket.evet}.${m.anket.hayir}.${m.anket.benim || ""}.${m.anket.acik ? 1 : 0}` : ""}${m.oylama ? "." + JSON.stringify(m.oylama) : ""}`).join(",") + "|" + (v.sabit?.id || "") + "|" + (v.acik_anketler || []).map((a) => `${a.id}.${a.evet}.${a.hayir}.${a.benim || ""}.${a.zaman || ""}`).join(",");
    sohbetVeri = v;
    if (asagi) sohbetDibeYapis();
    if (imza === sohbetImza) return;
    sohbetImza = imza;
    if (sohbetOkunan === null) { sohbetOkunan = v.okunan ?? 0; sohbetAcilisSon = yeniSon ?? 0; }
    sohbetAnketSabitCiz();
    // Sabitlenmiş mesaj üst bandın altında
    const sb = $("#sohbet-sabit");
    if (v.sabit) { sb.dataset.sohbetGit = v.sabit.id; sb.innerHTML = `<span>📌</span><div><b>${kac(v.sabit.ad || "")}</b><small>${kac(v.sabit.ozet || "")}</small></div>`; sb.hidden = false; }
    else sb.hidden = true;
    const okunmamis = v.mesajlar.filter((m) => !m.ben && m.id > sohbetOkunan && m.id <= sohbetAcilisSon);
    let gun = "", onceki = null, cizgi = false;
    l.innerHTML = (v.mesajlar.length ? v.mesajlar.map((m) => {
      const g = sohbetGun(m.created_at), ayrac = g !== gun ? `<div class="sohbet-gun"><span>${kac(g)}</span></div>` : "";
      let ok = "";
      if (!cizgi && okunmamis.length && m.id === okunmamis[0].id) { cizgi = true; ok = `<div class="wa-okunmamis" id="sohbet-okunmamis"><span>${okunmamis.length} okunmamış mesaj</span></div>`; }
      const ilk = !!ayrac || !!ok || onceki !== (m.ben ? "ben" : m.ad);
      gun = g; onceki = m.ben ? "ben" : m.ad;
      return ayrac + ok + sohbetBalon(m, ilk);
    }).join("") : `<p class="wa-bilgi">Henüz mesaj yok. İlk mesajı siz yazın.</p>`);
    // Açılınca doğrudan en son mesajlar görünür (2026-12-01, kullanıcı isteği)
    if (asagi) sohbetDibeYapis(); else if (dipte) requestAnimationFrame(() => { l.scrollTop = l.scrollHeight; });
  }
  // En alta in ve fotoğraflar / sesler sonradan yüklenip boy uzadıkça birkaç saniye en altta kal
  // (önceden fotoğraflar yüklenince liste uzuyor, sohbet ortadan açılıyordu). Kullanıcı kaydırınca bırakır.
  let sohbetYapisBitis = 0;
  function sohbetDibeYapis() {
    const l = $("#sohbet-liste"); if (!l) return;
    sohbetYapisBitis = Date.now() + 5000;
    const in_ = () => { l.scrollTop = l.scrollHeight; };
    in_(); requestAnimationFrame(in_); setTimeout(in_, 300);
    if (l.dataset.yapis) return;
    l.dataset.yapis = "1";
    const yeniden = () => { if (Date.now() < sohbetYapisBitis) in_(); };
    l.addEventListener("load", yeniden, true);
    l.addEventListener("loadedmetadata", yeniden, true);
    if (window.ResizeObserver) new ResizeObserver(yeniden).observe(l);
    for (const o of ["touchstart", "wheel", "mousedown"]) l.addEventListener(o, () => { sohbetYapisBitis = 0; }, { passive: true });
  }
  // ---- Yanıtlama ve düzenleme: yazı kutusunun üstünde bant ----
  function sohbetBant(m, baslik) {
    const k = $("#sohbet-yanit");
    k.style.setProperty("--r", sohbetDuzenle ? "#00a884" : m.ben ? "#06cf9c" : sohbetRenk(m.ad || ""));
    k.innerHTML = `<div><b>${baslik}</b><span>${kac(sohbetOzet(m))}</span></div><button type="button" data-sohbet-yanit-kapat aria-label="Vazgeç">✖</button>`;
    k.hidden = false;
  }
  function sohbetYanitla(id) {
    const m = sohbetVeri?.mesajlar?.find((x) => x.id === id); if (!m) return;
    if (sohbetDuzenle) sohbetBantKapat();
    sohbetYanit = id;
    sohbetBant(m, m.ben ? "Siz" : kac(m.ad || ""));
    $("#sohbet-form textarea").focus();
    sohbetDugme();
  }
  function sohbetDuzenleBasla(id) {
    const m = sohbetVeri?.mesajlar?.find((x) => x.id === id); if (!m) return;
    sohbetYanit = null; sohbetEkTemizle();
    sohbetDuzenle = id;
    sohbetBant(m, "✏️ Mesajı düzenliyorsunuz");
    const t = $("#sohbet-form textarea"); t.value = m.metin || ""; t.dispatchEvent(new Event("input", { bubbles: true })); t.focus();
    sohbetDugme();
  }
  function sohbetBantKapat() {
    const duzenliyordu = !!sohbetDuzenle;
    sohbetYanit = null; sohbetDuzenle = null;
    const k = $("#sohbet-yanit"); if (k) k.hidden = true;
    if (duzenliyordu) { const t = $("#sohbet-form textarea"); t.value = ""; t.style.height = ""; }
    sohbetDugme();
  }
  // Yazı kutusu boşken gönder tuşu 🎤 olur (WhatsApp gibi)
  function sohbetDugme() {
    const d = $("#sohbet-form .sohbet-satir .sohbet-gonder"); if (!d || d.disabled) return;
    const bos = !$("#sohbet-form textarea").value.trim() && !sohbetDosya && !sohbetDuzenle;
    d.innerHTML = bos ? SIMGE.mikrofon : SIMGE.gonder;
    d.setAttribute("aria-label", bos ? "Sesli mesaj kaydet" : "Gönder");
    d.classList.toggle("mikrofon", bos);
  }
  // ---- Sağa kaydırınca yanıt; basılı tutunca menü ----
  let kaydir = null, basili = null;
  $("#tgsohbet").addEventListener("pointerdown", (e) => {
    const b = e.target.closest(".sohbet-mesaj"); if (!b || e.button > 0) return;
    kaydir = { b, x: e.clientX, y: e.clientY, dx: 0, yatay: null };
    clearTimeout(basili);
    basili = setTimeout(() => { if (kaydir && kaydir.b === b && kaydir.yatay === null) { kaydir = null; sohbetMenu(Number(b.dataset.mesajId)); } }, 550);
  });
  $("#tgsohbet").addEventListener("pointermove", (e) => {
    if (!kaydir) return;
    const dx = e.clientX - kaydir.x, dy = e.clientY - kaydir.y;
    if (kaydir.yatay === null && (Math.abs(dx) > 8 || Math.abs(dy) > 8)) { kaydir.yatay = Math.abs(dx) > Math.abs(dy) && dx > 0; clearTimeout(basili); }
    if (!kaydir.yatay) return;
    kaydir.dx = Math.max(0, Math.min(dx, 90));
    kaydir.b.style.transform = `translateX(${kaydir.dx}px)`;
    kaydir.b.classList.toggle("yanit-hazir", kaydir.dx > 55);
  });
  const kaydirBitir = () => {
    clearTimeout(basili);
    if (!kaydir) return;
    const { b, dx, yatay } = kaydir; kaydir = null;
    if (!yatay) return;
    b.style.transition = "transform .18s"; b.style.transform = "";
    setTimeout(() => { b.style.transition = ""; b.classList.remove("yanit-hazir"); }, 200);
    if (dx > 55) { navigator.vibrate?.(15); sohbetYanitla(Number(b.dataset.mesajId)); }
  };
  $("#tgsohbet").addEventListener("pointerup", kaydirBitir);
  $("#tgsohbet").addEventListener("pointercancel", kaydirBitir);
  // Android'de basılı tutmak "contextmenu" da üretir; bilgisayarda sağ tık: aynı menü
  $("#tgsohbet").addEventListener("contextmenu", (e) => {
    const b = e.target.closest(".sohbet-mesaj"); if (!b) return;
    e.preventDefault();
    clearTimeout(basili); kaydir = null;
    if (!document.querySelector(".wa-menu-perde")) sohbetMenu(Number(b.dataset.mesajId));
  });
  function sohbetPerde(ic, balon) {
    document.querySelector(".wa-menu-perde")?.remove();
    const p = document.createElement("div"); p.className = "wa-menu-perde";
    p.innerHTML = `<div class="wa-menu" role="dialog">${ic}<button type="button" class="wa-menu-satir vazgec" data-menu-kapat>Vazgeç</button></div>`;
    p.addEventListener("click", (e) => { if (e.target === p || e.target.closest("[data-menu-kapat]")) { p.remove(); balon?.classList.remove("secili"); } });
    $("#ekran-tgsohbet").append(p);
    return p;
  }
  function sohbetMenu(id) {
    const m = sohbetVeri?.mesajlar?.find((x) => x.id === id); if (!m) return;
    navigator.vibrate?.(25);
    const b = document.querySelector(`.sohbet-mesaj[data-mesaj-id="${id}"]`); b?.classList.add("secili");
    const s = (k, i, ad, ek = "") => `<button type="button" class="wa-menu-satir ${ek}" data-menu="${k}"><span>${i}</span>${ad}</button>`;
    const p = sohbetPerde(`<div class="wa-menu-ozet">${kac(sohbetOzet(m))}</div>`
      + s("yanitla", "↩️", "Yanıtla")
      + (m.url && ["gorsel", "pdf", "excel", "video"].includes(m.tur) ? s("paylas", "📤", m.tur === "gorsel" ? "Resmi paylaş (WhatsApp…)" : m.tur === "video" ? "Videoyu paylaş (WhatsApp…)" : "Belgeyi paylaş (WhatsApp…)") : "")
      + (m.metin && m.tur !== "anket" ? s("kopyala", "📋", "Kopyala") : "")
      + (m.ben && !["ses", "konum", "kisi", "oylama", "etkinlik"].includes(m.tur) ? s("duzenle", "✏️", "Düzenle") : "")
      + (sohbetVeri.sabitleyebilir ? (m.saklandi ? s("sakla-kaldir", "💾", "Saklamayı kaldır (1 haftada silinir)") : s("sakla", "💾", "Sakla (1 hafta sonra silinmesin)")) : "")
      + (sohbetVeri.sabitleyebilir ? (m.sabit ? s("sabit-kaldir", "📌", "Sabitlemeyi kaldır") : s("sabitle", "📌", "Sohbetin üstüne sabitle")) : "")
      + (m.ben || oturum?.rol === "baskan" ? s("okuyanlar", "👁️", "Kimler okudu") : "")
      + (m.silebilir ? s("sil", "🗑️", "Sil", "tehlike") : ""), b);
    p.addEventListener("click", async (e) => {
      const k = e.target.closest("[data-menu]")?.dataset.menu; if (!k) return;
      p.remove(); b?.classList.remove("secili");
      try {
        if (k === "yanitla") return sohbetYanitla(id);
        if (k === "paylas") return dosyaPaylas(m.url, m.tur === "gorsel" ? undefined : m.dosya_adi);
        if (k === "duzenle") return sohbetDuzenleBasla(id);
        if (k === "kopyala") { await navigator.clipboard.writeText(m.metin); return mesaj("Mesaj kopyalandı."); }
        if (k === "sabitle" || k === "sabit-kaldir") { await api("tgsohbet_sabitle", { id, sabit: k === "sabitle" }); mesaj(k === "sabitle" ? "Mesaj sohbetin üstüne sabitlendi." : "Sabitleme kaldırıldı."); return sohbetYenile(false); }
        if (k === "sakla" || k === "sakla-kaldir") { await api("tgsohbet_sakla", { id, sakla: k === "sakla" }); mesaj(k === "sakla" ? "Mesaj saklandı; 1 hafta sonra silinmeyecek." : "Saklama kaldırıldı; mesaj 1 haftayı doldurunca silinir."); sohbetImza = ""; return sohbetYenile(false); }
        if (k === "okuyanlar") return sohbetOkuyanlar(id);
        if (k === "sil") {
          if (!confirm("Bu mesaj silinsin mi? Herkesin ekranından kalkar.")) return;
          await api("tgsohbet_sil", { id }); mesaj("Mesaj silindi."); return sohbetYenile(false);
        }
      } catch (err) { mesaj(err.message); }
    });
  }
  async function sohbetOkuyanlar(id) {
    const p = sohbetPerde(`<div class="wa-menu-ozet">Yükleniyor…</div>`);
    try {
      const v = await api("tgsohbet_okuyanlar", { id });
      const liste = (a, bos) => a.length ? `<ul>${a.map((x) => `<li>${kac(x)}</li>`).join("")}</ul>` : `<p class="bos">${bos}</p>`;
      p.querySelector(".wa-menu").innerHTML = `<div class="wa-okuyan">
          <h3>✓ Okuyanlar <span>${v.okuyan.length} / ${v.okuyan.length + v.okumayan.length}</span></h3>${liste(v.okuyan, "Henüz kimse okumadı.")}
          <h3 class="soluk">Henüz okumayanlar <span>${v.okumayan.length}</span></h3>${liste(v.okumayan, "Herkes okudu. 👍")}
        </div><button type="button" class="wa-menu-satir vazgec" data-menu-kapat>Kapat</button>`;
    } catch (err) { p.remove(); mesaj(err.message); }
  }
  let sohbetEkUrl = null;
  function sohbetEkTemizle() {
    sohbetDosya = null; const k = $("#sohbet-ek"); if (k) { k.hidden = true; k.innerHTML = ""; }
    if (sohbetEkUrl) { URL.revokeObjectURL(sohbetEkUrl); sohbetEkUrl = null; }
    for (const i of document.querySelectorAll("#sohbet-form input[type=file]")) i.value = "";
    sohbetDugme();
  }
  // ---- Sesli mesaj: 🎤'a dokununca kayıt başlar; ➤ gönderir, 🗑️ iptal eder (en fazla 3 dakika) ----
  let sesKayit = null;
  async function sesBasla() {
    if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) return alert("Bu telefon uygulama içinden ses kaydetmeyi desteklemiyor.");
    let akis;
    try { akis = await navigator.mediaDevices.getUserMedia({ audio: true }); }
    catch { return alert("Mikrofon izni verilmedi. Telefonun ayarlarından Sporkent Asistan'a mikrofon izni verin."); }
    const tip = ["audio/webm;codecs=opus", "audio/mp4", "audio/webm", "audio/ogg;codecs=opus"].find((t) => MediaRecorder.isTypeSupported?.(t)) || "";
    const kayit = new MediaRecorder(akis, tip ? { mimeType: tip } : undefined), parcalar = [];
    kayit.ondataavailable = (e) => { if (e.data.size) parcalar.push(e.data); };
    sesKayit = { kayit, akis, parcalar, bas: Date.now(), gonder: false };
    kayit.onstop = () => {
      const s = sesKayit; sesKayit = null;
      akis.getTracks().forEach((t) => t.stop());
      clearInterval(s?.saat);
      $("#sohbet-kayit").hidden = true; $("#sohbet-form .sohbet-satir").hidden = false;
      if (s?.gonder) sesGonder(new Blob(parcalar, { type: kayit.mimeType || tip || "audio/webm" }), (Date.now() - s.bas) / 1000);
    };
    kayit.start(1000);
    navigator.vibrate?.(30);
    $("#sohbet-form .sohbet-satir").hidden = true; $("#sohbet-kayit").hidden = false;
    $("#sohbet-kayit-sure").textContent = "0:00";
    sesKayit.saat = setInterval(() => {
      const sn = (Date.now() - (sesKayit?.bas ?? Date.now())) / 1000;
      $("#sohbet-kayit-sure").textContent = sureYaz(sn);
      if (sn >= 180 && sesKayit) { sesKayit.gonder = true; sesKayit.kayit.stop(); }
    }, 250);
  }
  async function sesGonder(blob, sure) {
    if (sure < 1 || blob.size < 500) return mesaj("Sesli mesaj çok kısa; 🎤'a basıp konuşun, sonra ➤ ile gönderin.");
    const d = $("#sohbet-form .sohbet-satir .sohbet-gonder"); d.disabled = true; d.textContent = "…";
    try {
      const uzanti = /mp4|aac/.test(blob.type) ? "m4a" : /ogg/.test(blob.type) ? "ogg" : "webm";
      const { yol, adres } = await api("yukleme_adresi", { tur: "tgsohbet", uzanti });
      const r = await fetch(adres, { method: "PUT", headers: { "Content-Type": blob.type.split(";")[0] || "audio/webm", "x-upsert": "false" }, body: blob });
      if (!r.ok) throw new Error("Sesli mesaj yüklenemedi, tekrar deneyin.");
      await api("tgsohbet_yaz", { tur: "ses", yol, sure: Math.round(sure), yanit_id: sohbetYanit });
      sohbetBantKapat();
      await sohbetYenile(true);
    } catch (err) { mesaj(err.message); }
    d.disabled = false; sohbetDugme();
  }
  // Sesli mesajı dinleme: tek oynatıcı, çubuk ilerler
  let sesCalan = null;
  function sesOynat(kutu) {
    const dugme = kutu.querySelector("[data-ses-oynat]"), cubuk = kutu.querySelector(".wa-ses-cubuk i"), yazi = kutu.querySelector(".wa-ses-sure");
    const toplam = Number(kutu.dataset.sure) || 0;
    if (sesCalan?.kutu === kutu) { if (sesCalan.a.paused) sesCalan.a.play(); else sesCalan.a.pause(); return; }
    if (sesCalan) { sesCalan.a.pause(); sesCalan.bitir(); }
    const a = new Audio(kutu.dataset.ses);
    const bitir = () => { dugme.textContent = "▶"; cubuk.style.width = "0"; yazi.textContent = sureYaz(toplam); if (sesCalan?.a === a) sesCalan = null; };
    sesCalan = { kutu, a, bitir };
    a.onplay = () => { dugme.textContent = "⏸"; };
    a.onpause = () => { if (!a.ended) dugme.textContent = "▶"; };
    a.ontimeupdate = () => { const t = isFinite(a.duration) && a.duration ? a.duration : toplam; cubuk.style.width = t ? Math.min(100, (a.currentTime / t) * 100) + "%" : "0"; yazi.textContent = sureYaz(a.currentTime); };
    a.onended = bitir;
    a.onerror = () => { bitir(); mesaj("Sesli mesaj açılamadı."); };
    a.play().catch(() => { bitir(); mesaj("Sesli mesaj çalınamadı."); });
  }
  $("#tgsohbet").addEventListener("click", async (e) => {
    if (e.target.closest("[data-sohbet-bilgi]")) { sohbetBilgiCiz(); $("#sohbet-bilgi").hidden = false; sohbetKartlariYukle(); return; }
    if (e.target.closest("[data-sohbet-bilgi-kapat]")) { $("#sohbet-bilgi").hidden = true; return; }
    const r = e.target.closest("[data-resim]"); if (r) return resimGoster(r.dataset.resim, { kaydet: true });
    const ao = e.target.closest("[data-anket-oy]");
    if (ao) {
      const id = Number(ao.closest("[data-anket]").dataset.anket), m = sohbetVeri?.mesajlar?.find((x) => x.id === id);
      const benim = m?.anket?.benim ?? sohbetVeri?.acik_anketler?.find((x) => x.id === id)?.benim;
      const secim = benim === ao.dataset.anketOy ? null : ao.dataset.anketOy;
      try {
        const v = await api("tgsohbet_oy", { id, secim });
        if (v.anket) {
          if (m) { m.anket = { ...m.anket, ...v.anket }; const b = document.querySelector(`.sohbet-mesaj[data-mesaj-id="${id}"] .wa-anket`); if (b) b.outerHTML = sohbetAnket(m); }
          const sa = sohbetVeri?.acik_anketler?.find((x) => x.id === id); if (sa) { Object.assign(sa, v.anket); sohbetAnketSabitCiz(); }
        }
        navigator.vibrate?.(15);
        mesaj(secim === "evet" ? "Katılacağınızı işaretlediniz." : secim === "hayir" ? "Katılamayacağınızı işaretlediniz." : "Oyunuz geri alındı.");
      } catch (err) { mesaj(err.message); }
      return;
    }
    if (e.target.closest("[data-anket-oylar]")) return sohbetAnketOylar(Number(e.target.closest("[data-anket]").dataset.anket));
    // Oylama ve etkinlik (2026-12-22)
    const os = e.target.closest("[data-oy-sec]");
    if (os) {
      const id = Number(os.closest("[data-oylama]").dataset.oylama), m = sohbetVeri?.mesajlar?.find((x) => x.id === id); if (!m) return;
      let secim;
      if (m.tur === "oylama") { const i = Number(os.dataset.oySec), b = m.oylama?.benim || [];
        secim = m.veri?.coklu ? (b.includes(i) ? b.filter((x) => x !== i) : [...b, i]) : (b.includes(i) ? [] : [i]); }
      else secim = m.oylama?.benim === os.dataset.oySec ? null : os.dataset.oySec;
      for (const b of os.closest("[data-oylama]").querySelectorAll("[data-oy-sec]")) b.disabled = true;
      try {
        const v = await api("tgsohbet_oy", { id, secim });
        m.oylama = v.oylama;
        const k = document.querySelector(`.sohbet-mesaj[data-mesaj-id="${id}"] [data-oylama]`); if (k) k.outerHTML = m.tur === "oylama" ? sohbetOylamaKart(m) : sohbetEtkinlikKart(m);
        navigator.vibrate?.(15);
        if (m.tur === "etkinlik") mesaj(secim === "evet" ? "Katılacağınızı işaretlediniz." : secim === "hayir" ? "Katılmayacağınızı işaretlediniz." : "Seçiminiz geri alındı.");
      } catch (err) { mesaj(err.message); sohbetImza = ""; sohbetYenile(false); }
      return;
    }
    if (e.target.closest("[data-oylar]")) return sohbetOylamaOylar(Number(e.target.closest("[data-oylama]").dataset.oylama));
    const kk = e.target.closest("[data-kisi-kaydet]");
    if (kk) { const m = sohbetVeri?.mesajlar?.find((x) => x.id === Number(kk.closest(".sohbet-mesaj").dataset.mesajId)); if (!m) return;
      return dosyaIndir(`${(m.veri.ad || "kisi").replace(/[^\p{L}\d ]/gu, "").trim() || "kisi"}.vcf`, "text/vcard", `BEGIN:VCARD\r\nVERSION:3.0\r\nFN:${m.veri.ad}\r\nN:${m.veri.ad};;;;\r\nTEL;TYPE=CELL:${m.veri.tel}\r\nEND:VCARD\r\n`); }
    const te = e.target.closest("[data-takvim-ekle]");
    if (te) { const m = sohbetVeri?.mesajlar?.find((x) => x.id === Number(te.closest(".sohbet-mesaj").dataset.mesajId)); if (!m) return;
      const v = m.veri, t = (d) => d.toISOString().replace(/[-:]/g, "").replace(/\.\d+/, ""), b = new Date(v.zaman);
      return dosyaIndir("etkinlik.ics", "text/calendar", ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Sporkent Asistan//TR", "BEGIN:VEVENT", `UID:sporkent-tg-${m.id}@sporkent`, `DTSTAMP:${t(new Date())}`,
        `DTSTART:${t(b)}`, `DTEND:${t(new Date(b.getTime() + 2 * 3600e3))}`, `SUMMARY:${icsKac(v.ad)}`, v.yer ? `LOCATION:${icsKac(v.yer)}` : "", v.aciklama ? `DESCRIPTION:${icsKac(v.aciklama)}` : "",
        "BEGIN:VALARM", "TRIGGER:-PT1H", "ACTION:DISPLAY", `DESCRIPTION:${icsKac(v.ad)}`, "END:VALARM", "END:VEVENT", "END:VCALENDAR"].filter(Boolean).join("\r\n")); }
    const et = e.target.closest("[data-ek-tur]");
    if (et) { $("#sohbet-ek-panel").hidden = true; ({ konum: sohbetKonumAc, kisi: sohbetKisiAc, oylama: sohbetAnketAc, etkinlik: sohbetEtkinlikAc })[et.dataset.ekTur]?.(); return; }
    const so = e.target.closest("[data-ses-oynat]"); if (so) return sesOynat(so.closest(".wa-ses"));
    if (e.target.closest("[data-ses-iptal]")) { if (sesKayit) sesKayit.kayit.stop(); return; }
    if (e.target.closest("[data-ses-gonder]")) { if (sesKayit) { sesKayit.gonder = true; sesKayit.kayit.stop(); } return; }
    if (e.target.closest("[data-ek-panel]")) { const p = $("#sohbet-ek-panel"); p.hidden = !p.hidden; return; }
    if (!e.target.closest("#sohbet-ek-panel")) { const p = $("#sohbet-ek-panel"); if (p) p.hidden = true; }
    if (e.target.closest("[data-sohbet-ek-kaldir]")) return sohbetEkTemizle();
    if (e.target.closest("[data-ek-onizle]") && sohbetEkUrl) return resimGoster(sohbetEkUrl);
    if (e.target.closest("[data-sohbet-yanit-kapat]")) return sohbetBantKapat();
    const git = e.target.closest("[data-sohbet-git]");
    if (git) {
      const h = document.querySelector(`.sohbet-mesaj[data-mesaj-id="${git.dataset.sohbetGit}"]`);
      if (!h) return mesaj("Bu mesaj artık sohbette yok.");
      h.scrollIntoView({ behavior: "smooth", block: "center" });
      h.classList.remove("parla"); void h.offsetWidth; h.classList.add("parla");
    }
  });
  $("#tgsohbet").addEventListener("change", (e) => {
    if (!e.target.matches("#sohbet-form input[type=file]")) return;
    const f = e.target.files?.[0], k = $("#sohbet-ek");
    $("#sohbet-ek-panel").hidden = true;
    if (!f) return;
    const tur = dosyaTuru(f);
    if (!["gorsel", "pdf", "excel", "video"].includes(tur)) { sohbetEkTemizle(); return alert("Buraya yalnızca fotoğraf, video, PDF ya da Excel gönderebilirsiniz."); }
    if (tur === "video" && f.size > VIDEO_MB_TG * 1048576) { sohbetEkTemizle(); return alert(videoBuyukMesaj(f, VIDEO_MB_TG)); }
    if (sohbetDuzenle) sohbetBantKapat();
    sohbetDosya = f;
    // Gönderilecek dosyanın önizlemesi (2026-12-01, kullanıcı isteği): fotoğraf küçük resim olarak görünür, dokununca büyür
    if (sohbetEkUrl) URL.revokeObjectURL(sohbetEkUrl);
    sohbetEkUrl = URL.createObjectURL(f);
    const sil = `<button type="button" class="wa-ek-kaldir" data-sohbet-ek-kaldir aria-label="Kaldır">✕</button>`;
    k.innerHTML = tur === "video"
      ? `<video class="wa-ek-video" src="${sohbetEkUrl}#t=0.1" muted playsinline preload="metadata"></video>
         <div class="wa-ek-bilgi"><b>🎬 Video</b><small>${(f.size / 1048576).toFixed(1)} MB · İsterseniz altına açıklama yazın, sonra gönder tuşuna basın.</small></div>${sil}`
      : tur === "gorsel"
      ? `<button type="button" class="wa-ek-resim" data-ek-onizle aria-label="Fotoğrafı büyüt"><img src="${sohbetEkUrl}" alt=""></button>
         <div class="wa-ek-bilgi"><b>📷 Fotoğraf</b><small>İsterseniz altına açıklama yazın, sonra gönder tuşuna basın.</small></div>${sil}`
      : `<span class="wa-dosya-ikon ${tur}">${tur === "excel" ? "XLS" : "PDF"}</span>
         <div class="wa-ek-bilgi"><b>${kac(f.name.replace(/\.[^.]+$/, ""))}</b><small>${tur === "excel" ? "Excel tablosu" : "PDF belgesi"} · ${Math.max(1, Math.round(f.size / 1024))} KB</small></div>${sil}`;
    k.hidden = false;
    sohbetDugme();
  });
  // Yazdıkça kutu büyür (en fazla 5 satır)
  $("#tgsohbet").addEventListener("input", (e) => {
    if (!e.target.matches("#sohbet-form textarea")) return;
    const t = e.target; t.style.height = "auto"; t.style.height = Math.min(t.scrollHeight, 150) + "px";
    sohbetDugme();
  });
  $("#tgsohbet").addEventListener("submit", async (e) => {
    if (!e.target.matches("#sohbet-form")) return;
    e.preventDefault();
    const f = e.target, d = f.querySelector(".sohbet-satir .sohbet-gonder"), dosya = sohbetDosya, metin = f.metin.value.trim();
    if (!dosya && !metin && !sohbetDuzenle) return sesBasla();
    // Yalnız yazı: balon hemen görünür (🕓), kutu boşalır; sunucu cevabı arka planda beklenir (2026-12-13)
    if (!dosya && !sohbetDuzenle) {
      const yanit = sohbetYanit, l = $("#sohbet-liste");
      f.metin.value = ""; f.metin.style.height = ""; sohbetBantKapat(); sohbetDugme();
      l.querySelector(":scope > .wa-bilgi")?.remove();
      l.insertAdjacentHTML("beforeend", `<div class="sohbet-mesaj ben ilk bekliyor"><p>${linkliMetin(metin)}<span class="wa-alt">${new Date().toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit" })} 🕓</span></p></div>`);
      const balon = l.lastElementChild; l.scrollTop = l.scrollHeight;
      try { await api("tgsohbet_yaz", { tur: "metin", metin, yanit_id: yanit }); await sohbetYenile(true); }
      catch (err) { balon.classList.add("gitmedi"); balon.querySelector(".wa-alt").textContent = "⚠️ Gitmedi"; if (!f.metin.value) f.metin.value = metin; sohbetDugme(); mesaj(err.message); }
      return;
    }
    d.disabled = true; d.textContent = "…";
    try {
      if (sohbetDuzenle) {
        const m = sohbetVeri?.mesajlar?.find((x) => x.id === sohbetDuzenle);
        if (!metin && m?.tur === "metin") throw new Error("Mesaj boş olamaz. Silmek için mesaja basılı tutup Sil'i seçin.");
        await api("tgsohbet_duzenle", { id: sohbetDuzenle, metin });
      } else {
        const tur = dosya ? dosyaTuru(dosya) : "metin";
        if (tur === "video") d.textContent = "⏳";
        const yol = dosya ? await paylasimDosyaYukle("tgsohbet", dosya) : null;
        await api("tgsohbet_yaz", { tur, metin, yol, yanit_id: sohbetYanit, ...(dosya ? { dosya_adi: dosya.name.replace(/\.(pdf|xlsx|xls|csv)$/i, "") } : {}) });
      }
      f.metin.value = ""; f.metin.style.height = ""; sohbetEkTemizle(); sohbetBantKapat();
      await sohbetYenile(true);
    } catch (err) { mesaj(err.message); }
    d.disabled = false; sohbetDugme();
  });
  // Temsilciler Grubu ekranındaki TG Sohbeti tuşunda okunmamış mesaj sayısı
  async function sohbetSayac() {
    try {
      const { okunmamis } = await api("tgsohbet_sayac");
      const b = document.querySelector("#ana-kutular [data-ac=tgsohbet]"); if (!b) return;
      b.querySelector(".wa-rozet")?.remove();
      if (okunmamis > 0) b.insertAdjacentHTML("beforeend", `<b class="wa-rozet" aria-label="${okunmamis} okunmamış mesaj">${okunmamis > 99 ? "99+" : okunmamis}</b>`);
    } catch {}
  }

  // ---------- TG Toplantıları (Google Meet): YK Başkanı Veri girişi'nden girer; YK, TG ve Denetim Kurulu görür ----------
  // Ana ekrandaki tuşta yaklaşan toplantının günü yazar
  let toplantiVeri = null, toplantiDuzen = null; // null | "yeni" | id
  const tZaman = (z) => new Date(z).toLocaleString("tr-TR", { weekday: "long", day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" });
  const tKisa = (z) => new Date(z).toLocaleString("tr-TR", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  // Toplantı başladıktan sonra 3 saat boyunca "şu an" sayılır
  // "Toplantıyı bitir"e basılan toplantı (YK ve TG, 2026-12-03) saatinden bağımsız olarak geçmişe geçer
  // 2026-12-27 (YK Başkanı isteği): geç katılanlar için "Toplantıya katıl" bağlantısı toplantı günü gece 24:00'e kadar durur;
  // 24:00'te kendiliğinden kalkar. "Toplantıyı bitir"e basılınca hemen kalkar. Geç saatte başlayan toplantıda en az 3 saat durur.
  const tBaglantiSonu = (t) => { const z = new Date(t.zaman).getTime(), g = new Date(z + 3 * 3600e3).toISOString().slice(0, 10);
    return Math.max(Date.parse(g + "T00:00:00+03:00") + 864e5, z + 3 * 3600e3); };
  const tBaglantiAcik = (t) => Date.now() < tBaglantiSonu(t);
  const tDurum = (t) => { if (t.bitti_at) return "gecmis"; const f = new Date(t.zaman).getTime() - Date.now(); return f > 0 ? "yaklasan" : tBaglantiAcik(t) ? "simdi" : "gecmis"; };
  function toplantiRozeti() {
    const yak = (toplantiVeri?.toplantilar || []).filter((t) => tDurum(t) !== "gecmis").sort((a, b) => a.zaman.localeCompare(b.zaman))[0];
    for (const s of document.querySelectorAll(".ak-toplanti small")) { s.textContent = yak ? (tDurum(yak) === "yaklasan" ? tKisa(yak.zaman) : "🔴 Şu an") : ""; s.classList.toggle("toplanti-yazi", !!yak); }
    // YK Başkanı ve YK üyeleri: ana ekrandaki Temsilciler Grubu tuşunda yaklaşan toplantı yazar
    const tgK = $("#ana-kutular [data-ac=tg] small"); if (tgK) { tgK.textContent = yak ? "🎥 " + (tDurum(yak) === "yaklasan" ? tKisa(yak.zaman) : "Toplantı şu an") : "";
      tgK.classList.toggle("toplanti-yazi", !!yak); } // 2026-12-25 (YK Başkanı isteği): toplantı yazısı göze çarpan renkte
  }
  async function toplantiAc() {
    if (!toplantiGorur()) return anaAc();
    if (location.hash !== "#tg-toplanti") history.replaceState(history.state, "", "#tg-toplanti");
    goster("toplanti");
    if (!toplantiVeri) $("#toplanti").innerHTML = `<p class="bos">Yükleniyor…</p>`;
    try { toplantiVeri = gorunum(await api("toplanti_liste")); toplantiCiz(); toplantiRozeti(); }
    catch (e) { $("#toplanti").innerHTML = `<p class="hata">${kac(e.message)}</p>`; }
  }
  const cokSatir = (m) => kac(m || "").replace(/\n/g, "<br>");
  function toplantiFormu(t) {
    const yerel = (z) => { const d = new Date(z); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 16); };
    return `<form class="kart toplanti-form" data-toplanti-form="${t?.id || ""}">
      <h3>${t ? "✏️ Toplantıyı düzenle" : "➕ Yeni toplantı"}</h3>
      <label>Tarih ve saat<input type="datetime-local" name="zaman" required value="${t ? yerel(t.zaman) : ""}"></label>
      <label>Başlık<input name="baslik" maxlength="150" value="${kac(t?.baslik || "Temsilciler Grubu Toplantısı")}"></label>
      <label>Google Meet bağlantısı<input name="meet" inputmode="url" placeholder="https://meet.google.com/abc-defg-hij" value="${kac(t?.meet || TG_MEET)}"></label>
      <p class="ipucu">TG toplantılarının sabit Google Meet bağlantısı kendiliğinden yazılır; değiştirmenize gerek yok.</p>
      <label>Gündem<textarea name="gundem" rows="5" maxlength="4000" placeholder="1. …&#10;2. …">${kac(t?.gundem || "")}</textarea></label>
      <label>Toplantı notu <small>(toplantıdan sonra)</small><textarea name="notlar" rows="6" maxlength="10000" placeholder="Konuşulanlar, alınan kararlar…">${kac(t?.notlar || "")}</textarea></label>
      <div class="toplanti-form-dugmeler"><button type="submit" class="ana-dugme">💾 Kaydet</button><button type="button" class="ikincil" data-toplanti-vazgec>Vazgeç</button></div>
      ${t ? "" : `<p class="ipucu">Kaydedince YK Başkanı, YK üyeleri ve TG üyelerine bildirim gider; toplantıdan 1,5 saat önce ve 20 dakika önce iki kez hatırlatma gider (20 dakika öncekine dokununca Meet açılır).</p>`}
    </form>`;
  }
  // ---------- TG kararları (2026-12-03, kullanıcı isteği): örnek "TG Karar No 16" biçiminde, sol üstte Sporkent logolu Word belgesi.
  // Kararlar YK kararları gibi sesli anlatılır, yapay zeka (Gemini, ücretsiz) karar diline çevirir. İmza tablosunda o günkü TG üyeleri
  // (TG Başkanı, TG üyeleri, YK Başkanı, YK üyeleri; parsel temsilcileri PT) yer alır; liste karar kaydedilince sabitlenir.
  let tgKarar = null;
  const tgHarf = (i) => "abcçdefgğhıijklmnoöprsştuüvyz"[i] || String(i + 1);
  const tgKisiler = (t) => (t.katilimcilar?.length ? t.katilimcilar : toplantiVeri?.katilimcilar) || [];
  const tgKisiAdi = (k) => k.ad + (k.etiket ? ` (${k.etiket})` : "");
  // Kooperatif çalışma yönetmeliği hükmü ve TG Başkanı imza yeri her kararın altında (2026-12-04, kullanıcı isteği)
  const TG_YONETMELIK = "Sporkent Çalışma Yönetmeliği gereğince; “Toplantının elektronik ortamda yapılması halinde tutanak sadece başkan tarafından imzalanarak deftere yapıştırılır. Grup üyeleri ilk fiziki toplantılarında bu tutanağı imzalar.”";
  const tgBaskanAdi = (t) => {
    const b = tgKisiler(t).find((x) => /TG Bşk/.test(x.etiket || ""));
    const ad = (b?.ad || "Ali Özkaya").trim().split(/\s+/);
    return ad.length > 1 ? [...ad.slice(0, -1), ad.at(-1).toLocaleUpperCase("tr-TR")].join(" ") : ad[0];
  };
  const tgUzunTarih = (g) => g ? new Date(g + "T12:00:00").toLocaleDateString("tr-TR", { day: "numeric", month: "long", year: "numeric" }) : "";
  function tgKararGorunum(t) {
    const k = ykParagraflar(t.kararlar), kisi = tgKisiler(t), maz = new Set(t.mazeretli || []);
    return `<div class="yk-karar-belge tg-karar-belge">
      <p class="tg-ust"><span><b>Karar No:</b> ${kac(t.karar_no || "")}</span><span><b>Tarihi:</b> ${kac(tgUzunTarih(t.karar_tarihi))}</span></p>
      ${t.karar_konu ? `<p class="yk-bas"><b>Konusu:</b> ${kac(t.karar_konu)}</p>` : ""}
      <p><b>Tavsiye Kararları:</b> ${kac(t.karar_giris || "")}</p>
      <ol class="tg-maddeler">${k.map((x, i) => `<li><u>${tgHarf(i)}.</u> ${kac(x)}</li>`).join("")}</ol>
      <p class="yk-bas"><b>Toplantıya Katılan Üyeler ve İmzaları:</b></p>
      <ul class="tg-kisiler">${kisi.map((x) => `<li>${kac(tgKisiAdi(x))}${maz.has(x.ad) ? " <i>– Mazeretli</i>" : ""}</li>`).join("")}</ul>
      <div class="tg-baskan-imza"><b>TG Başkanı</b><span>${kac(tgBaskanAdi(t))}</span><small>İmza</small></div>
      <p class="tg-yonetmelik">${kac(TG_YONETMELIK)}</p>
    </div>`;
  }
  const tgBelgeDugmeleri = (t) => `<div class="toplanti-dugmeler"><button type="button" class="kucuk-dugme" data-tg-indir="${t.id}">📄 Word belgesini indir</button></div>`;
  function tgKararFormu(t) {
    const sonNo = Math.max(0, ...(toplantiVeri.toplantilar || []).map((x) => parseInt(x.karar_no, 10)).filter((n) => n > 0));
    const ses = !!(window.SpeechRecognition || window.webkitSpeechRecognition);
    const maz = new Set(t.mazeretli || []);
    return `<form class="kart toplanti-form yk-karar-form" data-tg-karar-form="${t.id}">
      <h3>⚖️ Temsilciler Grubu Kararı</h3>
      <div class="yk-karar-ust"><label>Karar No<input name="karar_no" inputmode="numeric" maxlength="20" value="${kac(t.karar_no || (sonNo ? String(sonNo + 1) : ""))}"></label>
        <label>Tarihi<input type="date" name="karar_tarihi" value="${kac(t.karar_tarihi || ykYerelGun(t.zaman))}"></label></div>
      <div class="yk-ses">
        <b>🎤 Kararları anlatın</b>
        <p class="ipucu">${ses ? "Mikrofon tuşuna basıp alınan tavsiye kararlarını konuşur gibi anlatın; söyledikleriniz aşağıya yazılır. Bitince yeniden basın." : "Klavyenizdeki 🎤 mikrofon tuşuna basıp alınan kararları anlatın; söyledikleriniz aşağıya yazılır."} Sonra <b>✨ Karar diline çevir</b>e basın.</p>
        ${ses ? `<button type="button" class="ana-dugme yk-mikrofon" data-yk-mikrofon>🎤 Konuşmaya başla</button><p class="ipucu yk-ara" data-yk-ara hidden></p>` : ""}
        <textarea name="ham" rows="5" maxlength="20000">${kac(t.ham || "")}</textarea>
        <button type="button" class="ana-dugme yk-cevir" data-tg-cevir>✨ Karar diline çevir</button>
        <p class="ipucu" data-yk-uyari hidden></p>
      </div>
      <label>Konusu<input name="karar_konu" maxlength="500" value="${kac(t.karar_konu || "")}"></label>
      <label>Giriş <small>(Tavsiye Kararları: …)</small><textarea name="karar_giris" rows="3" maxlength="3000">${kac(t.karar_giris || "")}</textarea></label>
      <label>Kararlar <small>(her karar ayrı paragraf, aralarında boş satır; a., b., c. kendiliğinden eklenir)</small><textarea name="kararlar" rows="9" maxlength="20000">${kac(t.kararlar || "")}</textarea></label>
      <fieldset class="tg-katilim"><legend>Katılmayanları işaretleyin <small>(belgede “Mazeretli” yazar)</small></legend>
        ${tgKisiler(t).map((x) => `<label class="tg-kisi"><input type="checkbox" name="mazeretli" value="${kac(x.ad)}" ${maz.has(x.ad) ? "checked" : ""}> ${kac(tgKisiAdi(x))}</label>`).join("")}
      </fieldset>
      <div class="toplanti-form-dugmeler"><button type="submit" class="ana-dugme">💾 Kaydet</button><button type="button" class="ikincil" data-tg-vazgec>Vazgeç</button></div>
    </form>`;
  }
  // Word belgesi: YK karar şablonunun logolu üst bilgisi ve biçemleri kullanılır, gövde örnek TG kararına göre kurulur
  async function tgBelge(t) {
    if (!ykSablon) ykSablon = await (await fetch("yk-karar-sablon.json")).json();
    const yk = ykSablon["word/document.xml"].t, bas = yk.slice(0, yk.indexOf("<w:body>") + 8), son = yk.slice(yk.indexOf("<w:sectPr"));
    const F = `<w:rFonts w:ascii="Times New Roman" w:eastAsia="Times New Roman" w:hAnsi="Times New Roman" w:cs="Times New Roman"/>`;
    const R = (x, o = {}) => `<w:r><w:rPr>${F}${o.b ? "<w:b/><w:bCs/>" : ""}${o.i ? "<w:i/><w:iCs/>" : ""}${o.u ? `<w:u w:val="single"/>` : ""}<w:sz w:val="${o.sz || 24}"/><w:szCs w:val="${o.sz || 24}"/></w:rPr><w:t xml:space="preserve">${xmlKac(x)}</w:t></w:r>`;
    const TAB = `<w:r><w:rPr>${F}<w:sz w:val="24"/></w:rPr><w:tab/></w:r>`;
    const P = (r, o = {}) => `<w:p><w:pPr>${o.keep ? "<w:keepNext/><w:keepLines/>" : ""}${o.tabs || ""}<w:spacing w:after="${o.after || 0}" w:line="240" w:lineRule="auto"/>${o.ind || ""}<w:jc w:val="${o.jc || "both"}"/></w:pPr>${r}</w:p>`;
    const BOS = P("");
    const KB = P("", { keep: true }), SAG = { jc: "center", keep: true, ind: `<w:ind w:left="5600"/>` };
    const kisi = tgKisiler(t), maz = new Set(t.mazeretli || []), yari = Math.ceil(kisi.length / 2);
    const G = [3000, 1819, 3000, 1819], gri = `<w:shd w:val="clear" w:color="auto" w:fill="BFBFBF"/>`;
    const H = (x, w, sh = "") => `<w:tc><w:tcPr><w:tcW w:w="${w}" w:type="dxa"/>${sh}<w:vAlign w:val="center"/></w:tcPr>${P(R(x), { jc: "left" })}</w:tc>`;
    const kenar = ["top", "left", "bottom", "right", "insideH", "insideV"].map((k) => `<w:${k} w:val="single" w:sz="4" w:space="0" w:color="000000"/>`).join("");
    let satirlar = `<w:tr><w:trPr><w:cantSplit/><w:tblHeader/></w:trPr>${["Adı Soyadı", "İmzası", "Adı Soyadı", "İmzası"].map((x, i) => H(x, G[i], gri)).join("")}</w:tr>`;
    for (let i = 0; i < yari; i++) {
      const a = kisi[i], b = kisi[i + yari];
      satirlar += `<w:tr><w:trPr><w:cantSplit/><w:trHeight w:val="620"/></w:trPr>${H(a ? tgKisiAdi(a) : "", G[0])}${H(a && maz.has(a.ad) ? "Mazeretli" : "", G[1])}${H(b ? tgKisiAdi(b) : "", G[2])}${H(b && maz.has(b.ad) ? "Mazeretli" : "", G[3])}</w:tr>`;
    }
    const tablo = `<w:tbl><w:tblPr><w:tblW w:w="9638" w:type="dxa"/><w:tblBorders>${kenar}</w:tblBorders><w:tblLayout w:type="fixed"/><w:tblCellMar><w:left w:w="80" w:type="dxa"/><w:right w:w="80" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>${G.map((w) => `<w:gridCol w:w="${w}"/>`).join("")}</w:tblGrid>${satirlar}</w:tbl>`;
    const maddeler = ykParagraflar(t.kararlar).map((x, i) => P(R(tgHarf(i) + ".", { u: true }) + TAB + R(x), { after: 200, ind: `<w:ind w:left="720" w:hanging="360"/>` })).join("");
    const govde = BOS + BOS
      + P(R("Karar No: ", { b: true }) + R(t.karar_no || "") + TAB + R("Tarihi: ", { b: true }) + R(tgUzunTarih(t.karar_tarihi)), { tabs: `<w:tabs><w:tab w:val="left" w:pos="6000"/></w:tabs>`, jc: "left" })
      + BOS + (t.karar_konu ? P(R("Konusu: ", { b: true }) + R(t.karar_konu), { jc: "left" }) + BOS : "")
      + P(R("Tavsiye Kararları: ", { b: true }) + R(t.karar_giris || ""), { after: 200 }) + maddeler
      // İmza tablosu kararların altında (2026-12-03, kullanıcı isteği): kararlar sonradan ıslak imzayla imzalanır
      + BOS + P(R("Toplantıya Katılan Üyeler ve İmzaları:", { b: true }), { jc: "left", after: 80 }) + tablo
      // TG Başkanı imza yeri ve yönetmelik hükmü (2026-12-04, kullanıcı isteği)
      + KB + P(R("TG Başkanı", { b: true }), SAG) + P(R(tgBaskanAdi(t)), SAG)
      + KB + KB + P(R("İmza", { sz: 20 }), { ...SAG, keep: false })
      + BOS + P(R(TG_YONETMELIK, { i: true, sz: 16 }), { jc: "both" });
    const d = bas + govde + son;
    const enc = new TextEncoder();
    // Logo sağ üstte, YK kararındaki gibi (2026-12-03, kullanıcı isteği)
    const dosyalar = Object.entries(ykSablon).map(([ad, x]) => [ad, ad === "word/document.xml" ? enc.encode(d) : x.t !== undefined ? enc.encode(x.t) : Uint8Array.from(atob(x.b), (c) => c.charCodeAt(0))]);
    dosyalar.sort((x, y) => (x[0] === "[Content_Types].xml" ? -1 : y[0] === "[Content_Types].xml" ? 1 : 0));
    const ad = `TG Karar No ${String(t.karar_no || "").replace(/[^\w-]/g, "") || "taslak"} - ${ykTarih(t.karar_tarihi).replace(/\//g, ".")}.docx`.replace(" - .docx", ".docx");
    return new File([zipYap(dosyalar)], ad, { type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" });
  }
  // ---------- Önceki TG kararları (2026-12-03, kullanıcı isteği): eski kararlar PDF ya da Word olarak yüklenir;
  // YK Başkanı ve TG Başkanı yükler/siler, TG Toplantıları'nı gören herkes açar ----------
  let tgArsivForm = false;
  function tgArsivBolumu(v) {
    const l = v.arsiv || [];
    return `<h3 class="toplanti-baslik">📁 Önceki TG kararları</h3>
      ${v.ekleyebilir && !tgArsivForm ? `<button type="button" class="ana-dugme" data-tg-arsiv-yeni>📤 Önceki kararı yükle (PDF / Word)</button>` : ""}
      ${v.ekleyebilir && tgArsivForm ? `<form class="kart toplanti-form" data-tg-arsiv-form>
        <h3>📤 Önceki TG kararını yükle</h3>
        <label>Dosya <small>(PDF ya da Word)</small><input type="file" name="dosya" required accept="application/pdf,.pdf,.doc,.docx,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document"></label>
        <label>Başlık<input name="baslik" maxlength="200" placeholder="Ör. Resmi WhatsApp gruplarının kuralları"></label>
        <div class="yk-karar-ust"><label>Karar No<input name="karar_no" inputmode="numeric" maxlength="20"></label><label>Tarihi<input type="date" name="tarih"></label></div>
        <p class="ipucu">Başlığı boş bırakırsanız dosyanın adı yazılır.</p>
        <div class="toplanti-form-dugmeler"><button type="submit" class="ana-dugme">📤 Yükle</button><button type="button" class="ikincil" data-tg-arsiv-vazgec>Vazgeç</button></div>
      </form>` : ""}
      ${l.length ? l.map((x) => `<div class="kart tg-arsiv">
        <a class="wa-dosya" href="${kac(x.url || "#")}" target="_blank" rel="noopener"${x.tur === "pdf" ? " data-pdf" : ""}>
          <span class="wa-dosya-ikon ${x.tur}">${x.tur === "word" ? "DOC" : "PDF"}</span>
          <span class="wa-dosya-ad">${kac(x.baslik)}<small>${[x.karar_no ? "Karar No " + kac(x.karar_no) : "", x.tarih ? kac(tgUzunTarih(x.tarih)) : ""].filter(Boolean).join(" · ")}</small></span></a>
        ${v.ekleyebilir ? `<button type="button" class="kucuk-dugme tehlike" data-tg-arsiv-sil="${x.id}" aria-label="Sil">🗑</button>` : ""}
      </div>`).join("") : `<p class="bos">Henüz yüklenmiş eski karar yok.</p>`}`;
  }
  function toplantiKarti(t, ac) {
    const d = tDurum(t), duz = toplantiVeri.ekleyebilir;
    return `<details class="kart toplanti-kart toplanti-${d}" ${ac ? "open" : ""}>
      <summary><span class="toplanti-tarih">${d === "simdi" ? "🔴 Şu an · " : ""}${kac(tZaman(t.zaman))}</span><b>${kac(t.baslik)}</b>${t.kararlar ? `<small>⚖️ Karar${t.karar_no ? " No " + kac(t.karar_no) : ""}</small>` : d === "gecmis" && t.notlar ? `<small>📝 Not var</small>` : ""}</summary>
      ${d !== "gecmis" ? `<a class="ana-dugme toplanti-katil" href="${kac(t.meet || TG_MEET)}" target="_blank" rel="noopener">🎥 Toplantıya katıl</a>` : ""}
      <div class="toplanti-bolum"><b>📋 Gündem</b><p>${t.gundem ? cokSatir(t.gundem) : `<span class="ipucu">Gündem yazılmadı.</span>`}</p></div>
      ${t.notlar || d === "gecmis" ? `<div class="toplanti-bolum not"><b>📝 Toplantı notu</b><p>${t.notlar ? cokSatir(t.notlar) : `<span class="ipucu">Not yazılmadı.</span>`}</p></div>` : ""}
      ${t.kararlar ? `<div class="toplanti-bolum"><b>⚖️ TG Kararı${t.karar_no ? " No " + kac(t.karar_no) : ""}</b>${tgKararGorunum(t)}${tgBelgeDugmeleri(t)}</div>` : ""}
      ${duz && d !== "gecmis" ? `<button type="button" class="ana-dugme yk-bitir" data-tg-bitir="${t.id}">🏁 Toplantıyı bitir</button>
        <p class="ipucu">Toplantı bitince basın: toplantı geçmiş toplantılara geçer ve alınan kararları yazma ekranı açılır.</p>` : ""}
      ${duz ? `<div class="toplanti-dugmeler">${d === "gecmis" ? `<button type="button" class="kucuk-dugme" data-tg-karar="${t.id}">⚖️ ${t.kararlar ? "Kararı düzenle" : "Kararları gir"}</button>` : ""}<button type="button" class="kucuk-dugme" data-toplanti-duzenle="${t.id}">✏️ ${d === "gecmis" && !t.notlar ? "Not ekle / düzenle" : "Düzenle"}</button><button type="button" class="kucuk-dugme tehlike" data-toplanti-sil="${t.id}">🗑 Sil</button></div>` : ""}
    </details>`;
  }
  function toplantiCiz() {
    const v = toplantiVeri; if (!v) return;
    const liste = v.toplantilar || [];
    const gelen = liste.filter((t) => tDurum(t) !== "gecmis").sort((a, b) => a.zaman.localeCompare(b.zaman));
    const gecmis = liste.filter((t) => tDurum(t) === "gecmis");
    const form = v.ekleyebilir && toplantiDuzen ? toplantiFormu(toplantiDuzen === "yeni" ? null : liste.find((t) => t.id === toplantiDuzen))
      : v.ekleyebilir && tgKarar && liste.some((t) => t.id === tgKarar) ? tgKararFormu(liste.find((t) => t.id === tgKarar)) : "";
    const formMu = (t) => toplantiDuzen === t.id || (!toplantiDuzen && tgKarar === t.id);
    $("#toplanti").innerHTML = `
      <p class="modul-alt">Temsilciler Grubu'nun Google Meet toplantıları: gündem, katılma bağlantısı ve toplantı notları. YK Başkanı ve YK üyeleri de katılır.</p>
      ${v.ekleyebilir && !toplantiDuzen ? `<button type="button" class="ana-dugme" data-toplanti-yeni>➕ Yeni toplantı ekle</button>` : ""}
      ${toplantiDuzen === "yeni" ? form : ""}
      <h3 class="toplanti-baslik">Yaklaşan toplantı${gelen.length > 1 ? "lar" : ""}</h3>
      ${gelen.length ? gelen.map((t, i) => formMu(t) ? form : toplantiKarti(t, i === 0)).join("") : `<p class="bos">Planlanmış toplantı yok.</p>`}
      <h3 class="toplanti-baslik">Geçmiş toplantılar</h3>
      ${gecmis.length ? gecmis.map((t) => formMu(t) ? form : toplantiKarti(t, false)).join("") : `<p class="bos">Henüz geçmiş toplantı yok.</p>`}
      ${tgArsivBolumu(v)}`;
    if (toplantiDuzen || tgKarar) setTimeout(() => $("#toplanti [data-toplanti-form], #toplanti [data-tg-karar-form]")?.scrollIntoView({ behavior: "smooth", block: "start" }), 50);
  }
  // Programın tamamında WhatsApp bağlantısına dokununca Android'de WhatsApp Business değil bireysel WhatsApp açılır (2026-12-03, kullanıcı isteği)
  document.addEventListener("click", (e) => {
    const a = e.target.closest?.("a[href]"); if (!a) return;
    const h = a.getAttribute("href"), y = waBireysel(h);
    if (y !== h) { e.preventDefault(); location.href = y; }
  }, true);
  $("#toplanti").addEventListener("click", async (e) => {
    if (e.target.closest("[data-toplanti-yeni]")) { toplantiDuzen = "yeni"; tgKarar = null; return toplantiCiz(); }
    if (e.target.closest("[data-tg-arsiv-yeni]")) { tgArsivForm = true; toplantiCiz(); return setTimeout(() => $("#toplanti [data-tg-arsiv-form]")?.scrollIntoView({ behavior: "smooth", block: "center" }), 50); }
    if (e.target.closest("[data-tg-arsiv-vazgec]")) { tgArsivForm = false; return toplantiCiz(); }
    const as = e.target.closest("[data-tg-arsiv-sil]");
    if (as) {
      const x = (toplantiVeri.arsiv || []).find((y) => y.id === Number(as.dataset.tgArsivSil));
      if (!confirm(`“${x?.baslik || "Bu karar"}” silinsin mi? Dosya da silinir.`)) return;
      as.disabled = true;
      try { await api("tg_karar_belge_sil", { id: Number(as.dataset.tgArsivSil) }); mesaj("Karar silindi."); await toplantiAc(); }
      catch (err) { mesaj(err.message); as.disabled = false; }
      return;
    }
    if (e.target.closest("[data-toplanti-vazgec], [data-tg-vazgec]")) { ykSesDurdur(); toplantiDuzen = null; tgKarar = null; return toplantiCiz(); }
    const tb = e.target.closest("[data-tg-bitir]");
    if (tb) {
      if (!confirm("Toplantı bitti mi? Toplantı geçmiş toplantılara geçecek ve alınan kararları yazma ekranı açılacak.")) return;
      tb.disabled = true;
      try { await api("toplanti_bitir", { id: Number(tb.dataset.tgBitir) }); tgKarar = Number(tb.dataset.tgBitir); toplantiDuzen = null; await toplantiAc(); mesaj("Toplantı bitti. Alınan kararları yazın."); }
      catch (err) { mesaj(err.message); tb.disabled = false; }
      return;
    }
    const tk = e.target.closest("[data-tg-karar]"); if (tk) { ykSesDurdur(); tgKarar = Number(tk.dataset.tgKarar); toplantiDuzen = null; return toplantiCiz(); }
    const ind = e.target.closest("[data-tg-indir]");
    if (ind) {
      try {
        const dosya = await tgBelge(toplantiVeri.toplantilar.find((x) => x.id === Number(ind.dataset.tgIndir)));
        const a = document.createElement("a"); a.href = URL.createObjectURL(dosya); a.download = dosya.name; document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 60000);
      } catch { mesaj("Belge hazırlanamadı, tekrar deneyin."); }
      return;
    }
    const mk = e.target.closest("[data-yk-mikrofon]");
    if (mk) { if (ykDinliyor) { ykSesDurdur(); mk.textContent = "🎤 Konuşmaya başla"; mk.classList.remove("dinliyor"); mk.closest("form").querySelector("[data-yk-ara]").hidden = true; } else ykSesBaslat(mk.closest("form")); return; }
    const cv = e.target.closest("[data-tg-cevir]");
    if (cv) {
      const f = cv.closest("form"); ykSesDurdur();
      const mt = f.querySelector("[data-yk-mikrofon]"); if (mt) { mt.textContent = "🎤 Konuşmaya başla"; mt.classList.remove("dinliyor"); }
      if (!f.ham.value.trim()) return mesaj("Önce kararları anlatın ya da yazın.");
      if (f.kararlar.value.trim() && !confirm("Karar metni yeniden yazılsın mı? Şu anki karar metni değişir.")) return;
      const t = toplantiVeri.toplantilar.find((x) => x.id === Number(f.dataset.tgKararForm));
      cv.disabled = true; cv.textContent = "✨ Hazırlanıyor…";
      try {
        const r = await api("tg_karar_duzenle", { ham: f.ham.value, gundem: t?.gundem || "" });
        f.kararlar.value = r.kararlar.join("\n\n");
        if (r.konu) f.karar_konu.value = r.konu;
        if (r.giris) f.karar_giris.value = r.giris;
        const u = f.querySelector("[data-yk-uyari]"); u.textContent = r.uyari ? "⚠️ " + r.uyari : ""; u.hidden = !r.uyari;
        mesaj("Karar metni hazırlandı. Okuyup gerekirse düzeltin, sonra kaydedin.");
        f.karar_konu.scrollIntoView({ behavior: "smooth", block: "start" });
      } catch (err) {
        if (/kurulmadı|kota|yanıt vermedi/i.test(err.message || "")) {
          f.kararlar.value = f.ham.value.trim().split(/\n\s*\n/).map((p) => { const x = p.replace(/\s+/g, " ").trim(); return x.charAt(0).toLocaleUpperCase("tr-TR") + x.slice(1); }).join("\n\n");
          mesaj("Yapay zeka şu an kullanılamıyor; anlattıklarınız karar metnine olduğu gibi aktarıldı. Düzenleyip kaydedebilirsiniz.");
        } else mesaj(err.message);
      }
      cv.disabled = false; cv.textContent = "✨ Karar diline çevir";
      return;
    }
    const dz = e.target.closest("[data-toplanti-duzenle]");
    if (dz) { toplantiDuzen = Number(dz.dataset.toplantiDuzenle); return toplantiCiz(); }
    const s = e.target.closest("[data-toplanti-sil]"); if (!s) return;
    const t = toplantiVeri.toplantilar.find((x) => x.id === Number(s.dataset.toplantiSil));
    if (!confirm(`“${t?.baslik || "Bu toplantı"}” (${t ? tKisa(t.zaman) : ""}) silinsin mi? Gündemi ve notu da silinir.`)) return;
    s.disabled = true;
    try { await api("toplanti_sil", { id: t.id }); mesaj("Toplantı silindi."); await toplantiAc(); }
    catch (err) { mesaj(err.message); s.disabled = false; }
  });
  $("#toplanti").addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = e.target, d = f.querySelector("button[type=submit]");
    if (f.hasAttribute("data-tg-arsiv-form")) {
      const dosya = f.dosya.files?.[0]; if (!dosya) return mesaj("PDF ya da Word dosyasını seçin.");
      const uzanti = (dosya.name.split(".").pop() || "").toLowerCase();
      if (!["pdf", "doc", "docx"].includes(uzanti)) return mesaj("Yalnızca PDF ya da Word (doc, docx) dosyası yüklenebilir.");
      if (dosya.size > 50 * 1048576) return mesaj("Dosya çok büyük (en fazla 50 MB).");
      d.disabled = true; d.textContent = "Yükleniyor…";
      try {
        const tip = { pdf: "application/pdf", doc: "application/msword", docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" }[uzanti];
        const { yol, adres } = await api("yukleme_adresi", { tur: "tgkarar", uzanti });
        const r = await fetch(adres, { method: "PUT", headers: { "Content-Type": tip, "x-upsert": "false" }, body: dosya });
        if (!r.ok) throw new Error("Dosya yüklenemedi, tekrar deneyin.");
        const ad = dosya.name.replace(/\.[^.]+$/, "");
        await api("tg_karar_belge_ekle", { yol, baslik: f.baslik.value.trim() || ad, karar_no: f.karar_no.value.trim(), tarih: f.tarih.value, dosya_adi: ad });
        mesaj("Karar yüklendi.");
        tgArsivForm = false; await toplantiAc();
      } catch (err) { mesaj(err.message); d.disabled = false; d.textContent = "📤 Yükle"; }
      return;
    }
    if (f.dataset.tgKararForm) {
      ykSesDurdur();
      if (!f.kararlar.value.trim()) return mesaj("Karar metni boş. Kararları anlatıp ✨ Karar diline çevir'e basın ya da yazın.");
      d.disabled = true; d.textContent = "Kaydediliyor…";
      try {
        await api("tg_karar_kaydet", { id: Number(f.dataset.tgKararForm), karar_no: f.karar_no.value.trim(), karar_tarihi: f.karar_tarihi.value,
          karar_konu: f.karar_konu.value, karar_giris: f.karar_giris.value, kararlar: f.kararlar.value, ham: f.ham.value,
          mazeretli: [...f.querySelectorAll("[name=mazeretli]:checked")].map((x) => x.value) });
        mesaj("TG kararı kaydedildi. Word belgesini kartın içinden indirebilirsiniz.");
        tgKarar = null; await toplantiAc();
      } catch (err) { mesaj(err.message); d.disabled = false; d.textContent = "💾 Kaydet"; }
      return;
    }
    if (!f.zaman.value) return mesaj("Toplantının tarihini ve saatini seçin.");
    ykSesDurdur();
    d.disabled = true; d.textContent = "Kaydediliyor…";
    try {
      const r = await api("toplanti_kaydet", { id: f.dataset.toplantiForm ? Number(f.dataset.toplantiForm) : undefined, zaman: new Date(f.zaman.value).toISOString(),
        baslik: f.baslik.value, meet: f.meet.value.trim(), gundem: f.gundem.value, notlar: f.notlar.value });
      mesaj(r.bildirildi ? "Toplantı kaydedildi. YK üyelerine ve TG üyelerine bildirildi." : "Kaydedildi.");
      toplantiDuzen = null; await toplantiAc();
    } catch (err) { mesaj(err.message); d.disabled = false; d.textContent = "💾 Kaydet"; }
  });

  // ---------- YK karar belgesi ortak araçları (YK Toplantıları bölümü 2026-12-22 YK Başkanı isteğiyle kaldırıldı; TG kararları bunları kullanır) ----------
  const ykParagraflar = (m) => String(m || "").split(/\n\s*\n/).map((x) => x.replace(/\s*\n\s*/g, " ").trim()).filter(Boolean);
  const ykTarih = (t) => t ? t.split("-").reverse().join("/") : "";
  const ykYerelGun = (z) => { const d = new Date(z); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10); };
  // Telefonda hem WhatsApp hem WhatsApp Business varsa Android sormadan Business'ı açabiliyor (2026-12-03):
  // Android'de bağlantı doğrudan bireysel WhatsApp'a (com.whatsapp) gönderilir; yüklü değilse normal bağlantı açılır.
  // 2026-12-03: programın tamamındaki WhatsApp bağlantıları (wa.me, api.whatsapp.com, chat.whatsapp.com) için de geçerli
  function waBireysel(u) {
    if (!/android/i.test(navigator.userAgent || "") || !/^https:\/\/(wa\.me|api\.whatsapp\.com|chat\.whatsapp\.com)\//.test(u || "")) return u;
    return `intent://${u.replace(/^https:\/\//, "")}#Intent;scheme=https;package=com.whatsapp;S.browser_fallback_url=${encodeURIComponent(u)};end`;
  }
  // Sesli anlatım: tarayıcının konuşma tanıma özelliği (ücretsiz); konuşma durunca kendiliğinden yeniden başlar
  let ykTanima = null, ykDinliyor = false;
  function ykSesDurdur() { ykDinliyor = false; try { ykTanima?.stop(); } catch {} ykTanima = null; }
  function ykSesBaslat(f) {
    const T = window.SpeechRecognition || window.webkitSpeechRecognition; if (!T) return;
    const tus = f.querySelector("[data-yk-mikrofon]"), ara = f.querySelector("[data-yk-ara]"), alan = f.ham;
    const durum = () => { tus.textContent = ykDinliyor ? "⏹ Konuşmayı bitir" : "🎤 Konuşmaya başla"; tus.classList.toggle("dinliyor", ykDinliyor); if (!ykDinliyor) ara.hidden = true; };
    ykDinliyor = true; durum();
    const bas = () => {
      const r = new T(); ykTanima = r; r.lang = "tr-TR"; r.continuous = true; r.interimResults = true;
      r.onresult = (e) => {
        let gecici = "";
        for (let i = e.resultIndex; i < e.results.length; i++) {
          const m = e.results[i][0].transcript.trim(); if (!m) continue;
          if (e.results[i].isFinal) alan.value = (alan.value.trim() ? alan.value.trim() + " " : "") + m; else gecici += m + " ";
        }
        ara.textContent = gecici ? "… " + gecici : ""; ara.hidden = !gecici;
      };
      r.onerror = (e) => { if (["not-allowed", "service-not-allowed"].includes(e.error)) { ykDinliyor = false; durum(); mesaj("Mikrofon izni verilmedi. Klavyedeki 🎤 tuşuyla da anlatabilirsiniz."); } };
      r.onend = () => { if (ykDinliyor && ykTanima === r) bas(); else durum(); };
      try { r.start(); } catch { ykDinliyor = false; durum(); }
    };
    bas();
  }
  // ---- Word belgesi: şablon (yk-karar-sablon.json) doldurulur, tarayıcıda sıkıştırmasız zip olarak paketlenir ----
  let ykSablon = null;
  const xmlKac = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  const crc32 = (b) => { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  function zipYap(dosyalar) {
    const parcalar = [], merkez = []; let konum = 0; const enc = new TextEncoder();
    for (const [ad, veri] of dosyalar) {
      const a = enc.encode(ad), c = crc32(veri), y = new DataView(new ArrayBuffer(30));
      y.setUint32(0, 0x04034b50, true); y.setUint16(4, 20, true); y.setUint16(8, 0, true); y.setUint16(12, 0x21, true);
      y.setUint32(14, c, true); y.setUint32(18, veri.length, true); y.setUint32(22, veri.length, true); y.setUint16(26, a.length, true);
      parcalar.push(new Uint8Array(y.buffer), a, veri);
      const m = new DataView(new ArrayBuffer(46));
      m.setUint32(0, 0x02014b50, true); m.setUint16(4, 20, true); m.setUint16(6, 20, true); m.setUint16(14, 0x21, true);
      m.setUint32(16, c, true); m.setUint32(20, veri.length, true); m.setUint32(24, veri.length, true); m.setUint16(28, a.length, true); m.setUint32(42, konum, true);
      merkez.push(new Uint8Array(m.buffer), a);
      konum += 30 + a.length + veri.length;
    }
    const boy = merkez.reduce((s, x) => s + x.length, 0), son = new DataView(new ArrayBuffer(22));
    son.setUint32(0, 0x06054b50, true); son.setUint16(8, dosyalar.length, true); son.setUint16(10, dosyalar.length, true); son.setUint32(12, boy, true); son.setUint32(16, konum, true);
    return new Blob([...parcalar, ...merkez, new Uint8Array(son.buffer)], { type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" });
  }

  // ---------- Muhasebe İş Takibi (2026-12-01, kullanıcı isteği) ----------
  // İçinde iki tuş: 💳 Ödeme ve Beyan Takvimi, 📋 Muhasebe Rutin İşler. Muhasebe "yapıldı" diye işaretler; YK Başkanı ve YK üyeleri izler.
  // Ödemelerin son gününden 1 gün önce sabah 09.00'da hatırlatma gider (sunucuda).
  // YK Başkanı Ayarlar ve Veri Girişi'nden açınca kalemleri ekler, değiştirir, siler.
  let misAy = null, misVeri = null, misSekme = null, misDuzen = null; // misSekme: null (menü) | "odeme" | "rutin"; misDuzen: null | "yeni" | kod
  const MIS_ADRES = { null: "#muhasebe-rutin", odeme: "#muhasebe-rutin", rutin: "#muhasebe-rutin" };
  const misAyAdi = (ay) => { const [y, m] = ay.split("-").map(Number); return `${AYLAR[m - 1]} ${y}`; };
  const misAyKaydir = (ay, n) => { const [y, m] = ay.split("-").map(Number); const d = new Date(Date.UTC(y, m - 1 + n, 1)); return d.toISOString().slice(0, 7); };
  // Kalemin bugünden sonraki ilk son günü ("YYYY-AA-GG"); yalnız bir yıla ait ve o yıl geçmişse null
  function misSiradaki(x, bugun) {
    let [y, m] = bugun.split("-").map(Number);
    for (let n = 0; n < 60; n++, m++) {
      if (m > 12) { m = 1; y++; }
      if (x.yil && y > x.yil) return null;
      if ((x.yil && y !== x.yil) || (x.aylar?.length && !x.aylar.includes(m))) continue;
      const son = new Date(Date.UTC(y, m, 0)).getUTCDate(), g = x.ayin_sonu || !x.gun ? son : Math.min(x.gun, son);
      const t = `${y}-${String(m).padStart(2, "0")}-${String(g).padStart(2, "0")}`;
      if (t >= bugun) return t;
    }
    return null;
  }
  const misGun = (t) => new Date(t + "T12:00:00Z").toLocaleDateString("tr-TR", { day: "numeric", month: "long", weekday: "long", timeZone: "UTC" });
  const MIS_GOREN = ["baskan", "yonetim", "mudur", "muhasebe"];
  async function misTakipAc(ay, sekme) {
    if (!MIS_GOREN.includes(oturum?.rol)) return anaAc();
    if (ay) misAy = ay;
    if (sekme !== undefined && sekme !== misSekme) { misSekme = sekme; misDuzen = null; }
    const adres = MIS_ADRES[misSekme];
    if (location.hash !== adres) history.replaceState(history.state, "", adres);
    goster("mistakip");
    if (!misVeri) $("#mistakip").innerHTML = `<p class="bos">Yükleniyor…</p>`;
    try { misVeri = await api("mis_takip", misAy ? { ay: misAy } : {}); misAy = misVeri.ay; if (Array.isArray(misVeri.geciken)) misGecikenIsle(misVeri.geciken); misCiz(); }
    catch (e) { $("#mistakip").innerHTML = `<p class="hata">${kac(e.message)}</p>`; }
  }
  const misAylarYaz = (aylar) => !aylar?.length ? "Her ay" : aylar.map((a) => AYLAR[a - 1]).join(", ");
  // Muhasebe Rutin İşler (2026-12-09, kullanıcı isteği): ödeme/beyan takvimi ve rutin işler tek listede, son güne göre sıralı;
  // tarihi seçilmemiş işler en altta. YK Başkanı 📅 ile tarih seçer, × ile siler, en alttan yeni iş ekler.
  // "Yapıldı"yı yalnız muhasebe ve müdür işaretler. Son günden 1 gün önce sabah 09.00'da hatırlatma gider (sunucuda).
  function misCiz() {
    const v = misVeri, buAy = v.bugun.slice(0, 7), k = $("#mistakip"), duzen = v.duzenler;
    // Geçen aydan yapılmadan kalan işler en üstte görünür: tuşu yakan her iş listede de olsun (2026-12-15)
    const devreden = v.ay === buAy ? (v.geciken || []).filter((x) => x.son_gun.slice(0, 7) < buAy).map((x) => ({ ...x, ay: x.anahtar })) : [];
    const tarihli = [...devreden, ...(v.tum_odemeler ? misBirlesik(v, v.odemeler) : v.odemeler.map((x) => ({ ...x, ay: x.anahtar || v.ay })))];
    const tarihsiz = v.rutin.map((x) => ({ kod: x.kod, ad: x.metin, ay: v.ay, yapildi_at: x.yapildi_at, yapan: x.yapan, tarihsiz: true }));
    const buAyki = [...v.odemeler, ...v.rutin], yapilan = buAyki.filter((x) => x.yapildi_at).length;
    const durum = (x) => {
      if (x.yapildi_at) return `<span class="mis-durum tamam">✅ Yapıldı · ${kac(x.yapan || "")} · ${tarihSaat(x.yapildi_at)}</span>`;
      if (x.tarihsiz) return v.ay < buAy ? `<span class="mis-durum gecikti">⚠ Yapıldı işaretlenmedi</span>` : `<span class="mis-durum bekliyor">⏳ Henüz yapılmadı</span>`;
      if (!x.son_gun) return `<span class="mis-durum gecikti">⚠ Tarihi geçti, yeni tarih seçilmeli</span>`;
      if (x.son_gun < v.bugun) return `<span class="mis-durum gecikti">⚠ Son gün geçti, yapıldı işaretlenmedi</span>`;
      if (x.son_gun === v.bugun) { const s = x.saat || "10:00", su = new Date(Date.now() + 3 * 3600e3).toISOString().slice(11, 16);
        return su >= s ? `<span class="mis-durum gecikti">⚠ Saat ${kac(s)} geçti, yapıldı işaretlenmedi</span>` : `<span class="mis-durum bugun">⏰ Bugün saat ${kac(s)}'e kadar</span>`; }
      return `<span class="mis-durum bekliyor">⏳ Henüz yapılmadı</span>`;
    };
    const tus = (x) => !x.tarihsiz && !x.son_gun ? `<span class="mis-tik salt" aria-hidden="true"></span>`
      : v.isaretler ? `<button type="button" class="mis-tik${x.yapildi_at ? " dolu" : ""}" data-mis="${x.kod}" data-ay="${x.ay}" data-yapildi="${x.yapildi_at ? 0 : 1}" aria-label="${x.yapildi_at ? "Yapılmadı yap" : "Yapıldı işaretle"}">${x.yapildi_at ? "✓" : ""}</button>`
      : `<span class="mis-tik salt${x.yapildi_at ? " dolu" : ""}" aria-hidden="true">${x.yapildi_at ? "✓" : ""}</span>`;
    const tarihYaz = (x) => x.tarihsiz ? `<span class="mis-tarihsiz">📅 Tarih seçilmedi</span>`
      : `Son gün: <b>${x.son_gun ? (x.son_gun.slice(0, 4) !== v.ay.slice(0, 4) ? new Date(x.son_gun + "T12:00:00Z").toLocaleDateString("tr-TR", { day: "numeric", month: "long", year: "numeric", weekday: "long", timeZone: "UTC" }) : misGun(x.son_gun)) : "—"}</b>${x.son_gun ? ` · saat ${kac(x.saat || "10:00")}'e kadar` : ""} · ${kac(x.periyot || "Her ay")}${x.onceden > 1 ? ` · ${x.onceden} gün önce hatırlatılır` : ""}`;
    const gecikmis = (x) => !x.yapildi_at && misGeciken.some((g) => g.kod === x.kod && g.anahtar === x.ay);
    const satir = (x) => duzen && misDuzen === x.kod + "|" + x.ay ? misFormHtml(x.kod) : `<div class="mis-satir${x.yapildi_at ? " yapildi" : ""}${gecikmis(x) ? " gecikti" : ""}" data-v="${kac(x.kod)}">
        ${tus(x)}
        <div class="mis-yazi"><b>${kac(x.ad)}</b><small>${tarihYaz(x)}</small>${durum(x)}</div>
        ${duzen ? `<button type="button" class="mis-duzenle" data-mis-duzenle="${x.kod}|${x.ay}" aria-label="Değiştir" title="Değiştir">✏️</button>
          <label class="mis-takvim" title="Tarih seç">📅<input type="date" data-mis-tarih="${x.kod}" value="${x.son_gun || ""}" aria-label="Yapılacağı tarih"></label>
          <button type="button" class="mis-sil" data-mis-sil="${x.kod}" aria-label="Sil">×</button>` : ""}
      </div>`;
    // Yapılan işler alta iner; yapılmayanlar üstte kalır, ikisi de kendi içinde tarih sırasında (2026-12-30, YK Başkanı isteği)
    const sirali = [...tarihli, ...tarihsiz].sort((a, b) => !!a.yapildi_at - !!b.yapildi_at);
    k.innerHTML = `<h2 class="mis-sayfa-baslik">📋 Muhasebe Rutin İşler</h2>
      <div class="mis-ay">
        <button type="button" class="ikincil" data-mis-ay="-1" aria-label="Önceki ay">‹</button>
        <b>${misAyAdi(v.ay)}</b>
        <button type="button" class="ikincil" data-mis-ay="1" aria-label="Sonraki ay" ${v.ay >= misAyKaydir(buAy, 12) ? "disabled" : ""}>›</button>
      </div>
      <p class="mis-ozet">📋 ${misAyAdi(v.ay)}: <b>${buAyki.length} iş var, ${yapilan} tanesi yapıldı</b></p>
      ${tarihli.length + tarihsiz.length ? sirali.map(satir).join("") : `<p class="bos">Bu ay iş yok.</p>`}
      ${duzen ? misFormHtml(null) : ""}`;
  }
  // Yeni iş ve düzenleme formu (2026-12-13: ✏️ ile mevcut iş değiştirilir; "Her hafta" seçeneği eklendi)
  const MIS_GUNLER = ["Pazartesi", "Salı", "Çarşamba", "Perşembe", "Cuma", "Cumartesi", "Pazar"];
  function misFormHtml(kod) {
    const k = kod ? misVeri.kalem_bilgi?.[kod] || {} : {}, bugun = misVeri.bugun;
    // Kayıttan tekrar türü: haftalık → hafta; tek yıla ait → bir kez; tek ay + gün → her yıl; gerisi → her ay
    const sik = !kod ? "bir" : k.hafta_gunu ? "hafta" : k.yil ? "bir" : k.aylar?.length === 1 && (k.gun || k.ayin_sonu) ? "yil" : "ay";
    const ayl = k.aylar?.length ? k.aylar : [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
    const y = k.yil || Number(bugun.slice(0, 4)), m = k.aylar?.length === 1 ? k.aylar[0] : Number(bugun.slice(5, 7));
    const tarih = k.gun ? `${y}-${String(m).padStart(2, "0")}-${String(k.gun).padStart(2, "0")}` : "";
    const tekrarli = sik !== "bir";
    return `<form class="kart mis-ekle${kod ? " mis-duzen-form" : ""}" data-mis-ekle ${kod ? `data-kod="${kac(kod)}"` : ""}>
        <h3 style="margin:0">${kod ? "✏️ İşi değiştir" : "➕ Yeni iş ekle"}</h3>
        <textarea name="ad" rows="2" maxlength="300" placeholder="Yapılacak iş" required>${kac(k.ad || "")}</textarea>
        <button type="button" class="ikincil mis-tekrar-ac" data-mis-tekrar-ac aria-pressed="${tekrarli}">${tekrarli ? "✖ Tekrarlanmasın" : "🔁 Bu iş tekrarlanacak"}</button>
        <fieldset class="mis-tekrar" data-mis-tekrar-panel ${tekrarli ? "" : "hidden"}><legend>Ne zaman tekrarlanacak?</legend>
          <label><input type="radio" name="sik" value="hafta" ${sik === "hafta" ? "checked" : ""}> Her hafta</label>
          <div class="mis-hafta" data-mis-hafta><small>Haftanın hangi günü?</small>
            <select name="hafta_gunu">${MIS_GUNLER.map((g, i) => `<option value="${i + 1}" ${(k.hafta_gunu || 1) === i + 1 ? "selected" : ""}>${g}</option>`).join("")}</select></div>
          <label><input type="radio" name="sik" value="ay" ${sik === "ay" || (sik === "bir") ? "checked" : ""}> Her ay (seçilen günde)</label>
          <div class="mis-aylar" data-mis-aylar><small>Hangi aylarda?</small>
            ${AYLAR.map((a, i) => `<label><input type="checkbox" name="ay" value="${i + 1}" ${ayl.includes(i + 1) ? "checked" : ""}>${a.slice(0, 3)}</label>`).join("")}
            <label class="mis-ay-sonu"><input type="checkbox" name="son" ${k.ayin_sonu ? "checked" : ""}> Ayın son günü</label></div>
          <label><input type="radio" name="sik" value="yil" ${sik === "yil" ? "checked" : ""}> Her yıl (seçilen gün ve ayda)</label>
        </fieldset>
        <label class="mis-saat">Saat <small>(kaçta yapılmış olmalı; yapılmadıysa 1 saat sonra bildirim gider)</small><input type="time" name="saat" value="${kac(k.saat || "10:00")}"></label>
        <div class="ip-r"><label data-mis-tarih-kutu>Tarih <small data-mis-tarih-not>(hatırlatılacağı gün)</small><input type="date" name="tarih" value="${tarih}"></label>
          <button type="submit" class="ana-dugme">${kod ? "Kaydet" : "Ekle"}</button></div>
        ${kod ? `<button type="button" class="ikincil" data-mis-vazgec>Vazgeç</button>` : ""}
      </form>`;
  }
  // Bu ayın kalemleri, ardından bu ayda olmayan kalemler sıradaki son günlerine göre; her kalem bir kez
  function misBirlesik(v, liste) {
    const var_ = new Set(liste.map((x) => x.kod)), taban = v.bugun > v.ay + "-01" ? v.bugun : v.ay + "-01";
    const isaret = new Map((v.ileri_isaretler || []).map((x) => [x.ay + "|" + x.kalem, x]));
    const ileri = v.tum_odemeler.filter((x) => !var_.has(x.kod)).map((x) => {
      const t = misSiradaki(x, taban), ay = t ? t.slice(0, 7) : null, m = ay ? isaret.get(ay + "|" + x.kod) : null;
      return { kod: x.kod, ad: x.ad, periyot: x.periyot || misAylarYaz(x.aylar), onceden: x.onceden, sira: x.sira, son_gun: t, ay, yapildi_at: m?.yapildi_at ?? null, yapan: m?.yapan ?? null };
    }).sort((a, b) => (a.son_gun || "9999").localeCompare(b.son_gun || "9999") || a.sira - b.sira);
    return [...liste.map((x) => ({ ...x, ay: x.anahtar || v.ay })), ...ileri];
  }
  $("#mistakip").addEventListener("click", async (e) => {
    const a = e.target.closest("[data-mis-ay]");
    if (a) { misVeri = null; return misTakipAc(misAyKaydir(misAy, Number(a.dataset.misAy))); }
    const sl = e.target.closest("[data-mis-sil]");
    if (sl) {
      const ad = sl.closest(".mis-satir")?.querySelector(".mis-yazi b")?.textContent || "Bu iş";
      if (!confirm(`“${ad}” Muhasebe Rutin İşlerden silinsin mi? Geçmiş aylardaki işaretleri de silinir.`)) return;
      sl.disabled = true;
      try { await api("mis_kalem_sil", { kod: sl.dataset.misSil }); mesaj("Silindi."); await misTakipAc(); }
      catch (err) { mesaj(err.message); sl.disabled = false; }
      return;
    }
    const b = e.target.closest("[data-mis]"); if (!b || b.disabled) return;
    const yapildi = b.dataset.yapildi === "1";
    if (!yapildi && !confirm("Bu iş 'yapılmadı' olarak geri alınsın mı?")) return;
    b.disabled = true;
    try { await api("mis_isaretle", { ay: b.dataset.ay || misAy, kod: b.dataset.mis, yapildi }); await misTakipAc(); }
    catch (err) { mesaj(err.message); b.disabled = false; }
  });
  $("#mistakip").addEventListener("click", (e) => {
    const d = e.target.closest("[data-mis-duzenle]"), v = e.target.closest("[data-mis-vazgec]");
    if (!d && !v) return;
    misDuzen = d ? d.dataset.misDuzenle : null; misCiz();
    const f = $("#mistakip .mis-duzen-form"); if (f) { misNot(f); f.scrollIntoView({ block: "center" }); f.ad.focus(); }
  });
  $("#mistakip").addEventListener("change", async (e) => {
    const i = e.target.closest("[data-mis-tarih]"); if (!i) return;
    i.disabled = true;
    try { await api("mis_kalem_tarih", { kod: i.dataset.misTarih, tarih: i.value || "" }); mesaj(i.value ? "Tarih kaydedildi; 1 gün önce hatırlatılır." : "Tarih kaldırıldı."); await misTakipAc(); }
    catch (err) { mesaj(err.message); i.disabled = false; }
  });
  const misTekrar = (f) => !f.querySelector("[data-mis-tekrar-panel]")?.hidden ? (f.sik?.value || "ay") : "bir";
  const misNot = (f) => { const n = f.querySelector("[data-mis-tarih-not]"), t = misTekrar(f);
    f.querySelector("[data-mis-aylar]").hidden = t !== "ay";
    f.querySelector("[data-mis-hafta]").hidden = t !== "hafta";
    f.querySelector("[data-mis-tarih-kutu]").hidden = t === "hafta" || (t === "ay" && f.son?.checked);
    if (n) n.textContent = { ay: "(her ay bu gün; boş bırakılabilir)", yil: "(her yıl bu gün ve ay; zorunlu)", bir: "(hatırlatılacağı gün)", hafta: "" }[t]; };
  $("#mistakip").addEventListener("click", (e) => {
    const t = e.target.closest("[data-mis-tekrar-ac]"); if (!t) return;
    const f = t.form, pn = f.querySelector("[data-mis-tekrar-panel]");
    pn.hidden = !pn.hidden; t.setAttribute("aria-pressed", String(!pn.hidden));
    t.textContent = pn.hidden ? "🔁 Bu iş tekrarlanacak" : "✖ Tekrarlanmasın";
    misNot(f);
  });
  $("#mistakip").addEventListener("change", (e) => { if (e.target.closest(".mis-tekrar input[name=sik], .mis-tekrar input[name=son]")) misNot(e.target.form); });
  $("#mistakip").addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = e.target, d = f.querySelector("button[type=submit]");
    const tekrar = misTekrar(f);
    const aylar = [...f.querySelectorAll("input[name=ay]:checked")].map((x) => Number(x.value));
    if (tekrar === "yil" && !f.tarih.value) { mesaj("Her yıl tekrarlanacak işin tarihini seçin."); f.tarih.focus(); return; }
    if (tekrar === "ay" && !aylar.length) { mesaj("Tekrarlanacağı ayları seçin."); return; }
    d.disabled = true; d.textContent = "…";
    const kod = f.dataset.kod || undefined;
    try { await api("mis_kalem_kaydet", { basit: true, kod, ad: f.ad.value, tarih: tekrar === "hafta" ? null : f.tarih.value || null, tekrar, aylar: tekrar === "ay" ? aylar : undefined,
        hafta_gunu: tekrar === "hafta" ? Number(f.hafta_gunu.value) : undefined, ayin_sonu: tekrar === "ay" && f.son?.checked, saat: f.saat.value || null });
      if (kod) { misDuzen = null; mesaj("Değişiklik kaydedildi."); await misTakipAc(); return; }
      mesaj(tekrar === "hafta" ? `Eklendi. Her hafta ${MIS_GUNLER[Number(f.hafta_gunu.value) - 1]}; 1 gün önce hatırlatılır.` : tekrar === "bir" ? (f.tarih.value ? "Eklendi. Yalnız bu tarihte; 1 gün önce hatırlatılır." : "Eklendi. Yalnız bu ay görünür.") : tekrar === "yil" ? "Eklendi. Her yıl bu tarihte; 1 gün önce hatırlatılır." : "Eklendi. Seçilen aylarda tekrarlanır."); await misTakipAc(); }
    catch (err) { mesaj(err.message); d.disabled = false; d.textContent = "Ekle"; }
  });

  // ---------- Gün Sonu Raporu (2026-12-19, YK Başkanı isteği): müdür, şef ve muhasebe günün işlerini resimli yazar ----------
  const GUNSONU_GOREN = ["baskan", "yonetim", "mudur", "sef", "muhasebe"];
  let gsVeri = null, gsResimler = []; // gsResimler: gönderilmeyi bekleyen küçültülmüş fotoğraflar
  const gsYaziyor = () => !!($("#gs-metin")?.value.trim() || gsResimler.length);
  const GS_ROL = { mudur: "Müdür", sef: "Şef", muhasebe: "Muhasebe" };
  // Teşekkür emojileri (2026-12-21, YK Başkanı isteği): okuyanlar yapılan işe teşekkür eder; yazana bildirim gider
  const GS_TESEKKUR = [["alkis", "👏", "Elinize sağlık"], ["tesekkur", "🙏", "Teşekkürler"], ["harika", "👍", "Harika olmuş"], ["cicek", "💐", "Emeğinize sağlık"]];
  function gsTesekkurCiz(r) {
    const t = r.tesekkurler || [];
    const tuslar = r.benim ? "" : `<div class="gs-tesekkur-tuslar">${GS_TESEKKUR.map(([k, em, yazi]) => { const ben = t.some((x) => x.ben && x.e === k);
      return `<button type="button" class="gs-tesekkur${ben ? " secili" : ""}" data-gs-tesekkur="${r.id}" data-e="${k}" aria-pressed="${ben}"><span>${em}</span>${yazi}</button>`; }).join("")}</div>`;
    // 2026-12-22 (YK Başkanı isteği): kimin teşekkür ettiği yazısı kaldırıldı; yazan kişiye bildirim yine gider
    return r.benim ? "" : `<div class="gs-tesekkur-alan"><small class="gs-tesekkur-not">Yapılan iş için teşekkür edin:</small>${tuslar}</div>`;
  }
  async function gunSonuAc() {
    if (!GUNSONU_GOREN.includes(oturum?.rol)) return anaAc();
    if (location.hash !== "#gun-sonu") history.replaceState(history.state, "", "#gun-sonu");
    goster("gunsonu");
    if (!gsVeri) $("#gunsonu").innerHTML = `<p class="bos">Yükleniyor…</p>`;
    try { gsVeri = await api("gunsonu_liste"); gunSonuCiz(); }
    catch (e) { $("#gunsonu").innerHTML = `<p class="hata">${kac(e.message)}</p>`; }
  }
  function gsFotolarCiz() {
    const k = $("#gs-fotolar"); if (!k) return;
    k.innerHTML = gsResimler.map((r, i) => `<span class="gs-onizle"><img src="${r.url}" alt=""><button type="button" data-gs-cikar="${i}" aria-label="Fotoğrafı çıkar">×</button></span>`).join("");
    const dolu = gsResimler.length >= gsVeri.en_cok_resim;
    for (const b of document.querySelectorAll("#gunsonu .gs-foto-tus")) b.hidden = dolu;
    $("#gs-foto-sayi").textContent = gsResimler.length ? `${gsResimler.length} / ${gsVeri.en_cok_resim} fotoğraf` : `En çok ${gsVeri.en_cok_resim} fotoğraf`;
  }
  function gunSonuCiz() {
    const v = gsVeri, metin = $("#gs-metin")?.value ?? "";
    const gunAdi = (t) => new Date(t).toLocaleDateString("tr-TR", { day: "numeric", month: "long", year: "numeric", weekday: "long" });
    let son = "";
    const liste = v.raporlar.map((r) => {
      const g = gunAdi(r.created_at), baslik = g !== son ? `<h3 class="gs-gun">📅 ${g}</h3>` : ""; son = g;
      return `${baslik}<div class="kart gs-kart" data-v="${r.id}">
        <div class="gs-ust"><div><b>${kac(yalinAd(r.ekleyen))}</b> <span class="gs-rol">${GS_ROL[r.rol] || ""}</span><small>🕓 ${new Date(r.created_at).toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit" })}</small></div>
          ${r.silebilir ? `<button type="button" class="mis-sil" data-gs-sil="${r.id}" aria-label="Sil">×</button>` : ""}</div>
        <p class="gs-metin">${kac(r.metin)}</p>
        ${r.resimler.length ? `<div class="gs-resimler">${r.resimler.map((u) => `<button type="button" data-resim="${kac(u)}"><img src="${kac(u)}" alt="" loading="lazy"></button>`).join("")}</div>` : ""}
        ${gsTesekkurCiz(r)}</div>`;
    }).join("");
    // 2026-12-22 (YK Başkanı isteği): başlık ve açıklama metni kaldırıldı
    $("#gunsonu").innerHTML = `${v.yazar ? `<form class="kart mis-ekle gs-form" id="gs-form">
        <h3 style="margin:0">✏️ Bugünün raporu</h3>
        <label>Bugün yapılan işler<textarea id="gs-metin" rows="5" maxlength="3000" required placeholder="Örn. Havuz temizlendi, 3. sokağın lambası değişti."></textarea></label>
        <div class="gs-foto-satir">
          <label class="ikincil gs-foto-tus">📷 Fotoğraf çek<input type="file" accept="image/*" capture="environment" hidden data-gs-foto></label>
          <label class="ikincil gs-foto-tus">🖼️ Galeriden seç<input type="file" accept="image/*" hidden data-gs-foto></label>
        </div>
        <small id="gs-foto-sayi" class="gs-foto-sayi"></small>
        <div id="gs-fotolar" class="gs-fotolar"></div>
        <button type="submit" class="ana-dugme">📤 Raporu gönder</button>
      </form>` : ""}
      ${liste || `<p class="bos">Henüz rapor yazılmadı.</p>`}`;
    if (v.yazar) { $("#gs-metin").value = metin; gsFotolarCiz(); }
  }
  $("#gunsonu").addEventListener("change", async (e) => {
    const g = e.target.closest("[data-gs-foto]"); if (!g) return;
    const dosyalar = [...(g.files || [])]; g.value = "";
    for (const f of dosyalar) {
      if (gsResimler.length >= gsVeri.en_cok_resim) { mesaj(`En çok ${gsVeri.en_cok_resim} fotoğraf eklenir.`); break; }
      try { const blob = await kucult(f); gsResimler.push({ blob, url: URL.createObjectURL(blob) }); } catch (err) { mesaj(err.message); }
    }
    gsFotolarCiz();
  });
  $("#gunsonu").addEventListener("click", async (e) => {
    const r = e.target.closest("[data-resim]"); if (r) return resimGoster(r.dataset.resim);
    const t = e.target.closest("[data-gs-tesekkur]");
    if (t) {
      const rap = gsVeri.raporlar.find((x) => x.id === Number(t.dataset.gsTesekkur)); if (!rap) return;
      const geri = t.classList.contains("secili");
      for (const b of t.parentElement.children) b.disabled = true;
      try {
        await api("gunsonu_tesekkur", { id: rap.id, e: t.dataset.e });
        rap.tesekkurler = (rap.tesekkurler || []).filter((x) => !x.ben);
        if (!geri) rap.tesekkurler.push({ ad: oturum.ad, e: t.dataset.e, ben: true });
        mesaj(geri ? "Teşekkürünüz geri alındı." : "Teşekkürünüz iletildi. 🙏");
        gunSonuCiz();
      } catch (err) { mesaj(err.message); for (const b of t.parentElement.children) b.disabled = false; }
      return;
    }
    const c = e.target.closest("[data-gs-cikar]");
    if (c) { const [x] = gsResimler.splice(Number(c.dataset.gsCikar), 1); if (x) URL.revokeObjectURL(x.url); return gsFotolarCiz(); }
    const s = e.target.closest("[data-gs-sil]"); if (!s) return;
    if (!confirm("Bu rapor fotoğraflarıyla birlikte silinsin mi?")) return;
    s.disabled = true;
    try { await api("gunsonu_sil", { id: Number(s.dataset.gsSil) }); mesaj("Rapor silindi."); await gunSonuAc(); }
    catch (err) { mesaj(err.message); s.disabled = false; }
  });
  $("#gunsonu").addEventListener("submit", async (e) => {
    e.preventDefault();
    const d = e.target.querySelector("button[type=submit]"), metin = $("#gs-metin").value.trim();
    if (!metin) return mesaj("Gün içinde yapılan işleri yazın.");
    d.disabled = true;
    try {
      const resimler = [];
      for (const [i, r] of gsResimler.entries()) { d.textContent = `Fotoğraf yükleniyor (${i + 1}/${gsResimler.length})…`; resimler.push(await fotoYukle(r.blob, "gunsonu")); }
      d.textContent = "Gönderiliyor…";
      await api("gunsonu_ekle", { metin, resimler });
      for (const r of gsResimler) URL.revokeObjectURL(r.url);
      gsResimler = []; $("#gs-metin").value = "";
      mesaj("Gün sonu raporu gönderildi."); await gunSonuAc();
    } catch (err) { mesaj(err.message); d.disabled = false; d.textContent = "📤 Raporu gönder"; }
  });

  // ---------- Araçlar (2026-12-16, YK Başkanı isteği): muayene ve sigorta tarihleri; muhasebe ve YK Başkanı yazar ----------
  let aracVeri = null, aracDuzen = null; // aracDuzen: null | "yeni" | araç no
  const aracKalan = (t) => t ? Math.round((Date.parse(t) - Date.parse(aracVeri.bugun)) / 864e5) : null;
  const aracEnYakin = (a) => Math.min(...[a.muayene, a.sigorta].map((t) => aracKalan(t) ?? 99999));
  function aracRozeti(v) {
    aracVeri = v;
    const gecen = v.araclar.flatMap((a) => [a.muayene, a.sigorta]).filter((t) => t && t < v.bugun).length;
    $("#ana-kutular [data-ac=maraclar] small").textContent = gecen ? `⚠ ${gecen} tarih geçti` : "";
  }
  async function araclarAc() {
    if (!MIS_GOREN.includes(oturum?.rol)) return anaAc();
    if (location.hash !== "#araclar") history.replaceState(history.state, "", "#araclar");
    goster("araclar");
    if (!aracVeri) $("#araclar").innerHTML = `<p class="bos">Yükleniyor…</p>`;
    try { aracRozeti(await api("arac_liste")); araclarCiz(); }
    catch (e) { $("#araclar").innerHTML = `<p class="hata">${kac(e.message)}</p>`; }
  }
  function aracFormHtml(a) {
    return `<form class="kart mis-ekle arac-form" data-arac-form ${a ? `data-id="${a.id}"` : ""}>
        <h3 style="margin:0">${a ? "✏️ Aracı değiştir" : "➕ Yeni araç ekle"}</h3>
        <label>Araç<input name="ad" maxlength="80" required placeholder="Örn. Traktör" value="${kac(a?.ad || "")}"></label>
        <label>Plaka <small>(varsa)</small><input name="plaka" maxlength="15" autocapitalize="characters" autocomplete="off" value="${kac(a?.plaka || "")}"></label>
        <label>🔧 Muayene bitiş tarihi<input type="date" name="muayene" value="${a?.muayene || ""}"></label>
        <label>🛡️ Sigorta bitiş tarihi<input type="date" name="sigorta" value="${a?.sigorta || ""}"></label>
        <button type="submit" class="ana-dugme">💾 Kaydet</button>
        <button type="button" class="ikincil" data-arac-vazgec>Vazgeç</button>
      </form>`;
  }
  function araclarCiz() {
    // YK Başkanı girişi Veri Girişi'nden yapar (2026-12-20); öbür yerden açınca yalnız liste görünür
    const v = baskanGorunum() ? { ...aracVeri, yazar: false } : aracVeri;
    const satir = (simge, ad, t) => {
      const n = aracKalan(t), [sinif, yazi] = n === null ? ["bekliyor", "Tarih yazılmadı"] : n < 0 ? ["gecikti", "⚠ Süresi geçti"] : n === 0 ? ["gecikti", "⏰ Bugün son gün"] : n <= 7 ? ["gecikti", `⏰ ${n} gün kaldı`] : n <= 30 ? ["bugun", `${n} gün kaldı`] : ["tamam", `${n} gün kaldı`];
      return `<div class="arac-tarih"><span>${simge} ${ad}</span><b>${t ? new Date(t + "T12:00:00Z").toLocaleDateString("tr-TR", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }) : "—"}</b><span class="mis-durum ${sinif}">${yazi}</span></div>`;
    };
    const liste = [...v.araclar].sort((a, b) => aracEnYakin(a) - aracEnYakin(b) || a.ad.localeCompare(b.ad, "tr"));
    $("#araclar").innerHTML = `<h2 class="mis-sayfa-baslik">🚜 Araçlar</h2>
      <p class="mis-ozet">Tarihi en yakın olan üstte. Bitişine 7 gün ve 1 gün kala bildirim gelir.</p>
      ${v.yazar ? (aracDuzen === "yeni" ? aracFormHtml(null) : `<button type="button" class="ana-dugme arac-yeni" data-arac-yeni>➕ Yeni araç ekle</button>`) : ""}
      ${liste.map((a) => v.yazar && aracDuzen === a.id ? aracFormHtml(a) : `<div class="kart arac-kart">
        <div class="arac-ust"><div><b>${kac(a.ad)}</b>${a.plaka ? `<span class="arac-plaka">${kac(a.plaka)}</span>` : ""}</div>
          ${v.yazar ? `<button type="button" class="mis-duzenle" data-arac-duzenle="${a.id}" aria-label="Değiştir">✏️</button><button type="button" class="mis-sil" data-arac-sil="${a.id}" aria-label="Sil">×</button>` : ""}</div>
        ${satir("🔧", "Muayene", a.muayene)}${satir("🛡️", "Sigorta", a.sigorta)}</div>`).join("") || `<p class="bos">Henüz araç yazılmadı.</p>`}`;
  }
  $("#araclar").addEventListener("click", async (e) => {
    const d = e.target.closest("[data-arac-duzenle]"), s = e.target.closest("[data-arac-sil]");
    if (d || e.target.closest("[data-arac-yeni], [data-arac-vazgec]")) {
      aracDuzen = d ? Number(d.dataset.aracDuzenle) : e.target.closest("[data-arac-yeni]") ? "yeni" : null;
      araclarCiz(); $("#araclar .arac-form")?.scrollIntoView({ block: "center" }); return;
    }
    if (!s) return;
    const a = aracVeri.araclar.find((x) => x.id === Number(s.dataset.aracSil));
    if (!a || !confirm(`${a.ad}${a.plaka ? ` (${a.plaka})` : ""} listeden silinsin mi?`)) return;
    s.disabled = true;
    try { await api("arac_sil", { id: a.id }); mesaj("Araç silindi."); await araclarAc(); }
    catch (err) { mesaj(err.message); s.disabled = false; }
  });
  $("#araclar").addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = e.target, d = f.querySelector("button[type=submit]");
    d.disabled = true; d.textContent = "Kaydediliyor…";
    try {
      await api("arac_kaydet", { id: f.dataset.id ? Number(f.dataset.id) : undefined, ad: f.ad.value, plaka: f.plaka.value, muayene: f.muayene.value, sigorta: f.sigorta.value });
      aracDuzen = null; mesaj("Kaydedildi."); await araclarAc();
    } catch (err) { mesaj(err.message); d.disabled = false; d.textContent = "💾 Kaydet"; }
  });

  // ---------- Aylık Masraflar Listesi: TG ve Denetim Kurulu üyeleri muhasebenin paylaştığı listeleri görür ----------
  let masrafVeri = null;
  async function masrafListeAc() {
    if (!(tgGibi() || ["baskan", "yonetim", "muhasebe"].includes(oturum?.rol))) return;
    if (location.hash !== "#masraf") history.replaceState(history.state, "", "#masraf");
    goster("masraf");
    if (!masrafVeri) $("#masraf").innerHTML = `<p class="bos">Yükleniyor…</p>`;
    try { masrafVeri = await api("masraf_liste"); masrafCiz(); if (["baskan", "muhasebe"].includes(oturum?.rol)) eskiMasrafOnizle(); }
    catch (e) { $("#masraf").innerHTML = `<p class="hata">${kac(e.message)}</p>`; }
  }
  function masrafCiz() {
    const a = masrafVeri, m = a.masraf;
    $("#masraf").innerHTML = `
      <div class="masraf-durum ${m.paylasildi_at ? "tamam" : "bekliyor"}">
        <b>📋 ${kac(m.liste_ayi)}</b>
        <span>${m.paylasildi_at ? `✅ Paylaşıldı: ${tarihSaat(m.paylasildi_at)}` : `⏳ Bu ayın listesi henüz paylaşılmadı. Muhasebe her ayın ilk iş gününde paylaşır; paylaşılınca size bildirim gelir.`}</span>
      </div>
      ${a.paylasimlar.length ? a.paylasimlar.map((p) => paylasimHtml("muhasebe", p, false)).join("") : `<p class="bos">Henüz masraf listesi paylaşılmadı.</p>`}`;
  }
  async function eskiMasrafOnizle() {
    const eksik = (masrafVeri?.paylasimlar || []).filter((p) => p.tur === "pdf" && p.url && !p.onizleme && !pdfDenenen.has(p.id));
    let oldu = false;
    for (const p of eksik) {
      pdfDenenen.add(p.id);
      try { const o = await pdfOnizle(p.url); const yol = await onizlemeYukle("muhasebe", o.resim); await api("paylasim_onizleme", { id: p.id, onizleme: yol, dosya_adi: o.baslik }); oldu = true; } catch {}
    }
    if (oldu && !$("#ekran-masraf").hidden) masrafListeAc();
  }
  $("#masraf").addEventListener("click", (e) => {
    const r = e.target.closest("[data-resim]"); if (r) return resimGoster(r.dataset.resim);
  });

  // ---------- Aidat: yıl içindeki parasal yükümlülükler (resim) ----------
  async function aidatAc() {
    if (location.hash !== "#aidat") history.replaceState(null, "", "#aidat");
    goster("aidat");
    const kutu = $("#aidat");
    if (!kutu.innerHTML) kutu.innerHTML = `<p class="bos">Yükleniyor…</p>`;
    try { aidatCiz(sadeGorunum(await api("aidat_liste"))); }
    catch (e) { kutu.innerHTML = `<p class="hata">${kac(e.message)}</p>`; }
  }

  // Aidat: aylık ödeme tablosu. Yalnız YK Başkanı "Düzenle" ile tutarları elle girer.
  let aidatVeri = null, aidatTaslak = null;
  // 2026-12-29 (YK Başkanı isteği): tablo gizli, yalnız görsel görünür. Tutarlar sunucuda durur; geri açmak için false yapılır
  const AIDAT_TABLO_GIZLI = true;
  // 2026-12-29 (YK Başkanı isteği): aidat görsel olarak da eklenir; yalnız YK Başkanı ekler ve siler, herkes görür
  let aidatGorsel = null; // eklenmeyi bekleyen görsel: { blob, url, baslik, bildir }
  const aidatGorselBirak = () => { if (aidatGorsel) URL.revokeObjectURL(aidatGorsel.url); aidatGorsel = null; };
  function aidatGorselleri(v) {
    const ekler = !!(v.ekleyebilir && v.gorsel_ekler), g = ekler ? aidatGorsel : null;
    const ekle = !ekler ? "" : g ? `<div class="kart aidat-yeni-gorsel">
        <b>Eklenecek görsel</b>
        <img src="${g.url}" alt="Seçilen aidat görseli">
        <label>Başlık (isteğe bağlı)<input data-aidat-gorsel-baslik maxlength="120" value="${kac(g.baslik)}" placeholder="Örn. 2027 Yılı Ödemeleri"></label>
        <label class="aidat-bildir"><input type="checkbox" data-aidat-gorsel-bildir ${g.bildir ? "checked" : ""}> Ekleyince herkese bildirim gönder</label>
        <div class="dugmeler"><button type="button" class="ikincil" data-aidat-gorsel-vazgec>Vazgeç</button><button type="button" class="ana-dugme" data-aidat-gorsel-kaydet>💾 Ekle</button></div>
      </div>` : `<label class="ana-dugme aidat-gorsel-sec">🖼️ Görsel ekle<input type="file" accept="image/*" data-aidat-gorsel-dosya></label>`;
    return ekle + (v.gorseller || []).map((x) => `<figure class="aidat-gorsel">
        ${x.baslik ? `<h2 class="aidat-baslik">${kac(x.baslik)}</h2>` : ""}
        ${x.url ? `<button type="button" class="aidat-buyut" data-resim="${kac(x.url)}" aria-label="Görseli tam ekran aç"><img src="${kac(x.url)}" alt="${kac(x.baslik || "Aidat bilgisi")}"></button>` : `<div class="foto-bos">Görsel açılamadı</div>`}
        <figcaption>Büyütmek için görsele dokunun. Eklenme: ${tarihSaat(x.created_at)}</figcaption>
        ${ekler ? `<button type="button" class="ikincil aidat-gorsel-sil" data-aidat-gorsel-sil="${kac(x.id)}">🗑️ Bu görseli sil</button>` : ""}
      </figure>`).join("");
  }
  const aidatTl = (n) => n === null || n === undefined || n === "" || !Number.isFinite(Number(n)) ? "–"
    : Number(n).toLocaleString("tr-TR", { minimumFractionDigits: Number.isInteger(Number(n)) ? 0 : 2, maximumFractionDigits: 2 });
  // "1.250", "2.343,80", "2343.80", "6750" → sayı; boş → null; anlaşılmazsa NaN
  function aidatSayi(m) {
    let t = String(m ?? "").replace(/\s|TL|₺/gi, "");
    if (!t) return null;
    if (t.includes(",")) t = t.replace(/\./g, "").replace(",", ".");
    else if (/^-?\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, "");
    const n = Number(t);
    return Number.isFinite(n) ? Math.round(n * 100) / 100 : NaN;
  }
  const aidatToplam = (dizi) => dizi.reduce((a, x) => a + (x !== null && Number.isFinite(Number(x)) ? Number(x) : 0), 0);

  function aidatCiz(v) {
    if (v) aidatVeri = v;
    v = aidatVeri;
    if (AIDAT_TABLO_GIZLI) {
      $("#aidat").innerHTML = aidatGorselleri(v) + (v.gorseller?.length || aidatGorsel ? "" : `<p class="bos">Aidat bilgisi henüz eklenmedi.</p>`);
      return;
    }
    if (aidatTaslak && v.ekleyebilir) return aidatDuzenleCiz();
    const t = v.tablo;
    if (!t) {
      $("#aidat").innerHTML = `${aidatGorselleri(v)}${v.gorseller?.length ? "" : `<p class="bos">Henüz aidat tablosu girilmedi.</p>`}${v.ekleyebilir ? `<button type="button" class="ana-dugme" data-aidat-duzenle>✏️ Tabloyu doldur</button>` : ""}`;
      return;
    }
    const kol = t.kolonlar, sat = t.satirlar;
    const kolTop = kol.map((_, i) => aidatToplam(sat.map((r) => r[i])));
    $("#aidat").innerHTML = `
      ${aidatGorselleri(v)}
      ${t.baslik ? `<h2 class="aidat-baslik">${kac(t.baslik)}</h2>` : ""}
      <p class="modul-alt">Tabloyu büyütmek için telefonu yan çevirebilirsiniz.</p>
      <div class="aidat-kap"><table class="aidat-tablo">
        <thead><tr><th class="ay">Ay</th>${kol.map((k) => `<th>${kac(k)}</th>`).join("")}<th class="top">Aylık Toplam</th></tr></thead>
        <tbody>${AYLAR.map((ay, a) => `<tr><th class="ay">${ay}</th>${kol.map((_, i) => {
          const x = sat[a]?.[i], dolu = x !== null && x !== undefined && Number(x) !== 0;
          return `<td class="${i === 0 ? "ilk" : dolu ? "vurgu" : ""}">${dolu ? aidatTl(x) : "–"}</td>`; }).join("")}
          <td class="top">${aidatTl(aidatToplam(sat[a] || []))}</td></tr>`).join("")}</tbody>
        <tfoot><tr><th class="ay">Yıl Toplamı</th>${kolTop.map((x) => `<td>${aidatTl(x)}</td>`).join("")}<td>${aidatTl(aidatToplam(kolTop))}</td></tr></tfoot>
      </table></div>
      <p class="ipucu">Son güncelleme: ${tarihSaat(t.updated_at)}</p>
      ${v.ekleyebilir ? `<button type="button" class="ana-dugme" data-aidat-duzenle>✏️ Tabloyu düzenle</button>` : ""}`;
    aidatSigdir();
  }
  // Tablo telefonun genişliğine sığana kadar yazı küçülür (en az 10.5 px); yine sığmazsa yana kaydırılır
  function aidatSigdir() {
    const kap = $("#aidat .aidat-kap"), tb = kap?.querySelector(".aidat-tablo"); if (!kap || !tb || !kap.clientWidth) return;
    let f = 16; tb.style.fontSize = f + "px";
    while (tb.offsetWidth > kap.clientWidth - 8 && f > 10.5) { f -= 0.5; tb.style.fontSize = f + "px"; }
  }
  window.addEventListener("resize", () => { if (!$("#ekran-aidat").hidden && !aidatTaslak) aidatSigdir(); });

  function aidatDuzenleCiz() {
    const t = aidatTaslak;
    const kolTop = t.kolonlar.map((_, i) => aidatToplam(t.satirlar.map((r) => aidatSayi(r[i]))));
    $("#aidat").innerHTML = `
      <div class="kart aidat-duzen">
        <label>Başlık (isteğe bağlı)<input data-aidat-baslik maxlength="120" value="${kac(t.baslik || "")}" placeholder="Örn. 2027 Yılı Ödemeleri"></label>
        <p class="ipucu">Tutarları yazın; boş bırakılan hücre “–” görünür. Kuruş için virgül kullanın (örn. 2.343,80). Sütun adlarını değiştirebilir, sütun ekleyip silebilirsiniz.</p>
        <div class="aidat-kap"><table class="aidat-tablo duzen">
          <thead><tr><th class="ay">Ay</th>${t.kolonlar.map((k, i) => `<th><textarea rows="2" data-aidat-kol="${i}" maxlength="60">${kac(k)}</textarea>
            ${t.kolonlar.length > 1 ? `<button type="button" class="aidat-kol-sil" data-aidat-kol-sil="${i}">✕ Sil</button>` : ""}</th>`).join("")}<th class="top">Aylık Toplam</th></tr></thead>
          <tbody>${AYLAR.map((ay, a) => `<tr><th class="ay">${ay}</th>${t.kolonlar.map((_, i) => {
            const d = t.satirlar[a][i], hata = Number.isNaN(aidatSayi(d));
            return `<td><input inputmode="decimal" data-aidat-h="${a},${i}" value="${kac(d ?? "")}" class="${hata ? "hatali" : ""}"></td>`; }).join("")}
            <td class="top" data-aidat-ay-top="${a}">${aidatTl(aidatToplam(t.satirlar[a].map(aidatSayi)))}</td></tr>`).join("")}</tbody>
          <tfoot><tr><th class="ay">Yıl Toplamı</th>${kolTop.map((x, i) => `<td data-aidat-kol-top="${i}">${aidatTl(x)}</td>`).join("")}<td data-aidat-genel>${aidatTl(aidatToplam(kolTop))}</td></tr></tfoot>
        </table></div>
        ${t.kolonlar.length < 8 ? `<button type="button" class="ikincil" data-aidat-kol-ekle>➕ Sütun ekle</button>` : ""}
        <label class="aidat-bildir"><input type="checkbox" data-aidat-bildir> Kaydedince herkese bildirim gönder</label>
        <div class="dugmeler"><button type="button" class="ikincil" data-aidat-vazgec>Vazgeç</button><button type="button" class="ana-dugme" data-aidat-kaydet>💾 Kaydet</button></div>
      </div>`;
  }
  // Yazarken toplamlar güncellenir (ekran yeniden çizilmez, imleç kaybolmaz)
  function aidatToplamlariYaz() {
    const t = aidatTaslak;
    t.satirlar.forEach((r, a) => { const e = $(`[data-aidat-ay-top="${a}"]`); if (e) e.textContent = aidatTl(aidatToplam(r.map(aidatSayi))); });
    const kolTop = t.kolonlar.map((_, i) => aidatToplam(t.satirlar.map((r) => aidatSayi(r[i]))));
    kolTop.forEach((x, i) => { const e = $(`[data-aidat-kol-top="${i}"]`); if (e) e.textContent = aidatTl(x); });
    const g = $("[data-aidat-genel]"); if (g) g.textContent = aidatTl(aidatToplam(kolTop));
  }
  $("#aidat").addEventListener("change", async (e) => {
    if (!e.target.matches("[data-aidat-gorsel-dosya]")) return;
    const f = e.target.files?.[0]; if (!f) return;
    try {
      const blob = await kucult(f, 2400);
      aidatGorselBirak(); aidatGorsel = { blob, url: URL.createObjectURL(blob), baslik: "", bildir: false };
      aidatCiz();
    } catch (err) { mesaj(err.message); e.target.value = ""; }
  });
  $("#aidat").addEventListener("input", (e) => {
    if (aidatGorsel && e.target.matches("[data-aidat-gorsel-baslik]")) { aidatGorsel.baslik = e.target.value; return; }
    if (aidatGorsel && e.target.matches("[data-aidat-gorsel-bildir]")) { aidatGorsel.bildir = e.target.checked; return; }
    const t = aidatTaslak; if (!t) return;
    if (e.target.matches("[data-aidat-h]")) {
      const [a, i] = e.target.dataset.aidatH.split(",").map(Number);
      t.satirlar[a][i] = e.target.value;
      e.target.classList.toggle("hatali", Number.isNaN(aidatSayi(e.target.value)));
      aidatToplamlariYaz();
    } else if (e.target.matches("[data-aidat-kol]")) t.kolonlar[Number(e.target.dataset.aidatKol)] = e.target.value;
    else if (e.target.matches("[data-aidat-baslik]")) t.baslik = e.target.value;
  });
  $("#aidat").addEventListener("click", async (e) => {
    const b = e.target.closest("button"); if (!b) return;
    if (b.matches("[data-resim]")) return resimGoster(b.dataset.resim);
    if (b.matches("[data-aidat-gorsel-vazgec]")) { aidatGorselBirak(); aidatCiz(); return; }
    if (b.matches("[data-aidat-gorsel-kaydet]")) {
      const g = aidatGorsel; if (!g) return;
      b.disabled = true; b.textContent = "Ekleniyor…";
      try {
        g.yol ||= await fotoYukle(g.blob, "aidat"); // kayıt yarıda kalırsa ikinci denemede dosya yeniden yüklenmez
        await api("aidat_ekle", { yol: g.yol, baslik: g.baslik.trim(), bildir: g.bildir });
        aidatGorselBirak();
        mesaj(g.bildir ? "Görsel eklendi. Herkese bildirildi." : "Görsel eklendi.");
        await aidatAc();
      } catch (err) { mesaj(err.message); b.disabled = false; b.textContent = "💾 Ekle"; }
      return;
    }
    if (b.matches("[data-aidat-gorsel-sil]")) {
      if (!confirm("Bu görsel silinsin mi? Geri alınamaz.")) return;
      b.disabled = true;
      try { await api("aidat_sil", { id: b.dataset.aidatGorselSil }); mesaj("Görsel silindi."); await aidatAc(); }
      catch (err) { mesaj(err.message); b.disabled = false; }
      return;
    }
    if (b.matches("[data-aidat-duzenle]")) {
      const t = aidatVeri?.tablo;
      aidatTaslak = t ? { baslik: t.baslik || "", kolonlar: [...t.kolonlar], satirlar: t.satirlar.map((r) => r.map((x) => x === null || x === undefined ? "" : aidatTl(x))) }
        : { baslik: "", kolonlar: ["Aidat"], satirlar: AYLAR.map(() => [""]) };
      aidatDuzenleCiz();
    } else if (b.matches("[data-aidat-vazgec]")) { aidatTaslak = null; aidatCiz(); }
    else if (b.matches("[data-aidat-kol-ekle]")) { aidatTaslak.kolonlar.push("Yeni sütun"); aidatTaslak.satirlar.forEach((r) => r.push("")); aidatDuzenleCiz(); }
    else if (b.matches("[data-aidat-kol-sil]")) {
      const i = Number(b.dataset.aidatKolSil);
      if (!confirm(`“${aidatTaslak.kolonlar[i]}” sütunu ve içindeki tutarlar silinsin mi?`)) return;
      aidatTaslak.kolonlar.splice(i, 1); aidatTaslak.satirlar.forEach((r) => r.splice(i, 1)); aidatDuzenleCiz();
    } else if (b.matches("[data-aidat-kaydet]")) {
      const t = aidatTaslak;
      if (t.kolonlar.some((k) => !k.trim())) return mesaj("Her sütunun bir adı olmalı.");
      const satirlar = t.satirlar.map((r) => r.map(aidatSayi));
      if (satirlar.some((r) => r.some((x) => Number.isNaN(x)))) return mesaj("Kırmızı çerçeveli tutarlar anlaşılmadı. Yalnızca rakam yazın (örn. 6.750 ya da 2.343,80).");
      b.disabled = true; b.textContent = "Kaydediliyor…";
      try {
        const bildir = !!$("[data-aidat-bildir]")?.checked;
        await api("aidat_kaydet", { baslik: t.baslik.trim(), kolonlar: t.kolonlar.map((k) => k.trim()), satirlar, bildir });
        aidatTaslak = null;
        mesaj(bildir ? "Aidat tablosu kaydedildi. Herkese bildirildi." : "Aidat tablosu kaydedildi.");
        await aidatAc();
      } catch (err) { mesaj(err.message); b.disabled = false; b.textContent = "💾 Kaydet"; }
    }
  });
  // ---------- Personel: mesai saatleri, görev, telefon, fotoğraf; Ara / WhatsApp ----------
  // Ortak, ortak yakını, TG ve Denetim Kurulu üyesi (rol "uye") de görür; onlara telefon gelmez, Ara / WhatsApp tuşu çıkmaz
  const PERSONEL_GOREN = ["baskan", "yonetim", "mudur", "sef", "muhasebe", "uye"];
  let personelVeri = null, personelDuzen = null; // personelDuzen: null | "mesai" | "yeni" | id
  let personelSiraAcik = null, personelSiraYetki = false; // sırası değiştirilecek personelin id'si (kartına dokunulunca)
  const guvenlikMi = (p) => /g[üuÜU]venl[iıİI]/i.test(p?.gorev || ""); // güvenlik personeli her zaman en altta, ayrı renkte (2026-12-16)
  const personelTel = (t) => /^\+/.test(String(t || "")) ? String(t) : telefonYaz(String(t || "").replace(/\D/g, "").replace(/^0(?=5\d{9}$)/, ""));
  async function personelAc() {
    if (!PERSONEL_GOREN.includes(oturum?.rol)) return anaAc();
    if (location.hash !== "#personel") history.replaceState(null, "", "#personel");
    goster("personel");
    const k = $("#personel");
    if (!personelVeri) k.innerHTML = `<p class="bos">Yükleniyor…</p>`;
    // Sıra ve düzenleme tuşları yalnız Veri Girişi'nden (YK Başkanı) ya da Ayarlar'dan (müdür, muhasebe) açılınca görünür (2026-12-16)
    try {
      personelVeri = sadeGorunum(await api("personel_liste"));
      personelVeri.personel.sort((a, b) => guvenlikMi(a) - guvenlikMi(b));
      personelSiraYetki = !!personelVeri.duzenler;
      if (!personelVeri.duzenler) { personelDuzen = null; personelSiraAcik = null; }
      personelCiz();
    }
    catch (e) { k.innerHTML = `<p class="hata">${kac(e.message)}</p>`; }
  }
  function personelForm(p) {
    return `<form class="kart personel-form" data-personel-form="${p?.id ?? "yeni"}">
      <h3>${p ? "Personeli düzenle" : "➕ Yeni personel"}</h3>
      <label>Adı soyadı<input name="ad" required maxlength="80" value="${kac(p?.ad || "")}"></label>
      <label>Görevi<input name="gorev" maxlength="80" value="${kac(p?.gorev || "")}" placeholder="Örn. Bahçıvan, Güvenlik, Temizlik"></label>
      <label>Cep telefonu<input name="telefon" type="tel" inputmode="tel" maxlength="20" value="${kac(p?.telefon ? personelTel(p.telefon) : "")}" placeholder="0532 123 45 67"></label>
      <div class="personel-foto-sec">
        <span class="personel-foto" data-personel-onizle>${p?.resim_url ? `<img src="${kac(p.resim_url)}" alt="">` : "👤"}</span>
        <label class="foto-dugme"><input type="file" accept="image/*" name="foto" hidden><span>📷 ${p?.resim_url ? "Fotoğrafı değiştir" : "Fotoğraf ekle"}</span></label>
        ${p?.resim_url ? `<label class="personel-resim-sil"><input type="checkbox" name="resim_sil"> Fotoğrafı kaldır</label>` : ""}
      </div>
      <div class="dugmeler">
        ${p ? `<button type="button" class="kucuk-dugme tehlike" data-personel-sil="${p.id}">🗑 Sil</button>` : ""}
        <button type="button" class="ikincil" data-personel-vazgec>Vazgeç</button>
        <button type="submit" class="ana-dugme">💾 Kaydet</button>
      </div>
    </form>`;
  }
  function personelCiz() {
    const v = personelVeri; if (!v) return;
    const kart = (p) => {
      if (personelDuzen === p.id) return personelForm(p);
      const tel = p.telefon ? telefonUluslararasi(p.telefon) : "";
      return `<div class="kart personel-kart${guvenlikMi(p) ? " guvenlik" : ""}${personelSiraYetki ? " sirali" : ""}${personelSiraAcik === p.id ? " sira-secili" : ""}" data-personel-kart="${p.id}">
        <div class="personel-kimlik">
          <span class="personel-foto">${p.resim_url ? `<button type="button" class="personel-buyut" data-resim="${kac(p.resim_url)}" aria-label="Fotoğrafı büyüt"><img src="${kac(p.resim_url)}" alt="${kac(p.ad)}"></button>` : "👤"}</span>
          <div><b>${kac(p.ad)}</b>${p.gorev ? `<span class="personel-gorev">${kac(p.gorev)}</span>` : ""}${p.telefon ? `<span class="personel-tel">📞 ${kac(personelTel(p.telefon))}</span>` : ""}</div>
          ${personelSiraYetki || v.duzenler ? `<div class="personel-sag">
            ${personelSiraYetki ? `<button type="button" class="kucuk-dugme personel-sirala${personelSiraAcik === p.id ? " acik" : ""}" data-personel-sirala="${p.id}" aria-label="Sırasını değiştir">↕️ Sıra</button>` : ""}
            ${v.duzenler ? `<button type="button" class="kucuk-dugme personel-duzenle" data-personel-duzenle="${p.id}">✏️</button>` : ""}
          </div>` : ""}
        </div>
        ${personelSiraYetki && personelSiraAcik === p.id ? `<div class="personel-sira">
          <button type="button" data-personel-sira="ilk">⏫ En üste al</button>
          <button type="button" data-personel-sira="yukari">🔼 Bir yukarı</button>
          <button type="button" data-personel-sira="asagi">🔽 Bir aşağı</button>
          <button type="button" data-personel-sira="son">⏬ En alta al</button>
        </div>` : ""}
        ${tel ? `<div class="parsel-dugmeler personel-dugmeler">
          <a class="parsel-ara" href="tel:+${kac(tel)}">📞 Ara</a>
          <a class="parsel-wp" href="https://wa.me/${kac(tel)}" target="_blank" rel="noopener"><span>💬</span>WhatsApp</a>
        </div>` : ""}
      </div>`;
    };
    // Mesai saatleri ortalı bir çizelge olarak (2026-11-30, kullanıcı isteği): "08:00 - 17:00 Mola" → saat | açıklama;
    // saatsiz satır (örn. "Pazar (Hafta Tatili)") altta ayrı vurgulu satır
    const mesaiCiz = (m) => {
      const satirlar = String(m).split(/\n+/).map((x) => x.trim()).filter(Boolean).map((x) => {
        const s = x.match(/^(\d{1,2}[:.]\d{2})\s*[-–—]\s*(\d{1,2}[:.]\d{2})\s*(.*)$/);
        return s ? { saat: `${s[1].replace(".", ":")} – ${s[2].replace(".", ":")}`, ad: s[3].replace(/^[:·-]\s*/, "") } : { yazi: x };
      });
      const saatli = satirlar.filter((x) => x.saat);
      return `<div class="mesai-cizelge">${satirlar.map((x, i) => x.saat
        ? `<div class="mesai-satir ${i === 0 || !x.ad ? "ana" : /mola|dinlen/i.test(x.ad) ? "mola" : ""}"><span class="mesai-saat">${kac(x.saat)}</span><span class="mesai-ad">${kac(x.ad || (x === saatli[0] ? "Çalışma saati" : ""))}</span></div>`
        : `<div class="mesai-not">${/tatil|kapal/i.test(x.yazi) ? "📅 " : ""}${kac(x.yazi)}</div>`).join("")}</div>`;
    };
    $("#personel").innerHTML = `
      ${personelDuzen === "mesai" ? `<form class="kart personel-mesai" data-mesai-form>
          <h2>🕘 Mesai Saatleri</h2>
          <textarea name="mesai" rows="5" maxlength="800" placeholder="Örn.&#10;Hafta içi: 08:00 – 18:00&#10;Cumartesi: 09:00 – 14:00&#10;Pazar: Kapalı">${kac(v.mesai || "")}</textarea>
          <div class="dugmeler"><button type="button" class="ikincil" data-personel-vazgec>Vazgeç</button><button type="submit" class="ana-dugme">💾 Kaydet</button></div>
        </form>`
      : `<section class="kart personel-mesai">
          <h2>🕘 Mesai Saatleri</h2>
          ${v.mesai ? mesaiCiz(v.mesai) : `<p class="bos">Mesai saatleri henüz yazılmadı.</p>`}
          ${v.mesai_duzenler ? `<button type="button" class="ikincil" data-mesai-duzenle>✏️ Mesai saatlerini değiştir</button>` : ""}
        </section>`}
      <section class="personel-bolum">
        <h2 class="personel-baslik">👷 Personel <small>${v.personel.length}</small></h2>
        ${personelSiraYetki && v.personel.length > 1 ? `<p class="ipucu personel-sira-ipucu">Sırayı değiştirmek için personelin yanındaki <b>↕️ Sıra</b> tuşuna dokunun; açılan tuşlarla en üste ya da en alta alın.</p>` : ""}
        ${v.personel.length ? v.personel.map(kart).join("") : `<p class="bos">Henüz personel eklenmedi.</p>`}
        ${v.duzenler ? (personelDuzen === "yeni" ? personelForm(null) : `<button type="button" class="ana-dugme" data-personel-yeni>➕ Personel ekle</button>`) : ""}
      </section>`;
    if (personelDuzen !== null)
      $("#personel [data-personel-form], #personel [data-mesai-form]")?.scrollIntoView({ block: "start", behavior: "smooth" });
  }
  // Telefonda karta uzun basınca resim menüsü çıkmasın, sıra tuşları açılsın
  $("#personel").addEventListener("contextmenu", (e) => {
    const k = e.target.closest("[data-personel-kart]"); if (!k || !personelSiraYetki) return;
    e.preventDefault(); personelSiraAcik = Number(k.dataset.personelKart); personelCiz();
  });
  $("#personel").addEventListener("click", async (e) => {
    const r = e.target.closest("[data-resim]"); if (r) return resimGoster(r.dataset.resim);
    // Sıra: personelin kartına dokununca sıra tuşları açılır; tuşla en üste / en alta / bir yukarı / bir aşağı taşınır
    const sb = e.target.closest("[data-personel-sira]");
    if (sb) {
      const liste = personelVeri.personel, i = liste.findIndex((x) => x.id === personelSiraAcik); if (i < 0) return;
      // Herkes kendi grubunda yer değiştirir: güvenlik, öbür personelin üstüne çıkamaz
      const [p] = liste.splice(i, 1), genel = liste.filter((x) => !guvenlikMi(x)).length, [ust, alt] = guvenlikMi(p) ? [genel, liste.length] : [0, genel];
      const yer = { ilk: ust, son: alt, yukari: Math.max(ust, i - 1), asagi: Math.min(alt, i + 1) }[sb.dataset.personelSira];
      liste.splice(yer, 0, p); personelCiz();
      $(`#personel [data-personel-kart="${p.id}"]`)?.scrollIntoView({ block: "center", behavior: "smooth" });
      try { await api("personel_sira", { ids: liste.map((x) => x.id) }); mesaj(`${p.ad}: ${yer + 1}. sıraya alındı.`); }
      catch (err) { mesaj(err.message); await personelAc(); }
      return;
    }
    const srl = e.target.closest("[data-personel-sirala]");
    if (srl) { const id = Number(srl.dataset.personelSirala); personelSiraAcik = personelSiraAcik === id ? null : id; return personelCiz(); }
    const kartim = e.target.closest("[data-personel-kart]");
    if (kartim && personelSiraYetki && !e.target.closest("button, a")) {
      const id = Number(kartim.dataset.personelKart); personelSiraAcik = personelSiraAcik === id ? null : id; return personelCiz();
    }
    const b = e.target.closest("button"); if (!b) return;
    if (b.matches("[data-mesai-duzenle]")) { personelDuzen = "mesai"; personelCiz(); }
    else if (b.matches("[data-personel-yeni]")) { personelDuzen = "yeni"; personelCiz(); }
    else if (b.matches("[data-personel-duzenle]")) { personelDuzen = Number(b.dataset.personelDuzenle); personelCiz(); }
    else if (b.matches("[data-personel-vazgec]")) { personelDuzen = null; personelCiz(); }
    else if (b.matches("[data-personel-sil]")) {
      const p = personelVeri.personel.find((x) => x.id === Number(b.dataset.personelSil));
      if (!confirm(`${p?.ad || "Bu personel"} listeden silinsin mi?`)) return;
      b.disabled = true;
      try { await api("personel_sil", { id: p.id }); personelDuzen = null; mesaj("Personel silindi."); await personelAc(); }
      catch (err) { mesaj(err.message); b.disabled = false; }
    }
  });
  // Seçilen fotoğraf hemen formda görünür
  $("#personel").addEventListener("change", (e) => {
    if (e.target.name !== "foto") return;
    const f = e.target.files?.[0]; if (!f) return;
    const o = e.target.closest("form").querySelector("[data-personel-onizle]");
    o.innerHTML = `<img src="${URL.createObjectURL(f)}" alt="">`;
    e.target.nextElementSibling.textContent = "📷 Fotoğrafı değiştir";
  });
  $("#personel").addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = e.target, d = f.querySelector("button[type=submit]");
    d.disabled = true; d.textContent = "Kaydediliyor…";
    try {
      if (f.matches("[data-mesai-form]")) {
        await api("personel_mesai", { mesai: f.mesai.value });
        mesaj("Mesai saatleri kaydedildi.");
      } else {
        const id = f.dataset.personelForm === "yeni" ? null : Number(f.dataset.personelForm);
        const dosya = f.foto.files?.[0];
        const resim = dosya ? await fotoYukle(await kucult(dosya, 900), "personel") : undefined;
        await api("personel_kaydet", { id, ad: f.ad.value, gorev: f.gorev.value, telefon: f.telefon.value, resim, resim_sil: !!f.resim_sil?.checked });
        mesaj(id ? "Personel bilgileri kaydedildi." : "Personel eklendi.");
      }
      personelDuzen = null;
      await personelAc();
    } catch (err) { mesaj(err.message); d.disabled = false; d.textContent = "💾 Kaydet"; }
  });
  // ---------- Yönetim Kurulu iletişim kartları (ortaklar görür; YK Başkanı girer): Ara / WhatsApp / SMS ----------
  // Aynı ekran iki liste gösterir: "yk" Yönetim Kurulu kartları, "tg" TG Üyeleri kartları (2026-11-30)
  let ykIletisimVeri = null, ykIletisimDuzen = null, ykGrup = "yk"; // ykIletisimDuzen: null | "yeni" | id
  const YK_GRUP = { yk: { adres: "#yk-iletisim", ust: "Yönetim Kurulu üyelerimize buradan ulaşabilirsiniz.", uye: "Yönetim Kurulu üyesi", gorevOrnek: "Örn. Yönetim Kurulu Başkanı, Sayman, Üye" },
    tg: { adres: "#tg-uyeleri", ust: "", uye: "TG üyesi", gorevOrnek: "Örn. TG Başkanı, TG Üyesi" } };
  async function ykIletisimAc(grup) {
    if (grup && grup !== ykGrup) { ykGrup = grup; ykIletisimVeri = null; ykIletisimDuzen = null; }
    if (ykGrup === "tg" && !toplantiGorur()) return anaAc();
    if (location.hash !== YK_GRUP[ykGrup].adres) history.replaceState(history.state, "", YK_GRUP[ykGrup].adres);
    goster("ykiletisim");
    const k = $("#ykiletisim");
    if (!ykIletisimVeri) k.innerHTML = `<p class="bos">Yükleniyor…</p>`;
    try { ykIletisimVeri = gorunum(await api("yk_iletisim_liste", { grup: ykGrup })); ykIletisimCiz(); }
    catch (e) { k.innerHTML = `<p class="hata">${kac(e.message)}</p>`; }
  }
  function ykIletisimForm(p) {
    return `<form class="kart personel-form" data-ykiletisim-form="${p?.id ?? "yeni"}">
      <h3>${p ? "Bilgileri düzenle" : `➕ ${YK_GRUP[ykGrup].uye} ekle`}</h3>
      <label>Adı soyadı<input name="ad" required maxlength="80" value="${kac(p?.ad || "")}"></label>
      <label>Görevi<input name="gorev" maxlength="80" value="${kac(p?.gorev || "")}" placeholder="${YK_GRUP[ykGrup].gorevOrnek}"></label>
      <label>Cep telefonu<input name="telefon" type="tel" inputmode="tel" maxlength="20" value="${kac(p?.telefon ? personelTel(p.telefon) : "")}" placeholder="0532 123 45 67"></label>
      ${ykGrup === "tg" ? `<input name="sira" type="hidden" value="${kac(p?.sira ?? 10)}"><p class="ipucu">TG Başkanı en üstte, öbür üyeler ada göre alfabetik sıralanır.</p>` : `<label>Sıra (küçük sayı üstte)<input name="sira" type="number" min="0" max="99" inputmode="numeric" value="${kac(p?.sira ?? (ykIletisimVeri?.kisiler.length || 0) + 1)}"></label>`}
      <div class="personel-foto-sec">
        <span class="personel-foto" data-personel-onizle>${p?.resim_url ? `<img src="${kac(p.resim_url)}" alt="">` : "👤"}</span>
        <label class="foto-dugme"><input type="file" accept="image/*" name="foto" hidden><span>📷 ${p?.resim_url ? "Fotoğrafı değiştir" : "Fotoğraf ekle"}</span></label>
        ${p?.resim_url ? `<label class="personel-resim-sil"><input type="checkbox" name="resim_sil"> Fotoğrafı kaldır</label>` : ""}
      </div>
      <div class="dugmeler">
        ${p ? `<button type="button" class="kucuk-dugme tehlike" data-ykiletisim-sil="${p.id}">🗑 Sil</button>` : ""}
        <button type="button" class="ikincil" data-ykiletisim-vazgec>Vazgeç</button>
        <button type="submit" class="ana-dugme">💾 Kaydet</button>
      </div>
    </form>`;
  }
  // TG Üyeleri: ince, sade satır (2026-12-01, kullanıcı isteği): küçük fotoğraf, ad, görev, sağda yuvarlak Ara / WhatsApp (SMS yok).
  // TG Sohbeti'nin grup bilgisi de aynı satırı kullanır (2026-12-30, YK Başkanı isteği)
  function tgSatir(p, duzenler) {
    const tel = p.telefon ? telefonUluslararasi(p.telefon) : "";
    return `<div class="tg-satir">
        <div class="tg-foto">${p.resim_url ? `<button type="button" class="personel-buyut" data-resim="${kac(p.resim_url)}" aria-label="Fotoğrafı büyüt"><img src="${kac(p.resim_url)}" alt="${kac(p.ad)}"></button>` : `<span>${kac(String(p.ad || "?").trim().charAt(0).toLocaleUpperCase("tr"))}</span>`}</div>
        <div class="tg-kim">
          <b>${kac(p.ad)}</b>
          <small>${kac(p.gorev || "")}${p.parsel ? ` · 📍 ${kac(p.parsel)} Parsel Temsilcisi` : ""}</small>
          ${p.telefon ? `<span class="tg-tel">${kac(personelTel(p.telefon))}</span>` : ""}
        </div>
        ${tel ? `<div class="tg-tuslar">
          <a class="tg-tus ara" href="tel:+${kac(tel)}" aria-label="Ara"><svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M6.6 3.5h2.6l1.3 4-1.9 1.3a11 11 0 0 0 6.6 6.6l1.3-1.9 4 1.3v2.6a2 2 0 0 1-2.2 2A16.5 16.5 0 0 1 4.6 5.7a2 2 0 0 1 2-2.2z" fill="currentColor"/></svg></a>
          <a class="tg-tus wp" href="https://wa.me/${kac(tel)}" target="_blank" rel="noopener" aria-label="WhatsApp"><svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M12 3a9 9 0 0 0-7.8 13.5L3 21l4.6-1.2A9 9 0 1 0 12 3z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><path d="M9 8.5c.3-.6.6-.6 1-.6l.6 1.5-.6.8c.5 1 1.3 1.8 2.3 2.3l.8-.6 1.5.6c0 .4 0 .7-.6 1-.8.5-2.2.2-3.6-1.1S8.5 9.3 9 8.5z" fill="currentColor"/></svg></a>
        </div>` : ""}
        ${duzenler ? `<button type="button" class="kucuk-dugme tg-duzenle" data-ykiletisim-duzenle="${p.id}" aria-label="Düzenle">✏️</button>` : ""}
      </div>`;
  }
  function ykIletisimCiz() {
    const v = ykIletisimVeri; if (!v) return;
    const kart = (p) => {
      if (ykIletisimDuzen === p.id) return ykIletisimForm(p);
      const tel = p.telefon ? telefonUluslararasi(p.telefon) : "";
      if (ykGrup === "tg") return tgSatir(p, v.duzenler && !p._salt);
      return `<div class="parsel-kart yk-kart">
        <div class="parsel-kimlik">
          <div class="parsel-resim">${p.resim_url ? `<button type="button" class="personel-buyut" data-resim="${kac(p.resim_url)}" aria-label="Fotoğrafı büyüt"><img src="${kac(p.resim_url)}" alt="${kac(p.ad)}"></button>` : "<span>👤</span>"}</div>
          <div>
            ${p.gorev ? `<small>${kac(p.gorev)}</small>` : ""}
            <b>${kac(p.ad)}</b>
            ${p.parsel ? `<span class="tg-parsel">📍 ${kac(p.parsel)} Parsel Temsilcisi</span>` : ""}
            ${p.telefon ? `<span class="parsel-tel">📞 ${kac(personelTel(p.telefon))}</span>` : ""}
          </div>
          ${v.duzenler && !p._salt ? `<button type="button" class="kucuk-dugme personel-duzenle" data-ykiletisim-duzenle="${p.id}">✏️</button>` : ""}
        </div>
        ${tel ? `<div class="parsel-dugmeler">
          <a class="parsel-ara" href="tel:+${kac(tel)}">📞 Ara</a>
          <a class="parsel-wp" href="https://wa.me/${kac(tel)}" target="_blank" rel="noopener"><span>💬</span>WhatsApp</a>
          <a class="parsel-sms" href="sms:+${kac(tel)}">✉️ SMS</a>
        </div>` : ""}
      </div>`;
    };
    // TG Üyeleri ekranında YK Başkanı ve YK üyeleri de görünür (2026-12-01, kullanıcı isteği).
    // YK kartları burada yalnız gösterilir; düzeltmesi Yönetim Kurulu kartlarından yapılır.
    // Sıra sunucudan gelir: TG Başkanı, YK Başkanı, YK üyeleri, öbür TG üyeleri alfabetik (ayrı başlık yok)
    const icerik = v.kisiler.map((p) => (p.grup === "yk" && ykGrup === "tg") ? kart({ ...p, _salt: true }) : kart(p)).join("");
    $("#ykiletisim").innerHTML = `
      ${YK_GRUP[ykGrup].ust ? `<p class="modul-alt">${YK_GRUP[ykGrup].ust}</p>` : ""}
      ${v.kisiler.length ? icerik : `<p class="bos">${v.duzenler ? `Henüz kimse eklenmedi. Aşağıdaki tuşla ${YK_GRUP[ykGrup].uye} ekleyin.` : "Bilgiler yakında eklenecek."}</p>`}
      ${v.duzenler ? (ykIletisimDuzen === "yeni" ? ykIletisimForm(null) : `<button type="button" class="ana-dugme" data-ykiletisim-yeni>➕ ${YK_GRUP[ykGrup].uye} ekle</button>`) : ""}`;
    if (ykIletisimDuzen !== null) $("#ykiletisim [data-ykiletisim-form]")?.scrollIntoView({ block: "start", behavior: "smooth" });
  }
  $("#ykiletisim").addEventListener("click", async (e) => {
    const r = e.target.closest("[data-resim]"); if (r) return resimGoster(r.dataset.resim);
    const b = e.target.closest("button"); if (!b) return;
    if (b.matches("[data-ykiletisim-yeni]")) { ykIletisimDuzen = "yeni"; ykIletisimCiz(); }
    else if (b.matches("[data-ykiletisim-duzenle]")) { ykIletisimDuzen = Number(b.dataset.ykiletisimDuzenle); ykIletisimCiz(); }
    else if (b.matches("[data-ykiletisim-vazgec]")) { ykIletisimDuzen = null; ykIletisimCiz(); }
    else if (b.matches("[data-ykiletisim-sil]")) {
      const p = ykIletisimVeri.kisiler.find((x) => x.id === Number(b.dataset.ykiletisimSil));
      if (!confirm(`${p?.ad || "Bu kişi"} listeden silinsin mi?`)) return;
      b.disabled = true;
      try { await api("yk_iletisim_sil", { id: p.id }); ykIletisimDuzen = null; mesaj("Silindi."); await ykIletisimAc(); }
      catch (err) { mesaj(err.message); b.disabled = false; }
    }
  });
  $("#ykiletisim").addEventListener("change", (e) => {
    if (e.target.name !== "foto") return;
    const f = e.target.files?.[0]; if (!f) return;
    e.target.closest("form").querySelector("[data-personel-onizle]").innerHTML = `<img src="${URL.createObjectURL(f)}" alt="">`;
    e.target.nextElementSibling.textContent = "📷 Fotoğrafı değiştir";
  });
  $("#ykiletisim").addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = e.target, d = f.querySelector("button[type=submit]");
    d.disabled = true; d.textContent = "Kaydediliyor…";
    try {
      const id = f.dataset.ykiletisimForm === "yeni" ? null : Number(f.dataset.ykiletisimForm);
      const dosya = f.foto.files?.[0];
      const resim = dosya ? await fotoYukle(await kucult(dosya, 900), "ykiletisim") : undefined;
      await api("yk_iletisim_kaydet", { grup: ykGrup, id, ad: f.ad.value, gorev: f.gorev.value, telefon: f.telefon.value, sira: Number(f.sira.value) || 0, resim, resim_sil: !!f.resim_sil?.checked });
      mesaj(id ? "Bilgiler kaydedildi." : "Eklendi.");
      ykIletisimDuzen = null;
      await ykIletisimAc();
    } catch (err) { mesaj(err.message); d.disabled = false; d.textContent = "💾 Kaydet"; }
  });
  // ---------- Genel Kurul / Bütçe: YK Başkanının eklediği PDF'ler; YK Başkanı, YK, TG ve Denetim Kurulu görür ----------
  const belgeGorur = () => ["baskan", "yonetim"].includes(oturum?.rol) || tgGibi();
  // [bölüm, simge, ad, adres, örnek başlık]; Ana Sözleşme ve Çalışma Yönetmeliği 2026-11-30'da eklendi (kullanıcı isteği)
  const BELGE_BOLUM = [["genelkurul", "📜", "Genel Kurul Kararları", "genel-kurul", "Örn. 2026 Olağan Genel Kurul Kararları"],
    ["butce", "💰", "Bütçe", "butce", "Örn. 2027 Yılı Bütçesi"],
    ["anasozlesme", "📘", "Ana Sözleşme", "ana-sozlesme", "Örn. Sporkent İşletme Kooperatifi Ana Sözleşmesi"],
    ["yonetmelik", "📗", "Çalışma Yönetmeliği", "calisma-yonetmeligi", "Örn. Personel Çalışma Yönetmeliği"]];
  const belgeAdresi = (k) => BELGE_BOLUM.find((x) => x[0] === k)?.[3] || "genel-kurul";
  // belgeTek: Genel Kurul Kararları ya da Bütçe kendi tuşundan açıldı (yalnız o bölüm, sekmesiz)
  let belgeVeri = null, belgeBolum = "genelkurul", belgeTek = false;
  async function belgelerAc(bolum) {
    if (!belgeGorur()) return anaAc();
    if (bolum !== undefined) { belgeTek = !!bolum; if (bolum) belgeBolum = bolum; }
    const adres = belgeTek ? "#" + belgeAdresi(belgeBolum) : "#belgeler";
    if (location.hash !== adres) history.replaceState(history.state, "", adres);
    goster("belgeler");
    if (!belgeVeri) $("#belgeler").innerHTML = `<p class="bos">Yükleniyor…</p>`;
    yeniSil("belgeler", ...(belgeTek ? [belgeAdresi(belgeBolum)] : BELGE_BOLUM.map((x) => x[3])));
    try { const v0 = await api("belge_liste"); belgeVeri = gorunum(v0); belgelerCiz(); if (v0.ekleyebilir) eskiBelgeOnizle(v0); }
    catch (e) { $("#belgeler").innerHTML = `<p class="hata">${kac(e.message)}</p>`; }
  }
  function belgelerCiz() {
    const v = belgeVeri; if (!v) return;
    const liste = v.belgeler.filter((b) => b.bolum === belgeBolum);
    const ad = BELGE_BOLUM.find((x) => x[0] === belgeBolum)[2];
    $("#belgeler").innerHTML = `
      ${belgeTek ? "" : `<div class="belge-sekmeler">${BELGE_BOLUM.map(([k, i, a]) => `<button type="button" class="belge-sekme sekme-${k} ${k === belgeBolum ? "secili" : ""}" data-belge-bolum="${k}"><span>${i}</span>${a}<small>${v.belgeler.filter((b) => b.bolum === k).length}</small></button>`).join("")}</div>`}
      ${liste.length ? liste.map((b) => `<div class="kart belge-kart">
          ${b.url && b.onizleme ? `<small class="belge-tarih">Eklendi: ${tarihSaat(b.created_at)}</small>` // başlık zaten ilk sayfa resminin altında yazıyor (2026-11-30)
            : `<div class="belge-ust"><span class="belge-simge">📄</span><div><b>${kac(b.baslik)}</b><small>Eklendi: ${tarihSaat(b.created_at)}</small></div></div>`}
          ${b.url && b.onizleme ? `<a class="pdf-onizleme" href="${kac(b.url)}" target="_blank" rel="noopener">
            <img src="${kac(b.onizleme)}" alt="" loading="lazy"><span class="pdf-ad">📄 ${kac(b.baslik)}<small>Tamamını açmak için dokunun</small></span></a>` : ""}
          <div class="belge-dugmeler">
            ${b.url ? (b.onizleme ? "" : `<a class="ana-dugme belge-ac" href="${kac(b.url)}" target="_blank" rel="noopener">📄 PDF'i aç</a>`) : `<span class="ipucu">Dosya açılamadı.</span>`}
            ${v.ekleyebilir ? `<button type="button" class="kucuk-dugme tehlike" data-belge-sil="${b.id}">🗑 Sil</button>` : ""}
          </div>
        </div>`).join("") : `<p class="bos">${kac(ad)} bölümüne henüz belge eklenmedi.</p>`}
      ${v.ekleyebilir ? `<form class="kart belge-form" data-belge-form>
          <h3>➕ ${kac(ad)} bölümüne PDF ekle</h3>
          <label>Başlık<input name="baslik" required maxlength="150" placeholder="${kac(BELGE_BOLUM.find((x) => x[0] === belgeBolum)[4])}"></label>
          <label class="foto-dugme"><input type="file" name="dosya" accept="application/pdf,.pdf" hidden><span>📎 PDF seç</span></label>
          <p class="ipucu" data-belge-secilen hidden></p>
          <p class="ipucu">Eklediğiniz belge YK, TG ve Denetim Kurulu üyelerine bildirim olarak gider.</p>
          <button type="submit" class="ana-dugme">💾 Ekle</button>
        </form>` : ""}`;
  }
  $("#belgeler").addEventListener("click", async (e) => {
    const bb = e.target.closest("[data-belge-bolum]");
    if (bb) { belgeBolum = bb.dataset.belgeBolum; return belgelerCiz(); }
    const s = e.target.closest("[data-belge-sil]"); if (!s) return;
    const b = belgeVeri.belgeler.find((x) => x.id === Number(s.dataset.belgeSil));
    if (!confirm(`“${b?.baslik || "Bu belge"}” silinsin mi?`)) return;
    s.disabled = true;
    try { await api("belge_sil", { id: b.id }); mesaj("Belge silindi."); await belgelerAc(); }
    catch (err) { mesaj(err.message); s.disabled = false; }
  });
  $("#belgeler").addEventListener("change", (e) => {
    if (e.target.name !== "dosya") return;
    const f = e.target.files?.[0], p = $("#belgeler [data-belge-secilen]");
    if (!f) { p.hidden = true; return; }
    if (!/\.pdf$/i.test(f.name) && f.type !== "application/pdf") { mesaj("Yalnızca PDF ekleyebilirsiniz."); e.target.value = ""; p.hidden = true; return; }
    p.textContent = `Seçilen: ${f.name} (${(f.size / 1048576).toFixed(1)} MB)`; p.hidden = false;
    const bas = e.target.closest("form").baslik; if (!bas.value) bas.value = f.name.replace(/\.pdf$/i, "");
  });
  $("#belgeler").addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = e.target, d = f.querySelector("button[type=submit]"), dosya = f.dosya.files?.[0];
    if (!dosya) return mesaj("Önce PDF dosyasını seçin.");
    if (dosya.size > 50 * 1048576) return mesaj("Dosya çok büyük (en fazla 50 MB).");
    d.disabled = true; d.textContent = "Yükleniyor…";
    try {
      // İlk sayfa görsel olarak kartta görünür (duyurulardaki gibi)
      let onizleme = null;
      try { d.textContent = "İlk sayfa hazırlanıyor…"; onizleme = await onizlemeYukle("belge", (await pdfOnizle(dosya)).resim); } catch {}
      d.textContent = "Yükleniyor…";
      const { yol, adres } = await api("yukleme_adresi", { tur: "belge", uzanti: "pdf" });
      const r = await fetch(adres, { method: "PUT", headers: { "Content-Type": "application/pdf", "x-upsert": "false" }, body: dosya });
      if (!r.ok) throw new Error("PDF yüklenemedi, tekrar deneyin.");
      await api("belge_ekle", { bolum: belgeBolum, baslik: f.baslik.value, yol, ...(onizleme ? { onizleme } : {}) });
      mesaj("Belge eklendi. YK, TG ve Denetim Kurulu üyelerine bildirildi.");
      await belgelerAc();
    } catch (err) { mesaj(err.message); d.disabled = false; d.textContent = "💾 Ekle"; }
  });
  // Önizlemesi olmayan eski belgeler: YK Başkanı bölümü açınca ilk sayfaları bir kez çizilip yüklenir
  async function eskiBelgeOnizle(v) {
    const eksik = (v.belgeler || []).filter((b) => b.url && !b.onizleme && !pdfDenenen.has("b" + b.id));
    let oldu = false;
    for (const b of eksik) {
      pdfDenenen.add("b" + b.id);
      try { const o = await pdfOnizle(b.url); const yol = await onizlemeYukle("belge", o.resim); await api("belge_onizleme", { id: b.id, onizleme: yol }); oldu = true; } catch {}
    }
    if (oldu && !$("#ekran-belgeler").hidden) belgelerAc();
  }
  // ---------- SMS ile doğrulama: ortak kaydı ve Hesap Özeti ----------
  // Ortağın ekranı: kodu bekler / girer. amac: "kayit" (bekleme ekranı) ya da "hesap" (Hesap Özeti)
  // Özel davetle gelen kişinin YK Başkanına göndereceği hazır SMS
  const baskanaSms = () => `sms:${smsTel(oturum?.baskan_tel)}${iosCihaz ? "&" : "?"}body=${encodeURIComponent(`Sayın YK Başkanım, ben ${oturum?.ad || ""}${oturum?.unvan ? ` (${oturum.unvan})` : ""}. Sporkent Asistan giriş kodumu rica ederim.`)}`;
  function smsKodFormu(durum, amac) {
    const bsk = amac === "kayit" && !!oturum?.sms_baskan; // YK Başkanının özel davetiyle gelen: kodu YK Başkanı gönderir
    const neden = bsk && oturum?.kisisel ? `👑 Giriş kodu isteğiniz <b>YK Başkanına</b> iletildi. YK Başkanı, <b>telefonunuza</b> SMS ile 6 haneli bir giriş kodu gönderecek.${oturum?.baskan_tel ? `<a class="ikincil baskana-sms" href="${kac(baskanaSms())}">📩 YK Başkanına SMS yaz</a>` : ""}`
      : bsk ? "👑 YK Başkanının özel davetiyle katılıyorsunuz. YK Başkanı, <b>telefonunuza</b> SMS ile 6 haneli bir giriş kodu gönderecek."
      : amac === "kayit"
      ? "Bilgileriniz kooperatif kayıtlarıyla eşleşti. Güvenliğiniz için muhasebe, <b>kooperatifte kayıtlı telefonunuza</b> SMS ile 6 haneli bir giriş kodu gönderecek."
      : "Kişisel bilgilerinizi korumak için hesap özetiniz, telefonunuz bir kez doğrulandıktan sonra açılır. Muhasebe, <b>kooperatifte kayıtlı telefonunuza</b> SMS ile 6 haneli bir kod gönderir.";
    if (durum === "yok") return `<div class="kart sms-kutu"><h2>🔒 Telefon doğrulaması</h2><p>${neden}</p>
      <button type="button" class="ana-dugme" data-hesap-iste>📩 Doğrulama kodu iste</button>
      <p class="sms-mesai">🕘 Muhasebe kodları <b>mesai saatleri içinde</b> gönderir; mesai dışındaki isteğin kodu bir sonraki mesai gününde gelir.</p>
      <p class="ipucu">Kodu yalnızca bir kez girersiniz; sonra hesap özetiniz bu telefonda hep açılır.</p></div>`;
    const bitti = durum === "suresi_doldu" || durum === "kilitli";
    return `<div class="kart sms-kutu"><h2>📩 SMS giriş kodu</h2>
      ${durum === "gonderildi" ? "" : `<p>${neden}</p>`}
      <p class="sms-durum ${durum}">${durum === "gonderildi" ? "✅ Kodunuz SMS ile gönderildi. Telefonunuza gelen kodu yazın."
        : durum === "suresi_doldu" ? "⌛ Kodun süresi doldu (3 saat). Aşağıdan yeni kod isteyin."
        : durum === "kilitli" ? "⛔ Çok fazla yanlış deneme yapıldı. Yeni kod isteyin."
        : `⏳ Talebiniz ${bsk ? "YK Başkanına" : "muhasebeye"} iletildi. SMS gelince kodu buraya yazın.`}</p>
      ${bitti ? "" : `<form data-sms-form data-amac="${amac}">
        <label class="sms-kod-etiket" for="sms-kod-${amac}">👇 SMS'teki 6 haneli kodu buraya yazın</label>
        <input id="sms-kod-${amac}" name="kod" class="sms-kod" type="text" inputmode="numeric" pattern="[0-9 ]*" autocomplete="one-time-code" maxlength="7" placeholder="● ● ● ● ● ●" aria-label="SMS kodu">
        <button type="submit" class="ana-dugme">✔ Kodu gir</button>
      </form>`}
      <button type="button" class="${bitti ? "ana-dugme" : "metin-dugme"}" data-sms-tekrar>${bitti ? "📩 Yeni kod iste" : "Kod gelmedi mi? Yeniden iste"}</button>
      ${durum === "gonderildi" ? `<p class="sms-neden">${neden}</p>` : ""}
      ${bsk ? "" : `<p class="sms-mesai">🕘 Muhasebe kodları <b>mesai saatleri içinde</b> gönderir. Mesai dışında ya da tatil gününde yaptığınız başvurunun kodu <b>bir sonraki mesai gününde</b> gelir.</p>`}
      <p class="ipucu">🔒 Kooperatif bu kodu sizden telefonla ya da mesajla <b>asla istemez</b>. Kodu kimseyle paylaşmayın.</p></div>`;
  }
  document.addEventListener("submit", async (e) => {
    const f = e.target.closest("[data-sms-form]"); if (!f) return;
    e.preventDefault();
    // iPhone ana ekran uygulamasında boş kutu uyarısı görünmüyordu: açık mesaj ve kutuya odak (2026-12-14)
    if (f.kod.value.replace(/\D/g, "").length !== 6) { mesaj("Önce SMS ile gelen 6 haneli kodu kutuya yazın."); f.kod.focus(); return; }
    const d = f.querySelector("button[type=submit]"); if (d.disabled) return; d.disabled = true; d.textContent = "⏳ Kontrol ediliyor…";
    try {
      const r = await api("sms_kod_dogrula", { kod: f.kod.value });
      if (f.dataset.amac === "kayit") {
        clearInterval(bekleZamani);
        Object.assign(oturum, { durum: "onayli", sms: undefined }); sakla.koy("sk_oturum", oturum);
        await basla(); mesaj("Telefonunuz doğrulandı. Hoş geldiniz.");
      } else { mesaj("Telefonunuz doğrulandı."); await muavinAc(); }
    } catch (err) { mesaj(err.message); d.disabled = false; d.textContent = "✔ Kodu gir"; f.kod.select(); }
  });
  // Klavye açılınca kod kutusu arkasında kalıyordu (2026-12-16, müdürün telefonu): kutu üst bandın hemen altına kaydırılır
  // iPhone'da bu kaydırma kapalı (2026-12-19, ortağın iPhone 17'si): iPhone kutuyu klavyenin üstüne kendisi getiriyor;
  // ikisi birbiriyle yarışınca kod kutusu sürekli yer değiştirip yanıp sönüyor, dokunulamıyordu.
  function smsKutuGoster() {
    if (iosCihaz) return;
    const i = document.activeElement; if (!i?.matches?.(".sms-kod")) return;
    document.body.classList.add("kod-yaziliyor"); // altta kaydıracak yer açar
    const hedef = (window.visualViewport?.offsetTop || 0) + $(".ust").getBoundingClientRect().height + 48, fark = i.getBoundingClientRect().top - hedef;
    if (Math.abs(fark) > 8) window.scrollBy(0, fark);
  }
  document.addEventListener("focusin", (e) => { if (e.target.matches?.(".sms-kod") && !iosCihaz) for (const ms of [0, 250, 600, 1000]) setTimeout(smsKutuGoster, ms); });
  window.visualViewport?.addEventListener("resize", smsKutuGoster);
  // ---------- Klavye: her ekranda yazı kutusu klavyenin üstünde kalır (2026-12-16) ----------
  // TG Sohbeti kendi ölçüsünü, SMS kodu kendi kaydırmasını kullanır. iPhone kutuyu kendisi gösterir; orada yalnız görünmüyorsa kaydırılır.
  const yaziKutusu = (e) => !!e?.matches?.("textarea, [contenteditable=true], input:not([type=checkbox]):not([type=radio]):not([type=file]):not([type=date]):not([type=time]):not([type=month]):not([type=datetime-local]):not([type=range]):not([type=color]):not([type=button]):not([type=submit])")
    && !e.readOnly && !e.matches(".sms-kod") && !e.closest("#ekran-tgsohbet");
  let tamBoy = 0, tamEn = 0, kutuZaman = [];
  function klavyeOlc() {
    const v = window.visualViewport; if (!v || masaustu || v.scale > 1.01) return 0;
    if (v.width !== tamEn) { tamEn = v.width; tamBoy = 0; }
    tamBoy = Math.max(tamBoy, v.height, yaziKutusu(document.activeElement) ? window.innerHeight : 0);
    const acik = yaziKutusu(document.activeElement) && tamBoy - v.height > 120;
    const ortu = acik && androidCihaz ? Math.max(0, Math.round(window.innerHeight - v.height - v.offsetTop)) : 0; // ekranın klavyenin altında kalan kısmı
    document.documentElement.style.setProperty("--klavye", ortu + "px");
    document.body.classList.toggle("klavye-acik", acik && androidCihaz); document.documentElement.style.removeProperty("--perde-alt");
    return acik ? tamBoy - v.height : 0;
  }
  function kutuyuGoster(sonDeneme) {
    const i = document.activeElement; if (masaustu || !yaziKutusu(i) || (window.visualViewport?.scale || 1) > 1.01) return;
    const acik = klavyeOlc(); if (!acik && !(sonDeneme && androidCihaz)) return;
    const v = window.visualViewport, bant = $(".ust").getBoundingClientRect(), yapisik = i.closest(".wa-yaz");
    if (yapisik && acik) return; // alta sabit yazma kutusu --klavye ile yukarı çıkar
    const ust = Math.max((v?.offsetTop || 0), i.closest(".perde") ? 0 : bant.bottom) + 10;
    // Telefon klavyenin boyunu bildirmiyorsa ekranın alt yarısı kapalı sayılır
    const alt = (acik ? v.offsetTop + v.height : window.innerHeight * .5) - 14, r = i.getBoundingClientRect();
    if (r.top >= ust && (r.bottom <= alt || r.top <= ust + 40)) return;
    const boy = Math.min(r.height, alt - ust), fark = r.top - (ust + Math.max(0, (alt - ust - boy) / 3));
    if (!acik) { document.body.classList.add("klavye-acik"); document.documentElement.style.setProperty("--perde-alt", "45vh"); }
    let k = i.parentElement; while (k && k !== document.body && !(/auto|scroll/.test(getComputedStyle(k).overflowY) && k.scrollHeight > k.clientHeight + 4)) k = k.parentElement;
    (k && k !== document.body ? k : window).scrollBy(0, fark);
  }
  document.addEventListener("focusin", (e) => {
    kutuZaman.forEach(clearTimeout); kutuZaman = [];
    if (yaziKutusu(e.target)) kutuZaman = [[300], [650], [1000, true]].map(([ms, son]) => setTimeout(() => kutuyuGoster(son), ms));
  });
  document.addEventListener("focusout", () => setTimeout(() => { if (!yaziKutusu(document.activeElement)) klavyeOlc(); }, 150));
  window.visualViewport?.addEventListener("resize", () => { klavyeOlc(); kutuyuGoster(); });
  window.visualViewport?.addEventListener("scroll", klavyeOlc);
  klavyeOlc();

  // 6 rakam yazılınca (ya da SMS'ten otomatik doldurulunca) kod kendiliğinden gönderilir
  document.addEventListener("input", (e) => {
    const i = e.target.closest?.("[data-sms-form] .sms-kod"); if (!i) return;
    if (i.value.replace(/\D/g, "").length === 6) i.form.requestSubmit();
  });
  document.addEventListener("click", async (e) => {
    const t = e.target.closest("[data-sms-tekrar], [data-hesap-iste]"); if (!t) return;
    t.disabled = true;
    try {
      if (t.matches("[data-hesap-iste]")) { await api("hesap_dogrulama_iste"); mesaj("Talebiniz muhasebeye iletildi. SMS gelince kodu girin."); return muavinAc(); }
      const r = await api("sms_kod_tekrar");
      mesaj(oturum?.sms_baskan ? "YK Başkanına yeniden haber verildi." : "Muhasebeye yeniden haber verildi.");
      if (!$("#ekran-muavin").hidden) return muavinAc();
      smsBekleCiz(r.durum);
    } catch (err) { mesaj(err.message); t.disabled = false; }
  });
  // Bekleme ekranında SMS kodu bölümü
  function smsBekleCiz(durum) {
    oturum.sms = durum; sakla.koy("sk_oturum", oturum);
    const k = $("#bekle-sms"); if (!k) return;
    // Kişi kodu yazarken ekran yenilenirse yazdığı silinmesin, klavye kapanmasın
    const eski = k.querySelector(".sms-kod"), yazi = eski?.value || "", odakta = !!eski && document.activeElement === eski;
    k.innerHTML = smsKodFormu(durum, "kayit"); k.hidden = false;
    const yeni = k.querySelector(".sms-kod");
    if (yeni && yazi) yeni.value = yazi;
    if (yeni && odakta) yeni.focus({ preventScroll: true });
    $("#ekran-bekle").classList.add("sms-bekle");
    $("#bekle-metin").hidden = true; $("#bekle-not").hidden = true; $("#bekle-temsilci").innerHTML = "";
    $("#bekle-baslik").textContent = "Telefon doğrulaması";
  }

  // Muhasebe ve YK Başkanı: kod bekleyen ortaklar; tek tuşla kod üretilir, telefonun mesaj uygulaması hazır metinle açılır
  let smsVeri = null;
  async function smsKodlariAc() {
    if (!["muhasebe", "baskan", "mudur"].includes(oturum?.rol)) return anaAc();
    if (location.hash !== "#smskod") history.replaceState(history.state, "", "#smskod");
    goster("smskod");
    if (!smsVeri) $("#smskod").innerHTML = `<p class="bos">Yükleniyor…</p>`;
    try { smsVeri = await api("sms_bekleyenler"); smsKodlariCiz(); }
    catch (e) { $("#smskod").innerHTML = `<p class="hata">${kac(e.message)}</p>`; }
  }
  const smsTel = (t) => { const d = String(t || "").replace(/\D/g, ""); return String(t || "").startsWith("+") ? "+" + d : d.startsWith("0") ? "+90" + d.slice(1) : "+90" + d; };
  const smsImza = (v) => JSON.stringify([(v?.engelliler || []).map((x) => x.no), (v?.bekleyenler || []).map((t) => [t.id, t.gonderildi]), (v?.dogrulananlar || []).length, v?.dogrulananlar?.[0]?.dogrulandi_at]);
  // Ekran açıkken liste kendiliğinden yenilenir: kodu giren ya da süresi dolan kişi kalkar, yeni istek gelir
  setInterval(async () => {
    if ($("#ekran-smskod").hidden || document.visibilityState !== "visible" || !smsVeri) return;
    try { const v = await api("sms_bekleyenler"), degisti = smsImza(v) !== smsImza(smsVeri); if ($("#ekran-smskod").hidden) return; smsVeri = v; if (degisti) smsKodlariCiz(); } catch {}
  }, 20000);
  function smsKodlariCiz() {
    const v = smsVeri;
    // Yeni üretilmiş kod, liste yenilenirken ekrandan silinmesin
    const hazir = new Map([...document.querySelectorAll("#smskod [data-sms-talep]")].map((k) => [k.dataset.smsTalep, k.querySelector("[data-sms-hazir]").innerHTML]).filter((x) => x[1]));
    $("#smskod").innerHTML = `
      <button class="geri geri-tam" type="button" data-geri-yk><span class="geri-ok" aria-hidden="true">←</span> Geri</button>
      ${v.gonderebilir === false ? `<p class="ipucu">Kod bekleyen ortakları buradan izlersiniz; kodu muhasebe ya da YK Başkanı gönderir.</p>` : ""}
      <p class="ipucu" ${v.gonderebilir === false ? "hidden" : ""}>Bilgileri kooperatif kayıtlarıyla eşleşen ortaklar burada bekler. “Kodu gönder”e basın: kod üretilir ve telefonunuzun mesaj uygulaması, ortağın <b>kooperatifte kayıtlı</b> numarası ve hazır metinle açılır; yalnızca “Gönder”e basarsınız. Kod <b>3 saat</b> geçerlidir; bu sürede girilmezse istek buradan kendiliğinden kalkar, kişi isterse yeniden kod ister. <b>Kodu asla başka bir numaraya göndermeyin.</b> Numarası değişen ortağın önce kooperatif kaydı düzeltilmelidir.</p>
      ${v.bekleyenler.length ? v.bekleyenler.map((t) => `<div class="kart sms-talep ${t.gonderildi ? "gonderildi" : ""}" data-sms-talep="${t.id}">
          <div class="sms-talep-ust"><b>${t.ortak_no ? `${kac(t.ortak_no)} No'lu Ortak` : t.tg_id ? "🔑 Kişisel link" : "👑 Davetliniz"}</b><span class="sms-amac">${t.amac === "kayit" ? "🆕 Programa katılım" : "📒 Hesap Özeti"}</span></div>
          ${t.tg_id ? `<p class="sms-ozel">🔑 Kişisel linkiyle giriş kodu istiyor · yalnız siz görürsünüz, muhasebe görmez</p>` : t.yalniz_baskan ? `<p class="sms-ozel">👑 Özel davetinizle geldi · yalnız siz görürsünüz, muhasebe görmez</p>` : ""}
          <div>${kac(t.ad)}${t.telefon ? ` · 📞 ${kac(t.telefon)}` : ""}</div>
          ${t.tg_id && !t.telefon ? `<p class="sms-uyari">“Kodu gönder”e basınca mesaj uygulaması açılır; alıcı olarak <b>${kac(t.ad)}</b> kişisini rehberinizden seçin.</p>` : t.eslesti === false ? `<p class="sms-uyari">⚠️ Yazdığı telefon kooperatif kaydıyla <b>eşleşmiyor</b>. Kodu bu numaraya değil, ortağın <b>kooperatifte kayıtlı numarasına</b> gönderin.</p>` : ""}
          <small class="ipucu">İstek: ${tarihSaat(t.created_at)}${t.gonderildi ? ` · Kod gönderildi: ${tarihSaat(t.gonderildi_at)} (${kac(t.gonderen)})` : ""}</small>
          ${t.gonderildi ? `<p class="sms-bekliyor">✅ Kod gönderildi, girmesi bekleniyor. Saat <b>${saatYazisi(t.son)}</b> olana kadar girmezse bu istek kendiliğinden kalkar.</p>` : ""}
          <div class="sms-hazir" data-sms-hazir></div>
          ${v.gonderebilir === false ? "" : `<div class="dugmeler">
            <button type="button" class="kucuk-dugme tehlike" data-sms-reddet="${t.id}">Reddet</button>
            <button type="button" class="ana-dugme" data-sms-uret="${t.id}">📩 ${t.gonderildi ? "Yeni kod gönder" : "Kodu gönder"}</button>
          </div>
          ${oturum?.rol === "baskan" && t.amac === "kayit" && t.ortak_no ? `<button type="button" class="kucuk-dugme engelle-dugme engelle-tam" data-sms-engelle="${t.id}">🚫 Engelle (bir daha başvuramasın)</button>` : ""}`}
        </div>`).join("") : `<p class="bos">Kod bekleyen ortak yok. 👍</p>`}
      ${v.dogrulananlar.length ? `<details class="sms-gecmis"><summary>Son doğrulananlar (${v.dogrulananlar.length})</summary>
        ${v.dogrulananlar.map((x) => `<div class="sms-gecmis-satir">✅ ${x.ortak_no ? `${kac(x.ortak_no)} No'lu Ortak` : x.tg_id ? `🔑 ${kac(x.ad || "")}` : `Davetli ${kac(x.ad || "")}`} · ${x.amac === "kayit" ? "katılım" : "hesap özeti"} · ${tarihSaat(x.dogrulandi_at)}${x.gonderen ? ` · kodu gönderen: ${kac(x.gonderen)}` : ""}</div>`).join("")}</details>` : ""}
      ${v.engelliler ? `<div class="kart sms-engel">
        <h3>🚫 Engellenen ortaklar (${v.engelliler.length})</h3>
        <p class="ipucu">Buradaki ortaklar ve yakınları programa <b>katılamaz</b>; başvururlarsa talepleri size gelmez. Bu numarayla zaten içeride olan etkilenmez. Engeli kaldırınca yeniden başvurabilirler.</p>
        <form class="engel-ekle" id="engel-ekle"><input name="no" inputmode="numeric" maxlength="4" placeholder="Ortak no" aria-label="Engellenecek ortak numarası" required><button type="submit" class="kucuk-dugme engelle-dugme">🚫 Engelle</button></form>
        ${v.engelliler.length ? v.engelliler.map((x) => `<div class="sms-engel-satir"><div><b>${kac(x.no)} No'lu Ortak</b>${x.ad ? ` · ${kac(x.ad)}` : ""}<small class="ipucu">Engel: ${tarihSaat(x.tarih)}</small></div>
          <button type="button" class="kucuk-dugme" data-engel-kaldir="${kac(x.no)}">Engeli kaldır</button></div>`).join("") : `<p class="bos">Engellenen ortak yok.</p>`}
      </div>` : ""}`;
    for (const [id, h] of hazir) { const k = $(`#smskod [data-sms-talep="${id}"] [data-sms-hazir]`); if (k) k.innerHTML = h; }
  }
  $("#smskod").addEventListener("click", async (e) => {
    const u = e.target.closest("[data-sms-uret]");
    if (u) {
      u.disabled = true;
      try {
        const r = await api("sms_kod_uret", { id: Number(u.dataset.smsUret) });
        // Telefonu kayıtla eşleşmeyen (davet koduyla gelen) talepte numara hazır getirilmez: kayıttaki numara seçilir
        const talep = smsVeri.bekleyenler.find((x) => x.id === Number(u.dataset.smsUret));
        const eslesti = talep?.eslesti !== false;
        const tel = eslesti ? smsTel(r.telefon) : "", govde = encodeURIComponent(r.metin);
        const href = `sms:${tel}${iosCihaz ? "&" : "?"}body=${govde}`;
        u.closest("[data-sms-talep]").querySelector("[data-sms-hazir]").innerHTML = `
          <div class="sms-kod-goster">Kod: <b>${kac(r.kod.slice(0, 3))} ${kac(r.kod.slice(3))}</b>${eslesti ? ` · ${kac(r.telefon)}` : ""}</div>
          <a class="ana-dugme sms-gonder" href="${kac(href)}">📲 Mesaj uygulamasını aç ve gönder</a>
          <small class="ipucu">${eslesti ? `Mesaj uygulaması açılmazsa kodu ${kac(r.telefon)} numarasına kendiniz yazıp gönderin.` : talep?.tg_id ? `⚠️ Alıcı olarak <b>${kac(talep.ad)}</b> kişisini rehberinizden seçin.` : "⚠️ Alıcı olarak ortağın <b>kooperatifte kayıtlı numarasını</b> siz seçin."}</small>`;
        location.href = href; // çoğu telefonda mesaj uygulaması hemen açılır
        u.textContent = "📩 Yeni kod gönder"; u.disabled = false;
      } catch (err) { mesaj(err.message); u.disabled = false; }
      return;
    }
    const en = e.target.closest("[data-sms-engelle]");
    if (en) {
      const talep = smsVeri.bekleyenler.find((x) => x.id === Number(en.dataset.smsEngelle));
      if (!confirm(`${talep?.ortak_no ?? ""} No'lu Ortak engellensin mi?\n\nTalebi reddedilir ve bu numarayla programa katılamaz. Engeli istediğiniz zaman bu ekranın altındaki listeden kaldırabilirsiniz.`)) return;
      en.disabled = true;
      try { await api("katilim_engelle", { id: Number(en.dataset.smsEngelle) }); mesaj("Engellendi."); await smsKodlariAc(); }
      catch (err) { mesaj(err.message); en.disabled = false; }
      return;
    }
    const kl = e.target.closest("[data-engel-kaldir]");
    if (kl) {
      if (!confirm(`${kl.dataset.engelKaldir} No'lu Ortağın engeli kaldırılsın mı? Programa yeniden başvurabilir.`)) return;
      kl.disabled = true;
      try { await api("katilim_engel_kaldir", { ortak_no: Number(kl.dataset.engelKaldir) }); mesaj("Engel kaldırıldı."); await smsKodlariAc(); }
      catch (err) { mesaj(err.message); kl.disabled = false; }
      return;
    }
    const r = e.target.closest("[data-sms-reddet]");
    if (r) {
      if (!confirm("Bu talep reddedilsin mi? Katılım talebiyse o telefonun kaydı silinir; gerçek ortak yeniden başvurabilir.")) return;
      try { await api("sms_reddet", { id: Number(r.dataset.smsReddet) }); mesaj("Talep reddedildi."); await smsKodlariAc(); }
      catch (err) { mesaj(err.message); }
    }
  });
  $("#smskod").addEventListener("submit", async (e) => {
    if (e.target.id !== "engel-ekle") return;
    e.preventDefault();
    const no = Number(String(e.target.no.value).replace(/\D/g, ""));
    if (!(no >= 1 && no <= 9999)) return mesaj("Ortak numarasını doğru yazın.");
    if (!confirm(`${no} No'lu Ortak engellensin mi? Bu numarayla programa katılamaz.`)) return;
    const b = e.target.querySelector("button"); b.disabled = true;
    try { await api("katilim_engelle", { ortak_no: no }); mesaj("Engellendi."); await smsKodlariAc(); }
    catch (err) { mesaj(err.message); b.disabled = false; }
  });
  // ---------- Tam ekran resim: iki parmakla büyütülür; telefonun geri tuşu da kapatır ----------
  let resimHarita = null;
  // kaydet: TG Sohbeti'nde fotoğrafı telefona kaydetme tuşu (2026-12-01, kullanıcı isteği)
  async function resimGoster(url, { kaydet = false } = {}) {
    const kutu = $("#resim-gorucu"); kutu.hidden = false; document.body.classList.add("gorucu-acik");
    const kd = $("#resim-kaydet"); kd.hidden = !kaydet; kd.dataset.url = url; kd.disabled = false;
    $("#resim-paylas").dataset.url = url; paylasimDosyasi(url).catch(() => {});
    history.pushState({ ...(history.state || {}), resim: 1 }, "", location.hash || "#");
    let L; try { L = await leaflet(); } catch (e) { mesaj(e.message); return resimKapat(); }
    const img = new Image(); img.src = url;
    try { await img.decode(); } catch { mesaj("Resim açılamadı."); return resimKapat(); }
    if (kutu.hidden) return;
    if (resimHarita) { resimHarita.remove(); resimHarita = null; }
    const sinir = [[0, 0], [img.naturalHeight, img.naturalWidth]];
    const h = L.map($("#resim-gorucu-alan"), { crs: L.CRS.Simple, attributionControl: false, zoomControl: false, zoomSnap: 0, zoomDelta: 0.5,
      maxBounds: [[-img.naturalHeight * 0.2, -img.naturalWidth * 0.2], [img.naturalHeight * 1.2, img.naturalWidth * 1.2]], maxBoundsViscosity: 0.9 });
    L.imageOverlay(url, sinir).addTo(h);
    // Telefonun genişliğine tam sığan en büyük hali: resim ekran genişliğinde, üstten başlar; aşağı kaydırılır.
    // Tamamını görmek için iki parmakla küçültülebilir, okumak için 4 kata kadar büyütülür.
    const sigdir = () => {
      h.invalidateSize();
      const { x: W, y: H } = h.getSize(); if (!W || !H) return;
      const genislik = Math.log2(W / img.naturalWidth), tamami = Math.min(genislik, Math.log2(H / img.naturalHeight));
      h.setMinZoom(tamami); h.setMaxZoom(genislik + 2);
      const yari = (H / 2) / Math.pow(2, genislik);
      h.setView([Math.max(img.naturalHeight - yari, img.naturalHeight / 2), img.naturalWidth / 2], genislik, { animate: false });
    };
    sigdir(); requestAnimationFrame(() => setTimeout(sigdir, 60));
    resimHarita = h;
  }
  function resimKapat(geriden) {
    const kutu = $("#resim-gorucu"); if (kutu.hidden) return;
    kutu.hidden = true; document.body.classList.remove("gorucu-acik");
    if (resimHarita) { resimHarita.remove(); resimHarita = null; }
    if (!geriden && history.state?.resim) history.back();
  }
  $("#resim-kapat").addEventListener("click", () => resimKapat());
  // Fotoğrafı telefona kaydet: iPhone'da paylaş menüsü ("Resmi Kaydet"), öbürlerinde İndirilenler'e iner (galeride görünür)
  $("#resim-kaydet").addEventListener("click", async (e) => {
    const d = e.currentTarget; if (d.disabled) return;
    d.disabled = true; const eski = d.textContent; d.textContent = "⏳ Kaydediliyor…";
    await dosyaKaydet(d.dataset.url);
    d.disabled = false; d.textContent = eski;
  });
  $("#resim-paylas").addEventListener("click", (e) => dosyaPaylas(e.currentTarget.dataset.url));

  // ---------- Resim ve belge paylaşma (2026-12-23, YK Başkanı isteği) ----------
  // Telefonun kendi "Resmi paylaş" menüsü WhatsApp'a sayfanın adresini (github…) de yazıyordu. Artık resme ya da belgeye
  // uzun basınca (büyütülmüş hâlde de) programın kendi menüsü açılır ve yalnız dosyanın kendisi paylaşılır, adres eklenmez.
  const paylasimOnbellek = new Map(); // adres -> Promise<File>
  const UZANTI = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif", "application/pdf": "pdf" };
  const dosyaAdiYap = (tip) => { const z = new Date(), iki = (n) => String(n).padStart(2, "0");
    return `Sporkent-${z.getFullYear()}${iki(z.getMonth() + 1)}${iki(z.getDate())}-${iki(z.getHours())}${iki(z.getMinutes())}${iki(z.getSeconds())}.${UZANTI[tip] || "jpg"}`; };
  function paylasimDosyasi(url, ad) {
    if (!url) return Promise.reject(new Error("Dosya yok."));
    if (!paylasimOnbellek.has(url)) {
      const p = fetch(url).then((r) => { if (!r.ok) throw new Error(); return r.blob(); })
        .then((b) => { const tip = b.type || (/\.pdf(\?|$)/i.test(url) ? "application/pdf" : "image/jpeg");
          const temiz = ad ? ad.replace(/[\\/:*?"<>|]+/g, " ").trim() : "";
          return new File([b], temiz ? (/\.[a-z0-9]{2,4}$/i.test(temiz) ? temiz : `${temiz}.${UZANTI[tip] || "pdf"}`) : dosyaAdiYap(tip), { type: tip }); });
      p.catch(() => paylasimOnbellek.delete(url));
      paylasimOnbellek.set(url, p);
      if (paylasimOnbellek.size > 12) paylasimOnbellek.delete(paylasimOnbellek.keys().next().value);
    }
    return paylasimOnbellek.get(url);
  }
  async function dosyaPaylas(url, ad) {
    try {
      const dosya = await paylasimDosyasi(url, ad);
      if (navigator.canShare?.({ files: [dosya] })) { await navigator.share({ files: [dosya] }); return; }
      dosyaParcaIndir(dosya); mesaj("Bu cihaz doğrudan paylaşamıyor; dosya indirildi. WhatsApp'ta 📎 ile ekleyin.");
    } catch (err) {
      if (err?.name === "AbortError") return;
      // Dosya inerken dokunuşun süresi geçtiyse: dosya artık hazır, ikinci dokunuşta paylaşım menüsü açılır
      if (err?.name === "NotAllowedError") return mesaj("Hazır. Paylaşmak için bir kez daha dokunun.");
      mesaj("Paylaşılamadı, tekrar deneyin.");
    }
  }
  function dosyaParcaIndir(dosya) {
    const a = document.createElement("a"); a.href = URL.createObjectURL(dosya); a.download = dosya.name;
    document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  }
  // Telefona kaydet: iPhone'da paylaş menüsü ("Resmi Kaydet"), öbürlerinde İndirilenler'e iner (galeride görünür)
  async function dosyaKaydet(url, ad) {
    try {
      const dosya = await paylasimDosyasi(url, ad);
      if (/iPhone|iPad|iPod/.test(navigator.userAgent) && navigator.canShare?.({ files: [dosya] })) {
        try { await navigator.share({ files: [dosya] }); } catch (err) { if (err?.name !== "AbortError") throw err; }
      } else { dosyaParcaIndir(dosya); mesaj("Telefonunuza kaydedildi (İndirilenler / Galeri)."); }
    } catch { mesaj("Kaydedilemedi, tekrar deneyin."); }
  }
  // Uzun basınca açılan menü: Paylaş · Telefona kaydet · Vazgeç
  let paylasMenuSaat = 0;
  function paylasMenu(url, ad, pdf) {
    if (!url || document.querySelector(".paylas-menu-perde")) return;
    paylasMenuSaat = Date.now(); navigator.vibrate?.(25);
    paylasimDosyasi(url, ad).catch(() => {});
    const p = document.createElement("div"); p.className = "wa-menu-perde paylas-menu-perde";
    p.innerHTML = `<div class="wa-menu" role="dialog">
      <button type="button" class="wa-menu-satir" data-pm="paylas"><span>📤</span>${pdf ? "Belgeyi paylaş (WhatsApp…)" : "Resmi paylaş (WhatsApp…)"}</button>
      <button type="button" class="wa-menu-satir" data-pm="kaydet"><span>⬇️</span>Telefona kaydet</button>
      <button type="button" class="wa-menu-satir vazgec" data-pm="kapat">Vazgeç</button></div>`;
    p.addEventListener("click", (e) => {
      if (Date.now() - paylasMenuSaat < 450) return; // parmağı kaldırınca menü hemen kapanmasın
      const k = e.target.closest("[data-pm]")?.dataset.pm;
      if (e.target !== p && !k) return;
      p.remove();
      if (k === "paylas") dosyaPaylas(url, ad); else if (k === "kaydet") dosyaKaydet(url, ad);
    });
    document.body.append(p);
  }
  // Uzun basılabilen resimler: programdaki büyütülebilen resimler, Gün Sonu resimleri ve büyütülmüş resim.
  // TG Sohbeti balonlarının kendi menüsü var (orada da "Paylaş" satırı eklendi).
  function paylasHedef(el) {
    // PDF belgeleri (Duyurular, Belgeler, Muhasebe…): uzun basınca belgenin kendisi paylaşılır
    const a = el?.closest?.("a[href]");
    if (a && !a.closest(".sohbet-mesaj") && pdfMi(a)) return { url: a.href, pdf: true,
      ad: a.querySelector(".pdf-ad, .dosya-ad, .wa-dosya-ad")?.childNodes[0]?.textContent?.replace(/^📄\s*/, "").trim() || "Belge" };
    const img = el?.closest?.("img"); if (!img) return null;
    if (img.closest("#resim-gorucu")) return { url: $("#resim-paylas").dataset.url };
    if (img.closest(".sohbet-mesaj")) return null;
    const b = img.closest("[data-resim]"); if (b) return { url: b.dataset.resim };
    return null;
  }
  let paylasBasili = null, paylasXY = null;
  document.addEventListener("contextmenu", (e) => {
    const h = paylasHedef(e.target); if (!h) return;
    e.preventDefault(); e.stopPropagation(); clearTimeout(paylasBasili);
    paylasMenu(h.url, h.ad, h.pdf);
  }, true);
  document.addEventListener("touchstart", (e) => {
    clearTimeout(paylasBasili); paylasBasili = null;
    if (e.touches.length !== 1) return;
    const h = paylasHedef(e.target); if (!h) return;
    paylasXY = [e.touches[0].clientX, e.touches[0].clientY];
    paylasBasili = setTimeout(() => paylasMenu(h.url, h.ad, h.pdf), 650);
  }, { passive: true, capture: true });
  document.addEventListener("touchmove", (e) => {
    if (!paylasBasili) return;
    const t = e.touches[0];
    if (e.touches.length > 1 || Math.hypot(t.clientX - paylasXY[0], t.clientY - paylasXY[1]) > 12) { clearTimeout(paylasBasili); paylasBasili = null; }
  }, { passive: true, capture: true });
  for (const o of ["touchend", "touchcancel"]) document.addEventListener(o, () => { clearTimeout(paylasBasili); paylasBasili = null; }, { passive: true, capture: true });
  // Uzun basma bitince altındaki resim ayrıca büyütülmesin
  document.addEventListener("click", (e) => {
    if (Date.now() - paylasMenuSaat < 700 && !e.target.closest(".paylas-menu-perde")) { e.preventDefault(); e.stopPropagation(); }
  }, true);
  window.addEventListener("popstate", () => resimKapat(true));

  // ---------- Uygulama içi PDF görüntüleyici (2026-12-01, kullanıcı isteği) ----------
  // Duyuru, belge, muhasebe, sohbet… hangi PDF açılırsa açılsın telefonun kendi görüntüleyicisi yerine burada açılır;
  // sol üstteki "✕ Kapat" sabit durur, kaybolmaz. Büyütme iki parmakla ya da + / − tuşlarıyla; geri tuşu da kapatır.
  let pdfBelge = null, pdfGozcu = null, pdfOlcek = 1, pdfNo = 0;
  const PDF_OLCEKLER = [1, 1.5, 2, 3];
  function pdfMi(a) {
    if (!a?.href || a.hasAttribute("download")) return false;
    if (a.matches(".pdf-onizleme, .paylasim-pdf.dosya-pdf, .belge-ac, .muavin-ac, [data-pdf]")) return true;
    try { return /\.pdf$/i.test(new URL(a.href, location.href).pathname); } catch { return false; }
  }
  document.addEventListener("click", (e) => {
    const a = e.target.closest("a[href]"); if (!a || !pdfMi(a) || e.defaultPrevented) return;
    e.preventDefault();
    const ad = a.querySelector(".pdf-ad, .dosya-ad, .wa-dosya-ad")?.childNodes[0]?.textContent?.replace(/^📄\s*/, "").trim() || "PDF";
    pdfGoster(a.href, ad);
  }, true);
  async function pdfGoster(url, baslik) {
    const kutu = $("#pdf-gorucu"), alan = $("#pdf-sayfalar"), no = ++pdfNo;
    kutu.hidden = false; document.body.classList.add("gorucu-acik");
    $("#pdf-baslik").textContent = baslik || "PDF";
    const pp = $("#pdf-paylas"); pp.dataset.url = url; pp.dataset.ad = baslik || "Belge"; paylasimDosyasi(url, pp.dataset.ad).catch(() => {});
    alan.innerHTML = `<p class="pdf-yukleniyor">Yükleniyor…</p>`; pdfOlcek = 1; alan.style.width = "100%"; $("#pdf-alan").scrollTo(0, 0);
    history.pushState({ ...(history.state || {}), pdf: 1 }, "", location.hash || "#");
    try {
      const lib = await pdfjsAl();
      const doc = await lib.getDocument({ url }).promise;
      if (no !== pdfNo || kutu.hidden) { doc.destroy(); return; }
      pdfBelge = doc; alan.innerHTML = "";
      const ilk = (await doc.getPage(1)).getViewport({ scale: 1 });
      for (let i = 1; i <= doc.numPages; i++) {
        const d = document.createElement("div"); d.className = "pdf-sayfa"; d.dataset.sayfa = i;
        d.style.aspectRatio = `${ilk.width} / ${ilk.height}`; alan.append(d);
      }
      // Yalnız ekrana yakın sayfalar çizilir, uzaklaşanlar boşaltılır (telefon belleği dolmasın)
      pdfGozcu = new IntersectionObserver((ler) => ler.forEach((g) => g.isIntersecting ? pdfSayfaCiz(g.target, no) : pdfSayfaBosalt(g.target)), { root: $("#pdf-alan"), rootMargin: "150% 0px" });
      alan.querySelectorAll(".pdf-sayfa").forEach((d) => pdfGozcu.observe(d));
    } catch {
      if (no !== pdfNo) return;
      alan.innerHTML = `<div class="pdf-hata"><p>PDF burada açılamadı.</p><a class="ana-dugme" href="${kac(url)}" target="_blank" rel="noopener" download>📄 Telefonda aç</a></div>`;
    }
  }
  $("#pdf-paylas").addEventListener("click", (e) => dosyaPaylas(e.currentTarget.dataset.url, e.currentTarget.dataset.ad));
  async function pdfSayfaCiz(d, no) {
    if (!pdfBelge || d.dataset.cizili === String(pdfOlcek)) return;
    const olcek = pdfOlcek; d.dataset.cizili = String(olcek);
    try {
      const s = await pdfBelge.getPage(Number(d.dataset.sayfa));
      if (no !== pdfNo) return;
      const v1 = s.getViewport({ scale: 1 });
      d.style.aspectRatio = `${v1.width} / ${v1.height}`;
      const px = Math.min(2600, d.clientWidth * (window.devicePixelRatio || 1) * 1.25);
      const v = s.getViewport({ scale: px / v1.width });
      const c = document.createElement("canvas"); c.width = Math.round(v.width); c.height = Math.round(v.height);
      const cx = c.getContext("2d"); cx.fillStyle = "#fff"; cx.fillRect(0, 0, c.width, c.height);
      await s.render({ canvasContext: cx, viewport: v }).promise;
      if (no !== pdfNo || d.dataset.cizili !== String(olcek)) return;
      d.querySelector("canvas")?.remove(); d.append(c);
    } catch { delete d.dataset.cizili; }
  }
  function pdfSayfaBosalt(d) { const c = d.querySelector("canvas"); if (c) { c.width = c.height = 0; c.remove(); } delete d.dataset.cizili; }
  function pdfYakinlastir(yeni, merkezX = 0.5, merkezY = 0.5) {
    yeni = Math.max(1, Math.min(3, yeni)); if (Math.abs(yeni - pdfOlcek) < 0.01) return;
    const a = $("#pdf-alan"), sx = (a.scrollLeft + a.clientWidth * merkezX) / a.scrollWidth, sy = (a.scrollTop + a.clientHeight * merkezY) / a.scrollHeight;
    pdfOlcek = yeni; $("#pdf-sayfalar").style.width = `${yeni * 100}%`;
    a.scrollLeft = sx * a.scrollWidth - a.clientWidth * merkezX; a.scrollTop = sy * a.scrollHeight - a.clientHeight * merkezY;
    clearTimeout(pdfYakinlastir.z);
    pdfYakinlastir.z = setTimeout(() => { if (!pdfGozcu) return; $("#pdf-sayfalar").querySelectorAll(".pdf-sayfa").forEach((d) => { pdfGozcu.unobserve(d); pdfGozcu.observe(d); }); }, 250);
  }
  $("#pdf-gorucu").addEventListener("click", (e) => {
    const y = e.target.closest("[data-pdf-yakin]"); if (!y) return;
    pdfYakinlastir(Number(y.dataset.pdfYakin) > 0 ? (PDF_OLCEKLER.find((o) => o > pdfOlcek + 0.01) ?? 3) : ([...PDF_OLCEKLER].reverse().find((o) => o < pdfOlcek - 0.01) ?? 1));
  });
  // İki parmakla büyütme: sayfanın kendisi büyümez (Kapat tuşu ekrandan kaçmasın), yalnız belge büyür
  (() => {
    const a = $("#pdf-alan"); let ilk = 0, ilkOlcek = 1, mx = 0.5, my = 0.5;
    const ara = (t) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
    a.addEventListener("touchstart", (e) => { if (e.touches.length === 2) { ilk = ara(e.touches); ilkOlcek = pdfOlcek; const r = a.getBoundingClientRect();
      mx = ((e.touches[0].clientX + e.touches[1].clientX) / 2 - r.left) / r.width; my = ((e.touches[0].clientY + e.touches[1].clientY) / 2 - r.top) / r.height; } }, { passive: true });
    a.addEventListener("touchmove", (e) => { if (e.touches.length === 2 && ilk) { e.preventDefault(); pdfYakinlastir(ilkOlcek * ara(e.touches) / ilk, mx, my); } }, { passive: false });
    a.addEventListener("touchend", (e) => { if (e.touches.length < 2) ilk = 0; }, { passive: true });
  })();
  function pdfKapat(geriden) {
    const kutu = $("#pdf-gorucu"); if (kutu.hidden) return;
    kutu.hidden = true; pdfNo++; document.body.classList.remove("gorucu-acik");
    pdfGozcu?.disconnect(); pdfGozcu = null;
    $("#pdf-sayfalar").querySelectorAll(".pdf-sayfa").forEach(pdfSayfaBosalt); $("#pdf-sayfalar").innerHTML = "";
    pdfBelge?.destroy(); pdfBelge = null;
    if (!geriden && history.state?.pdf) history.back();
  }
  $("#pdf-kapat").addEventListener("click", () => pdfKapat());
  window.addEventListener("popstate", () => pdfKapat(true));


  // ---------- Yönetim iş programı ----------
  const AYLAR = ["Ocak", "Şubat", "Mart", "Nisan", "Mayıs", "Haziran", "Temmuz", "Ağustos", "Eylül", "Ekim", "Kasım", "Aralık"];
  const GUNLER = ["Pazartesi", "Salı", "Çarşamba", "Perşembe", "Cuma", "Cumartesi", "Pazar"];
  const TEKRAR = { yok: "", gunluk: "Her gün", haftalik: "Her hafta", aylik: "Her ay", hafta: "Bu hafta her gün (pazar hariç)" };
  const tGun = (t) => new Date(t + "T00:00:00Z");
  const tYaz = (d) => d.toISOString().slice(0, 10);
  const tEkle = (t, n) => tYaz(new Date(tGun(t).getTime() + n * 864e5));
  const haftaGunu = (t) => (tGun(t).getUTCDay() + 6) % 7; // pazartesi 0
  const ayinGunu = (t) => tGun(t).getUTCDate();
  const ayinSonGunu = (t) => new Date(Date.UTC(tGun(t).getUTCFullYear(), tGun(t).getUTCMonth() + 1, 0)).getUTCDate();
  const uzunTarih = (t) => `${ayinGunu(t)} ${AYLAR[tGun(t).getUTCMonth()]} ${tGun(t).getUTCFullYear()}, ${GUNLER[haftaGunu(t)]}`;
  // İş Programı (2026-12-09, kullanıcı isteği; örnek: is-programi.html): üstte "Yapılacak iş + Başlangıç + Bitiş + Ekle",
  // altında tarihe göre kendiliğinden sıralanan liste. Her işte ✔ (yapıldı), 📅 (tarihleri seç) ve × (sil).
  // "Listeyi göster": sıra numaralı tablo, WhatsApp'ta gönder ve PDF kaydet.
  let progVeri = [], progAcik = {}, progListe = false;
  const ipKisa = (t) => `${ayinGunu(t)} ${AYLAR[tGun(t).getUTCMonth()].slice(0, 3)} ${tGun(t).getUTCFullYear()}`;
  const ipSon = (x) => x.bitis || x.tarih;
  const ipFark = (a, b) => Math.round((tGun(a) - tGun(b)) / 864e5);
  const ipAralik = (x, k) => { if (!x.tarih) return x.suresiz ? "–" : "Tarih seçilmedi"; const f = k ? ipKisa : uzunTarih; return ipSon(x) !== x.tarih ? `${f(x.tarih)} – ${f(ipSon(x))}` : f(x.tarih); };
  const ipGunSayi = (x) => x.tarih ? ipFark(ipSon(x), x.tarih) + 1 : 0;
  function ipDurum(x) {
    if (!x.tarih || x.yapildi_at) return "";
    const h = bugun(), sb = ipFark(x.tarih, h), se = ipFark(ipSon(x), h);
    if (se < 0) return `${-se} gün geçti`;
    if (sb <= 0) return se === 0 ? "bugün son gün" : `devam ediyor · ${se} gün kaldı`;
    return sb === 1 ? "yarın başlıyor" : `${sb} gün sonra başlıyor`;
  }
  function ipSinif(x) {
    if (x.yapildi_at) return "bit"; if (!x.tarih) return "tarihsiz";
    const h = bugun(); if (ipFark(ipSon(x), h) < 0) return "gec"; if (ipFark(x.tarih, h) <= 0) return "bug"; return "";
  }
  const ipSira = (a, b) => {
    if (!a.tarih && !b.tarih) return a.id - b.id; if (!a.tarih) return 1; if (!b.tarih) return -1;
    return a.tarih.localeCompare(b.tarih) || ipSon(a).localeCompare(ipSon(b)) || a.id - b.id;
  };
  // Görülmemiş yeni iş (kırmızı yanıp sönen) en üstte; görüldükten sonra tarih sırasındaki yerini alır
  const ipSirali = () => progVeri.slice().sort((a, b) => (progVurgu.has(b.id) - progVurgu.has(a.id)) || (!!a.yapildi_at - !!b.yapildi_at) || ipSira(a, b));

  // YK Başkanı İş Programı'na Veri Girişi'nden girer (2026-12-21); öbür yerden açınca liste ve "Yapıldı" işareti
  const progSade = () => baskanGorunum();
  async function programAc() {
    if (!gorevGorur()) return;
    if (!veriGirisi) { if ($("#ekran-yksaha").hidden) { ykFiltre = "acik"; return ykSahaAc(); } return progYukle(); }
    if (location.hash !== "#program") history.replaceState(history.state, "", "#program");
    goster("program");
    if (!$("#program").innerHTML) $("#program").innerHTML = `<p class="bos">Yükleniyor…</p>`;
    try {
      progVeri = (await api("program_liste")).kayitlar || []; programCiz();
      // Bildirim gelen işe kaydır (bir kez)
      const v = !vurguGitti && $("#program .ip-vurgu"); if (v) { vurguGitti = true; setTimeout(() => v.scrollIntoView({ behavior: "smooth", block: "center" }), 150); }
    }
    catch (e) { $("#program").innerHTML = `<p class="hata">${kac(e.message)}</p>`; }
  }

  function ipSatir(x) {
    const n = ipGunSayi(x), d = ipDurum(x);
    return `<li class="ip-is ${ipSinif(x)}${progVurgu.has(x.id) ? " ip-vurgu" : ""}" data-prog-is="${x.id}">
      <div class="ip-satir">
        <input type="checkbox" data-prog-tik="${x.id}" ${x.yapildi_at ? "checked" : ""} aria-label="Yapıldı">
        <div class="ip-ic"><div class="ip-ad">${kac(x.baslik)}</div>
          <div class="ip-gn">${kac(ipAralik(x))}${n > 1 ? ` · ${n} gün` : ""}${d ? ` · ${d}` : ""}</div>
          <div class="ip-kim">${x.yapildi_at ? `✅ Yapan: ${kac(x.yapan || "—")} · ${tarihSaat(x.yapildi_at)}` : `Giren: ${kac(x.ekleyen || "")}`}</div></div>
        ${x.yapildi_at || progSade() ? "" : `<button type="button" class="ip-i" data-prog-takvim="${x.id}" aria-label="Tarihleri seç">📅</button>`}
        ${x.silebilir && !progSade() ? `<button type="button" class="ip-i" data-prog-sil="${x.id}" aria-label="Sil">×</button>` : ""}
      </div>
      ${progAcik[x.id] && !x.yapildi_at ? `<div class="ip-duz">
        <label>Başlangıç<input type="date" data-prog-bas="${x.id}" value="${x.tarih || ""}"></label>
        <label>Bitiş<input type="date" data-prog-bit="${x.id}" value="${x.bitis || x.tarih || ""}" min="${x.tarih || ""}"></label>
      </div>` : ""}
    </li>`;
  }
  const progFormHtml = () => `<form id="prog-form" class="ip-ekle">
        <textarea name="baslik" rows="2" maxlength="1000" placeholder="Yapılacak iş" required></textarea>
        <div class="ip-r">
          <label>Başlangıç<input type="date" name="tarih"></label>
          <label>Bitiş<input type="date" name="bitis"></label>
          <button class="ana-dugme" type="submit">Ekle</button>
        </div>
      </form>`;
  function programCiz() {
    if (!$("#ekran-yksaha").hidden) return ykSahaCiz();
    if (progListe) return ipListeCiz();
    const ac = progVeri.filter((x) => !x.yapildi_at).length;
    $("#program").innerHTML = `
      <button class="geri geri-tam" data-geri-yk><span class="geri-ok" aria-hidden="true">←</span> Geri</button>
      <div class="ip-ust"><h2>İş Emri</h2><button type="button" class="ikincil" data-prog-liste>Listeyi göster</button></div>
      ${progVurgu.size && progVeri.some((x) => progVurgu.has(x.id)) ? `<p class="ip-vurgu-not">🔴 Yeni iş en üstte kırmızı yanıp sönüyor. Üstüne dokununca söner; sonra tarih sırasındaki yerine geçer.</p>` : ""}
      ${progSade() ? `<p class="ipucu">İş eklemek, tarih değiştirmek ve silmek için: Ana sayfa → ⚙️ Ayarlar ve Veri Girişi → 📅 İş Emri.</p>` : progFormHtml()}
      ${progVeri.length ? `<p class="ip-ozet">${ac} açık iş, ${progVeri.length - ac} tamamlanan</p>
        <ul class="ip-l">${ipSirali().map(ipSatir).join("")}</ul>` : `<p class="bos">Henüz iş kalemi yok. Yukarıdan ekleyebilirsiniz.</p>`}`;
  }
  // ---- Liste görünümü: tablo, WhatsApp, PDF
  // Veri Girişi'nde yalnız oradan girilenler, İş Emri ekranında bütün işler listelenir
  const ipDizi = () => (veriGirisi ? progVeri.slice() : [...progVeri, ...kayitlar.filter((k) => k.gizli).map((k) => {
    const bitis = k.son_tarih?.slice(0, 10) || null, acilis = k.baslangic || new Date(k.created_at).toLocaleDateString("sv-SE", { timeZone: "Europe/Istanbul" });
    return { id: k.id, baslik: `${k.yer}: ${k.sorun}`, tarih: bitis && (acilis < bitis ? acilis : bitis), bitis, suresiz: !bitis, yapildi_at: k.durum === "tamam" ? k.kapanis_at || k.created_at : null }; })]).sort(ipSira);
  function ipWaMetin() {
    const z = new Date(), b = `${z.getFullYear()}-${String(z.getMonth() + 1).padStart(2, "0")}-${String(z.getDate()).padStart(2, "0")}`;
    // WhatsApp'ta düzenli görünsün (2026-12-12): her iş tek paragraf (satır sonları birleşir), altında tarih satırı, aralarında boş satır.
    // "1. " ile başlayan satırları WhatsApp liste yapıp girintiyi bozduğu için numara kalın "*1)*" yazılır.
    const tek = (t) => String(t || "").replace(/\s+/g, " ").trim();
    return `*Sporkent İş Emirleri*\n_${ipKisa(b)} itibarıyla_\n` + ipDizi().map((x, i) =>
      `\n*${i + 1})* ${tek(x.baslik)}\n📅 ${ipAralik(x, true)}${ipGunSayi(x) > 1 ? ` · ${ipGunSayi(x)} gün` : ""}${x.yapildi_at ? " · ✅ Tamamlandı" : ""}\n`).join("");
  }
  function ipListeCiz() {
    const dizi = ipDizi();
    $("#program").innerHTML = `
      <div class="ip-ust"><h2>İş Emri Listesi</h2><button type="button" class="ikincil" data-prog-geri><span class="geri-ok" aria-hidden="true">←</span> Geri</button></div>
      <div class="ip-r ip-paylas">
        <a class="ana-dugme" href="https://wa.me/?text=${encodeURIComponent(ipWaMetin())}" target="_blank" rel="noopener">WhatsApp'ta gönder</a>
        <button type="button" class="ikincil" data-prog-pdf>PDF kaydet</button>
      </div>
      ${dizi.length ? `<table class="ip-tablo"><thead><tr><th>Sıra</th><th>İş</th><th>Tarih</th><th>Gün</th><th>Durum</th></tr></thead><tbody>
        ${dizi.map((x, i) => `<tr class="${x.yapildi_at ? "bit" : ""}"><td class="n">${i + 1}</td><td>${kac(x.baslik)}</td><td>${kac(ipAralik(x, true))}</td><td>${x.tarih ? ipGunSayi(x) : "–"}</td><td>${x.yapildi_at ? "Tamam" : "Açık"}</td></tr>`).join("")}
      </tbody></table>` : `<p class="bos">Listelenecek iş kalemi yok.</p>`}
      <p class="ipucu">"WhatsApp'ta gönder" listeyi yazı olarak WhatsApp'a aktarır; kişiyi seçip gönderirsiniz. PDF dosyası yalnızca "PDF kaydet" ile telefona kaydedilir.</p>`;
  }
  // PDF: sayfalar tuvalde çizilir, jsPDF ile PDF'e konur (Türkçe harfler bozulmaz)
  let jsPdfYuk = null;
  const jsPdfAl = () => jsPdfYuk ||= new Promise((ok, red) => {
    if (window.jspdf) return ok(window.jspdf);
    const s = document.createElement("script"); s.src = "https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js";
    s.onload = () => ok(window.jspdf); s.onerror = () => { jsPdfYuk = null; red(new Error("PDF aracı yüklenemedi. İnternet bağlantınızı kontrol edip tekrar deneyin.")); };
    document.head.append(s);
  });
  function ipSatirlar(cx, metin, w) {
    const out = []; let cur = "";
    for (let wd of String(metin).split(/\s+/)) {
      const dene = cur ? cur + " " + wd : wd;
      if (cx.measureText(dene).width <= w) { cur = dene; continue; }
      if (cur) out.push(cur);
      while (cx.measureText(wd).width > w) { let k = wd.length; while (k > 1 && cx.measureText(wd.slice(0, k)).width > w) k--; out.push(wd.slice(0, k)); wd = wd.slice(k); }
      cur = wd;
    }
    if (cur) out.push(cur); return out.length ? out : [""];
  }
  async function ipPdf() {
    const { jsPDF } = await jsPdfAl();
    const W = 1240, H = 1754, M = 90, FS = 27, LH = 38, PAD = 14, F = "Arial, Helvetica, sans-serif", dizi = ipDizi();
    const kol = [{ h: "Sıra", w: 80 }, { h: "İş", w: 0 }, { h: "Tarih", w: 380 }, { h: "Gün", w: 80 }, { h: "Durum", w: 150 }];
    kol[1].w = W - 2 * M - kol[0].w - kol[2].w - kol[3].w - kol[4].w;
    const sayfalar = []; let cv, cx, y;
    const baslik = () => { cx.fillStyle = "#eef1f5"; cx.fillRect(M, y, W - 2 * M, 50); cx.fillStyle = "#44505e"; cx.font = `bold 23px ${F}`; let x = M; kol.forEach((k) => { cx.fillText(k.h, x + PAD, y + 13); x += k.w; }); y += 50; };
    const yeni = (ilk) => {
      cv = document.createElement("canvas"); cv.width = W; cv.height = H; cx = cv.getContext("2d");
      cx.fillStyle = "#fff"; cx.fillRect(0, 0, W, H); cx.textBaseline = "top"; y = M;
      if (ilk) {
        cx.fillStyle = "#1d2733"; cx.font = `bold 46px ${F}`; cx.fillText("Sporkent İş Emirleri", M, y); y += 64;
        const z = new Date(); cx.font = `24px ${F}`; cx.fillStyle = "#6b7785"; cx.fillText("Hazırlanma tarihi: " + z.toLocaleDateString("tr-TR", { day: "numeric", month: "long", year: "numeric", weekday: "long" }), M, y); y += 46;
      }
      baslik(); sayfalar.push(cv);
    };
    yeni(true);
    dizi.forEach((x, i) => {
      cx.font = `${FS}px ${F}`;
      const hucre = [String(i + 1), x.baslik, ipAralik(x, true), x.tarih ? String(ipGunSayi(x)) : "-", x.yapildi_at ? "Tamamlandı" : "Açık"];
      const ls = hucre.map((c, k) => ipSatirlar(cx, c, kol[k].w - 2 * PAD));
      const h = Math.max(...ls.map((a) => a.length)) * LH + 2 * PAD;
      if (y + h > H - M - 30) { yeni(false); cx.font = `${FS}px ${F}`; }
      let xx = M; cx.fillStyle = x.yapildi_at ? "#6b7785" : "#1d2733";
      ls.forEach((a, k) => { a.forEach((s, j) => cx.fillText(s, xx + PAD, y + PAD + j * LH)); xx += kol[k].w; });
      y += h; cx.strokeStyle = "#dde2e8"; cx.lineWidth = 2; cx.beginPath(); cx.moveTo(M, y); cx.lineTo(W - M, y); cx.stroke();
    });
    sayfalar.forEach((p, i) => { const c = p.getContext("2d"); c.fillStyle = "#6b7785"; c.font = `22px ${F}`; c.textBaseline = "top"; c.fillText(`${i + 1} / ${sayfalar.length}`, W - M - 70, H - M + 10); });
    const doc = new jsPDF({ unit: "mm", format: "a4", orientation: "portrait" });
    sayfalar.forEach((p, i) => { if (i) doc.addPage(); doc.addImage(p.toDataURL("image/jpeg", 0.92), "JPEG", 0, 0, 210, 297); });
    return doc.output("blob");
  }

  const progTikla = async (e) => {
    const t = e.target;
    const vi = t.closest(".ip-vurgu"); if (vi) { progVurgu.delete(Number(vi.dataset.progIs)); vi.classList.remove("ip-vurgu"); if (!$("#program .ip-vurgu")) $("#program .ip-vurgu-not")?.remove(); }
    if (t.closest("[data-prog-liste]")) { progListe = true; programCiz(); return window.scrollTo(0, 0); }
    if (t.closest("[data-prog-geri]")) { progListe = false; return veriGirisi ? programCiz() : ykSahaAc(); }
    const pdf = t.closest("[data-prog-pdf]");
    if (pdf) {
      if (!ipDizi().length) return mesaj("Önce iş kalemi ekleyin.");
      pdf.disabled = true; pdf.textContent = "Hazırlanıyor…";
      try {
        const blob = await ipPdf(), ad = `Sporkent Is Emirleri ${bugun()}.pdf`, dosya = new File([blob], ad, { type: "application/pdf" });
        if (/iPhone|iPad|iPod/.test(navigator.userAgent) && navigator.canShare?.({ files: [dosya] })) {
          try { await navigator.share({ files: [dosya] }); } catch (err) { if (err?.name !== "AbortError") throw err; }
        } else {
          const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = ad;
          document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 10000);
          mesaj("PDF telefonunuza kaydedildi (İndirilenler).");
        }
      } catch (err) { mesaj(err.message || "PDF kaydedilemedi."); }
      pdf.disabled = false; pdf.textContent = "PDF kaydet";
      return;
    }
    const tk = t.closest("[data-prog-takvim]");
    if (tk) { const id = Number(tk.dataset.progTakvim); progAcik[id] = !progAcik[id]; return programCiz(); }
    const sil = t.closest("[data-prog-sil]");
    if (sil) {
      const x = progVeri.find((y) => y.id === Number(sil.dataset.progSil));
      if (!confirm(`“${x?.baslik || "Bu iş"}” silinsin mi?`)) return;
      sil.disabled = true;
      try { await api("program_sil", { id: x.id }); mesaj("Silindi."); await programAc(); }
      catch (err) { mesaj(err.message); sil.disabled = false; }
    }
  };
  const progDegis = async (e) => {
    const i = e.target;
    // Yeni iş formu: başlangıç seçilince bitiş en az o gün olur
    if (i.form?.id === "prog-form" && i.name === "tarih") { const s = i.form.bitis; if (!s.value || s.value < i.value) s.value = i.value; s.min = i.value; return; }
    const tik = i.closest("[data-prog-tik]");
    if (tik) {
      const geri = !tik.checked;
      if (geri && !confirm("“Yapıldı” işareti geri alınsın mı? İş yeniden açık işlere döner.")) { tik.checked = true; return; }
      tik.disabled = true;
      try {
        await api("program_yapildi", { id: Number(tik.dataset.progTik), geri });
        mesaj(geri ? "Geri alındı." : "Yapıldı olarak işaretlendi. Yönetim, müdür ve şefe bildirildi.");
        await programAc();
      } catch (err) { mesaj(err.message); tik.checked = geri; tik.disabled = false; }
      return;
    }
    const b = i.closest("[data-prog-bas], [data-prog-bit]"); if (!b) return;
    const x = progVeri.find((y) => y.id === Number(b.dataset.progBas || b.dataset.progBit)); if (!x) return;
    let bas = x.tarih || "", bit = x.bitis || x.tarih || "";
    if (b.dataset.progBas) { bas = b.value; if (!bas) bit = ""; else if (!bit || bit < bas) bit = bas; }
    else { bit = b.value; if (!bas && bit) bas = bit; if (bit && bit < bas) bit = bas; if (!bit) bit = bas; }
    b.disabled = true;
    try { await api("program_tarih", { id: x.id, tarih: bas || null, bitis: bit || null }); x.tarih = bas || null; x.bitis = bit || null; programCiz(); }
    catch (err) { mesaj(err.message); b.disabled = false; }
  };
  const progEkle = async (e) => {
    if (e.target.id !== "prog-form") return;
    e.preventDefault();
    const f = e.target, d = f.querySelector("button[type=submit]");
    let bas = f.tarih.value, bit = f.bitis.value;
    if (!bas && bit) bas = bit; if (bas && (!bit || bit < bas)) bit = bas;
    d.disabled = true; d.textContent = "…";
    try {
      await api("program_ekle", { baslik: f.baslik.value, tarih: bas || null, bitis: bit || null, tekrar: "yok" });
      mesaj("İş eklendi. Yönetim, müdür ve şefe bildirildi.");
      await programAc();
      $("#prog-form [name=baslik]")?.focus();
    } catch (err) { mesaj(err.message); d.disabled = false; d.textContent = "Ekle"; }
  };
  $("#program").addEventListener("click", progTikla); $("#program").addEventListener("change", progDegis); $("#program").addEventListener("submit", progEkle);
  // ---------- Saha Takip Raporu (aylık, yalnızca YK Başkanı) ----------
  // Her ayın son günü akşam 20.00'de sunucu hazırlar ve YK Başkanına bildirir; istenirse şimdi de hazırlanır.
  const ayAdi = (ay) => `${AYLAR[Number(ay.slice(5, 7)) - 1]} ${ay.slice(0, 4)}`;
  async function faaliyetAc() {
    if (!yonetici()) return;
    if (location.hash !== "#faaliyet") history.replaceState(history.state, "", "#faaliyet");
    goster("faaliyet");
    if (!$("#faaliyet").innerHTML) $("#faaliyet").innerHTML = `<p class="bos">Yükleniyor…</p>`;
    try { faaliyetCiz(await api("faaliyet_raporlari")); }
    catch (e) { $("#faaliyet").innerHTML = `<p class="hata">${kac(e.message)}</p>`; }
  }
  const RAPOR_TUR = [["tum", "📑", "Saha Takip Raporu", "Saha Takip ve YK Saha Takip'teki bütün işler + İş Programı"],
    ["yk", "🗂️", "YK Saha Takip Raporu", "Yalnızca YK Saha Takip işleri + İş Programı"],
    ["saha", "🛠️", "Saha Takip Raporu (Ortak Bildirimleri)", "Yalnızca ortakların Saha Takip'e bildirdiği işler"]];
  let faaliyetTur = "tum", faaliyetVeri = null, raporDosya = null;
  const raporPaylasMetni = (tur, ay, url) => `Sporkent İşletme Kooperatifi\n${ayAdi(ay)} ${RAPOR_TUR.find((x) => x[0] === tur)[2]} (PDF):\n${url}`;
  function faaliyetCiz(v = faaliyetVeri) {
    faaliyetVeri = v;
    const [, ikon, ad, acik] = RAPOR_TUR.find((x) => x[0] === faaliyetTur);
    $("#faaliyet").innerHTML = `
      <button class="geri geri-tam" data-geri-yk><span class="geri-ok" aria-hidden="true">←</span> Geri</button>
      <div class="faaliyet-turler">${RAPOR_TUR.map(([k, i, a]) => `<button type="button" class="faaliyet-tur tur-${k} ${k === faaliyetTur ? "secili" : ""}" data-faaliyet-tur="${k}"><span>${i}</span>${a}</button>`).join("")}</div>
      <p class="ipucu"><b>${ikon} ${ad}:</b> ${acik}. Raporlarda bildiren ve yapan kişilerin adları yazmaz; fotoğraflar ve notlar vardır. Her ayın son günü akşam 20.00'de üç rapor birden kendiliğinden hazırlanır ve size bildirim gelir.</p>
      ${v.raporlar.length ? v.raporlar.map((r) => {
        const sl = r.silinecek?.[faaliyetTur], url = sl === "silindi" ? null : r.linkler?.[faaliyetTur];
        return `<div class="faaliyet-satir">
          <div><b>${ayAdi(r.ay)} ${ad}</b><small>Hazırlandı: ${tarihSaat(r.olusturma)}</small></div>
          ${url ? `<a class="faaliyet-ac" href="${kac(url)}" target="_blank" rel="noopener" data-faaliyet-gordu="${r.ay}">📄 Aç</a>
          ${sl ? `<small class="silinir-not">🗑️ ${kac(tarihSaat(sl))} sonrasında programdan silinecek</small>` : ""}
          <button type="button" class="ana-dugme faaliyet-yenile" data-faaliyet-kaydet="${r.ay}">⬇️ Telefona kaydet</button>
          <div class="faaliyet-paylas">
            <a class="davet-dugme wa" href="https://wa.me/?text=${encodeURIComponent(raporPaylasMetni(faaliyetTur, r.ay, url))}" target="_blank" rel="noopener" data-faaliyet-gordu="${r.ay}" data-paylas="1">WhatsApp ile paylaş</a>
</div>`
          : sl === "silindi" ? `<small class="faaliyet-yok">🗑️ Baktığınız için programdan silindi. İsterseniz yeniden hazırlayabilirsiniz.</small>` : `<small class="faaliyet-yok">Bu rapor henüz hazırlanmadı; aşağıdaki düğmeyle hazırlayın.</small>`}
          <button type="button" class="ikincil faaliyet-yenile" data-faaliyet-hazirla="${r.ay}">🔄 ${r.ay === v.bu_ay ? "Bugüne kadarki hâliyle yeniden hazırla" : "Yeniden hazırla"}</button>
        </div>`;
      }).join("") : `<p class="bos">Henüz hazır rapor yok.</p>`}
      ${v.raporlar.some((r) => r.ay === v.bu_ay) ? "" : `<button type="button" class="ana-dugme" data-faaliyet-hazirla="${v.bu_ay}">🔄 ${ayAdi(v.bu_ay)} raporlarını şimdi hazırla</button>
      <small class="ipucu">Ay bitmeden hazırlarsanız o güne kadar yapılanlar girer; ayın son günü raporlar yeniden, eksiksiz hazırlanır.</small>`}
      ${(() => { const d = new Date(Number(v.bu_ay.slice(0, 4)), Number(v.bu_ay.slice(5, 7)) - 2, 1), o = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
        return v.raporlar.some((r) => r.ay === o) ? "" : `<button type="button" class="ikincil faaliyet-yenile" data-faaliyet-hazirla="${o}">🔄 ${ayAdi(o)} raporlarını yeniden hazırla</button>`; })()}
      <p class="silinir-not">🗑️ Rapor programda tutulmaz: açtıktan <b>1 saat</b>, WhatsApp ile paylaştıktan <b>24 saat</b> sonra silinir. Saklamak isterseniz önce <b>Telefona kaydet</b>'e basın.</p>`;
  }
  $("#faaliyet").addEventListener("click", async (e) => {
    const t = e.target.closest("[data-faaliyet-tur]");
    if (t) { faaliyetTur = t.dataset.faaliyetTur; return faaliyetCiz(); }
    const gr = e.target.closest("[data-faaliyet-gordu]");
    if (gr) { // bağlantı kendi sekmesinde açılır; silinme saati sunucuya yazılır
      api("faaliyet_raporu_goruldu", { ay: gr.dataset.faaliyetGordu, tur: faaliyetTur, paylas: !!gr.dataset.paylas })
        .then((r) => { const x = faaliyetVeri?.raporlar.find((y) => y.ay === gr.dataset.faaliyetGordu); if (x) { x.silinecek = r.silinecek; faaliyetCiz(); } }).catch(() => {});
      return;
    }
    const ky = e.target.closest("[data-faaliyet-kaydet]");
    if (ky) {
      const ay = ky.dataset.faaliyetKaydet, url = faaliyetVeri.raporlar.find((r) => r.ay === ay)?.linkler?.[faaliyetTur]; if (!url) return;
      const eski = ky.textContent; ky.disabled = true; ky.textContent = "⏳ Kaydediliyor…";
      try {
        if (raporDosya?.url !== url) { const r = await fetch(url); if (!r.ok) throw new Error(); raporDosya = { url, blob: await r.blob() }; }
        const ad = `${ayAdi(ay)} ${RAPOR_TUR.find((x) => x[0] === faaliyetTur)[2]}.pdf`, dosya = new File([raporDosya.blob], ad, { type: "application/pdf" });
        if (/iPhone|iPad|iPod/.test(navigator.userAgent) && navigator.canShare?.({ files: [dosya] })) {
          try { await navigator.share({ files: [dosya] }); }
          catch (err) { if (err?.name === "NotAllowedError") mesaj("Rapor hazır. Kaydetmek için tuşa bir kez daha basın."); else if (err?.name !== "AbortError") throw err; }
        } else {
          const a = document.createElement("a"); a.href = URL.createObjectURL(raporDosya.blob); a.download = ad;
          document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 10000);
          mesaj("Rapor telefonunuza kaydedildi (İndirilenler).");
        }
      } catch { mesaj("Rapor kaydedilemedi, tekrar deneyin."); }
      ky.disabled = false; ky.textContent = eski; return;
    }
    const kp = e.target.closest("[data-faaliyet-kopya]");
    if (kp) {
      const url = faaliyetVeri.raporlar.find((r) => r.ay === kp.dataset.faaliyetKopya)?.linkler?.[faaliyetTur];
      try { await navigator.clipboard.writeText(raporPaylasMetni(faaliyetTur, kp.dataset.faaliyetKopya, url)); mesaj("Rapor linki kopyalandı."); }
      catch { mesaj("Kopyalanamadı; WhatsApp düğmesini kullanın."); }
      return;
    }
    const b = e.target.closest("[data-faaliyet-hazirla]"); if (!b) return;
    const eski = b.textContent; b.disabled = true; b.textContent = "Hazırlanıyor… (fotoğraflarla birlikte biraz sürebilir)";
    try {
      const r = await api("faaliyet_raporu_hazirla", { ay: b.dataset.faaliyetHazirla });
      mesaj(`${r.ayAdi} raporları hazırlandı: ${r.is_sayisi} yapılan iş.`);
      await faaliyetAc();
    } catch (err) { mesaj(err.message); b.disabled = false; b.textContent = eski; }
  });
  $("#muhasebe-ac").addEventListener("click", () => { history.pushState({ yk: 1 }, "", "#muhasebe"); muhasebeAc(); });
  for (const [id, alt] of [["#m-sporkent-ac", "sporkent"], ["#m-restoran-ac", "restoran"], ["#m-masraf-ac", "masraf"]])
    $(id).addEventListener("click", () => { muhasebeAlt = alt; if (alt === "masraf") yeniSil("masraf"); history.pushState({ yk: 1 }, "", "#muhasebe"); muhasebeAc(); });
  $("#muavinler-ac").addEventListener("click", () => { history.pushState({ yk: 1 }, "", "#muavinler"); muavinlerAc(); });
  $("#mistakip-ac").addEventListener("click", () => { history.pushState({ yk: 1 }, "", "#muhasebe-rutin"); misTakipAc(null, null); });
  $("#gunsonu-ac").addEventListener("click", () => { history.pushState({ yk: 1 }, "", "#gun-sonu"); gunSonuAc(); });
  $("#araclar-ac").addEventListener("click", () => { history.pushState({ yk: 1 }, "", "#araclar"); aracDuzen = null; araclarAc(); });
  $("#smskod-ac").addEventListener("click", () => { history.pushState({ yk: 1 }, "", "#smskod"); smsKodlariAc(); });
  $("#taziye-ac").addEventListener("click", () => { history.pushState({ yk: 1 }, "", "#taziye"); taziyeAc(); });
  $("#faaliyet-ac").addEventListener("click", () => { history.pushState({ yk: 1 }, "", "#faaliyet"); faaliyetAc(); });


  // Çıkış düğmesi yok (kazara basılıyordu). Gerekirse üst yeşil banda 3 saniye basılı tutunca sorulur.
  // Telefonda resme basılı tutmak tarayıcının kendi menüsünü açıp dokunuşu iptal ediyordu;
  // bu yüzden dokunma olayları ayrı dinleniyor ve onay penceresi sayfanın içinde gösteriliyor.
  let logoZamani = null;
  const logo = $(".ust");
  const basla3sn = () => {
    clearTimeout(logoZamani);
    if (!oturum) return;
    logoZamani = setTimeout(() => { logoZamani = null; navigator.vibrate?.(80); $("#cikis-sor").hidden = false; }, 3000);
  };
  const birak = () => { clearTimeout(logoZamani); logoZamani = null; };
  logo.addEventListener("touchstart", basla3sn, { passive: true });
  logo.addEventListener("touchend", birak);
  logo.addEventListener("touchcancel", birak);
  logo.addEventListener("mousedown", basla3sn);
  logo.addEventListener("mouseup", birak);
  logo.addEventListener("mouseleave", birak);
  logo.addEventListener("contextmenu", (e) => e.preventDefault());
  $("#cikis-evet").addEventListener("click", () => { $("#cikis-sor").hidden = true; cikisYap(); });
  $("#cikis-hayir").addEventListener("click", () => { $("#cikis-sor").hidden = true; });


  $("#liste").addEventListener("click", (e) => {
    const s = e.target.closest(".satir"); if (s) detayGoster(Number(s.dataset.id));
  });

  $("#bekle-bildirim").addEventListener("click", () => bildirimAc(false));
  // Yapılanlar / Yapılmayanlar düğmeleri listeyi süzer
  $("#ozet").addEventListener("click", (e) => {
    const k = e.target.closest("[data-filtre]"); if (!k) return;
    filtre = k.dataset.filtre;
    listeCiz();
  });
  $("#gecikme-uyari").addEventListener("click", () => { filtre = "acik"; listeCiz(); });

  document.addEventListener("click", (e) => {
    if (e.target.closest("[data-geri]")) { history.replaceState(null, "", location.pathname); goster("liste"); listeCiz(); }
  });

  // Yeni kayıt formu
  const yeniForm = $("#yeni-form");
  const yeniFoto = fotoSecici($("#yeni-foto"), $("#yeni-foto-onizleme"), $("#yeni-foto-yazi"), $("#yeni-galeri"));

  // Kaydın türü seçilmez, girildiği yere göre belirlenir:
  // Saha Takip "+ Yeni kayıt" → genel yapılacak iş; Yönetim Kurulu › YK Saha Takip "Yeni iş emri ver" → Yönetim İş Emri
  let yeniTur = "genel";
  // İş emri: başlangıç ve bitiş tarihi seçilir (2026-12-30, YK Başkanı isteği); hazır gelen: bugün – 2 gün sonra
  const gunEkle = (t, n) => new Date(Date.parse(t) + n * 864e5).toISOString().slice(0, 10);
  yeniForm.addEventListener("change", (e) => {
    const { baslangic: b, bitis: s } = yeniForm; if (e.target !== b && e.target !== s) return;
    if (b.value && s.value && s.value < b.value) { if (e.target === b) s.value = b.value; else b.value = s.value; }
  });
  function yeniFormAc(tur) {
    yeniTur = tur === "yonetim" && yonetimIsiGirebilir() ? "yonetim" : "genel";
    yeniForm.reset(); yeniFoto.sifirla();
    $("#yeni-baslik").textContent = yeniTur === "yonetim" ? "Yeni iş emri" : "Yeni kayıt";
    $("#yeni-tur-not").hidden = yeniTur !== "yonetim";
    $("#emir-sure").hidden = yeniTur !== "yonetim";
    yeniForm.baslangic.value = yeniForm.baslangic.min = yeniForm.bitis.min = bugun(); yeniForm.bitis.value = gunEkle(bugun(), 2);
    goster("yeni");
  }
  $("#yeni-ac").addEventListener("click", () => { if (yeniGirebilir()) yeniFormAc("genel"); });
  $("#yk-yeni").addEventListener("click", () => yeniFormAc("yonetim"));

  yeniForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const d = yeniForm.querySelector("button[type=submit]");
    const hata = yeniForm.querySelector(".hata"); hata.hidden = true;
    d.disabled = true; d.textContent = "Gönderiliyor…";
    try {
      const f = new FormData(yeniForm);
      const foto = yeniFoto.al() ? await fotoYukle(yeniFoto.al()) : null;
      const r = await api("yeni", {
        bildiren: oturum.ad, yer: f.get("yer"), sorun: f.get("sorun"), foto,
        gizli: yonetimIsiGirebilir() && yeniTur === "yonetim",
        ...(yonetimIsiGirebilir() && yeniTur === "yonetim" ? { baslangic: f.get("baslangic") || null, bitis: f.get("bitis") || null } : {}),
      });
      if (r.kayit.onay_durumu === "bekliyor" && r.temsilci_ad) {
        const t = parsel?.temsilci;
        $("#kayit-uyari-temsilci").innerHTML = `Parsel temsilciniz: <b>${kac(r.temsilci_ad)}</b>${t?.telefon ? ` · <a href="tel:${kac(String(t.telefon).replace(/\s/g, ""))}">📞 ${kac(telefonYaz(t.telefon))}</a>` : ""}`;
        $("#kayit-uyari").hidden = false;
      }
      if (!(r.kayit.onay_durumu === "bekliyor" && r.temsilci_ad)) mesaj(r.kayit.onay_durumu === "bekliyor" && r.temsilci_ad ? `Kayıt ${r.kayit.no} parsel temsilcinize (${r.temsilci_ad}) iletildi. Onaylarsa genel Saha Takip'e düşecek.`
        : r.kayit.onay_durumu === "bekliyor" ? `Kayıt ${r.kayit.no} yönetime iletildi. Onaylanınca iş listesine düşecek.`
        : r.kayit.gizli ? `İş emri ${r.kayit.no} açıldı. İş Emri'nde görünür; müdür ve şefe bildirildi.` : `Kayıt ${r.kayit.no} açıldı. Müdüre bildirildi.`);
      if (r.kayit.gizli) { ykFiltre = "acik"; ykSahaAc(); } else goster("liste");
      await yenile();
    } catch (err) {
      hata.textContent = err.message; hata.hidden = false;
    } finally { d.disabled = false; d.textContent = "Gönder"; }
  });

  // ---------- Telefonun Paylaş menüsünden gelen dosya (2026-12-15, YK Başkanı isteği; yalnız Android) ----------
  // sw.js dosyayı geçici saklar; burada yeri seçilir ve o bölümün yazma kutusuna konur. Gönder'e basılmadan hiçbir şey paylaşılmaz.
  let paylasilanlar = [], paylasilanSec = 0, paylasilanAdres = null;
  async function paylasilanOku() {
    const l = [];
    try {
      const c = await caches.open("sk-durum");
      for (const k of await c.keys()) {
        if (!k.url.includes("/paylasilan-")) continue;
        const r = await c.match(k);
        if (Date.now() - Number(r.headers.get("X-An")) < 3600e3) l.push(new File([await r.blob()], decodeURIComponent(r.headers.get("X-Ad") || "dosya"), { type: r.headers.get("Content-Type") || "" }));
        else await c.delete(k);
      }
    } catch {}
    return l;
  }
  async function paylasilanSil() {
    try { const c = await caches.open("sk-durum"); for (const k of await c.keys()) if (k.url.includes("/paylasilan-")) await c.delete(k); } catch {}
  }
  function paylasilanYerler(f) {
    const rol = oturum?.rol, tur = dosyaTuru(f), y = [];
    if (!tur) return y;
    if (toplantiGorur()) y.push(["tgsohbet", "💬", "TG Sohbeti", "Temsilciler Grubu görür"]);
    // Video yalnız TG Sohbeti'ne gider; Duyurular ve Restoran'a bağlantı yapıştırılır (2026-12-16)
    if (tur === "video") return y;
    if (["baskan", "yonetim", "animator"].includes(rol)) y.push(["duyuru", "📢", "Duyurular", rol !== "animator" ? "Bütün ortaklar görür" : "YK Başkanının onayına gider"]);
    if (["baskan", "restoran"].includes(rol)) y.push(["restoran", "🍽️", "Restoran Duyuruları", "Bütün ortaklar görür"], ["menu", "📋", "Restoran Menüsü", "Bütün ortaklar görür"]);
    if (tur === "gorsel" && yeniGirebilir()) y.push(["saha", "🛠️", "Saha Takip", "Yeni kayıt açılır, resim eklenir"]);
    if (tur === "gorsel" && yonetimIsiGirebilir()) y.push(["yksaha", "🛠️", "İş Emri", "Yeni iş emri açılır, resim eklenir"]);
    return y;
  }
  async function paylasilanAc() {
    goster("paylasilan");
    paylasilanlar = await paylasilanOku(); paylasilanSec = 0;
    if (!paylasilanlar.length) { anaAc(); return mesaj("Paylaşılan dosya bulunamadı. Lütfen yeniden paylaşın."); }
    paylasilanCiz();
  }
  function paylasilanCiz() {
    const f = paylasilanlar[paylasilanSec], tur = dosyaTuru(f), yerler = paylasilanYerler(f);
    if (paylasilanAdres) URL.revokeObjectURL(paylasilanAdres);
    paylasilanAdres = URL.createObjectURL(f);
    const n = paylasilanlar.length;
    $("#paylasilan").innerHTML = `<div class="kart paylasilan-kart">
      <h1>📥 Paylaşılan ${tur === "gorsel" ? "resim" : tur === "video" ? "video" : "belge"}</h1>
      ${tur === "gorsel" ? `<img class="paylasilan-resim" src="${paylasilanAdres}" alt="Paylaşılan resim">` : tur === "video" ? `<video class="paylasilan-resim" src="${paylasilanAdres}" controls playsinline muted preload="metadata"></video>` : `<div class="paylasim-pdf">📎 ${kac(f.name)}</div>`}
      ${n > 1 ? `<p class="ipucu">${n} dosya geldi; her seferinde biri gönderilir. Şu an ${paylasilanSec + 1}. dosya.</p><button type="button" class="ikincil" data-paylasilan-sonraki style="width:100%">Sıradaki dosyayı göster</button>` : ""}
      ${yerler.length ? `<h2>Nereye göndermek istiyorsunuz?</h2>
      <div class="paylasilan-yerler">${yerler.map(([k, e, ad, alt]) => `<button type="button" class="kisi-alt-tus" data-paylasilan-yer="${k}"><span>${e}</span><b>${ad}</b><small>${alt}</small></button>`).join("")}</div>
      <p class="ipucu">Bölüm açılınca dosya hazır olur. Siz Gönder'e basmadan paylaşılmaz.</p>` : `<p class="hata">Bu dosyayı gönderebileceğiniz bir bölüm yok.</p>`}
      ${tur === "video" && ["baskan", "yonetim", "animator", "restoran"].includes(oturum?.rol) ? `<p class="ipucu">🎬 Duyurular ve Restoran'a video yüklenmez. Oraya YouTube ya da Instagram bağlantısını yapıştırın.</p>` : ""}
      <button type="button" class="ikincil" data-paylasilan-vazgec style="width:100%">Vazgeç</button></div>`;
  }
  // Dosyayı bölümün kendi dosya seçme kutusuna koyar: önizleme, boyut sınırı ve gönderme o bölümdeki gibi çalışır
  function dosyaKoy(girdi, f) {
    if (!girdi) return mesaj("Dosya eklenemedi. Lütfen bölümdeki ataç tuşuyla ekleyin.");
    const d = new DataTransfer(); d.items.add(f); girdi.files = d.files;
    girdi.dispatchEvent(new Event("change", { bubbles: true }));
  }
  $("#paylasilan").addEventListener("click", async (e) => {
    if (e.target.closest("[data-paylasilan-vazgec]")) { await paylasilanSil(); return anaAc(); }
    if (e.target.closest("[data-paylasilan-sonraki]")) { paylasilanSec = (paylasilanSec + 1) % paylasilanlar.length; return paylasilanCiz(); }
    const b = e.target.closest("[data-paylasilan-yer]"); if (!b) return;
    const f = paylasilanlar[paylasilanSec], yer = b.dataset.paylasilanYer;
    if (paylasilanlar.length === 1) await paylasilanSil();
    history.replaceState(null, "", "#ana");
    history.pushState({ ana: 1 }, "", "#" + { tgsohbet: "tg-sohbet", duyuru: "duyuru", restoran: "restoran", menu: "restoran", saha: "saha", yksaha: "yk-saha" }[yer]);
    if (yer === "tgsohbet") { await tgSohbetAc(); return dosyaKoy($("#sohbet-form input[type=file]"), f); }
    if (yer === "saha" || yer === "yksaha") { yeniFormAc(yer === "saha" ? "genel" : "yonetim"); return dosyaKoy($("#yeni-galeri"), f); }
    veriGirisi = true;
    if (yer !== "duyuru") restoranSekme = yer === "menu" ? "menu" : "duyuru";
    const bolum = yer === "duyuru" ? "duyuru" : "restoran";
    await paylasimAc(bolum);
    dosyaKoy($(`#${bolum} [data-paylasim-form] [data-paylasim-dosya]`), f);
  });

  // Bildirime dokununca ilgili kayıt açılsın (uygulama zaten açıkken de)
  window.addEventListener("hashchange", async () => {
    if (!onayli()) return;
    if (location.hash === "#ana") return anaAc();
    if (location.hash === "#paylasilan") return paylasilanAc();
    if (location.hash === "#parsel") return parselAc();
    if (location.hash === "#yakinlar") return yakinlarAc();
    if (location.hash === "#plaka") return plakaAc();
    if (location.hash === "#restoran") return restoranAc();
    if (location.hash === "#saha" || (location.hash === "" && $("#ekran-liste").hidden)) return sahaAc();
    if (location.hash === "#servis" && $("#ekran-servis").hidden) return servisAc();
    if (location.hash === "#sokak-numaralari" && $("#ekran-sokaklar").hidden) return sokaklarAc();
    if (location.hash === "#uyeler") return yonetimAc("uyeler");
    if (location.hash === "#ayarlar") return yonetimAc("ayarlar");
    if (location.hash === "#veri-girisi") return yonetimAc("veri");
    if (location.hash === "#aidat") return aidatAc();
    if (location.hash === "#personel") return personelAc();
    if (location.hash === "#ayarlarim") return ayarlarimAc();
    if (location.hash === "#yk-iletisim") return ykIletisimAc("yk");
    if (location.hash === "#tg-uyeleri") return ykIletisimAc("tg");
    if (location.hash === "#belgeler") return belgelerAc(null);
    if (location.hash === "#genel-kurul") return belgelerAc("genelkurul");
    if (location.hash === "#butce") return belgelerAc("butce");
    if (location.hash === "#ana-sozlesme") return belgelerAc("anasozlesme");
    if (location.hash === "#calisma-yonetmeligi") return belgelerAc("yonetmelik");
    if (location.hash === "#smskod") return smsKodlariAc(); if (location.hash === "#taziye") return taziyeAc();
    if (location.hash === "#masraf") return masrafListeAc();
    if (location.hash === "#muhasebe-takip") return misTakipAc(null, null);
    if (location.hash === "#muhasebe-odeme") return misTakipAc(null, "odeme");
    if (location.hash === "#muhasebe-rutin") return misTakipAc(null, "rutin"); if (location.hash === "#araclar") return araclarAc(); if (location.hash === "#gun-sonu") return gunSonuAc();
    if (location.hash === "#tg-sohbet") return tgSohbetAc();
    if (location.hash === "#tg-toplanti") return toplantiAc();
    if (location.hash === "#yk-toplanti") return anaAc(); // YK Toplantıları 2026-12-22 kaldırıldı; eski bildirim ana sayfaya açılır
    if (location.hash === "#temsilciler-grubu") return tgAc();
    if (location.hash === "#muavin") return muavinAc();
    if (location.hash === "#muavinler") return muavinlerAc();
    if (location.hash === "#iletisim") return iletisimAc();
    if (location.hash === "#site-yasam") return yasamAc();
    if (location.hash === "#yonetim-isleri") return yonetimIsleriAc();
    if (location.hash === "#yk-saha") return ykSahaAc();
    if (location.hash === "#program" && $("#ekran-program").hidden) return programAc();
    if (location.hash === "#faaliyet" && $("#ekran-faaliyet").hidden) return faaliyetAc();
    if (location.hash === "#muhasebe" && $("#ekran-muhasebe").hidden) return muhasebeAc();
    // Günlük İşler içinde (menü ⇄ Devriye / Günlük Kontrol) geri tuşu da ekranı değiştirir
    if (location.hash.startsWith("#gorevler") && ($("#ekran-gorevler").hidden || gorevSekme !== gorevHashSekme(location.hash))) {
      return gorevlerAc(gorevHashSekme(location.hash));
    }
    const m = location.hash.match(/^#kayit-(\d+)$/);
    if (!m) return;
    if (!kayitlar.some((k) => k.id === Number(m[1]))) await yenile();
    detayGoster(Number(m[1]));
  });

  // Uygulamaya dönüldüğünde ve açıkken 20 sn'de bir tazele (bildirim gecikse de yeni iş görünür)
  document.addEventListener("visibilitychange", () => {
    if (document.hidden || !oturum) return;
    // Arka plandan dönünce: yenile, sonra görülmemiş bütün yenilikler pencerede
    if (onayli()) { bildirimleriTemizle(); yenile().then(() => yenilikKontrol(true)); } else durumKontrol();
  });
  // Simgeden açılınca her zaman visibilitychange gelmeyebiliyor
  for (const olay of ["pageshow", "focus"]) {
    window.addEventListener(olay, () => { if (!document.hidden && onayli()) bildirimleriTemizle(); });
  }
  setInterval(() => { if (!document.hidden && onayli()) yenile(); }, 60000); // 400 kişiye hazırlık: 20 sn → 60 sn (bildirim gelince zaten tazelenir)

  basla();
})();
