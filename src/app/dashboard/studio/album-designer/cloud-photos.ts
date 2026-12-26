"use client";

/* Tải ảnh từ máy lên Drive mstudo trong lúc làm album: xin phiên theo đợt, rồi
   PUT thẳng file lên Google (byte không qua máy chủ mstudo). */
import { localFile, localLib } from "./local-photos";
import type { LocalMeta } from "./designer-core";

const BATCH = 9, PARALLEL = 3, TRIES = 3;
export type CloudError = "drive_not_connected" | "drive_full" | "failed";

export async function uploadPhotos(
  list: LocalMeta[], signal: AbortSignal, onDone: (id: string, driveId: string) => void,
): Promise<{ failed: string[]; error: CloudError | null }> {
  let left = list, error: CloudError | null = null;
  for (let t = 0; t < TRIES && left.length && !signal.aborted; t++) {
    if (t) await new Promise((r) => setTimeout(r, 1500 * t));
    const again: LocalMeta[] = [];
    for (let i = 0; i < left.length && !signal.aborted; i += BATCH) {
      const part = left.slice(i, i + BATCH), files = part.map((m) => localFile(localLib(m).full));
      let urls: (string | null)[] = [];
      try {
        const res = await fetch("/api/album-designer/upload", {
          method: "POST", headers: { "Content-Type": "application/json" }, signal,
          body: JSON.stringify({ files: part.map((m, k) => ({ name: m.name, type: files[k]?.type || "image/jpeg", size: files[k]?.size ?? 0 })) }),
        });
        const d = await res.json();
        // Chưa nối Drive / Drive đầy: thử lại cũng vậy, dừng luôn.
        if (d.error === "drive_not_connected" || d.error === "drive_full") return { failed: [...again, ...left.slice(i)].map((m) => m.id), error: d.error };
        urls = d.sessions ?? [];
      } catch { /* mất mạng: cả đợt thử lại ở vòng sau */ }
      let next = 0;
      const worker = async () => {
        while (next < part.length && !signal.aborted) {
          const k = next++, url = urls[k], file = files[k];
          try {
            if (!url || !file) throw new Error("no_session");
            const res = await fetch(url, { method: "PUT", body: file, headers: { "Content-Type": file.type || "image/jpeg" }, signal });
            const id = res.ok ? ((await res.json()) as { id?: string }).id : null;
            if (!id) throw new Error("upload_failed");
            onDone(part[k].id, id);
          } catch { again.push(part[k]); }
        }
      };
      await Promise.all(Array.from({ length: PARALLEL }, worker));
    }
    left = again;
  }
  if (left.length) error = "failed";
  return { failed: left.map((m) => m.id), error };
}
