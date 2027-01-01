"use client";

import { useState, useRef, useEffect, useMemo } from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import { studioUrl } from "@/lib/hosts";
import {
  Plus,
  Image as ImageIcon,
  CheckSquare,
  ExternalLink,
  MoreHorizontal,
  Globe,
  Tag,
  Droplets,
  Filter,
  HeartOff,
  CheckCircle2,
} from "lucide-react";
import { useLang } from "@/lib/i18n";
import { thumbnailUrl } from "@/lib/drive";
import { createClient } from "@/lib/supabase/client";
import PlanUsage from "@/components/PlanUsage";
import type { PlanUsageData } from "@/lib/plan-usage";
import { Panel } from "@/components/studio/ui";
import StudioTrialButton from "@/components/StudioTrialButton";
// Cửa sổ lọc ảnh kéo theo cả chuỗi AI khuôn mặt (rất nặng) — chỉ tải khi studio
// thật sự bấm "Lọc ảnh", không nhét vào bundle đầu của thư viện album.
const FilterDialog = dynamic(() => import("@/components/FilterDialog"), { ssr: false });
import FaceSetupNotice from "@/components/FaceSetupNotice";
import { sortAlbums, pendingSelectionCount } from "@/lib/album-order";
import { isDeliveryPhase } from "@/lib/album-phase";
import { storageUntil } from "@/lib/storage-lifecycle";
import { useUiV2 } from "@/components/v2/UiV2Context";
import type { AlbumContract } from "@/lib/album-contracts";
import CoverImg from "@/components/CoverImg";

// Bản giao diện mới tách thành chunk riêng: ai đang dùng bản cũ không phải tải nó.
const AlbumListV2 = dynamic(() => import("./AlbumListV2"));

export interface AlbumRow {
  id: string;
  slug: string;
  title: string;
  cover_url: string | null;
  status: "draft" | "published";
  watermark_enabled: boolean;
  download_enabled: boolean;
  phase?: "selection" | "delivery" | null;
  /** Cờ CŨ của album giao khách — vẫn quyết định khi `phase` còn null. */
  is_gallery?: boolean | null;
  /** Ngày tạo — giao diện mới nhóm thư viện theo tháng. */
  created_at?: string | null;
  /** Lần gần nhất khách bấm "Đã chọn xong" trên trang album. null = chưa chốt. */
  selection_done_at?: string | null;
  // Đếm ảnh + 1 ảnh bìa dự phòng (thay vì kéo toàn bộ drive_file_id mọi ảnh).
  photoCount: number;
  coverFallback: string | null;
  selections: { count: number }[];
  // Ảnh khách đánh dấu "không thích" — studio cần xoá khỏi Drive gốc.
  dislikes?: { count: number }[];
  /** Số ảnh tối đa MỖI khách được chọn. null = không giới hạn. */
  selection_limit?: number | null;
  /** Hợp đồng của album (giao diện mới: tên khách, hạn giao). */
  contract?: AlbumContract | null;
}

type AlbumListProps = Parameters<typeof AlbumListV1>[0];

/** Giao diện mới có bản riêng (AlbumListV2) — đổi kiểu component, không rẽ nhánh giữa các hook. */
export default function AlbumList(props: AlbumListProps) {
  return useUiV2() ? <AlbumListV2 {...props} /> : <AlbumListV1 {...props} />;
}

