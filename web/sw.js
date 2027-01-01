// Bildirimleri gÃ¶sterir ve uygulama kabuÄŸunu Ã¶nbellekte tutar.
const SURUM = "sk-v426";
const DURUM = "sk-durum"; // sÃ¼rÃ¼mden baÄŸÄ±msÄ±z kÃ¼Ã§Ã¼k kayÄ±t: temizlenmemiÅŸ bildirim var mÄ±
const KABUK = ["./", "index.html", "style.css", "app.js", "acilis.js", "config.js", "manifest.json", "logo.png", "logo-yatay.png", "yk-uyeler.webp", "tg-uyeler.webp", "gun-sonu-zemin.webp", "harita-zemin.webp", "icons/sk-mavi-192.png"];

// Resimler telefona bir kez iner (2026-12-16): aylık indirme hakkı boşa gitmesin. Dosya adı hiç değişmediği için kopya hep günceldir.
// Yalnız herkesin gördüğü bölümler saklanır; sohbet, muhasebe ve Günlük Kontrol resimleri saklanmaz.
// 2026-12-24 (YK Başkanı kararı, 400 kişiye hazırlık): Saha Takip resimleri (gün klasörleri) de saklanır.
const RESIM = "sk-resim", RESIM_GUN = 30, RESIM_ADET = 300;
const RESIM_YOL = /^\/storage\/v1\/object\/sign\/fotograflar\/(duyuru|restoran|yasam|aidat|personel|ykiletisim|temsilci|sokak|belge|gunsonu|\d{4}-\d{2}-\d{2})\/[0-9a-f-]+\.jpg$/;
const resimMi = (url) => url.hostname.endsWith(".supabase.co") && RESIM_YOL.test(url.pathname);
const inenler = new Map(); // aynı resim aynı anda iki kez inmesin
const resimEski = (r) => Date.now() - Number(r.headers.get("X-An") || 0) > RESIM_GUN * 864e5;
async function resimTemizle(c) {
  const hepsi = [];
  for (const k of await c.keys()) { const r = await c.match(k); if (!r || resimEski(r)) await c.delete(k); else hepsi.push([Number(r.headers.get("X-An")), k]); }
  hepsi.sort((a, b) => b[0] - a[0]);
  for (const [, k] of hepsi.slice(RESIM_ADET)) await c.delete(k);
}
async function resimIndir(adres, anahtar) {
  const r = await fetch(adres, { mode: "cors", credentials: "omit" });
  if (!r.ok) return r;
  const b = await r.blob(), yeni = () => new Response(b, { headers: { "Content-Type": b.type || "image/jpeg", "X-An": String(Date.now()) } });
  try { const c = await caches.open(RESIM); await c.put(anahtar, yeni()); await resimTemizle(c); } catch {} // telefonda yer yoksa saklanmadan gösterilir
  return yeni();
}
async function resimVer(istek, url) {
  const anahtar = url.origin + url.pathname; // imza her açılışta değişir, dosya aynıdır
  try {
    const r = await (await caches.open(RESIM)).match(anahtar);
    if (r && !resimEski(r)) return r;
  } catch {}
  try {
    if (!inenler.has(anahtar)) inenler.set(anahtar, resimIndir(istek.url, anahtar).finally(() => inenler.delete(anahtar)));
    return (await inenler.get(anahtar)).clone();
  } catch { return fetch(istek); }
}

self.addEventListener("install", (e) => {
  // GitHub Pages dosyalarÄ± 10 dk tarayÄ±cÄ± Ã¶nbelleÄŸinde tutar; "reload" ile her zaman sunucudan alÄ±nÄ±r.
  e.waitUntil(caches.open(SURUM)
    .then((c) => c.addAll(KABUK.map((u) => new Request(u, { cache: "reload" }))))
    .then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((adlar) => Promise.all(adlar.filter((a) => a !== SURUM && a !== DURUM && a !== RESIM).map((a) => caches.delete(a))))
      .then(() => caches.open(RESIM).then(resimTemizle).catch(() => {}))
      .then(() => self.clients.claim())
  );
});

// Ã–nce aÄŸ, olmazsa Ã¶nbellek: gÃ¼ncel sÃ¼rÃ¼m her zaman Ã¶ncelikli.
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  // Telefonun Paylas menusunden gelen dosya (2026-12-15): gecici saklanir, uygulama "nereye?" diye sorar
  if (e.request.method === "POST" && url.origin === location.origin && url.pathname.endsWith("/paylas-al")) return e.respondWith(paylasilaniAl(e.request));
  if (e.request.method === "GET" && resimMi(url)) return e.respondWith(resimVer(e.request, url));
  if (e.request.method !== "GET" || url.origin !== location.origin) return;
  if (url.pathname.includes("/video/")) return; // videolar parça parça iner, önbelleğe alınmaz
  e.respondWith(
    fetch(e.request, { cache: "no-cache" })
      .then((r) => {
        const kopya = r.clone();
        caches.open(SURUM).then((c) => c.put(e.request, kopya));
        return r;
      })
      .catch(() => caches.match(e.request))
  );
});

