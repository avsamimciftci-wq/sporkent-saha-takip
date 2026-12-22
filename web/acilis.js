// Ana ekrana eklenen uygulamanın hangi giriş ekranıyla açılacağı (index.html'deki satır içi koddan taşındı, 2026-12-22)
(function () {
  var m = document.querySelector("link[rel=manifest]"), q = location.search;
  // TG / YK linki: hep "şahsi kodla giriş" (iPhone ana ekran uygulaması Safari'nin hafızasını görmez)
  if (/[?&](tg|giris=tg)/.test(q)) m.href = "manifest-tg.json";
  // Ortak linki: yalnız "Ortağım / Ortak yakınıyım"
  if (/[?&]giris=ortaklar\b/.test(q)) m.href = "manifest-ortak.json";
  // Kişisel link (?k=KOD) ve davet: yalnız kod kutusu
  if (/[?&](k=[A-Za-z0-9-]{4,40}|kisisel=1)(?![A-Za-z0-9-])/.test(q)) m.href = "manifest-kisisel.json";
  if (/[?&](davet=|bd=)/.test(q)) m.href = "manifest-kisisel.json";
})();
