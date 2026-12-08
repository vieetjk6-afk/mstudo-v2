"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Download, Laptop, X } from "lucide-react";
import { OS_LABEL, useDesktopDownload } from "@/lib/desktop-download";

/**
 * Thẻ giới thiệu MStudo Desktop cho chủ studio (gói Studio / Photographer Plus):
 * một câu giới thiệu, nút tải bản cài mới nhất và 4 bước hướng dẫn gập sẵn.
 *
 * Hiện MỖI LẦN vào app (mỗi lần mở tab/app mới). Đóng (hoặc bấm tải) chỉ ẩn tới
 * hết phiên đó (sessionStorage) — chuyển trang hay tải lại không hiện lại. Tick
 * "Không hiển thị lại" rồi đóng thì thôi hẳn trên trình duyệt này (localStorage).
 *
 * Nằm góc dưới TRÁI vì góc dưới phải là chỗ của thông báo hệ thống
 * (AnnouncementPopup). Tài khoản mới còn đang xem tour giới thiệu
 * (ProductTour) thì chờ tour xong mới hiện, để không chồng hai cửa sổ.
 */
const OFF_KEY = "mstudo_desktop_welcome_off"; // tick "Không hiển thị lại"
const SESSION_KEY = "mstudo_desktop_welcome_closed"; // đã đóng trong phiên này
const TOUR_KEY = "mstudo_tour_v1";

const INSTALL = {
  win: "Windows hiện cảnh báo SmartScreen thì bấm “More info” → “Run anyway”.",
  mac: "Kéo app vào Applications. Mac báo không mở được thì vào System Settings → Privacy & Security → “Open Anyway”.",
};
const STEPS: [string, string][] = [
  ["Tải và cài", ""],
  ["Kết nối", "Trên web vào MStudo Desktop → “Kết nối thiết bị mới”, chép mã dán vào app."],
  ["Chọn thư mục ảnh", "Chọn ổ/thư mục gốc chứa ảnh của studio trên máy."],
  ["Dùng công cụ ở menu trái", "Chép ảnh từ thẻ nhớ · Xuất JPG từ RAW · Album từ máy studio (khách chọn ảnh ngay từ ổ cứng)."],
];

export default function DesktopWelcome() {
  const [open, setOpen] = useState(false);
  const [guide, setGuide] = useState(false);
  const [never, setNever] = useState(false);
  const dl = useDesktopDownload();

  useEffect(() => {
    let timer: ReturnType<typeof setInterval> | undefined;
    try {
      if (localStorage.getItem(OFF_KEY) || sessionStorage.getItem(SESSION_KEY)) return;
      const ready = () => !!localStorage.getItem(TOUR_KEY);
      if (ready()) setOpen(true);
      else
        timer = setInterval(() => {
          if (ready()) {
            clearInterval(timer);
            setOpen(true);
          }
        }, 1500);
    } catch {
      /* trình duyệt chặn localStorage — thôi không hiện */
    }
    return () => clearInterval(timer);
  }, []);

  function close() {
    try {
      sessionStorage.setItem(SESSION_KEY, "1");
      if (never) localStorage.setItem(OFF_KEY, "1");
    } catch {
      /* ignore */
    }
    setOpen(false);
  }

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-label="Giới thiệu MStudo Desktop"
      className="fixed bottom-20 left-4 z-[80] w-[min(92vw,340px)] rounded-xl p-4 shadow-lg animate-[vkFade_.3s_ease_both] md:bottom-4"
      style={{ background: "var(--surface)", border: "1px solid var(--border)" }}
    >
      <div className="flex items-start gap-2.5">
        <Laptop size={18} style={{ color: "var(--accent, #c78bd1)", flex: "none" }} className="mt-0.5" />
        <div className="min-w-0 flex-1">
          <p className="text-[13px] font-semibold" style={{ color: "var(--text)" }}>
            Mới: app MStudo Desktop
          </p>
          <p className="mt-0.5 text-[13px]" style={{ color: "var(--text2)" }}>
            Chép thẻ nhớ, xuất JPG từ RAW, tạo album chọn ảnh ngay từ ổ cứng — không cần tải ảnh lên.
          </p>
        </div>
        <button onClick={close} aria-label="Đóng" className="-mr-1 -mt-1 rounded p-1" style={{ color: "var(--text3)" }}>
          <X size={15} />
        </button>
      </div>

      {guide && (
        <ol className="mt-3 space-y-2 border-t pt-3" style={{ borderColor: "var(--border)" }}>
          {STEPS.map(([t, d], i) => (
            <li key={t} className="flex gap-2 text-[12.5px]" style={{ color: "var(--text2)" }}>
              <span
                className="flex h-5 w-5 flex-none items-center justify-center rounded-full text-[11px] font-semibold"
                style={{ background: "var(--surface2, rgba(127,127,127,.15))", color: "var(--text)" }}
              >
                {i + 1}
              </span>
              <span>
                <b style={{ color: "var(--text)" }}>{t}.</b> {i === 0 ? INSTALL[dl.os] : d}
              </span>
            </li>
          ))}
        </ol>
      )}

      <div className="mt-3 flex items-center gap-2">
        <a href={dl.url} onClick={close} className="btn-primary inline-flex items-center gap-1.5 text-[13px]" rel="noopener">
          <Download size={14} /> Tải app{dl.ver ? ` ${dl.ver}` : ""}
        </a>
        <button
          onClick={() => setGuide((g) => !g)}
          className="rounded-lg px-3 py-1.5 text-[13px] font-medium"
          style={{ border: "1px solid var(--border)", color: "var(--text)" }}
        >
          {guide ? "Ẩn hướng dẫn" : "Hướng dẫn"}
        </button>
        {guide && dl.other && (
          <a href={dl.other.url} onClick={close} className="ml-auto text-[12px] underline" style={{ color: "var(--text3)" }} rel="noopener">
            Bản {OS_LABEL[dl.other.os]}
          </a>
        )}
        {guide && !dl.other && (
          <Link href="/dashboard/studio/desktop" onClick={close} className="ml-auto text-[12px] underline" style={{ color: "var(--text3)" }}>
            Trang app
          </Link>
        )}
      </div>

      <label className="mt-3 flex cursor-pointer items-center gap-2 text-[12px] select-none" style={{ color: "var(--text3)" }}>
        <input type="checkbox" checked={never} onChange={(e) => setNever(e.target.checked)} className="h-3.5 w-3.5" />
        Không hiển thị lại
      </label>
    </div>
  );
}
