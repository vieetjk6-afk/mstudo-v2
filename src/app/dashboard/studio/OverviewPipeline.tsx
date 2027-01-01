"use client";

import { useState } from "react";
import Link from "next/link";
import { ChevronRight, FileText, Gavel, Images, KanbanSquare, Package, Rocket, type LucideIcon } from "lucide-react";
import { Badge, Section, btn, toneBg, toneFg } from "@/components/v2/kit";
import { fmtDayMonth } from "@/lib/date";
import type { PipelineContract, PipelineStage, PipelineStageKey } from "@/lib/studio-pipeline";
import type { OvTone } from "./OverviewTypes";

/* ═══════════════════════════════════════════════════════════════════════════
   TIẾN ĐỘ CÔNG VIỆC + BẮT ĐẦU — hai khối đầu trang Tổng quan (giao diện mới).
     • PipelineSection: hợp đồng đang ở khâu nào. Máy tính: 5 cột, mỗi cột 2
       thẻ. Điện thoại: 5 ô đếm, bấm ô nào hiện thẻ của khâu đó — không bắt
       vuốt ngang qua năm cột.
     • StarterSection: thay cho khối trên khi studio CHƯA có hợp đồng nào.
   ═══════════════════════════════════════════════════════════════════════════ */

const STAGE: Record<PipelineStageKey, { label: string; short: string; color: string; empty: string }> = {
  sent: { label: "Chờ khách duyệt", short: "Chờ duyệt", color: "var(--am)", empty: "Không có hợp đồng chờ" },
  approved: { label: "Đã chốt lịch", short: "Đã chốt", color: "var(--bl)", empty: "Chưa có lịch đã chốt" },
  in_progress: { label: "Đang thực hiện", short: "Chụp", color: "var(--tl)", empty: "Không có buổi đang chụp" },
  post_production: { label: "Đang hậu kỳ", short: "Hậu kỳ", color: "var(--pu)", empty: "Không có ảnh chờ xử lý" },
  completed: { label: "Hoàn thành", short: "Xong", color: "var(--gn)", empty: "Chưa có buổi hoàn thành" },
};

