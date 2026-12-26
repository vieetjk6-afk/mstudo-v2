"use client";

/* Nạp bộ mẫu trang trí từ /vns (mục lục + số liệu chia nhỏ, chỉ tải phần cần) và
 * đo chữ bằng đúng phông sẽ vẽ. */
import "./vns-fonts";
import type { Cell } from "./designer-core";
import { VNS_FONTS, type Measure, type VnsRow, type VnsTemplate } from "./vns-core";

async function get<T>(f: string): Promise<T> {
  const r = await fetch(`/vns/data/${f}.json`);
  if (!r.ok) throw new Error("Không tải được bộ mẫu. Kiểm tra mạng rồi thử lại.");
  return r.json() as Promise<T>;
}

let index: Promise<VnsRow[]> | null = null;
export function vnsIndex(): Promise<VnsRow[]> {
  index ??= get<VnsRow[]>("index").catch((e) => { index = null; throw e; });
  return index;
}

const fontCss = (f: { family: string; weight: number; italic: boolean }, px: number) => `${f.italic ? "italic " : ""}${f.weight} ${px}px "${f.family}", serif`;
const loadFont = (f: { family: string; weight: number; italic: boolean }, text: string) => document.fonts.load(fontCss(f, 32), text).catch(() => []);

const parts = new Map<number, Promise<Record<string, VnsTemplate>>>();
/** Số liệu của một mẫu, đã nạp sẵn phông để đo và vẽ chữ đúng */
export async function vnsTemplate(row: VnsRow): Promise<VnsTemplate> {
  let p = parts.get(row[6]);
  if (!p) {
    p = get<Record<string, VnsTemplate>>(String(row[6]));
    p.catch(() => parts.delete(row[6]));
    parts.set(row[6], p);
  }
  const t = (await p)[row[0]];
  if (!t) throw new Error(`Không tìm thấy mẫu ${row[1]}.`);
  await Promise.all(t.texts.map((x) => {
    const [family, weight, , slant] = VNS_FONTS[x.font] ?? VNS_FONTS.serif;
    return loadFont({ family, weight, italic: x.italic ?? !!slant }, x.or);
  }));
  return t;
}

/** Nạp phông của các dòng chữ trước khi vẽ lên canvas (trang chưa mở thì phông chưa tải) */
export const loadCellFonts = (cells: Cell[]) => Promise.all(cells.map((c) => (c.font ? loadFont(c.font, c.text) : null)));

let pen: CanvasRenderingContext2D | null = null;
/** Bề rộng chữ theo em, tính cả nét bay ra ngoài của phông viết tay */
export const measureText: Measure = (text, f) => {
  pen ??= document.createElement("canvas").getContext("2d")!;
  pen.font = fontCss(f, 100);
  const m = pen.measureText(text);
  return Math.max(1, m.width, m.actualBoundingBoxLeft + m.actualBoundingBoxRight) / 100;
};

const FAV = "ad_vns_favs";
export function loadVnsFavs(): string[] {
  try { const v = JSON.parse(localStorage.getItem(FAV) ?? "[]"); return Array.isArray(v) ? v.filter((x) => typeof x === "string") : []; } catch { return []; }
}
export function saveVnsFavs(ids: string[]) { try { localStorage.setItem(FAV, JSON.stringify(ids)); } catch { /* trình duyệt chặn lưu — bỏ qua */ } }
