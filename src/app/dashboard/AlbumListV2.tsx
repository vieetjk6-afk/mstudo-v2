"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import {
  Plus, Image as ImageIcon, ExternalLink, Globe, Tag, Filter, HeartOff, CheckCircle2,
  Images, Clock, MousePointerClick, Settings2, Pencil, ListChecks, ChevronDown, Camera, Send, CalendarClock, Copy, FileText,
} from "lucide-react";
import { studioUrl } from "@/lib/hosts";
import { thumbnailUrl } from "@/lib/drive";
import { createClient } from "@/lib/supabase/client";
import PlanUsage from "@/components/PlanUsage";
import type { PlanUsageData } from "@/lib/plan-usage";
import StudioTrialButton from "@/components/StudioTrialButton";
import FaceSetupNotice from "@/components/FaceSetupNotice";
import { sortAlbums } from "@/lib/album-order";
import { albumStage, type AlbumStage } from "@/lib/album-stage";
import { matchesQuery } from "@/lib/contract-filter";
import { DUE_SOON_DAYS, dueInfo, type DueInfo } from "@/lib/delivery-due";
import { storageUntil } from "@/lib/storage-lifecycle";
import {
  Badge, Callout, Empty, GroupLabel, PageHead, Stat, StatGrid, Stack, Toolbar, btn, iconBtn, inputCls,
} from "@/components/v2/kit";
import { Drawer, Menu, SearchInput, Segmented, Switch } from "@/components/v2/kit-client";
import type { AlbumRow } from "./AlbumList";
import { fmtDate, todayVN } from "@/lib/date";
import CoverImg from "@/components/CoverImg";

const FilterDialog = dynamic(() => import("@/components/FilterDialog"), { ssr: false });

/* ═══════════════════════════════════════════════════════════════════════════
   THƯ VIỆN ALBUM — giao diện mới. Cùng dữ liệu, cùng thao tác với AlbumList
   (bản cũ); khác ở cách sắp xếp:
     • 4 số liệu đầu trang, bấm vào là lọc ngay: tổng · cần lọc ảnh · đang chờ
       khách · trễ hạn giao (studio chưa dùng hợp đồng thì là tổng ảnh đã chọn).
     • Một thanh lọc: tìm theo tên album / khách / SĐT / mã hợp đồng · tháng tạo ·
       khâu (có số đếm, mỗi album thuộc đúng một khâu — @/lib/album-stage).
     • Album khách đã chốt nổi lên nhóm "Cần lọc ảnh"; còn lại nhóm theo tháng.
     • Thẻ: MỘT nút chính theo việc tiếp theo, còn lại vào menu ⋯. Điện thoại thì
       thẻ nằm ngang (bìa nhỏ bên trái) để một màn thấy được nhiều album.
   ═══════════════════════════════════════════════════════════════════════════ */

type Props = {
  albums: AlbumRow[];
  showTrial?: boolean;
  trialUsed?: boolean;
  canDelivery?: boolean;
  canWatermark?: boolean;
  canFaceSearch?: boolean;
  studioHost?: string | null;
  planUsage?: PlanUsageData | null;
};

type Phase = "selection" | "delivery";
type Live = AlbumRow & { _phase: Phase; _done: boolean; _stage: AlbumStage; _due: DueInfo | null };
type View = "all" | "late" | AlbumStage;

const VIEWS: [View, string][] = [
  ["all", "Tất cả"],
  ["late", "Trễ giao"],
  ["done", "Cần lọc ảnh"],
  ["waiting", "Chờ khách"],
  ["delivery", "Giao khách"],
  ["empty", "Chưa có ảnh"],
  ["draft", "Nháp"],
];

const inView = (a: Live, v: View) => v === "all" || (v === "late" ? (a._due?.days ?? 0) < 0 : a._stage === v);

/** "2026-11" theo giờ VN — cắt chuỗi UTC thì album tạo 0h–7h sáng ngày 1 rơi sang tháng trước. */
function monthKey(iso?: string | null) {
  const d = fmtDate(iso); // dd/mm/yyyy theo giờ VN
  return d ? `${d.slice(6)}-${d.slice(3, 5)}` : "";
}
function monthLabel(key: string) {
  if (!key) return "Không rõ ngày";
  const [y, m] = key.split("-");
  return `Tháng ${Number(m)}/${y}`;
}
function fmtDay(iso?: string | null) {
  return fmtDate(iso); // giờ VN cố định, như nhau ở SSR lẫn trình duyệt
}

