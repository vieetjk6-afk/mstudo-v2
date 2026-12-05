"use client";

import { useState } from "react";
import { Hash, Loader2, Search, X } from "lucide-react";

/** Bộ lọc đang bật: câu khách gõ + id các ảnh khớp. */
export type TextFilter = { q: string; ids: Set<string> };

const LOI: Record<string, string> = {
  qua_ngan: "Gõ ít nhất 2 chữ số, hoặc một từ từ 3 chữ cái.",
  trong: "Gõ số BIB hoặc chữ trên ảnh.",
  qua_dai: "Câu tìm quá dài.",
  wrong_password: "Cần nhập mật khẩu album trước.",
  rate_limited: "Bạn tìm hơi nhanh — thử lại sau ít giây.",
};

/**
 * Ô "TÌM THEO SỐ BIB / CHỮ" — dùng chung cho bốn giao diện album khách (album
 * chọn ảnh / album giao khách × bản cũ / bản mới). Tự gọi
 * /api/album/[slug]/text-search; trang cha chỉ giữ bộ lọc và lọc lưới.
 *
 * Màu lấy token của giao diện mới (--tx2, --sf, --bd…) kèm giá trị lùi cho bản
 * cũ, nên một component vừa cả hai.
 */
export default function TextSearchBar({
  slug,
  password,
  active,
  shown,
  onChange,
}: {
  slug: string;
  password: string;
  active: TextFilter | null;
  /** Số ảnh đang hiện sau khi lọc (có thể ít hơn số khớp vì bộ lọc khác). */
  shown: number;
  onChange: (f: TextFilter | null) => void;
}) {
  const [q, setQ] = useState(active?.q ?? "");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function tim(e: React.FormEvent) {
    e.preventDefault();
    const s = q.trim();
    if (!s) {
      onChange(null);
      setErr(null);
      return;
    }
    setBusy(true);
    setErr(null);
    try {
      const r = await fetch(`/api/album/${encodeURIComponent(slug)}/text-search`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ q: s, password: password || undefined }),
      });
      const d = (await r.json().catch(() => ({}))) as { photoIds?: string[]; error?: string };
      if (!r.ok || !Array.isArray(d.photoIds)) {
        setErr(LOI[d.error ?? ""] ?? "Chưa tìm được — thử lại sau.");
        return;
      }
      onChange({ q: s, ids: new Set(d.photoIds) });
    } catch {
      setErr("Mất mạng — thử lại sau.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-1.5">
      <form onSubmit={tim} className="flex items-center gap-2" role="search">
        <label className="relative min-w-0 flex-1">
          <span className="sr-only">Tìm theo số BIB hoặc chữ trên ảnh</span>
          <Hash size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2" style={{ color: "var(--tx3, #a8a29e)" }} />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            inputMode="search"
            enterKeyHint="search"
            maxLength={80}
            placeholder="Tìm theo số BIB / chữ trên ảnh…"
            className="h-10 w-full rounded-full pl-9 pr-3 text-[14px] outline-none"
            style={{ background: "var(--sf, #fff)", border: "1px solid var(--bd, #e7e5e4)", color: "var(--tx, #1c1917)" }}
          />
        </label>
        <button
          type="submit"
          disabled={busy}
          aria-label="Tìm"
          className="inline-flex h-10 flex-none items-center gap-1.5 rounded-full px-4 text-[14px] font-semibold disabled:opacity-60"
          style={{ background: "var(--ac-base, var(--ac, #1c1917))", color: "#fff" }}
        >
          {busy ? <Loader2 size={15} className="animate-spin" /> : <Search size={15} />}
          <span className="hidden sm:inline">Tìm</span>
        </button>
      </form>
      {err && (
        <p className="px-3 text-[12.5px]" style={{ color: "var(--rd, #dc2626)" }}>
          {err}
        </p>
      )}
      {active && (
        <div className="flex flex-wrap items-center gap-2 px-1">
          <span
            className="inline-flex h-8 items-center gap-1.5 rounded-full pl-3 pr-1 text-[13px] font-semibold"
            style={{ background: "var(--acS, #f5f5f4)", color: "var(--ac, #1c1917)" }}
          >
            {active.ids.size === 0 ? `Không thấy ảnh nào có “${active.q}”` : `${shown} ảnh có “${active.q}”`}
            <button
              type="button"
              onClick={() => {
                onChange(null);
                setQ("");
              }}
              aria-label="Bỏ lọc"
              className="inline-flex h-6 w-6 items-center justify-center rounded-full"
              style={{ background: "rgba(0,0,0,.08)" }}
            >
              <X size={13} />
            </button>
          </span>
          {active.ids.size === 0 && (
            <span className="text-[12px]" style={{ color: "var(--tx3, #a8a29e)" }}>
              Số bị che, nhăn hay chụp nghiêng có thể chưa đọc được — thử tìm theo khuôn mặt.
            </span>
          )}
        </div>
      )}
    </div>
  );
}
