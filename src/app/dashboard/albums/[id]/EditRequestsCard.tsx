"use client";

import { useCallback, useEffect, useState } from "react";
import { Brush, Check, Loader2, Play, RefreshCw, RotateCcw } from "lucide-react";
import { thumbnailUrl, retryViaProxy } from "@/lib/drive";
import { TRANG_THAI, type EditRequestStudio, type EditStatus } from "@/lib/photo-edit";
import { BeforeAfter, MarkNumbers, MarksOverlay } from "@/components/album/PhotoEditMarks";

/* ═══════════════════════════════════════════════════════════════════════════
   THẺ "YÊU CẦU SỬA ẢNH" — trang album của studio (cả giao diện cũ lẫn mới).

   Khách khoanh chỗ cần sửa ngay trên ảnh (@/components/album/PhotoEditRequest);
   ở đây studio thấy đúng tấm, đúng chỗ, đổi trạng thái và dán link file đã sửa
   để khách xem trước/sau. Thông báo "photo_edit" trỏ thẳng về #yeu-cau-sua.

   Tự định dạng bằng biến màu có giá trị lùi (không dùng bộ kit của giao diện
   mới) để một component chạy được ở cả hai giao diện.
   ═══════════════════════════════════════════════════════════════════════════ */

const LOI: Record<string, string> = {
  link_thu_muc: "Đó là link THƯ MỤC — hãy dán link của đúng file ảnh đã sửa.",
  link_sai: "Không đọc được link Drive này.",
  da_doi: "Yêu cầu vừa đổi trạng thái ở nơi khác — đã tải lại.",
  khong_duoc_phep: "Không đổi được ở trạng thái hiện tại.",
  thieu_bang: "Cần cập nhật cơ sở dữ liệu (chạy /api/setup-sql/cap-nhat trong Supabase SQL Editor).",
};
const MAU: Record<EditStatus, string> = { moi: "var(--am, #b45309)", dang_sua: "var(--bl, #1d4ed8)", da_sua: "var(--gn, #15803d)", duyet: "var(--tx2, #78716c)" };

const card: React.CSSProperties = { background: "var(--sf, var(--surface, #fff))", border: "1px solid var(--bd, var(--border, #e7e5e4))", borderRadius: 14 };
const muted: React.CSSProperties = { color: "var(--tx3, var(--text3, #a8a29e))" };
const btnBase = "inline-flex h-9 items-center gap-1.5 rounded-lg px-3 text-[13px] font-semibold disabled:opacity-50";

export default function EditRequestsCard({ albumId }: { albumId: string }) {
  const [ds, setDs] = useState<EditRequestStudio[] | null>(null);
  const [loi, setLoi] = useState<string | null>(null);
  const [locMo, setLocMo] = useState(true);

  const tai = useCallback(async () => {
    try {
      const r = await fetch(`/api/albums/${albumId}/edit-requests`, { cache: "no-store" });
      const d = (await r.json().catch(() => ({}))) as { yeuCau?: EditRequestStudio[]; error?: string };
      if (Array.isArray(d.yeuCau)) {
        setDs(d.yeuCau);
        setLoi(null);
      } else setLoi(LOI[d.error ?? ""] ?? `Chưa tải được (${d.error ?? r.status}).`);
    } catch {
      setLoi("Mất mạng — thử lại sau.");
    }
  }, [albumId]);

  useEffect(() => {
    void tai();
  }, [tai]);

  // Chưa ai gửi yêu cầu nào → không chiếm chỗ trên trang album.
  if (ds && ds.length === 0 && !loi) return null;
  if (!ds && !loi) return null;

  const mo = (ds ?? []).filter((y) => y.status === "moi" || y.status === "dang_sua" || y.status === "da_sua");
  const hien = locMo ? mo : ds ?? [];
  const thay = (y: EditRequestStudio) => setDs((cu) => (cu ?? []).map((x) => (x.id === y.id ? { ...y, photo: x.photo } : x)));

  return (
    <section id="yeu-cau-sua" className="mb-4 flex scroll-mt-24 flex-col gap-3 p-4" style={card}>
      <div className="flex flex-wrap items-center gap-2.5">
        <Brush size={18} style={{ color: "var(--am, #d97706)" }} />
        {/* basis 220px: điện thoại hẹp thì nhóm nút xuống dòng, chữ không bị ép thành cột. */}
        <div className="min-w-0 flex-1 basis-[220px]">
          <p className="text-[15px] font-semibold">Yêu cầu sửa ảnh</p>
          <p className="text-[12.5px]" style={muted}>
            Khách khoanh chỗ cần sửa ngay trên ảnh. Sửa xong dán link file đã sửa → khách xem trước/sau và bấm duyệt.
          </p>
        </div>
        <div className="flex items-center gap-1.5">
          <button type="button" onClick={() => setLocMo(true)} className={btnBase} style={{ background: locMo ? "rgba(217,119,6,.12)" : "transparent", color: locMo ? "var(--am, #b45309)" : "inherit" }}>
            Đang mở {mo.length}
          </button>
          <button type="button" onClick={() => setLocMo(false)} className={btnBase} style={{ background: !locMo ? "color-mix(in srgb, currentColor 9%, transparent)" : "transparent" }}>
            Tất cả {(ds ?? []).length}
          </button>
          <button type="button" onClick={() => void tai()} aria-label="Tải lại" className={btnBase}>
            <RefreshCw size={14} />
          </button>
        </div>
      </div>
      {loi && <p className="text-[13px] font-medium" style={{ color: "var(--rd, #dc2626)" }}>{loi}</p>}
      {hien.length === 0 && ds && <p className="text-[13px]" style={muted}>Không còn yêu cầu nào đang mở.</p>}
      <div className="flex flex-col gap-3">
        {hien.map((y) => (
          <Dong key={y.id} y={y} albumId={albumId} onDoi={thay} onLoi={(e) => (setLoi(e), e === LOI.da_doi && void tai())} />
        ))}
      </div>
    </section>
  );
}

