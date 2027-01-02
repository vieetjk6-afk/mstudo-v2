/**
 * Gộp toàn bộ SQL của dự án thành MỘT file chạy một lần: supabase/setup-all.sql
 * — dùng khi dựng một project Supabase MỚI hoàn toàn (bản 2.0, môi trường test…).
 *
 * Vì sao cần script thay vì `cat *.sql`: thứ tự chạy KHÔNG trùng thứ tự alphabet
 * (crew_profile_show phải chạy SAU crew_schedule), và các file nền phải đi trước
 * mọi migration vì migration chỉ ALTER/patch những bảng đã có.
 *
 * Thêm file SQL mới → thêm tên vào ORDER bên dưới rồi chạy:
 *   node supabase/build-setup-all.mjs
 *
 * QUÊN BƯỚC ĐÓ LÀ LỖI IM LẶNG, và đã xảy ra thật: tám migration nằm trong repo
 * mà không có trong ORDER, nên `setup-all.sql` dựng ra một database THIẾU BẢNG —
 * app chạy được tới lúc ai đó mở đúng màn dùng bảng ấy. Nên script này giờ tự
 * đối chiếu ORDER với thư mục `migrations/` và DỪNG nếu thiếu file nào.
 *
 * `node supabase/build-setup-all.mjs --check` kiểm mà KHÔNG ghi: thoát khác 0
 * nếu thiếu file hoặc nếu setup-all.sql trên đĩa đã cũ so với các file SQL.
 * Đây là thứ `npm run test:setup-all` gọi.
 */
import { readFileSync, writeFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));

