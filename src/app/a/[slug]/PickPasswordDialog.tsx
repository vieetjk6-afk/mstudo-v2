"use client";

import { useEffect } from "react";
import { Lock } from "lucide-react";
import type { CustomerAlbumState } from "./useCustomerAlbum";

/**
 * HỎI MẬT KHẨU ĐỂ CHỌN ẢNH — dùng chung cho cả hai giao diện.
 *
 * Album chọn ảnh có mật khẩu vẫn XEM tự do; hộp này chỉ hiện khi khách bấm chọn /
 * không thích / ghi chú mà chưa nhập mật khẩu. Không dùng Modal của bộ V2 vì hộp
 * phải nổi TRÊN khung xem ảnh (z 80 ở bản cũ, z 90 ở bản mới).
 */
export default function PickPasswordDialog({ a }: { a: CustomerAlbumState }) {
  const { t, pwOpen, closePw } = a;
  useEffect(() => {
    if (!pwOpen) return;
    // Bắt ở pha capture: Esc chỉ đóng hộp này, không đóng luôn khung xem ảnh.
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      closePw();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [pwOpen, closePw]);
  if (!pwOpen) return null;
  const line = "1px solid var(--bd, var(--border))";
  return (
    <div className="fixed inset-0 z-[110] flex items-center justify-center px-4" style={{ background: "rgba(6,10,18,.55)" }} onClick={closePw}>
      <form
        role="dialog"
        aria-modal="true"
        aria-label={t("caPwTitle")}
        onSubmit={a.unlock}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[380px] rounded-[18px] p-6 text-center"
        style={{ background: "var(--sf, var(--bg2))", color: "var(--tx, var(--text))", border: line, boxShadow: "0 24px 70px rgba(0,0,0,.35)" }}
      >
        <Lock className="mx-auto" size={24} style={{ color: "var(--ac, var(--gold))" }} />
        <h2 className="mt-3 text-[17px] font-semibold">{t("caPwTitle")}</h2>
        <p className="mt-1.5 text-[13.5px]" style={{ color: "var(--tx2, var(--text2))" }}>
          {t("caPwBody")}
        </p>
        <input
          type="password"
          autoFocus
          value={a.password}
          onChange={(e) => a.setPassword(e.target.value)}
          placeholder="••••••"
          aria-label={t("password")}
          className="mt-4 w-full rounded-[12px] px-3 text-center outline-none"
          // 16px: Safari trên iPhone tự phóng to trang khi chạm vào ô chữ nhỏ hơn.
          style={{ height: 46, fontSize: 16, background: "transparent", color: "inherit", border: line }}
        />
        {a.pwError && (
          <p role="alert" className="mt-2.5 text-[13px] font-medium" style={{ color: "var(--rd, var(--danger))" }}>
            {t("wrongPassword")}
          </p>
        )}
        <div className="mt-4 flex gap-2">
          <button type="button" onClick={closePw} className="h-11 flex-1 rounded-[12px] text-[14px] font-semibold" style={{ border: line }}>
            {t("caPwLater")}
          </button>
          <button
            disabled={a.pwLoading || !a.password}
            className="h-11 flex-1 rounded-[12px] text-[14px] font-semibold disabled:opacity-50"
            style={{ background: "var(--ac, var(--accent))", color: "var(--accentInk, #fff)" }}
          >
            {a.pwLoading ? t("loading") : t("caPwGo")}
          </button>
        </div>
      </form>
    </div>
  );
}
