import type { UpgradePaymentStatus } from "@/lib/upgrade-payment";

export type Role = "admin" | "photographer";

export interface Profile {
  id: string;
  email: string;
  full_name: string | null;
  role: Role;
  max_albums: number | null;
  monthly_album_limit: number | null;
  can_zip: boolean;
  can_notes: boolean;
  can_galleries: boolean;
  compress_daily_limit: number | null;
  compress_picker_limit: number | null;
  can_watermark_pro: boolean;
  plan: "free" | "basic" | "photographer" | "photographer_plus" | "studio";
  plan_cycle: string | null;
  plan_expires_at: string | null;
  trial_used_at: string | null;
  /** Lần đầu được gán gói tháng/năm (đã từng mua gói → không dùng thử được nữa). */
  paid_plan_at?: string | null;
  studio_owner_id: string | null;
  studio_role: string | null;
  is_active: boolean;
  // Bộ đếm hoạt động — chỉ máy chủ ghi (xem lib/activity.ts và
  // api/activity/ping). active_days đếm số NGÀY khác nhau có mở app, không phải
  // số lượt; visit_count đếm phiên để so sánh với nó.
  last_active_at: string | null;
  last_active_day: string | null;
  active_days: number;
  visit_count: number;
  created_at: string;
}

/**
 * Phần hồ sơ mà khung dashboard (DashboardChrome → StudioShell / DashboardHeader)
 * cần ở TRÌNH DUYỆT. Layout chỉ đưa đúng chừng này xuống client: hồ sơ đầy đủ
 * (`select("*")`) còn mang google_refresh_token, booking_token, calendar_token,
 * crew_token… — mọi prop của client component đều bị in nguyên vào HTML/RSC
 * payload của MỌI trang dashboard.
 */
export type ChromeProfile = Pick<
  Profile,
  "id" | "email" | "full_name" | "role" | "plan" | "plan_expires_at" | "studio_owner_id" | "studio_role"
>;

export type AlbumStatus = "draft" | "published";

export interface Album {
  id: string;
  owner_id: string;
  /** Người nhận Zalo đã nhớ cho album (migrations/zalo_nguoi_nhan.sql) — tuỳ chọn. */
  zalo_uid?: string | null;
  zalo_name?: string | null;
  zalo_self?: string | null;
  slug: string;
  title: string;
  description: string | null;
  cover_url: string | null;
  password_hash: string | null;
  selection_limit: number | null;
  watermark_enabled: boolean;
  watermark_text: string | null;
  download_enabled: boolean;
  /** Link thư mục ảnh gốc studio tự dán (migrations/link_anh_goc_album.sql). */
  original_url?: string | null;
  status: AlbumStatus;
  is_showcase: boolean;
  is_pinned: boolean;
  kind: string | null;
  // Delivery-gallery fields (is_gallery = true)
  is_gallery: boolean;
  client_name: string | null;
  client_phone: string | null;
  event_date: string | null;
  category: string | null;
  category_label: string | null;
  gallery_pinned: boolean;
  // Unified project model: which phase the client link currently exposes, and a
  // separate watermark toggle for the delivery phase.
  phase: AlbumPhase;
  watermark_delivery: boolean;
  // Vòng đời lưu trữ ảnh gốc trên Drive. delivered_at = lần đầu chuyển sang
  // giai đoạn giao khách; storage_until = ngày studio dự định dọn ảnh gốc
  // (null = giữ vô hạn). Xem lib/storage-lifecycle.ts.
  delivered_at: string | null;
  storage_until: string | null;
  storage_notice_at: string | null;
  created_at: string;
  updated_at: string;
}

// A project moves from "selection" (client picks originals) to "delivery"
// (client downloads finished photos). Each album_source is tagged with the
// stage it belongs to.
export type AlbumPhase = "selection" | "delivery";
export type SourceStage = "selection" | "delivery";

// Gallery categories are free-text, entered per studio (saved & suggested from
// the user's own past galleries). "video" is the one reserved value — galleries
// tagged with it appear under the Video tab on the public browse page.
export const VIDEO_CATEGORY = "video";

export interface Feedback {
  id: string;
  album_id: string | null;
  client_name: string | null;
  rating: number | null;
  content: string;
  /** Chỉ bản đã duyệt mới lên website studio. Đánh giá mới mặc định CHƯA duyệt. */
  approved: boolean;
  /** Studio trả lời — hiện CÔNG KHAI ngay dưới đánh giá. */
  reply: string | null;
  replied_at: string | null;
  /** Studio đã QUYẾT cho hiện hay ẩn. Cùng với `approved` nó tách ba trạng thái
   *  mà một cột boolean không tách được: chờ duyệt (chưa quyết) · đang hiện ·
   *  đã ẩn (đã quyết là không cho hiện). */
  moderated_at: string | null;
  created_at: string;
}

/** Một đánh giá kèm album mà nó thuộc về — dạng màn quản lý đọc ra.
 *  Chủ studio xác định qua `album.owner_id` (đúng đường mà RLS đang dùng), nên
 *  bảng feedback không cần cột owner_id trùng nghĩa. */
export interface ReviewRow extends Feedback {
  album: { id: string; slug: string; title: string | null; client_name: string | null } | null;
}

/** Album đã giao nhưng khách chưa đánh giá — để studio bấm xin một câu. */
export interface AwaitingReviewAlbum {
  id: string;
  slug: string;
  title: string | null;
  client_name: string | null;
  created_at: string;
}

/** Điểm trung bình + số đánh giá đã duyệt. Dùng ở màn Tổng quan và màn Đánh giá. */
export function reviewScore(rows: { rating: number | null; approved: boolean }[]): {
  avg: number | null;
  rated: number;
  pending: number;
} {
  // Chỉ tính bản ĐÃ DUYỆT: điểm trung bình là con số studio khoe với khách, mà
  // khách chỉ thấy bản đã duyệt — hai con số phải khớp nhau.
  const ratings = rows.filter((r) => r.approved && typeof r.rating === "number").map((r) => r.rating as number);
  const pending = rows.filter((r) => !r.approved).length;
  if (ratings.length === 0) return { avg: null, rated: 0, pending };
  return { avg: ratings.reduce((a, b) => a + b, 0) / ratings.length, rated: ratings.length, pending };
}

export interface SiteSettings {
  id: number;
  profile_name: string;
  profile_role: string;
  profile_location: string;
  profile_bio: string;
  profile_avatar_url: string | null;
  profile_cover_url: string | null;
  stat_years: number;
  contact_phone: string;
  contact_email: string;
  contact_instagram: string;
  contact_facebook: string | null;
  contact_tiktok: string | null;
  contact_youtube: string | null;
  contact_address: string;
  contact_hours: string;
  site_title: string | null;
  site_description: string | null;
  favicon_url: string | null;
  featured_images: string[] | null;
  basic_discount_percent: number;
  price_basic_month: number;
  price_basic_year: number;
  price_studio_month: number;
  price_studio_year: number;
  price_photographer_month: number;
  price_photographer_year: number;
  price_photographer_plus_month: number;
  price_photographer_plus_year: number;
  studio_promo_percent: number;
  studio_discount_percent: number;
  photographer_discount_percent: number;
  photographer_plus_discount_percent: number;
  // Giảm giá riêng theo chu kỳ (tháng / năm) cho từng gói.
  basic_discount_month_percent: number;
  basic_discount_year_percent: number;
  photographer_discount_month_percent: number;
  photographer_discount_year_percent: number;
  photographer_plus_discount_month_percent: number;
  photographer_plus_discount_year_percent: number;
  studio_discount_month_percent: number;
  studio_discount_year_percent: number;
  // Tài khoản NHẬN tiền của MStudo — nguồn của mã QR trang thanh toán gói.
  pay_bank_bin: string | null;
  pay_bank_account: string | null;
  pay_bank_holder: string | null;
  pay_bank_name: string | null;
  landing_hero_title: string | null;
  landing_hero_sub: string | null;
  landing_hero_badge: string | null;
  landing_hero_note: string | null;
  upgrade_content: unknown | null;
  feature_flags: Record<string, string> | null; // cờ tính năng: { story: "coming_soon" }
  updated_at: string;
}

