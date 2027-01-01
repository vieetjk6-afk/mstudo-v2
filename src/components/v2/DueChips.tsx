"use client";

import { addDaysIso } from "@/lib/contract-filter";
import { todayVN } from "@/lib/date";
import { DUE_PRESETS } from "@/lib/delivery-due";

/** Chọn nhanh hạn giao ảnh: "7 ngày · 14 ngày…" tính từ ngày chụp. */
export default function DueChips({ base, value, onPick }: { base: string; value: string; onPick: (iso: string, days: number) => void }) {
  if (!base) return null;
  // Buổi chụp đã lâu thì "7 ngày" rơi vào quá khứ — đặt xong là trễ ngay, bỏ đi.
  const today = todayVN();
  const options = DUE_PRESETS.map((d) => ({ d, iso: addDaysIso(base, d) })).filter((o) => o.iso && (o.iso >= today || o.iso === value));
  if (!options.length) return null;
  return (
    <div className="mt-2 flex flex-wrap items-center gap-1.5" role="group" aria-label="Hạn giao tính từ ngày chụp">
      <span className="text-[12.5px]" style={{ color: "var(--tx3)" }}>Sau ngày chụp:</span>
      {options.map(({ d, iso }) => {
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
