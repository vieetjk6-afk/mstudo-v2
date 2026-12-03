"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { Hash, Lock, Pause, Play, RotateCcw } from "lucide-react";
import { Badge, Progress, Section, btn } from "@/components/v2/kit";
import type { PatchChu, TienDoChu } from "@/lib/photo-text-browser";

/* ═══════════════════════════════════════════════════════════════════════════
   THẺ "TÌM THEO SỐ BIB / CHỮ" — tab Giao khách của album (giao diện mới).

   Cho album SỰ KIỆN (giải chạy, hội thao, hội nghị): studio bấm quét, máy này
   đọc chữ trên từng ảnh (@/lib/photo-text-browser), khách gõ số áo là ra ảnh.
   KHÔNG tự chạy — album cưới chẳng có gì để đọc, quét là phí máy. Mã nạp OCR
   (~7 MB) chỉ tải khi bấm.
   ═══════════════════════════════════════════════════════════════════════════ */

type Phase = "tai" | "san" | "nap" | "quet" | "xong" | "khoa-goi" | "thieu-bang";

const LOI: Record<string, string> = {
  mang_loi: "Liên tục không tải được ảnh — kiểm tra mạng rồi bấm quét tiếp.",
  rate_limited: "Máy chủ đang bận, thử lại sau ít phút.",
  Unauthorized: "Phiên đăng nhập đã hết — tải lại trang.",
};