export interface DiscountCode {
  id: string;
  code: string;
  percent: number;
  plan: string | null;
  active: boolean;
  max_uses: number | null;
  used_count: number;
  expires_at: string | null;
  cycle: string | null;
  trial_days: number | null;
  created_at: string;
}

export interface UpgradeRequest {
  id: string;
  user_id: string | null;
  email: string | null;
  note: string | null;
  plan: string | null;
  cycle: string | null;
  discount_code: string | null;
  phone: string | null;
  amount: number | null;
  /** Số tiền CHỐT phía máy chủ — số in lên mã QR và số admin đối chiếu. */
  payment_amount: number | null;
  /** Nội dung chuyển khoản riêng của yêu cầu này ("MS-4K7Q"). */
  payment_code: string | null;
  payment_status: UpgradePaymentStatus;
  declared_at: string | null;
  reviewed_at: string | null;
  reviewed_by: string | null;
  review_note: string | null;
  handled: boolean;
  created_at: string;
}

export type SourceKind = "file" | "folder";

export interface AlbumSource {
  id: string;
  album_id: string;
  name: string;
  drive_url: string;
  kind: SourceKind;
  stage: SourceStage;
  position: number;
  created_at: string;
}

export interface Photo {
  id: string;
  album_id: string;
  source_id: string | null;
  drive_file_id: string;
  name: string;
  position: number;
  is_video: boolean;
  created_at: string;
}

export interface Selection {
  id: string;
  album_id: string;
  photo_id: string;
  photo_name: string;
  session_id: string;
  client_name: string | null;
  client_note: string | null;
  photographer_note: string | null;
  created_at: string;
}

// Ảnh khách bấm "không thích" trong album chọn ảnh — ẩn khỏi lưới chọn, hiện ở
// tab riêng, và là danh sách studio dùng để xoá file trên link Drive gốc.
export interface Dislike {
  id: string;
  album_id: string;
  photo_id: string;
  photo_name: string;
  session_id: string;
  client_note: string | null;
  created_at: string;
}

// ── Studio module (studio.mstudo.com) ──────────────────────────────────────

export type ShootType =
  | "photo"
  | "video"
  | "psc"
  | "makeup"
  | "rental"
  | "prewedding"
  | "wedding"
  | "other"
  | "both"; // legacy
export type ContractStatus =
  | "draft"
  | "sent"
  | "approved"
  | "in_progress"
  | "post_production"
  | "completed"
  | "cancelled";
/** Bảy vai trò có sẵn của app. */
export type BuiltinCrewRole = "photographer" | "cameraman" | "makeup" | "hair" | "assistant" | "editor" | "other";
/**
 * Vai trò của một thợ: vai trò có sẵn HOẶC khoá vai trò studio tự đặt
 * (`c_xxxx`, bảng studio_crew_roles). `string & {}` giữ được gợi ý gõ của bảy
 * khoá có sẵn. Muốn ra chữ hiển thị thì đi qua `crewRoleLabel` (lib/crew-roles),
 * đừng tra thẳng CREW_ROLE_LABEL — khoá tự đặt không có trong đó.
 */
export type CrewRole = BuiltinCrewRole | (string & {});
export type CrewStatus = "pending" | "accepted" | "declined";

export interface StudioService {
  id: string;
  owner_id: string;
  name: string;
  clauses: string;
  position: number;
  active: boolean;
  created_at: string;
}

export interface StudioContract {
  id: string;
  owner_id: string;
  /** Người nhận Zalo đã nhớ cho khách của hợp đồng (migrations/zalo_nguoi_nhan.sql).
   *  Tuỳ chọn: database chưa chạy SQL thì không có. */
  zalo_uid?: string | null;
  zalo_name?: string | null;
  zalo_self?: string | null;
  code: string | null;
  title: string;
  client_name: string | null;
  client_phone: string | null;
  client_email: string | null;
  /** Mã số mở trang khách khi khách không dùng điện thoại (migrations/ma_so_mo_hop_dong.sql). */
  client_passcode?: string | null;
  /** Studio đã bỏ mật khẩu SĐT (chỉ có tác dụng khi `completed`). Từ migrations/bo_mat_khau_hop_dong.sql. */
  portal_open?: boolean | null;
  /** Tên cô dâu / chú rể (migrations/hop_dong_yeu_cau_studio.sql). */
  bride_name?: string | null;
  groom_name?: string | null;
  /** SĐT + địa chỉ cô dâu / chú rể (migrations/dat_lich_chi_tiet.sql). */
  bride_phone?: string | null;
  bride_address?: string | null;
  groom_phone?: string | null;
  groom_address?: string | null;
  shoot_type: ShootType;
  service_id: string | null;
  event_date: string | null;
  event_time: string | null;
  /** Tên tự đặt + ghi chú của ngày chính (migrations/hop_dong_yeu_cau_studio.sql). */
  event_label?: string | null;
  event_note?: string | null;
  location: string | null;
  /** Huỷ lúc nào / vì sao (migrations/contract_cancel_reschedule.sql). */
  cancelled_at?: string | null;
  cancel_reason?: string | null;
  status: ContractStatus;
  deposit: number;
  note: string | null;
  client_token: string;
  client_signed_name: string | null;
  client_signature: string | null;
  client_signed_at: string | null;
  studio_signed_name: string | null;
  studio_signature: string | null;
  studio_signed_at: string | null;
  gallery_album_id: string | null;
  client_viewed_at: string | null;
  assigned_to: string | null;
  delivery_due: string | null;
  client_messenger: string | null;
  selection_album_id: string | null;
  /** Chế độ album: "desktop" (album mặc định, đồng bộ từ mstudo desktop) | "manual"
   *  (nhập link ảnh riêng) | null = hợp đồng cũ (migrations/che_do_album_hop_dong.sql). */
  album_mode?: "desktop" | "manual" | null;
  /** Link album / video hoàn thiện dán tay (migrations/contract_final_links.sql). */
  final_album_url?: string | null;
  final_video_urls?: string | null;
  /** Link thư mục toàn bộ file gốc (migrations/contract_final_originals.sql). */
  final_originals_url?: string | null;
  /** Số ảnh in hợp đồng tặng khách (migrations/anh_in_tang.sql). Trống/0 = không tặng. */
  print_quota?: number | null;
  source: string | null;
  brief_concept: string | null;
  brief_outfit: string | null;
  brief_refs: string | null;
  brief_note: string | null;
  /** Ghi chú nội bộ của studio — KHÔNG đưa ra API cổng khách. Có thể thiếu khi DB chưa chạy migration. */
  internal_note?: string | null;
  /** Voucher ưu đãi: null theo chương trình · 0 tắt · n% riêng (studio_voucher_program.sql). */
  loyalty_percent?: number | null;
  brief_submitted_at: string | null;
  chosen_quote_option_id: string | null;
  chosen_quote_at: string | null;
  intake_token: string | null;
  intake: ContractIntake | null;
  intake_submitted_at: string | null;
  /**
   * Tự tặng thiệp cưới online trước ngày cưới (luật `gift_invitation`):
   * true = tặng, false = không tặng, null/undefined = theo gói (phóng sự cưới thì tặng).
   * Có từ migrations/thiep_tang_tu_dong.sql — chưa chạy thì không có cột.
   */
  gift_invitation?: boolean | null;
  /**
   * Tắt HẲN tặng thiệp cho hợp đồng này (không tự tạo/gửi, ẩn khỏi cổng khách).
   * Có từ migrations/thiep_tuy_chon_hop_dong.sql — chưa chạy thì coi như false.
   */
  gift_invitation_off?: boolean | null;
  /** Tự tặng thiệp: có nhắn link qua Zalo không. Thiếu cột / null = có. */
  gift_invitation_zalo?: boolean | null;
  /**
   * Kế hoạch cưới trên cổng khách (/portal/<token>/ke-hoach): true = bật,
   * false = tắt, null/undefined = theo gói (gói cưới thì bật).
   * Có từ migrations/ke_hoach_cuoi.sql — chưa chạy thì không có cột.
   */
  wedding_planner?: boolean | null;
  /**
   * Khách tự ghép layout ảnh đăng mạng xã hội trong album giao khách (chỉ gói
   * Photographer Plus / Studio). Mặc định BẬT khi tạo hợp đồng. Có từ
   * migrations/ghep_layout.sql — chưa chạy thì không có cột.
   */
  collage_enabled?: boolean | null;
  /** Cơ sở thực hiện hợp đồng. null = chưa gán chi nhánh. */
  branch_id: string | null;
  created_at: string;
  updated_at: string;
}

