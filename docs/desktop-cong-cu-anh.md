# MStudo Desktop 1.3+ — Công cụ ảnh, album từ máy studio, tối ưu Adobe

> Trạng thái: **Giai đoạn 0 + 1** đã làm (bản desktop 1.3.0); **giai đoạn 2 + 3** đã làm (bản desktop 1.4.0).
> Gói **Studio** và **Photographer Plus** (từ 1.4.8). Đồng bộ Google Drive CỦA STUDIO chỉ gói Studio — Photographer Plus dùng app với đồng bộ Drive tắt: album lấy ảnh thẳng từ máy (`studioDriveAllowed` trong `src/lib/desktop/auth.ts`). Chạy trên **Windows và macOS**.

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
- Bảng điều khiển có **menu trái**: Đồng bộ & sao lưu · Công cụ ảnh (Chép thẻ nhớ, Lọc ảnh theo tên, Xuất JPG từ RAW) · Studio (Album từ máy studio, Tối ưu Adobe — từ 1.4.0).
- Chạy trên macOS: đường dẫn theo dấu ngăn của máy (`platform()`), mở thư mục / trình duyệt bằng `open`, PDF hợp đồng bằng Edge/Chrome nếu có, cập nhật bằng file `.dmg` (mở ra để kéo vào Applications — app chưa ký nên không tự thay được).
- Workflow build thêm job **macOS** (`.dmg` universal: Intel + Apple Silicon), cùng kênh cập nhật `desktop-dev`.

### Giai đoạn 1 — công cụ chạy trên máy ✅ (1.3.0)
**Chép ảnh từ thẻ nhớ** (`ui/tools.js`, `src-tauri/src/media.rs`)
- Rust theo dõi ổ mới mỗi 3 giây (Windows: ký tự ổ; macOS: `/Volumes`); ổ có `DCIM` → hiện cửa sổ và hỏi, **chỉ khi studio bật “Hỏi khi cắm thẻ nhớ”** (từ 1.5.0 mặc định tắt). Không bao giờ tự chép khi chưa hỏi.
- Đọc ngày chụp từ EXIF (JPEG, RAW dạng TIFF, CR3, RAF), không có thì ngày sửa file. Bỏ ảnh thu nhỏ video Sony (`THMBNL`), proxy (`SUB`)…
- Nhớ file đã chép (tên + cỡ + giờ) → cắm lại thẻ chỉ hỏi file mới.
- Chép 2 luồng, ghi `.mstmp` rồi đổi tên, **không ghi đè** (trùng tên khác nội dung → `_1`), giữ ngày sửa; **kiểm tra lại**: băm khi đọc thẻ, đọc lại bản chép rồi so. Lỗi → báo "chưa nên format thẻ".
- Sao lưu ổ thứ hai cùng cấu trúc (hỏi mỗi lần). Gợi ý hợp đồng có `event_date` trùng ngày chụp → chép JPG vào *JPG Goc*, RAW vào *Raw*, video vào *Video Goc* (cần đã chọn thư mục gốc ảnh hợp đồng và đã kết nối Drive — sơ đồ cây lấy từ `/api/desktop/drive/prepare`).

**Lọc ảnh theo tên**: danh sách từ album khách chọn (`GET /api/desktop/albums`, `?id=`) hoặc dán tên; ghép tên cùng luật với web (`matchKey`); chép JPG/RAW/video cùng tên, `.xmp` tuỳ chọn; báo tên không tìm thấy.

**Xuất JPG từ RAW**: tìm JPEG baseline/progressive lớn nhất trong file (bỏ JPEG lossless của cảm biến), chèn EXIF (hướng xoay, ngày chụp, hãng, đời máy) nếu JPEG nhúng thiếu; 3 luồng; không ghi đè; báo ảnh nhúng < 2000px.

**An toàn**: các lệnh chỉ đọc/chép file media (ảnh, RAW, video, .xmp) trong thư mục đã khai báo; tên đích không chứa thư mục; gốc thư mục so theo từng cấp. Test: `npm run test:desktop-tools`, `npm run test:desktop-media` (unit test Rust).

> ⚠️ Cần thử với file RAW thật của các hãng studio đang dùng (Canon CR3/CR2, Nikon NEF, Sony ARW, Fujifilm RAF) trước khi phát hành rộng — test hiện dùng file dựng tay.

