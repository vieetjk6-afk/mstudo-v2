"use client";

import { addDaysIso } from "@/lib/contract-filter";
import { DUE_PRESETS } from "@/lib/delivery-due";

/** Chọn nhanh hạn giao ảnh: "7 ngày · 14 ngày…" tính từ ngày chụp. */
export default function DueChips({ base, value, onPick }: { base: string; value: string; onPick: (iso: string, days: number) => void }) {
  if (!base) return null;
  return (
    <div className="mt-2 flex flex-wrap gap-1.5" role="group" aria-label="Hạn giao tính từ ngày chụp">
      {DUE_PRESETS.map((d) => {
        const iso = addDaysIso(base, d);
        const on = !!value && value === iso;
        return (
          <button
            key={d}
            type="button"
            aria-pressed={on}
            onClick={() => onPick(iso, d)}
            className="rounded-full px-3 py-1 text-[12.5px] font-semibold"
            style={{ background: on ? "var(--acS)" : "var(--sf2)", color: on ? "var(--ac)" : "var(--tx2)", border: `1px solid ${on ? "var(--ac)" : "var(--bd)"}` }}
          >
            {d} ngày
          </button>
        );
      })}
    </div>
  );
}
