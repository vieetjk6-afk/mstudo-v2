/* ═══════════════════════════════════════════════════════════════════════════
   BỘ MẪU TRANG TRÍ (VNS Design cung cấp, tờ 25×35) — phần THUẦN: đổi số liệu
   một mẫu thành các ô (Cell) của một trang trong spread. Chuyển từ
   app/src/core/vns.ts bên Albumi (repo Album-layout), khác ở chỗ ra thẳng Cell.
   Toạ độ mẫu theo % của tờ; cỡ chữ, viền, bo góc theo % bề rộng tờ.
   ═══════════════════════════════════════════════════════════════════════════ */
import { LAYOUTS, nextUid, type ADVars, type Cell, type CellShape, type Spread } from "./designer-core";
import { fillText, isSampleText, type VnsVars } from "./vns-text";

type Form = "arch" | "oval" | "soft";
export type VnsSlot = [number, number, number, number, ("" | Form)?, { tilt?: number; frame?: string; tone?: "bw" | "sepia"; cut?: string; radius?: number }?];
export interface VnsShape {
  box: [number, number, number, number]; color: string; at: number;
  alpha?: number; line?: number; art?: string; tilt?: number; cut?: string; fade?: boolean; radius?: number; shade?: boolean; form?: Form;
}
export interface VnsText {
  box: [number, number, number]; size: number; font: string; or: string; color: string;
  fit?: number; lh?: number; italic?: boolean; align?: "left" | "right" | "center"; spacing?: number; weight?: number; rotate?: number; shadow?: number; strip?: boolean;
}
export interface VnsTemplate { bg: string; slots: VnsSlot[]; texts: VnsText[]; shapes?: VnsShape[] }

/** Một dòng mục lục: id, tên, thể loại, chủ đề, số ảnh, cờ (1 có chữ, 2 ảnh sát mép), số file dữ liệu */
export type VnsRow = [string, string, string, string, number, number, number];
export type VnsSide = "left" | "right";
/** Ảnh để đặt vào mẫu; r = rộng / cao (0 = chưa biết) */
export type VnsPhoto = { thumb: string; full: string; r: number };
type Box = { x: number; y: number; w: number; h: number };

export const VNS_CATS: [string, string][] = [
  ["album-cuoi", "Album cưới"], ["phong-su", "Phóng sự cưới"], ["truyen-thong", "Truyền thống"], ["ky-yeu", "Kỷ yếu"], ["song-hy", "Song hỷ"],
];
export const VNS_THEMES: [string, string][] = [
  ["cong-cuoi", "Cổng cưới"], ["mockup", "Mockup bìa"], ["chu-to-nho", "Chữ to nhỏ"], ["typo", "Typo, câu chữ"], ["nhe-nhang", "Nhẹ nhàng"],
  ["phu-kien", "Kẹp, ghim, phụ kiện"], ["cuon-phim", "Cuộn phim"], ["giay-rach", "Giấy rách"], ["tin-nhan", "Tin nhắn, mạng xã hội"],
];
export const VNS_NAMES = new Map([...VNS_CATS, ...VNS_THEMES]);