/**
 * Vị trí khách chọn trong form điền thông tin. Có thể là toạ độ (ghim trên
 * bản đồ / GPS) hoặc chỉ là link Google Maps khách dán vào (khi đó lat/lng = null).
 * mapUrl luôn có để studio bấm mở chỉ đường.
 */
export interface IntakeLocation {
  lat: number | null;
  lng: number | null;
  mapUrl: string;
}

/** Dữ liệu form điền thông tin trước buổi chụp (lưu ở studio_contracts.intake). */
export interface ContractIntake {
  type: "psc" | "generic";
  bride?: { name?: string; phone?: string; makeup_time?: string; ceremony_time?: string; location?: IntakeLocation | null };
  groom?: { name?: string; phone?: string; depart_time?: string; ceremony_time?: string; location?: IntakeLocation | null };
  reception?: { time?: string; location?: IntakeLocation | null };
  contact_name?: string;
  contact_phone?: string;
  start_time?: string;
  location?: IntakeLocation | null;
  note?: string;
}

/**
 * Buổi chụp có phải kiểu "cô dâu & chú rể" (cưới / phóng sự cưới) không, để
 * quyết định form khách điền hiện 2 phần Nhà gái/Nhà trai hay bản thông thường.
 *
 * Nhận diện theo shoot_type LEGACY *và* tên dịch vụ studio tự đặt — vì khi chọn
 * một "Loại dịch vụ" tùy biến thì shoot_type luôn bị đưa về "other", nên chỉ
 * dựa vào shoot_type là không đủ (khách chọn dịch vụ tên "PSC" vẫn ra bản rút gọn).
 * Prewedding là buổi chụp đôi một địa điểm → KHÔNG dùng form 2 nhà.
 */
export function intakeIsWedding(shootType?: string | null, serviceName?: string | null): boolean {
  const hay = `${shootType || ""} ${serviceName || ""}`.toLowerCase();
  if (/pre[\s-]?wedding|pre[\s-]?wed|prewedding|pre[\s-]?cư/.test(hay)) return false;
  return /psc|cưới|wedding|đón dâu|rước dâu|vu quy|tân hôn|thành hôn|cô dâu|chú rể/.test(hay);
}

// Nhãn nguồn khách nằm ở @/lib/lead-source (cùng chỗ với logic đoán nguồn).
// Cố ý KHÔNG xuất lại ở đây: file này phải TỰ ĐỨNG MỘT MÌNH ở runtime vì bộ
// test nạp thẳng nó bằng `node --experimental-strip-types`, mà cách đó không
// giải được alias "@/" — `import type` thì bị xoá lúc strip nên vô hại, còn
// `export … from` là re-export GIÁ TRỊ, phải giải thật và sẽ nổ.

export type NotificationKind =
  | "signed"
  | "edit_request"
  | "crew_accepted"
  | "crew_declined"
  | "review"
  | "payment"
  | "quote_accepted"
  | "announcement"
  | "new_user"
  | "upgrade_request"
  | "contact"
  | "selection"
  | "print_pick"
  // Ba loại của cổng nhân viên (bản thiết kế "Cổng nhân viên", tab Thông báo):
  // nhắc lịch sắp tới, hợp đồng vừa bị đổi lịch/đổi hạng mục, và vừa được phân
  // công một buổi. Cột `kind` trong DB là text không ràng buộc nên không cần
  // migration — chỉ cần khai báo ở đây để mọi màn dùng chung nhãn/màu.
  | "schedule_reminder"
  | "contract_changed"
  | "assigned"
  // Hợp đồng mới do NGƯỜI KHÁC trong studio tạo (nhân viên, quản lý, quản lý
  // chi nhánh) — chủ studio cần biết đơn vừa về từ cơ sở nào.
  | "contract_created"
  // Kết quả thanh toán gói dịch vụ MStudo (admin xác nhận / từ chối chuyển khoản).
  | "plan_activated"
  | "payment_failed"
  // Khách vừa gửi form thông tin buổi chụp — bấm mở màn "Thông tin buổi chụp".
  | "intake"
  // Key AI hết tiền / hỏng (lib/vieetjk/provider-alert): key chung → admin,
  // key riêng của studio → chủ studio. Bấm mở đúng chỗ nhập key.
  // Khách khoanh chỗ cần sửa trên một tấm ảnh album (photo_edit_requests).
  | "photo_edit"
  | "ai_key_shared"
  | "ai_key_own"
  | "info";

export interface StudioNotification {
  id: string;
  owner_id: string;
  contract_id: string | null;
  album_id?: string | null;
  kind: NotificationKind;
  message: string;
  read: boolean;
  important?: boolean;
  created_at: string;
}

export interface ContractTask {
  id: string;
  contract_id: string;
  label: string;
  done: boolean;
  position: number;
  created_at: string;
}

export interface ContractTemplate {
  id: string;
  owner_id: string;
  name: string;
  shoot_type: ShootType;
  note: string | null;
  created_at: string;
}

export interface ContractTemplateItem {
  id: string;
  template_id: string;
  name: string;
  qty: number;
  unit_price: number;
  position: number;
}

