"use client";

/* VẼ các ô của bộ mẫu trang trí lên canvas khi xuất file in — cùng hình với
 * vns-view.tsx. Mọi toạ độ là px của file xuất; k = px xuất trên một px thiết kế. */
import { cellFilter, cellPath, type Cell } from "./designer-core";
import { artUrl, withAlpha } from "./vns-view";

type Box = { x: number; y: number; w: number; h: number };

const arts = new Map<string, Promise<HTMLImageElement>>();
function art(name: string): Promise<HTMLImageElement> {
  let p = arts.get(name);
  if (!p) {
    p = new Promise<HTMLImageElement>((ok, no) => {
      const im = new Image();
      im.onload = () => ok(im);
      im.onerror = () => no(new Error(`Thiếu hoạ tiết ${name}`));
      im.src = artUrl(name);
    });
    p.catch(() => arts.delete(name));
    arts.set(name, p);
  }
  return p;
}

function board(w: number, h: number): CanvasRenderingContext2D {
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h));
  const ctx = c.getContext("2d")!;
  ctx.scale(c.width / w, c.height / h);
  return ctx;
}
function turned(ctx: CanvasRenderingContext2D, b: Box, deg: number | undefined, fn: () => void) {
  ctx.save();
  if (deg) {
    const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
    ctx.translate(cx, cy); ctx.rotate((deg * Math.PI) / 180); ctx.translate(-cx, -cy);
  }
  fn();
  ctx.restore();
}

/** Ô ảnh cần bộ vẽ này (nghiêng, vòm, viền dán, giấy rách); ô thường vẫn vẽ như cũ */
export const needsStyledDraw = (c: Cell) => !!(c.tilt || c.mat || c.cut || c.shape === "arch");

export async function drawStyledPhoto(ctx: CanvasRenderingContext2D, c: Cell, im: HTMLImageElement, b: Box, k: number) {
  const mask = c.cut ? await art(`${c.cut}-m`) : null;
  const m = c.mat;
  const side = m ? Math.min(m.side * k, b.w / 3) : 0, top = m ? Math.min(m.side * k, b.h / 4) : 0, bottom = m ? Math.min(m.bottom * k, b.h / 2) : 0;
  const iw = b.w - 2 * side, ih = b.h - top - bottom;
  const x = board(b.w, b.h);
  x.imageSmoothingQuality = "high";
  x.save();
  x.beginPath(); x.rect(side, top, iw, ih); x.clip();
  // như CSS: ảnh phủ kín khung theo điểm neo, rồi phóng quanh tâm khung
  const s = Math.max(iw / im.width, ih / im.height), dw = im.width * s, dh = im.height * s;
  x.translate(side + iw / 2, top + ih / 2); x.scale(c.scale, c.scale); x.translate(-iw / 2, -ih / 2);
  x.filter = cellFilter(c, k);
  x.drawImage(im, (iw - dw) * (c.posX / 100), (ih - dh) * (c.posY / 100), dw, dh);
  x.restore();
  if (c.tint && c.tintA) { x.globalAlpha = c.tintA / 100; x.fillStyle = c.tint; x.fillRect(side, top, iw, ih); x.globalAlpha = 1; }
  if (m) { x.globalCompositeOperation = "destination-over"; x.fillStyle = m.color; x.fillRect(0, 0, b.w, b.h); }
  if (mask) { x.globalCompositeOperation = "destination-in"; x.drawImage(mask, 0, 0, b.w, b.h); }
  turned(ctx, b, c.tilt, () => {
    if (m && !mask) {
      const u = (m.side / 1.6) * k;
      ctx.save();
      ctx.shadowColor = "#00000033"; ctx.shadowBlur = 3 * u; ctx.shadowOffsetY = u; ctx.fillStyle = m.color;
      cellPath(ctx, c, b.x, b.y, b.w, b.h, k); ctx.fill();
      ctx.restore();
    }
    ctx.save();
    if (c.shape && c.shape !== "rect") { cellPath(ctx, c, b.x, b.y, b.w, b.h, k); ctx.clip(); }
    ctx.drawImage(x.canvas, b.x, b.y, b.w, b.h);
    ctx.restore();
    if (c.borderW) { cellPath(ctx, c, b.x, b.y, b.w, b.h, k); ctx.lineWidth = c.borderW * k; ctx.strokeStyle = c.borderColor || "#ffffff"; ctx.stroke(); }
  });
}

