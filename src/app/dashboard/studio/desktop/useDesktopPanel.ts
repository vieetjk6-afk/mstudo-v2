"use client";

import { useEffect, useState } from "react";
import { fmtDate } from "@/lib/date";
import { useDesktopDownload } from "@/lib/desktop-download";

/* ═══════════════════════════════════════════════════════════════════════════
   LOGIC màn MStudo Desktop — dùng chung cho bản cũ (DesktopPanel) và bản giao
   diện mới (DesktopPanelV2): link tải bản cài mới nhất, danh sách thiết bị,
   tạo mã kết nối, thu hồi máy, tài khoản đang cấp mã. Hai bản chỉ khác ở cách vẽ.
   ═══════════════════════════════════════════════════════════════════════════ */

export type Device = { id: string; name: string; app_version: string | null; last_sync_at: string | null; revoked_at: string | null; created_at: string };

export const EXPORTS: [string, string, string][] = [
  ["customers", "Khách hàng", "Danh bạ khách gộp từ hợp đồng"],
  ["quotes", "Báo giá", "Danh sách báo giá + tổng tiền"],
  ["expenses", "Chi tiêu", "Sổ chi tiêu, kèm mã hợp đồng"],
  ["payroll", "Bảng lương", "Lương thợ/nhân viên theo hợp đồng"],
  ["bookings", "Đặt lịch", "Yêu cầu đặt lịch + lịch ghi chú"],
  ["staff", "Nhân viên & sổ thợ", "Tài khoản nhân viên + sổ thợ"],
];

export const fmtTime = (s: string | null) => {
  if (!s) return "Chưa đồng bộ";
  const d = new Date(s);
  return `${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}/${d.getFullYear()} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
};

export function useDesktopPanel() {
  const [devices, setDevices] = useState<Device[]>([]);
  const [migrated, setMigrated] = useState(true);
  const [limit, setLimit] = useState(2);
  const [loading, setLoading] = useState(true);
  const [pairing, setPairing] = useState(false);
  const [pairToken, setPairToken] = useState("");
  const [pairErr, setPairErr] = useState("");
  const [copied, setCopied] = useState("");
  // Tài khoản mà mã kết nối này thuộc về. Studio có nhiều tài khoản mà dán nhầm
  // mã sang máy đang dùng cho studio khác thì app đồng bộ đúng dữ liệu của TÀI
  // KHOẢN CẤP MÃ — nhìn bề ngoài y hệt "đồng bộ thiếu". Nói rõ ngay tại đây.
  const [acct, setAcct] = useState<{ name: string; email: string } | null>(null);
  const dl = useDesktopDownload();
  const downloadUrl = dl.url;
  const serverUrl = typeof window !== "undefined" ? window.location.origin : "";

  async function load() {
    setLoading(true);
    try {
      fetch("/api/desktop/whoami")
        .then((x) => (x.ok ? x.json() : null))
        .then((j) => j?.account && setAcct({ name: j.account.name || "", email: j.account.email || "" }))
        .catch(() => {});
      const r = await fetch("/api/desktop/devices");
      const j = await r.json();
      setDevices(j.devices ?? []);
      setMigrated(j.migrated !== false);
      if (j.limit) setLimit(j.limit);
    } catch { /* */ }
    setLoading(false);
  }
  useEffect(() => { load(); }, []);

  async function revoke(id: string) {
    if (!confirm("Thu hồi thiết bị này? Máy đó sẽ ngừng đồng bộ ngay lập tức.")) return;
    await fetch(`/api/desktop/devices?id=${id}`, { method: "DELETE" });
    load();
  }

  // Tạo mã kết nối cho máy mới — token chỉ hiện MỘT lần, dán vào app desktop.
  async function pair() {
    setPairing(true); setPairErr(""); setPairToken("");
    try {
      const r = await fetch("/api/desktop/devices", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: `Máy đăng ký ${fmtDate(new Date())}` }),
      });
      const j = await r.json();
      if (!r.ok) {
        setPairErr(j.error === "device_limit" ? `Đã đạt giới hạn ${limit} máy — thu hồi một thiết bị cũ trước.` : "Không tạo được mã kết nối. Đã chạy schema.sql mới nhất chưa?");
      } else {
        setPairToken(j.token);
        load();
      }
    } catch { setPairErr("Không tạo được mã kết nối."); }
    setPairing(false);
  }

  async function copyText(text: string, tag: string) {
    try { await navigator.clipboard.writeText(text); setCopied(tag); setTimeout(() => setCopied(""), 2000); } catch { /* */ }
  }

  const active = devices.filter((d) => !d.revoked_at);

  return {
    devices, migrated, limit, loading, pairing, pairToken, pairErr, copied, acct, dl, downloadUrl, serverUrl,
    load, revoke, pair, copyText, active,
  };
}