function AlbumListV1({ albums, showTrial = false, trialUsed = false, canDelivery = true, canWatermark = true, canFaceSearch = true, studioHost = null, planUsage = null }: { albums: AlbumRow[]; showTrial?: boolean; trialUsed?: boolean; canDelivery?: boolean; canWatermark?: boolean; /** Gói có mở tìm ảnh theo khuôn mặt không (Photographer Plus & Studio). */ canFaceSearch?: boolean; /** Domain riêng của studio — link mở album phải mang tên miền đó. */ studioHost?: string | null; /** Số liệu gói máy chủ tính sẵn — có thì PlanUsage khỏi tự tải. */ planUsage?: PlanUsageData | null }) {
  return (
    <div className="page-in">
      <PlanUsage initial={planUsage} />

      {/* Migration chưa chạy là thứ HOÀN TOÀN VÔ HÌNH trong app này: bảng thiếu
          thì màn liên quan chỉ trống, hoặc tệ hơn là nói sai. Nói thẳng ra ngay
          chỗ studio nhìn đầu tiên. Không thiếu gì thì không hiện gì. */}
      <FaceSetupNotice />

      {/* ── Dòng mô tả + hành động ──────────────────────────────────────────
          Bản thiết kế không lặp lại tiêu đề màn ở đây (topbar đã có), chỉ một
          câu nói rõ màn này là gì rồi tới nút tạo album. */}
      <div className="mb-3.5 flex flex-wrap items-center gap-2.5">
        <p className="text-[13px]" style={{ color: "var(--tx2)" }}>
          Album chọn ảnh và album giao khách — đồng bộ thẳng từ Google Drive của studio.
        </p>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <Link href="/dashboard/studio/album-categories" className="flex flex-none items-center gap-1.5 rounded-[9px] px-3 py-2 text-[12.5px] font-semibold" style={{ border: "1px solid var(--bd)", background: "var(--sf)" }}>
            <Tag size={16} /> Loại album
          </Link>
          <Link href="/dashboard/site" className="flex flex-none items-center gap-1.5 rounded-[9px] px-3 py-2 text-[12.5px] font-semibold" style={{ border: "1px solid var(--bd)", background: "var(--sf)" }}>
            <Globe size={16} /> Website riêng
          </Link>
          <Link href="/dashboard/create" className="flex flex-none items-center gap-1.5 rounded-[9px] px-3.5 py-2 text-[12.5px] font-semibold" style={{ background: "var(--ac)", color: "#fff" }}>
            <Plus size={16} /> Tạo album chọn ảnh
          </Link>
          {canDelivery && (
            <Link href="/dashboard/create?phase=delivery" className="flex flex-none items-center gap-1.5 rounded-[9px] px-3.5 py-2 text-[12.5px] font-semibold" style={{ background: "var(--acS)", color: "var(--ac)" }}>
              <Plus size={16} /> Tạo album hoàn thiện
            </Link>
          )}
        </div>
      </div>

      {showTrial && (
        <Panel className="mb-3.5 flex flex-col gap-3 px-4 py-3.5 sm:flex-row sm:items-center" >
          <div className="min-w-0 flex-1">
            <p className="text-[13.5px] font-bold" style={{ color: "var(--ac)" }}>Trải nghiệm gói Studio miễn phí 1 ngày</p>
            <p className="mt-0.5 text-[11.5px]" style={{ color: "var(--tx2)" }}>Hợp đồng, lịch chụp, quản lý khách hàng và toàn bộ tính năng Studio trong 24 giờ.</p>
          </div>
          <div className="flex-none">
            <StudioTrialButton used={trialUsed} />
          </div>
        </Panel>
      )}

      {albums.length === 0 ? (
        <AlbumEmpty
          title="Chưa có album nào"
          hint="Tạo album đầu tiên để khách chọn ảnh ngay trên điện thoại — ảnh lấy thẳng từ thư mục Google Drive của studio."
          cta="Tạo album chọn ảnh"
          href="/dashboard/create"
        />
      ) : (
        <AlbumTabs albums={albums} canDelivery={canDelivery} canWatermark={canWatermark} canFaceSearch={canFaceSearch} studioHost={studioHost} />
      )}
    </div>
  );
}

/** Trạng thái trống có hướng dẫn (tính năng mới số 10 của bản thiết kế). */
function AlbumEmpty({ title, hint, cta, href }: { title: string; hint: string; cta: string; href: string }) {
  return (
    <Panel className="px-5 py-14 text-center">
      <span className="mx-auto flex h-[62px] w-[62px] items-center justify-center rounded-[16px]" style={{ background: "var(--acS)", color: "var(--ac)" }}>
        <ImageIcon size={30} />
      </span>
      <p className="mt-3.5 text-[15px] font-bold">{title}</p>
      <p className="mx-auto mt-1 max-w-[340px] text-[12.5px] leading-relaxed" style={{ color: "var(--tx3)", textWrap: "pretty" }}>{hint}</p>
      <Link href={href} className="mt-4 inline-flex items-center gap-1.5 rounded-[10px] px-4 py-2.5 text-[13px] font-bold" style={{ background: "var(--ac)", color: "#fff" }}>
        <Plus size={18} /> {cta}
      </Link>
    </Panel>
  );
}

