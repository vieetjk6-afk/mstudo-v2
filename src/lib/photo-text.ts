/**
 * TÌM ẢNH THEO SỐ BIB / CHỮ TRÊN ẢNH — phần LUẬT (thuần, không DOM, không DB).
 *
 * Album sự kiện (giải chạy, hội thao, hội nghị) có vài nghìn tấm và câu khách hỏi
 * là "ảnh của số 1234 đâu". Trình duyệt studio đọc chữ trên từng ảnh bằng OCR
 * (@/lib/photo-text-browser); file này quyết định CHỮ NÀO đáng giữ làm từ khoá,
 * và biến câu khách gõ thành đúng dạng từ khoá đó để so khớp CHÍNH XÁC trong DB
 * (`text_tokens @> '{1234}'`, chỉ mục GIN).
 *
 * Hai phía (lúc ghi và lúc tìm) đi qua CÙNG một hàm chuẩn hoá — lệch nhau một
 * chút (một bên bỏ dấu, bên kia không) là tìm "Hà Nội" không bao giờ ra gì, mà
 * không có lỗi nào hiện ra.
 *
 * Vài luật cố ý:
 *
 *  • SỐ từ 2 tới 6 chữ số. Một chữ số đứng riêng gần như luôn là rác OCR (vạch
 *    kẻ, mép biển hiệu) — giữ lại thì tìm "7" ra nửa album. BIB thật hiếm khi
 *    dưới 2 chữ số, và khách gõ "7" thì vẫn nói rõ là cần ít nhất 2 ký tự.
 *  • CHỮ từ 3 ký tự, phải có nguyên âm hoặc là chữ-số trộn (A123). OCR đọc
 *    hoa văn váy, lá cây ra "IIl", "WWW", "TTT" — chuỗi không nguyên âm toàn
 *    một kiểu ký tự là rác.
 *  • SỬA NHẦM LẪN KINH ĐIỂN của OCR khi cụm chủ yếu là số: O→0, I/L→1, S→5,
 *    B→8, Z→2, G→6. "12O4" là 1204, không phải một từ. Chỉ sửa khi phần lớn đã
 *    là số — "BOSS" không được thành "8055".
 *  • Bỏ dấu tiếng Việt (đ→D) để khách gõ có dấu hay không đều khớp.
 */

/** Số ký tự tối đa của một từ khoá — dài hơn gần như luôn là OCR dính chữ. */
export const DO_DAI_TOI_DA = 24;
/** Trần số từ khoá mỗi ảnh (ảnh băng rôn dày chữ không được phình cột). */
export const TU_KHOA_TOI_DA_MOI_ANH = 40;
/** Độ tin cậy tối thiểu (0…100) của một từ OCR để được giữ. */
export const DO_TIN_TOI_THIEU = 55;

const NHAM_SANG_SO: Record<string, string> = { O: "0", Q: "0", D: "0", I: "1", L: "1", T: "1", S: "5", B: "8", Z: "2", G: "6" };

/** IN HOA, bỏ dấu tiếng Việt, đ→D. */
export function boDau(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .toUpperCase();
}

/** Cụm "gần như số" (≥ 60% là chữ số và có ít nhất 2 chữ số) → sửa nhầm lẫn OCR. */
function suaNhamSo(t: string): string {
  const so = (t.match(/\d/g) ?? []).length;
  if (so < 2 || so / t.length < 0.6) return t;
  let out = "";
  for (const c of t) {
    if (/\d/.test(c)) out += c;
    else if (NHAM_SANG_SO[c]) out += NHAM_SANG_SO[c];
    else return t; // còn ký tự lạ (A, K…) → có thể là mã như "K12": giữ nguyên
  }
  return out;
}

/** Một cụm đã chuẩn hoá có đáng làm từ khoá không. */
export function laTuKhoaTot(t: string): boolean {
  if (!t || t.length > DO_DAI_TOI_DA) return false;
  if (/^\d+$/.test(t)) return t.length >= 2 && t.length <= 6;
  if (t.length < 3) return false;
  const coSo = /\d/.test(t);
  const coNguyenAm = /[AEIOUY]/.test(t);
  if (!coSo && !coNguyenAm) return false;
  // Một ký tự lặp suốt cụm ("IIII", "OOO") là hoa văn, không phải chữ.
  if (/^(.)\1+$/.test(t)) return false;
  return true;
}

