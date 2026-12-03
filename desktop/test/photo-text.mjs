/* Kiểm thử TÌM ẢNH THEO SỐ BIB / CHỮ — luật chuẩn hoá ở src/lib/photo-text.ts.
 *
 * Luật phải giữ: phía GHI (OCR → từ khoá) và phía TÌM (khách gõ → từ khoá) ra
 * cùng một dạng, nếu không thì tìm không bao giờ khớp và không có lỗi nào hiện.
 */
import { kiemLoChu } from "../../src/lib/photo-text-server.ts";
import { boDau, chuanHoaTruyVan, laTuKhoaTot, locTuKhoa, nhiPhanCucBo, tachCum, timVungChu, tuKhoaTuOcr } from "../../src/lib/photo-text.ts";

let fail = 0;
const check = (name, got, want) => {
  const a = JSON.stringify(got), b = JSON.stringify(want);
  const ok = a === b;
  if (!ok) fail++;
  console.log(`${ok ? "✓" : "✗"} ${name}${ok ? "" : `\n    nhận: ${a}\n    cần : ${b}`}`);
};
const w = (text, confidence = 90) => ({ text, confidence });

console.log("— Chuẩn hoá —");
check("Bỏ dấu tiếng Việt, IN HOA, đ→D", boDau("Đà Nẵng Hội An"), "DA NANG HOI AN");
check("Tách theo ký tự không phải chữ/số", tachCum("bib#1234-A"), ["BIB", "1234", "A"]);
check("Sửa nhầm OCR trong cụm gần như số: 12O4 → 1204", tachCum("12O4"), ["1204"]);
check("S/B/I trong số: 5B1 → 581", tachCum("5B1"), ["581"]);
check("KHÔNG sửa từ chữ thật: BOSS giữ nguyên", tachCum("BOSS"), ["BOSS"]);
check("Mã chữ-số K12 giữ nguyên (K không phải nhầm lẫn của số)", tachCum("K12"), ["K12"]);

console.log("\n— Lọc rác —");
check("Một chữ số là rác", laTuKhoaTot("7"), false);
check("2–6 chữ số là BIB", [laTuKhoaTot("42"), laTuKhoaTot("123456")], [true, true]);
check("7 chữ số trở lên (số điện thoại, mã vạch) bỏ", laTuKhoaTot("1234567"), false);
check("Chuỗi không nguyên âm (hoa văn) bỏ", laTuKhoaTot("WWW"), false);
check("Một ký tự lặp lại bỏ", laTuKhoaTot("IIII"), false);
check("Chữ thật giữ", laTuKhoaTot("MARATHON"), true);

console.log("\n— Từ kết quả OCR —");
check(
  "Bỏ từ độ tin thấp, gộp trùng, sắp xếp",
  tuKhoaTuOcr([w("1234"), w("VnExpress"), w("1234"), w("8888", 20), w("|", 95), w("Marathon")]),
  ["1234", "MARATHON", "VNEXPRESS"]
);
check("Ảnh không có chữ → mảng rỗng (vẫn là ĐÃ quét)", tuKhoaTuOcr([w("~", 99), w("ii", 99)]), []);

console.log("\n— Câu khách gõ —");
check("Số BIB", chuanHoaTruyVan(" 1234 "), { ok: true, tuKhoa: ["1234"] });
check("Gõ có dấu khớp với dữ liệu không dấu", chuanHoaTruyVan("Đà Nẵng"), { ok: true, tuKhoa: ["NANG"] });
check("Nhiều từ → AND", chuanHoaTruyVan("marathon 1234"), { ok: true, tuKhoa: ["MARATHON", "1234"] });
check("Gõ '7' → quá ngắn (không trả nguyên album)", chuanHoaTruyVan("7"), { ok: false, loi: "qua_ngan" });
check("Trống", chuanHoaTruyVan("  "), { ok: false, loi: "trong" });
check("Cùng dạng với phía ghi: OCR '12O4' và khách gõ '1204'", [tuKhoaTuOcr([w("12O4")])[0], chuanHoaTruyVan("1204").tuKhoa[0]], ["1204", "1204"]);

