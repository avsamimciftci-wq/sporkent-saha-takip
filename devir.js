// 2026-12-14: Sporkent Asistan yeni adrese taşındı. Bu eski adres yalnız yönlendirir:
// Android / bilgisayar: oturum "#devir=" ile yeni adrese kendiliğinden taşınır.
// iPhone: ana ekran simgesinin hafızası ayrı olduğu için 6 haneli geçiş kodu gösterilir.
(() => {
  const YENI = "https://sporkentisletmekooperatifi.github.io/";
  const ESKI_KOK = "/sporkent-saha-takip/";
  const alt = location.pathname.startsWith(ESKI_KOK) ? location.pathname.slice(ESKI_KOK.length) : "";
  const hedef = YENI + (alt === "index.html" ? "" : alt) + location.search;

  const veri = {};
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (/^sk_[a-z_]+$/.test(k) && k !== "sk_abone" && k !== "sk_izin" && k !== "sk_devir_kod") veri[k] = localStorage.getItem(k);
    }
  } catch {}
  let oturum = null; try { oturum = JSON.parse(veri.sk_oturum || "null"); } catch {}
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

  const git = () => {
    if (!oturum?.anahtar) return location.replace(hedef + location.hash);
    const b = btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify({ ...veri, _hash: location.hash }))))
      .replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    location.replace(hedef + "#devir=" + b);
  };
  if (!ios || !oturum?.anahtar) return git();

  // ---------- iPhone: geçiş kodu ekranı ----------
  const $ = (s) => document.querySelector(s);
  $("#ios").hidden = false;
  $("#yeni-adres").textContent = YENI.replace("https://", "").replace(/\/$/, "");
  $("#kopyala").addEventListener("click", async () => {
    try { await navigator.clipboard.writeText(YENI); $("#kopyala").textContent = "✅ Kopyalandı"; } catch { $("#kopyala").textContent = "Adresi elle yazın"; }
  });
  const goster = (kod) => { $("#kod").textContent = kod.slice(0, 3) + " " + kod.slice(3); };
  let kayitli = null; try { kayitli = JSON.parse(localStorage.getItem("sk_devir_kod") || "null"); } catch {}
  if (kayitli?.kod && Date.parse(kayitli.son) - Date.now() > 864e5) return goster(kayitli.kod);
  const AYAR = window.SPORKENT || {};
  fetch(`${AYAR.supabaseUrl}/functions/v1/api`, {
    method: "POST",
    headers: { "Content-Type": "application/json", apikey: AYAR.anonKey, Authorization: `Bearer ${AYAR.anonKey}` },
    body: JSON.stringify({ eylem: "devir_kodu", cihaz: JSON.parse(veri.sk_cihaz || '""'), anahtar: oturum.anahtar, veri }),
  }).then((r) => r.json()).then((j) => {
    if (!j.kod) throw new Error(j.hata || "");
    try { localStorage.setItem("sk_devir_kod", JSON.stringify({ kod: j.kod, son: j.son })); } catch {}
    goster(j.kod);
  }).catch(() => { $("#kod").textContent = "İnternet yok"; $("#kod-not").textContent = "İnternete bağlanınca bu simgeyi kapatıp yeniden açın."; });
})();
