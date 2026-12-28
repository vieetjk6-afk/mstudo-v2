"use client";

import { createContext, useContext, useEffect, useMemo, useState } from "react";
import { X } from "lucide-react";
import { AlbumImgProvider, type AlbumImg } from "./album-img";
import { fullImageUrl, originalImageUrl, rawImageUrl, thumbnailUrl } from "@/lib/drive";
import { useLangOptional } from "@/lib/i18n";

/**
 * ALBUM TỪ MÁY STUDIO — địa chỉ ảnh cho trang khách (bản V2 đọc ảnh qua
 * useAlbumImg). Ảnh đi THẲNG máy studio → Cloudflare → khách, không qua máy chủ
 * mstudo:
 *   /t/<ảnh>  ảnh lưới (≤ 480px, máy studio cache sẵn)
 *   /m/<ảnh>  ảnh xem lớn (≤ 2048px)
 *   /f/<ảnh>  ảnh gốc        /d/<ảnh>  tải ảnh gốc
 * File RAW (studio cho khách xem RAW): trình duyệt không đọc được RAW → luôn
 * xem bằng /m/ (ảnh JPEG nhúng trong RAW); chỉ tải về mới là file RAW.
 * Máy studio tắt (ping hỏng, hoặc một ảnh từ máy lỗi) → MỌI ảnh lùi về Drive:
 * fallback "drive" = ảnh đầy đủ trên Drive studio; "thumb" = ảnh thu nhỏ trên
 * Drive mstudo, kèm dải báo khách máy studio đang tắt.
 */
export type LocalAlbumView = {
  base: string;
  ping: string;
  fallback: "drive" | "thumb";
  map: Record<string, string>;
  /** Số ảnh studio còn đang tải lên (app desktop đăng dần); 0/thiếu = xong. */
  pending?: number;
};

const RAW_FILE = /\.(cr2|cr3|crw|nef|nrw|arw|sr2|srf|raf|orf|rw2|dng|pef|srw|x3f|3fr|fff|iiq|rwl|raw|erf|mef|mrw|kdc|dcr|mos|gpr)$/i;
const enc = (lid: string) => lid.split("/").map(encodeURIComponent).join("/");

/**
 * Album CÓ MẬT KHẨU: trang không gửi link ảnh (có khoá ký) cho tới khi khách mở
 * khoá — /access trả `local`, hook mở khoá gọi setLocal để chuyển sang ảnh máy
 * studio. Không có provider (màn xem trước) thì là hàm rỗng.
 */
const SetLocalCtx = createContext<(v: LocalAlbumView | null) => void>(() => {});
export const useSetLocalAlbum = () => useContext(SetLocalCtx);

/**
 * Studio đang đăng dần ảnh từ máy: số ảnh còn lại (dải báo "đang tải thêm N ảnh")
 * — hook album đọc để biết khi nào hỏi lại thường hơn, và cập nhật sau mỗi lượt hỏi.
 */
const PendingCtx = createContext<{ pending: number; setPending: (n: number) => void }>({ pending: 0, setPending: () => {} });
export const useLocalPending = () => useContext(PendingCtx);

function isView(v: unknown): v is LocalAlbumView {
  const o = v as LocalAlbumView | null;
  return !!o && typeof o.base === "string" && o.base.startsWith("https://") && typeof o.ping === "string" && !!o.map && typeof o.map === "object";
}

const pendingOf = (v: LocalAlbumView | null | undefined) => Math.max(0, Math.floor(Number(v?.pending) || 0));

export default function LocalAlbumImg({ local, children }: { local: LocalAlbumView | null; children: React.ReactNode }) {
  const [view, setView] = useState<LocalAlbumView | null>(local);
  const [pending, setPendingRaw] = useState(pendingOf(local));
  const set = useMemo(
    () => (v: LocalAlbumView | null) => {
      const ok = isView(v) ? v : null;
      setView(ok);
      setPendingRaw(pendingOf(ok));
    },
    []
  );
  const pend = useMemo(() => ({ pending, setPending: (n: number) => setPendingRaw(Math.max(0, Math.floor(Number(n) || 0))) }), [pending]);
  return (
    <SetLocalCtx.Provider value={set}>
      <PendingCtx.Provider value={pend}>
        {/* Luôn cùng một cây: đổi cây lúc mở khoá sẽ dựng lại album và mất trạng thái. */}
        <LocalProvider local={view}>{children}</LocalProvider>
        <PendingBanner n={pending} />
      </PendingCtx.Provider>
    </SetLocalCtx.Provider>
  );
}

