# Biến môi trường — tra cứu đầy đủ

Dùng cho bước **A3** của [`chuyen-doi-mstudo-2.0.md`](./chuyen-doi-mstudo-2.0.md):
nạp biến từ Vercel CŨ sang Vercel MỚI.

Bảng dưới đối chiếu **danh sách thật ở Vercel cũ** với **code hiện tại**.
`.env.example` liệt kê đúng 51 biến này kèm chú thích kỹ thuật, nhưng nó không
nói biến nào **phải đổi** khi chuyển — đó là việc của file này.

> 💡 **Không muốn động vào biến nào cả?** Có cách: giữ nguyên project Vercel cũ,
> chỉ đổi repo nguồn của nó. Khi đó bạn chỉ sửa **3 khoá Supabase + thêm
> `CRON_SECRET`**, 28 biến còn lại nằm yên tại chỗ và **cả chương 7 dưới đây trở
> nên thừa**. Xem [`cach-don-gian-nhat.md`](./cach-don-gian-nhat.md).

---

# 0. Bảng tra 1 phút — cả 51 biến trong một bảng

Cột **Xử lý** đọc thế này:

| Ký hiệu | Nghĩa |
|---|---|
| 🔴 | **phải đổi giá trị** — chép nguyên là hỏng âm thầm |
| 🆕 | **tạo mới** — bản cũ không có |
| 🟢 | **chép nguyên si** từ Vercel cũ |
| ⚪ | **bản cũ không có** — cứ để trống, tính năng đó vốn đã tắt |

| Biến | Xử lý | Ghi chú |
|---|---|---|
| `CHAT_PROVIDERS` | 🟢 | **để trống** — code tự dùng `GEMINI_API_KEY`, xem 7.6 |
| `CRON_SECRET` | 🆕 | mục 2 |
| `DRIVE_IMG_CACHE_BUCKET` | ⚪ | **nên để trống** — bucket này làm vượt hạn mức Supabase cũ |
| `DRIVE_IMG_CACHE_MAX_AGE_DAYS` | ⚪ | như trên |
| `DRIVE_IMG_CACHE_MAX_BYTES` | ⚪ | như trên |
| `DRIVE_IMG_CACHE_MAX_WIDTH` | ⚪ | như trên |
| `DRIVE_IMG_CACHE_ORIGINALS` | ⚪ | như trên |
| `EMAIL_FROM` | ⚪ | đi cặp với `RESEND_API_KEY` |
| `GEMINI_API_KEY` | 🟢 | 🔒 **tạo khoá mới** ở aistudio.google.com, đừng tìm khoá cũ |
| `GEMINI_MODEL` | ⚪ | thiếu thì dùng model mặc định trong code |
| `GOOGLE_ADMIN_DRIVE_REDIRECT_URI` | 🟢 | **tự gõ được**, không cần đọc bản cũ — mục 3 |
| `GOOGLE_API_KEY` | 🟢 | 🔒 |
| `GOOGLE_API_REFERER` | 🟢 | **để trống cũng chạy** — mặc định `https://mstudo.com/` |
| `GOOGLE_CALENDAR_REDIRECT_URI` | 🟢 | **tự gõ được** — mục 3 |
| `GOOGLE_CLIENT_SECRET` | 🟢 | 🔒 đừng Reset khi bản cũ còn chạy — xem 7.3 |
| `GOOGLE_FILTER_DRIVE_REDIRECT_URI` | 🟢 | **tự gõ được** — mục 3 |
| `GOOGLE_STORY_REDIRECT_URI` | 🟢 | **tự gõ được** — mục 3 |
| `GOOGLE_STUDIO_DRIVE_REDIRECT_URI` | 🟢 | **tự gõ được** — mục 3 |
| `IMG_CDN_REDIRECT` | 🟢 | **để trống** — bản cũ đặt `0` thì ĐỪNG chép, xem 4d |
| `CSP_REPORT_ONLY` | ⚪ | **để trống** — chỉ đặt `1` khi đang ngồi test CSP siết chặt ở staging, xem mục 4d |
| `NEXT_PUBLIC_ADMIN_HOST` | 🟢 | `admin.mstudo.com` |
| `NEXT_PUBLIC_APP_HOST` | ⚪ | đã ngừng dùng |
| `NEXT_PUBLIC_DESKTOP_DOWNLOAD_URL` | 🟢 | để trống → nút tải rơi về trang GitHub Releases |
| `NEXT_PUBLIC_DESKTOP_RELEASES_REPO` | ⚪ | để trống → `vieetjk6-afk/mstudo-desktop` (kênh tự cập nhật); **phải là repo công khai** |
| `NEXT_PUBLIC_GOOGLE_API_KEY` | 🟢 | |
| `NEXT_PUBLIC_GOOGLE_APP_ID` | 🟢 | |
| `NEXT_PUBLIC_GOOGLE_CLIENT_ID` | 🟢 | |
| `NEXT_PUBLIC_IMG_DIRECT` | ⚪ | **để trống** — ảnh hiển thị trỏ thẳng CDN Google; đặt `0` chỉ khi muốn quay về `/api/img`, xem 4d |
| `NEXT_PUBLIC_IMG_HOST` | 🟢 | `img.mstudo.com` |
| `NEXT_PUBLIC_MAIN_HOST` | 🟢 | `mstudo.com` |
| `NEXT_PUBLIC_STUDIO_HOST` | 🟢 | `mstudo.com` — **để trống cũng chạy**, xem 4b |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | 🔴 | của Supabase **MỚI** |
| `NEXT_PUBLIC_SUPABASE_URL` | 🔴 | của Supabase **MỚI** |
| `NEXT_PUBLIC_THIEP_HOST` | 🟢 | `thiep.mstudo.com` |
| `NEXT_PUBLIC_TURNSTILE_SITE_KEY` | ⚪ | ô captcha chạy bằng **khoá thử** của Cloudflare (hiện ra nhưng không chặn ai) — xem 4e |
| `NEXT_PUBLIC_VAPID_PUBLIC_KEY` | 🟢 | đi **theo cặp** với khoá riêng; để trống cả cặp cũng chạy — 7.5 |
| `OAUTH_STATE_SECRET` | 🟢 | 🔒 **để trống được** — code tự dùng `SUPABASE_SERVICE_ROLE_KEY` |
| `RESEND_API_KEY` | ⚪ | không khai thì không gửi được email |
| `SUPABASE_SERVICE_ROLE_KEY` | 🔴 | 🔒 của Supabase **MỚI** |
| `SYSTEM_BACKUP_EVERY_DAYS` | ⚪ | để trống → sao lưu tự động **mỗi đêm** — xem docs/sao-luu-tu-dong.md |
| `SYSTEM_BACKUP_KEEP` | ⚪ | để trống → giữ **14** bản sao lưu trên Drive admin |
| `FACE_PRUNE_AFTER_DAYS` | ⚪ | để trống → xoá vector khuôn mặt (`album_faces`) của album **giao khách quá 15 ngày** — xem docs/supabase-usage.md |
| `TURNSTILE_SECRET_KEY` | ⚪ | 🔒 không khai thì máy chủ **không xác minh được** mã nào — xem 4e |
| `UPSTASH_REDIS_REST_TOKEN` | ⚪ | để trống được **nếu đã chạy** `supabase/gioi-han-tan-suat.sql` — xem 4e |
| `UPSTASH_REDIS_REST_URL` | ⚪ | như trên |
| `VAPID_PRIVATE_KEY` | 🟢 | 🔒 **chỉ có ở Vercel cũ**, mất là mất hẳn — xem 7.5 |
| `VAPID_SUBJECT` | 🟢 | để trống → `mailto:hello@mstudo.com` |
| `VERCEL_PROJECT_ID` | 🔴 | ID của project **MỚI** *(giữ project cũ thì 🟢)* |
| `VERCEL_TEAM_ID` | 🟢 | **để trống** nếu là tài khoản cá nhân |
| `VERCEL_TOKEN` | 🟢 | 🔒 tạo token mới cũng được; để trống chỉ mất tự đăng ký domain — 4d |
| `ZALO_OA_APP_ID` | ⚪ | kênh Zalo OA tắt (kênh cá nhân vẫn chạy) |
| `ZALO_OA_APP_SECRET` | ⚪ | 🔒 |
| `ZALO_OA_REDIRECT_URI` | ⚪ | |
| `ZALO_SESSION_SECRET` | ⚪ | |

