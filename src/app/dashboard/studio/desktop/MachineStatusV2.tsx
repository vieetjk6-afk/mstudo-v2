"use client";

import { useCallback, useEffect, useState } from "react";
import { BellRing, CircleAlert, HardDrive, RefreshCw, Server } from "lucide-react";
import { Badge, Callout, InfoList, Section, iconBtn, inputCls } from "@/components/v2/kit";
import { fmtTime } from "./useDesktopPanel";
import { offlineFor, type MachineStatus } from "@/lib/studio-machine-core";

type View = {
  migrated: boolean;
  configured: boolean;
  deviceName: string | null;
  hostname: string | null;
  online: boolean;
  statusAt: string | null;
  status: MachineStatus | null;
  alertHours: number;
};

const gb = (b: number | null) => (b == null ? "—" : b >= 1024 ** 4 ? `${(b / 1024 ** 4).toFixed(1)} TB` : `${Math.round(b / 1024 ** 3)} GB`);
const HOURS = [0, 1, 2, 4, 8, 24];

/**
 * Máy studio (máy chính chứa ảnh album "từ máy studio"): đang bật hay tắt, ảnh
 * album có ra được Internet không, lần đồng bộ Drive cuối, ổ đĩa, file chờ —
 * app gửi lên mỗi 5 phút. Kèm cài đặt báo khi máy tắt quá lâu.
 */
export default function MachineStatusV2() {
  const [v, setV] = useState<View | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const load = useCallback(async () => {
    setBusy(true);
    try {
      const r = await fetch("/api/desktop/local/status", { cache: "no-store" });
      if (r.ok) setV(await r.json());
    } catch {
      /* mạng */
    } finally {
      setBusy(false);
    }
  }, []);
  useEffect(() => {
    void load();
    const t = setInterval(load, 60_000);
    return () => clearInterval(t);
  }, [load]);

  if (!v || !v.configured) return null; // chưa chọn máy chính (hoặc chưa chạy migration album từ máy)

  const setHours = async (h: number) => {
    setErr("");
    const r = await fetch("/api/desktop/local/status", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ alertHours: h }) });
    if (r.ok) setV({ ...v, alertHours: h });
    else setErr("Chưa lưu được — thử lại.");
  };

  const s = v.status;
  const off = v.statusAt ? Date.now() - Date.parse(v.statusAt) : 0;
  const lowDisk = s?.diskTotal && s.diskFree != null && s.diskFree < 50 * 1024 ** 3;
  return (
    <Section
      icon={Server}
      title="Máy studio"
      desc={`Máy chính chứa ảnh album${v.deviceName ? `: ${v.deviceName}` : ""}. App gửi tình trạng mỗi 5 phút.`}
      actions={
        <>
          {!v.migrated || !v.statusAt ? (
            <Badge tone="gray" dot>Chưa có tình trạng</Badge>
          ) : v.online ? (
            <Badge tone="green" dot>Đang bật</Badge>
          ) : (
            <Badge tone="red" dot>Đang tắt · {offlineFor(off)}</Badge>
          )}
          <button type="button" onClick={load} className={iconBtn()} aria-label="Làm mới tình trạng máy" title="Làm mới">
            <RefreshCw size={16} className={busy ? "animate-spin" : undefined} />
          </button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        {!v.migrated ? (
          <Callout tone="amber" icon={CircleAlert}>
            Chạy <code>supabase/migrations/may_studio_trang_thai.sql</code> trong Supabase SQL Editor để xem tình trạng máy và nhận báo khi máy tắt.
          </Callout>
        ) : !v.statusAt ? (
          <p className="text-[13px]" style={{ color: "var(--tx3)" }}>Máy chính chưa gửi tình trạng — cập nhật MStudo Desktop lên bản 1.4.9 trở lên.</p>
        ) : (
          <>
            {!v.online && (
              <Callout tone="red" icon={CircleAlert} title="Máy chủ ảnh đang tắt">
                Album lấy ảnh từ máy đang dùng ảnh dự phòng (Drive). Bật máy và mở MStudo Desktop để khách xem ảnh nét.
              </Callout>
            )}
            <InfoList
              items={[
                { label: "Gửi tình trạng lần cuối", value: fmtTime(v.statusAt) },
                {
                  label: "Ảnh album ra Internet",
                  value: s?.tunnel === "connected" ? <Badge tone="green">Đang chạy</Badge> : s?.tunnel === "down" ? <Badge tone="amber">Mất kết nối</Badge> : <Badge tone="gray">Chưa bật</Badge>,
                },
                { label: "Album đang phục vụ · lượt xem ảnh", value: `${s?.albums ?? 0} album · ${(s?.served ?? 0).toLocaleString("vi-VN")} lượt` },
                { label: "Đồng bộ Drive lần cuối", value: fmtTime(s?.syncAt ?? null) },
                { label: "File đang chờ tải", value: s?.queue ? `${s.queue} file (rớt mạng / chờ khung giờ — tự tải tiếp)` : "Không có" },
                {
                  label: "Ổ chứa ảnh",
                  value: (
                    <span className="inline-flex items-center gap-1.5" style={{ color: lowDisk ? "var(--rd)" : undefined }}>
                      <HardDrive size={14} /> còn {gb(s?.diskFree ?? null)} / {gb(s?.diskTotal ?? null)}
                    </span>
                  ),
                },
                ...(s?.version ? [{ label: "Phiên bản app", value: s.version }] : []),
              ]}
            />
          </>
        )}
        {v.migrated && (
          <label className="flex flex-wrap items-center gap-2 text-[13px]" style={{ color: "var(--tx2)" }}>
            <BellRing size={15} style={{ color: "var(--ac)" }} />
            Báo tôi khi máy tắt quá
            <select className={inputCls + " !w-auto"} value={v.alertHours} onChange={(e) => void setHours(Number(e.target.value))} aria-label="Báo khi máy tắt quá">
              {HOURS.map((h) => (
                <option key={h} value={h}>{h === 0 ? "— không báo —" : `${h} giờ`}</option>
              ))}
            </select>
            <span style={{ color: "var(--tx3)" }}>(khách mở album lúc máy tắt thì báo ngay)</span>
            {err && <span style={{ color: "var(--rd)" }}>{err}</span>}
          </label>
        )}
      </div>
    </Section>
  );
}