export default function AlbumListV2({
  albums,
  showTrial = false,
  trialUsed = false,
  canDelivery = true,
  canWatermark = true,
  canFaceSearch = true,
  studioHost = null,
  planUsage = null,
}: Props) {
  // Thay đổi ngay tại thư viện (đổi giai đoạn, bỏ đánh dấu đã chốt) ghi đè lên
  // dữ liệu server để thẻ chuyển nhóm NGAY, không phải tải lại trang.
  const [patches, setPatches] = useState<Record<string, Partial<AlbumRow>>>({});
  const [q, setQ] = useState("");
  const [view, setView] = useState<View>("all");
  const [month, setMonth] = useState("");
  const [settingsFor, setSettingsFor] = useState<string | null>(null);
  const [filterFor, setFilterFor] = useState<AlbumRow | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3500);
    return () => clearTimeout(t);
  }, [toast]);

  const today = useMemo(() => todayVN(), []);
  const live: Live[] = useMemo(
    () =>
      albums.map((a) => {
        const p = { ...a, ...patches[a.id] };
        const stage = albumStage(p);
        return {
          ...p,
          _stage: stage,
          _phase: stage === "delivery" ? "delivery" : "selection",
          _done: stage === "done",
          _due: p.contract ? dueInfo({ ...p.contract, delivered: stage === "delivery" && p.status === "published" }, today) : null,
        };
      }),
    [albums, patches, today],
  );

  const stats = useMemo(
    () => ({
      published: live.filter((a) => a.status === "published").length,
      done: live.filter((a) => a._stage === "done").length,
      waiting: live.filter((a) => a._stage === "waiting").length,
      untouched: live.filter((a) => a._stage === "waiting" && !(a.selections?.[0]?.count ?? 0)).length,
      late: live.filter((a) => inView(a, "late")).length,
      soon: live.filter((a) => a._due && a._due.days >= 0 && a._due.days <= DUE_SOON_DAYS).length,
      picks: live.reduce((n, a) => n + (a.selections?.[0]?.count ?? 0), 0),
      linked: live.some((a) => a.contract),
    }),
    [live],
  );

  const months = useMemo(() => {
    const set = new Set(live.map((a) => monthKey(a.created_at)).filter(Boolean));
    return [...set].sort().reverse();
  }, [live]);

  // Lọc chung TRƯỚC khi chia khâu, để số đếm trên từng khâu đúng với ô tìm.
  const matched = useMemo(
    () =>
      live.filter((a) => {
        if (month && monthKey(a.created_at) !== month) return false;
        const c = a.contract;
        return matchesQuery(q, [a.title, a.slug, c?.client_name, c?.code], [c?.client_phone]);
      }),
    [live, q, month],
  );
  const filtered = useMemo(() => matched.filter((a) => inView(a, view)), [matched, view]);
  const views = VIEWS.map(([value, label]) => ({ value, label, count: matched.filter((a) => inView(a, value)).length })).filter(
    (o) => o.value === "all" || o.value === view || live.some((a) => inView(a, o.value)),
  );

  // Nhóm hiển thị: album chờ lọc lên đầu (đúng thứ tự ưu tiên của sortAlbums),
  // phần còn lại theo tháng tạo, mới nhất trước.
  const groups = useMemo(() => {
    const done = sortAlbums(filtered.filter((a) => a._done));
    const rest = filtered
      .filter((a) => !a._done)
      .sort((x, y) => (y.created_at || "").localeCompare(x.created_at || ""));
    const byMonth = new Map<string, Live[]>();
    for (const a of rest) {
      const k = monthKey(a.created_at);
      byMonth.set(k, [...(byMonth.get(k) ?? []), a]);
    }
    const out: { key: string; label: string; rows: Live[]; tone?: "green" }[] = [];
    if (done.length) out.push({ key: "done", label: "Cần lọc ảnh", rows: done, tone: "green" });
    for (const [k, rows] of byMonth) out.push({ key: k, label: monthLabel(k), rows });
    return out;
  }, [filtered]);

  const filtering = q || view !== "all" || month;
  const settingsAlbum = settingsFor ? live.find((a) => a.id === settingsFor) ?? null : null;

  function patchLocal(id: string, p: Partial<AlbumRow>) {
    setPatches((cur) => ({ ...cur, [id]: { ...cur[id], ...p } }));
  }

  const createMenu = (
    <Menu
      width={250}
      trigger={({ toggle, open }) => (
        <button type="button" onClick={toggle} aria-expanded={open} className={btn("primary")}>
          <Plus size={17} /> Tạo album <ChevronDown size={15} className="-mr-1 opacity-80" />
        </button>
      )}
      items={[
        { label: "Album chọn ảnh", hint: "Khách chọn ảnh từ Google Drive", icon: MousePointerClick, href: "/dashboard/create" },
        ...(canDelivery
          ? [{ label: "Album hoàn thiện", hint: "Gửi ảnh đã chỉnh cho khách", icon: Send, href: "/dashboard/create?phase=delivery" }]
          : []),
      ]}
    />
  );

  return (
    <Stack>
      <FaceSetupNotice />

      <PageHead
        desc="Album chọn ảnh và album giao khách, đồng bộ thẳng từ Google Drive của studio."
        actions={
          <>
            <Menu
              items={[
                { label: "Loại album", icon: Tag, href: "/dashboard/studio/album-categories" },
                { label: "Website riêng", icon: Globe, href: "/dashboard/site" },
              ]}
            />
            {createMenu}
          </>
        }
      />

      {showTrial && (
        <Callout
          tone="brand"
          title="Trải nghiệm gói Studio miễn phí 1 ngày"
          action={<StudioTrialButton used={trialUsed} />}
        >
          Hợp đồng, lịch chụp, quản lý khách hàng và toàn bộ tính năng Studio trong 24 giờ.
        </Callout>
      )}

      <StatGrid>
        <StatButton label="Xem mọi album" onClick={() => setView("all")}>
          <Stat icon={Images} tone="brand" label="Tổng số album" value={live.length} sub={`${stats.published} đang xuất bản`} />
        </StatButton>
        <StatButton label="Xem album cần lọc ảnh" onClick={() => setView("done")}>
          <Stat icon={CheckCircle2} tone="green" label="Cần lọc ảnh" value={stats.done} valueTone={stats.done ? "green" : undefined} sub="Khách đã chốt xong" />
        </StatButton>
        <StatButton label="Xem album đang chờ khách" onClick={() => setView("waiting")}>
          <Stat icon={Clock} tone="amber" label="Đang chờ khách" value={stats.waiting} valueTone={stats.waiting ? "amber" : undefined} sub={stats.untouched ? `${stats.untouched} album chưa chọn ảnh nào` : "Khách đang duyệt ảnh"} />
        </StatButton>
        {stats.linked ? (
          <StatButton label="Xem album trễ hạn giao" onClick={() => setView("late")}>
            <Stat icon={CalendarClock} tone="red" label="Trễ hạn giao" value={stats.late} valueTone={stats.late ? "red" : undefined} sub={`${stats.soon} album tới hạn trong ${DUE_SOON_DAYS} ngày`} />
          </StatButton>
        ) : (
          <Stat icon={ListChecks} tone="blue" label="Ảnh đã chọn" value={stats.picks.toLocaleString("vi-VN")} sub="Tổng lượt khách chọn" />
        )}
      </StatGrid>

      {albums.length === 0 ? (
        <div className="v2-card">
          <Empty
            icon={ImageIcon}
            title="Chưa có album nào"
            hint="Tạo album đầu tiên để khách chọn ảnh ngay trên điện thoại. Ảnh lấy thẳng từ thư mục Google Drive của studio."
            action={
              <Link href="/dashboard/create" className={btn("primary")}>
                <Plus size={17} /> Tạo album chọn ảnh
              </Link>
            }
          />
        </div>
      ) : (
        <>
          <div className="v2-card v2-card-pad flex flex-col gap-3">
            <Toolbar>
              <SearchInput value={q} onChange={setQ} placeholder="Tìm theo tên album, khách…" className="min-w-[220px] flex-1" />
              {months.length > 1 && (
                <select aria-label="Tháng tạo" className={`${inputCls} w-auto`} value={month} onChange={(e) => setMonth(e.target.value)}>
                  <option value="">Mọi tháng</option>
                  {months.map((m) => (
                    <option key={m} value={m}>{monthLabel(m)}</option>
                  ))}
                </select>
              )}
              <div className="max-w-full basis-full overflow-x-auto">
                <Segmented label="Khâu" value={view} onChange={setView} options={views} />
              </div>
            </Toolbar>
            {filtering ? (
              <p className="text-[12.5px]" style={{ color: "var(--tx3)" }}>
                {filtered.length} / {albums.length} album khớp bộ lọc ·{" "}
                <button type="button" className="font-semibold" style={{ color: "var(--ac)" }} onClick={() => { setQ(""); setView("all"); setMonth(""); }}>
                  Xoá lọc
                </button>
              </p>
            ) : null}
          </div>

          {groups.length === 0 ? (
            <div className="v2-card">
              <Empty compact icon={Filter} title="Không có album nào khớp bộ lọc" hint="Thử bỏ bớt điều kiện lọc hoặc tìm bằng từ khác." />
            </div>
          ) : (
            groups.map((g) => (
              <section key={g.key} className="flex flex-col gap-3">
                <div className="flex items-center gap-2">
                  {g.tone === "green" ? <span className="h-2 w-2 rounded-full" style={{ background: "var(--gn)" }} /> : <span className="h-2 w-2 rounded-full" style={{ background: "var(--ac)" }} />}
                  <GroupLabel count={`${g.rows.length} album`}>{g.label}</GroupLabel>
                </div>
                <div className="grid grid-cols-1 gap-4 min-[560px]:grid-cols-2 min-[900px]:grid-cols-3 min-[1280px]:grid-cols-4">
                  {g.rows.map((a, i) => (
                    <AlbumCardV2
                      key={a.id}
                      a={a}
                      eager={i < 4 && g === groups[0]}
                      onCopied={(ok) => setToast(ok ? `Đã sao chép link “${a.title}”` : "Trình duyệt không cho sao chép — mở trang khách rồi chép link.")}
                      studioHost={studioHost}
                      onSettings={() => setSettingsFor(a.id)}
                      onFilter={() => setFilterFor(a)}
                      onClearDone={async () => {
                        const prev = a.selection_done_at;
                        patchLocal(a.id, { selection_done_at: null });
                        const { error } = await createClient().from("albums").update({ selection_done_at: null }).eq("id", a.id);
                        if (error) {
                          patchLocal(a.id, { selection_done_at: prev });
                          setToast(`Chưa bỏ đánh dấu được: ${error.message}`);
                        } else setToast(`Đã bỏ đánh dấu “${a.title}”`);
                      }}
                    />
                  ))}
                </div>
              </section>
            ))
          )}
        </>
      )}

      <PlanUsage initial={planUsage} />

      <AlbumSettingsDrawer
        album={settingsAlbum}
        onClose={() => setSettingsFor(null)}
        canDelivery={canDelivery}
        canWatermark={canWatermark}
        canFaceSearch={canFaceSearch}
        onPatch={patchLocal}
        onPhaseChanged={(a, p) => setToast(`Đã chuyển “${a.title}” sang ${p === "delivery" ? "Giao khách" : "Chọn ảnh"}`)}
        onOpenFilter={(a) => {
          setSettingsFor(null);
          setFilterFor(a);
        }}
      />

      {filterFor && <FilterDialog albumId={filterFor.id} albumTitle={filterFor.title} onClose={() => setFilterFor(null)} />}

      {toast && (
        <div
          role="status"
          className="fixed bottom-[calc(96px+env(safe-area-inset-bottom))] left-1/2 z-50 max-w-[92vw] -translate-x-1/2 truncate rounded-[12px] px-4 py-2.5 text-[13px] font-semibold lg:bottom-6"
          style={{ background: "var(--tx)", color: "var(--sf)", boxShadow: "var(--sh-toast)" }}
        >
          {toast}
        </div>
      )}
    </Stack>
  );
}