### Giai đoạn 2 — Tối ưu Adobe ✅ (1.4.0)
`src-tauri/src/adobe.rs` (đọc máy + thao tác), `ui/pro-core.js` (tính gợi ý), `ui/pro.js` (trang).
- **Kiểm tra máy**: hệ điều hành, CPU, RAM, card đồ hoạ (VRAM), màn hình, ổ đĩa (SSD/HDD/NVMe, chỗ trống), chế độ điện, dịch vụ Adobe, app Adobe đã cài, catalog Lightroom gần nhất (đọc `Lightroom Classic … Preferences.agprefs`) + cỡ preview, cache Camera Raw. Windows: PowerShell CIM; macOS: `sysctl`, `system_profiler`.
- **Gợi ý** (xếp cảnh báo trước): RAM < 16 GB → Smart Preview; catalog trên HDD; máy 2 card mà Lightroom/Photoshop chạy card tích hợp; chế độ điện; kích thước preview chuẩn theo màn hình lớn nhất; cache Camera Raw (10–50 GB theo chỗ trống, đặt trên SSD trống nhiều nhất); scratch disk Photoshop (SSD khác ổ C); preview catalog quá lớn; dịch vụ Adobe tự chạy.
- **Thao tác app tự làm** (Windows, mỗi thao tác có **sao lưu → Khôi phục**): bật *Hiệu suất cao* (`powercfg`, máy không có thì tạo bản sao); đặt Lightroom/Photoshop chạy **card rời** (`HKCU\…\DirectX\UserGpuPreferences`, không cần admin); chuyển dịch vụ Adobe sang *chạy khi cần* (hỏi quyền admin đúng lúc bấm — UAC); tắt app nền Adobe ngay.
- **Tự tắt app nền khi mở Lightroom**: luồng Rust xem tiến trình mỗi 5 giây; Lightroom mở → chờ N giây (mặc định 90, để nhận bản quyền xong) → tắt các app nền đã chọn (`CCXProcess`, `CoreSync`, `AdobeIPCBroker`…), tuỳ chọn đặt Lightroom ưu tiên *High*. **Không bao giờ** tắt Lightroom/Photoshop/Bridge/Camera Raw; `taskkill` không kèm `/T` (không kéo theo tiến trình con).
- macOS: kiểm tra máy, gợi ý, tắt app nền làm được; chế độ điện / dịch vụ / card rời kiểu Windows thì không (không hiện).
- Không sửa file cài đặt của Adobe (Adobe không có cách chỉnh từ ngoài được hỗ trợ). Từ 1.4.1 **mọi gợi ý chưa đạt đều có nút**: thao tác app tự làm; hoặc “Làm trong Lightroom/Photoshop” = hộp thoại các bước đánh số + nút **mở sẵn app** (`adobe_apply("open_app", "lightroom"|"photoshop")` — chỉ mở file app tự dò được, không nhận đường dẫn từ giao diện); hoặc “Mở thư mục” (catalog, cache Camera Raw); “Bật tự tắt” bật mục *Khi mở Lightroom*.
- Rủi ro: app chưa ký số mà đổi dịch vụ / tắt tiến trình dễ bị phần mềm diệt virus nghi ngờ.

### Giai đoạn 3 — Album từ máy studio ✅ (1.4.0)
**Đường đi của ảnh**: trình duyệt khách → `https://sa-<mã>.<LOCAL_ALBUM_DOMAIN>` (Cloudflare) → `cloudflared` trên máy studio → máy chủ ảnh của app ở `127.0.0.1:47811`. Ảnh **không** qua Vercel / `/api/img`.

**Máy chủ mstudo** (`src/lib/local-album.ts`, `src/app/api/desktop/local/*`, migration `supabase/migrations/album_may_studio.sql`)
- `studio_local` (cài đặt studio — KHÔNG có trong bản sao lưu vì chứa token tunnel + khoá ký; khôi phục xong studio bấm “Làm lại”: đồng bộ Drive, kiểu link mặc định, định dạng tên thư mục, máy chính, tunnel, khoá ký), `contract_local` (kiểu link riêng hợp đồng, tên thư mục đã chốt, thư mục ảnh thu nhỏ), `album_local` (album đang lấy ảnh từ máy + kiểu dự phòng), `album_local_photos` (ảnh album ↔ đường dẫn tương đối trên máy). Bật RLS, chỉ service role đọc/ghi.
- `POST /local/register` (chỉ từ app): tạo **Cloudflare Tunnel có tên** + bản ghi CNAME `sa-<hex>` + lấy token qua API Cloudflare; trả khoá ký album. Một máy chính; máy khác → `409 other_main_device`. `POST /local/reset` (`{confirm:"LAM LAI"}`, cả từ web) xoá tunnel + DNS + toàn bộ album_local.
- `POST /local/settings`: đồng bộ Drive, kiểu link mặc định, định dạng tên thư mục (áp dụng cho hợp đồng tạo **sau** lúc lưu — tên đã dùng thì chốt trong `contract_local.folder_name`), kiểu link riêng hợp đồng.
- `POST /local/publish` (chỉ máy chính): nhận danh sách file của thư mục album → tạo album nếu chưa có ("Chọn ảnh · …" / "Giao khách · …") → ghi bảng ảnh.
  - Bật đồng bộ Drive (hoặc hợp đồng đã có thư mục Drive): ảnh album là ảnh Drive như cũ, chỉ ghép tên → đường dẫn trên máy (dự phòng = ảnh Drive nét).
  - Tắt đồng bộ: app tạo ảnh thu nhỏ 1280px, tải thẳng lên **Drive của mstudo** qua link tải lên do máy chủ cấp (`POST /local/upload-sessions`, tối đa 50/lượt) → ảnh album là các ảnh thu nhỏ đó (dự phòng = ảnh thu nhỏ + báo "máy studio đang tắt").
- `/api/desktop/drive/prepare` trả thêm `driveSync`, `linkMode`; tắt đồng bộ + chưa có thư mục Drive → không tạo thư mục Drive, app không tải ảnh lên.
- Thư mục: *JPG Goc* → album chọn ảnh; *File ChinhSua* (+ *Video HoanThien* khi bật Drive) → album giao khách.