/** Phông, độ đậm và giãn dòng mặc định của từng kiểu chữ trong mẫu */
export const VNS_FONTS: Record<string, [string, number, number, boolean?]> = {
  serif: ["Cormorant Garamond", 500, 1.08], italic: ["Cormorant Garamond", 500, 1.4, true], script: ["Great Vibes", 400, 1.25],
  sans: ["Be Vietnam Pro", 400, 1.25], playfair: ["Playfair Display", 400, 1.25], lora: ["Lora", 400, 1.25], montserrat: ["Montserrat", 400, 1.25],
  oswald: ["Oswald", 400, 1.25], pinyon: ["Pinyon Script", 400, 1.25], alex: ["Alex Brush", 400, 1.25], dancing: ["Dancing Script", 400, 1.25],
  prata: ["Prata", 400, 1.05], fraunces: ["Fraunces", 400, 1.05], archivo: ["Archivo", 800, 1.05], anton: ["Anton", 400, 1.05],
  windsong: ["WindSong", 500, 1.05], ephesis: ["Ephesis", 400, 1.05], imperial: ["Imperial Script", 400, 1.05], songhy: ["Song Hy", 600, 1.05],
  phudu: ["Phudu", 800, 1.05], yeseva: ["Yeseva One", 400, 1.1], charm: ["Charm", 400, 1.25], italianno: ["Italianno", 400, 1.05],
  meaculpa: ["Mea Culpa", 400, 1.1], bigshoulders: ["Big Shoulders Display", 800, 1], unbounded: ["Unbounded", 600, 1.15],
  playwrite: ["Playwrite VN", 400, 1.6], patrick: ["Patrick Hand", 400, 1.2], mono: ["Space Mono", 400, 1.3], lobster: ["Lobster", 400, 1.15],
  noto: ["Noto Serif Display", 400, 1.1], grenze: ["Grenze Gotisch", 500, 1.05], cormorantsc: ["Cormorant SC", 500, 1.05], josefin: ["Josefin Sans", 300, 1.1],
};

/** Bề rộng một dòng chữ theo em */
export type Measure = (text: string, font: { family: string; weight: number; italic: boolean }) => number;

/** Cao của spread theo px thiết kế (cùng gốc với cỡ chữ, bo góc, viền của Cell) */
export const BASE_H = 500;
const SHEET = 25 / 35;
/** Khổ trang lệch tờ mẫu quá mức này thì giữ đúng tỉ lệ mẫu và chừa nền, không kéo méo */
const STRETCH = 0.15;

/** Ngắt dòng cho vừa bề rộng, các dòng dài xấp xỉ nhau */
export function wrapBalanced(text: string, room: number, width: (s: string) => number): string[] {
  const greedy = (max: number) => {
    const out: string[] = [];
    for (const row of text.split("\n")) {
      let cur = "";
      for (const w of row.split(/\s+/).filter(Boolean)) {
        const next = cur ? `${cur} ${w}` : w;
        if (cur && width(next) > max) { out.push(cur); cur = w; } else cur = next;
      }
      out.push(cur);
    }
    return out;
  };
  const base = greedy(room);
  if (base.length <= text.split("\n").length) return base;
  let lo = room / 3, hi = room;
  for (let i = 0; i < 12; i++) {
    const mid = (lo + hi) / 2, g = greedy(mid);
    if (g.length <= base.length && g.every((l) => width(l) <= room)) hi = mid; else lo = mid;
  }
  return greedy(hi);
}

/** Khung lớn chọn trước, ưu tiên ảnh cùng chiều (ngang / dọc) */
function assign(slots: { i: number; w: number; h: number }[], photos: VnsPhoto[]): Map<number, VnsPhoto> {
  const pool = [...photos], out = new Map<number, VnsPhoto>();
  for (const s of [...slots].sort((a, b) => b.w * b.h - a.w * a.h)) {
    if (!pool.length) break;
    const a = s.w / s.h, want = a > 1.1 ? "l" : a < 0.9 ? "p" : "";
    const k = pool.findIndex((p) => !want || (p.r >= 1 ? "l" : "p") === want);
    out.set(s.i, pool.splice(Math.max(0, k), 1)[0]);
  }
  return out;
}

const cell = (p: Partial<Cell> & Pick<Cell, "type">): Cell => ({
  uid: nextUid(), x: 0, y: 0, w: 0, h: 0, photo: null, full: null, scale: 1, posX: 50, posY: 50, filter: "none",
  text: "", role: "body", align: "center", size: null, color: null, overlay: false, upper: false, ...p,
});
const formShape = (form: "" | Form | undefined, radius: number | undefined, u: number): { shape?: CellShape; radius?: number } =>
  form === "arch" ? { shape: "arch" } : form === "oval" ? { shape: "circle" }
  : form === "soft" ? { shape: "rounded", radius: 3 * u } : radius ? { shape: "rounded", radius: radius * u } : {};
const isDark = (c: string) => [1, 3, 5].reduce((s, i, k) => s + parseInt(c.slice(i, i + 2), 16) * [0.299, 0.587, 0.114][k], 0) < 140;

