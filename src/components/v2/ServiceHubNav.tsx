import Link from "next/link";
import { Gavel, Package, Ticket, type LucideIcon } from "lucide-react";

/* ═══════════════════════════════════════════════════════════════════════════
   DẢI CHUYỂN NHANH giữa các màn khai báo DỊCH VỤ. Giá nằm ở nhóm Tài chính,
   điều khoản ở nhóm Thiết lập, thẻ buổi chỉ tới được bằng ⌘K — mà khi mở bán
   một dịch vụ mới thì phải đi qua cả ba. Dải này nối chúng lại, không dời mục
   menu nào (vị trí trong menu có test riêng và người dùng đã quen).
   ═══════════════════════════════════════════════════════════════════════════ */

type Key = "pricing" | "services" | "packages";

const ITEMS: { key: Key; href: string; label: string; icon: LucideIcon }[] = [
  { key: "pricing", href: "/dashboard/studio/pricing", label: "Gói & bảng giá", icon: Package },
  { key: "services", href: "/dashboard/studio/services", label: "Điều khoản & mẫu", icon: Gavel },
  { key: "packages", href: "/dashboard/studio/packages", label: "Thẻ buổi", icon: Ticket },
];

/** `showPackages`: thẻ buổi chỉ có ở gói Studio, gói thấp hơn thì không hiện link. */
export default function ServiceHubNav({ current, showPackages }: { current: Key; showPackages: boolean }) {
  return (
    <nav aria-label="Khai báo dịch vụ" className="-mb-1 flex gap-2 overflow-x-auto pb-1">
      {ITEMS.filter((it) => it.key !== "packages" || showPackages).map(({ key, href, label, icon: Icon }) => {
        const on = key === current;
        return (
          <Link
            key={key}
            href={href}
            prefetch={false}
            aria-current={on ? "page" : undefined}
            className="inline-flex min-h-[38px] flex-none items-center gap-2 rounded-full px-3.5 text-[13px] font-semibold"
            style={{
              background: on ? "var(--acS)" : "var(--sf)",
              color: on ? "var(--ac)" : "var(--tx2)",
              border: `1px solid ${on ? "transparent" : "var(--bd)"}`,
            }}
          >
            <Icon size={15} /> {label}
          </Link>
        );
      })}
    </nav>
  );
}
