"use client";

import { ROLE_SIZE, cellFilter, cellRadius, type ADTpl, type Cell, type Rect, type Spread } from "./designer-core";
import { photoSrc } from "./local-photos";
import type { AlbumDesignEditor } from "./useAlbumDesignEditor";
import { DecorView, FontText, StyledFrame, isStyled, tiltCss } from "./vns-view";

/* Mảnh VẼ dùng chung của trình dàn trang (bản cũ AlbumEditor + bản mới
 * AlbumEditorV2): spread tĩnh, sơ đồ bố cục, thanh trượt, và khung spread
 * tương tác (kéo / đổi cỡ ô, thả ảnh từ thư viện). Giữ nguyên DOM của bản cũ. */

/** Chỗ trống chờ ảnh trong bộ mẫu trang trí — thấy được trên cả nền sáng lẫn nền tối */
const EMPTY_PHOTO = "linear-gradient(160deg, #d3cdc4, #a9a297)";

/** Render TĨNH một spread (ảnh + chữ, không tương tác) — dùng cho spread hàng
 * xóm ở chế độ Nhiều Spread, dải trang dưới cùng và hình xem thử của bộ mẫu
 * (`single`: chỉ một trang, không vẽ gáy). */
export function SpreadView({ s, w, h, page, ink, single = false }: { s: Spread; w: number; h: number; page: string; ink: string; single?: boolean }) {
  const pos = (c: Cell): React.CSSProperties => ({ position: "absolute", left: `${c.x}%`, top: `${c.y}%`, width: `${c.w}%`, height: `${c.h}%`, ...tiltCss(c) });
  return (
    <div style={{ position: "relative", width: w, height: h, background: s.bg || page, overflow: "hidden", borderRadius: 4, boxShadow: "0 6px 22px rgba(0,0,0,.14)" }}>
      {!single && <div style={{ position: "absolute", left: "50%", top: 0, bottom: 0, width: 1, background: "rgba(0,0,0,.06)" }} />}
      {s.cells.map((c) => c.type === "decor" ? (
        <DecorView key={c.uid} c={c} cells={s.cells} W={w} H={h} />
      ) : c.font ? (
        <div key={c.uid} style={pos(c)}><FontText c={c} k={h / 500} /></div>
      ) : c.type === "photo" ? (
        isStyled(c) ? (
          <div key={c.uid} style={pos(c)}>
            <StyledFrame c={c} k={h / 500} w={(c.w / 100) * w} h={(c.h / 100) * h}>
              {c.photo ? <img src={photoSrc(c.photo)} alt="" draggable={false} style={{ width: "100%", height: "100%", objectFit: "cover", objectPosition: `${c.posX}% ${c.posY}%`, transform: c.scale !== 1 ? `scale(${c.scale})` : undefined, filter: cellFilter(c, h / 500) }} />
                : <div style={{ width: "100%", height: "100%", background: EMPTY_PHOTO }} />}
            </StyledFrame>
          </div>
        ) : c.photo ? (
          <img key={c.uid} src={photoSrc(c.photo)} alt="" draggable={false} style={{ ...pos(c), objectFit: "cover", objectPosition: `${c.posX}% ${c.posY}%`, filter: cellFilter(c, h / 500), borderRadius: cellRadius(c, h / 500, w / h), boxSizing: "border-box", border: c.borderW ? `${c.borderW * (h / 500)}px solid ${c.borderColor || "#fff"}` : undefined }} />
        ) : (
          <div key={c.uid} style={{ ...pos(c), background: c.tplId ? EMPTY_PHOTO : "var(--surface2)", borderRadius: cellRadius(c, h / 500, w / h) }} />
        )
      ) : (
        <div key={c.uid} style={{ position: "absolute", left: `${c.x}%`, top: `${c.y}%`, width: `${c.w}%`, height: `${c.h}%`, display: "flex", alignItems: "center", justifyContent: c.align === "center" ? "center" : c.align === "right" ? "flex-end" : "flex-start", textAlign: c.align, overflow: "hidden", color: c.color || (c.overlay ? "#fff" : ink), fontFamily: c.role === "body" ? "var(--font-manrope), sans-serif" : "var(--font-cormorant), serif", fontSize: (c.size || ROLE_SIZE[c.role]) * (h / 500), textTransform: c.upper ? "uppercase" : "none", lineHeight: 1.2, whiteSpace: "pre-wrap" }}>{c.text}</div>
      ))}
    </div>
  );
}