/** Tách một đoạn chữ thành các cụm đã chuẩn hoá (chưa lọc). */
export function tachCum(text: string): string[] {
  return boDau(text)
    .split(/[^A-Z0-9]+/)
    .filter(Boolean)
    .map(suaNhamSo);
}

export type TuOcr = { text: string; confidence: number };

/**
 * Từ kết quả OCR (từng từ kèm độ tin) → danh sách từ khoá của một ảnh,
 * không trùng, đã sắp xếp (để hai lượt quét cùng ảnh ra cùng một mảng).
 */
export function tuKhoaTuOcr(words: readonly TuOcr[], doTin = DO_TIN_TOI_THIEU): string[] {
  const set = new Set<string>();
  for (const w of words) {
    if (!(w.confidence >= doTin)) continue;
    for (const c of tachCum(w.text)) if (laTuKhoaTot(c)) set.add(c);
  }
  return [...set].sort().slice(0, TU_KHOA_TOI_DA_MOI_ANH);
}

/** Kiểm một mảng từ khoá client gửi lên: chỉ giữ cái đã đúng chuẩn. */
export function locTuKhoa(raw: unknown): string[] | null {
  if (!Array.isArray(raw) || raw.length > TU_KHOA_TOI_DA_MOI_ANH) return null;
  const out = new Set<string>();
  for (const v of raw) {
    if (typeof v !== "string") return null;
    const c = tachCum(v);
    // Mỗi phần tử phải ĐÚNG là một cụm đã chuẩn — không nhận "12 34" hay "abc".
    if (c.length !== 1 || c[0] !== v || !laTuKhoaTot(v)) return null;
    out.add(v);
  }
  return [...out].sort();
}

export type TruyVan = { ok: true; tuKhoa: string[] } | { ok: false; loi: "trong" | "qua_ngan" | "qua_dai" };

/**
 * Câu khách gõ → các từ khoá phải CÙNG có trên ảnh (AND).
 *
 * "1234" → ["1234"]; "Nguyễn An" → ["NGUYEN"] ("AN" quá ngắn, bỏ — nếu bỏ hết
 * thì báo quá ngắn chứ không tìm rỗng, vì tìm rỗng là trả nguyên album).
 */
export function chuanHoaTruyVan(q: string): TruyVan {
  const s = String(q ?? "").trim();
  if (!s) return { ok: false, loi: "trong" };
  if (s.length > 80) return { ok: false, loi: "qua_dai" };
  const cum = [...new Set(tachCum(s).filter(laTuKhoaTot))].slice(0, 5);
  if (!cum.length) return { ok: false, loi: "qua_ngan" };
  return { ok: true, tuKhoa: cum };
}

/**
 * NHỊ PHÂN HOÁ CỤC BỘ (Sauvola) — bước làm sạch ảnh TRƯỚC khi đưa cho OCR.
 *
 * Vì sao cần: ngưỡng toàn ảnh (Otsu, mặc định của tesseract) hỏng đúng ở cảnh
 * giải chạy — số đen trên BIB trắng, BIB nằm trên áo đỏ, áo trên nền cây lá.
 * Đo thật trong Chromium: đưa thẳng ảnh màu vào thì tesseract đọc "THC" thay
 * cho "1234". Ngưỡng tính theo TỪNG VÙNG (trung bình ± độ lệch trong cửa sổ
 * ~1/40 cạnh ảnh) thì mặt BIB thành nền trắng, nét số thành đen, và mảng màu
 * phẳng (áo, trời) biến mất.
 *
 * `doLechMin`: vùng phẳng (độ lệch nhỏ) luôn thành trắng — không có nó thì
 * nhiễu nhỏ trên áo, trên trời bị khuếch thành lốm đốm đen mà OCR đọc ra rác.
 *
 * Thuần số học trên mảng mức xám (0…255) → mảng 0/255 cùng cỡ. Dùng ảnh tích
 * phân nên O(W×H) bất kể cửa sổ to nhỏ: ảnh 1.600 px mất vài chục mili-giây.
 */