export default function TextScanCardV2({ albumId }: { albumId: string }) {
  const [phase, setPhase] = useState<Phase>("tai");
  const [td, setTd] = useState<TienDoChu | null>(null);
  const [napPct, setNapPct] = useState(0);
  const [loi, setLoi] = useState<string | null>(null);
  const [xacNhanXoa, setXacNhanXoa] = useState(false);
  const ctrl = useRef<AbortController | null>(null);

  const docLoi = useCallback((e: unknown) => {
    const m = e instanceof Error ? e.message : String(e);
    if (m === "goi_khong_co_tinh_nang") return setPhase("khoa-goi");
    if (m === "thieu_bang") return setPhase("thieu-bang");
    setLoi(LOI[m] ?? `Có lỗi: ${m}`);
    setPhase("san");
  }, []);

  useEffect(() => {
    let huy = false;
    import("@/lib/photo-text-browser")
      .then((m) => m.taiViecChu(albumId))
      .then((v) => {
        if (huy) return;
        setTd({ tong: v.tong, daQuet: v.daQuet, coChu: v.coChu });
        setPhase("san");
      })
      .catch((e) => !huy && docLoi(e));
    return () => {
      huy = true;
      ctrl.current?.abort();
    };
  }, [albumId, docLoi]);

  async function batDau() {
    setLoi(null);
    const c = new AbortController();
    ctrl.current = c;
    try {
      const m = await import("@/lib/photo-text-browser");
      const onPatch = (p: PatchChu) => {
        if (p.tienDo) setTd(p.tienDo);
        if (p.napPct !== undefined) setNapPct(p.napPct);
        if (p.phase) setPhase(p.phase);
      };
      await m.quetChuAlbum(albumId, onPatch, c.signal);
      setPhase(c.signal.aborted ? "san" : "xong");
    } catch (e) {
      docLoi(e);
    } finally {
      ctrl.current = null;
    }
  }

  async function xoaLai() {
    setXacNhanXoa(false);
    setLoi(null);
    try {
      const m = await import("@/lib/photo-text-browser");
      await m.xoaChuAlbum(albumId);
      setTd((t) => (t ? { ...t, daQuet: 0, coChu: 0 } : t));
      setPhase("san");
    } catch (e) {
      docLoi(e);
    }
  }

  const dangChay = phase === "nap" || phase === "quet";
  const conLai = td ? Math.max(0, td.tong - td.daQuet) : 0;
  const xong = !!td && td.tong > 0 && conLai === 0;
  const pct = td && td.tong > 0 ? Math.round((td.daQuet / td.tong) * 100) : 0;
  const badge =
    phase === "tai" || phase === "khoa-goi" || phase === "thieu-bang" || !td ? null : dangChay ? (
      <Badge tone="blue" dot>Đang đọc chữ</Badge>
    ) : xong ? (
      <Badge tone="green" dot>Khách đã tìm được</Badge>
    ) : td.daQuet > 0 ? (
      <Badge tone="amber" dot>Quét dở</Badge>
    ) : (
      <Badge tone="gray" dot>Chưa bật</Badge>
    );

  return (
    <Section
      icon={Hash}
      title="Tìm theo số BIB / chữ trên ảnh"
      desc="Cho album sự kiện (giải chạy, hội thao…): máy này đọc số áo và chữ trên từng ảnh, khách gõ “1234” là ra ảnh của mình. Chỉ chạy khi bạn bấm, không tốn máy chủ."
      actions={badge}
    >
      {phase === "tai" ? (
        <p className="text-[13px]" style={{ color: "var(--tx3)" }}>Đang đọc tiến độ…</p>
      ) : phase === "khoa-goi" ? (
        <div className="flex flex-wrap items-center gap-3">
          <p className="min-w-0 flex-1 text-[13px]" style={{ color: "var(--tx3)" }}>Có ở gói Photographer Plus và Studio.</p>
          <Link href="/dashboard/upgrade" className={btn("secondary", "sm")}>
            <Lock size={14} /> Nâng gói
          </Link>
        </div>
      ) : phase === "thieu-bang" ? (
        <p className="text-[13px] font-medium" style={{ color: "var(--am)" }}>
          Cần cập nhật cơ sở dữ liệu: mở /api/setup-sql/cap-nhat (đăng nhập tài khoản chủ studio), chép toàn bộ rồi chạy trong Supabase SQL Editor.
        </p>
      ) : (
        <div className="flex flex-col gap-3">
          {td && td.daQuet > 0 ? (
            <div className="flex flex-col gap-1.5">
              <div className="flex flex-wrap items-baseline justify-between gap-x-3 text-[13px]">
                <span className="font-semibold" data-testid="text-scan-progress">
                  Đã đọc {td.daQuet.toLocaleString("vi-VN")} / {td.tong.toLocaleString("vi-VN")} ảnh
                </span>
                <span style={{ color: "var(--tx2)" }}>{td.coChu.toLocaleString("vi-VN")} ảnh có số / chữ</span>
              </div>
              <Progress value={pct} tone={xong ? "green" : "brand"} />
            </div>
          ) : null}

          {phase === "nap" ? (
            <p className="text-[12.5px]" style={{ color: "var(--tx2)" }}>Đang tải bộ đọc chữ về máy (khoảng 7 MB, chỉ lần đầu)… {napPct}%</p>
          ) : null}

          {dangChay ? (
            <p className="rounded-[10px] px-3 py-2 text-[12.5px] font-medium" style={{ background: "var(--amS)", color: "var(--am)" }}>
              Giữ tab này mở cho tới khi xong. Đóng tab thì dừng lại — phần đã đọc vẫn được giữ, lần sau bấm quét tiếp.
            </p>
          ) : null}

          {loi ? <p className="text-[12.5px] font-medium" style={{ color: "var(--rd)" }}>{loi}</p> : null}

          <div className="flex flex-wrap items-center gap-2.5">
            {dangChay ? (
              <button type="button" onClick={() => ctrl.current?.abort()} className={btn("secondary", "sm")}>
                <Pause size={14} /> Tạm dừng
              </button>
            ) : td && td.tong === 0 ? (
              <p className="text-[13px]" style={{ color: "var(--tx3)" }}>Album chưa có ảnh nào.</p>
            ) : xong ? (
              <p className="text-[12.5px]" style={{ color: "var(--tx3)" }}>Thêm ảnh mới thì bấm lại ở đây để đọc phần mới.</p>
            ) : (
              <button type="button" onClick={batDau} className={btn("primary", "sm")}>
                <Play size={14} /> {td && td.daQuet > 0 ? "Đọc tiếp trên máy này" : "Quét số BIB / chữ trên máy này"}
              </button>
            )}
            {!dangChay && !xong && td && conLai > 0 ? (
              <span className="text-[12px]" style={{ color: "var(--tx3)" }}>
                Khoảng {Math.max(1, Math.round((conLai * 1.2) / 60))} phút cho {conLai.toLocaleString("vi-VN")} ảnh, tuỳ máy.
              </span>
            ) : null}
            {!dangChay && td && td.daQuet > 0 ? (
              xacNhanXoa ? (
                <span className="inline-flex items-center gap-2 text-[12.5px]">
                  Xoá kết quả và đọc lại từ đầu?
                  <button type="button" onClick={xoaLai} className={btn("danger", "sm")}>Xoá</button>
                  <button type="button" onClick={() => setXacNhanXoa(false)} className={btn("secondary", "sm")}>Thôi</button>
                </span>
              ) : (
                <button type="button" onClick={() => setXacNhanXoa(true)} className={btn("ghost", "sm")}>
                  <RotateCcw size={14} /> Đọc lại từ đầu
                </button>
              )
            ) : null}
          </div>

          <p className="text-[12px]" style={{ color: "var(--tx3)" }}>
            Đọc tốt số in to, rõ trên áo và băng rôn. Số bị che, nhăn hoặc chụp nghiêng có thể bị sót — khách vẫn còn tìm theo khuôn mặt.
          </p>
        </div>
      )}
    </Section>
  );
}