// Thứ tự chạy — nền trước, vá sau. Mỗi dòng: [đường dẫn, mô tả ngắn].
const ORDER = [
  ["schema.sql", "Nền: profiles, albums, hợp đồng, studio, site_settings, storage buckets"],
  ["push_subscriptions.sql", "Web Push (thông báo đẩy)"],
  ["wedding_invitations.sql", "Thiệp cưới online"],
  ["story_pages.sql", "Trang Love Story"],
  ["migrations/c1_profiles_column_grants.sql", "Vá C1: chặn leo thang đặc quyền trên profiles"],
  ["migrations/admin_drive.sql", "Vá bảo mật: tách refresh_token Drive của admin"],
  ["migrations/atomic_redemptions.sql", "Chống race condition khi dùng mã giảm giá / bản dùng thử"],
  ["migrations/album_designs.sql", "Thiết kế Album"],
  ["migrations/contract_intake.sql", "Form điền thông tin trước buổi chụp"],
  ["migrations/crew_schedule.sql", "Lịch thợ (phải chạy TRƯỚC crew_profile_show)"],
  ["migrations/crew_profile_show.sql", "Hồ sơ thợ & thông tin show"],
  // Siết policy đọc crew_unavailable — phải chạy SAU crew_schedule.sql vì nó
  // lọc theo cột owner_id do file đó thêm vào.
  ["migrations/crew_unavailable_rls_rieng_tu.sql", "Lịch thợ: chỉ đọc dòng của chính mình (SAU crew_schedule)"],
  ["migrations/photographer_plus_pricing.sql", "Cột giá còn thiếu của gói Photographer Plus"],
  ["migrations/rental.sql", "Phòng váy: kho trang phục & đơn thuê"],
  ["migrations/site_views.sql", "Đếm lượt xem website studio"],
  ["migrations/studio_drive_sync.sql", "Đồng bộ Google Drive cho hợp đồng"],
  ["migrations/studio_zalo.sql", "Tự động nhắn Zalo theo từng studio"],
  ["migrations/website_chat_config.sql", "Cấu hình chatbox website"],
  ["migrations/website_leads.sql", "Lead & hội thoại từ chatbox"],
  ["migrations/album_dislikes.sql", "Ảnh khách 'không thích' trong album chọn ảnh"],
  ["migrations/lifecycle_followup.sql", "Theo đuổi khách chưa chọn ảnh · hạn lưu trữ ảnh gốc · hạn hiệu lực báo giá"],
  ["migrations/referral_deposit.sql", "Khách giới thiệu khách · đặt cọc giữ ngày (chạy sau lifecycle_followup)"],
  ["migrations/activity_tracking.sql", "Bộ đếm hoạt động tài khoản (lần cuối mở app, số ngày dùng)"],
  ["migrations/studio_appointments.sql", "Lịch studio: lịch trang điểm / thử đồ / tư vấn, phòng & nguồn lực"],
  ["migrations/studio_branches.sql", "Chi nhánh studio: nhiều cơ sở trong một tài khoản (chạy SAU studio_appointments)"],
  ["migrations/upgrade_payment.sql", "Thanh toán gói dịch vụ: QR chuyển khoản, studio báo đã chuyển, admin xác nhận"],
  ["migrations/crew_phone_digits.sql", "Tra thợ theo SĐT bằng chỉ mục (bỏ quét toàn bảng ở cổng /crew)"],
  ["migrations/contract_deposit_percent.sql", "% cọc hợp đồng do studio tự đặt"],
  ["migrations/inbox_unified.sql", "Hộp thư hợp nhất: gom tin Zalo/Facebook/Instagram/website về một chỗ"],
  ["migrations/inbox_tiktok.sql", "Hộp thư: thêm kênh TikTok (chạy SAU inbox_unified)"],
  ["migrations/danh_gia_khach.sql", "Đánh giá khách: studio duyệt & trả lời (chạy SAU schema.sql)"],
  ["migrations/nguon_khach.sql", "Nguồn khách & phễu chuyển đổi (chạy SAU website_leads)"],
  ["migrations/album_selection_done.sql", "Mốc 'khách đã chọn xong ảnh' trên album"],
  ["migrations/watermark_opt_in.sql", "Watermark phải do studio TỰ BẬT, không mặc định bật"],
  ["migrations/rls_thanh_vien_hop_dong.sql", "Vá quyền: thành viên studio lưu được hạng mục hợp đồng (chạy SAU studio_branches)"],
  // Năm mục cuối của docs/goi-y-hoan-thien-app.md. Đều ALTER/thêm bảng trên nền
  // đã có nên xếp sau; weather + crew_timesheet còn tham chiếu studio_appointments.
  ["migrations/automations.sql", "Việc tự động theo trạng thái hợp đồng (chạy SAU album_selection_done)"],
  ["migrations/crew_timesheet.sql", "Chấm công thợ & khoảng rảnh (chạy SAU studio_appointments)"],
  ["migrations/vendors.sql", "Nhà cung cấp & đơn đặt ngoài"],
  ["migrations/accounting.sql", "Phiếu thu có số & khoá sổ kế toán"],
  ["migrations/weather.sql", "Toạ độ điểm chụp cho dự báo thời tiết (chạy SAU studio_appointments)"],
  ["migrations/album_people.sql", "Gom ảnh theo từng người trong album (chạy SAU schema.sql — cần albums + photos)"],
  ["migrations/album_faces.sql", "Kho khuôn mặt đã quét — để lượt quét tự động chạy tiếp được (chạy SAU album_people)"],
  ["migrations/don_khuon_mat_album_cu.sql", "Mốc dọn vector khuôn mặt của album đã giao khách lâu (chạy SAU album_faces)"],
  ["migrations/kho_khuon_mat.sql", "Kho khuôn mặt dạng file trong Storage (bucket face-kho, chỉ service-role)"],
  ["migrations/phien_ban_du_lieu_desktop.sql", "Số phiên bản dữ liệu mỗi studio cho mstudo desktop: trả 304 không đọc bảng nào (chạy SAU contract_edit_requests, quote_items)"],
  ["migrations/contract_item_description.sql", "Mô tả chi tiết cho từng hạng mục hợp đồng"],
  ["migrations/contract_internal_note.sql", "Ghi chú nội bộ cho hợp đồng (khách không thấy)"],
  ["migrations/contract_post_production.sql", "Trạng thái hợp đồng \"Đang hậu kỳ\" (chạy SAU schema.sql)"],
  ["migrations/crew_role_makeup.sql", "Vai trò nhân sự Trang điểm / Làm tóc (chạy SAU schema.sql)"],
  ["migrations/bank_auto_reconcile.sql", "Tự xác nhận chuyển khoản qua SePay: mã đợt, khoá webhook, sổ giao dịch (chạy SAU referral_deposit)"],
  ["migrations/contract_cancel_reschedule.sql", "Huỷ hợp đồng (hoàn / giữ cọc, chính sách huỷ) + lịch sử dời lịch"],
  // Vòng 2 của docs/goi-y-tinh-nang-vong-2.md. studio_vouchers PHẢI sau
  // contract_cancel_reschedule: cả hai cùng thay ràng buộc kind của
  // contract_payments, bản của voucher là tập cha (có cả 'refund').
  ["migrations/contract_addenda.sql", "Khoá giá sau khi khách ký + phụ lục hợp đồng"],
  ["migrations/studio_vouchers.sql", "Voucher / thẻ quà tặng của studio (chạy SAU contract_cancel_reschedule)"],
  ["migrations/studio_vouchers_loyalty.sql", "Voucher ưu đãi lần sau: giảm theo tiền / %, QR đặt lịch (chạy SAU studio_vouchers)"],
  ["migrations/studio_voucher_program.sql", "Chương trình voucher ưu đãi tự gắn mọi hợp đồng (chạy SAU studio_vouchers_loyalty)"],
  ["migrations/studio_saved_signature.sql", "Lưu chữ ký Bên A của studio để ký hợp đồng một chạm"],
  ["migrations/studio_audit_log.sql", "Nhật ký thao tác tiền & hợp đồng"],
  ["migrations/contract_crew_milestone.sql", "Phân công thợ theo mốc thời gian của hợp đồng (chạy SAU crew_profile_show)"],
  ["migrations/contract_item_tier_milestone.sql", "Hạng mục chính/phụ và gắn hạng mục vào mốc lịch"],
  ["migrations/contract_final_links.sql", "Link album & video hoàn thiện dán tay trên hợp đồng"],
  ["migrations/contract_final_originals.sql", "Link toàn bộ file gốc + dấu đã gửi link trang riêng cho khách"],
  // Vá cuối cùng: chạy SAU schema.sql vì nó create-or-replace handle_new_user().
  ["migrations/fix_google_signup_trigger.sql", "Vá đăng nhập Google báo server_error"],
  // Vá quyền: chạy SAU cùng vì nó siết lại hàm / policy mà các file trên tạo
  // (atomic_redemptions, accounting, crew_profile_show, schema.sql storage).
  ["migrations/bao_mat_quyen_rpc_storage.sql", "Vá bảo mật: RPC chỉ service-role, số phiếu thu, storage, crew_account, affiliate_codes"],
  ["migrations/vai_tro_tho_tu_dat.sql", "Vai trò thợ studio tự đặt (đổi tên / ẩn / thêm vai trò) + bỏ ràng buộc vai trò contract_crew (chạy SAU crew_role_makeup)"],
  ["migrations/zalo_nguoi_nhan.sql", "Nhớ người nhận Zalo cho hợp đồng/album"],
  ["migrations/tang_toc_thu_vien_album.sql", "Tăng tốc thư viện album: chỉ mục, hàm đếm album_library_stats, policy RLS dạng initPlan (chạy SAU album_dislikes)"],
  ["migrations/dem_anh_album_san.sql", "Thư viện album: số ảnh từng album đếm sẵn bằng trigger, album_library_stats đọc số đó (chạy SAU tang_toc_thu_vien_album)"],
  ["migrations/han_muc_album_may_chu.sql", "Hạn mức album: bỏ qua khi máy chủ (service-role) tạo album cho hợp đồng — hết lỗi hợp đồng hoàn thành mà không có album giao khách"],
  ["migrations/che_do_album_hop_dong.sql", "Chế độ album của hợp đồng: album mặc định (mstudo desktop) hoặc nhập link ảnh riêng"],
  ["migrations/ai_providers.sql", "API key AI nhập trong trang quản trị: key chung của admin + key riêng của từng studio (đã mã hoá)"],
  ["migrations/anh_in_tang.sql", "Ảnh in tặng: số ảnh in theo hợp đồng + khách chọn ảnh in trong album giao khách"],
  ["migrations/anh_in_album_le.sql", "Ảnh in tặng cho album lẻ: số ảnh in nhập ngay trong album (chạy SAU anh_in_tang)"],
  ["migrations/thiep_tang_tu_dong.sql", "Tự tặng thiệp cưới online trước ngày cưới: lựa chọn tặng / không tặng của từng hợp đồng"],
  ["migrations/thiep_tuy_chon_hop_dong.sql", "Tuỳ chọn tặng thiệp của từng hợp đồng: tắt hẳn tặng thiệp, bật/tắt gửi link thiệp qua Zalo (chạy SAU thiep_tang_tu_dong)"],
  ["migrations/ke_hoach_cuoi.sql", "Kế hoạch cưới của khách trên cổng khách: việc cần làm, ngân sách, lịch trình ngày cưới + bật/tắt theo hợp đồng"],
  ["migrations/ke_hoach_cuoi_mo_rong.sql", "Kế hoạch cưới mở rộng: khách mời & xếp bàn, nhà cung cấp, đội hỗ trợ, đồ cần mang, ảnh cần chụp, phong cách (chạy SAU ke_hoach_cuoi)"],
  ["migrations/luu_chon_anh_tung_phan.sql", "Lưu lựa chọn ảnh của khách theo phần chênh trong một transaction: hàm save_album_selection (chạy SAU album_dislikes)"],
  ["migrations/chi_muc_bo_sung.sql", "Chỉ mục bổ sung: tìm hợp đồng theo album, khoá ngoại photo_id, sự kiện theo hợp đồng, doanh thu theo ngày thu"],
  ["migrations/binh_chon.sql", "Bình chọn hệ thống: admin hỏi ý kiến mọi tài khoản, người dùng bỏ phiếu trong dashboard"],
  ["migrations/hop_dong_yeu_cau_studio.sql", "Hợp đồng: tên cô dâu/chú rể, tên & ghi chú ngày chính, nội dung chuyển khoản chỉ số HĐ (tuỳ chọn kèm ngày)"],
  ["migrations/dat_lich_chi_tiet.sql", "Đặt lịch: nhiều gói, ngày chính/phụ, cô dâu/chú rể (studio_bookings.details); SĐT + địa chỉ cô dâu/chú rể trên hợp đồng (chạy SAU hop_dong_yeu_cau_studio)"],
  ["migrations/noi_dung_ck_tu_nhap.sql", "Nội dung chuyển khoản QR hợp đồng: studio tự nhập (chèn {so_hd}, {ngay})"],
  ["migrations/ghep_layout.sql", "Ghép layout ảnh đăng mạng xã hội trong album giao khách: bật/tắt theo hợp đồng và album lẻ + bộ layout khách giữ 1 ngày"],
  ["migrations/gioi_han_tan_suat.sql", "Giới hạn tần suất bền không cần Upstash: bộ đếm chống dò mật khẩu album / SĐT trong Postgres"],
  ["migrations/he_thong_van_hanh.sql", "Sức khoẻ hệ thống: nhật ký lượt chạy cron / SQL lúc deploy, lỗi máy chủ gộp theo ngày, dung lượng database & storage (chỉ service-role)"],
  ["migrations/luu_luong.sql", "Lưu lượng theo ngày: ước tính egress Supabase do app tự đếm + số liệu Vercel (workflow Đo lưu lượng), chỉ service-role"],
  ["migrations/chup_theo_khung_gio.sql", "Chụp theo khung giờ (mini-session): đợt chụp, khoá khung UNIQUE, giữ chỗ chờ cọc, tự sinh lịch làm việc (chạy SAU referral_deposit và studio_appointments)"],
  ["migrations/dung_thu_va_het_han.sql", "Dùng thử & hết hạn gói: tài khoản đã mua gói không dùng thử được nữa; cron hạ mọi gói hết hạn về free; hạn mức album coi gói hết hạn là free (chạy SAU han_muc_album_may_chu, atomic_redemptions)"],
  ["migrations/be_may_anh.sql", "Bé Máy Ảnh: thú ảo trong dashboard — điểm danh & nhiệm vụ hằng ngày (chỉ cần profiles)"],
  ["migrations/ma_so_mo_hop_dong.sql", "Mã số mở hợp đồng cho khách không dùng điện thoại (chỉ cần studio_contracts)"],
  ["migrations/ma_so_khong_trung.sql", "Mã hợp đồng / báo giá không trùng: bộ đếm nguyên tử theo studio + tháng (chạy SAU schema.sql)"],
  ["migrations/hop_dong_cap_nhat_theo_con.sql", "Sửa hạng mục / đợt thanh toán / khoản thu thì hợp đồng cha đổi updated_at — desktop tải lại PDF (chạy SAU schema.sql)"],
  ["migrations/bao_mat_ra_soat_11_2026.sql", "Rà soát bảo mật 11/2026: crew_available/crew_shift_plan chỉ đọc của studio mình; chặn tự sửa subdomain/custom_domain qua REST (chạy SAU crew_timesheet, crew_schedule)"],
  // Siết RLS họ hợp đồng theo vai trò + chi nhánh + is_active. PHẢI đứng CUỐI:
  // nó thay policy mà schema.sql, rls_thanh_vien_hop_dong, contract_addenda…
  // đã tạo, và hàm is_studio_member mà nhiều file khai lại.
  ["migrations/tim_theo_chu.sql", "Tìm ảnh theo số BIB / chữ trên ảnh (album sự kiện)"],
  ["migrations/yeu_cau_sua_anh.sql", "Yêu cầu sửa ảnh: khách khoanh chỗ cần sửa, studio sửa, khách duyệt trước/sau"],
  ["migrations/dong_bo_album_gom.sql", "Gom các lần đồng bộ lại album của hợp đồng từ MStudo Desktop: đánh dấu còn nợ đồng bộ, máy chủ trả bù sau vài phút (chỉ cần studio_contracts)"],
  ["migrations/album_may_studio.sql", "Album từ máy studio (MStudo Desktop 1.4): máy chính + Cloudflare Tunnel, bản đồ ảnh trên máy, cài đặt đồng bộ Drive / định dạng tên thư mục (chạy SAU schema.sql, desktop_devices)"],
  ["migrations/may_studio_trang_thai.sql", "Tình trạng máy studio trên web + báo chủ studio khi máy chủ ảnh tắt quá lâu (MStudo Desktop 1.4.9, chạy SAU album_may_studio)"],
  ["migrations/khoa_chon_anh.sql", "Khoá lựa chọn ảnh sau khi khách chốt gửi studio + yêu cầu chọn thêm (chạy SAU album_selection_done)"],
  ["migrations/album_theo_su_kien.sql", "Thêm album cho sự kiện khác trong cùng hợp đồng (đính hôn + đám cưới = hai album)"],
  ["migrations/tha_tim_album_giao.sql", "Khách thả tim ở album giao khách: lưu về studio, hiện ở tab Khách chọn"],
  ["migrations/link_anh_goc_album.sql", "Link thư mục ảnh gốc studio tự dán cho album (chạy SAU schema.sql)"],
  ["migrations/bo_mat_khau_hop_dong.sql", "Bỏ / bật lại mật khẩu SĐT của trang khách khi hợp đồng hoàn thành (chỉ cần studio_contracts)"],
  ["migrations/phan_quyen_vai_tro_hop_dong.sql", "Phân quyền theo vai trò cho hợp đồng: staff chỉ hợp đồng được giao, quản lý chi nhánh chỉ chi nhánh mình, kế toán chỉ đọc, chỉ chủ studio huỷ / hoàn tiền, tài khoản bị khoá mất quyền (chạy CUỐI)"],
  ["migrations/bao_mat_ra_soat_12_2026.sql", "Rà soát bảo mật 12/2026: album hợp đồng phải cùng chủ, khoản chi theo vai trò, ghim album đúng gói, chốt quyền sửa cột profiles (chạy CUỐI)"],
];