/** Thumbnail sơ đồ bố cục (các ô ảnh) theo tỉ lệ spread. */
export function LayoutMini({ rects, aspect, active }: { rects: Rect[]; aspect: number; active?: boolean }) {
  return (
    <div style={{ position: "relative", width: "100%", aspectRatio: `${aspect}`, background: "var(--surface2)", borderRadius: 3, overflow: "hidden" }}>
      {rects.map((r, i) => <span key={i} style={{ position: "absolute", left: `${r[0]}%`, top: `${r[1]}%`, width: `${r[2]}%`, height: `${r[3]}%`, background: "var(--brand)", opacity: active ? 0.7 : 0.45, borderRadius: 1 }} />)}
    </div>
  );
}

export function Slider({ label, min, max, step, value, onChange }: { label: string; min: number; max: number; step: number; value: number; onChange: (v: number) => void }) {
  return (
    <label className="block">
      <span className="mb-1 flex justify-between text-xs font-semibold" style={{ color: "var(--text2)" }}>{label}<span style={{ color: "var(--text3)" }}>{value}</span></span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(+e.target.value)} className="w-full accent-[var(--brand)]" />
    </label>
  );
}

/**
 * Khung spread TƯƠNG TÁC đang chỉnh: bấm chọn ô, kéo / kéo góc đổi cỡ, thả ảnh
 * từ thư viện vào ô, bấm đúp để đặt lại khung ảnh, nhãn DPI thấp, khoá layer.
 *
 * `keepSelection`: chặn sự kiện click của ô nổi lên khung spread. Không chặn thì
 * ô vừa được chọn ở pointerdown bị bỏ chọn ngay ở click (khung có onClick bỏ
 * chọn) — bản cũ đang như vậy nên bảng chỉnh ô không mở được; bản mới bật cờ này.
 */