**App** (`src-tauri/src/localsrv.rs`, `ui/pro.js`)
- Máy chủ ảnh `tiny_http` chỉ nghe `127.0.0.1`, chỉ đọc file media trong thư mục album đã đăng (so đường dẫn thật sau `canonicalize` → chặn symlink / `..`).
- Link: `/a/<album>/<khoá>/{t|m|f|d}/<đường dẫn tương đối>` — `khoá = HMAC-SHA256(khoá studio, "album:<id>")` 32 ký tự hex; `t` ảnh lưới ≤480px, `m` ảnh xem ≤2048px (cache trên máy, xoay theo EXIF), `f` file gốc (hỗ trợ Range — video tua được), `d` tải về. `/ping` để trang khách biết máy đang bật.
- `cloudflared` tải về lần đầu từ GitHub Cloudflare (~40 MB, vào thư mục dữ liệu app), chạy với `TUNNEL_TOKEN` qua biến môi trường, tự chạy lại nếu thoát. Tắt app từ khay → dừng tunnel.
- Tự đăng lại hợp đồng kiểu *link máy studio* mỗi 4 phút nếu thư mục đổi (so chữ ký tên + cỡ + giờ sửa; file sửa < 1 phút trước thì chờ — đang chép dở); ảnh thu nhỏ chỉ làm lại cho file mới / đã sửa.

**Bổ sung 1.4.1**
- **Kết nối Google Drive của studio ngay trong app** (trang Đồng bộ): `GET /api/desktop/drive/connect` → link OAuth kiểu `studio-desktop:<owner>:<thiết bị>` (ký HMAC như bản web); callback kiểm thiết bị còn hiệu lực + đúng chủ rồi trả trang “Đã kết nối … quay lại MStudo Desktop” (không cần đăng nhập web). App hỏi lại mỗi 3 giây (tối đa 5 phút), thấy kết nối thì chạy đồng bộ ngay. Dùng lại redirect URI cũ — không phải sửa Google Cloud Console.
- **Thư mục riêng cho từng hợp đồng** (nút “Thư mục…”): chọn thư mục ảnh *chọn* / *giao* bất kỳ, đè thư mục theo cây hợp đồng cho vai đó (lưu trong `cfg.local.custom`, không gửi lên máy chủ). Link ảnh dùng thư mục ảo `_chon/<file>`, `_giao/<file>` (máy chủ ảnh: `AlbumRoot.mount`, chỉ file nằm ngay trong thư mục, không đi vào thư mục con).
- **Album từ thư mục không có hợp đồng** (thẻ “Album từ thư mục”): chọn thư mục + tên + loại (chọn ảnh / giao khách) → `POST /api/desktop/local/folder-album` tạo album + `album_local` (contract_id null, dự phòng luôn là ảnh thu nhỏ trên Drive mstudo, thư mục “thu-nho album <id>”) → đăng ảnh như hợp đồng (`/local/upload-sessions` và `/local/publish` nhận `albumId`). Có Sao chép link / Mở album / Đăng lại / Bỏ; tự đăng lại khi thư mục đổi. Album vẫn quản lý được trên web như album thường.
- “Mở album” mở đúng link khách (`/a/<slug>` album chọn, `/album/<slug>` album giao), hợp đồng có 2 album thì hỏi chọn; nhật ký không còn lặp “Đã đăng 0 ảnh” (thư mục trống / không đổi thì im lặng).

**Bổ sung 1.4.2**
- Hiện **tài khoản Google** đang kết nối Drive (app: dòng “Google Drive của studio”; web: trang Đồng bộ Drive) — `about.get` (chạy được với scope `drive.file`), nhớ tạm 10 phút. Kết nối lại bằng tài khoản KHÁC → bỏ thư mục gốc cũ (nằm ở tài khoản kia), lần đồng bộ sau tạo gốc mới.
- “Đăng ảnh” (bấm tay) với hợp đồng kiểu Drive chưa có album → tạo album chọn ảnh (và album giao khách nếu chưa có album nào) từ thư mục Drive ngay (`create: true` → `wireContractAlbums`), không chờ hợp đồng sang “Đang thực hiện”. Không tự chuyển album chọn ảnh sang giao khách — việc đó vẫn theo trạng thái hợp đồng.
- Báo đúng lý do thay vì “Thư mục chưa có ảnh”: thư mục đã xem (thật sự trống); ảnh trên máy nhưng hợp đồng chưa có album (`waiting`); ảnh chưa lên Drive hết (`matched < local` — app tự ghép lại mỗi lượt, tối đa 6 giờ). Chữ ký đăng ảnh gồm cả id album → hợp đồng vừa có album là đăng lại.

**Bổ sung 1.4.3**
- **Thư mục riêng = ảnh lấy thẳng từ máy**, kể cả khi bật đồng bộ Drive (thư mục riêng không được tải lên Drive studio, trước đây ghép với album Drive nên ra 0 ảnh). App gửi `thumbRoles` cho các vai có thư mục riêng, kèm ảnh thu nhỏ trên Drive mstudo; máy chủ đăng vai đó vào **album kiểu ảnh thu nhỏ** (`album_local.fallback = "thumb"`). Ô album của hợp đồng còn trống thì album mới thành album của hợp đồng; đã có album Drive thì **để nguyên** album Drive (không xoá ảnh, không đổi link khách cũ) và tạo album riêng — `localThumbAlbum` chỉ nhận album đã là thumb.
- Giao diện: chọn **Tự động / Sáng / Tối** ở cuối menu trái (`theme.js` nạp trong `<head>`, lưu `localStorage.theme`); mọi màu qua biến CSS. Mở toàn màn hình: nội dung căn giữa, màn ≥1500px xếp thẻ 2 cột; danh sách hợp đồng có ô tìm (bỏ dấu), lọc Tất cả / Có album / Chưa có ảnh, nhãn trạng thái, xếp hợp đồng có album lên đầu, “Xem thêm” theo trang 60.