export interface ContractItem {
  id: string;
  contract_id: string;
  name: string;
  /** Mô tả chi tiết hạng mục (phạm vi công việc, số ảnh, hạn giao…). Để trống thì không hiện. */
  description?: string | null;
  qty: number;
  unit_price: number;
  position: number;
  /** Dòng thuộc một phụ lục ĐÃ KÝ (contract_addenda). null = hạng mục gốc. */
  addendum_id?: string | null;
  /** 'main' = hạng mục chính, 'sub' = hạng mục phụ; null = chưa phân loại. */
  tier?: "main" | "sub" | null;
  /** Mốc lịch (studio_events) tạo từ hạng mục này. */
  event_id?: string | null;
  created_at: string;
}

export interface ContractCrew {
  id: string;
  contract_id: string;
  name: string;
  phone: string | null;
  role: CrewRole;
  salary: number;
  status: CrewStatus;
  note: string | null;
  responded_at: string | null;
  paid: boolean;
  paid_at: string | null;
  position: number;
  created_at: string;
  /** Thông tin show studio gán cho người này. */
  task: string | null;
  side: string | null;
  start_time: string | null;
  end_time: string | null;
  /** Mốc thời gian (studio_events) người này được gán; null = buổi chính. */
  event_id?: string | null;
}

/** 'refund' = tiền TRẢ LẠI khách khi huỷ; amount của nó là số ÂM (xem migrations/contract_cancel_reschedule.sql). */
export type PaymentKind = "deposit" | "installment" | "final" | "other" | "refund" | "voucher";

export interface ContractPayment {
  id: string;
  contract_id: string;
  amount: number;
  method: string | null;
  kind: PaymentKind;
  note: string | null;
  proof_url: string | null;
  paid_at: string;
  /**
   * Số phiếu thu đã cấp cho lần thu này ('PT-2026-0007'). Cấp KHI IN, không cấp
   * sẵn — xem migration accounting.sql. `undefined` khi project chưa chạy
   * migration đó, nên mọi chỗ đọc phải chịu được điều này.
   */
  receipt_no?: string | null;
  receipt_at?: string | null;
  created_at: string;
}

export interface PricelistItem {
  id: string;
  owner_id: string;
  list_key: string;
  name: string;
  price: number;
  unit: string | null;
  category: string | null;
  description: string | null;
  active: boolean;
  show_on_home: boolean;
  position: number;
  created_at: string;
}

export interface StudioPackage {
  id: string;
  owner_id: string;
  client_name: string;
  client_phone: string | null;
  name: string;
  total_sessions: number;
  used_sessions: number;
  price: number;
  paid: boolean;
  note: string | null;
  created_at: string;
}

export interface MessageTemplate {
  id: string;
  owner_id: string;
  title: string;
  body: string;
  created_at: string;
}

export interface StudioBooking {
  id: string;
  owner_id: string;
  name: string;
  phone: string;
  service: string | null;
  preferred_date: string | null;
  note: string | null;
  package_name: string | null;
  package_price: number | null;
  facebook: string | null;
  status: "new" | "accepted" | "pending" | "declined" | "handled" | "archived";
  // Cọc giữ ngày — xem lib/booking-deposit.ts. deposit_amount chốt lúc khách đặt
  // nên studio đổi chính sách sau đó không làm đổi số tiền của yêu cầu đã gửi.
  deposit_amount: number | null;
  deposit_status: "none" | "awaiting" | "paid" | "confirmed";
  deposit_proof_url: string | null;
  deposit_paid_at: string | null;
  deposit_code: string | null;
  deposit_token: string | null;
  /** SĐT khách cũ đã giới thiệu khách này (nếu có) — xem lib/referral.ts. */
  referrer_phone: string | null;
  /** Mã voucher ưu đãi khách mang tới khi đặt lịch (studio_vouchers_loyalty.sql). */
  voucher_code?: string | null;
  /** Nhiều gói, ngày chính/phụ, cô dâu/chú rể (migrations/dat_lich_chi_tiet.sql) — xem @/lib/booking-details. */
  details?: import("./booking-details").BookingDetails | null;
  branch_id: string | null;
  /** Khách tới từ đâu — trình duyệt suy ra lúc gửi yêu cầu (@/lib/lead-source).
   *  Cùng tập nhãn với `studio_contracts.source` để nối được thành phễu. */
  source: string | null;
  utm: { source?: string; medium?: string; campaign?: string; content?: string; term?: string } | null;
  landing_path: string | null;
  created_at: string;
}

/** Một dòng sổ giới thiệu: khách cũ giới thiệu khách mới. */
export interface StudioReferral {
  id: string;
  owner_id: string;
  referrer_phone: string;
  referrer_name: string | null;
  referred_phone: string;
  referred_name: string | null;
  booking_id: string | null;
  contract_id: string | null;
  reward_amount: number;
  status: "pending" | "earned" | "granted" | "cancelled";
  note: string | null;
  created_at: string;
  granted_at: string | null;
}

// ── Rental module (Thuê đồ: váy cưới, vest, áo dài, phụ kiện) ───────────────

export type RentalCategory = "dress" | "vest" | "ao_dai" | "accessory" | "other";
export type RentalItemStatus = "available" | "maintenance" | "retired";
export type RentalOrderStatus =
  | "booked"
  | "picked_up"
  | "returned"
  | "overdue"
  | "canceled";

export const RENTAL_CATEGORY_LABEL: Record<RentalCategory, string> = {
  dress: "Váy cưới",
  vest: "Vest",
  ao_dai: "Áo dài",
  accessory: "Phụ kiện",
  other: "Khác",
};

export const RENTAL_CATEGORIES: RentalCategory[] = [
  "dress",
  "vest",
  "ao_dai",
  "accessory",
  "other",
];

export const RENTAL_ITEM_STATUS_LABEL: Record<RentalItemStatus, string> = {
  available: "Sẵn sàng",
  maintenance: "Bảo trì / giặt",
  retired: "Ngừng dùng",
};

export const RENTAL_ORDER_STATUS_LABEL: Record<RentalOrderStatus, string> = {
  booked: "Đã đặt",
  picked_up: "Đã nhận đồ",
  returned: "Đã trả",
  overdue: "Quá hạn",
  canceled: "Đã huỷ",
};

export interface RentalItem {
  id: string;
  owner_id: string;
  name: string;
  category: RentalCategory;
  code: string | null;
  size: string | null;
  color: string | null;
  rental_price: number;
  deposit: number;
  quantity: number;
  cover_url: string | null;
  status: RentalItemStatus;
  note: string | null;
  created_at: string;
}

export interface RentalOrder {
  id: string;
  owner_id: string;
  contract_id: string | null;
  client_name: string;
  client_phone: string | null;
  pickup_date: string | null;
  return_date: string | null;
  returned_at: string | null;
  total_price: number;
  deposit_paid: number;
  status: RentalOrderStatus;
  note: string | null;
  created_at: string;
  updated_at: string;
}

export interface RentalOrderItem {
  id: string;
  order_id: string;
  item_id: string | null;
  name: string;
  price: number;
  qty: number;
  created_at: string;
}

/** An order with its line items joined in (used by the rental manager UI). */
export interface RentalOrderWithItems extends RentalOrder {
  items: RentalOrderItem[];
}