const STAGE_BADGE: Record<AlbumStage, { label: string; tone: "green" | "amber" | "gray" | "blue"; icon: typeof Clock }> = {
  delivery: { label: "Giao khách", tone: "blue", icon: Send },
  done: { label: "Khách đã chốt", tone: "green", icon: CheckCircle2 },
  draft: { label: "Nháp", tone: "gray", icon: Pencil },
  empty: { label: "Chưa có ảnh", tone: "gray", icon: ImageIcon },
  waiting: { label: "Đang chờ khách", tone: "amber", icon: Clock },
};

/** Ô số liệu bấm được — lọc thư viện theo đúng con số đó. */
function StatButton({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" aria-label={label} onClick={onClick} className="block w-full rounded-[16px] text-left outline-none focus-visible:ring-2 focus-visible:ring-[var(--ac)]">
      {children}
    </button>
  );
}

/* ── Thẻ album ──────────────────────────────────────────────────────────── */
function AlbumCardV2({
  a,
  eager,
  onCopied,
  studioHost,
  onSettings,
  onFilter,
  onClearDone,
}: {
  a: Live;
  eager: boolean;
  onCopied: (ok: boolean) => void;
  studioHost: string | null;
  onSettings: () => void;
  onFilter: () => void;
  onClearDone: () => void;
}) {
  const cover = a.cover_url || (a.coverFallback ? thumbnailUrl(a.coverFallback, 480) : null);
  const picked = a.selections?.[0]?.count ?? 0;
  const photos = a.photoCount ?? 0;
  const dislikes = a.dislikes?.[0]?.count ?? 0;
  const publicUrl = studioUrl(studioHost, `/a/${a.slug}`);

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(new URL(publicUrl, window.location.origin).href);
      onCopied(true);
    } catch {
      onCopied(false);
    }
  }

  const state = STAGE_BADGE[a._stage];
  // Một dòng nói đúng tình hình, thay thanh % — khách không phải chọn hết ảnh nên
  // "15/344" trông như mới xong 4% dù khách đã chọn đủ.
  const fact =
    a._stage === "done"
      ? `Khách chốt ${fmtDay(a.selection_done_at).slice(0, 5)} · ${picked} ảnh`
      : a._stage === "waiting"
        ? `${picked ? `Khách đã chọn ${picked} ảnh` : "Khách chưa chọn ảnh nào"}${a.selection_limit ? ` · tối đa ${a.selection_limit}` : ""}`
        : a._stage === "delivery"
          ? a.status === "published" ? "Khách xem được ảnh đã chỉnh" : "Còn nháp, khách chưa xem được"
          : a._stage === "empty"
            ? "Cần thêm ảnh để gửi khách"
            : "Khách chưa xem được";

  return (
    <article className="v2-card v2-card-link group flex overflow-hidden min-[560px]:flex-col">
      <Link href={`/dashboard/albums/${a.id}`} className="relative block w-[116px] flex-none overflow-hidden min-[560px]:aspect-[4/3] min-[560px]:w-auto" style={{ background: "var(--sf2)" }}>
        {cover ? (
          <CoverImg
            src={cover}
            alt={a.title}
            loading={eager ? "eager" : "lazy"}
            fetchPriority={eager ? "high" : "auto"}
            decoding="async"
            className="absolute inset-0 h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.02]"
          />
        ) : (
          <span className="flex h-full items-center justify-center" style={{ color: "var(--tx3)" }}>
            <Camera size={30} />
          </span>
        )}
        <span className="absolute left-3 top-3 hidden min-[560px]:block">
          <span className="v2-badge" style={{ background: "rgba(255,255,255,.94)", color: `var(--${{ green: "gn", amber: "am", gray: "tx2", blue: "bl" }[state.tone]})`, boxShadow: "0 1px 3px rgba(0,0,0,.15)" }}>
            <state.icon size={12} strokeWidth={2.4} /> {state.label}
          </span>
        </span>
        <span
          className="absolute inset-x-0 bottom-0 flex items-end justify-between gap-2 px-3 pb-2.5 pt-8 text-[12px] font-semibold text-white"
          style={{ background: "linear-gradient(to top, rgba(0,0,0,.62), transparent)" }}
        >
          <span>{photos} ảnh</span>
        </span>
      </Link>

      <div className="flex min-w-0 flex-1 flex-col gap-2 px-3 pb-3 pt-2.5 min-[560px]:px-4 min-[560px]:pb-4 min-[560px]:pt-3">
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1">
            <Link href={`/dashboard/albums/${a.id}`} className="block truncate text-[15px] font-semibold" title={a.title}>
              {a.title}
            </Link>
            <p className="mt-0.5 truncate text-[12.5px]" style={{ color: "var(--tx3)" }}>
              {[a.contract?.code, a.contract?.client_name].filter(Boolean).join(" · ") || `Tạo ${fmtDay(a.created_at)}`}
            </p>
          </div>
          <Menu
            items={[
              { label: "Chỉnh sửa album", icon: Pencil, href: `/dashboard/albums/${a.id}` },
              { label: "Lựa chọn của khách", icon: ListChecks, href: `/dashboard/albums/${a.id}/selections` },
              { label: "Mở trang khách", icon: ExternalLink, href: publicUrl, external: true },
              { label: "Sao chép link gửi khách", icon: Copy, onClick: copyLink },
              ...(a.contract ? [{ label: "Mở hợp đồng", icon: FileText, href: `/dashboard/studio/contracts/${a.contract.id}` }] : []),
              "divider",
              { label: "Lọc ảnh · gom khuôn mặt", icon: Filter, onClick: onFilter },
              { label: "Cài đặt nhanh", icon: Settings2, onClick: onSettings },
              ...(a._done ? (["divider", { label: "Đã lọc xong, bỏ đánh dấu", icon: CheckCircle2, onClick: onClearDone }] as const) : []),
            ]}
          />
        </div>

        <p className="text-[12.5px] font-medium" style={{ color: "var(--tx2)" }}>{fact}</p>

        <div className="flex flex-wrap gap-1.5 empty:hidden">
          <span className="min-[560px]:hidden"><Badge tone={state.tone} icon={state.icon}>{state.label}</Badge></span>
          {a._due ? <Badge tone={a._due.tone} icon={CalendarClock}>{a._due.label}</Badge> : null}
        {dislikes > 0 ? (
          <Badge tone="red" icon={HeartOff}>{dislikes} ảnh không thích</Badge>
        ) : null}
        </div>

        <div className="mt-auto flex items-center gap-2 pt-1">
          {a._done ? (
            <button type="button" onClick={onFilter} className={btn("primary", "sm", "flex-1")}>
              <Filter size={15} /> Lọc ảnh
            </button>
          ) : (a._stage === "delivery" && a.status === "published") || (a._stage === "waiting" && !picked) ? (
            <button type="button" onClick={copyLink} className={btn("secondary", "sm", "flex-1")}>
              <Copy size={15} /> Sao chép link
            </button>
          ) : a._stage !== "waiting" ? (
            <Link href={`/dashboard/albums/${a.id}`} className={btn("secondary", "sm", "flex-1")}>
              {a._stage === "empty" ? <><Plus size={15} /> Thêm ảnh</> : <><Pencil size={15} /> Hoàn thiện album</>}
            </Link>
          ) : (
            <Link href={`/dashboard/albums/${a.id}/selections`} className={btn("secondary", "sm", "flex-1")}>
              <ListChecks size={15} /> Xem lựa chọn
            </Link>
          )}
          <button type="button" onClick={onSettings} className={iconBtn()} aria-label="Cài đặt nhanh" title="Cài đặt nhanh">
            <Settings2 size={16} />
          </button>
        </div>
      </div>
    </article>
  );
}