**Bổ sung 1.4.4 — thư mục con thành mục album**
- Thư mục tự chọn (“Thư mục…” của hợp đồng) và “Album từ thư mục” quét **cả thư mục con**: mỗi thư mục con cấp 1 (gồm mọi cấp dưới nó) là **một mục** trong album — giống thư mục con của album Drive. Ảnh nằm ngay thư mục gốc vào mục mang tên thư mục gốc. Không có thư mục con nào → album một mục như cũ. Bỏ thư mục/file ẩn (“.”, “~”).
- Link ảnh: `<mount>/<đường dẫn con>` (vd `_anh/1/IMG.jpg`); máy chủ ảnh nhận đường dẫn nhiều cấp dưới mount, vẫn chặn `..` và thư mục ẩn, vẫn so đường dẫn thật với gốc.
- Mục = `album_sources` (name = tên thư mục con, kind folder, stage = vai) trỏ tới **thư mục con trên Drive mstudo** chứa ảnh thu nhỏ của mục đó (`chon · <mục>` / `giao · <mục>` trong thư mục ảnh thu nhỏ; công khai “ai có link”). Nhờ vậy mọi chỗ đọc nguồn (đồng bộ lại, tải thư mục, in…) vẫn đúng. `photos.source_id` gán theo mục; vị trí = thứ tự mục × 100000 + thứ tự ảnh.
- Bỏ một mục: gán `photos.source_id = null` TRƯỚC rồi mới xoá nguồn (xoá nguồn dây chuyền xoá ảnh + lượt chọn của khách). Ảnh đổi mục (thêm / đổi tên thư mục con) → giữ nguyên ảnh, máy chủ chuyển mục (1.7.3).
- Cron dọn ảnh thu nhỏ đi vào thư mục con của mục (1 cấp), không bao giờ xoá chính thư mục mục.

**Bổ sung 1.4.5 — tiến trình cả album + dọn bộ nhớ đệm**
- “Chuẩn bị ảnh nhỏ” vẫn chạy từng đợt 50 ảnh nhưng thanh tiến trình tính **cả album**: số ảnh xong/tổng, %, tốc độ, thời gian còn lại (`ProCore.overallProgress` cộng dồn các đợt). Bấm Dừng lúc giữa hai đợt cũng dừng hẳn.
- Trang Album từ máy studio → Cài đặt: “Bộ nhớ đệm ảnh nhỏ” hiện dung lượng + số ảnh nhỏ (`local_cache_info`), nút “Dọn bộ nhớ đệm” (`local_cache_clear`) chỉ xoá `album-cache/thumbs` (ảnh gốc, album, ảnh trên Drive mstudo giữ nguyên; máy chủ ảnh tự tạo lại khi khách xem). Không dọn khi đang chuẩn bị ảnh. Dọn xong bỏ dấu “cache” trong bảng ảnh đã chuẩn bị để lần đăng sau tạo sẵn lại.

**Bổ sung 1.4.6 — đăng dần: ảnh xong tới đâu lên album tới đó**
- Trong lúc chuẩn bị ảnh nhỏ (album từ máy, thư mục riêng, album từ thư mục), sau đợt 50 ảnh đầu tiên app đăng ngay phần đã xong rồi cứ ~1 phút đăng lại một lượt (`ProCore.livePublisher`), kèm `pending` = số ảnh còn lại (theo vai với hợp đồng). Lượt cuối đăng đủ ảnh với `pending: 0`. Bấm Dừng / lỗi giữa chừng → chốt phần đã xong, `pending: 0`. Thanh tiến trình ghi thêm “đã lên album X/Y”.
- Lượt đăng dần gửi mọi ảnh ĐÃ có ảnh nhỏ (cả của lần trước) → không bao giờ xoá ảnh cũ / lượt chọn của khách.
- Máy chủ: `album_local.pending` + `pending_at` (migration album_may_studio.sql). Báo cũ quá 15 phút (app tắt giữa chừng) thì coi như xong. `replaceLocalMap` ghi trước rồi mới xoá phần thừa (khách mở trang đúng lúc đăng không bị chớp sang ảnh dự phòng); publish gọi `revalidateAlbumData`.
- Trang chọn ảnh (/a, V1 + V2): dải trên cùng “Studio đang tải thêm N ảnh — ảnh mới tự hiện”. Lúc còn ảnh đang tải, trang hỏi /select 20 giây/lần (trả thêm `pending`); số còn lại đổi → gọi `/api/a/[slug]/live` (ảnh + mục + bản đồ ảnh máy; album có mật khẩu cần vé) và thay danh sách ảnh tại chỗ. Đang mở ảnh lớn thì đợi đóng rồi mới thay.

**Sửa 1.4.7 — album ra gấp đôi ảnh**
- Nguyên nhân: hai lượt đăng cùng chạy cho một hợp đồng (tự đăng định kỳ — chạy lại vì đăng dần để trống chữ ký — cùng lúc studio bấm “Đăng ảnh”) → cả hai tải ảnh nhỏ lên, mỗi ảnh hai bản, mỗi mục tạo hai lần.
- Sửa: `exclusive()` — mỗi lúc chỉ MỘT lượt đăng (hợp đồng hoặc album thư mục); bấm khi đang có lượt chạy → báo “Đang đăng … — chờ xong”. Tự đăng định kỳ nhường lượt cho đăng tay.
- Album đã bị gấp đôi: bấm “Đăng ảnh” một lần (bản 1.4.7) — lượt đăng chỉ giữ ảnh nhỏ app đang nhớ, xoá bản thừa (cả trên Drive mstudo) và mục trùng tên.

