// Gün Sonu Raporu (günlük) PDF: o gün yazılan bütün gün sonu raporları, fotoğrafları ve teşekkürleriyle A4 PDF.
// 2026-12-23 (YK Başkanı isteği): raporlar 48 saatte silinmeden önce Google Drive'a kaydedilir.
// d = { PDFDocument, rgb, fontkit, fontNormal, fontKalin, logo? }
// veri = { gunAdi, hazirlanma, raporlar: [{ metin, ekleyen, rol, created_at, resimler: [yol], tesekkurler: [{ ad, e }] }] }
// foto = async (yol) => Uint8Array | null

const A4 = [595.28, 841.89], KENAR = 40, GEN = A4[0] - 2 * KENAR;
const TR_SAAT = 3 * 3600e3;
const saat = (t) => { const d = new Date(Date.parse(t) + TR_SAAT), iki = (n) => String(n).padStart(2, "0"); return `${iki(d.getUTCHours())}:${iki(d.getUTCMinutes())}`; };
const ROL_ADI = { mudur: "Müdür", sef: "Şef", muhasebe: "Muhasebe" };
const TESEKKUR = { alkis: "Elinize sağlık", tesekkur: "Teşekkürler", harika: "Harika olmuş", cicek: "Emeğinize sağlık" };