/**
 * Migration mà một project ĐANG CHẠY còn thiếu — gộp thành supabase/cap-nhat.sql.
 *
 * Vì sao cần file riêng: `setup-all.sql` là để dựng project TRẮNG. Chủ studio đã
 * có database chạy thật thì phải chạy đúng phần mới. Trước đây tài liệu chỉ ghi
 * TÊN các file ấy, và người dùng — hợp lý thôi — dán chính cái danh sách tên đó
 * vào SQL Editor rồi nhận `syntax error at or near "accounting"`. Mở bảy tám file
 * rồi dán bảy tám lượt cũng là bảy tám cơ hội bỏ sót một cái, mà bỏ sót một
 * migration thì hỏng âm thầm: app chạy tới lúc ai đó mở đúng màn dùng bảng ấy.
 *
 * Nên: MỘT file, dán MỘT lần. Sinh ra từ cùng bộ máy với setup-all.sql (cùng cách
 * xếp lại 3 nhịp bảng → vá → quyền) và cùng chịu `--check`, nên nó không thể cũ
 * đi trong im lặng.
 *
 * Khi phát hành xong một đợt: xoá các dòng đã ra mắt khỏi đây, thêm dòng mới.
 * Thứ tự phải khớp thứ tự trong ORDER.
 */
