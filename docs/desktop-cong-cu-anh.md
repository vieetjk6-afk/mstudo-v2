# MStudo Desktop 1.3+ — Công cụ ảnh, album từ máy studio, tối ưu Adobe

> Trạng thái: **Giai đoạn 0 + 1 đã làm** (bản desktop 1.3.0). Giai đoạn 2, 3 chưa làm.
> Chỉ gói Studio (như cả app desktop). Chạy trên **Windows và macOS**.

## 1. Quyết định đã chốt (12/2026)

| # | Hạng mục | Quyết định |
| --- | --- | --- |
| 1 | Nền tảng / gói | Windows + macOS, chỉ gói Studio |
| 2 | Ký số app | Tạm chưa (Windows: SmartScreen; macOS: chuột phải → Open lần đầu) |
| 3 | Thứ tự | Giai đoạn 0 → 1 → 2 → 3 (bảng dưới) |
| 4 | Tên miền | Đang dùng DNS Cloudflare → giai đoạn 3 dùng Cloudflare Tunnel có tên, địa chỉ cố định mỗi studio |
| 5 | Máy studio tắt | Album dùng **ảnh thu nhỏ lưu trên Google Drive của mstudo** (không lưu ở máy chủ), báo khách "máy chủ studio đang tắt nên chưa xem được ảnh nét". Studio có bật đồng bộ Drive → tự chuyển sang ảnh trên Drive của studio |
| 6 | Link máy hay link Drive | Studio chọn mặc định lúc cài đặt; đổi riêng từng hợp đồng được |
| 7 | Tên thư mục hợp đồng | Studio chọn định dạng lúc cài đặt, áp dụng cho **hợp đồng mới** |
| 8 | Thư mục ↔ album | JPG Goc → album chọn ảnh · File ChinhSua → album giao khách · Video HoanThien → video hợp đồng |
| 9 | Tải ảnh gốc | Khách tải ảnh gốc thẳng từ máy studio (qua Cloudflare, không qua máy chủ mstudo) |
| 10 | Nhiều máy | Chọn **1 máy chính** chứa ảnh, không đổi được; đổi = làm lại |
| 11 | Ảnh ngày cũ trên thẻ | Báo có ảnh ngày cũ, hỏi chép tất cả hay chỉ hôm nay |
| 12 | Tên thư mục ngày | Không dấu: `2026/Thang 12/Ngay 06-12` |
| 13 | RAW / JPG | Tách riêng `Photo/RAW` và `Photo/JPG` (JPG cho khách xem/chọn); video vào `Video` |
| 14 | Gợi ý hợp đồng | Có — chép xong gợi ý chép vào thư mục hợp đồng chụp cùng ngày |
| 15 | Sao lưu ổ thứ hai | Có, hỏi mỗi lần chép |
| 16 | Lọc ảnh theo tên | Album khách chọn **và** dán tên; chỉ CHÉP, không di chuyển; có tuỳ chọn bỏ `.xmp` |
| 17 | RAW → JPG | Lấy JPG nhúng sẵn trong RAW (nhanh); ảnh nhúng nhỏ thì báo rõ |
| 18 | Đích xuất JPG | JPG Goc của hợp đồng hoặc thư mục tự chọn |
| 19 | Tối ưu Adobe | Lightroom Classic, Photoshop, Camera Raw |
| 20 | Phím tắt Lightroom | Bỏ qua |

## 2. Tài nguyên máy chủ

| Tính năng | Máy chủ mstudo (Vercel + Supabase) |
| --- | --- |
| Chép thẻ nhớ, xuất JPG từ RAW, tối ưu Adobe | **Không tốn** — chạy hoàn toàn trên máy studio |
| Lọc ảnh theo tên | Gần như không: 1 lượt đọc danh sách album + 1 lượt đọc tên ảnh khách chọn (`/api/desktop/albums`) |
| Album từ máy studio (giai đoạn 3) | Nhẹ **nếu ảnh đi thẳng** trình duyệt khách ← Cloudflare ← máy studio. KHÔNG BAO GIỜ cho ảnh đi qua `/api/img` hay Vercel — đó là chỗ duy nhất làm phí băng thông tăng vọt. Máy chủ chỉ lưu danh sách ảnh như với Drive |

Thứ tốn tài nguyên ở giai đoạn 3 là **máy studio và mạng upload của studio**, không phải máy chủ.

## 3. Các giai đoạn

### Giai đoạn 0 — giao diện mới ✅ (1.3.0)
- Bảng điều khiển có **menu trái**: Đồng bộ & sao lưu · Công cụ ảnh (Chép thẻ nhớ, Lọc ảnh theo tên, Xuất JPG từ RAW) · Sắp có (Tối ưu Adobe, Album từ máy studio).
- Chạy trên macOS: đường dẫn theo dấu ngăn của máy (`platform()`), mở thư mục / trình duyệt bằng `open`, PDF hợp đồng bằng Edge/Chrome nếu có, cập nhật bằng file `.dmg` (mở ra để kéo vào Applications — app chưa ký nên không tự thay được).
- Workflow build thêm job **macOS** (`.dmg` universal: Intel + Apple Silicon), cùng kênh cập nhật `desktop-dev`.

