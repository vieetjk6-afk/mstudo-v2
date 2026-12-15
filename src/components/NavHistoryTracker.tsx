"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { trackNav } from "@/lib/nav-history";

/** Ghi lại mỗi lần đổi trang để nút "← Quay lại" biết trang trước — xem @/lib/nav-history. */
export default function NavHistoryTracker() {
  const pathname = usePathname();
  useEffect(() => {
    if (pathname) trackNav(pathname);
  }, [pathname]);
  return null;
}