**Bổ sung 1.4.8 — mở app cho gói Photographer Plus**
- `requireDesktopOwner` nhận gói Studio (`tier: "full"`) và Photographer Plus (`"plus"`); kết nối thiết bị (`/api/desktop/devices`) cũng vậy. Trước đây trang tải app ghi Photo+ nhưng máy chủ từ chối (402).
- Photo+ không có Drive của studio: `drive/token` → 409 (như chưa kết nối), `drive/connect` → `planLocked` (app ghi “chỉ có ở gói Studio”), `drive/prepare` trả cây thư mục trên máy (`driveSync: false`, `linkMode: "local"`), `/local` trả `driveAllowed: false` (app khoá công tắc Drive + nút “Link Google Drive”), `/local/settings` luôn ghi `drive_sync = false`, `/local/publish` coi như tắt Drive.
- An toàn: album lấy ảnh từ máy chỉ dùng album của ô hợp đồng khi album đó đã là album ảnh-từ-máy hoặc còn trống (`thumbSlotAlbum`); album có ảnh từ nguồn khác (Drive, gắn tay) thì tạo album mới, không đồng bộ đè.

**Bổ sung 1.4.9 — đăng ảnh nhanh hơn, khởi động cùng máy, trang Google Drive**
- Đăng ảnh nhanh hơn: mỗi ảnh giải mã một lần, thu về 2048px rồi lấy ảnh 480 / 1280 từ bản đó (đo 24MP: ~0,84s → ~0,64s/ảnh); số ảnh giải mã cùng lúc theo CPU (`decode_slots`: số nhân − 1, 2–6), thêm 4 luồng chờ mạng khi tải ảnh thu nhỏ lên Drive mstudo. App xin phiên tải của đợt 50 ảnh **kế tiếp** trong lúc làm đợt hiện tại; máy chủ tạo 25 phiên một lượt (trước 10). Đăng dần ~20 giây/lượt (trước ~1 phút), chạy song song với đợt kế tiếp — lượt cuối chờ lượt đăng dần đang dở xong rồi mới đăng đủ.
- Khởi động cùng máy (`src-tauri/src/autostart.rs`, ô ở thẻ Ứng dụng): Windows ghi `HKCU\…\CurrentVersion\Run` (“MStudo Desktop”), macOS ghi LaunchAgent `~/Library/LaunchAgents/com.mstudo.desktop.plist`; lệnh chạy kèm `--hidden` → app nằm dưới khay. Cửa sổ chính tạo ẩn (`"visible": false`) và chỉ hiện khi không có `--hidden`. Không dùng plugin autostart (kéo theo nâng cấp cả loạt thư viện Tauri).
- Trang **Google Drive** (`ui/drive.js`, phần tính toán `ui/drive-core.js`, lệnh Rust `src-tauri/src/drive.rs`): khối đồng bộ cây hợp đồng chuyển từ trang Đồng bộ sang đây; duyệt từ thư mục gốc MStudo (`/api/desktop/drive/token?root=1` trả `rootId`), tạo thư mục, tải file / cả thư mục lên, tải về (ghi file tạm `.mstudo-part` rồi đổi tên, tên trùng → “a (1).jpg”), đổi tên, cắt–dán, xoá (thùng rác Drive). Thư mục Drive đang gắn với máy (cây hợp đồng, thư mục liên kết) có nhãn “↔ máy” và nút “Mở trên máy”.
- **Thư mục liên kết**: thư mục studio tự chọn ↔ một thư mục Drive. Đi cùng lượt đồng bộ Drive (`runDriveSync` → `window.drivePairJobs` → `driveSyncRun(…, extra)`), chung thanh tiến trình, thử lại, bỏ bản cũ khi file đổi. Một chiều máy → Drive, xoá trên máy không xoá trên Drive. Manifest `mstudo-drive.json` nằm trong thư mục trên máy (ID thư mục con trên Drive + file đã tải). Bỏ file hệ thống / ẩn / đang chép (< 1 phút).
- Giới hạn: quyền Drive là `drive.file` — app chỉ thấy thư mục / file do mstudo tạo hoặc tải lên; file studio tự tải bằng web Google Drive không hiện. Gói Photographer Plus: trang hiện ghi chú gói, không có trình quản lý.
- File chọn qua hộp thoại (`pick_files`, `pick_folder_grant`) được cấp quyền đọc/ghi trong phiên (danh sách `PICKED`, `set_roots` không xoá).
- **Tự tiếp tục khi rớt mạng / tắt máy**: hàng đợi tải lên / tải về của trang Drive lưu ở `localStorage.drvQueues` (xong file nào bỏ file đó); mất mạng → giữ file, có mạng (sự kiện `online`) hoặc 1 phút sau chạy tiếp, mở app là chạy tiếp. File lớn (> 8 MB) tải lên theo phiên resumable của Google: URL phiên lưu ở `upload-sessions.json` (khoá = đường dẫn + cỡ + mtime + thư mục + tên, 6 ngày), lần sau hỏi Google byte đã nhận (`Content-Range: bytes */<tổng>` → 308 + `Range`) rồi gửi tiếp. Tải về ghi `<tên>.mstudo-part`, lần sau xin `Range: bytes=<đã có>-` (206 nối tiếp, 200 làm lại, 416 là đủ). Rớt mạng giữa chừng thử lại 6 lần (5·n giây). Ảnh thu nhỏ đăng album ghi sổ sau mỗi đợt — mất điện không làm lại ảnh đã xong.
- **Tốc độ & giờ đồng bộ** (thẻ trên trang Drive, `cfg.net`, `DriveCore.netPolicy`): giới hạn tốc độ tải lên (Mbps, cả ngày hoặc trong khung giờ) — Rust `uplimit.rs` xếp hàng theo thời gian cho MỌI lượt tải lên (Drive studio, ảnh thu nhỏ), khối 1 MB khi đang giới hạn; “file lớn chỉ tải trong khung giờ” (vd > 100 MB, 22:00 → 06:00, qua đêm được): lượt đồng bộ tự động hoãn file lớn tới khung giờ (manifest chưa ghi nên không mất); tải tay trên trang Drive không hoãn, chỉ bị giới hạn tốc độ.
- **Khách chọn xong → gom ảnh cho thợ chỉnh** (trang Lọc ảnh theo tên): app hỏi `/api/desktop/albums?done=1` mỗi 3 phút (album có `selection_done_at` trong 30 ngày, kèm `contractId`); album mới chọn xong → ghi log, nháy cửa sổ, hộp thoại (tắt được), số trên menu. **Gom ảnh** = lấy tên ảnh khách chọn, quét thư mục hợp đồng (+ thư mục riêng / thư mục album) tìm JPG + RAW + .xmp, chép (có kiểm tra) vào thư mục con `Khach Chon`. Thư mục `Khach Chon` không bị gom lại, không được đăng lên album, không nằm trong cây đồng bộ Drive. Lần chạy đầu không báo dồn album cũ.
- **Ổ cứng** (thẻ trên trang Drive): lệnh `disk_space` (Windows `GetDiskFreeSpaceExW`, macOS `df -Pk`) — ổ chứa ảnh còn dưới N GB (mặc định 50) → dải cảnh báo, nhãn “ổ đầy” ở menu, hộp thoại tối đa 1 lần/ngày. **Dọn ảnh hợp đồng cũ**: chỉ hợp đồng *đã hoàn thành* quá N tháng (mặc định 6), chỉ thư mục có tải lên Drive (bỏ thư mục loại trừ như Raw), bỏ hợp đồng tắt đồng bộ Drive hoặc có album đang lấy ảnh từ máy; mỗi file chỉ xoá khi **Drive có thật** (manifest ghi id + cỡ + mtime và file Drive cùng id cùng cỡ, hoặc Drive có file cùng tên cùng cỡ). Xoá vĩnh viễn sau khi gõ “XOA”; thư mục hợp đồng giữ nguyên.
- **Thư mục liên kết kéo file từ Drive về** (ô “Kéo file mới từ Drive về máy” từng liên kết, `DriveCore.pullPlan`): dò cây Drive tối đa 10 phút/lần (bấm Đồng bộ ngay thì ngay); file Drive chưa có trên máy → tải về qua hàng đợi lưu lại (tự tiếp tục); file có sẵn cùng tên cùng cỡ → ghi nhận; trùng tên khác cỡ → giữ bản trên máy. File đã từng tải lên / tải về ghi id trong manifest (`pulled`) — xoá trên máy thì thôi, không kéo lại; file vừa kéo về được ghi manifest trước khi lượt quét kế tiếp kịp tải ngược lên (`localStorage.drvAdopt`). Bỏ Google Docs/Sheets và tên có ký tự Windows không cho.
- **JPG + RAW chung một thư mục** (tự phân loại theo đuôi, không cần tách thư mục): trang Drive (và ô “Loại ảnh” trong thẻ Cài đặt của trang Album từ máy studio — cùng một tuỳ chọn) chọn tải lên **Chỉ JPG** (mặc định) / **Chỉ RAW** / **Cả JPG và RAW** (`cfg.driveKinds`, `DriveCore.syncKindOk`; .xmp đi theo RAW; video và file khác luôn tải). Áp cho cây hợp đồng, thư mục liên kết và “Tải thư mục lên” (`pairPlan(…, cfg.driveKinds)`); chọn từng file tải lên thì tải đúng file đã chọn. Album từ Drive (`resolveSource` → `albumMedia`, `src/lib/drive-walk.ts`): thư mục có ảnh JPG thì bỏ RAW (khách chọn trên bản JPG); thư mục toàn RAW giữ RAW (ảnh xem trước của Drive). Album lấy ảnh thẳng từ máy: chọn loại file riêng từ 1.5.0 (bên dưới).
- Trang Album từ máy studio, màn hình rộng: hai cột cao bằng nhau — cột trái “Máy chính chứa ảnh”, “Tên thư mục hợp đồng”, “Bộ nhớ đệm ảnh nhỏ”; cột phải “Cài đặt” (đồng bộ Drive, loại ảnh, link album mặc định).
- **Máy studio trên web** (migration `may_studio_trang_thai.sql`, thẻ “Máy studio” ở trang MStudo Desktop V2): máy chính gửi `POST /api/desktop/local/status` mỗi 5 phút (tunnel, lượt xem, album, lần đồng bộ Drive cuối, file chờ, dung lượng ổ, phiên bản); im quá 12 phút = tắt. Báo chủ studio (chuông + push) **một lần mỗi đợt tắt** (`offline_alerted_at`, ghi có điều kiện): cron `/api/cron/studio-machine` hằng ngày cho máy tắt quá N giờ (mặc định 2, 0 = không báo, chỉnh trên web), và ngay khi khách mở album lấy ảnh từ máy lúc máy đã im > 15 phút (`/api/a/<slug>/local-offline`). Máy gửi lại tình trạng → xoá cờ, báo “đã hoạt động lại”.