Đó là **toàn bộ** biến mà code đọc. Danh sách này lấy thẳng từ code
(`grep process.env.` trên `src/` + `next.config.mjs`), không phải chép tay.

## 0.1. Hai câu hỏi hay gặp nhất

**"Hướng dẫn nhắc biến này mà Vercel cũ không có."**

Bình thường, không phải bạn tìm sót. Mọi biến ⚪ trong bảng trên là **tính năng
chưa bao giờ được bật** ở bản cũ. Bỏ qua, app chạy đúng như trước giờ. Đúng
**32 biến** 🟢🔴🆕 là những thứ bản cũ thật sự có.

**"Vercel cũ có biến mà hướng dẫn không nhắc."**

Có 3 nhóm, đều **không cần chép**:

| Thấy tên dạng | Là gì | Làm gì |
|---|---|---|
| `VERCEL`, `VERCEL_ENV`, `VERCEL_URL`, `VERCEL_REGION`, `VERCEL_TARGET_ENV`, `VERCEL_OIDC_TOKEN`, `VERCEL_GIT_*` | Vercel tự tiêm mỗi lần build | bỏ qua — Vercel còn từ chối cho bạn khai tay |
| `TURBO_*`, `NX_*` | hệ thống build tự quản | bỏ qua |
| `NEXT_PUBLIC_MAIN_URL`, `NEXT_PUBLIC_STUDIO_URL`, `NEXT_PUBLIC_SUPABASE_KEY`, `SUPABASE_SERVICE_KEY` | tên biến đời trước, code hiện tại không đọc | bỏ qua |

Còn thấy tên nào khác **không có trong bảng mục 0**: code không đọc nó. Chép sang
cũng không sao (biến thừa vô hại), không chép cũng không sao.

> **Nguyên tắc cho đỡ căng thẳng:** chép thừa một biến thì **không hỏng gì**;
> chép thiếu hoặc chép sai giá trị mới hỏng. Nên khi phân vân — cứ chép.

## 0.2. Cách nhanh nhất: dán cả gói một lượt

Không cần gõ 32 lần. Ô **Value** của Vercel nhận **cả một khối nhiều dòng** dạng
`KEY=VALUE` và tự tách thành từng biến riêng:

1. Kéo biến cũ về máy thành `.env.old` (xem "Kéo biến từ Vercel CŨ" ở A3).
2. Mở `.env.old` bằng Notepad. **Xoá** những dòng thuộc 3 nhóm ở mục 0.1 và
   **xoá dấu nháy kép** ở hai đầu giá trị nếu có.
3. Sửa 3 dòng Supabase thành giá trị của project MỚI, thêm một dòng `CRON_SECRET=…`.
4. Copy toàn bộ nội dung còn lại → Vercel MỚI → Settings → Environment Variables
   → dán vào ô **Value** → tick **Production + Preview + Development** → **Save**.
5. Kiểm tra lại danh sách vừa tạo, rồi **deploy một bản mới**.

---

## Cách thêm biến (làm một lần, áp dụng cho mọi biến bên dưới)

1. Vercel → chọn **project MỚI** → tab **Settings** → mục **Environment
   Variables** (menu bên trái).
2. Ô **Key** điền tên biến, ô **Value** điền giá trị.
3. Phần **Environments**: tick cả **Production**, **Preview**, **Development**.
   Thiếu Production là bản chính không có biến đó.
4. Bấm **Save**.
5. Làm xong hết → **Deployments** → tạo bản deploy mới (xem A3 trong file chính
   nếu Vercel báo *"Prebuilt deployments cannot be redeployed"*).

