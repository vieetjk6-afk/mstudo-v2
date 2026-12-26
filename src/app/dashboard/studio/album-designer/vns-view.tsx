"use client";

/* VẼ các ô của bộ mẫu trang trí trên màn hình (CSS). Bản canvas khi xuất file in
 * nằm ở vns-draw.ts — sửa cách vẽ ở đây thì sửa cả bên đó cho bản in khớp. */
import type { CSSProperties, ReactNode } from "react";
import { cellRadius, type Cell } from "./designer-core";
import { decorBox } from "./vns-core";

export const artUrl = (name: string) => `/vns/art/${name}.webp`;
/** Màu có độ trong, dạng #rrggbbaa */
export const withAlpha = (color: string, alpha = 1) =>
  /^#[0-9a-f]{6}$/i.test(color) && alpha < 1 ? color + Math.round(Math.max(0, alpha) * 255).toString(16).padStart(2, "0") : color;

const maskCss = (name: string): CSSProperties => {
  const m = `url("${artUrl(`${name}-m`)}")`;
  return { maskImage: m, WebkitMaskImage: m, maskSize: "100% 100%", WebkitMaskSize: "100% 100%" };
};
export const tiltCss = (c: Cell): CSSProperties => (c.tilt ? { rotate: `${c.tilt}deg` } : {});

/** Ô ảnh có kiểu riêng (viền ảnh dán, giấy rách) — cần khung bọc thêm một lớp */
export const isStyled = (c: Cell) => !!(c.mat || c.cut);

/** Khung ảnh có viền dán / cắt giấy rách; children là ảnh hoặc chỗ trống. w, h: cỡ ô theo px màn hình */
export function StyledFrame({ c, k, w, h, children }: { c: Cell; k: number; w: number; h: number; children: ReactNode }) {
  const m = c.mat;
  const side = m ? Math.min(m.side * k, w / 3) : 0, top = m ? Math.min(m.side * k, h / 4) : 0, bottom = m ? Math.min(m.bottom * k, h / 2) : 0;
  const u = m ? (m.side / 1.6) * k : 0;
  return (
    <div style={{ position: "absolute", inset: 0, borderRadius: cellRadius(c, k, w / h / (c.w / c.h)), overflow: "hidden", ...(m ? { background: m.color, boxShadow: c.cut ? undefined : `0 ${u}px ${3 * u}px #0003` } : {}), ...(c.cut ? maskCss(c.cut) : {}) }}>
      <div style={{ position: "absolute", left: side, right: side, top, bottom, overflow: "hidden" }}>{children}</div>
    </div>
  );
}

/** Mảng trang trí: chỉ để nhìn, không bấm được; không lấn sang trang bên kia. W, H: cỡ spread theo px */
export function DecorView({ c, cells, W, H }: { c: Cell; cells: Cell[]; W: number; H: number }) {
  const d = c.decor;
  if (!d) return null;
  const k = H / 500, b = decorBox(c, cells);
  const x0 = c.side === "right" ? W / 2 : 0;
  const s = (d.shade ?? 0) * k;
  const st: CSSProperties = {
    position: "absolute", left: (b.x / 100) * W - x0, top: (b.y / 100) * H, width: (b.w / 100) * W, height: (b.h / 100) * H, boxSizing: "border-box",
    borderRadius: cellRadius({ ...c, w: b.w, h: b.h }, k, W / H), ...tiltCss(c), ...(c.cut ? maskCss(c.cut) : {}),
  };
  return (
    <div aria-hidden style={{ position: "absolute", left: x0, top: 0, width: c.side ? W / 2 : W, height: H, overflow: "hidden", pointerEvents: "none" }}>
      {d.art ? (
        <img src={artUrl(d.art)} alt="" draggable={false} style={{ ...st, maxWidth: "none", opacity: d.alpha, filter: s ? `drop-shadow(0 ${0.25 * s}px ${0.6 * s}px #0000004d)` : undefined }} />
      ) : (
        <div style={{ ...st, ...(d.line ? { border: `${d.line * k}px solid ${withAlpha(d.color, d.alpha)}` } : { background: d.fade ? `linear-gradient(${withAlpha(d.color, 0)}, ${withAlpha(d.color, d.alpha)})` : withAlpha(d.color, d.alpha) }) }} />
      )}
    </div>
  );
}

/** Dòng chữ của mẫu: từng dòng giữ nguyên chỗ ngắt, chữ dài hơn khung thì tràn đều hai bên */
export function FontText({ c, k }: { c: Cell; k: number }) {
  const f = c.font!;
  const size = (c.size ?? 12) * k;
  return (
    <div style={{
      position: "absolute", inset: 0, display: "flex", flexDirection: "column", whiteSpace: "pre", overflow: "visible",
      alignItems: c.align === "center" ? "center" : c.align === "right" ? "flex-end" : "flex-start",
      fontFamily: `"${f.family}", serif`, fontWeight: f.weight, fontStyle: f.italic ? "italic" : "normal", fontSize: size, lineHeight: `${size * f.lh}px`,
      letterSpacing: f.spacing ? `${f.spacing}em` : undefined, color: c.color ?? undefined, textTransform: c.upper ? "uppercase" : "none",
      WebkitTextStroke: f.stroke ? `${f.stroke}em currentColor` : undefined, textShadow: f.shadow ? `0 0 .22em rgba(0,0,0,${f.shadow})` : undefined,
    }}>
      {c.text.split("\n").map((l, i) => <span key={i} style={{ flex: "none", minHeight: size * f.lh }}>{l}</span>)}
    </div>
  );
}