export const toVnsVars = (v?: ADVars): VnsVars => {
  const bride = v?.bride?.trim() || undefined, groom = v?.groom?.trim() || undefined;
  return { bride, groom, title: bride && groom ? `${bride} & ${groom}` : undefined, date: v?.date?.trim() || undefined };
};

/**
 * Dựng mẫu thành các ô theo thứ tự lớp (nền giấy → trang trí / ảnh → chữ).
 * `aspect` = rộng / cao của cả mặt (spread); `side` = trang trái / phải, bỏ trống
 * = mẫu chiếm cả mặt (hình xem thử). Thiếu ảnh thì khung còn lại để trống.
 */
export function buildVnsCells(id: string, t: VnsTemplate, aspect: number, side: VnsSide | undefined, photos: VnsPhoto[], measure: Measure, vars: VnsVars = {}): Cell[] {
  const W = BASE_H * aspect, H = BASE_H;
  const page: Box = side ? { x: side === "left" ? 0 : W / 2, y: 0, w: W / 2, h: H } : { x: 0, y: 0, w: W, h: H };
  const pct = (r: Box): Box => ({ x: (r.x / W) * 100, y: (r.y / H) * 100, w: (r.w / W) * 100, h: (r.h / H) * 100 });
  const tag = { tplId: id, ...(side ? { side } : {}) };

  const ratio = page.w / page.h / SHEET;
  let sheet = page;
  if (ratio > 1 + STRETCH || ratio < 1 / (1 + STRETCH)) {
    const w = Math.min(page.w, page.h * SHEET), h = w / SHEET;
    sheet = { x: page.x + (page.w - w) / 2, y: page.y + (page.h - h) / 2, w, h };
  }
  const u = sheet.w / 100;
  const at = (b: readonly [number, number, number, number, ...unknown[]], free: boolean): Box => {
    let x0 = sheet.x + b[0] * u, x1 = x0 + b[2] * u;
    let y0 = sheet.y + (b[1] / 100) * sheet.h, y1 = y0 + (b[3] / 100) * sheet.h;
    // phần chạm mép tờ mẫu thì kéo tới mép trang
    if (!free) {
      if (b[0] <= 0.05) x0 = Math.min(x0, page.x);
      if (b[1] <= 0.05) y0 = Math.min(y0, page.y);
      if (b[0] + b[2] >= 99.95) x1 = Math.max(x1, page.x + page.w);
      if (b[1] + b[3] >= 99.95) y1 = Math.max(y1, page.y + page.h);
    }
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  };

  const rects = t.slots.map((s) => at(s, !!s[5]?.tilt || fixedCut(s[5]?.cut) || !!s[4]));
  const put = assign(rects.map((r, i) => ({ i, w: r.w, h: r.h })), photos);
  const shots = rects.map((r, i): Cell => {
    const [, , , , form, o = {}] = t.slots[i];
    const p = put.get(i);
    return cell({
      type: "photo", ...tag, ...pct(r), photo: p?.thumb ?? null, full: p?.full ?? null, filter: o.tone ?? "none", ...formShape(form, o.radius, u),
      ...(o.tilt ? { tilt: o.tilt } : {}), ...(o.cut ? { cut: o.cut } : {}), ...(o.frame ? { mat: { color: o.frame, side: 1.6 * u, bottom: 5 * u } } : {}),
    });
  });

  const under: Cell[][] = shots.map(() => []), over: Cell[] = [];
  for (const s of [...(t.shapes ?? [])].sort((a, b) => a.at - b.at)) {
    const host = hostOf(t, s, shots);
    const c = cell({
      type: "decor", ...tag, ...pct(at(s.box, !!s.tilt || fixedCut(s.cut))), ...formShape(s.form, s.radius, u),
      ...(s.tilt ? { tilt: s.tilt } : {}), ...(s.cut ? { cut: s.cut } : {}),
      decor: {
        color: s.color, ...(s.alpha != null ? { alpha: s.alpha } : {}), ...(s.fade ? { fade: true } : {}), ...(s.line ? { line: s.line * u } : {}),
        ...(s.art ? { art: s.art } : {}), ...(s.shade ? { shade: u } : {}), ...(host ? { host } : {}),
      },
    });
    (under[s.at] ?? over).push(c);
  }

  const texts: Cell[] = [];
  for (const x of t.texts) {
    const [family, weight, line, slant] = VNS_FONTS[x.font] ?? VNS_FONTS.serif;
    const italic = x.italic ?? !!slant;
    const text = fillText(x.or, vars);
    const width = (s: string) => measure(s, { family, weight, italic }) + ((x.spacing ?? 0) / 100) * Math.max(0, s.length - 1);
    const lh = x.strip ? 1.15 : Math.min(2.2 * line, Math.max(0.7 * line, x.lh ?? line));
    let boxW = Math.min(x.box[2], 100);
    if (!x.rotate && x.box[0] >= 0) boxW = Math.min(boxW, 100 - x.box[0]);
    const room = boxW * 0.99;
    // tên thật dài hơn chữ mẫu: thu theo số ký tự mẫu dự tính
    let size = x.size * (x.fit ? Math.max(0.5, Math.min(1, x.fit / Math.max(1, ...text.split("\n").map((r) => r.length)))) : 1);
    let lines = text.split("\n");
    if (!x.strip) {
      const parts = x.fit ? lines : text.split(/\s+/);
      size *= Math.max(0.25, Math.min(1, room / (Math.max(...parts.map(width), 0.01) * size)));
      const fold = () => { lines = x.fit ? text.split("\n") : wrapBalanced(text, room / size, width); };
      fold();
      // chữ dài xuống nhiều dòng không được chạy quá mép dưới tờ
      if (!x.rotate) while (size > 1.4 && x.box[1] + lines.length * lh * size * SHEET > 99) { size *= 0.94; fold(); }
    }
    const r: Box = { x: sheet.x + x.box[0] * u, y: sheet.y + (x.box[1] / 100) * sheet.h, w: boxW * u, h: lines.length * size * lh * u };
    let color = x.color;
    const tilt = x.rotate ? { tilt: x.rotate } : {};
    if (x.strip) {
      const h = r.h;
      r.w = (Math.max(...lines.map(width)) + 0.6) * size * u; r.h = h + 0.32 * size * u;
      over.push(cell({ type: "decor", ...tag, ...pct(r), ...tilt, decor: { color } }));
      r.y += 0.16 * size * u; r.h = h;
      color = isDark(x.color) ? "#ffffff" : "#16181b";
    }
    const shown = lines.join("\n");
    texts.push(cell({
      type: "text", ...tag, ...pct(r), ...tilt, text: shown, align: x.align ?? "center", size: size * u, color,
      font: { family, weight, italic, spacing: (x.spacing ?? 0) / 100, lh, ...(x.weight ? { stroke: (x.weight / 100) * 0.06 } : {}), ...(x.shadow ? { shadow: x.shadow / 100 } : {}) },
      ...(text === x.or && isSampleText(text) ? { sample: shown } : {}),
    }));
  }

  const paper = cell({ type: "decor", ...tag, ...pct(page), decor: { color: t.bg, paper: t.bg } });
  return [paper, ...shots.flatMap((c, i) => [...under[i], c]), ...over, ...texts];
}