**Bổ sung 1.5.0 — chọn loại file, chép ảnh khách chọn, hợp đồng không tự tạo album**
- **Hỏi khi cắm thẻ nhớ**: mặc định tắt. Máy cập nhật từ bản cũ cũng tắt một lần (`cfg.card.askReset`); studio bật lại thì giữ.
- **Loại file khách xem** (album từ thư mục và “Thư mục…” của hợp đồng): *Chỉ JPG* (mặc định) / *Chỉ RAW* / *Cả hai* — `kinds` trong `cfg.local.folders[k]` và `cfg.local.custom[id]`, lọc ở `ProCore.publishFiles`. RAW: máy chủ ảnh (`localsrv.rs`) lấy ảnh JPEG lớn nhất nhúng trong file làm ảnh lưới / ảnh xem / ảnh dự phòng; khách bấm tải thì nhận file RAW. RAW không có ảnh nhúng → ảnh đó không lên album.
- **Chép ảnh khách chọn**: hộp thoại chọn thư mục ảnh gốc, **thư mục chép vào** (gợi ý `Khach Chon` trong thư mục gốc) và loại file *Cả JPG và RAW* (mặc định) / *Chỉ JPG* / *Chỉ RAW* (.xmp đi theo RAW). Mở từ danh sách “Khách đã chọn xong”, từ từng album thư mục, từ từng hợp đồng có album chọn. Thư mục đã chép nhớ ở `cfg.pickDests` → không đăng lên album, không chép lại (`ToolsCore.isPickCopy`); chặn chép vào chính thư mục gốc hoặc thư mục con đang có ảnh (`pickDestProblem`).
- **Hợp đồng mới không tự có album** (`autoCreatesAlbum`, `src/lib/album-mode.ts`): mọi hợp đồng có `album_mode` (desktop / manual) chờ studio tự thêm — dán link Drive hoặc “Tạo từ thư mục hợp đồng” ở tab Sản phẩm, hoặc trong app bấm “Đăng ảnh” / “Thư mục…”. Hợp đồng cũ `album_mode = null` giữ cách tự động. `drive/prepare` trả `autoAlbum`; `/local/publish` không có `create: true` thì báo `waiting`, không tạo album.
- Album từ thư mục **gắn vào hợp đồng** “Nhập link ảnh riêng”: `GET /api/desktop/local/folder-album` liệt kê hợp đồng còn thiếu album, `POST` nhận `contractId` (ô album đã có → 409 `has_album`). Album loại này không nhận link Drive; dán link ảnh hoàn thiện sẽ tạo album giao khách riêng.