/* ── Ngăn kéo cài đặt nhanh ─────────────────────────────────────────────── */
function AlbumSettingsDrawer({
  album,
  onClose,
  canDelivery,
  canWatermark,
  canFaceSearch,
  onPatch,
  onPhaseChanged,
  onOpenFilter,
}: {
  album: Live | null;
  onClose: () => void;
  canDelivery: boolean;
  canWatermark: boolean;
  canFaceSearch: boolean;
  onPatch: (id: string, p: Partial<AlbumRow>) => void;
  onPhaseChanged: (a: AlbumRow, p: Phase) => void;
  onOpenFilter: (a: AlbumRow) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [faceCount, setFaceCount] = useState<number | null>(null);
  const id = album?.id;

  useEffect(() => {
    setErr(null);
    setFaceCount(null);
    if (!id || !canFaceSearch) return;
    let alive = true;
    void createClient()
      .from("album_people")
      .select("id", { count: "exact", head: true })
      .eq("album_id", id)
      .then(({ count, error }) => {
        if (!alive) return;
        // Thiếu BẢNG khác hẳn "chưa gom" — xem ghi chú cùng chỗ ở AlbumList.
        if (error) setFaceCount(/does not exist|schema cache|relation/i.test(error.message) ? -1 : 0);
        else setFaceCount(count ?? 0);
      });
    return () => {
      alive = false;
    };
  }, [id, canFaceSearch]);

  if (!album) return <Drawer open={false} onClose={onClose} title="">{null}</Drawer>;
  const a = album;
  const supabase = createClient();

  /** Ghi một thay đổi đã hiện trước trên màn; lưu hỏng thì trả công tắc về như cũ. */
  async function patch(fields: Partial<AlbumRow>, revert: Partial<AlbumRow>) {
    const { error } = await supabase.from("albums").update(fields).eq("id", a.id);
    if (error) {
      setErr(error.message);
      onPatch(a.id, revert);
    }
  }

  /** Cùng luật với AlbumList.switchPhase / AlbumEditor.switchPhase. */
  async function switchPhase(next: Phase) {
    if (next === a._phase || busy) return;
    if (next === "delivery" && !canDelivery) return;
    setBusy(true);
    setErr(null);
    const fields: Record<string, unknown> = { phase: next };
    const clearDone = next === "delivery" && !!a.selection_done_at;
    if (clearDone) fields.selection_done_at = null;
    if (next === "delivery") {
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
    setBusy(false);
    if (error) {
      setErr(error.message);
      return;
    }
    onPatch(a.id, { phase: next, ...(clearDone ? { selection_done_at: null } : {}) });
    onPhaseChanged(a, next);
  }

  const faceText = !canFaceSearch
    ? "Gói Photographer Plus / Studio mới có"
    : faceCount === null
      ? "Đang xem…"
      : faceCount === -1
        ? "Chưa bật, cần chạy supabase/cap-nhat.sql"
        : faceCount === 0
          ? "Chưa gom, khách chưa tìm được theo mặt"
          : `Đã gom ${faceCount} người`;

  return (
    <Drawer
      open
      onClose={onClose}
      title={a.title}
      desc="Cài đặt nhanh, lưu ngay khi bấm"
      width={420}
      footer={
        <Link href={`/dashboard/albums/${a.id}`} className={btn("secondary", "md", "w-full sm:w-auto")}>
          <Pencil size={15} /> Chỉnh sửa đầy đủ
        </Link>
      }
    >
      <div className="flex flex-col gap-5">
        <div className="flex flex-col gap-2">
          <p className="v2-label">Giai đoạn album</p>
          <Segmented
            label="Giai đoạn album"
            value={a._phase}
            onChange={(v) => switchPhase(v)}
            options={[
              { value: "selection", label: busy && a._phase !== "selection" ? "Đang chuyển…" : "Chọn ảnh" },
              { value: "delivery", label: busy && a._phase !== "delivery" ? "Đang chuyển…" : canDelivery || a._phase === "delivery" ? "Giao khách" : "Giao khách (gói cao hơn)" },
            ]}
          />
        </div>

        <div className="flex flex-col">
          <Switch
            label="Đã xuất bản"
            desc="Khách mở được link album"
            checked={a.status === "published"}
            onChange={(v) => {
              onPatch(a.id, { status: v ? "published" : "draft" });
              void patch({ status: v ? "published" : "draft" }, { status: a.status });
            }}
          />
          {canWatermark && (
            <Switch
              label="Watermark"
              desc="Đóng dấu logo studio lên ảnh xem trước"
              checked={a.watermark_enabled}
              onChange={(v) => {
                onPatch(a.id, { watermark_enabled: v });
                void patch({ watermark_enabled: v }, { watermark_enabled: a.watermark_enabled });
              }}
            />
          )}
          <Switch
            label="Cho tải xuống"
            desc="Khách tải được ảnh về máy"
            checked={a.download_enabled}
            onChange={(v) => {
              onPatch(a.id, { download_enabled: v });
              void patch({ download_enabled: v }, { download_enabled: a.download_enabled });
            }}
          />
        </div>

        <div className="v2-card v2-card-pad flex flex-col gap-3" style={{ boxShadow: "none", background: "var(--sf2)" }}>
          <div>
            <p className="text-[13.5px] font-semibold">Lọc ảnh · gom khuôn mặt</p>
            <p className="text-[12.5px]" style={{ color: "var(--tx3)" }}>Khuôn mặt: {faceText}</p>
          </div>
          <button type="button" onClick={() => onOpenFilter(a)} className={btn("secondary", "sm", "self-start")}>
            <Filter size={15} /> Mở công cụ lọc ảnh
          </button>
        </div>

        {a._done && (
          <button
            type="button"
            className={btn("soft", "md")}
            onClick={() => {
              onPatch(a.id, { selection_done_at: null });
              void patch({ selection_done_at: null }, { selection_done_at: a.selection_done_at });
            }}
          >
            <CheckCircle2 size={16} /> Đã lọc xong, bỏ đánh dấu
          </button>
        )}

        {err ? <p className="text-[12.5px]" style={{ color: "var(--rd)" }}>Không lưu được: {err}</p> : null}
      </div>
    </Drawer>
  );
}