export interface StudioEquipment {
  id: string;
  owner_id: string;
  name: string;
  category: string | null;
  note: string | null;
  active: boolean;
  branch_id: string | null;
  created_at: string;
}

export interface ContractEquipment {
  id: string;
  contract_id: string;
  equipment_id: string | null;
  name: string;
  created_at: string;
}

export interface ContractQuoteOption {
  id: string;
  contract_id: string;
  name: string;
  price: number;
  description: string | null;
  position: number;
  created_at: string;
}

export type ProductStatus = "ordered" | "in_progress" | "done";
export const PRODUCT_STATUS_LABEL: Record<ProductStatus, string> = {
  ordered: "Đã đặt",
  in_progress: "Đang làm",
  done: "Đã giao",
};
export interface ContractProduct {
  id: string;
  contract_id: string;
  name: string;
  qty: number;
  cost: number;
  status: ProductStatus;
  note: string | null;
  position: number;
  created_at: string;
}

export interface ContractPaymentPlan {
  id: string;
  contract_id: string;
  label: string;
  amount: number;
  due_date: string | null;
  paid: boolean;
  paid_at: string | null;
  payment_id: string | null;
  position: number;
  created_at: string;
  /** Mã đợt in vào nội dung chuyển khoản để SePay tự ghi thu (migrations/bank_auto_reconcile.sql). */
  pay_code?: string | null;
}

export interface StudioExpense {
  id: string;
  owner_id: string;
  contract_id: string | null;
  title: string;
  amount: number;
  category: string | null;
  note: string | null;
  spent_at: string;
  client_visible: boolean; // shown + billed on the client portal vs internal-only
  branch_id: string | null;
  created_at: string;
}

export interface ContractEditRequest {
  id: string;
  contract_id: string;
  message: string;
  status: "open" | "resolved";
  created_at: string;
  resolved_at: string | null;
}

export interface StudioCrew {
  id: string;
  owner_id: string;
  name: string;
  phone: string;
  role: CrewRole;
  note: string | null;
  branch_id: string | null;
  created_at: string;
  /** Hồ sơ thợ (migrations/crew_profile_show.sql) — studio nhập ở sổ thợ, hoặc
   *  thợ tự điền ở /crew. Tuỳ chọn: database chưa chạy SQL thì không có. */
  email?: string | null;
  address?: string | null;
  bank_name?: string | null;
  bank_account?: string | null;
  skills?: string | null;
  equipment?: string | null;
  /** 'active' = đã nhận vào sổ · 'pending' = thợ tự đăng ký, chờ studio duyệt. */
  status?: string | null;
  /** Lần cuối thợ tự sửa hồ sơ ở /crew. */
  self_filled_at?: string | null;
}

export interface StudioEvent {
  id: string;
  owner_id: string;
  contract_id: string | null;
  title: string;
  event_date: string;
  event_time: string | null;
  note: string | null;
  remind: boolean;
  created_at: string;
}

/* ═══════════════════════════════════════════════════════════════════════════
   LỊCH STUDIO — lịch hẹn trang điểm / thử đồ / chụp / tư vấn
   (bảng studio_appointments, xem supabase/migrations/studio_appointments.sql)

   Một model dùng cho BA màn: lịch tuần của studio, lịch hôm nay của nhân viên,
   và lịch trình khách xem ở cổng khách hàng. Nhãn + màu khai báo ở đây để ba
   màn không mỗi nơi gọi một tên.
   ═══════════════════════════════════════════════════════════════════════════ */

export type AppointmentKind = "makeup" | "fitting" | "pre" | "consult" | "shoot" | "delivery" | "other";
export type AppointmentStatus = "scheduled" | "checked_in" | "done" | "cancelled";

export const APPOINTMENT_KIND_LABEL: Record<AppointmentKind, string> = {
  makeup: "Trang điểm",
  fitting: "Thử đồ",
  pre: "Chụp pre-wedding",
  consult: "Tư vấn",
  shoot: "Buổi chụp",
  delivery: "Giao sản phẩm",
  other: "Khác",
};

/** Bốn loại lịch chính của bản thiết kế + hai loại phụ, mỗi loại một cặp màu
 *  trong bộ token (chữ / nền nhạt). Dùng ở cả lịch tuần, cổng nhân viên và cổng
 *  khách để cùng một buổi luôn cùng màu ở mọi màn. */
export const APPOINTMENT_KIND_TONE: Record<AppointmentKind, { fg: string; soft: string }> = {
  makeup: { fg: "var(--ac)", soft: "var(--acS)" },
  fitting: { fg: "var(--bl)", soft: "var(--blS)" },
  pre: { fg: "var(--gn)", soft: "var(--gnS)" },
  consult: { fg: "var(--am)", soft: "var(--amS)" },
  shoot: { fg: "var(--tl)", soft: "var(--tlS)" },
  delivery: { fg: "var(--nu)", soft: "var(--nuS)" },
  other: { fg: "var(--tx2)", soft: "var(--sf2)" },
};

/** Thứ tự hiện trong chip lọc và ô chọn loại — 4 loại của bản thiết kế trước. */
export const APPOINTMENT_KINDS: AppointmentKind[] = ["makeup", "fitting", "pre", "consult", "shoot", "delivery", "other"];

export const APPOINTMENT_STATUS_LABEL: Record<AppointmentStatus, string> = {
  scheduled: "Đã xếp lịch",
  checked_in: "Đã check-in",
  done: "Đã hoàn tất",
  cancelled: "Đã huỷ",
};

export interface StudioAppointment {
  id: string;
  owner_id: string;
  contract_id: string | null;
  kind: AppointmentKind;
  title: string;
  appt_date: string;
  start_time: string | null;
  end_time: string | null;
  duration_min: number | null;
  location: string | null;
  room: string | null;
  crew_id: string | null;
  staff_id: string | null;
  crew_name: string | null;
  client_name: string | null;
  client_phone: string | null;
  status: AppointmentStatus;
  checked_in_at: string | null;
  done_at: string | null;
  note: string | null;
  /** Khách có thấy mốc này ở cổng khách hàng không (lịch nội bộ đặt false). */
  client_visible: boolean;
  /**
   * Toạ độ điểm chụp — dùng để tra dự báo thời tiết và ước lượng đường đi
   * (xem @/lib/weather, migration weather.sql). `undefined` khi project chưa
   * chạy migration đó; mọi chỗ đọc phải chịu được điều này.
   */
  lat?: number | null;
  lng?: number | null;
  branch_id: string | null;
  position: number;
  created_at: string;
  updated_at: string;
}

/* ═══════════════════════════════════════════════════════════════════════════
   CHI NHÁNH STUDIO — nhiều cơ sở trong CÙNG một tài khoản
   (bảng studio_branches, xem supabase/migrations/studio_branches.sql)

   Chi nhánh là một CHIỀU PHÂN LOẠI thêm vào dữ liệu sẵn có, không phải một tài
   khoản studio thứ hai: hợp đồng / lịch / thu chi / nhân sự mang thêm một
   `branch_id`, còn bảng giá, điều khoản và thư viện album vẫn dùng chung.

   `branch_id` LUÔN cho phép null = "chưa gán chi nhánh". Studio một cơ sở không
   khai chi nhánh nào thì mọi màn hoạt động y như trước.
   ═══════════════════════════════════════════════════════════════════════════ */

