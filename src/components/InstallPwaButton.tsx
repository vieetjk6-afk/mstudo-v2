"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Download, Share, X } from "lucide-react";
import { useLangOptional } from "@/lib/i18n";

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  readonly userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

/**
 * Cài trang lên màn hình chính — tách khỏi nút để dùng được cả trong menu tác vụ.
 * `available` = trình duyệt cài được (Chrome) hoặc hướng dẫn được (Safari iPhone).
 * Nơi gọi PHẢI vẽ `dialog` (bảng hướng dẫn cho iPhone).
 */
export function useInstallPwa(title: string) {
  const [prompt, setPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isIos, setIsIos] = useState(false);
  const [showIosHint, setShowIosHint] = useState(false);
  const [installed, setInstalled] = useState(false);

  useEffect(() => {
    // Already running as standalone PWA
    if (window.matchMedia("(display-mode: standalone)").matches) {
      setInstalled(true);
      return;
    }

    // iOS Safari — no beforeinstallprompt, show manual hint instead
    const ua = navigator.userAgent;
    if (/iphone|ipad|ipod/i.test(ua) && /(safari)/i.test(ua) && !/(chrome|crios|fxios)/i.test(ua)) {
      setIsIos(true);
      return;
    }

    const handler = (e: Event) => {
      e.preventDefault();
      setPrompt(e as BeforeInstallPromptEvent);
    };
    window.addEventListener("beforeinstallprompt", handler);

    const onInstalled = () => {
      setInstalled(true);
      setPrompt(null);
    };
    window.addEventListener("appinstalled", onInstalled);

    return () => {
      window.removeEventListener("beforeinstallprompt", handler);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  async function install() {
    if (!prompt) {
      setShowIosHint(true);
      return;
    }
    try {
      await prompt.prompt();
      const { outcome } = await prompt.userChoice;
      if (outcome === "accepted") setInstalled(true);
    } catch {
      /* Lời mời chỉ dùng được một lần — trình duyệt từ chối thì ẩn nút. */
    }
    setPrompt(null);
  }

  return {
    available: !installed && (!!prompt || isIos),
    isIos,
    install,
    dialog: showIosHint ? <IosHint title={title} onClose={() => setShowIosHint(false)} /> : null,
  };
}

/**
 * Hướng dẫn "Thêm vào Màn hình chính" cho iPhone. Vẽ thẳng vào <body>, ở đáy màn:
 * trước đây bảng bung LÊN TRÊN nút, nút nằm ở đầu trang nên bảng lọt ra ngoài màn hình.
 */
function IosHint({ title, onClose }: { title: string; onClose: () => void }) {
  const { t } = useLangOptional();
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onClose]);
  return createPortal(
    <div
      className="fixed inset-0 z-[120] flex items-end justify-center p-4 sm:items-center"
      style={{ background: "rgba(0,0,0,.45)", paddingBottom: "max(16px, env(safe-area-inset-bottom, 0px))" }}
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onClick={(e) => e.stopPropagation()}
        className="relative w-full max-w-[380px] rounded-2xl p-5 shadow-xl"
        style={{ background: "var(--surface)", border: "1px solid var(--border)", color: "var(--text)" }}
      >
        <button
          type="button"
          onClick={onClose}
          aria-label={t("close")}
          className="absolute right-3 top-3 flex h-9 w-9 items-center justify-center rounded-full"
          style={{ background: "var(--surface2)", color: "var(--text2)" }}
        >
          <X size={16} />
        </button>
        <p className="mb-3 pr-10 text-[16px] font-bold">{title}</p>
        <ol className="space-y-2.5 text-[14.5px]" style={{ color: "var(--text2)" }}>
          <li>
            {t("pwaIos1a")} <strong>{t("pwaIos1b")}</strong> <Share size={16} className="inline align-[-2px]" /> {t("pwaIos1c")}
          </li>
          <li>{t("pwaIos2a")} <strong>{t("pwaIos2b")}</strong></li>
          <li>{t("pwaIos3a")} <strong>{t("pwaIos3b")}</strong></li>
        </ol>
      </div>
    </div>,
    document.body
  );
}

/**
 * `sidebar` — nút to trong sidebar studio (mặc định, giữ nguyên như trước).
 * `pill`   — viên gọn cho TRANG KHÁCH (album chọn ảnh, cổng hợp đồng): nằm cùng
 *            hàng với các viên trạng thái, chữ ngắn, không chiếm trọn chiều
 *            ngang. Trang khách là chỗ việc cài app có giá trị nhất — khách quay
 *            lại album cả chục lần và không phải đi tìm lại link trong Zalo.
 */
export default function InstallPwaButton({
  variant = "sidebar",
  label,
}: {
  variant?: "sidebar" | "pill";
  label?: string;
} = {}) {
  const { t } = useLangOptional();
  const text = label || t("pwaInstall");
  const pwa = useInstallPwa(variant === "pill" ? text : t("pwaInstallTitle"));
  const btnClass =
    variant === "pill"
      ? "flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11.5px] font-semibold"
      : "flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold transition-colors";
  const btnStyle =
    variant === "pill"
      ? { background: "var(--surface)", border: "1px solid var(--border)", color: "var(--text2)" }
      : { background: "var(--brandSoft)", color: "var(--brand)" };
  const iconSize = variant === "pill" ? 13 : 18;

  if (!pwa.available) return null;
  const Icon = pwa.isIos ? Share : Download;
  return (
    <>
      <button type="button" onClick={pwa.install} className={btnClass} style={btnStyle}>
        <Icon size={iconSize} style={{ flex: "none" }} />
        {text}
      </button>
      {pwa.dialog}
    </>
  );
}