export async function gunSonuPdf(d, veri, foto) {
  const { PDFDocument, rgb } = d;
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(d.fontkit);
  pdf.setTitle(`Sporkent Asistan - Gün Sonu Raporu - ${veri.gunAdi}`);
  pdf.setAuthor("Sporkent İşletme Kooperatifi");
  const N = await pdf.embedFont(d.fontNormal, { subset: true });
  const K = await pdf.embedFont(d.fontKalin, { subset: true });
  const R = { turuncu: rgb(0.48, 0.2, 0.06), koyu: rgb(0.11, 0.17, 0.15), soluk: rgb(0.38, 0.44, 0.42), cizgi: rgb(0.83, 0.87, 0.86),
    beyaz: rgb(1, 1, 1), acik: rgb(0.99, 0.93, 0.88), yesil: rgb(0.18, 0.49, 0.2) };
  let sayfa, y;
  const yeniSayfa = () => { sayfa = pdf.addPage(A4); y = A4[1] - KENAR; };
  const yer = (h) => { if (y - h < KENAR + 24) { yeniSayfa(); return true; } return false; };
  const sar = (metin, f, b, w) => {
    const satirlar = [];
    const temiz = String(metin ?? "").replace(/\r/g, "").replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{FE0F}\u{200D}\u{20E3}]/gu, "");
    for (const par of temiz.split("\n")) {
      let s = "";
      for (const kelime of par.split(/\s+/).filter(Boolean)) {
        const aday = s ? s + " " + kelime : kelime;
        if (f.widthOfTextAtSize(aday, b) <= w) { s = aday; continue; }
        if (s) satirlar.push(s);
        let k = kelime;
        while (f.widthOfTextAtSize(k, b) > w) {
          let i = k.length; while (i > 1 && f.widthOfTextAtSize(k.slice(0, i), b) > w) i--;
          satirlar.push(k.slice(0, i)); k = k.slice(i);
        }
        s = k;
      }
      satirlar.push(s);
    }
    return satirlar;
  };
  const yaz = (metin, x, f, b, renk, w, aralik = 1.35) => {
    for (const s of sar(metin, f, b, w)) { yer(b * aralik); sayfa.drawText(s, { x, y: y - b, size: b, font: f, color: renk }); y -= b * aralik; }
  };

  // ---- Başlık ----
  yeniSayfa();
  sayfa.drawRectangle({ x: 0, y: A4[1] - 130, width: A4[0], height: 130, color: R.turuncu });
  if (d.logo) {
    try { const im = await pdf.embedPng(d.logo); const h = 50, w = (im.width / im.height) * h; sayfa.drawImage(im, { x: KENAR, y: A4[1] - 26 - h, width: w, height: h, opacity: 0.95 }); } catch { /* logo yoksa yalnız yazı */ }
  }
  sayfa.drawText("GÜN SONU RAPORU", { x: KENAR, y: A4[1] - 100, size: 24, font: K, color: R.beyaz });
  sayfa.drawText(veri.gunAdi, { x: KENAR, y: A4[1] - 120, size: 14, font: N, color: R.beyaz });
  const sag = "Sporkent İşletme Kooperatifi";
  sayfa.drawText(sag, { x: A4[0] - KENAR - N.widthOfTextAtSize(sag, 11), y: A4[1] - 120, size: 11, font: N, color: R.beyaz });
  y = A4[1] - 150;
  yaz(`${veri.gunAdi} günü Sporkent Asistan programına yazılan ${veri.raporlar.length} gün sonu raporu. Program raporları 48 saat sonra siler; bu kopya Google Drive'da saklanır.`, KENAR, N, 10, R.soluk, GEN);
  y -= 6;

  // ---- Raporlar ----
  for (const [i, r] of veri.raporlar.entries()) {
    yer(70); y -= 8;
    const baslik = `${i + 1}. ${saat(r.created_at)} · ${r.ekleyen || ""}${ROL_ADI[r.rol] ? ` (${ROL_ADI[r.rol]})` : ""}`;
    sayfa.drawRectangle({ x: KENAR, y: y - 22, width: GEN, height: 22, color: R.acik });
    sayfa.drawText(sar(baslik, K, 12, GEN - 12)[0] || "", { x: KENAR + 6, y: y - 16, size: 12, font: K, color: R.turuncu });
    y -= 30;
    yaz(r.metin, KENAR + 4, N, 11, R.koyu, GEN - 8);
    // Fotoğraflar: satırda iki tane
    const resimler = [];
    for (const yol of r.resimler || []) {
      const b = await foto(yol).catch(() => null); if (!b) continue;
      try { resimler.push(await pdf.embedJpg(b)); } catch { try { resimler.push(await pdf.embedPng(b)); } catch { /* okunamayan fotoğraf atlanır */ } }
    }
    const kw = (GEN - 10) / 2;
    for (let j = 0; j < resimler.length; j += 2) {
      const ikili = resimler.slice(j, j + 2);
      const olc = ikili.map((im) => { const o = Math.min(kw / im.width, 260 / im.height); return [im.width * o, im.height * o]; });
      const h = Math.max(...olc.map((o) => o[1]));
      y -= 6; yer(h + 4);
      ikili.forEach((im, k) => sayfa.drawImage(im, { x: KENAR + k * (kw + 10) + (kw - olc[k][0]) / 2, y: y - h, width: olc[k][0], height: olc[k][1] }));
      y -= h + 4;
    }
    if (r.tesekkurler?.length) {
      y -= 4;
      yaz(`Teşekkür edenler: ${r.tesekkurler.map((t) => `${t.ad}${TESEKKUR[t.e] ? ` (${TESEKKUR[t.e]})` : ""}`).join(", ")}`, KENAR + 4, N, 9.5, R.yesil, GEN - 8);
    }
    y -= 6; yer(4);
    sayfa.drawLine({ start: { x: KENAR, y }, end: { x: KENAR + GEN, y }, thickness: 0.6, color: R.cizgi });
  }

  // Sayfa altı
  const sayfalar = pdf.getPages();
  sayfalar.forEach((s, i) => {
    const t = `Sporkent Asistan · Gün Sonu Raporu · ${veri.gunAdi} · Sayfa ${i + 1}/${sayfalar.length}`;
    s.drawText(t, { x: A4[0] / 2 - N.widthOfTextAtSize(t, 8) / 2, y: 22, size: 8, font: N, color: R.soluk });
  });
  return await pdf.save();
}