// Tách thư viện thành 2 TAB theo giai đoạn: ALBUM CHỌN ẢNH (phase 'selection') và
// ALBUM GIAO KHÁCH (phase 'delivery') — cùng kiểu tab với trang Hợp đồng.
function AlbumTabs({ albums, canDelivery, canWatermark, canFaceSearch, studioHost }: { albums: AlbumRow[]; canDelivery: boolean; canWatermark: boolean; canFaceSearch: boolean; studioHost: string | null }) {
  // Giai đoạn studio vừa đổi ở menu ba chấm của thẻ: ghi đè lên dữ liệu server
  // để thẻ chuyển sang đúng tab NGAY, không phải tải lại trang.
  const [moved, setMoved] = useState<Record<string, { phase: "selection" | "delivery"; clearedDone: boolean }>>({});
  const [toast, setToast] = useState<{ title: string; phase: "selection" | "delivery" } | null>(null);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 4000);
    return () => clearTimeout(t);
  }, [toast]);
  // Lọc + sắp vài trăm album chỉ khi dữ liệu đổi — không phải mỗi lần bật tab
  // hay hiện/tắt toast.
  const { deliveryAlbums, selectionAlbums, allSorted, doneCount } = useMemo(() => {
    const live = albums.map((a) => {
      const m = moved[a.id];
      if (!m) return a;
      return { ...a, phase: m.phase, ...(m.clearedDone ? { selection_done_at: null } : {}) };
    });
    return {
      deliveryAlbums: sortAlbums(live.filter((a) => isDeliveryPhase(a))),
      selectionAlbums: sortAlbums(live.filter((a) => !isDeliveryPhase(a))),
      allSorted: sortAlbums(live),
      doneCount: pendingSelectionCount(live),
    };
  }, [albums, moved]);
  const [tab, setTab] = useState<"selection" | "delivery">("selection");
  const onPhaseChange = (a: AlbumRow, phase: "selection" | "delivery", clearedDone: boolean) => {
    setMoved((m) => ({ ...m, [a.id]: { phase, clearedDone: clearedDone || !!m[a.id]?.clearedDone } }));
    setToast({ title: a.title, phase });
  };

  const grid = (rows: AlbumRow[]) => (
    // 5 thẻ một hàng trên màn rộng: ba thẻ trải hết 1100px làm mỗi thẻ dài ngoẵng
    // và lệch tỉ lệ so với ảnh bìa. Bậc thang xuống 4 · 3 · 2 · 1 theo bề ngang.
    <div className="grid grid-cols-1 gap-3 min-[560px]:grid-cols-2 min-[820px]:grid-cols-3 min-[1060px]:grid-cols-4 min-[1320px]:grid-cols-5">
      {rows.map((a, i) => (
        <AlbumCard key={a.id} a={a} eager={i < EAGER_COVERS} canDelivery={canDelivery} canWatermark={canWatermark} canFaceSearch={canFaceSearch} studioHost={studioHost} onPhaseChange={onPhaseChange} />
      ))}
    </div>
  );

  // Gói không dùng giao khách và cũng chưa có album giao khách nào → giữ một lưới
  // gọn như trước, thêm tab rỗng chỉ làm rối.
  // Băng nhắc việc: thông báo đẩy lướt qua rồi trôi, còn dòng này ở lại cho tới
  // khi studio xử lý xong. Chỉ hiện khi thực sự có album đang chờ.
  const banner = doneCount > 0 ? (
    <div
      className="mb-3.5 flex flex-wrap items-center gap-2 rounded-[12px] px-[15px] py-[11px] text-[12.5px] font-semibold"
      style={{ background: "var(--gnS)", color: "var(--gn)", border: "1px solid var(--bd)" }}
    >
      <CheckCircle2 size={16} style={{ flex: "none" }} />
      {doneCount === 1 ? "1 album khách đã chọn xong" : `${doneCount} album khách đã chọn xong`} — đang chờ studio lọc ảnh.
      <span className="font-medium" style={{ color: "var(--tx2)" }}>Đã đưa lên đầu danh sách.</span>
    </div>
  ) : null;

  if (!canDelivery && deliveryAlbums.length === 0) return <>{banner}{grid(allSorted)}</>;

  const rows = tab === "delivery" ? deliveryAlbums : selectionAlbums;

  return (
    <div>
      {banner}
      <div
        role="tablist"
        aria-label="Nhóm album"
        className="mb-3.5 inline-flex flex-wrap gap-[3px] rounded-[11px] p-[3px]"
        style={{ background: "var(--sf2)", border: "1px solid var(--bd)" }}
      >
        {([
          ["selection", "Album chọn ảnh", selectionAlbums.length],
          ["delivery", "Album giao khách", deliveryAlbums.length],
        ] as const).map(([key, label, count]) => {
          const on = tab === key;
          return (
            <button
              key={key}
              role="tab"
              aria-selected={on}
              onClick={() => setTab(key)}
              className="flex items-center gap-1.5 whitespace-nowrap rounded-[8px] px-[13px] py-[6.5px] text-[12.5px] font-semibold"
              style={{
                color: on ? "var(--ac)" : "var(--tx2)",
                background: on ? "var(--sf)" : "transparent",
                boxShadow: on ? "0 1px 3px rgba(0,0,0,.10)" : "none",
              }}
            >
              {label}
              <span className="text-[11px] font-bold opacity-75">{count}</span>
            </button>
          );
        })}
      </div>

      {toast && (
        <div
          role="status"
          className="fixed bottom-5 left-1/2 z-50 flex max-w-[92vw] -translate-x-1/2 items-center gap-3 rounded-[12px] px-4 py-2.5 text-[12.5px] font-semibold"
          style={{ background: "var(--tx)", color: "var(--sf)", boxShadow: "0 12px 34px rgba(20,15,25,.28)" }}
        >
          <span className="min-w-0 truncate">
            Đã chuyển “{toast.title}” sang {toast.phase === "delivery" ? "Album giao khách" : "Album chọn ảnh"}
          </span>
          {tab !== toast.phase && (
            <button type="button" onClick={() => { setTab(toast.phase); setToast(null); }} className="flex-none underline">
              Xem
            </button>
          )}
        </div>
      )}

      {rows.length === 0 ? (
        <AlbumEmpty
          title={tab === "delivery" ? "Chưa có album giao khách nào" : "Chưa có album chọn ảnh nào"}
          hint={tab === "delivery"
            ? "Chuyển một album sang giai đoạn Giao khách, hoặc tạo album hoàn thiện để gửi ảnh đã chỉnh cho khách."
            : "Tất cả album đang ở nhóm Giao khách — tạo album chọn ảnh mới khi có buổi chụp xong."}
          cta={tab === "delivery" ? "Tạo album hoàn thiện" : "Tạo album chọn ảnh"}
          href={tab === "delivery" ? "/dashboard/create?phase=delivery" : "/dashboard/create"}
        />
      ) : (
        grid(rows)
      )}
    </div>
  );
}

