"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { Brush, Check, Loader2, RotateCcw, Send, Trash2, X } from "lucide-react";
import { fullImageUrl, retryViaProxy } from "@/lib/drive";
import { TRANG_THAI, vungTuHaiDiem, VUNG_TOI_DA, GHI_CHU_TOI_DA, type EditRequest, type Mark } from "@/lib/photo-edit";
import { BeforeAfter, MarkNumbers, MarksOverlay } from "./PhotoEditMarks";

/* ═══════════════════════════════════════════════════════════════════════════
   YÊU CẦU SỬA ẢNH — phía KHÁCH.

   Nút "Sửa ảnh" nằm trong khung xem ảnh lớn của cả bốn giao diện album. Bấm
   vào mở một màn riêng: khách chạm / kéo trên ảnh để khoanh chỗ cần sửa, ghi
   chú, gửi. Studio sửa xong dán link file → khách thấy thanh trượt TRƯỚC/SAU
   ngay ở đây và bấm Duyệt hoặc Sửa tiếp.

   Danh sách yêu cầu của album nạp MỘT lần và chia cho mọi nút (kho nhỏ ở dưới):
   lật qua 800 tấm không được bắn 800 lượt GET.
   ═══════════════════════════════════════════════════════════════════════════ */

type Kho = { ds: EditRequest[] | null; loi: string | null };
const kho = new Map<string, Kho>();
const nghe = new Map<string, Set<() => void>>();
const dangNap = new Set<string>();

function phat(slug: string, k: Kho) {
  kho.set(slug, k);
  nghe.get(slug)?.forEach((f) => f());
}

/**
 * Khoá khách cho yêu cầu sửa ảnh: chuỗi ngẫu nhiên giữ trong trình duyệt, gửi
 * kèm header x-edit-key. Server chỉ trả / cho duyệt yêu cầu khớp khoá này —
 * người khác cầm cùng link album không thấy yêu cầu của mình. Trình duyệt chặn
 * localStorage thì dùng khoá trong bộ nhớ (mất khi tải lại trang).
 */
let khoaTam: string | null = null;
function khoaKhach(): string {
  const tao = () => {
    const b = new Uint8Array(24);
    crypto.getRandomValues(b);
    return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
  };
  try {
    let k = localStorage.getItem("mstudo-edit-key");
    if (!k || !/^[A-Za-z0-9_-]{32,128}$/.test(k)) {
      k = tao();
      localStorage.setItem("mstudo-edit-key", k);
    }
    return k;
  } catch {
    return (khoaTam ??= tao());
  }
}
const dauKhach = (password: string, json = false): Record<string, string> => ({
  ...(json ? { "Content-Type": "application/json" } : {}),
  ...(password ? { "x-album-password": password } : {}),
  "x-edit-key": khoaKhach(),
});

async function nap(slug: string, password: string, ep = false) {
  if (dangNap.has(slug) || (!ep && kho.get(slug)?.ds)) return;
  dangNap.add(slug);
  try {
    const r = await fetch(`/api/album/${encodeURIComponent(slug)}/edit-requests`, { headers: dauKhach(password), cache: "no-store" });
    const d = (await r.json().catch(() => ({}))) as { yeuCau?: EditRequest[]; error?: string };
    phat(slug, Array.isArray(d.yeuCau) ? { ds: d.yeuCau, loi: null } : { ds: kho.get(slug)?.ds ?? null, loi: d.error ?? `http-${r.status}` });
  } catch {
    phat(slug, { ds: kho.get(slug)?.ds ?? null, loi: "mang" });
  } finally {
    dangNap.delete(slug);
  }
}

function useYeuCauAlbum(slug: string, password: string): Kho {
  const sub = useCallback(
    (f: () => void) => {
      const s = nghe.get(slug) ?? new Set();
      s.add(f);
      nghe.set(slug, s);
      return () => s.delete(f);
    },
    [slug]
  );
  const k = useSyncExternalStore(sub, () => kho.get(slug) ?? TRONG, () => TRONG);
  useEffect(() => {
    void nap(slug, password);
  }, [slug, password]);
  return k;
}
const TRONG: Kho = { ds: null, loi: null };

function capNhat(slug: string, y: EditRequest) {
  const cu = kho.get(slug)?.ds ?? [];
  phat(slug, { ds: cu.some((x) => x.id === y.id) ? cu.map((x) => (x.id === y.id ? y : x)) : [y, ...cu], loi: null });
}