export function nhiPhanCucBo(xam: ArrayLike<number>, W: number, H: number, k = 0.25, doLechMin = 18): Uint8ClampedArray {
  const W1 = W + 1;
  const S = new Float64Array(W1 * (H + 1));
  const Q = new Float64Array(W1 * (H + 1));
  for (let y = 0; y < H; y++) {
    let rs = 0;
    let rq = 0;
    for (let x = 0; x < W; x++) {
      const v = xam[y * W + x];
      rs += v;
      rq += v * v;
      S[(y + 1) * W1 + x + 1] = S[y * W1 + x + 1] + rs;
      Q[(y + 1) * W1 + x + 1] = Q[y * W1 + x + 1] + rq;
    }
  }
  const r = Math.max(8, Math.round(Math.min(W, H) / 40));
  const out = new Uint8ClampedArray(W * H);
  for (let y = 0; y < H; y++) {
    const y0 = Math.max(0, y - r);
    const y1 = Math.min(H, y + r + 1);
    for (let x = 0; x < W; x++) {
      const x0 = Math.max(0, x - r);
      const x1 = Math.min(W, x + r + 1);
      const n = (x1 - x0) * (y1 - y0);
      const s = S[y1 * W1 + x1] - S[y0 * W1 + x1] - S[y1 * W1 + x0] + S[y0 * W1 + x0];
      const q = Q[y1 * W1 + x1] - Q[y0 * W1 + x1] - Q[y1 * W1 + x0] + Q[y0 * W1 + x0];
      const m = s / n;
      const sd = Math.sqrt(Math.max(0, q / n - m * m));
      out[y * W + x] = sd > doLechMin && xam[y * W + x] < m * (1 + k * (sd / 128 - 1)) ? 0 : 255;
    }
  }
  return out;
}

export type Hop = { x: number; y: number; w: number; h: number };

/**
 * TÌM VÙNG TRÔNG GIỐNG MỘT DÒNG CHỮ trên ảnh đã nhị phân hoá (0 = nét).
 *
 * Vì sao cần: một ảnh giải chạy có hai ba người, mỗi người một BIB ở một chỗ.
 * Đọc cả ảnh một lượt thì tesseract gộp chúng thành một "khối" rồi bỏ cả (đo
 * thật: hai BIB 512 và 78 cạnh nhau → không đọc ra gì). Cắt từng dòng ra đọc
 * riêng thì mỗi lượt chỉ còn một dòng gọn — đúng thứ OCR giỏi nhất.
 *
 * Cách làm, toàn số học:
 *   1. Gán nhãn thành phần liên thông của điểm đen (4 hướng).
 *   2. Giữ những mảng có dáng KÝ TỰ: cao 12 px…¼ ảnh, không quá bè, độ đặc vừa
 *      phải. Viền BIB, mép áo (dài mảnh) và lốm đốm (quá nhỏ) bị loại.
 *   3. Nối hai ký tự thành một dòng khi chúng chồng nhau theo chiều dọc ≥ 50%,
 *      cao xêm xêm (≤ 1,6 lần) và cách nhau ngang ≤ 1,2 lần chiều cao.
 *   4. Dòng có ≥ 2 ký tự mới là ứng viên (BIB ít nhất 2 chữ số — cùng luật với
 *      laTuKhoaTot), nới rộng 30% chiều cao để OCR có lề.
 */