console.log("\n— Kiểm dữ liệu client gửi —");
check("Mảng đúng chuẩn được nhận", locTuKhoa(["1234", "MARATHON"]), ["1234", "MARATHON"]);
check("Chữ thường bị từ chối (client phải chuẩn hoá trước)", locTuKhoa(["marathon"]), null);
check("Cụm có khoảng trắng bị từ chối", locTuKhoa(["12 34"]), null);
check("Không phải mảng bị từ chối", locTuKhoa("1234"), null);
check("Mảng rỗng hợp lệ (ảnh không chữ)", locTuKhoa([]), []);

console.log("\n— Làm sạch ảnh & tìm vùng chữ —");
{
  // Ảnh 200×160 (ký tự cao 30 px, dưới trần ¼ ảnh): nền xám phẳng 120, một ô sáng 230 (mặt BIB) chứa hai "ký tự" tối 20.
  const W = 200, H = 160, xam = new Uint8ClampedArray(W * H).fill(120);
  const o = (x0, y0, x1, y1, v) => { for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) xam[y * W + x] = v; };
  o(40, 20, 160, 80, 230);
  // "Ký tự" rỗng ruột như số 0 — chữ thật không bao giờ là khối đặc 100%.
  o(70, 35, 82, 65, 20); o(74, 40, 78, 60, 230);
  o(90, 35, 102, 65, 20); o(94, 40, 98, 60, 230);
  const bw = nhiPhanCucBo(xam, W, H);
  check("Vùng phẳng (nền, mặt BIB) thành trắng", [bw[5 * W + 5], bw[50 * W + 50]], [255, 255]);
  check("Nét ký tự thành đen", bw[50 * W + 71], 0);
  const vung = timVungChu(bw, W, H);
  check("Hai ký tự cạnh nhau → đúng một dòng", vung.length, 1);
  check("Dòng bao trọn cả hai ký tự (có lề)", vung[0].x <= 70 && vung[0].x + vung[0].w >= 102 && vung[0].y <= 35 && vung[0].y + vung[0].h >= 65, true);
}
{
  // Một ký tự đứng riêng và một vạch dài mảnh → không có dòng nào.
  const W = 200, H = 100, bw = new Uint8ClampedArray(W * H).fill(255);
  const o = (x0, y0, x1, y1) => { for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) bw[y * W + x] = 0; };
  o(20, 30, 32, 60);
  for (let y = 34; y < 56; y++) for (let x = 24; x < 28; x++) bw[y * W + x] = 255;
  o(60, 50, 190, 53);
  check("Ký tự lẻ loi + vạch dài → không phải dòng chữ", timVungChu(bw, W, H).length, 0);
}

console.log("\n— Lô kết quả máy studio gửi lên —");
const U = "11111111-1111-4111-8111-111111111111", U2 = "22222222-2222-4222-8222-222222222222";
check("Lô hợp lệ", kiemLoChu([{ photoId: U, tuKhoa: ["1234"] }, { photoId: U2, tuKhoa: [] }]).ok, true);
check("photoId không phải uuid bị từ chối", kiemLoChu([{ photoId: "abc", tuKhoa: [] }]), { ok: false, loi: "photo_id_sai" });
check("photoId trùng trong lô bị từ chối", kiemLoChu([{ photoId: U, tuKhoa: [] }, { photoId: U, tuKhoa: [] }]), { ok: false, loi: "photo_id_trung" });
check("Từ khoá chưa chuẩn hoá bị từ chối", kiemLoChu([{ photoId: U, tuKhoa: ["abc"] }]), { ok: false, loi: "tu_khoa_sai" });
check("Lô rỗng bị từ chối", kiemLoChu([]), { ok: false, loi: "lo_rong" });
check("Lô quá 40 ảnh bị từ chối", kiemLoChu(Array.from({ length: 41 }, () => ({ photoId: U, tuKhoa: [] }))), { ok: false, loi: "lo_qua_lon" });

console.log(fail ? `\n${fail} kiểm thử HỎNG` : "\nTất cả kiểm thử đạt");
process.exit(fail ? 1 : 0);
