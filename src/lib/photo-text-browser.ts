"use client";

/**
 * ĐỌC CHỮ / SỐ BIB TRÊN ẢNH — CHẠY TRONG TRÌNH DUYỆT STUDIO.
 *
 * Cùng khuôn với quét khuôn mặt (@/lib/face-local-runner): máy chủ chỉ GIAO
 * VIỆC (ảnh nào còn chưa đọc) và NHẬN KẾT QUẢ (vài từ khoá mỗi ảnh). OCR chạy
 * bằng tesseract.js (WASM) ngay trên máy studio — không tốn CPU Vercel, và chỉ
 * chạy khi studio BẤM "Quét chữ" ở album sự kiện. Album cưới không ai bấm thì
 * không tốn gì cả.
 *
 * Cái giá, nói thẳng:
 *   • Lần đầu tải ~7 MB (lõi WASM + dữ liệu chữ), sau đó nằm trong cache.
 *   • ~0,5–2 giây một ảnh tuỳ máy → album 2.000 ảnh mất khoảng 20–60 phút. Dừng lúc
 *     nào cũng được: tiến độ là thứ MÁY CHỦ đã lưu, bấm lại là chạy tiếp.
 *   • OCR không hoàn hảo: số trên áo bị nhăn, che một nửa, chụp nghiêng sẽ bị
 *     sót. Đây là công cụ GIÚP khách tìm nhanh, không phải bảo đảm.
 *
 * Ảnh đọc ở bề rộng 1.600 px (thay vì 800 px như quét mặt): số BIB trong ảnh
 * toàn cảnh chỉ cao vài chục điểm ảnh, ở 800 px thì OCR không còn đọc nổi.
 */

import { directBytesUrl, rawImageUrl } from "@/lib/drive";
import { nhiPhanCucBo, PSM_CA_ANH, PSM_MOT_DONG, timVungChu, tuKhoaTuOcr, type Hop, type TuOcr } from "@/lib/photo-text";

export const OCR_WIDTH = 1600;
/** Mỗi lô gửi lên (máy chủ nhận tối đa LO_TOI_DA ở route). */
const LO_GUI = 20;
/** Ngần này ảnh hỏng LIÊN TIẾP thì dừng: gần như chắc là mất mạng / Drive chặn. */
const HONG_LIEN_TIEP = 6;

type TessWorker = Awaited<ReturnType<typeof import("tesseract.js")["createWorker"]>>;
let workerP: Promise<TessWorker> | null = null;

/** Nạp OCR một lần cho cả phiên. Mọi tài nguyên tự phục vụ từ /ocr (CSP chặn CDN). */
export function napOcr(onPct?: (pct: number) => void): Promise<TessWorker> {
  if (!workerP) {
    workerP = (async () => {
      const T = await import("tesseract.js");
      const w = await T.createWorker("eng", T.OEM.LSTM_ONLY, {
        workerPath: "/ocr/worker.min.js",
        corePath: "/ocr",
        langPath: "/ocr",
        gzip: true,
        // Worker từ blob: bị CSP `script-src 'self'` chặn — nạp thẳng file cùng miền.
        workerBlobURL: false,
        logger: (m) => {
          if (onPct && typeof m.progress === "number" && /load|initializ/i.test(m.status)) onPct(Math.round(m.progress * 100));
        },
      });
      return w;
    })();
    workerP.catch(() => {
      workerP = null; // lần sau thử nạp lại
    });
  }
  return workerP;
}

/** Tắt worker (giải phóng ~100 MB bộ nhớ WASM) khi studio rời trang. */
export async function tatOcr(): Promise<void> {
  const p = workerP;
  workerP = null;
  if (p) await (await p).terminate().catch(() => {});
}

