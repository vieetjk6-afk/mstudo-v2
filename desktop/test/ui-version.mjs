/* Kiểm thử công tắc GIAO DIỆN MỚI (src/lib/ui-version.ts).
 *
 * Những điều phải giữ:
 *   1. Giao diện cũ đã bỏ: mọi người luôn vào giao diện mới.
 *   2. Màu chủ đạo chỉ nhận khoá có trong bảng — cookie lạ về màu mặc định.
 *
 * Nạp thẳng code thật.
 */
import { resolveUi, accentKey, accentHex } from "../../src/lib/ui-version.ts";

let fail = 0;
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) fail++;
  console.log(`${ok ? "✓" : "✗"} ${name}${ok ? "" : `\n    nhận: ${JSON.stringify(got)}\n    cần : ${JSON.stringify(want)}`}`);
};

const NEW = { eligible: true, active: true };

// ── resolveUi: giao diện cũ đã bỏ — luôn là khung mới ─────────────────────
check("luôn vào giao diện mới", resolveUi(), NEW);

// ── Màu chủ đạo ───────────────────────────────────────────────────────────
check("khoá hợp lệ", accentKey("violet"), "violet");
check("không có cookie → xanh dương", accentKey(undefined), "blue");
check("cookie chen CSS → xanh dương", accentKey("red;}body{display:none"), "blue");
check("mặc định là xanh dương như ảnh tham khảo", accentHex("blue"), "#0b5cc4");

console.log(fail === 0 ? "\nTất cả đều đạt." : `\n${fail} ca KHÔNG đạt.`);
process.exit(fail === 0 ? 0 : 1);