const MOI = [
  "migrations/danh_gia_khach.sql",
  "migrations/nguon_khach.sql",
  "migrations/automations.sql",
  "migrations/crew_timesheet.sql",
  "migrations/vendors.sql",
  "migrations/accounting.sql",
  "migrations/weather.sql",
  "migrations/album_people.sql",
  "migrations/album_faces.sql",
  "migrations/don_khuon_mat_album_cu.sql",
  "migrations/kho_khuon_mat.sql",
  "migrations/phien_ban_du_lieu_desktop.sql",
  "migrations/contract_item_description.sql",
  "migrations/contract_internal_note.sql",
  "migrations/bank_auto_reconcile.sql",
  "migrations/contract_cancel_reschedule.sql",
  "migrations/contract_addenda.sql",
  "migrations/studio_vouchers.sql",
  "migrations/studio_vouchers_loyalty.sql",
  "migrations/studio_voucher_program.sql",
  "migrations/studio_saved_signature.sql",
  "migrations/studio_audit_log.sql",
  "migrations/contract_crew_milestone.sql",
  "migrations/contract_item_tier_milestone.sql",
  "migrations/contract_final_links.sql",
  "migrations/contract_final_originals.sql",
  "migrations/bao_mat_quyen_rpc_storage.sql",
  "migrations/vai_tro_tho_tu_dat.sql",
  "migrations/zalo_nguoi_nhan.sql",
  "migrations/tang_toc_thu_vien_album.sql",
  "migrations/dem_anh_album_san.sql",
  "migrations/han_muc_album_may_chu.sql",
  "migrations/che_do_album_hop_dong.sql",
  "migrations/ai_providers.sql",
  "migrations/anh_in_tang.sql",
  "migrations/anh_in_album_le.sql",
  "migrations/thiep_tang_tu_dong.sql",
  "migrations/thiep_tuy_chon_hop_dong.sql",
  "migrations/ke_hoach_cuoi.sql",
  "migrations/ke_hoach_cuoi_mo_rong.sql",
  "migrations/luu_chon_anh_tung_phan.sql",
  "migrations/chi_muc_bo_sung.sql",
  "migrations/binh_chon.sql",
  "migrations/hop_dong_yeu_cau_studio.sql",
  "migrations/dat_lich_chi_tiet.sql",
  "migrations/noi_dung_ck_tu_nhap.sql",
  "migrations/ghep_layout.sql",
  "migrations/gioi_han_tan_suat.sql",
  "migrations/he_thong_van_hanh.sql",
  "migrations/luu_luong.sql",
  "migrations/chup_theo_khung_gio.sql",
  "migrations/dung_thu_va_het_han.sql",
  "migrations/be_may_anh.sql",
  "migrations/ma_so_mo_hop_dong.sql",
  "migrations/ma_so_khong_trung.sql",
  "migrations/hop_dong_cap_nhat_theo_con.sql",
  "migrations/bao_mat_ra_soat_11_2026.sql",
  "migrations/tim_theo_chu.sql",
  "migrations/yeu_cau_sua_anh.sql",
  "migrations/dong_bo_album_gom.sql",
  "migrations/album_may_studio.sql",
  "migrations/may_studio_trang_thai.sql",
  "migrations/khoa_chon_anh.sql",
  "migrations/album_theo_su_kien.sql",
  "migrations/tha_tim_album_giao.sql",
  "migrations/link_anh_goc_album.sql",
  "migrations/bo_mat_khau_hop_dong.sql",
  "migrations/phan_quyen_vai_tro_hop_dong.sql",
  "migrations/bao_mat_ra_soat_12_2026.sql",
];

/**
 * Các gói NHỎ theo TỪNG TÍNH NĂNG.
 *
 * Vì sao cần, và đây là bài học phải trả giá bằng nhiều vòng qua lại: Supabase
 * SQL Editor chạy cả file trong MỘT transaction. `cap-nhat.sql` gộp 9 migration,
 * mà mấy migration khác có hàng rào `raise exception` khi thiếu bảng nền
 * (studio_expenses, studio_appointments, contract_tasks…). Chỉ cần MỘT hàng rào
 * bật là TOÀN BỘ file rollback — kể cả những bảng chẳng liên quan gì tới nó.
 *
 * Hậu quả thật: chủ studio chạy file, thấy một dòng lỗi về kế toán, và tính năng
 * khuôn mặt không được cài — dù nó chỉ cần `albums` và `photos`, hai bảng chắc
 * chắn đã có.
 *
 * Nên mỗi tính năng có một gói riêng, chỉ gồm đúng phần của nó. Không có gì
 * không liên quan chặn được nó nữa.
 */