async function paylasilaniAl(istek) {
  try {
    const c = await caches.open(DURUM);
    for (const k of await c.keys()) if (k.url.includes("/paylasilan-")) await c.delete(k);
    const dosyalar = (await istek.formData()).getAll("dosya").filter((f) => f && typeof f !== "string" && f.size).slice(0, 10);
    const an = Date.now();
    for (const [i, f] of dosyalar.entries()) {
      await c.put("paylasilan-" + i, new Response(f, { headers: { "Content-Type": f.type || "application/octet-stream", "X-Ad": encodeURIComponent(f.name || "dosya"), "X-An": String(an) } }));
    }
  } catch {}
  return Response.redirect("./#paylasilan", 303);
}

self.addEventListener("push", (e) => {
  let v = {};
  try { v = e.data.json(); } catch { v = { baslik: "Sporkent", govde: e.data ? e.data.text() : "" }; }
  e.waitUntil((async () => {
    // TG Sohbeti: art arda gelen mesajlar tek bildirimde toplanır ("TG Sohbeti · 5 yeni mesaj", son mesajlar alt alta)
    if (v.sayfa === "tg-sohbet") {
      // TG Sohbeti (2026-12-01 düzeltme): her mesaj YENİ bir bildirim olarak gelir ki iPhone'da da her seferinde ses/titreşim olsun
      // (aynı etiketle güncellenen bildirim iPhone'da sessiz kalıyordu). Önceki sohbet bildirimi kapatılır, satırları yenisine taşınır.
      let eskiler = [];
      try { eskiler = (await self.registration.getNotifications()).filter((n) => n.data?.sayfa === "tg-sohbet"); } catch {}
      const satirlar = [...(eskiler.at(-1)?.data?.satirlar || [])];
      const kim = String(v.baslik || "").split("·").slice(1).join("·").trim();
      satirlar.push((kim ? kim + ": " : "") + (v.govde || ""));
      const sayi = satirlar.length;
      await self.registration.showNotification(sayi > 1 ? `💬 TG Sohbeti · ${sayi} yeni mesaj` : (v.baslik || "TG Sohbeti"), {
        body: sayi > 1 ? satirlar.slice(-4).join("\n") : (v.govde || ""),
        icon: "icons/sk-mavi-192.png", badge: "icons/sk-mavi-192.png",
        tag: "tg-sohbet-" + Date.now(), renotify: true, requireInteraction: true, silent: false,
        vibrate: [500, 150, 500, 150, 800],
        data: { sayfa: v.sayfa, satirlar: satirlar.slice(-20) },
      });
      for (const n of eskiler) { try { n.close(); } catch {} }
      await yeniIsaretle(v.sayfa);
      await bekleyenVar(true);
      await sayiyiYaz();
      const pencereler = await clients.matchAll({ type: "window", includeUncontrolled: true });
      for (const p of pencereler) p.postMessage({ tip: "bildirim", sayfa: v.sayfa });
      return;
    }
    // Sesli, titreÅŸimli ve dokunulana kadar ekranda kalan bildirim
    await self.registration.showNotification(v.baslik || "Sporkent", {
      body: v.govde || "",
      icon: "icons/sk-mavi-192.png",
      badge: "icons/sk-mavi-192.png",
      image: v.resim || undefined,
      tag: v.kayitId ? "kayit-" + v.kayitId : "genel-" + Date.now(),
      renotify: true,
      requireInteraction: true,
      silent: false,
      vibrate: [500, 150, 500, 150, 500, 150, 800],
      data: { kayitId: v.kayitId, sayfa: v.sayfa, link: v.link, vurgu: v.vurgu },
    });
    // Bildirim gelen bölümün tuşu, bölüm açılana kadar kırmızı yanıp söner (uygulama "yeniler" kaydını okur)
    await yeniIsaretle(v.sayfa || (v.kayitId ? "kayit" : ""));
    // Bildirim hangi işle ilgiliyse o iş, bölüm açılınca içeride kırmızı yanıp söner (2026-12-24)
    await vurguIsaretle(v.sayfa, v.vurgu);
    await bekleyenVar(true);
    // iPhone ve bilgisayar simgedeki sayÄ±yÄ± kendiliÄŸinden koymaz; bekleyen bildirim kadar yaz
    await sayiyiYaz();
    // Uygulama aÃ§Ä±ksa haber ver: iÅŸ penceresi kendiliÄŸinden aÃ§Ä±lsÄ±n
    const pencereler = await clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const p of pencereler) p.postMessage({ tip: "bildirim", kayitId: v.kayitId, sayfa: v.sayfa });
  })());
});

