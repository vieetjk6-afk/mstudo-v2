/**
 * Phần THUẦN (không đụng database) của "Album từ máy studio": kiểu dữ liệu và
 * định dạng tên thư mục hợp đồng. Dùng chung cho máy chủ, trang cài đặt web
 * (xem trước tên) và kiểm thử (scripts/test-local-album.mjs).
 */

export type LinkMode = "drive" | "local";

/** Các ô studio ghép vào tên thư mục. */
export const FOLDER_TOKENS: { token: string; label: string }[] = [
  { token: "{ma}", label: "Mã hợp đồng" },
  { token: "{khach}", label: "Tên khách" },
  { token: "{sdt}", label: "Số điện thoại" },
  { token: "{ngay}", label: "Ngày chụp (06-12-2026)" },
  { token: "{nam}", label: "Năm chụp" },
  { token: "{thang}", label: "Tháng chụp (12)" },
  { token: "{tieude}", label: "Tiêu đề hợp đồng" },
];

/** Định dạng gợi ý. Mẫu đầu = tên đang dùng từ trước (không dấu). */
export const FOLDER_PRESETS: string[] = [
  "Hop dong {ma} - {khach} - {sdt}",
  "{ngay} {khach}",
  "{ma} {khach}",
  "{khach} - {sdt}",
  "{nam}-{thang} {khach} {ma}",
];

/** Bỏ dấu tiếng Việt (quyết định #12: tên thư mục không dấu). */
export function boDauTen(s: string): string {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/g, "d").replace(/Đ/g, "D");
}

export function validFolderFormat(f: unknown): f is string {
  return typeof f === "string" && f.trim().length > 0 && f.length <= 120 && /\{(ma|khach|sdt|ngay|nam|thang|tieude)\}/.test(f);
}

type C = { code?: string | null; client_name?: string | null; client_phone?: string | null; event_date?: string | null; title?: string | null };

/** Tên thư mục theo định dạng. "" nếu ra rỗng (chỗ gọi dùng tên mặc định). */
export function localFolderName(format: string, c: C): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(c.event_date || "");
  const vals: Record<string, string> = {
    ma: c.code || "",
    khach: c.client_name || "",
    sdt: c.client_phone || "",
    ngay: m ? `${m[3]}-${m[2]}-${m[1]}` : "",
    nam: m ? m[1] : "",
    thang: m ? m[2] : "",
    tieude: c.title || "",
  };
  const raw = format.replace(/\{(ma|khach|sdt|ngay|nam|thang|tieude)\}/g, (_, k: string) => vals[k] || "");
  return boDauTen(raw)
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, " ")
    .replace(/\s+/g, " ")
    // Ô trống để lại "- -" → gọn lại thành một dấu gạch.
    .replace(/(\s*-\s*){2,}/g, " - ")
    .replace(/^[\s\-_.]+|[\s\-_.]+$/g, "")
    .slice(0, 100)
    .trim();
}
