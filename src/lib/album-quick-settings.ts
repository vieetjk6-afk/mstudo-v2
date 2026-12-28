/* Cài đặt nhanh album trong MStudo Desktop — phần luật thuần (không đụng DB).
 *
 * App chỉ gửi những mục studio VỪA ĐỔI, nên mục khác sửa trên web cùng lúc không
 * bị đè. Cùng luật với màn album trên web (useAlbumEditor.saveSettings). */

export type QuickCaps = {
  /** Album đang ở giai đoạn giao khách → watermark là của ảnh giao, không có hạn mức chọn. */
  delivery: boolean;
  /** Gói cho đóng dấu watermark. */
  canWatermark: boolean;
};

export type QuickPatch = {
  title?: string;
  selection_limit?: number | null;
  download_enabled?: boolean;
  watermark_enabled?: boolean;
  watermark_delivery?: boolean;
  watermark_text?: string | null;
  status?: "published" | "draft";
};

const MAX_LIMIT = 100_000;
/** bcrypt chỉ dùng 72 byte đầu. */
const MAX_PASSWORD_BYTES = 72;

const has = (o: Record<string, unknown>, k: string) => Object.prototype.hasOwnProperty.call(o, k);

/**
 * Đổi dữ liệu app gửi thành cột bảng albums. `password`: undefined = không đổi,
 * null = gỡ, chuỗi = đặt mới (nơi gọi băm rồi mới lưu).
 */
export function quickSettingsPatch(
  body: Record<string, unknown>,
  caps: QuickCaps
): { patch: QuickPatch; password?: string | null } | { error: string } {
  const patch: QuickPatch = {};
  if (has(body, "title")) {
    const t = typeof body.title === "string" ? body.title.replace(/[\u0000-\u001f]/g, " ").trim().slice(0, 200) : "";
    if (!t) return { error: "bad_title" };
    patch.title = t;
  }
  if (has(body, "selectionLimit")) {
    const v = body.selectionLimit;
    if (v === null || v === 0) patch.selection_limit = null;
    else if (typeof v === "number" && Number.isInteger(v) && v > 0 && v <= MAX_LIMIT) patch.selection_limit = v;
    else return { error: "bad_limit" };
  }
  for (const k of ["download", "watermark", "published"]) {
    if (has(body, k) && typeof body[k] !== "boolean") return { error: "bad_request" };
  }
  if (has(body, "download")) patch.download_enabled = body.download as boolean;
  if (has(body, "published")) patch.status = body.published ? "published" : "draft";
  if (has(body, "watermark")) {
    if (body.watermark && !caps.canWatermark) return { error: "plan_watermark" };
    patch[caps.delivery ? "watermark_delivery" : "watermark_enabled"] = body.watermark as boolean;
  }
  if (has(body, "watermarkText")) {
    patch.watermark_text = typeof body.watermarkText === "string" ? body.watermarkText.trim().slice(0, 120) || null : null;
  }
  if (!has(body, "password")) return { patch };
  if (body.password === null) return { patch, password: null };
  const pw = typeof body.password === "string" ? body.password.trim() : "";
  if (!pw || new TextEncoder().encode(pw).length > MAX_PASSWORD_BYTES) return { error: "bad_password" };
  return { patch, password: pw };
}