/** Vệt cọ giữ nguyên hình; dải giấy rách (xe-…) chạm mép thì kéo tới mép như ảnh thường, cho khớp lớp giấy của nó */
const fixedCut = (cut?: string) => !!cut && !cut.startsWith("xe-");

/** Mảng màu nào đi theo ô ảnh nào khi khách dời ô */
function hostOf(t: VnsTemplate, s: VnsShape, shots: Cell[]): NonNullable<Cell["decor"]>["host"] {
  const [x, y, w, h] = s.box;
  for (const [i, back] of [[s.at, true], [s.at - 1, false]] as const) {
    const b = t.slots[i];
    if (!b) continue;
    const gaps = [b[0] - x, b[1] - y, x + w - b[0] - b[2], y + h - b[1] - b[3]];
    const p = shots[i], at = { uid: p.uid, x: p.x, y: p.y, w: p.w, h: p.h };
    if (back && (w < 90 || h < 85) && gaps.every((g) => g >= -0.05 && g <= 8)) return { ...at, mode: "wrap" };
    if (!back && (s.fade || (s.alpha ?? 1) < 1) && gaps.every((g) => g <= 0.5)) return { ...at, mode: "cover" };
  }
  return undefined;
}

/** Chỗ đứng hiện tại của mảng trang trí: đi theo ô ảnh chủ nếu ô đã dời hay đổi cỡ */
export function decorBox(c: Cell, cells: Cell[]): Box {
  const was = c.decor?.host;
  const now = was && cells.find((x) => x.uid === was.uid);
  if (!was || !now) return c;
  if (was.mode === "wrap") return { x: now.x + c.x - was.x, y: now.y + c.y - was.y, w: Math.max(0, now.w + c.w - was.w), h: Math.max(0, now.h + c.h - was.h) };
  const zx = now.w / was.w, zy = now.h / was.h;
  return { x: now.x + (c.x - was.x) * zx, y: now.y + (c.y - was.y) * zy, w: c.w * zx, h: c.h * zy };
}