const NHOM = {
  "dem-anh-album.sql": {
    tieuDe: "TĂNG TỐC THƯ VIỆN ALBUM — SỐ ẢNH ĐẾM SẴN",
    ghiChu: [
      "-- Chỉ gồm migration của riêng việc này: bảng album_photo_counts, trigger",
      "-- trên photos và bản album_library_stats đọc số đếm sẵn. Cần đã chạy",
      "-- tang_toc_thu_vien_album.sql (hàm album_library_stats, bảng dislikes).",
      "-- Tách riêng để hàng rào của tính năng khác không kéo nó rollback theo.",
    ],
    files: ["migrations/dem_anh_album_san.sql"],
  },
  "khuon-mat.sql": {
    tieuDe: "TÌM ẢNH THEO KHUÔN MẶT",
    ghiChu: [
      "-- Chỉ gồm hai migration của riêng tính năng này, và chúng chỉ cần `albums`",
      "-- với `photos` — hai bảng chắc chắn đã có. Cố ý KHÔNG gộp chung với các",
      "-- migration khác: SQL Editor chạy cả file trong MỘT transaction, nên một",
      "-- hàng rào của tính năng khác bật lên là cuốn theo cả tính năng này.",
    ],
    files: ["migrations/album_people.sql", "migrations/album_faces.sql"],
  },
  "doi-soat-ngan-hang.sql": {
    tieuDe: "TỰ XÁC NHẬN CHUYỂN KHOẢN QUA SEPAY",
    ghiChu: [
      "-- Chỉ gồm migration của riêng tính năng này. Nó chỉ cần các bảng hợp đồng,",
      "-- đợt thanh toán và yêu cầu đặt lịch (có từ schema nền). Tách riêng để",
      "-- hàng rào của tính năng khác không kéo nó rollback theo.",
    ],
    files: ["migrations/bank_auto_reconcile.sql"],
  },
  "huy-doi-lich.sql": {
    tieuDe: "HUỶ HỢP ĐỒNG (HOÀN / GIỮ CỌC) + DỜI LỊCH",
    ghiChu: [
      "-- Chỉ gồm migration của riêng tính năng này, chỉ cần các bảng hợp đồng và",
      "-- lần thu có từ schema nền. Tách riêng để hàng rào của tính năng khác không",
      "-- kéo nó rollback theo.",
    ],
    files: ["migrations/contract_cancel_reschedule.sql"],
  },
  "voucher-uu-dai.sql": {
    tieuDe: "VOUCHER / THẺ QUÀ + VOUCHER ƯU ĐÃI LẦN SAU",
    ghiChu: [
      "-- Gồm bảng voucher gốc (an toàn khi đã chạy) và phần voucher ưu đãi: giảm",
      "-- theo tiền / %, gắn với hợp đồng đã ký, link QR để khách đặt lịch kèm mã.",
      "-- Chỉ cần các bảng hợp đồng / lần thu / yêu cầu đặt lịch có từ schema nền.",
    ],
    files: ["migrations/studio_vouchers.sql", "migrations/studio_vouchers_loyalty.sql", "migrations/studio_voucher_program.sql", "migrations/studio_saved_signature.sql"],
  },
  "khoa-ai.sql": {
    tieuDe: "API KEY AI NHẬP TRONG TRANG QUẢN TRỊ",
    ghiChu: [
      "-- Chỉ gồm migration của riêng tính năng này: bảng key chung của admin và",
      "-- bảng key riêng của từng studio. Chỉ cần bảng `profiles` có từ schema nền.",
      "-- Tách riêng để hàng rào của tính năng khác không kéo nó rollback theo.",
    ],
    files: ["migrations/ai_providers.sql"],
  },
  "binh-chon.sql": {
    tieuDe: "BÌNH CHỌN HỆ THỐNG — ADMIN HỎI Ý KIẾN MỌI TÀI KHOẢN",
    ghiChu: [
      "-- Chỉ gồm migration của riêng tính năng này: bảng system_polls (câu hỏi,",
      "-- phương án) và system_poll_votes (mỗi người một phiếu). Chỉ cần bảng",
      "-- `profiles` có từ schema nền. Chạy lại cả file này cũng an toàn.",
    ],
    files: ["migrations/binh_chon.sql"],
  },
  "be-may-anh.sql": {
    tieuDe: "BÉ MÁY ẢNH — THÚ ẢO ĐIỂM DANH HẰNG NGÀY",
    ghiChu: [
      "-- Chỉ gồm migration của riêng tính năng này: bảng pets (tên, phụ kiện) và",
      "-- pet_claims (mỗi lần điểm danh / làm nhiệm vụ một dòng). Chỉ cần bảng",
      "-- `profiles` có từ schema nền. Chạy lại cả file này cũng an toàn.",
    ],
    files: ["migrations/be_may_anh.sql"],
  },
  "hop-dong-co-dau-ngay-phu.sql": {
    tieuDe: "HỢP ĐỒNG — TÊN CÔ DÂU/CHÚ RỂ, NGÀY CHÍNH, NỘI DUNG CHUYỂN KHOẢN",
    ghiChu: [
      "-- Chỉ gồm migration của riêng việc này: cột cô dâu/chú rể, ngày chính trên",
      "-- studio_contracts, cột qr_note_date trên profiles, cột details trên",
      "-- studio_bookings. Chỉ cần bảng có từ schema nền. Chạy lại cả file này",
      "-- cũng an toàn.",
    ],
    files: ["migrations/hop_dong_yeu_cau_studio.sql", "migrations/dat_lich_chi_tiet.sql", "migrations/noi_dung_ck_tu_nhap.sql"],
  },
  "anh-in-tang.sql": {
    tieuDe: "ẢNH IN TẶNG — KHÁCH CHỌN ẢNH IN TRONG ALBUM GIAO KHÁCH",
    ghiChu: [
      "-- Chỉ gồm migration của riêng tính năng này: cột số ảnh in tặng trên hợp",
      "-- đồng và trên album lẻ, hai mốc thời gian trên album và bảng print_picks.",
      "-- Chỉ cần các bảng hợp đồng / album / ảnh có từ schema nền. Đã chạy bản",
      "-- trước thì chạy lại cả file này cũng an toàn.",
    ],
    files: ["migrations/anh_in_tang.sql", "migrations/anh_in_album_le.sql"],
  },
  "ghep-layout.sql": {
    tieuDe: "GHÉP LAYOUT ẢNH ĐĂNG MẠNG XÃ HỘI TRONG ALBUM GIAO KHÁCH",
    ghiChu: [
      "-- Chỉ gồm migration của riêng tính năng này: cột bật/tắt ghép layout trên",
      "-- hợp đồng và trên album lẻ (đều mặc định bật) cùng bảng album_collages giữ",
      "-- bộ layout khách đang ghép trong 1 ngày. Chỉ cần bảng hợp đồng / album có",
      "-- từ schema nền. Đã chạy bản trước thì chạy lại cả file này cũng an toàn.",
    ],
    files: ["migrations/ghep_layout.sql"],
  },
  "gioi-han-tan-suat.sql": {
    tieuDe: "GIỚI HẠN TẦN SUẤT BỀN — CHỐNG DÒ MẬT KHẨU ALBUM / SĐT KHÔNG CẦN UPSTASH",
    ghiChu: [
      "-- Chỉ gồm migration của riêng việc này: bảng rate_limit_hits và hàm",
      "-- rate_limit_hit (chỉ service-role gọi). Không phụ thuộc bảng nào khác.",
      "-- Đã cấu hình Upstash thì không cần chạy — chạy cũng vô hại.",
    ],
    files: ["migrations/gioi_han_tan_suat.sql"],
  },
  "he-thong-van-hanh.sql": {
    tieuDe: "SỨC KHOẺ HỆ THỐNG — NHẬT KÝ CRON / SQL LÚC DEPLOY, LỖI MÁY CHỦ, DUNG LƯỢNG",
    ghiChu: [
      "-- Chỉ gồm migration của riêng việc này: bảng system_runs, system_errors và",
      "-- các hàm đi kèm (chỉ service-role gọi). Không phụ thuộc bảng nào khác.",
      "-- Đã chạy bản trước thì chạy lại cả file này cũng an toàn.",
    ],
    files: ["migrations/he_thong_van_hanh.sql"],
  },
  "luu-luong.sql": {
    tieuDe: "LƯU LƯỢNG THEO NGÀY — CẢNH BÁO TRƯỚC KHI CHẠM HẠN MỨC GÓI FREE",
    ghiChu: [
      "-- Chỉ gồm migration của riêng việc này: bảng system_usage và hàm usage_add",
      "-- (chỉ service-role gọi). Không phụ thuộc bảng nào khác. Chạy lại an toàn.",
    ],
    files: ["migrations/luu_luong.sql"],
  },
  "chup-khung-gio.sql": {
    tieuDe: "CHỤP THEO KHUNG GIỜ (MINI-SESSION)",
    ghiChu: [
      "-- Chỉ gồm migration của riêng tính năng này: đợt chụp, khoá khung giờ, giữ",
      "-- chỗ chờ cọc. Cần studio_bookings (có cột cọc), studio_appointments,",
      "-- studio_notifications. Đã chạy bản trước thì chạy lại cũng an toàn.",
    ],
    files: ["migrations/chup_theo_khung_gio.sql"],
  },
  "dung-thu-het-han.sql": {
    tieuDe: "DÙNG THỬ & HẾT HẠN GÓI",
    ghiChu: [
      "-- Chỉ gồm migration của riêng việc này: cột profiles.paid_plan_at (đã từng",
      "-- mua gói → không dùng thử được nữa), hàm downgrade_expired_plans (cron hạ",
      "-- gói hết hạn) và bản enforce_album_quota coi gói hết hạn là free. Chỉ cần",
      "-- bảng có từ schema nền. Chạy lại cả file này cũng an toàn.",
    ],
    files: ["migrations/dung_thu_va_het_han.sql"],
  },
};