export interface StudioBranch {
  id: string;
  owner_id: string;
  name: string;
  /** Mã ngắn (Q1, GV, HN…) — hiện trên chip ở chỗ chật. */
  code: string | null;
  address: string | null;
  phone: string | null;
  /** Tài khoản nhân viên phụ trách cơ sở. */
  manager_id: string | null;
  note: string | null;
  active: boolean;
  position: number;
  created_at: string;
}

export type RoomKind = "makeup" | "fitting" | "studio" | "meeting" | "other";
export const ROOM_KIND_LABEL: Record<RoomKind, string> = {
  makeup: "Phòng trang điểm",
  fitting: "Phòng váy",
  studio: "Phim trường",
  meeting: "Phòng họp",
  other: "Khác",
};

export interface StudioRoom {
  id: string;
  owner_id: string;
  name: string;
  kind: RoomKind;
  /** Số buổi phòng nhận được trong MỘT tuần — mẫu số của thanh công suất. */
  capacity_week: number;
  branch_id: string | null;
  note: string | null;
  active: boolean;
  position: number;
  created_at: string;
}

export const SHOOT_TYPE_LABEL: Record<ShootType, string> = {
  photo: "Chụp ảnh",
  video: "Quay phim",
  psc: "Quay chụp PSC",
  makeup: "Trang điểm",
  rental: "Thuê đồ",
  prewedding: "Chụp prewedding",
  wedding: "Trọn gói ngày cưới",
  other: "Khác",
  both: "Chụp & Quay", // legacy value, still rendered for old contracts
};

/** Service types offered in dropdowns (excludes the legacy "both"). */
export const SHOOT_TYPES: ShootType[] = [
  "photo",
  "video",
  "psc",
  "makeup",
  "rental",
  "prewedding",
  "wedding",
  "other",
];

/**
 * Nhãn hiển thị tiếng Việt của trạng thái hợp đồng (bản thiết kế, mục "Trạng
 * thái hợp đồng"). GIÁ TRỊ ENUM TRONG DB KHÔNG ĐỔI — chỉ đổi chữ hiện ra.
 */
export const CONTRACT_STATUS_LABEL: Record<ContractStatus, string> = {
  draft: "Nháp",
  sent: "Chờ khách duyệt",
  approved: "Khách đã duyệt",
  in_progress: "Đang thực hiện",
  // Tự chuyển sang sau khi QUA ngày chụp cuối — xem autoAdvanceContracts().
  post_production: "Đang hậu kỳ",
  completed: "Hoàn thành",
  cancelled: "Đã huỷ",
};

/**
 * Màu pill trạng thái hợp đồng — một bảng dùng chung cho mọi màn, để hợp đồng
 * "Đang thực hiện" ở Tổng quan, danh sách và chi tiết luôn cùng một màu.
 */
export const CONTRACT_STATUS_TONE: Record<ContractStatus, { fg: string; bg: string }> = {
  draft: { fg: "var(--nu)", bg: "var(--nuS)" },
  sent: { fg: "var(--am)", bg: "var(--amS)" },
  approved: { fg: "var(--bl)", bg: "var(--blS)" },
  in_progress: { fg: "var(--tl)", bg: "var(--tlS)" },
  // Tím: nằm giữa "đang thực hiện" (xanh ngọc) và "hoàn thành" (xanh lá), phải
  // là màu KHÔNG trùng hai màu đó thì liếc một cái mới phân biệt được.
  post_production: { fg: "var(--pu)", bg: "var(--puS)" },
  completed: { fg: "var(--gn)", bg: "var(--gnS)" },
  cancelled: { fg: "var(--rd)", bg: "var(--rdS)" },
};

export const CREW_ROLE_LABEL: Record<BuiltinCrewRole, string> = {
  photographer: "Photographer",
  cameraman: "Cameraman",
  makeup: "Trang điểm",
  hair: "Làm tóc",
  assistant: "Trợ lý",
  editor: "Sửa ảnh / Dựng phim",
  other: "Khác",
};

export const CREW_STATUS_LABEL: Record<CrewStatus, string> = {
  pending: "Chờ phản hồi",
  accepted: "Đã nhận",
  declined: "Từ chối",
};

/**
 * Tiền về bằng gì. Cột contract_payments.method có từ schema nền nhưng trước
 * đây bỏ trống. Giờ studio chọn khi đánh dấu thu, còn SePay tự ghi "transfer".
 * Tách tiền mặt ra để cuối ngày studio đối chiếu được với tiền đang giữ trong két.
 */
export type PaymentMethod = "cash" | "transfer";
export const PAYMENT_METHOD_LABEL: Record<PaymentMethod, string> = {
  cash: "Tiền mặt",
  transfer: "Chuyển khoản",
};
/** Nhãn phương thức; giá trị lạ (dữ liệu cũ nhập tay) thì giữ nguyên, trống thì "". */
export function paymentMethodLabel(m: string | null | undefined): string {
  if (!m) return "";
  return PAYMENT_METHOD_LABEL[m as PaymentMethod] ?? m;
}
/** Chỉ nhận đúng hai giá trị; mọi thứ khác → null (không ghi rác vào sổ). */
export function asPaymentMethod(m: unknown): PaymentMethod | null {
  return m === "cash" || m === "transfer" ? m : null;
}

export const PAYMENT_KIND_LABEL: Record<PaymentKind, string> = {
  deposit: "Đặt cọc",
  installment: "Thanh toán đợt",
  final: "Tất toán",
  other: "Khác",
  refund: "Hoàn tiền",
  voucher: "Voucher",
};

export const EXPENSE_CATEGORY_LABEL: Record<string, string> = {
  equipment: "Thiết bị",
  rent: "Thuê mặt bằng / studio",
  props: "Đạo cụ / trang phục",
  travel: "Di chuyển",
  marketing: "Marketing",
  outsource: "Thuê ngoài",
  other: "Khác",
};

// ── Site builder (multi-tenant portfolio sites) ─────────────────────────────

export type SiteTheme = {
  accent?: string;   // primary accent colour
  bg?: string;       // background
  text?: string;
  font?: "serif" | "sans";
  mode?: "light" | "dark";          // affects borders/cards
  logo?: string;                    // logo image URL (shown in the top bar)
  heroAlign?: "center" | "left";    // hero text alignment
  galleryCols?: number;             // gallery columns (2–4)
  radius?: "rounded" | "sharp";     // corner style
  navPosition?: "top" | "left" | "right" | "bottom"; // menu placement
  heroSize?: "small" | "medium" | "large"; // cover height
  contentWidth?: "full" | "compact";       // published page width
  customCss?: string;                      // advanced: raw CSS applied site-wide
  /** Nút liên hệ nổi góc phải (Zalo / gọi / Messenger / đặt lịch). */
  fab?: {
    off?: boolean;
    phone?: boolean;
    zalo?: boolean;
    messenger?: boolean;
    booking?: boolean;
  };
};
export type SiteSeo = { title?: string; description?: string; og_image?: string };

export interface Site {
  id: string;
  owner_id: string;
  subdomain: string | null;
  custom_domain: string | null;
  custom_domain_verified?: boolean;
  template: string;
  theme: SiteTheme;
  seo: SiteSeo;
  published: boolean;
  created_at: string;
  updated_at: string;
}