const LOI: Record<string, string> = {
  vung_khoanh_sai: "Hãy khoanh ít nhất một chỗ trên ảnh.",
  qua_nhieu_yeu_cau: "Album đang có quá nhiều yêu cầu chưa xử lý — nhắn trực tiếp cho studio nhé.",
  thieu_khoa: "Trình duyệt đang chặn bộ nhớ trang — hãy tắt chế độ ẩn danh rồi thử lại.",
  rate_limited: "Bạn gửi hơi nhanh — thử lại sau ít giây.",
  wrong_password: "Cần nhập mật khẩu album trước.",
  khong_duoc_phep: "Yêu cầu này vừa đổi trạng thái — tải lại để xem.",
  da_doi: "Yêu cầu này vừa đổi trạng thái — tải lại để xem.",
  chua_bat: "Studio chưa bật tính năng này.",
};
const loiCua = (e: string | undefined) => LOI[e ?? ""] ?? "Chưa gửi được — thử lại sau.";

export type PhotoRef = { id: string; drive_file_id: string; name?: string };

/**
 * Nút mở màn yêu cầu sửa. `className`/`style` do khung xem truyền vào để hợp
 * giao diện của nó (nút tròn icon ở bản mới, nút chữ ở bản cũ).
 */
export default function PhotoEditButton({
  slug,
  password,
  photo,
  wm,
  className,
  style,
  showLabel = false,
}: {
  slug: string;
  password: string;
  photo: PhotoRef;
  wm?: string | null;
  className?: string;
  style?: React.CSSProperties;
  showLabel?: boolean;
}) {
  const { ds } = useYeuCauAlbum(slug, password);
  const [open, setOpen] = useState(false);
  const cuaAnh = (ds ?? []).filter((y) => y.photo_id === photo.id);
  const canXem = cuaAnh.some((y) => y.status === "da_sua");
  const dangMo = cuaAnh.filter((y) => y.status === "moi" || y.status === "dang_sua").length;
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={className}
        style={{ position: "relative", ...style }}
        aria-label="Yêu cầu sửa ảnh này"
        title="Khoanh chỗ cần sửa"
      >
        <Brush size={showLabel ? 16 : 19} />
        {showLabel && <span>Sửa ảnh</span>}
        {(canXem || dangMo > 0) && (
          <span
            className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[10px] font-bold"
            style={{ background: canXem ? "#22c55e" : "#facc15", color: "#111" }}
          >
            {canXem ? "!" : dangMo}
          </span>
        )}
      </button>
      {open && <PhotoEditSheet slug={slug} password={password} photo={photo} wm={wm ?? null} yeuCau={cuaAnh} onClose={() => setOpen(false)} />}
    </>
  );
}

