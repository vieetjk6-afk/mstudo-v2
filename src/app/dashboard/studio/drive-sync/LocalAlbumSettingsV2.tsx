"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Info, Loader2, MonitorSmartphone, RotateCcw, Save } from "lucide-react";
import { Badge, Callout, Field, Section, btn, inputCls } from "@/components/v2/kit";
import { Switch } from "@/components/v2/kit-client";
import { FOLDER_PRESETS, FOLDER_TOKENS, localFolderName, type LinkMode } from "@/lib/local-album-core";

/* ═══════════════════════════════════════════════════════════════════════════
   ALBUM TỪ MÁY STUDIO (MStudo Desktop 1.4) — cài đặt trên web.
   Cùng API với app desktop (/api/desktop/local*, chấp nhận phiên web của chủ
   studio). Máy chính chỉ chọn được TỪ APP trên máy đó; ở đây xem + "Làm lại".
   ═══════════════════════════════════════════════════════════════════════════ */

type State = {
  migrated: boolean;
  tunnelConfigured: boolean;
  thumbDrive: boolean;
  settings: {
    driveSync: boolean;
    linkMode: LinkMode;
    folderFormat: string | null;
    folderFormatAt: string | null;
    device: { id: string; name: string } | null;
    hostname: string | null;
    tunnelReady: boolean;
  };
};

const SAMPLE = { code: "HD-2612-07", client_name: "Nguyễn Thị Lan", client_phone: "0901234567", event_date: "2026-12-06", title: "Chụp cưới" };

