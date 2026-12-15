/* Kiểm thử LỊCH SỬ ĐIỀU HƯỚNG cho nút "← Quay lại" (src/lib/nav-history.ts).
 *
 * Những điều phải giữ:
 *   1. Mở thẳng một trang (chưa đi đâu trong app) → KHÔNG lùi được (đi theo
 *      đường dẫn dự phòng), để nút quay lại không đẩy người dùng ra khỏi app.
 *   2. Lịch → hợp đồng → "← Quay lại" phải lùi được (về Lịch).
 *   3. Back của trình duyệt (popstate) trùng trang kế đỉnh → lùi một bậc; còn
 *      bấm link mới tới đúng trang đó thì là trang MỚI (thêm vào).
 *   4. willReplace() trước router.replace() → thay đỉnh (form tạo mới không
 *      nằm lại trong lịch sử).
 *   5. Đổi ?query không tính là trang khác (chỉ so pathname).
 *   6. arrivedByHistory: chỉ true khi tới bằng back/forward.
 *   7. Tab mới (history.length = 1) không dùng ngăn xếp chép từ tab khác.
 *
 * Nạp thẳng code thật, giả window/sessionStorage.
 */
let fail = 0;
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) fail++;
  console.log(`${ok ? "✓" : "✗"} ${name}${ok ? "" : `\n    nhận: ${JSON.stringify(got)}\n    cần : ${JSON.stringify(want)}`}`);
};

function fakeEnv(stored, historyLength = 2) {
  const store = new Map(stored ? [["mstudo:nav-stack", JSON.stringify(stored)]] : []);
  const pops = [];
  globalThis.sessionStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
  };
  globalThis.window = {
    history: { length: historyLength },
    location: { pathname: "/" },
    addEventListener: (ev, fn) => ev === "popstate" && pops.push(fn),
  };
  return {
    store,
    /** Giả back/forward của trình duyệt tới `path`. */
    pop(path) {
      window.location.pathname = path;
      pops.forEach((f) => f());
    },
  };
}

let n = 0;
const fresh = async () => (await import(`../../src/lib/nav-history.ts?v=${++n}`));

const CAL = "/dashboard/studio/calendar";
const HD = "/dashboard/studio/contracts/abc";
const LIST = "/dashboard/studio/contracts";

{
  fakeEnv(null);
  const h = await fresh();
  h.trackNav(HD);
  check("1. mở thẳng hợp đồng → không lùi được", h.canGoBackFrom(HD), false);
}
{
  const env = fakeEnv(null);
  const h = await fresh();
  h.trackNav(CAL);
  check("2a. màn mới render trước khi tracker chạy vẫn biết lùi được", h.canGoBackFrom(HD), true);
  h.trackNav(HD);
  check("2b. Lịch → hợp đồng → lùi được", h.canGoBackFrom(HD), true);
  env.pop(CAL);
  h.trackNav(CAL);
  check("3a. back về Lịch → ngăn xếp còn 1 → Lịch không lùi tiếp", h.canGoBackFrom(CAL), false);
  check("6a. tới Lịch bằng back → arrivedByHistory", h.arrivedByHistory(CAL), true);
  h.trackNav(HD);
  check("6b. bấm link mới → không phải back", h.arrivedByHistory(HD), false);
  h.trackNav(CAL);
  check("3b. bấm link tới Lịch (không phải back) → thêm, vẫn lùi được", h.canGoBackFrom(CAL), true);
  check("6c. tới Lịch bằng link → không khôi phục", h.arrivedByHistory(CAL), false);
}
{
  fakeEnv(null);
  const h = await fresh();
  h.trackNav("/dashboard/studio/contracts/new");
  h.willReplace();
  h.trackNav(HD);
  check("4a. mở thẳng form mới rồi replace sang HĐ → không lùi được", h.canGoBackFrom(HD), false);
  h.trackNav(LIST);
  h.trackNav("/dashboard/studio/contracts/new");
  h.willReplace();
  h.trackNav("/dashboard/studio/contracts/xyz");
  check("4b. danh sách → form → replace → lùi được (về danh sách)", h.canGoBackFrom("/dashboard/studio/contracts/xyz"), true);
}
{
  const env = fakeEnv(null);
  const h = await fresh();
  h.trackNav(CAL);
  env.pop(CAL); // popstate do đổi #hash/query, pathname không đổi
  h.trackNav(HD); // rồi bấm link → phải là trang mới, không bị coi là back
  check("5. popstate cùng trang không làm hỏng lần đi tiếp theo", h.canGoBackFrom(HD), true);
}
{
  const env = fakeEnv([CAL, HD], 3);
  const h = await fresh();
  h.trackNav(HD); // F5 ở hợp đồng
  check("F5 giữa chừng vẫn nhớ trang trước", h.canGoBackFrom(HD), true);
  check("ngăn xếp lưu vào sessionStorage", JSON.parse(env.store.get("mstudo:nav-stack")), [CAL, HD]);
}
{
  fakeEnv([CAL, HD], 1);
  const h = await fresh();
  h.trackNav(HD);
  check("7. tab mới (history 1 mục) không dùng ngăn xếp chép sang", h.canGoBackFrom(HD), false);
}

delete globalThis.window;
delete globalThis.sessionStorage;
if (fail) {
  console.error(`\n${fail} kiểm thử hỏng`);
  process.exit(1);
}
console.log("\nĐạt hết.");
