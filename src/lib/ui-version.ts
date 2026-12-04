/* GIAO DIỆN — khung mới là giao diện DUY NHẤT.
 *
 * Giao diện cũ đã bỏ: mọi studio và mọi trang khách luôn vẽ khung mới (tài
 * khoản thường không có khu studio thì giữ khung header cũ — xem resolveUi). Cookie
 * "mstudo_ui" còn sót trong trình duyệt (ai từng chọn "v1") bị bỏ qua. Module
 * THƯỜNG, cố ý KHÔNG "use client" (giống theme-boot.ts): layout server đọc các
 * hằng ở đây ngay lần render đầu.
 */

/** Cookie lưu lựa chọn của người dùng: "v2" = giao diện mới, "v1" = bản cũ. */
export const UI_COOKIE = "mstudo_ui";
/** Cookie lưu màu chủ đạo người dùng chọn (khoá trong ACCENTS, không phải mã màu). */
export const ACCENT_COOKIE = "mstudo_accent";
/** Một năm — lựa chọn giao diện là thứ chọn một lần rồi để đó. */
export const UI_COOKIE_MAX_AGE = 60 * 60 * 24 * 365;

export type UiState = {
  /** Được dùng giao diện mới — luôn đúng (giữ trường cho các chỗ đọc cũ). */
  eligible: boolean;
  /** Đang vẽ giao diện mới — luôn đúng. */
  active: boolean;
};

/**
 * Giao diện cho một người: khung mới cho MỌI tài khoản có khu studio (có gói
 * studio, admin, nhân viên studio). Tài khoản thường (tier "none") không có khung
 * studio — DashboardChrome vẽ header cũ cho họ — nên các trang của họ cũng phải
 * vẽ bản cũ, nếu không component V2 nằm ngoài lớp .ui-v2 và mất hết kiểu.
 */
export function resolveUi(coKhuStudio: boolean): UiState {
  return { eligible: coKhuStudio, active: coKhuStudio };
}

/**
 * Bảng màu chủ đạo người dùng tự chọn. Lưu KHOÁ chứ không lưu mã màu: giá trị
 * cookie đi thẳng vào style của khung, nên chỉ nhận đúng những khoá có ở đây —
 * cookie bị sửa tay thành chuỗi lạ cũng không chen được CSS nào vào trang.
 */
export const ACCENTS = [
  { key: "blue", label: "Xanh dương", hex: "#0b5cc4" },
  { key: "sky", label: "Xanh trời", hex: "#0284c7" },
  { key: "green", label: "Xanh ngọc", hex: "#1e9e72" },
  { key: "violet", label: "Tím", hex: "#7c3aed" },
  { key: "pink", label: "Hồng", hex: "#d63384" },
  { key: "red", label: "Đỏ đô", hex: "#b42335" },
  { key: "orange", label: "Cam", hex: "#d9580d" },
  { key: "slate", label: "Xanh than", hex: "#3b4a5e" },
] as const;

export type AccentKey = (typeof ACCENTS)[number]["key"];
export const DEFAULT_ACCENT: AccentKey = "blue";

export function accentKey(v: string | undefined | null): AccentKey {
  return (ACCENTS.find((a) => a.key === v)?.key ?? DEFAULT_ACCENT) as AccentKey;
}

export function accentHex(key: AccentKey): string {
  return ACCENTS.find((a) => a.key === key)!.hex;
}