export function SpreadCanvas({ ed, tpl, keepSelection = false }: { ed: AlbumDesignEditor; tpl: ADTpl; keepSelection?: boolean }) {
  const { setSel, spreadPxW, spreadPxH, spread, sel, cellDpi, onCellDown, fillCell, dragLib, patchCell, scale, single, addFiles } = ed;
  return (
    <div onClick={() => setSel(null)} style={{ position: "relative", width: spreadPxW, height: spreadPxH, background: spread?.bg || tpl.page, boxShadow: "0 10px 40px rgba(0,0,0,.18)" }}>
      {!single && <div style={{ position: "absolute", left: "50%", top: 0, bottom: 0, width: 1, background: "rgba(0,0,0,.08)" }} />}
      {spread?.cells.map((c) => {
        if (c.type === "decor") return <DecorView key={c.uid} c={c} cells={spread.cells} W={spreadPxW} H={spreadPxH} />;
        const selected = c.uid === sel;
        const dpi = c.type === "photo" ? cellDpi(c) : null;
        return (
          <div key={c.uid} onPointerDown={(e) => onCellDown(e, c, "move")}
            onClick={keepSelection ? (e) => e.stopPropagation() : undefined}
            onDragOver={c.type === "photo" ? (e) => e.preventDefault() : undefined}
            onDrop={c.type === "photo" ? (e) => { if (e.dataTransfer.files.length) { e.preventDefault(); e.stopPropagation(); void addFiles(e.dataTransfer.files, c.uid); } else if (dragLib.current) { fillCell(c.uid, dragLib.current); dragLib.current = null; } } : undefined}
            onDoubleClick={() => { if (c.type === "photo" && c.photo) patchCell(c.uid, { scale: 1, posX: 50, posY: 50 }); }}
            style={{ position: "absolute", left: `${c.x}%`, top: `${c.y}%`, width: `${c.w}%`, height: `${c.h}%`, ...tiltCss(c), outline: selected ? "2.5px solid var(--brand)" : "none", cursor: c.locked ? "default" : "grab", overflow: "visible" }}>
            {c.font ? <FontText c={c} k={scale} /> : isStyled(c) ? (
              <StyledFrame c={c} k={scale} w={(c.w / 100) * spreadPxW} h={(c.h / 100) * spreadPxH}>
                {c.photo ? (<>
                  <img src={photoSrc(c.photo)} alt="" draggable={false} style={{ width: "100%", height: "100%", objectFit: "cover", objectPosition: `${c.posX}% ${c.posY}%`, transform: `scale(${c.scale})`, filter: cellFilter(c, scale) }} />
                  {!!(c.tint && c.tintA) && <div style={{ position: "absolute", inset: 0, background: c.tint!, opacity: (c.tintA ?? 0) / 100, pointerEvents: "none" }} />}
                </>) : <div style={{ width: "100%", height: "100%", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 11, color: "#3f3a34", background: EMPTY_PHOTO }}>＋ Kéo ảnh</div>}
              </StyledFrame>
            ) : (
            <div style={{ position: "absolute", inset: 0, overflow: "hidden", boxSizing: "border-box", borderRadius: c.type === "photo" ? cellRadius(c, scale, spreadPxW / spreadPxH) : undefined, border: c.type === "photo" && c.borderW ? `${c.borderW * scale}px solid ${c.borderColor || "#ffffff"}` : undefined }}>
              {c.type === "photo" ? (c.photo ? (<>
                <img src={photoSrc(c.photo)} alt="" draggable={false} style={{ width: "100%", height: "100%", objectFit: "cover", objectPosition: `${c.posX}% ${c.posY}%`, transform: `scale(${c.scale})`, filter: cellFilter(c, scale) }} />
                {!!(c.tint && c.tintA) && <div style={{ position: "absolute", inset: 0, background: c.tint!, opacity: (c.tintA ?? 0) / 100, pointerEvents: "none" }} />}
              </>) : (
                <div style={{ width: "100%", height: "100%", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 11, color: "var(--text3)", background: "repeating-linear-gradient(45deg,var(--surface),var(--surface) 6px,var(--surface2) 6px,var(--surface2) 12px)" }}>＋ Kéo ảnh</div>
              )) : (
                <div style={{ width: "100%", height: "100%", display: "flex", alignItems: "center", justifyContent: c.align === "center" ? "center" : c.align === "right" ? "flex-end" : "flex-start", textAlign: c.align, padding: 4, fontFamily: c.role === "body" ? "var(--font-manrope), sans-serif" : "var(--font-cormorant), serif", fontSize: (c.size || ROLE_SIZE[c.role]) * scale, color: c.color || (c.overlay ? "#fff" : tpl.ink), textTransform: c.upper ? "uppercase" : "none", letterSpacing: c.role === "sub" ? ".18em" : undefined, lineHeight: c.role === "body" ? 1.7 : 1.2, textShadow: c.overlay ? "0 1px 6px rgba(0,0,0,.5)" : undefined, whiteSpace: "pre-wrap" }}>{c.text}</div>
              )}
            </div>
            )}
            {c.locked && <span style={{ position: "absolute", right: 3, top: 3, background: "var(--brand)", color: "#fff", borderRadius: 4, padding: "1px 3px", fontSize: 9 }}>🔒</span>}
            {dpi != null && dpi < 230 && <span style={{ position: "absolute", left: 4, bottom: 4, fontSize: 9, fontWeight: 700, padding: "1px 4px", borderRadius: 4, color: "#fff", background: dpi < 150 ? "#cc4b4b" : "#c08a1e" }}>{dpi < 150 ? "⚠ " : ""}{dpi} DPI</span>}
            {selected && !c.locked && (["nw", "ne", "sw", "se"] as const).map((m) => (
              <span key={m} onPointerDown={(e) => onCellDown(e, c, m)} style={{ position: "absolute", width: 12, height: 12, background: "var(--brand)", borderRadius: 2, cursor: `${m}-resize`, left: m.includes("w") ? -6 : undefined, right: m.includes("e") ? -6 : undefined, top: m.includes("n") ? -6 : undefined, bottom: m.includes("s") ? -6 : undefined }} />
            ))}
          </div>
        );
      })}
    </div>
  );
}