export default function LocalAlbumSettingsV2() {
  const [st, setSt] = useState<State | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [fmt, setFmt] = useState("");
  const [msg, setMsg] = useState<string | null>(null);

  const load = useCallback(async () => {
    const r = await fetch("/api/desktop/local", { cache: "no-store" });
    const j = await r.json().catch(() => null);
    if (!r.ok || !j) {
      setErr(j?.error || `HTTP ${r.status}`);
      return;
    }
    setSt(j);
    setFmt(j.settings.folderFormat || "");
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const save = async (patch: Record<string, unknown>, done?: string) => {
    setBusy(true);
    setMsg(null);
    const r = await fetch("/api/desktop/local/settings", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(patch) });
    const j = await r.json().catch(() => ({}));
    setBusy(false);
    if (!r.ok) {
      setMsg(j?.error === "bad_format" ? "Định dạng phải có ít nhất một ô như {khach} hoặc {ma}." : `Chưa lưu được: ${j?.error || r.status}`);
      return;
    }
    if (done) setMsg(done);
    await load();
  };

  const reset = async () => {
    if (!window.confirm("Làm lại máy chính? Album đang dùng link máy studio sẽ tạm hiện ảnh Drive cho tới khi máy mới đăng ảnh lại.")) return;
    setBusy(true);
    await fetch("/api/desktop/local/reset", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ confirm: "LAM LAI" }) });
    setBusy(false);
    await load();
  };

  const preview = useMemo(() => (fmt.trim() ? localFolderName(fmt, SAMPLE) : ""), [fmt]);

  if (err) {
    return (
      <Section icon={MonitorSmartphone} title="Album từ máy studio">
        <Callout tone="red">Không tải được cài đặt ({err}).</Callout>
      </Section>
    );
  }
  if (!st) {
    return (
      <Section icon={MonitorSmartphone} title="Album từ máy studio">
        <Badge tone="gray" icon={Loader2}>Đang tải…</Badge>
      </Section>
    );
  }
  const s = st.settings;
  const dirtyFmt = (fmt.trim() || null) !== (s.folderFormat || null);

  return (
    <Section
      icon={MonitorSmartphone}
      title="Album từ máy studio"
      desc="Khách xem và tải ảnh thẳng từ máy tính studio qua đường truyền riêng — không cần chờ tải lên Drive, không tốn dung lượng Drive."
    >
      <div className="flex flex-col gap-5">
        {!st.migrated && (
          <Callout tone="amber" icon={Info} title="Máy chủ chưa chạy migration">
            Cần chạy <code>supabase/migrations/album_may_studio.sql</code> trước khi dùng tính năng này.
          </Callout>
        )}
        {st.migrated && !st.tunnelConfigured && (
          <Callout tone="amber" icon={Info} title="Máy chủ chưa cấu hình Cloudflare">
            Quản trị mstudo cần đặt CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_ZONE_ID và LOCAL_ALBUM_DOMAIN.
          </Callout>
        )}

        <div className="flex flex-col gap-2 rounded-[12px] p-3" style={{ background: "var(--sf2)" }}>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[13.5px] font-semibold">Máy chính chứa ảnh:</span>
            {s.device ? <Badge tone="green" dot>{s.device.name || "Máy studio"}</Badge> : <Badge tone="gray">Chưa chọn</Badge>}
            {s.hostname ? <span className="text-[12.5px]" style={{ color: "var(--tx3)" }}>{s.hostname}</span> : null}
          </div>
          <p className="text-[13px]" style={{ color: "var(--tx2)" }}>
            {s.device
              ? "Chỉ một máy chứa ảnh. Đổi máy thì bấm Làm lại rồi chọn lại trong app trên máy mới."
              : "Mở MStudo Desktop trên máy chứa ảnh → Album từ máy studio → Đặt máy này làm máy chính."}
          </p>
          {s.device ? (
            <div>
              <button type="button" className={btn("ghost", "sm")} onClick={reset} disabled={busy}>
                <RotateCcw size={14} /> Làm lại máy chính
              </button>
            </div>
          ) : null}
        </div>

        <Switch
          checked={s.driveSync}
          onChange={(v) => save({ driveSync: v })}
          disabled={busy || !st.migrated}
          label="Đồng bộ ảnh lên Google Drive của studio"
          desc={
            s.driveSync
              ? "Bật: app tải ảnh lên Drive như trước. Máy studio tắt → khách vẫn xem ảnh nét trên Drive."
              : "Tắt: ảnh chỉ nằm trên máy studio. Máy tắt → khách xem ảnh thu nhỏ (lưu trên Drive của mstudo) và được báo máy studio đang tắt. Áp dụng cho hợp đồng chưa có thư mục Drive."
          }
        />
        {!s.driveSync && !st.thumbDrive && (
          <Callout tone="amber" icon={Info}>Drive của mstudo (nơi lưu ảnh thu nhỏ dự phòng) chưa kết nối — báo quản trị mstudo.</Callout>
        )}

        <Field label="Link album mặc định cho hợp đồng" hint="Đổi riêng từng hợp đồng trong app MStudo Desktop (Album từ máy studio).">
          <div className="flex flex-wrap gap-2">
            {(["drive", "local"] as LinkMode[]).map((m) => (
              <button
                key={m}
                type="button"
                disabled={busy || !st.migrated}
                onClick={() => save({ linkMode: m })}
                className={btn(s.linkMode === m ? "primary" : "secondary", "sm")}
              >
                {m === "drive" ? "Link Google Drive" : "Link máy studio"}
              </button>
            ))}
          </div>
        </Field>

        <Field label="Tên thư mục hợp đồng" hint="Áp dụng cho hợp đồng tạo SAU khi lưu; thư mục cũ giữ nguyên tên. Tên tự bỏ dấu.">
          <div className="flex flex-col gap-2">
            <input className={inputCls} value={fmt} placeholder={FOLDER_PRESETS[0]} onChange={(e) => setFmt(e.target.value)} maxLength={120} />
            <div className="flex flex-wrap gap-1.5">
              {FOLDER_PRESETS.map((p) => (
                <button key={p} type="button" className={btn("ghost", "sm")} onClick={() => setFmt(p)}>
                  {p}
                </button>
              ))}
            </div>
            <p className="text-[12.5px]" style={{ color: "var(--tx3)" }}>
              Ô ghép: {FOLDER_TOKENS.map((t) => `${t.token} ${t.label}`).join(" · ")}
            </p>
            {preview ? (
              <p className="text-[13px]">
                Ví dụ: <b>{preview}</b>
              </p>
            ) : (
              <p className="text-[13px]" style={{ color: "var(--tx3)" }}>Để trống = tên mặc định (Hop dong + mã + tên khách + SĐT).</p>
            )}
            {dirtyFmt && (
              <div>
                <button type="button" className={btn("primary", "sm")} disabled={busy} onClick={() => save({ folderFormat: fmt.trim() || null }, "Đã lưu định dạng — áp dụng cho hợp đồng mới.")}>
                  {busy ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />} Lưu định dạng
                </button>
              </div>
            )}
          </div>
        </Field>
        {msg && <p className="text-[13px]" style={{ color: "var(--tx2)" }}>{msg}</p>}
      </div>
    </Section>
  );
}