/** Ô có thuộc trang này không: lấn sang hơn 10% bề rộng ô là tính */
export function onSide(c: Cell, side?: VnsSide): boolean {
  if (!side) return true; // hình mạng xã hội: mẫu chiếm cả hình
  if (c.type === "decor") return c.side === side;
  const [a, b] = side === "left" ? [0, 50] : [50, 100];
  return Math.min(b, c.x + c.w) - Math.max(a, c.x) > 0.1 * c.w;
}

/** Thay đúng một trang của spread bằng các ô vừa dựng; trang bên kia giữ nguyên */
export const placeVns = (s: Spread, side: VnsSide | undefined, cells: Cell[]): Spread => ({ ...s, layout: "mau", cells: [...s.cells.filter((c) => !onSide(c, side)), ...cells] });

/** Nhân bản các ô với mã mới, giữ liên kết trang trí ↔ ô ảnh */
export function cloneCells(cells: Cell[]): Cell[] {
  const ids = new Map(cells.map((c) => [c.uid, nextUid()]));
  return cells.map((c) => ({
    ...c, uid: ids.get(c.uid)!,
    ...(c.decor?.host ? { decor: { ...c.decor, host: { ...c.decor.host, uid: ids.get(c.decor.host.uid) ?? c.decor.host.uid } } } : {}),
  }));
}

/** Đổi sang bố cục khác thì chữ và trang trí của mẫu bỏ theo, chỉ giữ chữ người dùng tự thêm */
export const ownTexts = (s: Spread): Cell[] => s.cells.filter((c) => c.type === "text" && !c.tplId);

/** Chữ minh hoạ của mẫu còn y nguyên (tên, ngày của người khác) */
export const isUnsaved = (c: Cell) => !!c.sample && c.text === c.sample;

/** Điền lại tên, ngày vào chữ mẫu chưa sửa trên các trang đã dàn */
export function refillVars(spreads: Spread[], vars: VnsVars): Spread[] {
  const longest = (s: string) => Math.max(1, ...s.split("\n").map((l) => l.length));
  return spreads.map((s) => (!s.cells.some(isUnsaved) ? s : {
    ...s,
    cells: s.cells.map((c) => {
      if (!isUnsaved(c)) return c;
      const text = fillText(c.text, vars);
      if (text === c.text) return c;
      const next = { ...c, text, size: (c.size ?? 12) * Math.min(1, longest(c.text) / longest(text)) };
      delete next.sample;
      return next;
    }),
  }));
}

/** Trang trống lúc mới tạo album: chưa có ảnh, chữ còn là chữ mẫu của bố cục */
export function isBlankSeed(s: Spread): boolean {
  if (!LAYOUTS[s.layout] || s.bg || s.cells.some((c) => c.photo || c.tplId)) return false;
  const seed = LAYOUTS[s.layout].texts ?? [];
  const texts = s.cells.filter((c) => c.type === "text");
  return texts.length === seed.length && texts.every((c) => ["Bảo Hân & Hoàng Phú", "12 · 10 · 2025", "Chuyện của chúng mình…"].includes(c.text));
}