export type SiteBlockType =
  | "hero"
  | "gallery"
  | "about"
  | "pricing"
  | "testimonials"
  | "contact"
  | "video"
  | "social"
  | "faq"
  | "services"
  | "stats"
  | "cta"
  | "team"
  | "quote"
  | "logos"
  | "map"
  | "html";

export const SITE_BLOCK_LABEL: Record<SiteBlockType, string> = {
  hero: "Ảnh bìa / Giới thiệu",
  gallery: "Bộ sưu tập ảnh",
  about: "Về tôi / studio",
  pricing: "Bảng giá",
  testimonials: "Đánh giá khách",
  contact: "Liên hệ & đặt lịch",
  video: "Video",
  social: "Mạng xã hội",
  faq: "Câu hỏi thường gặp",
  services: "Dịch vụ / Quy trình",
  stats: "Con số nổi bật",
  cta: "Kêu gọi đặt lịch",
  team: "Đội ngũ",
  quote: "Trích dẫn nổi bật",
  logos: "Logo đối tác / báo chí",
  map: "Bản đồ địa chỉ",
  html: "HTML / Nhúng mã (tự thiết kế)",
};

export interface SiteBlock {
  id: string;
  site_id: string;
  type: SiteBlockType;
  position: number;
  visible: boolean;
  // Free-form per-block config (heading, text, image url, selected album ids…).
  config: Record<string, unknown>;
  created_at: string;
}

// ============================================================================
// THIỆP CƯỚI ONLINE (online wedding invitation)
// ============================================================================

/** Bank details for a "mừng cưới" (gift) QR, reused from the contract bank shape. */
export type WeddingBank = {
  holder?: string;     // chủ tài khoản
  account?: string;    // số tài khoản
  bin?: string;        // mã ngân hàng (VietQR BIN)
  name?: string;       // tên ngân hàng
};

/** One ceremony / party block (Lễ Vu Quy, Lễ Thành Hôn, Tiệc cưới…). */
export type WeddingEventBlock = {
  label?: string;      // "Lễ Vu Quy" / "Tiệc cưới"
  date?: string;       // ISO date (yyyy-mm-dd)
  time?: string;       // "11:00"
  venue?: string;      // tên địa điểm (Tư gia / Trung tâm tiệc cưới…)
  address?: string;
  map_url?: string;    // link Google Maps
};

/** Full editable content of an invitation (stored in wedding_invitations.config). */
export type WeddingConfig = {
  groom_name?: string;
  bride_name?: string;
  groom_subtitle?: string;   // ví dụ: "Con ông … & bà …"
  bride_subtitle?: string;
  cover_url?: string;        // ảnh bìa
  cover_quote?: string;      // lời mở / "Save the date"
  wedding_date?: string;     // ngày cưới chính (ISO) — dùng cho đếm ngược
  story?: string;            // chuyện tình yêu
  events?: WeddingEventBlock[];
  gallery?: string[];        // ảnh cưới (URL)
  rsvp_enabled?: boolean;
  rsvp_note?: string;
  gift_enabled?: boolean;    // hộp mừng cưới
  gift_note?: string;
  groom_bank?: WeddingBank;
  bride_bank?: WeddingBank;
  music_url?: string;        // URL nhạc nền (mp3/audio)
  music_autoplay?: boolean;  // thử tự phát (trình duyệt có thể chặn)
  guestbook_enabled?: boolean; // hiện sổ lưu bút (lời chúc của khách)
  guests_password?: string;    // mật khẩu mở "trang xem riêng" (danh sách RSVP + lời chúc) cho gia đình; KHÔNG bao giờ gửi ra thiệp công khai
  guests?: string[];           // danh sách khách mời → link + QR cá nhân hóa cho từng người
  guest_greeting?: string;     // lời mời phía trên tên khách (mặc định "Trân trọng kính mời")
  location?: string;           // địa điểm ngắn hiện ở bìa (vd "Hà Nội, Việt Nam")
  groom_role?: string;         // vai vế chú rể (vd "Út nam")
  bride_role?: string;         // vai vế cô dâu (vd "Trưởng nữ")
  groom_photo?: string;        // ảnh chân dung chú rể (khối hồ sơ)
  bride_photo?: string;        // ảnh chân dung cô dâu
  dress_code?: string[];       // màu trang phục (dress code) — danh sách mã màu
  dress_code_note?: string;
  map_url?: string;            // link Google Maps (nút "Chỉ đường")
  thanks_note?: string;        // lời cảm ơn ở cuối thiệp
  thanks_photo?: string;       // ảnh tròn ở phần cảm ơn
  story_url?: string;          // link Love Story (nếu trống → tự lấy theo hợp đồng)
  accent?: string;           // màu nhấn (#rrggbb) — ghi đè màu của template
  font?: "serif" | "sans";   // ghi đè phông của template

  // ── Nội dung thêm, dùng bởi bộ mẫu "thiệp điện thoại" (sen, sơn mài, y2k…) ──
  // Mẫu nào không có mục tương ứng thì bỏ qua; để trống là ẩn khối đó.
  lunar_date?: string;       // ngày âm lịch ("Nhằm ngày 12/11 Âm lịch")
  reception_time?: string;   // "Đón khách từ 17:30"
  groom_family?: string;     // nhà trai — mỗi dòng một người ("Ông …\nBà …")
  bride_family?: string;     // nhà gái
  venue_name?: string;       // địa điểm chính (để trống → lấy từ sự kiện cuối)
  venue_address?: string;
  map_image?: string;        // ảnh chụp bản đồ (thay khung bản đồ nhúng)
  hashtag?: string;          // "#NhiVeNhaTuan"
  parking_note?: string;     // "Hầm B2, miễn phí"
  hotline?: string;          // "0909 121 220 (chị Hạnh)"
  closing_line?: string;     // câu kết cuối thiệp ("Hân hạnh được đón tiếp")

  // ── Thông tin thêm (bộ mẫu đỏ đô · đêm sao · khung vòm) — mẫu nào không có chỗ thì bỏ qua ──
  timeline?: WeddingTimelineItem[]; // lịch trình buổi tiệc: 17:30 Đón khách · 18:00 Khai tiệc…
  groom_home?: string;       // địa chỉ nhà trai (dưới tên bố mẹ)
  bride_home?: string;       // địa chỉ nhà gái
  groom_bio?: string;        // vài dòng giới thiệu chú rể
  bride_bio?: string;        // vài dòng giới thiệu cô dâu
};

/** Một mốc trong lịch trình buổi tiệc (khác "sự kiện": các lễ ở nhiều nơi, nhiều ngày). */
export type WeddingTimelineItem = { time?: string; label?: string };

/** Mẫu "trang dài" — bộ gốc, hợp với cả máy tính lẫn điện thoại. */
export const WEDDING_TEMPLATES_CLASSIC = ["classic", "elegant", "floral", "modern", "cinematic", "story", "editorial", "royal", "sweet"] as const;

/** Mẫu "thiệp điện thoại" — khổ dọc 390px, cuộn một mạch như một tấm thiệp. */
export const WEDDING_TEMPLATES_PHONE = ["sen", "sonmai", "giaydo", "y2k", "aurora", "songhy", "vintage", "glass", "neon", "scrapbook", "thumoi", "dodo", "demsao", "vom", "tapchi", "nude", "reu"] as const;