> Ô **Value** nhận **cả khối nhiều dòng** dạng `KEY=VALUE`. Dán cả file một lượt
> nhanh hơn nhiều so với gõ từng biến — Vercel tự tách thành từng biến riêng.

> ⚠️ **Không dán dấu nháy kép.** File `.env.old` ghi `KEY="giá-trị"`. Nếu sau khi
> lưu mà giá trị còn dính `"` ở hai đầu thì phải xoá — URL dính nháy là URL sai.

---

## ⚠️ Nếu file `.env.old` ghi `[SENSITIVE]`

Vercel cho phép đánh dấu một biến là **Sensitive** — loại đó **chỉ ghi được,
không đọc lại được**. `vercel env pull` trả về đúng chữ `[SENSITIVE]`, và giao
diện web cũng không hiện giá trị. Không có cách nào bắt Vercel nhả ra.

**Nhưng gần như mọi giá trị đều lấy lại được từ chỗ khác.** Xem chương
[**mục 7 — Lấy lại giá trị bị ẩn**](#7-lấy-lại-giá-trị-bị-ẩn) ở cuối file — có cách cho
từng biến một, kể cả mẹo đọc thẳng từ chính trang mstudo.com đang chạy.

Trước khi làm gì: **thử xem trong giao diện web đã**. Vercel CŨ → Settings →
Environment Variables → bấm vào biến. Biến thường có nút con mắt để hiện giá
trị; chỉ biến Sensitive mới thật sự không xem được. Có khi file `.env.old` ghi
`[SENSITIVE]` nhưng trên web vẫn xem được bình thường.

---

# 1. Bắt buộc — thiếu là hỏng

| Biến | Là gì | Lấy ở đâu |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | địa chỉ database | Supabase **MỚI** → Settings → API → **Project URL** |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | khoá công khai cho trình duyệt | cùng trang → **anon public** |
| `SUPABASE_SERVICE_ROLE_KEY` | khoá quản trị, chỉ dùng ở máy chủ 🔒 | cùng trang → **service_role** |

Ba biến này **phải là của Supabase MỚI**. Copy từ bản cũ là app mới vẫn ghi vào
database cũ — chạy có vẻ bình thường nhưng dữ liệu nhập vào không thấy đâu.

Thiếu 2 biến đầu → **500 toàn site** (`MIDDLEWARE_INVOCATION_FAILED`).

---

# 2. Cần tạo mới — bản cũ không có

| Biến | Là gì | Lấy ở đâu |
|---|---|---|
| `CRON_SECRET` | khoá bảo vệ mọi route `/api/cron/*` 🔒 | **tự đặt** một chuỗi ngẫu nhiên dài |
| `NEXT_PUBLIC_FACE_SEARCH` | tìm ảnh theo khuôn mặt — mặc định **BẬT** theo gói (Photographer Plus / Studio). Đặt `0` để tắt hẳn (nút dừng khẩn cấp, phải deploy lại) | bỏ trống |
| `FACE_SERVER_SCAN` | đặt `1` để **máy chủ** tự chạy nhận diện (cron quét ban đêm, `/api/albums/<id>/face-scan`, nhận ảnh khách gửi lên). Mặc định **TẮT**: studio quét trên máy mình ở trang album (tab Giao khách → “Quét khuôn mặt trên máy này”), khách nhận diện ảnh của mình ngay trên máy họ — máy chủ chỉ lưu kết quả và so vector | bỏ trống |
| `FACE_SCAN_OFF` | chỉ có nghĩa khi `FACE_SERVER_SCAN=1`: đặt `1` để tạm dừng cron quét | bỏ trống |

Bản cũ **không có biến này**, nghĩa là 5 cron ở bản cũ đang trả 401 và **không
chạy** từ trước tới nay: nhắc lịch chụp, gửi Zalo, dọn ảnh chuyển khoản, dọn
cache ảnh, dọn ảnh cưới. Đây là lỗi có sẵn chứ không phải do chuyển đổi — nhân
dịp này sửa luôn.

Code cố ý **fail-closed**: thiếu khoá thì khoá cửa chứ không mở toang, vì
`/api/cron/reminders` gửi email hàng loạt, để mở là ai cũng kích hoạt được.

Tạo chuỗi ngẫu nhiên trong PowerShell:

```powershell
-join ((48..57) + (97..122) | Get-Random -Count 48 | % {[char]$_})
```

Vercel tự gắn `Authorization: Bearer $CRON_SECRET` khi chạy cron theo
`vercel.json`, bạn không phải làm gì thêm.

---

# 3. Năm địa chỉ callback — tự gõ được, không cần đọc bản cũ

Năm biến này là **địa chỉ Google gọi ngược về app**. Chúng **không phải bí mật**
— chỉ là URL, và bạn đang cầm sẵn giá trị đúng ngay dưới đây. Không xem được giá
trị ở Vercel cũ thì **không sao cả**: cứ gõ y hệt bảng này.

| Biến | Giá trị — gõ nguyên văn |
|---|---|
| `GOOGLE_ADMIN_DRIVE_REDIRECT_URI` | `https://mstudo.com/api/admin/drive/callback` |
| `GOOGLE_FILTER_DRIVE_REDIRECT_URI` | `https://mstudo.com/api/filter/drive/callback` |
| `GOOGLE_STORY_REDIRECT_URI` | `https://mstudo.com/api/story/drive/callback` |
| `GOOGLE_STUDIO_DRIVE_REDIRECT_URI` | `https://mstudo.com/api/studio/drive/callback` |
| `GOOGLE_CALENDAR_REDIRECT_URI` | `https://mstudo.com/api/gcal/callback` |

Phần đường dẫn (`/api/…/callback`) là **cố định trong code**, không đổi được —
đó là đúng những route đang tồn tại trong repo. Phần host là `mstudo.com` vì tên
miền không đổi.

## Chỗ tra cho chắc — không phải Vercel cũ

Nguồn có thẩm quyền là **Google Cloud Console**, và chỗ này **xem được thoải mái**:

> GCC → **APIs & Services** → **Credentials** → bấm vào **OAuth 2.0 Client ID**
> (loại Web application) → khung **Authorized redirect URIs**.

Khung đó liệt kê **đúng những URI mà bản cũ đang dùng**. Copy từ đó sang là chính
xác tuyệt đối — không cần Vercel cũ nhả ra gì hết.

Đối chiếu với bảng trên:

- **Khớp** → xong, gõ vào Vercel mới.
- **Lệch host** (ví dụ bản cũ dùng `www.mstudo.com` hay một địa chỉ `.vercel.app`)
  → **lấy theo Google Cloud Console**, đừng lấy theo bảng này. Giá trị phải trùng
  tuyệt đối với một dòng trong khung đó, lệch một dấu `/` hay thừa `www` là Google
  từ chối với `redirect_uri_mismatch`.
- **Google Cloud Console thiếu dòng nào** → thêm dòng đó vào (bấm **ADD URI**),
  dùng đúng giá trị ở bảng trên. Hay gặp nhất là
  `GOOGLE_FILTER_DRIVE_REDIRECT_URI` — tính năng Lọc ảnh mới có gần đây.

> ⚠️ Cả 5 biến này **không có giá trị mặc định trong code**. Bỏ trống thì tính
> năng tương ứng báo "chưa cấu hình" chứ không tự đoán ra địa chỉ.

---

# 4. Copy nguyên si từ bản cũ

## 4a. Google

| Biến | Là gì | Lấy lại ở đâu nếu mất |
|---|---|---|
| `NEXT_PUBLIC_GOOGLE_CLIENT_ID` | OAuth Web client ID | GCC → Credentials → OAuth 2.0 Client ID |
| `GOOGLE_CLIENT_SECRET` | secret của client trên 🔒 | cùng chỗ → **Reset secret** nếu mất hẳn |
| `GOOGLE_API_KEY` | khoá server gọi Drive API 🔒 | GCC → Credentials → API keys |
| `NEXT_PUBLIC_GOOGLE_API_KEY` | khoá trình duyệt cho Google Picker | GCC → Credentials → API keys (khoá riêng, có giới hạn domain) |
| `NEXT_PUBLIC_GOOGLE_APP_ID` | **số** project Google Cloud | GCC → Dashboard → Project number |
| `GOOGLE_API_REFERER` | referer khai kèm khi gọi Drive API | **bỏ trống được** — xem khung ngay dưới |

### `GOOGLE_API_REFERER` — bỏ trống là xong trong hầu hết trường hợp

Không phải bí mật, chỉ là chuỗi máy chủ khai kèm khi gọi Drive API. **Bỏ trống
thì code tự dùng `https://<NEXT_PUBLIC_MAIN_HOST>/`, tức `https://mstudo.com/`**
(`src/lib/drive-server.ts`). Không cần moi giá trị cũ ra làm gì.

Nó tồn tại để cứu một trường hợp: khi `GOOGLE_API_KEY` bị **giới hạn theo HTTP
referrer**, Google chặn request từ máy chủ với lỗi *"Requests from referer
&lt;empty&gt; are blocked"* — vì fetch từ server không mang header `Referer`.
Biến này điền vào chỗ trống đó thay vì phải gỡ giới hạn của khoá.

Muốn biết có cần khai không:

> GCC → **Credentials** → bấm vào **API key** dùng cho server (`GOOGLE_API_KEY`)
> → mục **Application restrictions**

- **None** (hoặc giới hạn theo IP) → biến này **không có tác dụng gì**, để trống.
- **HTTP referrers** → khung bên dưới liệt kê referrer được phép. Trong đó đã có
  `https://mstudo.com/*` → vẫn để trống, mặc định khớp sẵn. Là địa chỉ khác →
  điền địa chỉ đó vào biến.

## 4b. Tên miền

| Biến | Giá trị |
|---|---|
| `NEXT_PUBLIC_MAIN_HOST` | `mstudo.com` |
| `NEXT_PUBLIC_IMG_HOST` | `img.mstudo.com` |
| `NEXT_PUBLIC_ADMIN_HOST` | `admin.mstudo.com` |
| `NEXT_PUBLIC_THIEP_HOST` | `thiep.mstudo.com` |
| `NEXT_PUBLIC_STUDIO_HOST` | `mstudo.com` — chỉ dùng dựng link trong email báo cho **chủ studio**; bỏ trống thì email vẫn gửi, chỉ thiếu nút bấm |

Giữ **đúng như bản cũ**. Tên miền không đổi nên không có gì phải sửa.

> 💡 Đang test trên `*.vercel.app` mà thấy bị đá về `mstudo.com`: tạm **để trống**
> `NEXT_PUBLIC_MAIN_HOST`, deploy lại, test xong điền lại. Middleware bỏ qua toàn
> bộ phần định tuyến theo host khi biến này rỗng.

## 4c. Thông báo đẩy (web push)

| Biến | Là gì | Lấy lại ở đâu nếu mất |
|---|---|---|
| `NEXT_PUBLIC_VAPID_PUBLIC_KEY` | khoá công khai VAPID | phải đi **theo cặp** với khoá riêng |
| `VAPID_PRIVATE_KEY` | khoá riêng VAPID 🔒 | như trên |
| `VAPID_SUBJECT` | email liên hệ, dạng `mailto:…` | mặc định `mailto:hello@mstudo.com` |

⚠️ Hai khoá VAPID là **một cặp**. Tạo cặp mới thì **mọi thiết bị đã đăng ký nhận
thông báo phải đăng ký lại**. Cố lấy đúng cặp cũ; mất hẳn mới tạo mới bằng
`npx web-push generate-vapid-keys`.

## 4d. Còn lại

**Bảy trong chín biến này bỏ trống được** — code có mặc định. Cột giữa cho biết
điều gì xảy ra khi để trống, để bạn khỏi đi tìm giá trị cũ vô ích.

| Biến | Bỏ trống thì sao | Nên làm |
|---|---|---|
| `OAUTH_STATE_SECRET` 🔒 | code tự dùng `SUPABASE_SERVICE_ROLE_KEY` | **để trống được**; muốn chắc thì đặt chuỗi ngẫu nhiên mới |
| `GEMINI_API_KEY` 🔒 | chatbox AI trên website studio không trả lời được | **tạo khoá mới** ở [aistudio.google.com](https://aistudio.google.com) → *Get API key* (có gói miễn phí). Đừng đi tìm khoá cũ |
| `CHAT_PROVIDERS` | code tự dùng `GEMINI_API_KEY` làm nhà cung cấp duy nhất | **để trống** — xem 7.6 |
| `IMG_CDN_REDIRECT` | **tối ưu băng thông BẬT** (mặc định) | **để trống** ⚠️ xem cảnh báo dưới |
| `NEXT_PUBLIC_IMG_DIRECT` | ảnh hiển thị trỏ **thẳng** CDN Google, 0 lượt gọi Vercel mỗi ảnh (mặc định) | **để trống** — xem ghi chú dưới |
| `CSP_REPORT_ONLY` | header CSP-Report-Only **TẮT** (mặc định) | **để trống** — xem ghi chú dưới |
| `NEXT_PUBLIC_DESKTOP_DOWNLOAD_URL` | nút tải rơi về trang GitHub Releases | để trống được |
| `NEXT_PUBLIC_DESKTOP_RELEASES_REPO` | dùng `vieetjk6-afk/mstudo-desktop` (kênh tự cập nhật, công khai) | **để trống**; repo cũ `vieetjk01/Studio` đã thôi nhận bản mới |
| `VERCEL_PROJECT_ID` | tính năng "studio gắn tên miền riêng" chỉ **lưu domain + chỉ dẫn DNS thủ công**, không tự đăng ký | project MỚI → Settings → General → Project ID *(giữ project cũ thì giữ nguyên)* |
| `VERCEL_TOKEN` 🔒 | như trên | vercel.com/account/tokens → tạo token mới (token cũ vẫn sống) |
| `VERCEL_TEAM_ID` | như trên | **để trống** nếu là tài khoản cá nhân |

### `CSP_REPORT_ONLY` — bật header chạy thử CSP siết chặt

`next.config.mjs` giữ sẵn một chính sách CSP **siết chặt** (`cspStrict`) bên cạnh
chính sách đang enforce. Nó chỉ được phát ra khi đặt `CSP_REPORT_ONLY=1`.

**Mặc định TẮT, và đó là chủ ý.** Header report-only không chặn gì cả; không có
`report-uri` thì trình duyệt chỉ ghi vi phạm ra console của từng khách — không ai
đọc. Đổi lại nó tốn ~1,1 KB header trên **mọi** response. Trả băng thông cho một
chính sách không chặn gì và không ai xem là khoản lỗ ròng.

**Khi nào bật:** lúc bạn thật sự ngồi trước staging, mở DevTools và bấm qua các
màn dùng Google Picker / QR / nhạc thiệp / bản đồ để xem `cspStrict` có chặn oan
thứ gì không. Sạch rồi thì đổi hẳn key `Content-Security-Policy-Report-Only`
thành `Content-Security-Policy` trong `next.config.mjs` và xoá chính sách cũ.

---

### ⚠️ `IMG_CDN_REDIRECT` — biến duy nhất ở mục này mà copy bản cũ có thể hại

Đọc ngược với tên gọi: **bỏ trống = tối ưu BẬT**. Code chỉ tắt khi giá trị đúng
bằng `"0"` (`src/app/api/img/route.ts:121`).

Bật thì mọi ảnh hiển thị được **302 thẳng sang CDN của Google** — Vercel phục vụ
gần **0 byte ảnh**. Đây là thứ cắt băng thông mạnh nhất của cả hệ thống, vì một
album tải hàng trăm thumbnail.

Nên: **để trống**. Nếu Vercel cũ đang đặt `IMG_CDN_REDIRECT=0` thì **đừng chép
sang** — chép là Vercel mới gánh toàn bộ byte ảnh.

### `NEXT_PUBLIC_IMG_DIRECT` — ảnh hiển thị không đi qua Vercel nữa

Từ 11/2026 ảnh lưới / ảnh lớn trong album, cổng khách, khu quản lý **trỏ thẳng**
`lh3.googleusercontent.com` (`thumbnailUrl` / `fullImageUrl` trong
`src/lib/drive.ts`) thay vì `/api/img` — route đó vốn chỉ trả 302 sang đúng địa
chỉ ấy, nên trước đây mỗi ảnh vẫn tốn một lượt gọi Vercel. Ảnh cần byte cùng
miền (watermark, ZIP, quét AI, xuất ảnh ghép) và ảnh bìa lưu DB vẫn dùng
`/api/img` như cũ; ảnh hỏng vẫn tự thử `drive.google.com/thumbnail` rồi proxy.

Đặt `NEXT_PUBLIC_IMG_DIRECT=0` rồi **deploy lại** (biến `NEXT_PUBLIC_*` nhúng lúc
build) là quay về đi qua `/api/img` — chỉ dùng khi thấy ảnh Google chặn hàng loạt.

### Ba biến `VERCEL_*` — chỉ phục vụ một tính năng

Cả ba chỉ được đọc ở `src/app/api/site/domain/route.ts`, tức tính năng **studio
gắn tên miền riêng** (gói Plus trở lên). Thiếu chúng thì app vẫn lưu domain và
hiện chỉ dẫn DNS cho studio tự trỏ — chỉ mất phần **tự đăng ký domain lên Vercel**.

Nhưng nếu khai thì phải khai **đúng project**: `VERCEL_PROJECT_ID` sai làm domain
của khách bị đăng ký nhầm vào **project cũ** — hỏng âm thầm, rất khó lần ra.

---

# 5. Bỏ hẳn — không copy


## 4e. Captcha Turnstile — khai đủ **cả cặp** thì mới có tác dụng

Hai biến này đi thành một cặp, thiếu một là hỏng cả:

| Khai gì | Chuyện gì xảy ra |
|---|---|
| Đủ cả hai | Ô captcha hiện; máy chủ hỏi Cloudflare từng mã. Mã bị bác → chặn (400). |
| Thiếu `NEXT_PUBLIC_TURNSTILE_SITE_KEY` | Trang chạy bằng **khoá thử** của Cloudflare: ô captcha vẫn hiện, ghi "Testing only", ai bấm cũng qua. Console ghi cảnh báo. |
| Thiếu `TURNSTILE_SECRET_KEY` | Máy chủ không xác minh được mã nào → mọi lượt gửi bị xếp là "chưa xác minh". |

Lượt gửi **chưa xác minh được** không bị khoá cửa (khách thật gặp trục trặc
Turnstile vẫn phải gửi được form) nhưng chỉ còn **5 lượt/giờ/IP**. Muốn hạn mức
này đúng trên nhiều instance của Vercel thì khai thêm `UPSTASH_REDIS_REST_URL`
+ `UPSTASH_REDIS_REST_TOKEN`; không khai thì mỗi instance đếm riêng.

**Cửa dò mật khẩu** (mật khẩu album, SĐT mở hợp đồng, SĐT cô dâu / chú rể chọn
ảnh in / ghép ảnh) KHÔNG cần Upstash nữa: chạy một lần
`supabase/gioi-han-tan-suat.sql` trong Supabase SQL Editor (hoặc mở
`/api/setup-sql/gioi-han-tan-suat` khi đăng nhập admin) là bộ đếm dùng chung nằm
ngay trong Postgres. Trang **Quản trị hệ thống → Chống dò mật khẩu** cho biết
đang dùng Upstash, Postgres hay chỉ bộ nhớ từng máy chủ (vàng = cần làm).

Ba chỗ hay quên sau khi đã khai biến:

1. **Thêm tên miền vào Cloudflare** → Turnstile → widget → *Hostname Management*.
   Thiếu bước này thì widget báo lỗi ngay trên chính tên miền của mình.
2. **Redeploy** sau khi thêm `NEXT_PUBLIC_TURNSTILE_SITE_KEY` — biến
   `NEXT_PUBLIC_*` được nhúng lúc BUILD, sửa xong không deploy lại thì trang vẫn
   chạy khoá cũ.
3. **Bật Turnstile ở Supabase** → Authentication → Settings → *Bot and Abuse
   Protection*, dán `TURNSTILE_SECRET_KEY` vào đó. Trang `/login` có gửi kèm mã
   captcha, nhưng Supabase chỉ thật sự kiểm khi mục này được bật.

## 5a. Code không còn dùng

`NEXT_PUBLIC_MAIN_URL` · `NEXT_PUBLIC_STUDIO_URL` · `NEXT_PUBLIC_SUPABASE_KEY` ·
`SUPABASE_SERVICE_KEY`

Bốn biến này không xuất hiện ở bất cứ đâu trong code hiện tại (đã kiểm tra bằng
`grep process.env.<tên>` trên toàn bộ `src/`). Hai cái sau là tên cũ của
`NEXT_PUBLIC_SUPABASE_ANON_KEY` và `SUPABASE_SERVICE_ROLE_KEY`.

## 5b. Vercel tự tiêm — thêm tay là gây rối

`VERCEL` · `VERCEL_ENV` · `VERCEL_URL` · `VERCEL_TARGET_ENV` · `VERCEL_OIDC_TOKEN` ·
`VERCEL_GIT_*` (mọi biến bắt đầu bằng `VERCEL_GIT_`)

Vercel tự đặt các biến này ở mỗi lần build, theo đúng deployment đang chạy. Khai
tay là ghi đè bằng giá trị sai của bản cũ.

## 5c. Của hệ thống build

`NX_DAEMON` · `TURBO_CACHE` · `TURBO_DOWNLOAD_LOCAL_ENABLED` · `TURBO_REMOTE_ONLY` ·
`TURBO_RUN_SUMMARY`

Vercel tự quản. Bỏ qua.

---

# 6. Không cần khai — tính năng tự tắt khi thiếu

Bản cũ **không có** những biến này, tức các tính năng tương ứng vốn đã tắt. Cứ
để trống, app chạy bình thường. Chỉ khai khi bạn muốn bật thêm.

| Nhóm | Biến | Không khai thì sao |
|---|---|---|
| Zalo OA | `ZALO_OA_APP_ID`, `ZALO_OA_APP_SECRET`, `ZALO_OA_REDIRECT_URI`, `ZALO_SESSION_SECRET` | kênh Zalo OA tắt (kênh cá nhân vẫn chạy) |
| Chống bot | `NEXT_PUBLIC_TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY` | form công khai vẫn gửi được nhưng bị siết còn **5 lượt/giờ/IP** — xem 4e |
| Cache ảnh | `DRIVE_IMG_CACHE_*` (5 biến) | **nên để trống** — chính bucket này làm vượt hạn mức Supabase bản cũ |
| Gửi email | `RESEND_API_KEY`, `EMAIL_FROM` | không gửi được email |
| Giới hạn tần suất | `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | form công khai đếm riêng từng máy chủ; cửa dò mật khẩu đếm trong Postgres nếu đã chạy `supabase/gioi-han-tan-suat.sql` — xem 4e |
| Khác | `GEMINI_MODEL` | dùng model mặc định trong code |
| Đã ngừng dùng | `NEXT_PUBLIC_APP_HOST` | không dùng nữa, để trống |

---

# 7. Lấy lại giá trị bị ẩn

Dành cho những biến `.env.old` ghi `[SENSITIVE]`. Xếp theo độ khó, làm từ trên
xuống.

## 7.1. Mức dễ — bạn tự biết giá trị

Không cần lấy ở đâu cả, đây là địa chỉ và bạn đã biết chúng:

| Biến | Giá trị |
|---|---|
| `NEXT_PUBLIC_MAIN_HOST` | `mstudo.com` |
| `NEXT_PUBLIC_IMG_HOST` | `img.mstudo.com` |
| `NEXT_PUBLIC_ADMIN_HOST` | `admin.mstudo.com` |
| `NEXT_PUBLIC_THIEP_HOST` | `thiep.mstudo.com` |
| `NEXT_PUBLIC_STUDIO_HOST` | `mstudo.com` (để trống cũng được) |
| `GOOGLE_ADMIN_DRIVE_REDIRECT_URI` | `https://mstudo.com/api/admin/drive/callback` |
| `GOOGLE_FILTER_DRIVE_REDIRECT_URI` | `https://mstudo.com/api/filter/drive/callback` |
| `GOOGLE_STORY_REDIRECT_URI` | `https://mstudo.com/api/story/drive/callback` |
| `GOOGLE_STUDIO_DRIVE_REDIRECT_URI` | `https://mstudo.com/api/studio/drive/callback` |
| `GOOGLE_CALENDAR_REDIRECT_URI` | `https://mstudo.com/api/gcal/callback` |
| `GOOGLE_API_REFERER` | để trống (mặc định thành `https://mstudo.com/`) |
| `IMG_CDN_REDIRECT` | để trống (chỉ đặt `0` khi muốn tắt tối ưu ảnh) |

**Cách đối chiếu cho chắc** với 5 URI Google: Google Cloud Console → Credentials
→ OAuth 2.0 Web client → khung **Authorized redirect URIs** liệt kê đúng những
URI bản cũ đang dùng. Copy từ đó là chính xác tuyệt đối.

## 7.2. Mức dễ — đọc thẳng từ trang mstudo.com đang chạy

Mọi biến tên bắt đầu bằng `NEXT_PUBLIC_` đều được **nhúng thẳng vào JavaScript**
gửi xuống trình duyệt. Trang cũ vẫn đang chạy, nên giá trị vẫn nằm ở đó:

| Biến | Nhúng trong |
|---|---|
| `NEXT_PUBLIC_VAPID_PUBLIC_KEY` | nút bật thông báo đẩy |
| `NEXT_PUBLIC_GOOGLE_CLIENT_ID` | công cụ nén ảnh |
| `NEXT_PUBLIC_GOOGLE_API_KEY` | công cụ nén ảnh |
| `NEXT_PUBLIC_GOOGLE_APP_ID` | công cụ nén ảnh |
| `NEXT_PUBLIC_DESKTOP_DOWNLOAD_URL` | trang app desktop |

**Cách làm** (Chrome/Edge):

1. Mở `https://mstudo.com`, đăng nhập, vào **Công cụ ảnh → Nén ảnh** (để trình
   duyệt tải đúng đoạn JavaScript chứa mấy biến này).
2. Nhấn **F12** → tab **Sources**.
3. Nhấn **Ctrl + Shift + F** (tìm trong mọi file).
4. Gõ từ khoá rồi Enter:
   - `apps.googleusercontent.com` → ra `NEXT_PUBLIC_GOOGLE_CLIENT_ID`
   - `AIza` → ra `NEXT_PUBLIC_GOOGLE_API_KEY` (khoá Google luôn bắt đầu bằng `AIza`)
5. Với khoá VAPID: vào trang có nút bật thông báo rồi tìm `BM` hoặc `BN` — khoá
   VAPID công khai là chuỗi ~87 ký tự bắt đầu bằng `B`.

Cách nhanh hơn cho khoá VAPID: mở Console (F12 → **Console**) trên trang cũ và
chạy:

```js
[...document.querySelectorAll('script[src]')].map(s => s.src)
```

rồi mở từng file `.js`, dùng Ctrl+F tìm `"B`. Nhưng cách Ctrl+Shift+F ở trên
thường nhanh hơn.

## 7.3. Mức trung bình — lấy lại ở Google Cloud Console

| Biến | Đường đi |
|---|---|
| `GOOGLE_API_KEY` | GCC → APIs & Services → **Credentials** → mục **API Keys** → bấm vào khoá → **SHOW KEY** |
| `NEXT_PUBLIC_GOOGLE_API_KEY` | như trên (khoá riêng, thường có giới hạn theo domain) |
| `NEXT_PUBLIC_GOOGLE_CLIENT_ID` | GCC → Credentials → **OAuth 2.0 Client IDs** → bấm vào client → **Client ID** hiện rõ |
| `NEXT_PUBLIC_GOOGLE_APP_ID` | GCC → trang chủ project → **Project number** (là dãy số, không phải Project ID chữ) |
| `GEMINI_API_KEY` | [aistudio.google.com](https://aistudio.google.com) → **Get API key** → tạo khoá mới (khoá cũ vẫn chạy song song) |

### ⚠️ `GOOGLE_CLIENT_SECRET` — cẩn thận, đây là chỗ dễ làm sập bản cũ

Google Cloud Console → Credentials → OAuth 2.0 Client → bấm vào client:

- **Có thấy secret** (hoặc nút tải file JSON) → copy, xong.
- **Không thấy** → có nút **Reset secret**. **Đừng bấm vội.**

Reset là secret cũ **chết ngay lập tức**, mà bản cũ đang phục vụ khách vẫn đang
dùng secret đó. Bấm nhầm là mọi kết nối Google Drive ở bản cũ hỏng giữa ban ngày.

Nếu buộc phải reset thì làm theo đúng thứ tự này:

1. Bấm **Reset secret**, copy giá trị mới.
2. Dán vào `GOOGLE_CLIENT_SECRET` ở Vercel **MỚI**.
3. **Ngay lập tức** dán cùng giá trị đó vào Vercel **CŨ** và deploy lại bản cũ.

Hoặc gọn hơn: **để dành việc này tới đêm cắt** (Phần B), lúc bản cũ đã pause thì
reset thoải mái, không ảnh hưởng ai.

## 7.4. Mức dễ — tạo mới, không cần giá trị cũ

Mấy biến này chỉ cần "một chuỗi bí mật nào đó", không phải khớp với bên thứ ba:

| Biến | Tạo mới thế nào | Mất gì khi đổi |
|---|---|---|
| `CRON_SECRET` | chuỗi ngẫu nhiên bất kỳ | không mất gì (bản cũ vốn chưa có) |
| `OAUTH_STATE_SECRET` | chuỗi ngẫu nhiên bất kỳ | không mất gì — chỉ làm hỏng những lượt nối Drive/Zalo đang dở, tính bằng giây |
| `VERCEL_TOKEN` | vercel.com/account/tokens → **Create Token** | không mất gì, token cũ vẫn sống |
| `ZALO_SESSION_SECRET` | chuỗi ngẫu nhiên bất kỳ | phiên Zalo đang mở phải nối lại |

Tạo chuỗi ngẫu nhiên trong PowerShell:

```powershell
-join ((48..57) + (97..122) | Get-Random -Count 48 | % {[char]$_})
```

## 7.5. Mức khó — cặp khoá VAPID

`NEXT_PUBLIC_VAPID_PUBLIC_KEY` lấy lại được từ trình duyệt (mục 7.2), nhưng
`VAPID_PRIVATE_KEY` thì **không có ở đâu ngoài Vercel** — không nhúng vào trang,
không lấy từ dịch vụ nào.

Hai khoá phải là **một cặp toán học**. Ghép khoá công khai cũ với khoá riêng mới
là không chạy.

- **Lấy được cả cặp** (từ ghi chú, máy cũ, người từng cấu hình) → dùng lại,
  không ai bị ảnh hưởng.
- **Mất khoá riêng** → phải tạo cặp mới:

```powershell
npx web-push generate-vapid-keys
```

Nó in ra Public Key và Private Key — dán vào `NEXT_PUBLIC_VAPID_PUBLIC_KEY` và
`VAPID_PRIVATE_KEY`.

### Đổi cặp khoá — nay tự lành, không phải nhắn ai

Trước đây đổi cặp khoá là hỏng **âm thầm**: trình duyệt chỉ hỏi "máy này có đăng
ký nào không" nên nút vẫn hiện **"đang bật"** dù đăng ký đã chết, còn máy chủ chỉ
dọn đăng ký chết khi gặp lỗi **404/410** — mà lệch khoá VAPID thường trả **403**,
nên dòng chết nằm lại mãi trong `push_subscriptions`.

**Đã sửa** (`src/lib/vapid-key.ts` + `src/components/PushToggle.tsx`): khi mở
trang Thông báo, nếu đăng ký của máy dùng khoá khác khoá hiện tại thì nó **tự huỷ
và đăng ký lại ngay**, xoá luôn dòng cũ ở máy chủ. Quyền thông báo đã cấp từ
trước nên không cần bấm gì. Nghĩa là:

- **Không phải nhắn studio** bật lại — họ chỉ cần mở trang Thông báo một lần.
- **Không bắt buộc** phải xoá bảng `push_subscriptions`.

Vẫn có thể dọn cho sạch nếu muốn (Supabase MỚI → SQL Editor), chạy **sau** bước
chép dữ liệu B6:

```sql
delete from public.push_subscriptions;
```

**Cái mất:** dữ liệu không mất gì. Máy nào không mở trang Thông báo thì im lặng
cho tới khi mở.

### Không có cặp nào cũng được

Cứ **để trống cả hai** — `sendPushToOwner()` tự thoát êm khi thiếu khoá, không
lỗi, không sập. Chỉ mất thông báo đẩy về màn hình điện thoại; **chuông thông báo
trong app vẫn chạy bình thường**.

## 7.6. Mức khó — `CHAT_PROVIDERS`

Đây là JSON cấu hình nhà cung cấp AI cho chatbox, dạng:

```json
[{"type":"gemini","key":"AIza…","model":"gemini-flash-latest","label":"gemini"}]
```

Mất thì **không cần khôi phục nguyên văn**. Code có đường lui: bỏ trống
`CHAT_PROVIDERS`, chỉ cần khai `GEMINI_API_KEY` là chatbox tự chạy bằng Gemini
với model mặc định (`src/lib/vieetjk/providers.ts`).

Vậy nên: **để trống `CHAT_PROVIDERS`, khai `GEMINI_API_KEY` là xong.**

Cách dễ hơn nữa: **nhập API key ngay trong app**, không cần biến môi trường.
**Quản trị hệ thống → Nhà cung cấp AI · key dùng chung** (`/dashboard/admin/system`)
nhận Claude, Gemini, mọi API chuẩn OpenAI và Responses; có nút **Thử** để kiểm
key, lưu xong áp dụng ngay không cần deploy. Studio nào muốn dùng tài khoản AI
của mình thì nhập key riêng ở **Website → Cấu hình chatbox**; key riêng được
dùng trước, hỏng thì bot rơi xuống key chung. Cần chạy
`supabase/migrations/ai_providers.sql` (có trong `cap-nhat.sql`, hoặc riêng
`supabase/khoa-ai.sql`). Thứ tự bot thử: key riêng của studio → key chung trong
trang quản trị → `CHAT_PROVIDERS` / `GEMINI_API_KEY` (chỉ khi trang quản trị
chưa nhập nguồn nào). Key lưu trong DB được mã hoá bằng khoá suy ra từ
`ZALO_SESSION_SECRET` (hoặc `OAUTH_STATE_SECRET` / service-role key) — đổi khoá
đó thì phải nhập lại key AI.

## 7.7. Không cần khôi phục

| Biến | Vì sao |
|---|---|
| 3 khoá Supabase | lấy từ Supabase **MỚI**, giá trị cũ vô dụng |
| `VERCEL_PROJECT_ID` | lấy ID của project **MỚI** |
| 4 biến ở mục 5a | code không dùng |

---

# 8. Kiểm tra sau khi nạp xong

```powershell
cd ~\vc-old
npx vercel link          # chọn project MỚI
npx vercel env ls production
```

Đối chiếu:

- [ ] 3 khoá Supabase là **của project MỚI** (so với Settings → API bên Supabase)
- [ ] `CRON_SECRET` có mặt và không rỗng
- [ ] `VERCEL_PROJECT_ID` là ID của project **MỚI**
- [ ] Không có biến `VERCEL_GIT_*` nào do bạn tự thêm
- [ ] Mở một biến bất kỳ xem giá trị **không dính dấu nháy kép**
- [ ] Đã tạo bản deploy **mới** sau khi khai xong
