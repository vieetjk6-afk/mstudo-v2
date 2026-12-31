"use client";

import { useEffect, useRef, type Dispatch, type SetStateAction } from "react";
import { heartDiff, mergeHearts } from "@/lib/album-hearts";

type Sync = { id: string; sent: string[] };

const newId = () =>
  typeof crypto !== "undefined" && crypto.randomUUID
    ? crypto.randomUUID()
    : `v-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;

/**
 * Tim của album giao khách là MỘT danh sách chung trên máy chủ. Mở trang (hoặc
 * quay lại tab) thì đọc danh sách chung; bấm tim thì chỉ gửi phần vừa đổi. Trình
 * duyệt nhớ "bản máy chủ gần nhất" (`sent`) để biết còn gì chưa gửi — kể cả tim
 * khách đã thả từ trước khi có tính năng này. Mạng hỏng thì tim vẫn nằm trên máy.
 */
export function useHeartSync({
  slug, hearts, setHearts, access, enabled,
}: {
  slug: string;
  hearts: Set<string>;
  setHearts: Dispatch<SetStateAction<Set<string>>>;
  access?: string;
  enabled: boolean;
}) {
  const latest = useRef(hearts);
  const kick = useRef<(() => void) | null>(null);

  useEffect(() => {
    latest.current = hearts;
    // Gom các lần bấm liền nhau thành một lượt gửi.
    const timer = setTimeout(() => kick.current?.(), 700);
    return () => clearTimeout(timer);
  }, [hearts]);

  useEffect(() => {
    if (!enabled) return;
    const key = `mstudo-hearts-sync:${slug}`;
    const url = `/api/album/${slug}/hearts`;
    let sync: Sync = { id: newId(), sent: [] };
    try {
      const v = JSON.parse(localStorage.getItem(key) ?? "null");
      if (typeof v?.id === "string" && Array.isArray(v.sent)) sync = v as Sync;
    } catch {
      /* không đọc được → coi như chưa gửi gì */
    }
    const save = () => {
      try {
        localStorage.setItem(key, JSON.stringify(sync));
      } catch {
        /* chặn lưu trữ → chỉ nhớ trong phiên này */
      }
    };

    let gone = false;
    let busy = false;
    let ready = false; // đã đọc được danh sách chung — trước đó không gửi gì
    let wantPull = true;
    let lastPull = 0;
    let retry: ReturnType<typeof setTimeout> | undefined;

    async function pull(): Promise<boolean> {
      const res = await fetch(url, { cache: "no-store", headers: access ? { "x-album-access": access } : {} });
      if (!res.ok) return false;
      const server = (await res.json())?.hearts;
      if (!Array.isArray(server) || gone) return false;
      const before = sync.sent;
      const first = !ready;
      setHearts((mine) => {
        const next = mergeHearts(server, before, mine, first);
        return next.length === mine.size && next.every((id) => mine.has(id)) ? mine : new Set(next);
      });
      latest.current = new Set(mergeHearts(server, before, latest.current, first));
      sync = { id: sync.id, sent: server };
      save();
      ready = true;
      lastPull = Date.now();
      return true;
    }

    /** true = đã gửi hết, hoặc không có gì để gửi. */
    async function push(): Promise<boolean> {
      for (;;) {
        const { add, remove } = heartDiff(sync.sent, latest.current);
        if (!add.length && !remove.length) return true;
        const res = await fetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ visitor: sync.id, add, remove, access }),
          // Khách thả tim rồi đóng trang ngay: vẫn gửi nốt.
          keepalive: true,
        });
        if (!res.ok) return false;
        const sent = new Set(sync.sent);
        add.forEach((id) => sent.add(id));
        remove.forEach((id) => sent.delete(id));
        sync = { id: sync.id, sent: [...sent] };
        save();
      }
    }

    // Đọc và gửi luôn NỐI ĐUÔI nhau: bản đọc về không bao giờ cũ hơn bản vừa gửi.
    async function run() {
      if (busy || gone) return;
      busy = true;
      let ok = false;
      try {
        ok = true;
        if (wantPull || !ready) {
          ok = await pull();
          if (ok) wantPull = false;
        }
        if (ready) ok = (await push()) && ok;
      } catch {
        ok = false;
      }
      busy = false;
      clearTimeout(retry);
      if (!ok && !gone) retry = setTimeout(() => void run(), 20_000);
    }

    kick.current = () => void run();
    void run();

    const onVisible = () => {
      if (document.visibilityState === "visible" && Date.now() - lastPull > 5_000) wantPull = true;
      void run();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      gone = true;
      kick.current = null;
      clearTimeout(retry);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [slug, access, enabled, setHearts]);
}
