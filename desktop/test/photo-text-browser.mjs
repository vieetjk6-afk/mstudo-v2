/* Kiểm thử ĐẦU-CUỐI phần đọc số BIB / chữ, chạy trong Chromium THẬT.
 *
 * Bài desktop/test/photo-text.mjs chứng minh luật chuẩn hoá. Bài này trả lời
 * câu còn lại: với ĐÚNG cấu hình của @/lib/photo-text-browser (worker, lõi WASM
 * và dữ liệu chữ tự phục vụ từ /ocr, không blob worker) và ĐÚNG CSP của
 * next.config.mjs, OCR có khởi động được không, và có đọc ra số áo trên một
 * cảnh dựng bằng canvas không. CSP chặn âm thầm là kiểu hỏng đã xảy ra với
 * MediaPipe — bài này bắt nó trước khi tới tay studio.
 *
 *   npm run test:photo-text-browser     (cần đã chạy postinstall → public/ocr)
 */
import { chromium } from "playwright";
import { createServer } from "node:http";
import { readFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { nhiPhanCucBo, PSM_CA_ANH, PSM_MOT_DONG, timVungChu, tuKhoaTuOcr } from "../../src/lib/photo-text.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
let fail = 0;
const ok = (name, cond, note = "") => {
  if (!cond) fail++;
  console.log(`${cond ? "✓" : "✗"} ${name}${cond ? "" : `  ${note}`}`);
};

if (!existsSync(join(ROOT, "public", "ocr", "worker.min.js"))) {
  console.log("Bỏ qua: chưa có public/ocr (chạy `node scripts/chep-mediapipe.mjs`).");
  process.exit(0);
}

// Cùng script-src với next.config.mjs (phần CSP đang thực thi).
const CSP =
  "script-src 'self' 'unsafe-inline' 'unsafe-eval' https://*.google.com https://*.gstatic.com https://*.googleapis.com; object-src 'none'; base-uri 'self'";

const PAGE = `<!doctype html><meta charset="utf-8"><canvas id="c" width="1600" height="1067"></canvas>
<script src="/tess/tesseract.min.js"></script>`;

const server = createServer((req, res) => {
  const url = new URL(req.url, "http://x");
  let file = null, type = "text/html";
  if (url.pathname === "/") return res.writeHead(200, { "Content-Type": type, "Content-Security-Policy": CSP }).end(PAGE);
  if (url.pathname.startsWith("/ocr/")) file = join(ROOT, "public", url.pathname);
  if (url.pathname === "/tess/tesseract.min.js") file = join(ROOT, "node_modules", "tesseract.js", "dist", "tesseract.min.js");
  if (!file || !existsSync(file)) return res.writeHead(404).end();
  type = file.endsWith(".js") ? "text/javascript" : "application/octet-stream";
  res.writeHead(200, { "Content-Type": type, "Content-Security-Policy": CSP }).end(readFileSync(file));
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${server.address().port}`;

const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  const cspLoi = [];
  page.on("console", (m) => /Content Security Policy|Refused/.test(m.text()) && cspLoi.push(m.text()));
  await page.goto(base);
  // Nạp hàm làm sạch CỦA CODE THẬT vào trang (node đã bỏ kiểu TS khi nạp).
  await page.evaluate(`window.nhiPhanCucBo = ${nhiPhanCucBo.toString()}; window.timVungChu = ${timVungChu.toString()};`);

  /** Ba cảnh dựng bằng canvas, mỗi cảnh một kiểu khó. */
  const CANH = {
    // Một người chạy, BIB hơi nghiêng trên áo đỏ, nền lốm đốm, băng rôn chữ trắng nền xanh.
    motNguoi: { can: ["1234", "MARATHON"] },
    // Hai người, BIB nhỏ hơn (chữ ~70 px), một BIB có chữ nhà tài trợ phía trên số.
    haiNguoi: { can: ["512", "78", "VNEXPRESS"] },
    // Ảnh không có chữ nào (cảnh cây cỏ) → không được sinh từ khoá rác.
    khongChu: { can: [] },
  };
  const t0 = Date.now();
  const ketQua = await page.evaluate(async ({ psm }) => {
    function nen(g) {
      const grd = g.createLinearGradient(0, 0, 0, 1067);
      grd.addColorStop(0, "#8fb3d9");
      grd.addColorStop(1, "#5d7a4a");
      g.fillStyle = grd;
      g.fillRect(0, 0, 1600, 1067);
      let seed = 7;
      const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
      for (let i = 0; i < 1500; i++) {
        g.fillStyle = `rgba(${(rnd() * 255) | 0},${(rnd() * 255) | 0},${(rnd() * 255) | 0},.25)`;
        g.fillRect(rnd() * 1600, rnd() * 1067, 6, 6);
      }
    }
    function bib(g, x, y, so, co, goc, aoMau, taiTro) {
      g.fillStyle = aoMau;
      g.fillRect(x - co * 2.1, y - co * 2.6, co * 4.2, co * 5.4);
      g.save();
      g.translate(x, y);
      g.rotate(goc);
      g.fillStyle = "#fff";
      g.fillRect(-co * 1.5, -co * 0.95, co * 3, co * 1.9);
      g.fillStyle = "#111";
      g.textAlign = "center";
      g.textBaseline = "middle";
      if (taiTro) {
        g.font = `bold ${Math.round(co * 0.32)}px Arial`;
        g.fillText(taiTro, 0, -co * 0.6);
      }
      g.font = `bold ${co}px Arial`;
      g.fillText(so, 0, co * 0.12);
      g.restore();
    }
    const ve = {
      motNguoi(g) {
        nen(g);
        bib(g, 770, 640, "1234", 110, -0.05, "#c0392b");
        g.fillStyle = "#1a3c8c";
        g.fillRect(1050, 120, 470, 90);
        g.fillStyle = "#fff";
        g.font = "bold 60px Arial";
        g.textAlign = "left";
        g.textBaseline = "alphabetic";
        g.fillText("MARATHON", 1085, 188);
      },
      haiNguoi(g) {
        nen(g);
        bib(g, 450, 600, "512", 72, 0.04, "#2c3e50", "VNEXPRESS");
        bib(g, 1150, 560, "78", 70, -0.06, "#e67e22");
      },
      khongChu(g) {
        nen(g);
        for (let i = 0; i < 40; i++) {
          g.fillStyle = i % 2 ? "#2e7d32" : "#1b5e20";
          g.beginPath();
          g.ellipse(80 + (i * 37) % 1500, 300 + ((i * 53) % 600), 60, 30, i, 0, Math.PI * 2);
          g.fill();
        }
      },
    };
    // ĐÚNG cấu hình của napOcr() trong src/lib/photo-text-browser.ts.
    const w = await Tesseract.createWorker("eng", Tesseract.OEM.LSTM_ONLY, {
      workerPath: "/ocr/worker.min.js",
      corePath: "/ocr",
      langPath: "/ocr",
      gzip: true,
      workerBlobURL: false,
    });
    const out = {};
    for (const [ten, fn] of Object.entries(ve)) {
      const c = document.createElement("canvas");
      c.width = 1600;
      c.height = 1067;
      const g = c.getContext("2d", { willReadFrequently: true });
      fn(g);
      // ĐÚNG đường lamSach(): mức xám → nhiPhanCucBo → canvas.
      const im = g.getImageData(0, 0, 1600, 1067);
      const d = im.data;
      const xam = new Uint8ClampedArray(1600 * 1067);
      for (let i = 0; i < xam.length; i++) xam[i] = 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2];
      const bw = window.nhiPhanCucBo(xam, 1600, 1067);
      for (let i = 0; i < bw.length; i++) d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = bw[i];
      g.putImageData(im, 0, 0);
      const t1 = performance.now();
      const words = [];
      const gom = (data) => {
        for (const b of data.blocks ?? []) for (const p of b.paragraphs ?? []) for (const l of p.lines ?? []) for (const x of l.words ?? []) words.push({ text: x.text, confidence: x.confidence });
      };
      // ĐÚNG đường docChu(): cả ảnh ở PSM_CA_ANH, rồi từng vùng ở PSM_MOT_DONG.
      await w.setParameters({ tessedit_pageseg_mode: psm.caAnh });
      gom((await w.recognize(c, {}, { blocks: true, text: false })).data);
      const vung = window.timVungChu(bw, 1600, 1067);
      await w.setParameters({ tessedit_pageseg_mode: psm.motDong });
      for (const v of vung) gom((await w.recognize(c, { rectangle: { left: v.x, top: v.y, width: v.w, height: v.h } }, { blocks: true, text: false })).data);
      out[ten] = { words, ms: Math.round(performance.now() - t1) };
    }
    await w.terminate();
    return out;
  }, { psm: { caAnh: PSM_CA_ANH, motDong: PSM_MOT_DONG } });
  const ms = Date.now() - t0;
  ok("CSP không chặn worker / lõi WASM / dữ liệu chữ", cspLoi.length === 0, cspLoi.join(" | "));
  for (const [ten, { can }] of Object.entries(CANH)) {
    const tk = tuKhoaTuOcr(ketQua[ten].words);
    if (process.env.DEBUG) console.log(ten, JSON.stringify(ketQua[ten].words));
    if (can.length) for (const x of can) ok(`[${ten}] đọc ra “${x}” (từ khoá: ${JSON.stringify(tk)}, ${ketQua[ten].ms} ms)`, tk.includes(x));
    else ok(`[${ten}] ảnh không chữ → không sinh từ khoá rác (${JSON.stringify(tk)})`, tk.length === 0);
  }
  ok(`Cả ba cảnh (gồm lần nạp đầu) dưới 60 giây (${(ms / 1000).toFixed(1)} s)`, ms < 60_000);
} finally {
  await browser.close();
  server.close();
}
console.log(fail ? `\n${fail} kiểm thử HỎNG` : "\nTất cả kiểm thử đạt");
process.exit(fail ? 1 : 0);