### Giai đoạn 1 — công cụ chạy trên máy ✅ (1.3.0)
**Chép ảnh từ thẻ nhớ** (`ui/tools.js`, `src-tauri/src/media.rs`)
- Rust theo dõi ổ mới mỗi 3 giây (Windows: ký tự ổ; macOS: `/Volumes`); ổ có `DCIM` → hiện cửa sổ và hỏi. Không bao giờ tự chép khi chưa hỏi.
- Đọc ngày chụp từ EXIF (JPEG, RAW dạng TIFF, CR3, RAF), không có thì ngày sửa file. Bỏ ảnh thu nhỏ video Sony (`THMBNL`), proxy (`SUB`)…
- Nhớ file đã chép (tên + cỡ + giờ) → cắm lại thẻ chỉ hỏi file mới.
- Chép 2 luồng, ghi `.mstmp` rồi đổi tên, **không ghi đè** (trùng tên khác nội dung → `_1`), giữ ngày sửa; **kiểm tra lại**: băm khi đọc thẻ, đọc lại bản chép rồi so. Lỗi → báo "chưa nên format thẻ".
- Sao lưu ổ thứ hai cùng cấu trúc (hỏi mỗi lần). Gợi ý hợp đồng có `event_date` trùng ngày chụp → chép JPG vào *JPG Goc*, RAW vào *Raw*, video vào *Video Goc* (cần đã chọn thư mục gốc ảnh hợp đồng và đã kết nối Drive — sơ đồ cây lấy từ `/api/desktop/drive/prepare`).

**Lọc ảnh theo tên**: danh sách từ album khách chọn (`GET /api/desktop/albums`, `?id=`) hoặc dán tên; ghép tên cùng luật với web (`matchKey`); chép JPG/RAW/video cùng tên, `.xmp` tuỳ chọn; báo tên không tìm thấy.

**Xuất JPG từ RAW**: tìm JPEG baseline/progressive lớn nhất trong file (bỏ JPEG lossless của cảm biến), chèn EXIF (hướng xoay, ngày chụp, hãng, đời máy) nếu JPEG nhúng thiếu; 3 luồng; không ghi đè; báo ảnh nhúng < 2000px.

**An toàn**: các lệnh chỉ đọc/chép file media (ảnh, RAW, video, .xmp) trong thư mục đã khai báo; tên đích không chứa thư mục; gốc thư mục so theo từng cấp. Test: `npm run test:desktop-tools`, `npm run test:desktop-media` (unit test Rust).

> ⚠️ Cần thử với file RAW thật của các hãng studio đang dùng (Canon CR3/CR2, Nikon NEF, Sony ARW, Fujifilm RAF) trước khi phát hành rộng — test hiện dùng file dựng tay.

### Giai đoạn 2 — Tối ưu Adobe (chưa làm)
- Kiểm tra máy: CPU, RAM, card đồ hoạ, màn hình, vị trí catalog (SSD/HDD).
- Danh sách kiểm tra Lightroom Classic / Photoshop / Camera Raw: GPU, bộ nhớ đệm Camera Raw, Smart Preview, kích thước preview chuẩn, chế độ điện, ưu tiên CPU.
- Tắt Adobe chạy nền khi mở Lightroom (chờ nhận bản quyền xong); không bao giờ tắt Lightroom/Photoshop/Bridge.
- Mọi thay đổi có sao lưu + khôi phục; việc cần quyền admin thì Windows hỏi đúng lúc bấm.
- macOS: phần tắt tiến trình nền + cài đặt Lightroom/Camera Raw làm được; chế độ điện / ưu tiên CPU kiểu Windows thì không.
- Rủi ro: app chưa ký số mà đổi dịch vụ / tắt tiến trình dễ bị phần mềm diệt virus nghi ngờ.

### Giai đoạn 3 — Album từ máy studio (chưa làm)
- App chạy máy chủ ảnh nhỏ trên máy studio (chỉ đọc, chỉ các thư mục hợp đồng đã đăng ký, có ảnh thu nhỏ cache trên máy) + **Cloudflare Tunnel có tên** dưới tên miền mstudo (vd `<studio>.anh.<tên miền>`); máy chủ mstudo tạo tunnel + token cho từng studio qua API Cloudflare.
- Album thêm kiểu nguồn "máy studio" song song Drive (ảnh hiện gắn `drive_file_id` ở khoảng 76 file: album, gom mặt, tìm BIB, collage, in, yêu cầu sửa, tải gốc…).
- Link ảnh có chữ ký theo album (không dò được file khác trên máy).
- Ảnh thu nhỏ dự phòng khi máy tắt lưu trên Drive của mstudo (quyết định #5) — cần tính dung lượng Drive đó (~100–200 KB/ảnh).
- Định dạng tên thư mục hợp đồng do studio chọn; công tắc bật/tắt đồng bộ Drive; chọn máy chính.
- Bộ cài nặng thêm ~50 MB (cloudflared).
