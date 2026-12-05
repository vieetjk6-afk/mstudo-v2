/* Kiểm thử YÊU CẦU SỬA ẢNH — luật ở src/lib/photo-edit.ts.
 *
 * Luật phải giữ:
 *   1. Khách chỉ duyệt / đòi sửa tiếp khi studio ĐÃ báo sửa xong.
 *   2. Studio không nhảy cóc ngược (ví dụ "đang sửa" một tấm khách đã duyệt).
 *   3. Dữ liệu vùng khoanh từ link công khai không được làm bẩn DB.
 */
import { ghiChuSuaTiep, idFileSua, kiemMarks, lamSachGhiChu, sauKhiKhach, sauKhiStudio, vungTuHaiDiem } from "../../src/lib/photo-edit.ts";

let fail = 0;
const check = (name, got, want) => {
  const a = JSON.stringify(got), b = JSON.stringify(want);
  const ok = a === b;
  if (!ok) fail++;
  console.log(`${ok ? "✓" : "✗"} ${name}${ok ? "" : `\n    nhận: ${a}\n    cần : ${b}`}`);
};

console.log("— Vùng khoanh —");
check("Vùng hợp lệ được làm tròn 4 chữ số", kiemMarks([{ x: 0.123456, y: 0.5, rx: 0.1, ry: 0.2 }]), [{ x: 0.1235, y: 0.5, rx: 0.1, ry: 0.2 }]);
check("Rỗng bị từ chối", kiemMarks([]), null);
check("Quá 8 vùng bị từ chối", kiemMarks(Array.from({ length: 9 }, () => ({ x: 0.5, y: 0.5, rx: 0.1, ry: 0.1 }))), null);
check("Toạ độ ngoài khung bị từ chối", kiemMarks([{ x: 1.2, y: 0.5, rx: 0.1, ry: 0.1 }]), null);
check("Bán kính li ti (chạm nhầm) bị từ chối", kiemMarks([{ x: 0.5, y: 0.5, rx: 0.001, ry: 0.1 }]), null);
check("Không phải số bị từ chối", kiemMarks([{ x: "0.5", y: 0.5, rx: 0.1, ry: 0.1 }]), null);
check("NaN bị từ chối", kiemMarks([{ x: NaN, y: 0.5, rx: 0.1, ry: 0.1 }]), null);

console.log("\n— Vẽ vùng từ thao tác —");
check("Kéo một khung → elip nội tiếp", vungTuHaiDiem({ x: 0.2, y: 0.2 }, { x: 0.4, y: 0.6 }), { x: 0.30000000000000004, y: 0.4, rx: 0.1, ry: 0.19999999999999998 });
const cham = vungTuHaiDiem({ x: 0.5, y: 0.5 }, { x: 0.501, y: 0.5 }, 1.5);
check("Chạm một điểm → vòng tròn mặc định, bù tỉ lệ khung (ảnh ngang 3:2)", [cham.rx, cham.ry], [0.06, 0.09]);
check("Kéo tràn ra ngoài ảnh → tâm vẫn trong khung", vungTuHaiDiem({ x: 0.9, y: 0.9 }, { x: 1.4, y: 1.4 }).x <= 1, true);

console.log("\n— Chuyển trạng thái —");
check("Studio: mới → đang sửa", sauKhiStudio("moi", "dang_sua"), "dang_sua");
check("Studio: mới → đã sửa (bỏ qua bước đang sửa được)", sauKhiStudio("moi", "da_sua"), "da_sua");
check("Studio: KHÔNG được 'đang sửa' tấm khách đã duyệt", sauKhiStudio("duyet", "dang_sua"), null);
check("Studio: mở lại tấm đã báo sửa xong", sauKhiStudio("da_sua", "moi"), "moi");
check("Khách: duyệt khi studio đã sửa", sauKhiKhach("da_sua", "duyet"), "duyet");
check("Khách: sửa tiếp → quay về chờ studio", sauKhiKhach("da_sua", "sua_tiep"), "moi");
check("Khách: KHÔNG duyệt được tấm studio chưa sửa", sauKhiKhach("moi", "duyet"), null);
check("Khách: KHÔNG đổi được tấm đã duyệt", sauKhiKhach("duyet", "sua_tiep"), null);

console.log("\n— Ghi chú & link —");
check("Ghi chú bỏ ký tự điều khiển, cắt khoảng trắng", lamSachGhiChu("  làm sáng\u0007 mặt \n"), "làm sáng mặt");
check("Ghi chú trần 500 ký tự", lamSachGhiChu("a".repeat(900)).length, 500);
check("Sửa tiếp giữ lịch sử", ghiChuSuaTiep("Làm sáng mặt", "sáng thêm chút"), "Làm sáng mặt\n— Sửa tiếp: sáng thêm chút");
check("Sửa tiếp không lời → giữ nguyên", ghiChuSuaTiep("Làm sáng mặt", "  "), "Làm sáng mặt");
check("Link file Drive → id", idFileSua("https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz012345/view?usp=sharing"), { ok: true, id: "1AbCdEfGhIjKlMnOpQrStUvWxYz012345" });
check("Link thư mục bị từ chối", idFileSua("https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOpQrStUvWxYz0"), { ok: false, loi: "link_thu_muc" });
check("Bỏ trống link được (chỉ báo đã sửa, không có ảnh sau)", idFileSua(""), { ok: true, id: null });
check("Link rác bị từ chối", idFileSua("xem ở zalo nhé"), { ok: false, loi: "link_sai" });

console.log(fail ? `\n${fail} kiểm thử HỎNG` : "\nTất cả kiểm thử đạt");
process.exit(fail ? 1 : 0);
