"use client";

import { useEffect, useState } from "react";

// Repo chứa GitHub Releases của bản cài desktop: KÊNH TỰ CẬP NHẬT công khai —
// cùng repo app đi tìm bản mới (RELEASE_REPO trong desktop/ui/app.js) và workflow
// đẩy file cài lên (RELEASE_CHANNEL_REPO). mstudo-v2 là repo riêng tư nên trình
// duyệt của studio đọc ra 404. Repo cũ vieetjk01/Studio đã thôi nhận bản mới
// (12/2026) — để mặc định ở đó thì nút tải trên web phát bản cũ mãi mãi.
const RELEASES_REPO = process.env.NEXT_PUBLIC_DESKTOP_RELEASES_REPO || "vieetjk6-afk/mstudo-desktop";
const RELEASES_PAGE = `https://github.com/${RELEASES_REPO}/releases`;

export type DesktopOs = "win" | "mac";
export type DesktopLink = { url: string; ver: string | null; os: DesktopOs };
export const OS_LABEL: Record<DesktopOs, string> = { win: "Windows", mac: "macOS" };

/** Máy đang mở web là Mac (iPad cũng báo "Macintosh" nhưng có cảm ứng → bỏ). */
function detectOs(): DesktopOs {
  if (typeof navigator === "undefined") return "win";
  const mac = /Macintosh|Mac OS X/i.test(navigator.userAgent) && !(navigator.maxTouchPoints > 1);
  return mac ? "mac" : "win";
}

type Asset = { name: string; browser_download_url: string };
const parseVer = (n: string) => { const m = /(\d+\.\d+\.\d+)/.exec(n || ""); return m ? m[1] : "0"; };
const cmpVer = (a: string, b: string) => {
  const pa = a.split(".").map(Number), pb = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) { const d = (pa[i] || 0) - (pb[i] || 0); if (d) return d; }
  return 0;
};
/** File cài mới nhất khớp mẫu tên (Windows: *-setup.exe · macOS: *.dmg). */
function newest(assets: Asset[], re: RegExp): Asset | null {
  const hit = assets.filter((a) => re.test(a.name || ""));
  return hit.length ? hit.reduce((x, a) => (cmpVer(parseVer(a.name), parseVer(x.name)) > 0 ? a : x)) : null;
}

/**
 * Link tải bản cài MStudo Desktop MỚI NHẤT — dùng chung cho trang MStudo Desktop
 * và thẻ giới thiệu app ở dashboard (DesktopWelcome).
 *
 * Trả về bản cho HỆ ĐIỀU HÀNH ĐANG DÙNG (máy Mac → .dmg, còn lại → -setup.exe)
 * và `other` là bản cho hệ còn lại (null khi kênh chưa có file đó). Cùng nguồn
 * với bộ tự cập nhật trong app (desktop/ui/app.js lọc đúng hai mẫu tên này).
 */
export function useDesktopDownload(): DesktopLink & { other: DesktopLink | null } {
  const [os, setOs] = useState<DesktopOs>("win");
  const [links, setLinks] = useState<Partial<Record<DesktopOs, DesktopLink>>>({});
  useEffect(() => {
    let alive = true;
    setOs(detectOs());
    (async () => {
      try {
        const r = await fetch(`https://api.github.com/repos/${RELEASES_REPO}/releases/tags/desktop-dev`, {
          headers: { Accept: "application/vnd.github+json" },
        });
        if (!r.ok) return;
        const assets: Asset[] = (await r.json()).assets || [];
        const next: Partial<Record<DesktopOs, DesktopLink>> = {};
        for (const [k, re] of [["win", /-setup\.exe$/i], ["mac", /\.dmg$/i]] as [DesktopOs, RegExp][]) {
          const a = newest(assets, re);
          if (a?.browser_download_url) next[k] = { url: a.browser_download_url, ver: parseVer(a.name), os: k };
        }
        if (alive) setLinks(next);
      } catch { /* giữ link mặc định */ }
    })();
    return () => { alive = false; };
  }, []);
  // Chưa đọc được kênh (hoặc lỗi): env cấu hình sẵn, nếu trống thì trang Releases.
  const fallback: DesktopLink = { url: process.env.NEXT_PUBLIC_DESKTOP_DOWNLOAD_URL || RELEASES_PAGE, ver: null, os };
  const mine = links[os] ?? (os === "mac" ? { url: RELEASES_PAGE, ver: null, os } : fallback);
  const otherOs: DesktopOs = os === "mac" ? "win" : "mac";
  return { ...mine, other: links[otherOs] ?? null };
}