**Bổ sung 1.6.0 — cài đặt album ngay trong app**
- Nút **Cài đặt album…** ở từng album thư mục và từng hợp đồng đã có album (kể cả link Drive; `has_album` trong `/api/desktop/contracts?drive=1`); hợp đồng có hai album thì hỏi chọn. Sau khi tạo album từ thư mục cũng mở được ngay.
- Chỉnh nhanh: tên, số ảnh chọn tối đa (album chọn ảnh), cho tải ảnh, watermark + chữ (theo gói; album giao khách ghi `watermark_delivery`), xuất bản, đặt / đổi / gỡ mật khẩu. App chỉ gửi mục vừa đổi (`ProCore.settingsDiff`) → không đè phần đang sửa trên web.
- API `GET/POST /api/desktop/albums/settings` (`?id=` / `?contract=`), luật ở `src/lib/album-quick-settings.ts`, luôn lọc theo chủ studio của máy; chỉ báo có / không có mật khẩu, không trả mã băm.
- Nút **Mở cài đặt trên mstudo** mở `/dashboard/albums/<id>?tab=settings` cho các mục còn lại.

**Bổ sung 1.7.0 — đăng nhiều album, thêm album theo sự kiện**
- **Hàng đợi đăng** (`ProCore.publishQueue`): vẫn MỖI LÚC MỘT album (hai lượt cùng chạy từng làm trùng ảnh), album bấm sau tự chạy khi album trước xong, lỗi hoặc bị Dừng. Nút của album đang chờ thành “Đang chờ · bỏ”. Tự đăng định kỳ nhường khi hàng đợi có việc; app không tự cập nhật khi đang đăng (`window.publishBusy`).
- **Đăng xong**: thẻ ở góc phải có **Sao chép link**, Cài đặt album…; thẻ không chặn album kế tiếp. Album chưa có ảnh thì không có nút link.
- **Thêm album cho hợp đồng**: hợp đồng đã có album (đính hôn) vẫn chọn được trong “Tạo album từ thư mục” để thêm album khác (đám cưới). `GET …/folder-album?extra=1`, `POST` với `extra: true`. Trên web: tab Sản phẩm › “Thêm album cho sự kiện khác”. Lưu ở bảng `contract_albums` (`supabase/migrations/album_theo_su_kien.sql`); album chính vẫn ở `selection_album_id` / `gallery_album_id`. Lời mời / nhắc chọn ảnh tự động và “Giao khách ngay” chỉ áp cho album chính; album thêm gửi bằng nút Chép link / Gửi Zalo, chuyển giai đoạn trong trang album.
- **Album có ảnh mới tới khách** (`albumsWithPhotos`): cổng khách, kế hoạch cưới, chatbot, lời mời / nhắc chọn ảnh, tin báo giao ảnh và nút Gửi Zalo đều bỏ qua album chưa có ảnh.
- **Sửa “Mở cài đặt trên mstudo” mở ra thư mục**: `explorer <url>` gặp địa chỉ có `?a=b` thì mở Documents; nay dùng `ShellExecuteW`.

**Bổ sung 1.7.1** — link “Sao chép link” / “Mở album” dùng tên miền của studio (`studioHost` trong `GET /api/desktop/local`, cùng luật `getStudioHost`: website đã xuất bản, tên miền riêng đã xác minh → tên miền phụ → mstudo).