const dayGap = (iso: string, today: string) =>
  Math.round((Date.parse(`${iso}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86400000);

/** Dòng thời gian của thẻ: trước buổi chụp nói ngày chụp, hậu kỳ nói hạn giao. */
function whenText(c: PipelineContract, stage: PipelineStageKey, today: string) {
  if (stage === "post_production") return c.delivery_due ? `Hạn giao ${fmtDayMonth(c.delivery_due)}` : "Chưa đặt hạn giao";
  if (!c.event_date) return "Chưa có ngày chụp";
  const d = dayGap(c.event_date, today);
  const day = d === 0 ? "Hôm nay" : d === 1 ? "Ngày mai" : fmtDayMonth(c.event_date);
  return c.event_time ? `${day} · ${c.event_time}` : day;
}

/** Điều cần để ý trên thẻ — chỉ một nhãn, và chỉ khi có việc phải làm. */
function flagOf(c: PipelineContract, stage: PipelineStageKey, today: string): { text: string; tone: OvTone } | null {
  if (stage === "post_production" && c.delivery_due) {
    const d = dayGap(c.delivery_due, today);
    if (d < 0) return { text: `Trễ ${-d} ngày`, tone: "red" };
    if (d <= 3) return { text: d === 0 ? "Giao hôm nay" : `Còn ${d} ngày`, tone: "amber" };
  }
  if ((stage === "approved" || stage === "in_progress") && c.crewCount === 0) return { text: "Chưa phân công", tone: "red" };
  return null;
}

function StageCards({ s, today }: { s: PipelineStage; today: string }) {
  if (s.rows.length === 0)
    return <p className="px-1 py-3 text-[12.5px]" style={{ color: "var(--tx3)" }}>{STAGE[s.key].empty}</p>;
  return (
    <div className="flex flex-col gap-2">
      {s.rows.map((c) => {
        const flag = flagOf(c, s.key, today);
        return (
          <Link
            key={c.id}
            prefetch={false}
            href={`/dashboard/studio/contracts/${c.id}`}
            className="block min-w-0 rounded-[10px] px-3 py-2.5 hover:underline"
            style={{ background: "var(--sf)", border: "1px solid var(--bd)" }}
            title={c.title}
          >
            <span className="block truncate text-[13px] font-semibold">{c.title.replace(/^hợp đồng\s+/i, "") || c.title}</span>
            <span className="v2-num mt-0.5 block text-[12px]" style={{ color: "var(--tx3)" }}>{whenText(c, s.key, today)}</span>
            {flag && <span className="mt-1.5 block"><Badge tone={flag.tone}>{flag.text}</Badge></span>}
          </Link>
        );
      })}
      <Link prefetch={false} href={s.href} className="inline-flex min-h-[32px] items-center gap-0.5 px-1 text-[12.5px] font-semibold" style={{ color: "var(--ac)" }}>
        {s.count > s.rows.length ? `Xem cả ${s.count} hợp đồng` : "Mở danh sách"} <ChevronRight size={14} />
      </Link>
    </div>
  );
}

export function PipelineSection({ stages, today, month }: { stages: PipelineStage[]; today: string; month: number }) {
  const running = stages.filter((s) => s.key !== "completed");
  const total = running.reduce((n, s) => n + s.count, 0);
  const [open, setOpen] = useState<PipelineStageKey>(() => running.find((s) => s.count > 0)?.key ?? "completed");
  const label = (s: PipelineStage) => (s.key === "completed" ? `${STAGE.completed.label} · T${month}` : STAGE[s.key].label);
  const current = stages.find((s) => s.key === open) ?? stages[0];

  return (
    <Section
      id="tien-do"
      icon={KanbanSquare}
      title="Tiến độ công việc"
      desc={total > 0 ? `${total} hợp đồng đang chạy, chia theo khâu` : "Không có hợp đồng nào đang chạy"}
      actions={
        <Link prefetch={false} href="/dashboard/studio/contracts" className={btn("ghost", "sm")}>
          Tất cả <ChevronRight size={15} />
        </Link>
      }
    >
      {/* Máy tính: 5 cột */}
      <div className="hidden gap-3 lg:grid lg:grid-cols-5">
        {stages.map((s) => (
          <div key={s.key} className="min-w-0 rounded-[12px] p-2.5" style={{ background: "var(--sf2)", borderTop: `3px solid ${STAGE[s.key].color}` }}>
            <div className="mb-2 flex items-center justify-between gap-2 px-1">
              <span className="truncate text-[12.5px] font-semibold">{label(s)}</span>
              <span className="v2-num flex-none text-[13px] font-bold" style={{ color: STAGE[s.key].color }}>{s.count}</span>
            </div>
            <StageCards s={s} today={today} />
          </div>
        ))}
      </div>

      {/* Điện thoại, máy tính bảng: chọn khâu rồi xem thẻ */}
      <div className="lg:hidden">
        <div className="grid grid-cols-5 gap-1.5">
          {stages.map((s) => {
            const on = s.key === current.key;
            return (
              <button
                key={s.key}
                type="button"
                aria-pressed={on}
                aria-label={`${label(s)}: ${s.count}`}
                onClick={() => setOpen(s.key)}
                className="flex min-h-[56px] min-w-0 flex-col items-center justify-center rounded-[10px] py-1.5"
                style={{
                  background: on ? "var(--sf)" : "var(--sf2)",
                  border: `1px solid ${on ? STAGE[s.key].color : "transparent"}`,
                  borderTop: `3px solid ${STAGE[s.key].color}`,
                }}
              >
                <span className="v2-num text-[17px] font-bold" style={{ color: s.count > 0 ? "var(--tx)" : "var(--tx3)" }}>{s.count}</span>
                <span className="text-[11px] font-medium leading-tight" style={{ color: "var(--tx2)" }}>{STAGE[s.key].short}</span>
              </button>
            );
          })}
        </div>
        <p className="mb-2 mt-3 flex items-center gap-2 text-[13px] font-semibold" aria-live="polite">
          <span className="h-2 w-2 rounded-full" style={{ background: STAGE[current.key].color }} /> {label(current)}
        </p>
        <StageCards s={current} today={today} />
      </div>
    </Section>
  );
}

const STEPS: { icon: LucideIcon; title: string; desc: string; cta: string; href: string }[] = [
  { icon: Package, title: "Xem lại bảng giá", desc: "Sửa gói và giá mẫu thành giá của studio để gửi khách.", cta: "Mở bảng giá", href: "/dashboard/studio/pricing" },
  { icon: Gavel, title: "Soạn điều khoản dịch vụ", desc: "Hợp đồng và báo giá tự lấy điều khoản của dịch vụ được chọn.", cta: "Soạn điều khoản", href: "/dashboard/studio/services" },
  { icon: FileText, title: "Tạo hợp đồng đầu tiên", desc: "Nhập tên khách, ngày chụp và gói. Xoá được nếu chỉ làm thử.", cta: "Tạo hợp đồng", href: "/dashboard/studio/contracts/new" },
  { icon: Images, title: "Gửi album chọn ảnh", desc: "Tạo album rồi gửi link để khách chọn ảnh trên điện thoại.", cta: "Tạo album", href: "/dashboard/albums/new" },
];

export function StarterSection() {
  return (
    <Section id="bat-dau" icon={Rocket} title="Bắt đầu với studio của bạn" desc="Bốn việc theo thứ tự nên làm. Khối này tự ẩn khi có hợp đồng đầu tiên.">
      <ol className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {STEPS.map(({ icon: Icon, title, desc, cta, href }, i) => (
          <li key={href} className="flex min-w-0 flex-col rounded-[12px] p-4" style={{ background: "var(--sf2)" }}>
            <span className="flex items-center gap-2.5">
              <span className="flex h-8 w-8 flex-none items-center justify-center rounded-[9px]" style={{ background: toneBg("brand"), color: toneFg("brand") }}>
                <Icon size={16} />
              </span>
              <span className="text-[13.5px] font-semibold">{i + 1}. {title}</span>
            </span>
            <span className="mb-3 mt-2 flex-1 text-[12.5px] leading-snug" style={{ color: "var(--tx2)" }}>{desc}</span>
            <Link prefetch={false} href={href} className={btn("secondary", "sm", "self-start")}>{cta}</Link>
          </li>
        ))}
      </ol>
    </Section>
  );
}