// Simgedeki sayÄ± = bildirim Ã§ubuÄŸunda bekleyen Sporkent bildirimi (Android bunu kendisi sayar)
// Art arda gelen bildirimler kaydı aynı anda yazıp birbirini silmesin diye sırayla yazılır (2026-12-01)
let yeniSira = Promise.resolve();
function yeniIsaretle(k) {
  if (!k) return Promise.resolve();
  yeniSira = yeniSira.then(() => yeniYaz(k), () => yeniYaz(k));
  return yeniSira;
}
function vurguIsaretle(k, l) {
  const temiz = (Array.isArray(l) ? l : []).map(String).filter((x) => /^[\w:.-]{1,60}$/.test(x));
  if (!k || !temiz.length) return Promise.resolve();
  yeniSira = yeniSira.then(() => vurguYaz(k, temiz), () => vurguYaz(k, temiz));
  return yeniSira;
}
async function vurguYaz(k, l) {
  try {
    const c = await caches.open(DURUM), r = await c.match("vurgular");
    const o = r ? await r.json().catch(() => ({})) : {};
    o[k] = [...new Set([...(o[k] || []), ...l])].slice(-50);
    await c.put("vurgular", new Response(JSON.stringify(o), { headers: { "Content-Type": "application/json" } }));
  } catch {}
}
async function yeniYaz(k) {
  try {
    const c = await caches.open(DURUM), r = await c.match("yeniler");
    const o = r ? await r.json().catch(() => ({})) : {};
    o[k] = Date.now();
    await c.put("yeniler", new Response(JSON.stringify(o), { headers: { "Content-Type": "application/json" } }));
  } catch {}
}
async function sayiyiYaz() {
  try {
    const n = (await self.registration.getNotifications()).length;
    if (n) await self.navigator.setAppBadge?.(n); else await self.navigator.clearAppBadge?.();
  } catch {}
}

// Bildirim geldi mi, uygulama aÃ§Ä±lÄ±p temizlendi mi (kayÄ±t yoksa "geldi" sayÄ±lÄ±r)
async function bekleyenVar(deger) {
  const c = await caches.open(DURUM);
  if (deger !== undefined) return c.put("bekleyen", new Response(deger ? "1" : "0"));
  const r = await c.match("bekleyen");
  return !r || (await r.text()) === "1";
}

// Uygulama aÃ§Ä±lÄ±nca Ã§ubuktaki bildirimleri kapat, simgedeki sayÄ±yÄ± sil
async function temizle() {
  try { for (const b of await self.registration.getNotifications()) b.close(); } catch {}
  try { await self.navigator.clearAppBadge?.(); } catch {}
  // Samsung simgedeki sayÄ±yÄ± bildirimler kapansa da bazen tutuyor; sessiz bir bildirim
  // gÃ¶sterip hemen kapatmak sayÄ±yÄ± yeniden hesaplatÄ±p sÄ±fÄ±rlÄ±yor. YalnÄ±zca bildirim geldiyse.
  try {
    if (!(await bekleyenVar())) return false;
    await self.registration.showNotification("Sporkent", { tag: "sk-temizlik", silent: true, body: "" });
    for (const b of await self.registration.getNotifications({ tag: "sk-temizlik" })) b.close();
    await bekleyenVar(false);
    return true;
  } catch { return false; }
}

self.addEventListener("message", (e) => {
  if (e.data?.tip === "temizle") e.waitUntil(temizle());
});

self.addEventListener("notificationclose", (e) => e.waitUntil(sayiyiYaz()));

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const v = e.notification.data || {};
  // İş Programı (2026-12-21): bildirimdeki işler açılan sayfada kırmızı yanıp söner
  const vurgu = Array.isArray(v.vurgu) && v.vurgu.length ? "?vurgu=" + v.vurgu.filter(Number.isInteger).join(",") : "";
  const hedef = "./" + vurgu + (v.sayfa ? "#" + v.sayfa : v.kayitId ? "#kayit-" + v.kayitId : "");
  // Toplantı hatırlatması: dokununca doğrudan Google Meet açılır
  if (/^https:\/\/meet\.google\.com\//.test(v.link || "")) return e.waitUntil((async () => { await temizle(); return clients.openWindow(v.link); })());
  e.waitUntil((async () => {
    await temizle();
    const pencereler = await clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const p of pencereler) {
      if ("focus" in p) { p.navigate(hedef); return p.focus(); }
    }
    return clients.openWindow(hedef);
  })());
});