/**
 * Tách một chuỗi SQL thành từng câu lệnh. Không thể cắt bừa theo dấu ';' vì
 * dấu đó còn nằm trong thân hàm $$…$$, trong chuỗi nháy đơn và trong ghi chú.
 * Ghi chú/khoảng trắng đứng trước được gắn LIỀN vào câu lệnh phía sau để khi
 * xếp lại thứ tự thì lời giải thích vẫn đi theo đúng câu lệnh của nó.
 */
function splitStatements(sql) {
  const out = [];
  let buf = "";
  let i = 0;
  while (i < sql.length) {
    const ch = sql[i];
    const rest = sql.slice(i);

    if (ch === "-" && sql[i + 1] === "-") {
      const end = sql.indexOf("\n", i);
      const stop = end === -1 ? sql.length : end + 1;
      buf += sql.slice(i, stop);
      i = stop;
      continue;
    }
    if (ch === "/" && sql[i + 1] === "*") {
      const end = sql.indexOf("*/", i + 2);
      const stop = end === -1 ? sql.length : end + 2;
      buf += sql.slice(i, stop);
      i = stop;
      continue;
    }
    if (ch === "'") {
      let j = i + 1;
      while (j < sql.length) {
        if (sql[j] === "'" && sql[j + 1] === "'") j += 2;
        else if (sql[j] === "'") { j++; break; }
        else j++;
      }
      buf += sql.slice(i, j);
      i = j;
      continue;
    }
    const dollar = /^\$([A-Za-z_][A-Za-z0-9_]*)?\$/.exec(rest);
    if (dollar) {
      const tag = dollar[0];
      const end = sql.indexOf(tag, i + tag.length);
      const stop = end === -1 ? sql.length : end + tag.length;
      buf += sql.slice(i, stop);
      i = stop;
      continue;
    }
    if (ch === ";") {
      buf += ";";
      out.push(buf);
      buf = "";
      i++;
      continue;
    }
    buf += ch;
    i++;
  }
  if (buf.trim()) out.push(buf);
  return out;
}

/** Bỏ ghi chú + khoảng trắng đầu câu để nhận dạng loại câu lệnh. */
function head(stmt) {
  return stmt
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .split("\n")
    .filter((l) => !l.trim().startsWith("--"))
    .join(" ")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
}

/**
 * Câu lệnh TẠO BẢNG — phải chạy TRƯỚC mọi câu vá cột / chỉ mục / seed.
 *
 * Vì sao cần tách: các file SQL lớn dần theo thời gian — bảng mới nối vào cuối
 * file, còn `alter table … add column` của nó lại nằm ở đoạn giữa (viết khi
 * bảng đã tồn tại sẵn trên database đang chạy). Trên project TRẮNG thứ tự đó sai.
 */
function isTableCreate(stmt) {
  const h = head(stmt);
  return /^create\s+(schema|extension|type|sequence)\b/.test(h) || /^create\s+table\b/.test(h);
}

/**
 * Bật RLS cho một bảng — đi LIỀN SAU câu tạo bảng (nhịp 1), không dời xuống
 * nhịp quyền như policy/grant.
 *
 * Vì sao: Supabase SQL Editor tự chèn `ALTER TABLE … ENABLE ROW LEVEL SECURITY`
 * ("-- Added by Supabase") khi thấy một `create table` chưa bật RLS ngay sau.
 * Bộ chèn đó tự cắt câu lệnh theo dấu `;` nên chèn TRÚNG giữa thân hàm
 * `$$ … $$` phía sau, và cả file hỏng với "unterminated dollar-quoted string".
 * Bật RLS chỉ cần bảng đã tồn tại, nên đặt nó ngay cạnh bảng là an toàn.
 */
function isRlsEnable(stmt) {
  return /^alter\s+table\s+[^ ]+\s+(enable|force)\s+row\s+level\s+security\b/.test(head(stmt));
}

/**
 * Câu lệnh PHÂN QUYỀN — phải chạy SAU khi mọi bảng/cột đã tồn tại.
 *
 * Cùng nguyên nhân: phần RLS nằm gần đầu schema.sql nhưng liệt kê cả những cột
 * mãi cuối file mới thêm → trên database trắng sẽ lỗi kiểu
 * `column "monthly_revenue_target" ... does not exist`. Supabase SQL Editor chạy
 * cả file trong MỘT transaction nên chỉ một lỗi là rollback sạch toàn bộ.
 */
function isGrantLike(stmt) {
  const h = head(stmt);
  return (
    /^(create|drop)\s+policy\b/.test(h) ||
    /^(grant|revoke)\b/.test(h) ||
    /^alter\s+table\s+[^ ]+\s+(enable|disable|force|no force)\s+row\s+level\s+security\b/.test(h) ||
    /^alter\s+publication\b/.test(h)
  );
}

const line = "-- " + "═".repeat(74);
const header = [
  line,
  "-- mstudo — CÀI ĐẶT MỘT LẦN CHO PROJECT SUPABASE MỚI",
  "--",
  "-- File này do supabase/build-setup-all.mjs sinh ra — ĐỪNG sửa tay, sửa file",
  "-- gốc rồi chạy lại: node supabase/build-setup-all.mjs",
  "--",
  "-- Cách dùng: mở Supabase → SQL Editor → dán toàn bộ file này → Run.",
  "-- Mọi câu lệnh đều idempotent nên chạy lại nhiều lần vô hại.",
  "--",
  "-- Bố cục: PHẦN 1 tạo bảng, PHẦN 2 vá cột/chỉ mục/hàm/seed, PHẦN 3 cấp quyền.",
  "-- Bộ sinh tự xếp lại theo 3 nhịp đó (giữ nguyên thứ tự tương đối trong mỗi",
  "-- nhịp) vì trong file gốc nhiều policy/grant và `alter table add column` đứng",
  "-- TRƯỚC bảng mà chúng tham chiếu — chạy trên database trắng sẽ lỗi.",
  line,
  "",
];

