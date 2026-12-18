"use client";

import { useEffect, useRef, useState } from "react";

/* Kết nối Google Calendar — logic chung cho bản cũ (GoogleCalendarConnect) và
   bản giao diện mới (GoogleCalendarV2): trạng thái đã nối + ngắt kết nối qua
   /api/gcal/disconnect. Nối thì đi thẳng /api/gcal/connect (OAuth Google). */

export interface GcalProps {
  connected: boolean;
  gcalStatus: string | null;
  gcalMsg: string | null;
}

/** Những gì được đồng bộ — một danh sách cho cả hai bản. */
export const GCAL_FEATURES = [
  "Tạo hợp đồng có ngày chụp → sự kiện tự thêm vào Google Calendar",
  "Tạo hoặc chỉnh sửa sự kiện trong Lịch studio → đồng bộ ngay lên Google Calendar",
  "Xoá sự kiện hoặc hợp đồng → tự xoá khỏi Google Calendar",
  "Dùng lịch chính (primary calendar) của tài khoản Google đã kết nối",
];

/** Các bước kết nối. */
export const GCAL_STEPS = [
  "Bấm \"Kết nối Google Calendar\" — trình duyệt chuyển sang trang đăng nhập Google",
  "Chọn tài khoản Google bạn muốn dùng → bấm \"Cho phép\" để cấp quyền quản lý sự kiện",
  "Quay lại studio — từ đây mọi hợp đồng có ngày chụp và sự kiện trong Lịch studio sẽ tự đồng bộ lên Google Calendar",
  "Cập nhật hoặc xoá trong studio → Google Calendar cũng tự thay đổi theo",
];

/**
 * Vừa kết nối xong (Google trả về ?gcal=connected) thì tự đẩy TOÀN BỘ lịch đã có
 * lên Google. Trước đây đồng bộ chỉ chạy khi lưu một hợp đồng/ghi chú, nên mọi
 * lịch tạo trước lúc kết nối nằm im — người dùng chỉ thấy "lịch mới tạo gần đây"
 * mà không biết có nút đồng bộ lịch cũ nằm tận màn Lịch.
 */
function useAutoBackfill(justConnected: boolean) {
  const [syncMsg, setSyncMsg] = useState<string | null>(null);
  const started = useRef(false);
  useEffect(() => {
    if (!justConnected || started.current) return;
    started.current = true;
    // Bỏ ?gcal=connected khỏi địa chỉ: tải lại trang không chạy lại cả lượt.
    window.history.replaceState(null, "", window.location.pathname);
    (async () => {
      setSyncMsg("Đang đưa toàn bộ lịch cũ lên Google Calendar…");
      let contracts = 0, events = 0, failed = 0;
      let firstError: string | null = null;
      // Một lượt có trần thời gian; kho lớn thì chạy tiếp vài lượt (mục chưa lên đi trước).
      for (let round = 0; round < 5; round++) {
        try {
          const r = await fetch("/api/gcal/backfill", { method: "POST" });
          const j = (await r.json().catch(() => ({}))) as {
            ok?: boolean; reason?: string; contracts?: number; events?: number; failed?: number; done?: boolean; firstError?: string | null;
          };
          if (!r.ok || !j.ok) { setSyncMsg(`Chưa đưa được lịch cũ lên: ${j.reason ?? "lỗi không rõ"}. Vào Lịch → Google Lịch → "Đồng bộ toàn bộ lịch cũ" để thử lại.`); return; }
          contracts = Math.max(contracts, j.contracts ?? 0);
          events = Math.max(events, j.events ?? 0);
          failed = j.failed ?? 0;
          firstError = j.firstError ?? firstError;
          if (j.done !== false) break;
        } catch (e) {
          setSyncMsg(`Chưa đưa được lịch cũ lên: ${(e as Error)?.message || e}`);
          return;
        }
      }
      setSyncMsg(
        `Đã đưa ${contracts} hợp đồng và ${events} ghi chú lên Google Calendar` +
          (failed ? ` · ${failed} mục lỗi (${firstError ?? ""})` : "") + ".",
      );
    })();
  }, [justConnected]);
  return syncMsg;
}

export function useGcalConnection(initialConnected: boolean, gcalStatus?: string | null) {
  const [connected, setConnected] = useState(initialConnected);
  const [disconnecting, setDisconnecting] = useState(false);
  const syncMsg = useAutoBackfill(initialConnected && gcalStatus === "connected");

  async function disconnect() {
    setDisconnecting(true);
    await fetch("/api/gcal/disconnect", { method: "POST" });
    setConnected(false);
    setDisconnecting(false);
  }

  return { connected, disconnecting, disconnect, syncMsg };
}
