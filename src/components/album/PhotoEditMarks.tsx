"use client";

import { useState } from "react";
import type { Mark } from "@/lib/photo-edit";

/**
 * Các vùng khoanh vẽ đè lên ảnh — dùng chung cho màn khách (lúc vẽ / xem lại)
 * và màn studio (danh sách yêu cầu). SVG viewBox 0…1 kéo giãn theo khung ảnh,
 * nên toạ độ chuẩn hoá trong DB vẽ ra đúng chỗ ở mọi cỡ.
 */
export function MarksOverlay({ marks, draft, color = "#facc15" }: { marks: Mark[]; draft?: Mark | null; color?: string }) {
  const all = draft ? [...marks, draft] : marks;
  return (
    <svg viewBox="0 0 1 1" preserveAspectRatio="none" className="pointer-events-none absolute inset-0 h-full w-full" aria-hidden>
      {all.map((m, i) => (
        <ellipse
          key={i}
          cx={m.x}
          cy={m.y}
          rx={m.rx}
          ry={m.ry}
          fill="rgba(250,204,21,.12)"
          stroke={color}
          strokeWidth={2.5}
          vectorEffect="non-scaling-stroke"
          strokeDasharray={draft && i === all.length - 1 ? "6 4" : undefined}
        />
      ))}
    </svg>
  );
}

/** Nhãn số 1, 2, 3… ở mép trên mỗi vùng khoanh (HTML để chữ không bị kéo giãn). */
export function MarkNumbers({ marks }: { marks: Mark[] }) {
  return (
    <>
      {marks.map((m, i) => (
        <span
          key={i}
          className="pointer-events-none absolute flex h-5 w-5 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full text-[11px] font-bold"
          style={{ left: `${m.x * 100}%`, top: `${Math.max(0, m.y - m.ry) * 100}%`, background: "#facc15", color: "#111" }}
        >
          {i + 1}
        </span>
      ))}
    </>
  );
}

/**
 * Trước / sau: ảnh gốc nằm dưới, ảnh đã sửa phủ lên và bị cắt theo thanh trượt.
 * Hai ảnh phải cùng tỉ lệ (studio xuất lại đúng khung) — khác tỉ lệ thì vẫn xem
 * được, chỉ là không khít từng điểm ảnh.
 */
export function BeforeAfter({ before, after, marks }: { before: string; after: string; marks?: Mark[] }) {
  const [pct, setPct] = useState(50);
  return (
    <div className="flex flex-col gap-2">
      <div className="relative w-full select-none overflow-hidden rounded-xl bg-black">
        { }
        <img src={before} alt="Ảnh trước khi sửa" className="block w-full" draggable={false} />
        { }
        <img
          src={after}
          alt="Ảnh sau khi sửa"
          className="absolute inset-0 h-full w-full object-cover"
          style={{ clipPath: `inset(0 0 0 ${pct}%)` }}
          draggable={false}
        />
        {marks && marks.length > 0 && pct > 0 && (
          <div className="absolute inset-0" style={{ clipPath: `inset(0 ${100 - pct}% 0 0)` }}>
            <MarksOverlay marks={marks} />
          </div>
        )}
        <div className="pointer-events-none absolute inset-y-0 w-0.5 bg-white shadow" style={{ left: `${pct}%` }} />
        <span className="pointer-events-none absolute left-2 top-2 rounded-full bg-black/60 px-2 py-0.5 text-[11px] font-semibold text-white">Trước</span>
        <span className="pointer-events-none absolute right-2 top-2 rounded-full bg-black/60 px-2 py-0.5 text-[11px] font-semibold text-white">Sau</span>
      </div>
      <input
        type="range"
        min={0}
        max={100}
        value={pct}
        onChange={(e) => setPct(Number(e.target.value))}
        aria-label="Kéo để so sánh trước và sau"
        className="w-full accent-yellow-400"
      />
    </div>
  );
}