// ── Hàng rào: ORDER phải phủ HẾT thư mục migrations/ ────────────────────────
// Chỉ xét `migrations/`: các file nền (schema.sql, push_subscriptions.sql…) nằm
// ngay trong supabase/ và đã được khai tường minh ở đầu ORDER.
const listed = new Set(ORDER.map(([rel]) => rel));
const missing = readdirSync(join(HERE, "migrations"))
  .filter((f) => f.endsWith(".sql"))
  .map((f) => `migrations/${f}`)
  .filter((rel) => !listed.has(rel))
  .sort();
if (missing.length) {
  console.error(
    `THIẾU ${missing.length} file trong ORDER của supabase/build-setup-all.mjs:\n` +
      missing.map((m) => `  • ${m}`).join("\n") +
      "\n\nsetup-all.sql dựng từ ORDER, nên thiếu ở đây là project mới sẽ thiếu bảng.\n" +
      "Thêm từng dòng vào ORDER (ĐÚNG THỨ TỰ CHẠY, không phải alphabet) rồi chạy lại."
  );
  process.exit(1);
}

/** Tên bảng (public.x) của câu `create table` / `alter table … row level security`. */
function tableOf(stmt) {
  const m = /^(?:create\s+table(?:\s+if\s+not\s+exists)?|alter\s+table)\s+([a-z0-9_."]+)/.exec(head(stmt));
  return m ? m[1].replace(/"/g, "") : null;
}

/** Kéo câu bật RLS của mỗi bảng về LIỀN SAU câu tạo bảng đó (xem isRlsEnable). */
function rlsNextToTable(list) {
  const rls = new Map();
  for (const st of list) if (isRlsEnable(st)) rls.set(tableOf(st), st);
  const out = [];
  const used = new Set();
  for (const st of list) {
    if (isRlsEnable(st)) {
      if (!used.has(st)) out.push(st); // bảng tạo ở file khác → giữ chỗ cũ
      continue;
    }
    out.push(st);
    const t = isTableCreate(st) ? tableOf(st) : null;
    const r = t ? rls.get(t) : null;
    if (r && !used.has(r) && list.indexOf(r) > list.indexOf(st)) {
      out.push(r);
      used.add(r);
    }
  }
  // Câu RLS đứng TRƯỚC câu tạo bảng của nó (không có trong file nào) — giữ nguyên.
  return out.filter((st, i) => !(isRlsEnable(st) && used.has(st) && out.indexOf(st) !== i));
}

/** Đọc một danh sách file SQL rồi xếp lại theo 3 nhịp: bảng → vá → quyền. */
function assemble(files, headLines, footLines = []) {
  const tables = [];
  const setup = [];
  const grants = [];
  let nStmt = 0;

  for (const [rel, desc] of files) {
    const sql = readFileSync(join(HERE, rel), "utf8");
    const banner = ["", line, `-- ▶ ${rel} — ${desc}`, line].join("\n");
    const mine = { tables: [], setup: [], grants: [] };
    for (const stmt of splitStatements(sql)) {
      if (!stmt.trim()) continue;
      nStmt++;
      const bucket = isRlsEnable(stmt) || isTableCreate(stmt) ? "tables" : isGrantLike(stmt) ? "grants" : "setup";
      mine[bucket].push(stmt.trim());
    }
    mine.tables = rlsNextToTable(mine.tables);
    for (const k of ["tables", "setup", "grants"]) {
      const target = k === "tables" ? tables : k === "setup" ? setup : grants;
      if (mine[k].length) target.push(banner, "", mine[k].join("\n\n"), "");
    }
  }

  const body = [
    ...headLines,
    line,
    "-- PHẦN 1 — TẠO BẢNG",
    line,
    ...tables,
    "",
    line,
    "-- PHẦN 2 — CỘT BỔ SUNG, CHỈ MỤC, HÀM, TRIGGER, DỮ LIỆU MẶC ĐỊNH",
    line,
    ...setup,
    "",
    line,
    "-- PHẦN 3 — PHÂN QUYỀN, RLS & POLICY (chạy sau khi mọi bảng/cột đã có)",
    line,
    ...grants,
  ];
  if (footLines.length) body.push("", ...footLines);
  return { text: body.join("\n").replace(/\n{4,}/g, "\n\n\n") + "\n", nStmt };
}

/** Ghi, hoặc ở chế độ --check thì đối chiếu với bản trên đĩa. */
function emit(name, files, headLines, footLines = []) {
  const out = join(HERE, name);
  const { text, nStmt } = assemble(files, headLines, footLines);
  if (process.argv.includes("--check")) {
    let onDisk = "";
    try {
      onDisk = readFileSync(out, "utf8");
    } catch {
      /* chưa có file → coi như đã cũ */
    }
    if (onDisk !== text) {
      console.error(
        `supabase/${name} ĐÃ CŨ so với các file SQL trong repo.\n` +
          "Chạy: node supabase/build-setup-all.mjs"
      );
      process.exit(1);
    }
    console.log(`${name} khớp — ${files.length} file, ${nStmt} câu lệnh.`);
  } else {
    writeFileSync(out, text);
    console.log(
      `Đã ghi ${out} — ${files.length} file, ${nStmt} câu lệnh, ` +
        `${text.split("\n").length} dòng.`
    );
  }
}

/*
 * ─── BẢN KÊ ĐỂ TỰ KIỂM DATABASE ĐANG CHẠY ────────────────────────────────────
 *
 * Vì sao cần. Chuyện đã xảy ra thật: suốt một tuần, mọi migration được dán vào
 * SQL Editor của một project KHÁC với project mà app đang dùng. Supabase báo
 * Success từng lần, app thì thiếu bảng — và không có cách nào biết database thật
 * đang thiếu những gì, vì không ai đọc được nó ngoài chính app.
 *
 * Nên sinh kèm một bản kê: mỗi file migration khai ra những BẢNG nó tạo và
 * những CỘT nó thêm. /api/db-status đọc bản kê này rồi hỏi thẳng database đang
 * chạy từng thứ một, và trả lời bằng danh sách chính xác cái gì còn thiếu.
 *
 * Sinh tự động chứ không viết tay: viết tay thì hôm nay đúng, ba migration nữa
 * là lệch — mà lệch ở đây nghĩa là báo "đủ rồi" trong khi vẫn thiếu, đúng kiểu
 * hỏng đã ngốn mười vòng.
 *
 * Chỉ bắt hai dạng câu lệnh idempotent mà repo này dùng nhất quán:
 *   create table if not exists public.X
 *   alter table public.X add column if not exists Y
 * Dạng khác (index, policy, hàm) cố ý bỏ qua — chúng không kiểm được qua
 * PostgREST, và thiếu bảng/cột mới là thứ làm app vỡ.
 */
function banKe(files) {
  const out = [];
  for (const [rel, desc] of files) {
    const sql = readFileSync(join(HERE, rel), "utf8");
    // `public.` là TUỲ CHỌN trong hai mẫu dưới đây, và đó không phải chuyện nhỏ:
    // album_selection_done.sql viết `alter table albums add column …` không kèm
    // schema, nên bản đầu bỏ sót nó — đúng cái cột mà automations.sql đòi phải
    // có trước. Một điểm mù ở đây nghĩa là báo "đủ rồi" trong khi vẫn thiếu.
    const bang = [...sql.matchAll(/create\s+table\s+if\s+not\s+exists\s+(?:public\.)?(\w+)/gi)].map((m) => m[1]);
    const cot = [
      ...sql.matchAll(/alter\s+table\s+(?:public\.)?(\w+)\s+add\s+column\s+if\s+not\s+exists\s+(\w+)/gi),
    ].map((m) => `${m[1]}.${m[2]}`);
    if (bang.length || cot.length) {
      out.push({ file: rel, mo_ta: desc, bang: [...new Set(bang)].sort(), cot: [...new Set(cot)].sort() });
    }
  }
  return out;
}

{
  const out = join(HERE, "kiem-tra.json");
  const text = JSON.stringify({ sinhBoi: "supabase/build-setup-all.mjs", capNhat: MOI, muc: banKe(ORDER) }, null, 2) + "\n";
  if (process.argv.includes("--check")) {
    let onDisk = "";
    try {
      onDisk = readFileSync(out, "utf8");
    } catch {
      /* chưa có → coi như cũ */
    }
    if (onDisk !== text) {
      console.error("supabase/kiem-tra.json ĐÃ CŨ.\nChạy: node supabase/build-setup-all.mjs");
      process.exit(1);
    }
    console.log(`kiem-tra.json khớp — ${banKe(ORDER).length} migration có bảng/cột.`);
  } else {
    writeFileSync(out, text);
    console.log(`Đã ghi ${out} — ${banKe(ORDER).length} migration có bảng/cột.`);
  }
}

emit("setup-all.sql", ORDER, header);

const byRel = new Map(ORDER);

// ── Bản cập nhật cho project ĐANG CHẠY ──────────────────────────────────────
const moiFiles = MOI.map((rel) => {
  if (!byRel.has(rel)) {
    console.error(
      `MOI có "${rel}" nhưng ORDER thì không.\n` +
        "Mọi file trong MOI phải nằm trong ORDER — nếu không, project mới sẽ thiếu nó."
    );
    process.exit(1);
  }
  return [rel, byRel.get(rel)];
});
// Thứ tự trong MOI phải khớp thứ tự chạy ở ORDER; lệch là chạy sai phụ thuộc.
const rank = new Map(ORDER.map(([rel], i) => [rel, i]));
for (let i = 1; i < MOI.length; i++) {
  if (rank.get(MOI[i]) < rank.get(MOI[i - 1])) {
    console.error(
      `MOI xếp sai thứ tự: "${MOI[i]}" phải đứng TRƯỚC "${MOI[i - 1]}" (theo ORDER).`
    );
    process.exit(1);
  }
}

/*
 * Câu lệnh CUỐI của mỗi gói tính năng: một SELECT liệt kê những gì vừa tạo.
 *
 * Vì sao cần. Một file toàn CREATE/ALTER kết thúc bằng "Success. No rows
 * returned." — với người không đọc SQL thì câu đó đọc y như "chẳng có gì xảy
 * ra". Tệ hơn: chạy nhầm project CŨ cũng cho ra đúng câu ấy. Một bảng kết quả
 * hiện ra là bằng chứng nhìn thấy được, chụp màn hình gửi đi được, và nói đúng
 * project nào vừa nhận thay đổi.
 */
const KIEM_TRA_CUOI = [
  line,
  "-- KIỂM TRA — bảng kết quả dưới đây là BẰNG CHỨNG đã chạy đúng chỗ.",
  "-- Cột `co` phải là `t` (true) hết. Có `f` nào nghĩa là chưa xong.",
  line,
  "select 'album_people'   as thu, to_regclass('public.album_people')   is not null as co",
  "union all",
  "select 'album_photo_people', to_regclass('public.album_photo_people') is not null",
  "union all",
  "select 'album_faces', to_regclass('public.album_faces') is not null",
  "union all",
  "select 'photos.faces_scanned_at', exists (",
  "  select 1 from information_schema.columns",
  "  where table_schema = 'public' and table_name = 'photos' and column_name = 'faces_scanned_at')",
  "union all",
  "select 'albums.faces_clustered_at', exists (",
  "  select 1 from information_schema.columns",
  "  where table_schema = 'public' and table_name = 'albums' and column_name = 'faces_clustered_at');",
  "",
]

// ── Gói riêng từng tính năng ────────────────────────────────────────────────
for (const [name, g] of Object.entries(NHOM)) {
  const files = g.files.map((rel) => {
    if (!byRel.has(rel)) {
      console.error(`NHOM["${name}"] có "${rel}" nhưng ORDER thì không.`);
      process.exit(1);
    }
    return [rel, byRel.get(rel)];
  });
  emit(name, files, [
    line,
    `-- mstudo — ${g.tieuDe}`,
    "--",
    "-- File này do supabase/build-setup-all.mjs sinh ra — ĐỪNG sửa tay.",
    "--",
    "-- Cách dùng: Supabase → SQL Editor → dán TOÀN BỘ file này → Run.",
    "-- Mọi câu lệnh đều idempotent nên chạy lại nhiều lần vô hại.",
    "--",
    ...g.ghiChu,
    line,
    "",
  ], KIEM_TRA_CUOI);
}

emit("cap-nhat.sql", moiFiles, [
  line,
  "-- mstudo — CẬP NHẬT CHO PROJECT SUPABASE ĐANG CHẠY",
  "--",
  "-- File này do supabase/build-setup-all.mjs sinh ra — ĐỪNG sửa tay, sửa file",
  "-- gốc rồi chạy lại: node supabase/build-setup-all.mjs",
  "--",
  "-- Cách dùng: mở Supabase → SQL Editor → dán TOÀN BỘ file này → Run. Một lần.",
  "-- Mọi câu lệnh đều idempotent nên chạy lại nhiều lần vô hại.",
  "--",
  "-- Project MỚI TINH thì đừng dùng file này — dùng supabase/setup-all.sql, nó",
  "-- gồm cả schema nền. File này CHỈ có phần mới, nó giả định database của bạn",
  "-- đã có sẵn albums, photos, profiles, studio_contracts…",
  line,
  "",
]);