/**
 * Thẻ album của bản thiết kế: ảnh bìa 104px có pill giai đoạn, tên album, dòng
 * phụ (ảnh · đã chọn), thanh tiến độ chọn ảnh, rồi chân thẻ ghi trạng thái
 * watermark / xuất bản và nút ba chấm mở bảng bật-tắt nhanh.
 */
/**
 * Số thẻ đầu lưới tải bìa NGAY (eager + fetchPriority cao): đúng hàng đầu ở màn
 * rộng nhất (5 cột). Phần còn lại vẫn lazy như cũ.
 */
const EAGER_COVERS = 5;

function AlbumCard({ a, eager = false, canDelivery = true, canWatermark = true, canFaceSearch = true, studioHost = null, onPhaseChange }: { a: AlbumRow; /** Thẻ nằm hàng đầu — tải bìa ngay, ưu tiên cao. */ eager?: boolean; canDelivery?: boolean; canWatermark?: boolean; canFaceSearch?: boolean; studioHost?: string | null; /** Báo lên lưới để thẻ sang đúng tab (Album chọn ảnh ⟷ Album giao khách). */ onPhaseChange?: (a: AlbumRow, phase: "selection" | "delivery", clearedDone: boolean) => void }) {
  const { t } = useLang();
  const supabase = createClient();
  const [menu, setMenu] = useState(false);
  const [status, setStatus] = useState(a.status);
  const [watermark, setWatermark] = useState(a.watermark_enabled);
  const [download, setDownload] = useState(a.download_enabled);
  // Đọc giai đoạn CÙNG luật với trang khách: album đời đầu chỉ có cờ is_gallery
  // (phase null) mà hiện nhãn "Chọn ảnh" thì studio thấy một đằng, khách thấy
  // một nẻo — đúng cái bẫy đã gây lệch trước đây.
  const [phase, setPhase] = useState<"selection" | "delivery">(isDeliveryPhase(a) ? "delivery" : "selection");
  const [doneAt, setDoneAt] = useState<string | null>(a.selection_done_at ?? null);
  const [filterOpen, setFilterOpen] = useState(false);
  /** Số người đã gom cho album này. null = chưa đọc xong. */
  const [faceCount, setFaceCount] = useState<number | null>(null);
  // Chỉ đọc KHI MỞ MENU, không đọc cho cả trang: thư viện có thể vài trăm album,
  // và con số này chỉ cần đúng lúc studio đang nhìn vào một album cụ thể.
  useEffect(() => {
    if (!menu || faceCount !== null || !canFaceSearch) return;
    let alive = true;
    void supabase
      .from("album_people")
      .select("id", { count: "exact", head: true })
      .eq("album_id", a.id)
      .then(({ count, error }) => {
        // Thiếu BẢNG khác hẳn "chưa gom": nói nhầm là đẩy studio đi quét một thứ
        // không thể lưu được. Báo -1 để dòng chữ nói đúng việc phải làm.
        if (!alive) return;
        if (error) setFaceCount(/does not exist|schema cache|relation/i.test(error.message) ? -1 : 0);
        else setFaceCount(count ?? 0);
      });
    return () => {
      alive = false;
    };
  }, [menu, faceCount, supabase, a.id, canFaceSearch]);
  const cardRef = useRef<HTMLDivElement>(null);

  // Đóng menu bật/tắt nhanh khi nhấp RA NGOÀI card (card khác hoặc vùng trang) —
  // backdrop trong card chỉ chặn nhấp trong chính card này.
  useEffect(() => {
    if (!menu) return;
    function onDown(e: PointerEvent) {
      if (cardRef.current && !cardRef.current.contains(e.target as Node)) setMenu(false);
    }
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [menu]);

  // Bìa dự phòng lấy cỡ 480: thẻ rộng nhất của lưới chỉ ~270px CSS (≈540px ở
  // màn 2x) — kéo bản 800 là phí băng thông cho cả trăm thẻ.
  const cover = a.cover_url || (a.coverFallback ? thumbnailUrl(a.coverFallback, 480) : null);
  const picked = a.selections?.[0]?.count ?? 0;
  const photos = a.photoCount ?? 0;
  const pct = photos > 0 ? Math.min(100, Math.round((picked / photos) * 100)) : 0;
  const dislikes = a.dislikes?.[0]?.count ?? 0;
  // Khách đã bấm "Đã chọn xong" ⇒ tới lượt studio. Chỉ coi là chốt khi album có
  // ảnh: một album rỗng mang mốc chốt là dữ liệu cũ còn sót, không phải việc.
  const done = !!doneAt && photos > 0;

  async function patch(fields: Record<string, unknown>) {
    await supabase.from("albums").update(fields).eq("id", a.id);
  }

  const [phaseBusy, setPhaseBusy] = useState(false);
  const [phaseErr, setPhaseErr] = useState<string | null>(null);
  /**
   * Đổi giai đoạn album ngay từ thư viện — cùng luật với nút trong trang chỉnh
   * sửa đầy đủ (AlbumEditor.switchPhase):
   *   • Lần ĐẦU sang Giao khách đặt `delivered_at` + `storage_until` (mốc đếm
   *     hạn lưu trữ ảnh gốc); chuyển tới lui không đẩy hạn ra xa thêm.
   *   • Sang Giao khách = đã lọc xong đợt chọn → gỡ luôn mốc "khách đã chọn xong".
   *   • Gói không có giao khách vẫn được đưa album VỀ Chọn ảnh (gỡ album kẹt).
   */
  async function switchPhase(next: "selection" | "delivery") {
    if (next === phase || phaseBusy) return;
    if (next === "delivery" && !canDelivery) return;
    setPhaseBusy(true);
    setPhaseErr(null);
    const fields: Record<string, unknown> = { phase: next };
    const clearDone = next === "delivery" && !!doneAt;
    if (clearDone) fields.selection_done_at = null;
    if (next === "delivery") {
      // Hai cột này đến từ migration vòng đời lưu trữ — DB chưa chạy thì bỏ qua,
      // việc đổi giai đoạn vẫn phải chạy được.
      const { data: cur } = await supabase.from("albums").select("delivered_at").eq("id", a.id).maybeSingle();
      if (cur && !(cur as { delivered_at?: string | null }).delivered_at) {
        const { data: { user } } = await supabase.auth.getUser();
        const { data: prof } = user
          ? await supabase.from("profiles").select("storage_months").eq("id", user.id).maybeSingle()
          : { data: null };
        const now = new Date();
        fields.delivered_at = now.toISOString();
        fields.storage_until = storageUntil(now, (prof as { storage_months?: number } | null)?.storage_months ?? 6);
      }
    }
    const { error } = await supabase.from("albums").update(fields).eq("id", a.id);
    setPhaseBusy(false);
    if (error) {
      setPhaseErr(error.message);
      return;
    }
    setPhase(next);
    if (clearDone) setDoneAt(null);
    setMenu(false);
    onPhaseChange?.(a, next, clearDone);
  }

  return (
    <div
      ref={cardRef}
      className="relative overflow-hidden rounded-[14px]"
      style={{ background: "var(--sf)", border: "1px solid var(--bd)" }}
    >
      {/* Ảnh bìa theo tỉ lệ 4:3 — thẻ hẹp hơn nên bìa cao hơn con số 104px cứng
          của bản thiết kế, giữ đúng tỉ lệ ở mọi bậc lưới. */}
      <Link href={`/dashboard/albums/${a.id}`} className="relative block aspect-[4/3]" style={{ background: "var(--sf2)" }}>
        {cover ? (
          <CoverImg src={cover} alt={a.title} loading={eager ? "eager" : "lazy"} fetchPriority={eager ? "high" : "auto"} decoding="async" className="h-full w-full object-cover" />
        ) : (
          <span className="flex h-full items-center justify-center" style={{ color: "var(--tx3)" }}>
            <ImageIcon size={26} />
          </span>
        )}
        {done && (
          <span
            className="absolute right-2.5 top-2.5 flex items-center gap-1 rounded-[20px] px-[9px] py-[3px] text-[10.5px] font-bold"
            style={{ background: "var(--gn)", color: "#fff" }}
          >
            <CheckCircle2 size={12} /> Đã chọn xong
          </span>
        )}
        {canDelivery && (
          <span
            className="absolute left-2.5 top-2.5 rounded-[20px] px-[9px] py-[3px] text-[10.5px] font-bold"
            style={phase === "delivery"
              ? { background: "var(--gnS)", color: "var(--gn)" }
              : { background: "var(--acS)", color: "var(--ac)" }}
          >
            {phase === "delivery" ? "Giao khách" : "Chọn ảnh"}
          </span>
        )}
      </Link>

      <div className="px-[15px] pb-[15px] pt-[13px]">
        <p className="text-[13.5px] font-bold leading-snug" style={{ textWrap: "pretty" }}>{a.title}</p>
        <p className="mt-0.5 truncate text-[11.5px]" style={{ color: "var(--tx3)" }}>
          {photos} ảnh · {picked} lượt chọn
          {/* Có ảnh khách không thích ⇒ nhắc ngay ở thẻ album (bấm vào trang
              Lựa chọn khách để xoá trên Drive gốc). */}
          {dislikes > 0 && (
            <span className="ml-1.5 inline-flex items-center gap-1 font-semibold" style={{ color: "var(--danger)" }}>
              <HeartOff size={12} /> {dislikes} không thích
            </span>
          )}
        </p>

        <div className="mb-[5px] mt-2.5 h-[5px] overflow-hidden rounded-[4px]" style={{ background: "var(--bd2)" }}>
          <div className="h-full rounded-[4px]" style={{ width: `${pct}%`, background: "var(--ac)" }} />
        </div>
        <p className="text-[11.5px] font-semibold" style={{ color: done ? "var(--gn)" : "var(--tx2)" }}>
          {photos === 0
            ? "Chưa nạp ảnh vào album"
            : done
              // Nói rõ VIỆC TIẾP THEO, không chỉ nói con số: đây là album duy
              // nhất trong thư viện đang chờ studio động tay.
              ? `Khách đã chốt ${picked}/${photos} ảnh · chờ lọc`
              : picked === 0
                ? "Khách chưa chọn ảnh nào"
                : `Khách đã chọn ${picked}/${photos} ảnh`}
        </p>

        <div className="mt-[11px] flex items-center gap-2 pt-2.5" style={{ borderTop: "1px solid var(--bd2)" }}>
          <span className="flex items-center gap-1 text-[11px] font-semibold" style={{ color: watermark ? "var(--ac)" : "var(--tx3)" }}>
            <Droplets size={13} /> {watermark ? "Có watermark" : "Không watermark"}
          </span>
          <span className="ml-auto text-[11px] font-semibold" style={{ color: status === "published" ? "var(--gn)" : "var(--tx3)" }}>
            {status === "published" ? "Đã xuất bản" : "Nháp"}
          </span>
          <Link
            href={studioUrl(studioHost, `/a/${a.slug}`)}
            target="_blank"
            rel="noopener noreferrer"
            aria-label="Mở trang album (tab mới)"
            title="Mở trang album"
            className="flex h-[26px] w-[26px] flex-none items-center justify-center rounded-[7px]"
            style={{ color: "var(--tx3)" }}
          >
            <ExternalLink size={15} />
          </Link>
          <button
            onClick={() => setMenu((v) => !v)}
            aria-label="Bật/tắt nhanh"
            title="Bật/tắt nhanh"
            className="flex h-[26px] w-[26px] flex-none items-center justify-center rounded-[7px]"
            style={{ color: "var(--tx3)" }}
          >
            <MoreHorizontal size={17} />
          </button>
        </div>

        <Link
          href={`/dashboard/albums/${a.id}/selections`}
          className="mt-2.5 flex w-full items-center justify-center gap-1.5 rounded-[10px] py-2.5 text-[12.5px] font-bold"
          style={{ background: "var(--acS)", color: "var(--ac)" }}
        >
          <CheckSquare size={14} /> {t("customerSelections")}
        </Link>
      </div>

      {/* Bảng bật/tắt nhanh */}
      {menu && (
        <>
          {/* Backdrop: chạm/nhấp ra ngoài để đóng popover. */}
          <button
            type="button"
            aria-label="Đóng bảng cài đặt nhanh"
            onClick={() => setMenu(false)}
            className="absolute inset-0 z-10 cursor-default"
          />
          <div className="absolute inset-x-3 bottom-3 z-20 rounded-[12px] p-3" style={{ background: "var(--sf)", border: "1px solid var(--bd)", boxShadow: "0 12px 34px rgba(20,15,25,.22)" }}>
            {/* Album ở lại giai đoạn "Chọn ảnh" sau khi lọc xong thì không có
                tín hiệu nào gỡ mốc chờ — nên phải có nút gỡ tay, nếu không cái
                nhãn xanh dính vĩnh viễn và thư viện mất luôn tác dụng xếp việc. */}
            {done && (
              <button
                type="button"
                onClick={() => { setDoneAt(null); setMenu(false); patch({ selection_done_at: null }); }}
                className="mb-2 flex w-full items-center justify-center gap-1.5 rounded-[10px] py-2 text-[12px] font-bold"
                style={{ background: "var(--gnS)", color: "var(--gn)" }}
              >
                <CheckCircle2 size={14} /> Đã lọc xong — bỏ đánh dấu
              </button>
            )}
            {/* Chuyển giai đoạn ngay tại thư viện, không phải mở trang chỉnh sửa.
                Gói không có giao khách vẫn thấy nút để đưa album VỀ Chọn ảnh. */}
            <p className="mb-1.5 text-[11px] font-semibold" style={{ color: "var(--tx3)" }}>Giai đoạn album</p>
            <div role="radiogroup" aria-label="Giai đoạn album" className="mb-2 grid grid-cols-2 gap-[3px] rounded-[10px] p-[3px]" style={{ background: "var(--sf2)", border: "1px solid var(--bd)" }}>
              {([
                ["selection", "Chọn ảnh"],
                ["delivery", "Giao khách"],
              ] as const).map(([key, label]) => {
                const on = phase === key;
                const locked = key === "delivery" && !canDelivery && !on;
                return (
                  <button
                    key={key}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    disabled={phaseBusy || locked}
                    title={locked ? "Gói hiện tại chưa có album giao khách" : undefined}
                    onClick={() => switchPhase(key)}
                    className="rounded-[8px] py-[7px] text-[12px] font-bold disabled:opacity-50"
                    style={on
                      ? { background: "var(--sf)", color: key === "delivery" ? "var(--gn)" : "var(--ac)", boxShadow: "0 1px 3px rgba(0,0,0,.10)" }
                      : { background: "transparent", color: "var(--tx2)" }}
                  >
                    {phaseBusy && !on ? "Đang chuyển…" : label}
                  </button>
                );
              })}
            </div>
            {phaseErr && (
              <p className="mb-1.5 text-[11.5px]" style={{ color: "var(--danger)" }}>Không đổi được giai đoạn: {phaseErr}</p>
            )}
            <Toggle label="Đã xuất bản" on={status === "published"} onChange={(v) => { setStatus(v ? "published" : "draft"); patch({ status: v ? "published" : "draft" }); }} />
            {/* Watermark: chỉ Photographer Plus & Studio — ảnh có watermark buộc phải
                đi qua proxy khi khách tải, ảnh thường tải thẳng từ Drive. */}
            {canWatermark && (
              <Toggle label="Watermark" on={watermark} onChange={(v) => { setWatermark(v); patch({ watermark_enabled: v }); }} />
            )}
            <Toggle label="Cho tải xuống" on={download} onChange={(v) => { setDownload(v); patch({ download_enabled: v }); }} />
            {/* Mở POPUP công cụ lọc ảnh ngay trong quản lý album. Popup render Ở
                NGOÀI khối menu này: nhấp vào popup nằm ngoài card nên menu tự
                đóng, nếu popup nằm trong menu thì nó bị gỡ theo. */}
            {/* KHÔNG còn chặn theo giai đoạn. Trước đây nút này ẩn với album đã
                giao khách vì "giao rồi thì hết cần lọc" — đúng với việc lọc ảnh,
                nhưng chính cửa sổ này cũng là nơi GOM KHUÔN MẶT cho khách tự
                tìm, mà việc đó có ích cho album giao khách hơn cả. Ẩn nút đi là
                cắt sạch đường vào, và studio không có cách nào biết vì sao. */}
            <button
              type="button"
              onClick={() => setFilterOpen(true)}
              className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-[9px] py-2 text-[12px] font-semibold"
              style={{ border: "1px solid var(--bd)" }}
            >
              <Filter size={13} /> Lọc ảnh · gom khuôn mặt
            </button>
            {/* Trạng thái GOM KHUÔN MẶT của chính album này.
                Có nó thì studio nhìn một cái là biết đang đứng ở đâu: chưa gom,
                hay đã gom mà chưa hiện ra cho khách. Không có nó thì "khách
                không thấy tìm theo khuôn mặt" là một câu không ai trả lời được
                mà không mở DB ra xem. */}
            {/* Gói không có tính năng thì phải NÓI RA ở đúng dòng này. Bỏ trống
                hay để nguyên "chưa gom" là tái lập đúng câu hỏi mà dòng chữ này
                được dựng để dẹp: studio đi quét, đi chạy SQL, đi chờ cron, mà
                nguyên nhân thật nằm ở gói và không chỗ nào nói. */}
            <p className="mt-1.5 text-center text-[11.5px]" style={{ color: "var(--tx3)" }}>
              {!canFaceSearch
                ? "Khuôn mặt: gói Photographer Plus / Studio mới có"
                : faceCount === null
                  ? "Khuôn mặt: đang xem…"
                  : faceCount === -1
                    ? "Khuôn mặt: chưa bật — cần chạy supabase/cap-nhat.sql"
                    : faceCount === 0
                      ? "Khuôn mặt: chưa gom — khách chưa tìm được theo mặt"
                      : `Khuôn mặt: đã gom ${faceCount} người`}
            </p>
            <div className="mt-2 flex gap-2">
              <Link href={`/dashboard/albums/${a.id}`} className="flex-1 rounded-[9px] py-2 text-center text-[12px] font-semibold" style={{ border: "1px solid var(--bd)" }}>
                Chỉnh sửa đầy đủ
              </Link>
              <button onClick={() => setMenu(false)} className="rounded-[9px] px-3 py-2 text-[12px] font-semibold" style={{ border: "1px solid var(--bd)" }}>
                Đóng
              </button>
            </div>
          </div>
        </>
      )}

      {filterOpen && (
        <FilterDialog albumId={a.id} albumTitle={a.title} onClose={() => setFilterOpen(false)} />
      )}
    </div>
  );
}

function Toggle({ label, on, onChange }: { label: string; on: boolean; onChange: (v: boolean) => void }) {
  return (
    <button onClick={() => onChange(!on)} role="switch" aria-checked={on} className="flex w-full items-center justify-between gap-3 py-1.5 text-[12.5px] font-medium">
      <span className="min-w-0 text-left">{label}</span>
      <span className="relative h-[22px] w-[40px] flex-none rounded-full transition-all" style={on ? { background: "var(--ac)" } : { background: "var(--sf2)", border: "1px solid var(--bd)" }}>
        <span className="absolute top-[3px] h-4 w-4 rounded-full transition-all" style={on ? { left: "20px", background: "#fff" } : { left: "3px", background: "var(--tx3)" }} />
      </span>
    </button>
  );
}