/** Dải nhỏ trên cùng: studio còn đang tải ảnh lên, ảnh mới tự hiện. */
function PendingBanner({ n }: { n: number }) {
  const [hide, setHide] = useState(false);
  const { lang } = useLangOptional();
  if (n <= 0 || hide) return null;
  const num = n.toLocaleString(lang === "en" ? "en-US" : "vi-VN");
  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed inset-x-3 top-3 z-[60] mx-auto flex max-w-md items-center gap-2.5 rounded-full px-4 py-2 text-[13px] leading-snug shadow-lg"
      style={{ background: "#1f2937", color: "#fff" }}
    >
      <span className="h-2 w-2 shrink-0 animate-pulse rounded-full" style={{ background: "#34d399" }} aria-hidden />
      <span className="flex-1">
        {lang === "en"
          ? `The studio is still uploading ${num} more photos — they appear here automatically.`
          : `Studio đang tải thêm ${num} ảnh — ảnh mới tự hiện, không cần tải lại trang.`}
      </span>
      <button type="button" aria-label={lang === "en" ? "Close" : "Đóng"} onClick={() => setHide(true)} className="shrink-0 opacity-80 hover:opacity-100">
        <X size={15} />
      </button>
    </div>
  );
}

const DRIVE_IMG: AlbumImg = { thumb: thumbnailUrl, full: fullImageUrl, original: originalImageUrl, raw: rawImageUrl };

function LocalProvider({ local, children }: { local: LocalAlbumView | null; children: React.ReactNode }) {
  // checking: dùng ảnh máy studio luôn (lạc quan) — ảnh lỗi là chuyển ngay.
  const [state, setState] = useState<"checking" | "online" | "offline">("checking");
  const [hide, setHide] = useState(false);
  const { lang } = useLangOptional();

  useEffect(() => {
    if (!local) return;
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
  }, [local]);

  // Máy studio không trả lời → báo studio (một lần mỗi lần mở trang). Máy chủ chỉ
  // báo khi máy chính thật sự im quá 15 phút, mỗi đợt tắt một lần.
  useEffect(() => {
    if (!local || state !== "offline") return;
    const m = window.location.pathname.match(/^\/(?:a|album)\/([^/?#]+)/);
    if (!m) return;
    const key = "mstudo-offline-sent:" + m[1];
    try {
      if (sessionStorage.getItem(key)) return;
      sessionStorage.setItem(key, "1");
    } catch {
      /* chế độ riêng tư */
    }
    const url = `/api/a/${m[1]}/local-offline`;
    if (!(navigator.sendBeacon && navigator.sendBeacon(url))) void fetch(url, { method: "POST", keepalive: true }).catch(() => {});
  }, [local, state]);

  const img = useMemo<AlbumImg>(() => {
    if (!local) return DRIVE_IMG;
    const on = state !== "offline";
    const lid = (id: string) => (on ? local.map[id] : undefined);
    return {
      thumb: (id, w) => {
        const l = lid(id);
        return l ? `${local.base}/${w <= 640 ? "t" : "m"}/${enc(l)}` : thumbnailUrl(id, w);
      },
      full: (id, w) => {
        const l = lid(id);
        return l ? `${local.base}/${w > 2048 && !RAW_FILE.test(l) ? "f" : "m"}/${enc(l)}` : fullImageUrl(id, w);
      },
      original: (id) => {
        const l = lid(id);
        return l ? `${local.base}/${RAW_FILE.test(l) ? "m" : "f"}/${enc(l)}` : originalImageUrl(id);
      },
      // Byte cùng miền cho canvas (ghép ảnh, watermark) vẫn lấy qua Drive.
      raw: rawImageUrl,
      download: (id) => {
        const l = lid(id);
        return l ? `${local.base}/d/${enc(l)}` : null;
      },
    };
  }, [state, local]);

  const showBanner = !!local && state === "offline" && local.fallback === "thumb" && !hide;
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