/** clip: phần giấy của trang chứa mảng này, để không lấn sang trang bên kia */
export async function drawDecor(ctx: CanvasRenderingContext2D, c: Cell, b: Box, clip: Box, k: number) {
  const d = c.decor;
  if (!d || b.w <= 0 || b.h <= 0) return;
  const image = d.art ? await art(d.art) : null;
  const mask = c.cut ? await art(`${c.cut}-m`) : null;
  const paint = (g: CanvasRenderingContext2D, q: Box) => {
    if (image) { g.globalAlpha = d.alpha ?? 1; g.drawImage(image, q.x, q.y, q.w, q.h); g.globalAlpha = 1; return; }
    const color = withAlpha(d.color, d.alpha);
    if (d.line) {
      // viền nằm trong khung như border của CSS
      const l = Math.min(d.line * k, q.w / 2, q.h / 2);
      cellPath(g, { shape: c.shape, radius: c.radius ? Math.max(0, c.radius - l / 2 / k) : c.radius }, q.x + l / 2, q.y + l / 2, q.w - l, q.h - l, k);
      g.lineWidth = l; g.strokeStyle = color; g.stroke();
      return;
    }
    if (d.fade) {
      const f = g.createLinearGradient(0, q.y, 0, q.y + q.h);
      f.addColorStop(0, withAlpha(d.color, 0)); f.addColorStop(1, color);
      g.fillStyle = f;
    } else g.fillStyle = color;
    cellPath(g, c, q.x, q.y, q.w, q.h, k); g.fill();
  };
  ctx.save();
  ctx.beginPath(); ctx.rect(clip.x, clip.y, clip.w, clip.h); ctx.clip();
  turned(ctx, b, c.tilt, () => {
    if (image && d.shade) { ctx.shadowColor = "#0000004d"; ctx.shadowBlur = 1.2 * d.shade * k; ctx.shadowOffsetY = 0.25 * d.shade * k; }
    if (!mask) { paint(ctx, b); return; }
    const x = board(b.w, b.h);
    paint(x, { x: 0, y: 0, w: b.w, h: b.h });
    x.globalCompositeOperation = "destination-in";
    x.drawImage(mask, 0, 0, b.w, b.h);
    ctx.drawImage(x.canvas, b.x, b.y, b.w, b.h);
  });
  ctx.restore();
}

export function drawFontText(ctx: CanvasRenderingContext2D, c: Cell, b: Box, k: number) {
  const f = c.font!;
  const size = (c.size ?? 12) * k, lh = size * f.lh;
  const css = (px: number) => `${f.italic ? "italic " : ""}${f.weight} ${px}px "${f.family}", serif`;
  turned(ctx, b, c.tilt, () => {
    // đặt chân chữ như trình duyệt: giữa phần cao và phần thấp của phông
    ctx.font = css(200);
    const m = ctx.measureText("x");
    const base = ((m.fontBoundingBoxAscent - m.fontBoundingBoxDescent) / 400) * size;
    ctx.font = css(size);
    ctx.textBaseline = "alphabetic"; ctx.textAlign = c.align;
    ctx.fillStyle = c.color ?? "#000000";
    if (f.spacing) (ctx as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = `${f.spacing * size}px`;
    if (f.shadow) { ctx.shadowColor = `rgba(0,0,0,${f.shadow})`; ctx.shadowBlur = 0.22 * size; }
    if (f.stroke) { ctx.strokeStyle = ctx.fillStyle; ctx.lineWidth = f.stroke * size; ctx.lineJoin = "round"; }
    const x = c.align === "left" ? b.x : c.align === "right" ? b.x + b.w : b.x + b.w / 2;
    (c.upper ? c.text.toUpperCase() : c.text).split("\n").forEach((line, i) => {
      const y = b.y + (i + 0.5) * lh + base;
      ctx.fillText(line, x, y);
      if (f.stroke) ctx.strokeText(line, x, y);
    });
  });
}
