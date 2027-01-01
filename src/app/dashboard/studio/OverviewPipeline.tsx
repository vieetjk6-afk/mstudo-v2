"use client";

import Link from "next/link";
import { FileText, Gavel, Images, Package, Rocket, type LucideIcon } from "lucide-react";
import { Section, btn, toneBg, toneFg } from "@/components/v2/kit";
import type { PipelineStage, PipelineStageKey } from "@/lib/studio-pipeline";

/* ═══════════════════════════════════════════════════════════════════════════
   DẢI TIẾN ĐỘ + BẮT ĐẦU — đầu trang Tổng quan (giao diện mới).
     • PipelineStrip: hợp đồng đang ở khâu nào, MỘT dòng số. Không vẽ thẻ hợp
       đồng ở đây: buổi sắp chụp đã có ở "Lịch chụp", việc trễ đã có ở "Việc cần
       làm" — nhắc lại chỉ đẩy hai khối đó xuống dưới.
     • StarterSection: thay cho dải trên khi studio CHƯA có hợp đồng nào.
   ═══════════════════════════════════════════════════════════════════════════ */

const STAGE: Record<PipelineStageKey, { label: string; short: string; color: string }> = {
  sent: { label: "Chờ khách duyệt", short: "Chờ duyệt", color: "var(--am)" },
  approved: { label: "Đã chốt lịch", short: "Đã chốt", color: "var(--bl)" },
  in_progress: { label: "Đang thực hiện", short: "Đang chụp", color: "var(--tl)" },
  post_production: { label: "Đang hậu kỳ", short: "Hậu kỳ", color: "var(--pu)" },
  completed: { label: "Hoàn thành", short: "Xong", color: "var(--gn)" },
};

export function PipelineStrip({ stages, month }: { stages: PipelineStage[]; month: number }) {
  return (
    <nav id="tien-do" aria-label="Hợp đồng theo khâu" className="v2-card grid grid-cols-5 overflow-hidden">
      {stages.map((s, i) => {
        const { label, short, color } = STAGE[s.key];
        const done = s.key === "completed";
        return (
          <Link
            key={s.key}
            prefetch={false}
            href={s.href}
            aria-label={`${label}${done ? ` tháng ${month}` : ""}: ${s.count} hợp đồng`}
            className="v2-row-link flex min-h-[56px] min-w-0 flex-col items-center justify-center gap-0.5 px-1 py-2 lg:flex-row lg:gap-2.5"
            style={i ? { borderLeft: "1px solid var(--bd2)" } : undefined}
          >
            <span className="v2-num text-[17px] font-bold leading-tight" style={{ color: s.count > 0 ? color : "var(--tx3)" }}>{s.count}</span>
            <span className="max-w-full truncate text-[11px] font-medium lg:text-[13px]" style={{ color: "var(--tx2)" }}>
              <span className="lg:hidden">{short}</span>
              <span className="hidden lg:inline">{label}</span>
              {done ? ` T${month}` : ""}
            </span>
          </Link>
        );
      })}
    </nav>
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