**Bổ sung 1.7.2** — album đăng dở (bấm Dừng / tắt app) làm tiếp được phần còn lại:
- `cfg.local.unfinished[key] = { done, total }`: nút thành “Đăng tiếp”; mở lại app thì tự chạy tiếp (kể cả hợp đồng chưa kịp có album). Bấm Dừng thì app không tự chạy lại cho tới khi bấm “Đăng tiếp” hoặc mở lại app.
- Sổ ảnh nhỏ chuyển từ localStorage sang IndexedDB `mstudo-thumbs` (mỗi album một dòng); ảnh không còn trong album thì bỏ khỏi sổ.
- Ảnh hỏng / đợt lỗi không chặn các đợt sau; ảnh chưa tải được thì tự thử lại, tối đa 5 lượt với cùng bộ ảnh.
- Không mở được thư mục (ổ rời chưa cắm…) → báo lỗi, KHÔNG đăng danh sách rỗng (xoá ảnh trong album).

**Bổ sung 1.7.3** — bấm “Đăng ảnh” lấy luôn ảnh vừa chép / vừa xuất (quét lại sau 3 giây, file không đổi là lấy; tự đăng định kỳ vẫn chờ file yên 1 phút); ảnh có ngày sửa ở tương lai không còn bị bỏ. Thẻ kết quả nói rõ ảnh nào không lên và lý do (`ProCore.skipNote`), hoặc “Không thấy ảnh mới trong <thư mục>”.
- Đổi tên thư mục / chuyển ổ đĩa: “Đổi thư mục…” (album từ thư mục) hoặc “Thư mục…” (hợp đồng) rồi chọn lại — cùng album, cùng link. `ProCore.matchKnown` nhận ra ảnh cũ theo đường dẫn, tên + cỡ, cỡ + giờ sửa nên không tải lại và giữ lượt chọn; đổi tên thư mục con / tên file cũng vậy (app tự nhận).
- Ảnh đổi mục: app không tải lại, máy chủ chuyển mục và chuyển file trên Drive mstudo (`moveThumbs`).
- 1.7.4: dòng album ghi luôn “thư mục có N ảnh” và cảnh báo ảnh chưa lên kèm lý do (`uploadWhy`; máy chủ trả `reason` khi Drive từ chối mở phiên tải, vd `storageQuotaExceeded`).
- Không còn ảnh cũ nào trong thư mục → hỏi trước khi thay (tự đăng thì dừng). Nút đồng bộ trên web bỏ qua album lấy ảnh từ máy.

**Trang khách** (`src/app/a/[slug]/LocalAlbumImg.tsx`, địa chỉ ảnh chung ở `album-img.tsx`): album có ảnh trên máy → dùng link máy studio, **cả giao diện V1 lẫn V2**; ping không được hoặc ảnh lỗi → chuyển sang ảnh Drive ngay; dự phòng kiểu ảnh thu nhỏ thì hiện dải báo "máy studio đang tắt". Tải ảnh: link `d` của máy studio.
- **Album có mật khẩu**: trang không gửi link ảnh (có khoá ký); `/api/a/<slug>/access` và `/api/album/<slug>/access` gửi `local` **sau khi** mật khẩu đúng, trang chuyển sang ảnh máy studio mà không dựng lại album.

**Dọn ảnh thu nhỏ** (`/api/cron/cleanup-local-thumbs`, thứ Hai hằng tuần): sổ `local_thumb_folders` (thư mục ↔ hợp đồng) + `local_thumb_albums` (thư mục ↔ album đang hiện ảnh trong đó). Hợp đồng bị xoá (contract_id → null) — album đi kèm vẫn còn và vẫn hiện ảnh thu nhỏ, nên cron chỉ xoá ảnh không album nào còn dùng; hết album (album bị xoá) thì xoá cả thư mục. Ảnh thu nhỏ bị thay khi đăng lại đã xoá ngay lúc đăng. "Làm lại" máy chính KHÔNG xoá ảnh thu nhỏ (album vẫn đang dùng).

**Cấu hình máy chủ** (biến môi trường Vercel): `CLOUDFLARE_API_TOKEN` (quyền *Account › Cloudflare Tunnel: Edit* + *Zone › DNS: Edit*), `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_ZONE_ID`, `LOCAL_ALBUM_DOMAIN` = **tên miền gốc** của zone, vd `mstudo.vn` → máy studio là `sa-<hex>.mstudo.vn` (một cấp, chứng chỉ Universal SSL miễn phí của Cloudflare phủ được; dùng tên miền con như `anh.mstudo.vn` thì phải mua Advanced Certificate cho `*.anh.mstudo.vn`). Dự phòng ảnh thu nhỏ cần Drive quản trị mstudo đã kết nối (như "Drive mstudo" hiện có).

**Giới hạn đã biết**
- Tắt đồng bộ Drive: chỉ ảnh JPG/PNG và RAW có ảnh thu nhỏ dự phòng; video, HEIC cần bật đồng bộ Drive.
- Tắt đồng bộ Drive + máy studio tắt: các tính năng web đọc ảnh từ Drive (gom mặt, tìm BIB, in, ghép ảnh, tải ảnh) chạy trên ảnh thu nhỏ 1280px.
- Khách xem nhiều = dùng **băng thông upload của studio**; máy tắt / mất mạng → khách xem bản dự phòng.
- Chưa thử với tài khoản Cloudflare / Drive thật trong môi trường phát triển — cần thử một studio trước khi bật rộng.

Test: `npm run test:desktop-pro` (tính toán + chốt an toàn), `cargo test` trong `desktop/src-tauri` (adobe, localsrv: khoá ký, Range, chặn đường dẫn).
