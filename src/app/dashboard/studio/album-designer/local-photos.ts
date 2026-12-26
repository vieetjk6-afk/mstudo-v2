/* ═══════════════════════════════════════════════════════════════════════════
   ẢNH TỪ MÁY của Thiết kế album. Ảnh gốc nằm trong IndexedDB của trình duyệt,
   không tải lên máy chủ (mỗi ảnh cỡ chục MB, kho file chung chỉ 1 GB). Album chỉ
   lưu mã `local:?id=…`; mã tính từ tên + dung lượng file nên mở ở máy khác, chọn
   lại đúng file đó là ảnh về đúng ô.
   ═══════════════════════════════════════════════════════════════════════════ */
import type { Lib, LocalMeta } from "./designer-core";

const PREFIX = "local:?id=";
const THUMB = 900;                       // cạnh dài hình hiện trên trang
const KEEP_MS = 90 * 24 * 3600 * 1000;   // không mở tới 90 ngày thì dọn
type Row = { id: string; name: string; w: number; h: number; thumb: Blob; file: Blob; at: number };

export const isLocalUrl = (u?: string | null): boolean => !!u?.startsWith(PREFIX);
export const localLib = (m: LocalMeta): Lib => ({ id: m.id, name: m.name, w: m.w, h: m.h, thumb: PREFIX + m.id, full: PREFIX + m.id });

/** cyrb53 — đủ phân biệt vài nghìn file, chạy được cả khi không có crypto.subtle */
export function localId(name: string, size: number): string {
  const s = `${name.normalize("NFC")}|${size}`;
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677); }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return `m${(4294967296 * (2097151 & b) + (a >>> 0)).toString(36)}`;
}

/* Ảnh đang mở trong phiên: hình nhỏ (blob URL) + file gốc */
const live = new Map<string, { url: string; file: Blob }>();
const MISSING = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200"><rect width="200" height="200" fill="#d9d4cc"/><text x="100" y="105" text-anchor="middle" font-family="sans-serif" font-size="15" fill="#5b554c">Thiếu ảnh từ máy</text></svg>')}`;
/** Địa chỉ để vẽ <img>: ảnh từ máy đổi sang blob URL, ảnh Drive giữ nguyên */
export const photoSrc = (u: string) => (isLocalUrl(u) ? live.get(u.slice(PREFIX.length))?.url ?? MISSING : u);
export const localFile = (u: string): Blob | null => live.get(u.slice(PREFIX.length))?.file ?? null;

let opening: Promise<IDBDatabase> | null = null;
function db(): Promise<IDBDatabase> {
  opening ??= new Promise<IDBDatabase>((res, rej) => {
    const r = indexedDB.open("mstudo-album-photos", 1);
    r.onupgradeneeded = () => { r.result.createObjectStore("photos", { keyPath: "id" }).createIndex("at", "at"); };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  }).catch((e) => { opening = null; throw e; });
  return opening;
}
async function run<T>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  const d = await db();
  return new Promise((res, rej) => {
    const t = d.transaction("photos", mode), r = f(t.objectStore("photos"));
    t.oncomplete = () => res(r ? r.result : undefined);
    t.onerror = t.onabort = () => rej(t.error);
  });
}

async function shrink(file: Blob): Promise<{ w: number; h: number; thumb: Blob }> {
  const url = URL.createObjectURL(file);
  try {
    const im = new Image();
    im.src = url;
    await im.decode();
    const w = im.naturalWidth, h = im.naturalHeight, k = Math.min(1, THUMB / Math.max(w, h));
    if (!w || !h) throw new Error("empty");
    const cv = document.createElement("canvas");
    cv.width = Math.max(1, Math.round(w * k)); cv.height = Math.max(1, Math.round(h * k));
    const x = cv.getContext("2d")!;
    x.imageSmoothingQuality = "high";
    x.drawImage(im, 0, 0, cv.width, cv.height);
    // PNG/WebP có thể trong suốt: giữ kênh trong suốt
    const thumb = await new Promise<Blob | null>((r) => cv.toBlob(r, file.type === "image/jpeg" ? "image/jpeg" : "image/webp", 0.85));
    cv.width = 0;
    if (!thumb) throw new Error("encode");
    return { w, h, thumb };
  } finally { URL.revokeObjectURL(url); }
}

const open = (r: Pick<Row, "id" | "thumb" | "file">) => { if (!live.has(r.id)) live.set(r.id, { url: URL.createObjectURL(r.thumb), file: r.file }); };

/** Nhận file từ máy. `bad`: file không đọc được; `unsaved`: số ảnh trình duyệt không còn chỗ giữ (chỉ dùng được tới khi đóng tab). */
export async function addLocalFiles(files: File[], onProgress: (done: number) => void): Promise<{ added: LocalMeta[]; bad: string[]; unsaved: number }> {
  const added: (LocalMeta | null)[] = files.map(() => null), bad: string[] = [];
  let unsaved = 0, next = 0, done = 0;
  await run("readwrite", (s) => {
    const c = s.index("at").openCursor(IDBKeyRange.upperBound(Date.now() - KEEP_MS));
    c.onsuccess = () => { const k = c.result; if (k) { k.delete(); k.continue(); } };
  }).catch(() => {});
  void navigator.storage?.persist?.().catch(() => false);
  const worker = async () => {
    while (next < files.length) {
      const i = next++, f = files[i], id = localId(f.name, f.size);
      try {
        const s = await shrink(f);
        // Lưu xong đọc lại từ kho: File gốc trỏ tới ổ đĩa, đổi tên hay rút thẻ nhớ là hỏng.
        let file: Blob = f;
        try {
          await run("readwrite", (st) => { st.put({ id, name: f.name, w: s.w, h: s.h, thumb: s.thumb, file: f, at: Date.now() } satisfies Row); });
          file = (await run<Row>("readonly", (st) => st.get(id)))?.file ?? f;
        } catch { unsaved++; }
        open({ id, thumb: s.thumb, file });
        added[i] = { id, name: f.name, w: s.w, h: s.h };
      } catch { bad.push(f.name); }
      onProgress(++done);
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  const seen = new Set<string>();
  return { added: added.filter((m): m is LocalMeta => !!m && !seen.has(m.id) && !!seen.add(m.id)), bad, unsaved };
}

/** Mở lại ảnh của album đã lưu; trả về những ảnh không có trên máy này. */
export async function openLocal(list: LocalMeta[]): Promise<LocalMeta[]> {
  const missing: LocalMeta[] = [];
  for (const m of list) {
    if (live.has(m.id)) continue;
    const r = await run<Row>("readonly", (s) => s.get(m.id)).catch(() => undefined);
    if (!r) { missing.push(m); continue; }
    open(r);
    await run("readwrite", (s) => { s.put({ ...r, at: Date.now() }); }).catch(() => {});
  }
  return missing;
}
