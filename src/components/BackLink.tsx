"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useSyncExternalStore, type ComponentProps, type ReactNode } from "react";
import { canGoBackFrom, navVersion, subscribeNav } from "@/lib/nav-history";

/** Nhãn chung khi lùi về trang trước (không biết trước là trang nào). */
export const BACK_LABEL = "Quay lại";

/** Đang ở trang này, lùi một bước có còn trong app không (false lúc SSR/hydrate). */
export function useCanGoBack(): boolean {
  const pathname = usePathname();
  const v = useSyncExternalStore(subscribeNav, navVersion, () => -1);
  return v >= 0 && !!pathname && canGoBackFrom(pathname);
}

type Props = Omit<ComponentProps<typeof Link>, "href" | "children"> & {
  /** Đi tới đây khi không có trang trước trong app (mở thẳng link, tab mới). */
  href: string;
  /** Tên đích dự phòng, vd "Về danh sách hợp đồng" — dùng cho aria-label/title. */
  label?: string;
  /** Chữ hiện sau `children` (thường là icon), vd "Khách hàng"; có trang trước thì thành "Quay lại". */
  text?: string;
  /** Class cho phần chữ `text` (vd "truncate"). */
  textClassName?: string;
  children?: ReactNode;
};

/**
 * Nút "← Quay lại" về ĐÚNG trang trước (router.back()) nếu trang trước thuộc
 * app; không thì đi theo `href` như một Link thường. Ctrl/⌘-click vẫn mở `href`
 * ở tab mới. Xem @/lib/nav-history.
 */
export default function BackLink({ href, label, text, textClassName, children, onClick, ...rest }: Props) {
  const router = useRouter();
  const pathname = usePathname();
  const canBack = useCanGoBack();
  const a11y = label ? (canBack ? BACK_LABEL : label) : undefined;
  return (
    <Link
      href={href}
      aria-label={a11y}
      title={a11y}
      {...rest}
      onClick={(e) => {
        onClick?.(e);
        if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        // Tính lại lúc bấm (không dựa vào giá trị lúc render).
        if (pathname && canGoBackFrom(pathname)) {
          e.preventDefault();
          router.back();
        }
      }}
    >
      {children}
      {text !== undefined && (textClassName ? <span className={textClassName}>{canBack ? BACK_LABEL : text}</span> : canBack ? BACK_LABEL : text)}
    </Link>
  );
}
