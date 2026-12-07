/* Chạy kiểm thử Rust của desktop/src-tauri/src/media.rs (đọc EXIF, tìm JPG nhúng
 * trong RAW, chép có kiểm tra). media.rs chỉ dùng thư viện chuẩn nên biên dịch
 * thẳng bằng `rustc --test` — không cần Tauri / WebView2 / Windows.
 * Máy không có rustc → in "BỎ QUA" (CI có Rust thì chạy thật).
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const src = resolve(import.meta.dirname, "../src-tauri/src/media.rs");
const has = spawnSync("rustc", ["--version"], { encoding: "utf8" });
if (has.status !== 0) {
  console.log("BỎ QUA: máy này không có rustc.");
  process.exit(0);
}
const out = mkdtempSync(join(tmpdir(), "mstudo-media-"));
const bin = join(out, process.platform === "win32" ? "media_test.exe" : "media_test");
try {
  const c = spawnSync("rustc", ["--edition", "2021", "--test", src, "-o", bin], { encoding: "utf8" });
  if (c.status !== 0) {
    console.log(c.stdout + c.stderr);
    console.log("✗ media.rs không biên dịch được.");
    process.exit(1);
  }
  const r = spawnSync(bin, [], { encoding: "utf8" });
  console.log(r.stdout + r.stderr);
  process.exit(r.status === 0 ? 0 : 1);
} finally {
  rmSync(out, { recursive: true, force: true });
}
