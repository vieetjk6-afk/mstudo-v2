"use client";

import { useEffect, useRef } from "react";
import { heartDiff } from "@/lib/album-hearts";

type Sync = { id: string; sent: string[] };

const newId = () =>
  typeof crypto !== "undefined" && crypto.randomUUID
    ? crypto.randomUUID()
    : `v-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;

/**
 * Gửi tim của máy này về studio. Nhớ trong trình duyệt "đã gửi những tấm nào"
 * nên chỉ gửi phần chênh; gửi hỏng thì lượt sau (hoặc lần mở sau) gửi bù — kể cả
 * tim khách đã thả từ trước khi có tính năng này.
 */
export function useHeartSync({
  slug, hearts, access, enabled,
}: { slug: string; hearts: Set<string>; access?: string; enabled: boolean }) {
  const mem = useRef<Sync | null>(null);
  const busy = useRef(false);
  const latest = useRef({ hearts, access });
  useEffect(() => {
    latest.current = { hearts, access };
  }, [hearts, access]);

  useEffect(() => {
    if (!enabled) return;
    const key = `mstudo-hearts-sync:${slug}`;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let gone = false;

    const read = (): Sync => {
      if (mem.current) return mem.current;
      try {
        const v = JSON.parse(localStorage.getItem(key) ?? "null");
        if (typeof v?.id === "string" && Array.isArray(v.sent)) return (mem.current = v as Sync);
      } catch {
        /* không đọc được → coi như chưa gửi gì */
      }
      return (mem.current = { id: newId(), sent: [] });
    };

    const save = (v: Sync) => {
      try {
        localStorage.setItem(key, JSON.stringify(v));
      } catch {
        /* chặn lưu trữ → chỉ nhớ trong phiên này */
      }
    };

    async function flush() {
      if (busy.current) return;
      const cur = read();
      const { add, remove } = heartDiff(cur.sent, latest.current.hearts);
      if (!add.length && !remove.length) return;
      busy.current = true;
      // Nhớ mã TRƯỚC khi gửi: máy chủ lưu xong mà phản hồi rớt giữa chừng thì lần
      // sau vẫn đúng mã cũ, không để lại tim mồ côi không ai bỏ được.
      save(cur);
      let ok = false;
      let again = false;
      try {
        const res = await fetch(`/api/album/${slug}/hearts`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ visitor: cur.id, add, remove, access: latest.current.access }),
          // Khách thả tim rồi đóng trang ngay: vẫn gửi nốt.
          keepalive: true,
        });
        ok = res.ok;
        again = res.status === 429;
      } catch {
        again = true;
      }
      busy.current = false;
      if (ok) {
        const sent = new Set(cur.sent);
        add.forEach((id) => sent.add(id));
        remove.forEach((id) => sent.delete(id));
        mem.current = { id: cur.id, sent: [...sent] };
        save(mem.current);
        // Khách bấm thêm trong lúc đang gửi, hoặc còn hơn một lô.
        void flush();
      } else if (again && !gone) {
        clearTimeout(retry);
        retry = setTimeout(() => void flush(), 20_000);
      }
    }

    // Gom các lần bấm liền nhau thành một lượt gửi.
    const timer = setTimeout(() => void flush(), 700);
    const onHide = () => {
      if (document.visibilityState === "hidden") void flush();
    };
    document.addEventListener("visibilitychange", onHide);
    return () => {
      gone = true;
      clearTimeout(timer);
      clearTimeout(retry);
      document.removeEventListener("visibilitychange", onHide);
    };
  }, [slug, hearts, access, enabled]);
}