async function taiCoHan(url: string, init: RequestInit, signal: AbortSignal): Promise<Response> {
  const ctrl = new AbortController();
  const huy = () => ctrl.abort();
  signal.addEventListener("abort", huy);
  const timer = setTimeout(huy, 25_000);
  try {
    return await fetch(url, { ...init, signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", huy);
  }
}

/** Tải ảnh để đọc chữ: thẳng từ Google nếu được (không qua Vercel), không thì qua /api/img. */
export async function taiAnhOcr(driveFileId: string, signal: AbortSignal): Promise<Blob | null> {
  const thang = directBytesUrl(driveFileId, OCR_WIDTH);
  if (thang) {
    try {
      const r = await taiCoHan(thang, { mode: "cors", credentials: "omit" }, signal);
      if (r.ok && (r.headers.get("content-type") ?? "").startsWith("image/")) return await r.blob();
    } catch {
      if (signal.aborted) return null;
    }
  }
  try {
    const r = await taiCoHan(`${rawImageUrl(driveFileId, OCR_WIDTH)}&quet=1`, { credentials: "same-origin" }, signal);
    if (r.ok && (r.headers.get("content-type") ?? "").startsWith("image/")) return await r.blob();
  } catch {
    /* mạng lỗi — người gọi đếm là hỏng tạm */
  }
  return null;
}

type KhoiOcr = { paragraphs?: { lines?: { words?: { text: string; confidence: number }[] }[] }[] };

/**
 * Ảnh → canvas ĐÃ LÀM SẠCH cho OCR (mức xám rồi nhị phân hoá cục bộ —
 * @/lib/photo-text → nhiPhanCucBo, lý do ở đó) kèm các vùng trông giống dòng
 * chữ (timVungChu). Ảnh rộng hơn OCR_WIDTH được thu về OCR_WIDTH.
 */
export async function lamSach(anh: Blob | HTMLCanvasElement): Promise<{ cv: HTMLCanvasElement; vung: Hop[] }> {
  const src = anh instanceof Blob ? await createImageBitmap(anh) : anh;
  const tiLe = Math.min(1, OCR_WIDTH / src.width);
  const W = Math.max(1, Math.round(src.width * tiLe));
  const H = Math.max(1, Math.round(src.height * tiLe));
  const cv = document.createElement("canvas");
  cv.width = W;
  cv.height = H;
  const g = cv.getContext("2d", { willReadFrequently: true })!;
  g.drawImage(src, 0, 0, W, H);
  if ("close" in src) src.close();
  const im = g.getImageData(0, 0, W, H);
  const d = im.data;
  const xam = new Uint8ClampedArray(W * H);
  for (let i = 0; i < xam.length; i++) xam[i] = 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2];
  const bw = nhiPhanCucBo(xam, W, H);
  for (let i = 0; i < bw.length; i++) d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = bw[i];
  g.putImageData(im, 0, 0);
  return { cv, vung: timVungChu(bw, W, H) };
}

/**
 * Đọc một ảnh → từ khoá đã chuẩn hoá (@/lib/photo-text).
 *
 * Một lượt cả ảnh (băng rôn, biển hiệu) + một lượt "một dòng" cho từng vùng
 * trông giống dòng chữ (số BIB của từng người). Vùng là ô cắt nhỏ nên mỗi lượt
 * chỉ vài chục mili-giây.
 */
export async function docChu(anh: Blob | HTMLCanvasElement): Promise<{ tuKhoa: string[]; tu: TuOcr[] }> {
  const w = await napOcr();
  const { cv, vung } = await lamSach(anh);
  const tu: TuOcr[] = [];
  const gom = (data: unknown) => {
    for (const b of ((data as { blocks?: KhoiOcr[] | null }).blocks ?? []) as KhoiOcr[])
      for (const p of b.paragraphs ?? []) for (const l of p.lines ?? []) for (const x of l.words ?? []) tu.push({ text: x.text, confidence: x.confidence });
  };
  await w.setParameters({ tessedit_pageseg_mode: PSM_CA_ANH as never });
  gom((await w.recognize(cv, {}, { blocks: true, text: false })).data);
  if (vung.length) {
    await w.setParameters({ tessedit_pageseg_mode: PSM_MOT_DONG as never });
    for (const v of vung) gom((await w.recognize(cv, { rectangle: { left: v.x, top: v.y, width: v.w, height: v.h } }, { blocks: true, text: false })).data);
  }
  return { tuKhoa: tuKhoaTuOcr(tu), tu };
}

/* ───────────────────────── Vòng quét cả album ───────────────────────── */

export type TienDoChu = { tong: number; daQuet: number; coChu: number };
export type ViecChu = TienDoChu & { anh: { id: string; drive_file_id: string }[] };
type KetQuaMot = { photoId: string; tuKhoa: string[] };

const urlCua = (albumId: string) => `/api/albums/${albumId}/text-local`;

/** Tiến độ + một trang ảnh còn chưa đọc chữ. Ném Error(mã lỗi máy chủ). */
export async function taiViecChu(albumId: string): Promise<ViecChu> {
  const r = await fetch(urlCua(albumId), { cache: "no-store" });
  const d = (await r.json().catch(() => ({}))) as Partial<ViecChu> & { ok?: boolean; error?: string };
  if (!d.ok) throw new Error(d.error || `http-${r.status}`);
  return d as ViecChu;
}

async function guiLo(albumId: string, lo: KetQuaMot[]): Promise<TienDoChu> {
  const r = await fetch(urlCua(albumId), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ketQua: lo }),
  });
  const d = (await r.json().catch(() => ({}))) as Partial<TienDoChu> & { ok?: boolean; error?: string };
  if (!d.ok) throw new Error(d.error || `http-${r.status}`);
  return { tong: d.tong ?? 0, daQuet: d.daQuet ?? 0, coChu: d.coChu ?? 0 };
}

