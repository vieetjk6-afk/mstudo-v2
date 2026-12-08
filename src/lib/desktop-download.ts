"use client";

import { useEffect, useState } from "react";

// Repo chứa GitHub Releases của bản cài desktop: KÊNH TỰ CẬP NHẬT công khai —
// cùng repo app đi tìm bản mới (RELEASE_REPO trong desktop/ui/app.js) và workflow
// đẩy file cài lên (RELEASE_CHANNEL_REPO). mstudo-v2 là repo riêng tư nên trình
// duyệt của studio đọc ra 404. Repo cũ vieetjk01/Studio đã thôi nhận bản mới
// (12/2026) — để mặc định ở đó thì nút tải trên web phát bản cũ mãi mãi.
const RELEASES_REPO = process.env.NEXT_PUBLIC_DESKTOP_RELEASES_REPO || "vieetjk6-afk/mstudo-desktop";
const RELEASES_PAGE = `https://github.com/${RELEASES_REPO}/releases`;

/**
 * Link tải bản cài MStudo Desktop MỚI NHẤT — dùng chung cho trang MStudo Desktop
 * và thẻ giới thiệu app ở dashboard (DesktopWelcome).
 */
export function useDesktopDownload(): { url: string; ver: string | null } {
  // Link tải: mặc định là env cấu hình sẵn, nếu trống thì trang Releases. Sau đó
  // tự lấy file .exe MỚI NHẤT trực tiếp từ GitHub (kênh desktop-dev — cùng nguồn
  // bộ tự cập nhật đọc) để nút luôn ra link .exe đúng bản mới, không phụ thuộc env.
  const [dl, setDl] = useState<{ url: string; ver: string | null }>({
    url: process.env.NEXT_PUBLIC_DESKTOP_DOWNLOAD_URL || RELEASES_PAGE,
    ver: null,
  });
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const r = await fetch(`https://api.github.com/repos/${RELEASES_REPO}/releases/tags/desktop-dev`, {
          headers: { Accept: "application/vnd.github+json" },
        });
        if (!r.ok) return;
        const rel = await r.json();
        const setups = (rel.assets || []).filter((a: { name?: string }) => /-setup\.exe$/i.test(a.name || ""));
        if (!setups.length) return;
        const parseVer = (n: string) => { const m = /(\d+\.\d+\.\d+)/.exec(n || ""); return m ? m[1] : "0"; };
        const cmp = (a: string, b: string) => {
          const pa = a.split(".").map(Number), pb = b.split(".").map(Number);
          for (let i = 0; i < 3; i++) { const d = (pa[i] || 0) - (pb[i] || 0); if (d) return d; }
          return 0;
        };
        const best = setups.reduce(
          (x: { name: string; browser_download_url: string }, a: { name: string; browser_download_url: string }) =>
            cmp(parseVer(a.name), parseVer(x.name)) > 0 ? a : x,
          setups[0]
        );
        if (alive && best?.browser_download_url) setDl({ url: best.browser_download_url, ver: parseVer(best.name) });
      } catch { /* giữ link mặc định */ }
    })();
    return () => { alive = false; };
  }, []);
  return dl;
}