export function timVungChu(bw: ArrayLike<number>, W: number, H: number, toiDa = 14): Hop[] {
  const nhan = new Int32Array(W * H).fill(-1);
  type Manh = Hop & { n: number };
  const manh: Manh[] = [];
  const stack: number[] = [];
  for (let i = 0; i < W * H; i++) {
    if (bw[i] !== 0 || nhan[i] !== -1) continue;
    const id = manh.length;
    let x0 = W, y0 = H, x1 = -1, y1 = -1, n = 0;
    nhan[i] = id;
    stack.push(i);
    while (stack.length) {
      const j = stack.pop()!;
      const x = j % W;
      const y = (j - x) / W;
      n++;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
      if (x > 0 && bw[j - 1] === 0 && nhan[j - 1] === -1) { nhan[j - 1] = id; stack.push(j - 1); }
      if (x < W - 1 && bw[j + 1] === 0 && nhan[j + 1] === -1) { nhan[j + 1] = id; stack.push(j + 1); }
      if (y > 0 && bw[j - W] === 0 && nhan[j - W] === -1) { nhan[j - W] = id; stack.push(j - W); }
      if (y < H - 1 && bw[j + W] === 0 && nhan[j + W] === -1) { nhan[j + W] = id; stack.push(j + W); }
    }
    manh.push({ x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1, n });
  }

  const kyTu = manh.filter((m) => {
    if (m.h < 12 || m.h > H / 4) return false;
    if (m.w > m.h * 1.5 || m.w < 2) return false;
    const dac = m.n / (m.w * m.h);
    return dac > 0.12 && dac < 0.95;
  });

  // Nối ký tự thành dòng (union-find; ký tự sắp theo x nên chỉ xét láng giềng gần).
  kyTu.sort((a, b) => a.x - b.x);
  const cha = kyTu.map((_, i) => i);
  const goc = (i: number): number => (cha[i] === i ? i : (cha[i] = goc(cha[i])));
  for (let i = 0; i < kyTu.length; i++) {
    const a = kyTu[i];
    for (let j = i + 1; j < kyTu.length; j++) {
      const b = kyTu[j];
      const hMax = Math.max(a.h, b.h);
      if (b.x - (a.x + a.w) > hMax * 1.2) break;
      const chong = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
      if (chong < Math.min(a.h, b.h) * 0.5) continue;
      if (hMax / Math.min(a.h, b.h) > 1.6) continue;
      cha[goc(j)] = goc(i);
    }
  }
  const nhom = new Map<number, { hop: Hop; so: number; hTb: number }>();
  kyTu.forEach((k, i) => {
    const r = goc(i);
    const g = nhom.get(r);
    if (!g) nhom.set(r, { hop: { x: k.x, y: k.y, w: k.w, h: k.h }, so: 1, hTb: k.h });
    else {
      const x0 = Math.min(g.hop.x, k.x);
      const y0 = Math.min(g.hop.y, k.y);
      g.hop = { x: x0, y: y0, w: Math.max(g.hop.x + g.hop.w, k.x + k.w) - x0, h: Math.max(g.hop.y + g.hop.h, k.y + k.h) - y0 };
      g.hTb = (g.hTb * g.so + k.h) / (g.so + 1);
      g.so++;
    }
  });
  return [...nhom.values()]
    .filter((g) => g.so >= 2)
    .sort((a, b) => b.hop.w * b.hop.h - a.hop.w * a.hop.h)
    .slice(0, toiDa)
    .map(({ hop, hTb }) => {
      const le = Math.round(hTb * 0.3);
      const x = Math.max(0, hop.x - le);
      const y = Math.max(0, hop.y - le);
      return { x, y, w: Math.min(W, hop.x + hop.w + le) - x, h: Math.min(H, hop.y + hop.h + le) - y };
    });
}

/**
 * Chế độ chia trang của tesseract cho hai kiểu lượt đọc.
 *
 * Đo thật (desktop/test/photo-text-browser.mjs): "chữ rải rác" (11) — thứ nghe
 * hợp nhất với số trên áo — KHÔNG trả về gì với bộ dữ liệu này. "Tự động" (3)
 * trên cả ảnh đọc được băng rôn nhưng bỏ sót BIB (coi mảng BIB là hình), nên
 * BIB được đọc từ những DÒNG cắt riêng (timVungChu) ở chế độ "một dòng" (7).
 */
export const PSM_CA_ANH = "3";
export const PSM_MOT_DONG = "7";