export const WEDDING_TEMPLATES = [...WEDDING_TEMPLATES_CLASSIC, ...WEDDING_TEMPLATES_PHONE] as const;
export type WeddingTemplate = (typeof WEDDING_TEMPLATES)[number];

export interface WeddingInvitation {
  id: string;
  owner_id: string;
  contract_id: string | null;
  slug: string;
  edit_token: string;
  template: WeddingTemplate | string;
  config: WeddingConfig;
  published: boolean;
  created_at: string;
  updated_at: string;
}

/**
 * Thiệp ở dạng CÔNG KHAI — thứ trang /thiep/<slug> đưa xuống trình duyệt khách.
 * Bỏ `edit_token`: ai cầm token đó là sửa được thiệp (/thiep/sua/<token>), nên
 * nó tuyệt đối không được nằm trong payload của trang công khai. Các component
 * render thiệp nhận kiểu này để trình biên dịch chặn luôn việc lỡ dùng tới nó.
 */
export type PublicWeddingInvitation = Omit<WeddingInvitation, "edit_token">;

export interface WeddingRsvp {
  id: string;
  invitation_id: string;
  guest_name: string;
  side: "groom" | "bride" | "both";
  attending: boolean;
  num_guests: number;
  wish: string | null;
  created_at: string;
}

// ============================================================================
// TRANG LOVE STORY (Instagram-style story/share page)
// ============================================================================

export type StoryTimelineItem = { date?: string; title?: string; text?: string };

/** Editable content of a Love Story page (story_pages.config). */
export type StoryConfig = {
  groom_name?: string;
  bride_name?: string;
  cover_url?: string;        // ảnh bìa (URL trực tiếp)
  tagline?: string;          // câu mở đầu
  story?: string;            // nội dung chia sẻ chính
  timeline?: StoryTimelineItem[];
  drive_folder?: string;     // link folder Drive KHÁCH cung cấp — ảnh/video lấy từ đây
  video_url?: string;        // link video (Drive/YouTube) — không bắt buộc
  event_label?: string;      // vd "Lễ Thành Hôn"
  event_date?: string;
  event_venue?: string;
  wishes_enabled?: boolean;  // cho khách gửi lời chúc
  guest_upload?: boolean;    // cho quan khách tự đăng ảnh/video (ghi vào Drive cặp đôi)
  accent?: string;
  music_url?: string;
};

export interface StoryPage {
  id: string;
  owner_id: string;
  contract_id: string | null;
  slug: string;
  edit_token: string;
  config: StoryConfig;
  published: boolean;
  created_at: string;
  updated_at: string;
}

/** Reserved subdomains that tenants may not claim. */
export const RESERVED_SUBDOMAINS = new Set([
  "www", "app", "album", "img", "image", "images", "studio", "api", "admin",
  "mail", "smtp", "ftp", "cdn", "static", "assets", "blog", "help", "support",
  "dashboard", "login", "auth", "vieetjk", "mstudo", "test", "dev", "staging",
]);

/** Sum of a list of payment amounts. */
export function sumAmounts(rows: { amount: number }[]): number {
  return rows.reduce((s, r) => s + (r.amount || 0), 0);
}

/** Total contract value = sum(qty × unit_price). */
export function contractTotal(items: { qty: number; unit_price: number }[]): number {
  return items.reduce((s, i) => s + (i.qty || 0) * (i.unit_price || 0), 0);
}

/** Format a VND amount in full with thousands separators (e.g. 1.500.000đ). */
export function vnd(n: number | null | undefined): string {
  const v = Math.round(n || 0);
  return v.toLocaleString("vi-VN") + "đ";
}

/**
 * Tiền rút gọn cho ô KPI / biểu đồ: ≥1 tỷ → "1,2 tỷ", ≥1 triệu → "28,5tr",
 * còn lại → "850k" (theo mục "Định dạng tiền" của bản thiết kế). Chỗ nào là
 * con số phải đối chiếu (hoá đơn, bảng thanh toán) thì dùng vnd() đầy đủ.
 */
export function vndShort(n: number | null | undefined): string {
  const v = Math.round(n || 0);
  const a = Math.abs(v);
  const sign = v < 0 ? "-" : "";
  const num = (x: number, d: number) =>
    x.toLocaleString("vi-VN", { minimumFractionDigits: 0, maximumFractionDigits: d });
  if (a >= 1e9) return `${sign}${num(a / 1e9, 1)} tỷ`;
  if (a >= 1e6) return `${sign}${num(a / 1e6, 1)}tr`;
  if (a >= 1e3) return `${sign}${num(a / 1e3, 0)}k`;
  return `${sign}${a}`;
}


/* ─────────────── Customer quotes (báo giá) ─────────────── */
export type QuoteStatus =
  | "draft"
  | "sent"
  | "viewed"
  | "adjust_requested"
  | "accepted"
  | "converted"
  | "expired"
  | "cancelled";

export const QUOTE_STATUS_LABEL: Record<QuoteStatus, string> = {
  draft: "Nháp",
  sent: "Đã gửi",
  viewed: "Khách đã xem",
  adjust_requested: "Khách yêu cầu chỉnh",
  accepted: "Khách đồng ý",
  converted: "Đã tạo hợp đồng",
  expired: "Hết hạn",
  cancelled: "Đã hủy",
};

export interface StudioQuote {
  id: string;
  owner_id: string;
  code: string | null;
  title: string;
  client_name: string | null;
  client_phone: string | null;
  client_email: string | null;
  client_facebook: string | null;
  event_date: string | null;
  location: string | null;
  intro: string | null;
  note: string | null;
  deposit_percent: number;
  auto_create_contract: boolean;
  status: QuoteStatus;
  client_token: string;
  expires_at: string | null;
  contract_id: string | null;
  viewed_at: string | null;
  accepted_at: string | null;
  bulk_discount_amount: number;
  bulk_discount_min_items: number;
  discount_package_group: string | null;
  created_at: string;
  updated_at: string;
  branch_id: string | null;
}

export interface QuoteItem {
  id: string;
  quote_id: string;
  name: string;
  description: string | null;
  qty: number;
  unit_price: number;
  is_optional: boolean;
  is_discount: boolean;
  selected: boolean;
  position: number;
  package_group: string | null;
  created_at: string;
}

export interface QuoteAdjustment {
  id: string;
  quote_id: string;
  author: "client" | "studio";
  message: string;
  resolved: boolean;
  created_at: string;
}

/**
 * Total of the items the client currently has selected. Discount items
 * (is_discount=true) are subtracted; regular items are added. Required items
 * (is_optional=false) always count regardless of `selected`.
 */
export function quoteSelectedTotal(
  items: { qty: number; unit_price: number; selected: boolean; is_optional: boolean; is_discount?: boolean; package_group?: string | null }[]
): number {
  return items.reduce((sum, i) => {
    // Dòng thuộc một gói (các gói loại trừ nhau) chỉ tính khi gói đó được chọn,
    // kể cả khi lỡ đánh dấu "bắt buộc".
    const active = i.package_group ? i.selected : i.selected || !i.is_optional;
    if (!active) return sum;
    const line = (i.qty || 0) * (i.unit_price || 0);
    return i.is_discount ? sum - line : sum + line;
  }, 0);
}