function Dong({ y, albumId, onDoi, onLoi }: { y: EditRequestStudio; albumId: string; onDoi: (y: EditRequestStudio) => void; onLoi: (e: string) => void }) {
  const [moXong, setMoXong] = useState(false);
  const [link, setLink] = useState("");
  const [reply, setReply] = useState("");
  const [busy, setBusy] = useState(false);
  const tt = TRANG_THAI[y.status];
  const before = y.photo ? thumbnailUrl(y.photo.drive_file_id, 900) : null;

  async function doi(action: "dang_sua" | "da_sua" | "moi") {
    setBusy(true);
    try {
      const r = await fetch(`/api/albums/${albumId}/edit-requests`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: y.id, action, afterLink: link, reply }),
      });
      const d = (await r.json().catch(() => ({}))) as { yeuCau?: EditRequestStudio; error?: string };
      if (!r.ok || !d.yeuCau) return onLoi(LOI[d.error ?? ""] ?? `Chưa lưu được (${d.error ?? r.status}).`);
      onDoi(d.yeuCau);
      setMoXong(false);
    } catch {
      onLoi("Mất mạng — thử lại sau.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-3 p-3 sm:flex-row" style={{ ...card, borderRadius: 12 }}>
      <div className="w-full flex-none sm:w-[280px]">
        {y.after_drive_file_id && before ? (
          <BeforeAfter before={before} after={thumbnailUrl(y.after_drive_file_id, 900)} marks={y.marks} />
        ) : before ? (
          <div className="relative overflow-hidden rounded-lg bg-black">
            { }
            <img src={before} alt={y.photo?.name ?? ""} className="block w-full" onError={retryViaProxy} />
            <MarksOverlay marks={y.marks} />
            <MarkNumbers marks={y.marks} />
          </div>
        ) : (
          <p className="text-[12.5px]" style={muted}>Ảnh đã bị xoá khỏi album.</p>
        )}
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded-full px-2.5 py-0.5 text-[12px] font-semibold" style={{ background: `color-mix(in srgb, ${MAU[y.status]} 12%, transparent)`, color: MAU[y.status] }}>
            {tt.nhan}
          </span>
          <span className="truncate text-[12.5px] font-medium">{y.photo?.name}</span>
          <span className="text-[12px]" style={muted}>
            {new Date(y.created_at).toLocaleString("vi-VN", { dateStyle: "short", timeStyle: "short" })} · {y.marks.length} chỗ khoanh
          </span>
        </div>
        {y.note ? <p className="whitespace-pre-line text-[13.5px]">{y.note}</p> : <p className="text-[13px] italic" style={muted}>Khách không ghi chú — xem các vùng khoanh.</p>}
        {y.studio_reply && <p className="text-[12.5px]" style={muted}>Bạn đã nhắn: {y.studio_reply}</p>}

        {moXong ? (
          <div className="flex flex-col gap-2">
            <input
              value={link}
              onChange={(e) => setLink(e.target.value)}
              placeholder="Link Google Drive của file đã sửa (để khách xem trước/sau — có thể bỏ trống)"
              className="h-10 w-full rounded-lg px-3 text-[13.5px] outline-none"
              style={{ border: "1px solid var(--bd, var(--border, #e7e5e4))", background: "transparent" }}
            />
            <input
              value={reply}
              onChange={(e) => setReply(e.target.value)}
              maxLength={500}
              placeholder="Nhắn khách (tuỳ chọn) — ví dụ: đã xoá người phía sau, giữ nguyên nền"
              className="h-10 w-full rounded-lg px-3 text-[13.5px] outline-none"
              style={{ border: "1px solid var(--bd, var(--border, #e7e5e4))", background: "transparent" }}
            />
            <p className="text-[12px]" style={muted}>File phải được chia sẻ “Bất kỳ ai có đường liên kết” như ảnh trong album thì khách mới xem được.</p>
            <div className="flex gap-2">
              <button type="button" disabled={busy} onClick={() => doi("da_sua")} className={btnBase} style={{ background: "#15803d", color: "#fff" }}>
                {busy ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />} Báo khách đã sửa
              </button>
              <button type="button" onClick={() => setMoXong(false)} className={btnBase}>
                Thôi
              </button>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap gap-2">
            {y.status === "moi" && (
              <button type="button" disabled={busy} onClick={() => doi("dang_sua")} className={btnBase} style={{ background: "rgba(37,99,235,.1)", color: "var(--bl, #1d4ed8)" }}>
                <Play size={14} /> Bắt đầu sửa
              </button>
            )}
            {(y.status === "moi" || y.status === "dang_sua") && (
              <button type="button" onClick={() => setMoXong(true)} className={btnBase} style={{ background: "#15803d", color: "#fff" }}>
                <Check size={14} /> Đã sửa xong…
              </button>
            )}
            {(y.status === "da_sua" || y.status === "dang_sua") && (
              <button type="button" disabled={busy} onClick={() => doi("moi")} className={btnBase} style={{ background: "color-mix(in srgb, currentColor 8%, transparent)" }}>
                <RotateCcw size={14} /> Mở lại
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
