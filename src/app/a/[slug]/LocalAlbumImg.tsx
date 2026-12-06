"use client";

import { useEffect, useMemo, useState } from "react";
import { X } from "lucide-react";
import { AlbumImgProvider, type AlbumImg } from "./album-v2-ui";
import { fullImageUrl, originalImageUrl, rawImageUrl, thumbnailUrl } from "@/lib/drive";
import { useLangOptional } from "@/lib/i18n";

/**
 * ALBUM TỪ MÁY STUDIO — địa chỉ ảnh cho trang khách (bản V2 đọc ảnh qua
 * useAlbumImg). Ảnh đi THẲNG máy studio → Cloudflare → khách, không qua máy chủ
 * mstudo:
 *   /t/<ảnh>  ảnh lưới (≤ 480px, máy studio cache sẵn)
 *   /m/<ảnh>  ảnh xem lớn (≤ 2048px)
 *   /f/<ảnh>  ảnh gốc        /d/<ảnh>  tải ảnh gốc
 * Máy studio tắt (ping hỏng, hoặc một ảnh từ máy lỗi) → MỌI ảnh lùi về Drive:
 * fallback "drive" = ảnh đầy đủ trên Drive studio; "thumb" = ảnh thu nhỏ trên
 * Drive mstudo, kèm dải báo khách máy studio đang tắt.
 */
export type LocalAlbumView = {
  base: string;
  ping: string;
  fallback: "drive" | "thumb";
  map: Record<string, string>;
};

const enc = (lid: string) => lid.split("/").map(encodeURIComponent).join("/");

export default function LocalAlbumImg({ local, children }: { local: LocalAlbumView | null; children: React.ReactNode }) {
  if (!local) return <>{children}</>;
  return <LocalProvider local={local}>{children}</LocalProvider>;
}

function LocalProvider({ local, children }: { local: LocalAlbumView; children: React.ReactNode }) {
  // checking: dùng ảnh máy studio luôn (lạc quan) — ảnh lỗi là chuyển ngay.
  const [state, setState] = useState<"checking" | "online" | "offline">("checking");
  const [hide, setHide] = useState(false);
  const { lang } = useLangOptional();

  useEffect(() => {
    let dead = false;
    const check = async () => {
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), 4000);
      try {
        const r = await fetch(local.ping, { cache: "no-store", signal: ctl.signal });
        const j = r.ok ? await r.json().catch(() => null) : null;
        if (!dead) setState(j?.ok ? "online" : "offline");
      } catch {
        if (!dead) setState("offline");
      } finally {
        clearTimeout(timer);
      }
    };
    void check();
    // Ảnh từ máy studio hỏng (máy vừa tắt, mạng studio rớt) → lùi về Drive.
    const onErr = (e: Event) => {
      const t = e.target;
      if (t instanceof HTMLImageElement && t.src.startsWith(local.base)) setState("offline");
    };
    window.addEventListener("error", onErr, true);
    // Khách quay lại tab sau một lúc → thử lại (studio có thể đã bật máy).
    const onVis = () => {
      if (document.visibilityState === "visible") void check();
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      dead = true;
      window.removeEventListener("error", onErr, true);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [local.base, local.ping]);

  const img = useMemo<AlbumImg>(() => {
    const on = state !== "offline";
    const lid = (id: string) => (on ? local.map[id] : undefined);
    return {
      thumb: (id, w) => {
        const l = lid(id);
        return l ? `${local.base}/${w <= 640 ? "t" : "m"}/${enc(l)}` : thumbnailUrl(id, w);
      },
      full: (id, w) => {
        const l = lid(id);
        return l ? `${local.base}/${w > 2048 ? "f" : "m"}/${enc(l)}` : fullImageUrl(id, w);
      },
      original: (id) => {
        const l = lid(id);
        return l ? `${local.base}/f/${enc(l)}` : originalImageUrl(id);
      },
      // Byte cùng miền cho canvas (ghép ảnh, watermark) vẫn lấy qua Drive.
      raw: rawImageUrl,
      download: (id) => {
        const l = lid(id);
        return l ? `${local.base}/d/${enc(l)}` : null;
      },
    };
  }, [state, local]);

  const showBanner = state === "offline" && local.fallback === "thumb" && !hide;
  return (
    <AlbumImgProvider value={img}>
      {children}
      {showBanner ? (
        <div
          role="status"
          className="fixed inset-x-3 bottom-3 z-[60] mx-auto flex max-w-xl items-start gap-3 rounded-[14px] px-4 py-3 text-[13px] leading-snug shadow-lg"
          style={{ background: "#1f2937", color: "#fff" }}
        >
          <span className="flex-1">
            {lang === "en"
              ? "The studio's photo computer is off right now, so you are seeing preview-size photos (not full sharpness). You can still pick photos as usual."
              : "Máy chủ ảnh của studio đang tắt nên bạn đang xem ảnh thu nhỏ, chưa xem được ảnh nét. Bạn vẫn chọn ảnh bình thường."}
          </span>
          <button type="button" aria-label={lang === "en" ? "Close" : "Đóng"} onClick={() => setHide(true)} className="shrink-0 opacity-80 hover:opacity-100">
            <X size={16} />
          </button>
        </div>
      ) : null}
    </AlbumImgProvider>
  );
}