function PhotoEditSheet({
  slug,
  password,
  photo,
  wm,
  yeuCau,
  onClose,
}: {
  slug: string;
  password: string;
  photo: PhotoRef;
  wm: string | null;
  yeuCau: EditRequest[];
  onClose: () => void;
}) {
  const [marks, setMarks] = useState<Mark[]>([]);
  const [draft, setDraft] = useState<Mark | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [daGui, setDaGui] = useState(false);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const start = useRef<{ x: number; y: number } | null>(null);
  const src = fullImageUrl(photo.drive_file_id, 1200);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [onClose]);

  const diem = (e: React.PointerEvent) => {
    const r = imgRef.current!.getBoundingClientRect();
    return { x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)) };
  };
  const tiLe = () => {
    const r = imgRef.current?.getBoundingClientRect();
    return r && r.height > 0 ? r.width / r.height : 1;
  };

  async function gui() {
    if (!marks.length) return setErr(LOI.vung_khoanh_sai);
    setBusy(true);
    setErr(null);
    try {
      const r = await fetch(`/api/album/${encodeURIComponent(slug)}/edit-requests`, {
        method: "POST",
        headers: dauKhach(password, true),
        body: JSON.stringify({ photoId: photo.id, marks, note, password: password || undefined }),
      });
      const d = (await r.json().catch(() => ({}))) as { yeuCau?: EditRequest; error?: string };
      if (!r.ok || !d.yeuCau) return setErr(loiCua(d.error));
      capNhat(slug, d.yeuCau);
      setMarks([]);
      setNote("");
      setDaGui(true);
    } catch {
      setErr("Mất mạng — thử lại sau.");
    } finally {
      setBusy(false);
    }
  }

  return createPortal(
    <div className="fixed inset-0 z-[300] flex flex-col bg-neutral-950 text-white" role="dialog" aria-modal="true" aria-label="Yêu cầu sửa ảnh">
      <div className="flex flex-none items-center gap-3 border-b border-white/10 px-4 py-3">
        <Brush size={18} className="text-yellow-300" />
        <div className="min-w-0 flex-1">
          <p className="text-[15px] font-semibold">Yêu cầu sửa ảnh</p>
          {photo.name && <p className="truncate text-[12px] text-white/50">{photo.name}</p>}
        </div>
        <button type="button" onClick={onClose} aria-label="Đóng" className="flex h-9 w-9 items-center justify-center rounded-full bg-white/10">
          <X size={18} />
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex w-full max-w-[860px] flex-col gap-5 px-4 py-4">
          {yeuCau.length > 0 && (
            <section className="flex flex-col gap-3">
              {yeuCau.map((y) => (
                <YeuCauDaGui key={y.id} y={y} slug={slug} password={password} before={src} />
              ))}
            </section>
          )}

          <section className="flex flex-col gap-3">
            <p className="text-[13.5px] text-white/80">
              {yeuCau.length > 0 ? "Thêm yêu cầu khác: " : ""}
              <b>Chạm</b> vào chỗ cần sửa, hoặc <b>kéo</b> một vòng quanh nó. Khoanh được tối đa {VUNG_TOI_DA} chỗ.
            </p>
            <div className="flex justify-center">
              <div className="relative inline-block max-w-full select-none">
                { }
                <img
                  ref={imgRef}
                  src={src}
                  alt={photo.name ?? "Ảnh"}
                  onError={retryViaProxy}
                  draggable={false}
                  className="block max-h-[58vh] w-auto max-w-full rounded-lg"
                />
                {wm && (
                  <span className="pointer-events-none absolute inset-0 flex items-center justify-center overflow-hidden text-[clamp(18px,5vw,44px)] font-semibold text-white/35" style={{ transform: "rotate(-24deg)" }}>
                    {wm}
                  </span>
                )}
                <MarksOverlay marks={marks} draft={draft} />
                <MarkNumbers marks={marks} />
                <div
                  className="absolute inset-0 cursor-crosshair"
                  style={{ touchAction: "none" }}
                  onPointerDown={(e) => {
                    if (marks.length >= VUNG_TOI_DA || !imgRef.current) return;
                    (e.target as HTMLElement).setPointerCapture(e.pointerId);
                    start.current = diem(e);
                    setDraft(vungTuHaiDiem(start.current, start.current, tiLe()));
                  }}
                  onPointerMove={(e) => {
                    if (start.current) setDraft(vungTuHaiDiem(start.current, diem(e), tiLe()));
                  }}
                  onPointerUp={(e) => {
                    if (!start.current) return;
                    const m = vungTuHaiDiem(start.current, diem(e), tiLe());
                    start.current = null;
                    setDraft(null);
                    setMarks((ms) => (ms.length < VUNG_TOI_DA ? [...ms, m] : ms));
                    setDaGui(false);
                  }}
                  onPointerCancel={() => {
                    start.current = null;
                    setDraft(null);
                  }}
                />
              </div>
            </div>

            {marks.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 text-[12.5px]">
                <span className="text-white/60">Đã khoanh {marks.length} chỗ</span>
                <button type="button" onClick={() => setMarks((m) => m.slice(0, -1))} className="inline-flex items-center gap-1 rounded-full bg-white/10 px-3 py-1.5">
                  <RotateCcw size={13} /> Bỏ chỗ vừa khoanh
                </button>
                <button type="button" onClick={() => setMarks([])} className="inline-flex items-center gap-1 rounded-full bg-white/10 px-3 py-1.5">
                  <Trash2 size={13} /> Xoá hết
                </button>
              </div>
            )}

            <textarea
              value={note}
              onChange={(e) => setNote(e.target.value)}
              maxLength={GHI_CHU_TOI_DA}
              rows={3}
              placeholder="Ví dụ: 1 — xoá người phía sau; 2 — làm sáng mặt cô dâu"
              className="w-full rounded-xl border border-white/15 bg-white/5 px-3 py-2.5 text-[14px] text-white outline-none placeholder:text-white/35 focus:border-yellow-300/60"
            />
            {err && <p className="text-[13px] text-red-400">{err}</p>}
            {daGui && !marks.length && (
              <p className="inline-flex items-center gap-1.5 text-[13px] text-green-400">
                <Check size={15} /> Đã gửi cho studio. Khi sửa xong, bạn sẽ thấy ảnh trước/sau ngay tại đây.
              </p>
            )}
          </section>
        </div>
      </div>

      <div className="flex flex-none items-center justify-end gap-2 border-t border-white/10 px-4 py-3" style={{ paddingBottom: "max(12px, env(safe-area-inset-bottom))" }}>
        <button type="button" onClick={onClose} className="h-11 rounded-full px-5 text-[14px] font-semibold text-white/80">
          Đóng
        </button>
        <button
          type="button"
          onClick={gui}
          disabled={busy || marks.length === 0}
          className="inline-flex h-11 items-center gap-2 rounded-full bg-yellow-300 px-5 text-[14px] font-semibold text-neutral-900 disabled:opacity-40"
        >
          {busy ? <Loader2 size={16} className="animate-spin" /> : <Send size={16} />}
          Gửi yêu cầu sửa
        </button>
      </div>
    </div>,
    document.body
  );
}