/** Ảnh sắp tới có hợp chiều với các khung của mẫu không: lệch càng ít càng tốt */
export function fitScore(t: VnsTemplate, photos: VnsPhoto[]): number {
  const wide = (r: number) => (!r ? 0 : r > 1.1 ? 1 : r < 0.9 ? -1 : 0);
  const slots = t.slots.map((b) => wide((b[2] / b[3]) * SHEET)).sort((a, b) => a - b);
  const shots = photos.slice(0, slots.length).map((p) => wide(p.r)).sort((a, b) => a - b);
  return slots.reduce<number>((n, x, i) => n + (shots[i] == null ? 1 : Math.abs(x - shots[i]) / 2), 0) / Math.max(1, slots.length);
}

/** Xếp các ảnh thành nhiều spread, mỗi trang một mẫu hợp chiều ảnh; ảnh không vừa mẫu nào thì dừng */
export function planVnsSpreads(list: { id: string; t: VnsTemplate }[], photos: VnsPhoto[], aspect: number, measure: Measure, vars: VnsVars, firstId: number, single = false): { spreads: Spread[]; left: number } {
  const pool = [...photos], out: Spread[] = [], times = new Map<string, number>();
  const min = Math.min(...list.map((m) => m.t.slots.length));
  const next = (side?: VnsSide) => {
    const fits = list.filter((m) => m.t.slots.length <= pool.length);
    // trang trái chừa đủ ảnh cho trang phải; trang phải dùng hết hoặc chừa đủ một spread
    const spare = fits.filter((m) => {
      const left = pool.length - m.t.slots.length;
      return side === "left" ? left >= min : left === 0 || left >= (side ? 2 : 1) * min;
    });
    const ok = spare.length ? spare : fits;
    if (!ok.length) return null;
    const least = Math.min(...ok.map((m) => times.get(m.id) ?? 0));
    const best = ok.filter((m) => (times.get(m.id) ?? 0) === least).map((m, i) => ({ m, v: fitScore(m.t, pool) + i * 0.004 })).sort((a, b) => a.v - b.v)[0].m;
    times.set(best.id, least + 1);
    return best;
  };
  while (pool.length && out.length < 200) {
    let s: Spread = { id: firstId + out.length, layout: "mau", cells: [] };
    for (const side of single ? [undefined] : (["left", "right"] as const)) {
      const m = next(side);
      if (m) s = placeVns(s, side, buildVnsCells(m.id, m.t, aspect, side, pool.splice(0, m.t.slots.length), measure, vars));
    }
    if (!s.cells.length) break;
    out.push(s);
  }
  return { spreads: out, left: pool.length };
}

const fold = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/gi, "d").toLowerCase();
export type VnsKind = "all" | "text" | "photo" | "bleed" | "margin";
export type VnsFilter = { q: string; topic: string; count: string; kind: VnsKind; fav: boolean };
/** Lọc mục lục; tìm không dấu, mọi từ khoá phải có trong tên hoặc chủ đề */
export function filterVns(rows: VnsRow[], f: VnsFilter, favs: Set<string>): VnsRow[] {
  const words = fold(f.q).split(/\s+/).filter(Boolean);
  const names = new Map([...VNS_NAMES].map(([k, v]) => [k, fold(v)]));
  return rows.filter((r) =>
    (!f.fav || favs.has(r[0])) && (!f.topic || r[2] === f.topic || r[3] === f.topic) && (!f.count || r[4] === Number(f.count))
    && (f.kind === "all" || (f.kind === "text" ? (r[5] & 1) > 0 : f.kind === "photo" ? !(r[5] & 1) : f.kind === "bleed" ? (r[5] & 2) > 0 : !(r[5] & 2)))
    && (!words.length || ((hay) => words.every((w) => hay.includes(w)))(`${fold(r[1])} ${names.get(r[2]) ?? ""} ${names.get(r[3]) ?? ""}`)));
}
