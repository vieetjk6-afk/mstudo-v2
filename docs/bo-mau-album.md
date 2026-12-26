# Bộ mẫu trang trí trong Thiết kế album (12.907 mẫu)

Nguồn: VNS Design cung cấp và đồng ý cho dùng (theo `docs/19-bo-mau-co-san.md` bên repo Album-layout). Chỉ gồm số liệu bố cục và hoạ tiết, không kèm ảnh người mẫu.

## Dùng
- Tạo album mới → bước **Bộ mẫu** → **Mở bộ mẫu**; hoặc trong trình dàn trang mở thẻ **Mẫu**.
- Chọn **Trang trái / Trang phải**, bấm một mẫu. Ảnh đang có trên trang được giữ; thiếu thì lấy ảnh chưa dùng trong thư viện.
- **Dàn ảnh chưa dùng theo mẫu**: chọn chủ đề trước, máy chọn mẫu hợp chiều ảnh. Hoàn tác được.
- **Tên và ngày in trên mẫu**: điền một lần, chữ minh hoạ trên các trang đã dàn cũng đổi theo. Còn chữ chưa sửa thì hộp Xuất file in nhắc.

## Khổ mạng xã hội
- Bước chọn khổ có hai loại: **Album in** (cm, spread hai trang) và **Mạng xã hội** (px). Danh sách ở `SOCIAL_SIZES` trong `designer-data.ts`; thêm khổ mới chỉ cần thêm một dòng.
- `ADSize.unit === "px"`: mỗi "trang" là một hình đơn, không gáy, không bleed, không kiểm DPI; xuất JPG / PNG đúng số pixel. Hình vuông / dọc: một mẫu kín hình (ô không có `side`); hình ngang (từ 1,5:1): hai mẫu ở nửa trái, nửa phải như spread.

## Ảnh từ máy
- Thẻ **Ảnh** → **Chọn ảnh từ máy**, hoặc kéo file thả vào trang / vào một ô. Dùng chung được với ảnh Drive.
- Trong lúc làm: ảnh gốc giữ trong IndexedDB của trình duyệt (`local-photos.ts`), đồng thời tải thẳng lên Drive mstudo (`cloud-photos.ts` → `/api/album-designer/upload`, thư mục "mstudo · Ảnh đang thiết kế album"). Dự án tự lưu ngay khi thêm ảnh, mở được ở máy khác. Album lưu mã ảnh `local:?id=…` trong ô, tên file và id Drive (`d`) ở `tpl.local`.
- **Xuất đủ mọi trang và không thiếu ảnh** thì dự án và ảnh trên Drive bị xoá; tick "Giữ dự án để còn sửa" để giữ. Trang đang mở vẫn sửa tiếp được, bấm Lưu là tạo lại dự án. Dự án chỉ dùng ảnh từ link Drive của studio không bị xoá.
- Xoá album ở danh sách cũng xoá ảnh của nó. Ảnh sót (tải dở, xoá hụt) do cron `cleanup-album-photos` dọn sau 2 ngày.
- Drive mstudo còn dưới 1 GB hoặc chưa nối: ngừng tải lên, ảnh chỉ nằm trong trình duyệt. Khi đó mở ở máy khác phải chọn lại đúng file (cùng tên và dung lượng). Ảnh trong trình duyệt không mở tới 90 ngày thì tự dọn.
- Xuất file mà có ảnh không tải được (từ máy hay Drive) thì báo số ảnh thiếu.

## Kỹ thuật
| Phần | File |
|---|---|
| Số liệu, hoạ tiết (chép nguyên từ Album-layout `app/public/vns`) | `public/vns` |
| Đổi mẫu thành các ô của trang | `src/app/dashboard/studio/album-designer/vns-core.ts` |
| Thay tên, ngày minh hoạ | `vns-text.ts` |
| Tải dữ liệu, đo chữ, phông | `vns-data.ts`, `vns-fonts.ts` |
| Vẽ trên màn hình / khi xuất in (sửa một bên thì sửa cả bên kia) | `vns-view.tsx` / `vns-draw.ts` |
| Thẻ Mẫu | `TemplatePanel.tsx` |

Kiểm thử: `npm run test:album-templates`.

Cập nhật mẫu mới: chép đè `public/vns` từ Album-layout, chạy lại kiểm thử, sửa con số 12.907 ở `AlbumDesignerV2.tsx` và trong bài kiểm thử.
