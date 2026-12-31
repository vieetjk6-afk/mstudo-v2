/* Tim ở album giao khách về studio: chỉ gửi phần chênh, gộp nhiều người một ảnh. */
import { HEART_BATCH, HEART_SESSION, heartDiff, heartPicks, mergeHearts } from "../../src/lib/album-hearts.ts";

let fail = 0;
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) fail++;
  console.log(`${ok ? "✓" : "✗"} ${name}${ok ? "" : `\n    nhận: ${JSON.stringify(got)}\n    cần : ${JSON.stringify(want)}`}`);
};

check("tim cũ chỉ có trên máy khách → gửi hết", heartDiff([], ["a", "b"]), { add: ["a", "b"], remove: [] });
check("thêm c, bỏ a", heartDiff(["a", "b"], ["b", "c"]), { add: ["c"], remove: ["a"] });
check("không đổi → không gửi", heartDiff(["a"], ["a"]), { add: [], remove: [] });
check("bỏ hết tim", heartDiff(["a", "b"], []), { add: [], remove: ["a", "b"] });
{
  const all = Array.from({ length: HEART_BATCH + 3 }, (_, i) => `p${i}`);
  const first = heartDiff([], all).add;
  check("nhiều hơn một lô → chia lô", [first.length, heartDiff(first, all).add.length], [HEART_BATCH, 3]);
}
{
  const r = (photo_id, created_at) => ({ photo_id, photo_name: `${photo_id}.jpg`, created_at });
  const p = heartPicks([r("a", "1"), r("b", "2"), r("a", "3")]);
  check("hai người cùng thả tim một ảnh → một dòng", p.map((x) => [x.photo_id, x.created_at]), [["a", "1"], ["b", "2"]]);
  check("đúng nhóm thả tim", p.every((x) => x.session_id === HEART_SESSION), true);
}
check("trình duyệt khác mở link → thấy tim chung", mergeHearts(["a", "b"], [], [], true), ["a", "b"]);
check("tim cũ chưa gửi được cộng vào", mergeHearts(["a"], [], ["x"], true), ["a", "x"]);
check("máy khác đã bỏ b → ở đây cũng mất", mergeHearts(["a"], ["a", "b"], ["a", "b"], false), ["a"]);
check("vừa bỏ a, chưa kịp gửi → không hiện lại", mergeHearts(["a", "b"], ["a", "b"], ["b"], false), ["b"]);
check("bộ nhớ máy mất tim → không xoá tim chung", mergeHearts(["a", "b"], ["a", "b"], [], true), ["a", "b"]);
if (fail) { console.error(`\n${fail} bài hỏng`); process.exit(1); }
console.log("\nĐạt");
