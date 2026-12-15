"use client";

import { useEffect, useRef } from "react";
import { usePathname } from "next/navigation";
import { arrivedByHistory } from "@/lib/nav-history";

/**
 * Nhớ trạng thái xem của một màn (tháng đang xem, chế độ Tháng/Tuần/Danh sách…)
 * trong sessionStorage, và KHÔI PHỤC khi người dùng quay lại màn bằng nút
 * "← Quay lại"/back của trình duyệt.
 *
 * Vd đang xem Lịch tháng 3, bấm vào một hợp đồng rồi quay lại → vẫn là tháng 3,
 * không nhảy về tháng hiện tại. Mở màn bằng link mới (menu bên trái…) thì bắt
 * đầu lại từ mặc định như trước.
 *
 * Gọi SAU các effect đặt mặc định lúc mở (vd điện thoại → chế độ Danh sách) để
 * giá trị khôi phục thắng.
 */
export function useViewMemory<T>(key: string, value: T, restore: (saved: T) => void) {
  const pathname = usePathname();
  const storageKey = `mstudo:view:${key}`;
  const ready = useRef(false);
  const restoreRef = useRef(restore);
  restoreRef.current = restore;

  useEffect(() => {
    // Chỉ đọc MỘT lần: StrictMode chạy effect hai lần, mà giữa hai lần effect
    // ghi bên dưới đã kịp ghi đè giá trị mặc định lên bản đã lưu.
    if (ready.current) return;
    if (pathname && arrivedByHistory(pathname)) {
      try {
        const raw = sessionStorage.getItem(storageKey);
        if (raw) restoreRef.current(JSON.parse(raw) as T);
      } catch {
        /* dữ liệu hỏng/không đọc được → giữ mặc định */
      }
    }
    ready.current = true;
    // Chỉ chạy lúc mở màn.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const json = JSON.stringify(value);
  useEffect(() => {
    if (!ready.current) return;
    try {
      sessionStorage.setItem(storageKey, json);
    } catch {
      /* hết chỗ/bị chặn → thôi */
    }
  }, [storageKey, json]);
}