function YeuCauDaGui({ y, slug, password, before }: { y: EditRequest; slug: string; password: string; before: string }) {
  const [suaTiep, setSuaTiep] = useState(false);
  const [them, setThem] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const tt = TRANG_THAI[y.status];
  const mau = { amber: "#facc15", blue: "#60a5fa", green: "#4ade80", gray: "#a3a3a3" }[tt.tone];

  async function quyet(action: "duyet" | "sua_tiep") {
    setBusy(true);
    setErr(null);
    try {
      const r = await fetch(`/api/album/${encodeURIComponent(slug)}/edit-requests`, {
        method: "PATCH",
        headers: dauKhach(password, true),
        body: JSON.stringify({ id: y.id, action, note: them, password: password || undefined }),
      });
      const d = (await r.json().catch(() => ({}))) as { yeuCau?: EditRequest; error?: string };
      if (!r.ok || !d.yeuCau) {
        setErr(loiCua(d.error));
        if (d.error === "da_doi" || d.error === "khong_duoc_phep") void nap(slug, password, true);
        return;
      }
      capNhat(slug, d.yeuCau);
      setSuaTiep(false);
      setThem("");
    } catch {
      setErr("Mất mạng — thử lại sau.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-3 rounded-2xl border border-white/10 bg-white/[.04] p-3.5">
      <div className="flex flex-wrap items-center gap-2">
        <span className="rounded-full px-2.5 py-0.5 text-[12px] font-semibold" style={{ background: `${mau}22`, color: mau }}>
          {tt.nhan}
        </span>
        <span className="text-[12px] text-white/45">
          {new Date(y.created_at).toLocaleDateString("vi-VN")} · {y.marks.length} chỗ khoanh
        </span>
      </div>
      {y.note && <p className="whitespace-pre-line text-[13.5px] text-white/85">{y.note}</p>}
      {y.studio_reply && (
        <p className="rounded-xl bg-white/5 px-3 py-2 text-[13px] text-white/80">
          <b className="text-white">Studio:</b> {y.studio_reply}
        </p>
      )}
      {(y.status === "da_sua" || y.status === "duyet") && y.after_drive_file_id ? (
        <BeforeAfter before={before} after={fullImageUrl(y.after_drive_file_id, 1200)} marks={y.marks} />
      ) : (
        <div className="relative inline-block max-w-[260px] overflow-hidden rounded-lg">
          { }
          <img src={before} alt="" className="block w-full opacity-80" onError={retryViaProxy} />
          <MarksOverlay marks={y.marks} />
          <MarkNumbers marks={y.marks} />
        </div>
      )}
      {y.status === "da_sua" && (
        <div className="flex flex-col gap-2">
          {suaTiep ? (
            <>
              <textarea
                value={them}
                onChange={(e) => setThem(e.target.value)}
                rows={2}
                maxLength={GHI_CHU_TOI_DA}
                placeholder="Cần sửa thêm gì? (ví dụ: sáng thêm một chút)"
                className="w-full rounded-xl border border-white/15 bg-white/5 px-3 py-2 text-[14px] text-white outline-none placeholder:text-white/35"
              />
              <div className="flex gap-2">
                <button type="button" disabled={busy} onClick={() => quyet("sua_tiep")} className="inline-flex h-10 items-center gap-1.5 rounded-full bg-white px-4 text-[13.5px] font-semibold text-neutral-900 disabled:opacity-50">
                  <Send size={14} /> Gửi lại cho studio
                </button>
                <button type="button" onClick={() => setSuaTiep(false)} className="h-10 rounded-full px-4 text-[13.5px] text-white/70">
                  Thôi
                </button>
              </div>
            </>
          ) : (
            <div className="flex flex-wrap gap-2">
              <button type="button" disabled={busy} onClick={() => quyet("duyet")} className="inline-flex h-10 items-center gap-1.5 rounded-full bg-green-400 px-4 text-[13.5px] font-semibold text-neutral-900 disabled:opacity-50">
                {busy ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />} Ưng rồi, duyệt
              </button>
              <button type="button" onClick={() => setSuaTiep(true)} className="h-10 rounded-full bg-white/10 px-4 text-[13.5px] font-semibold">
                Cần sửa tiếp
              </button>
            </div>
          )}
        </div>
      )}
      {err && <p className="text-[12.5px] text-red-400">{err}</p>}
    </div>
  );
}