/** Xoá dữ liệu chữ cả album để quét lại từ đầu. */
export async function xoaChuAlbum(albumId: string): Promise<void> {
  const r = await fetch(urlCua(albumId), { method: "DELETE" });
  const d = (await r.json().catch(() => ({}))) as { ok?: boolean; error?: string };
  if (!d.ok) throw new Error(d.error || `http-${r.status}`);
}

export type PatchChu = { phase?: "nap" | "quet" | "xong"; napPct?: number; tienDo?: TienDoChu; dang?: string | null };

/**
 * Đọc chữ mọi ảnh còn lại của album, gửi kết quả theo lô. Trả khi xong, khi
 * `signal` huỷ, hoặc ném lỗi (mã máy chủ / "mang_loi").
 */
export async function quetChuAlbum(albumId: string, onPatch: (p: PatchChu) => void, signal: AbortSignal): Promise<TienDoChu> {
  let viec = await taiViecChu(albumId);
  let tienDo: TienDoChu = { tong: viec.tong, daQuet: viec.daQuet, coChu: viec.coChu };
  onPatch({ tienDo });
  if (!viec.anh.length) {
    onPatch({ phase: "xong" });
    return tienDo;
  }
  onPatch({ phase: "nap", napPct: 0 });
  await napOcr((pct) => onPatch({ napPct: pct }));
  onPatch({ phase: "quet" });

  let hong = 0;
  const lo: KetQuaMot[] = [];
  const gui = async () => {
    if (!lo.length) return;
    tienDo = await guiLo(albumId, lo.splice(0));
    onPatch({ tienDo });
  };
  while (viec.anh.length && !signal.aborted) {
    for (const a of viec.anh) {
      if (signal.aborted) break;
      onPatch({ dang: a.drive_file_id });
      const blob = await taiAnhOcr(a.drive_file_id, signal);
      if (signal.aborted) break;
      if (!blob) {
        if (++hong >= HONG_LIEN_TIEP) {
          await gui().catch(() => {});
          throw new Error("mang_loi");
        }
        continue; // để lượt sau thử lại tấm này
      }
      hong = 0;
      try {
        lo.push({ photoId: a.id, tuKhoa: (await docChu(blob)).tuKhoa });
      } catch {
        lo.push({ photoId: a.id, tuKhoa: [] }); // ảnh hỏng: ghi "không có chữ" để khỏi thử mãi
      }
      if (lo.length >= LO_GUI) await gui();
      // Nhường luồng chính một nhịp để trang không đơ.
      await new Promise((r) => setTimeout(r, 0));
    }
    await gui();
    if (signal.aborted) break;
    const truoc = viec.anh.map((x) => x.id).join();
    viec = await taiViecChu(albumId);
    // Trang mới y hệt trang cũ (toàn tấm tải hỏng) → dừng, đừng quay vòng mãi.
    if (viec.anh.map((x) => x.id).join() === truoc) break;
  }
  onPatch({ phase: "xong", dang: null });
  return tienDo;
}
