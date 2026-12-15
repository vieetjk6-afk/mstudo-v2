"use client";

/* ═══════════════════════════════════════════════════════════════════════════
   LỊCH SỬ ĐIỀU HƯỚNG TRONG APP — để nút "← Quay lại" về ĐÚNG trang trước.

   Trước đây nút quay lại ở màn chi tiết gắn cứng một đường dẫn (HĐ → danh sách
   HĐ, khách → danh sách khách…). Đang ở Lịch bấm vào hợp đồng rồi bấm ← lại ra
   danh sách hợp đồng chứ không về Lịch. Giờ nút đó gọi router.back() — nhưng
   CHỈ KHI trang trước đúng là một trang trong app. Mở thẳng link (tab mới, link
   Zalo, F5 ở tab mới) thì không có gì phía sau để lùi: khi đó vẫn đi theo đường
   dẫn dự phòng như cũ, không bao giờ đẩy người dùng ra khỏi app.

   Cách biết "trang trước có thuộc app không": giữ một ngăn xếp pathname, cập
   nhật mỗi lần pathname đổi (NavHistoryTracker gắn ở layout dashboard):
     • đổi do popstate (nút back/forward của trình duyệt, hay router.back())
       mà trùng phần tử kế đỉnh → lùi một bậc;
     • còn lại → thêm vào đỉnh; nơi gọi router.replace() báo trước bằng
       willReplace() để thay đỉnh thay vì thêm.
   Ngăn xếp lưu ở sessionStorage để F5 giữa chừng không mất lịch sử (lịch sử
   trình duyệt cũng còn nguyên sau F5).

   Chỉ so pathname, bỏ qua ?query: đổi tab bằng query (lịch, hợp đồng) không
   tính là "trang khác" — lùi về vẫn là một trang trong app.
   ═══════════════════════════════════════════════════════════════════════════ */

const KEY = "mstudo:nav-stack";
const MAX = 50;

let stack: string[] | null = null;
let version = 0;
const listeners = new Set<() => void>();
/** Pathname lúc sự kiện popstate gần nhất xảy ra, chờ track() tiêu thụ. */
let popPath: string | null = null;
let pendingReplace = false;
/** Lần điều hướng gần nhất đã ghi: tới đâu, có phải do back/forward không. */
let lastNav: { path: string; pop: boolean } | null = null;
let popListening = false;

function load(): string[] {
  if (stack) return stack;
  stack = [];
  try {
    const raw = sessionStorage.getItem(KEY);
    const v: unknown = raw ? JSON.parse(raw) : [];
    if (Array.isArray(v)) stack = v.filter((s): s is string => typeof s === "string").slice(-MAX);
  } catch {
    /* sessionStorage bị chặn → coi như chưa có lịch sử */
  }
  // Tab mới tinh (lịch sử trình duyệt chỉ có 1 mục) mà sessionStorage lại được
  // chép sang từ tab cũ → ngăn xếp đó không phải của tab này.
  if (window.history.length <= 1) stack = [];
  return stack;
}

function save() {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(stack));
  } catch {
    /* không lưu được thì thôi — chỉ mất khả năng nhớ qua F5 */
  }
}

function ensurePopListener() {
  if (popListening || typeof window === "undefined") return;
  popListening = true;
  window.addEventListener("popstate", () => {
    popPath = window.location.pathname;
  });
}

function step(s: string[], path: string, pop: boolean, replace: boolean): string[] {
  const top = s[s.length - 1];
  if (top === path) return s;
  if (pop && s.length >= 2 && s[s.length - 2] === path) return s.slice(0, -1);
  if (replace && s.length) return [...s.slice(0, -1), path];
  return [...s, path].slice(-MAX);
}

/** Gọi mỗi khi pathname đổi (NavHistoryTracker). */
export function trackNav(path: string) {
  ensurePopListener();
  const s = load();
  const pop = popPath === path;
  const next = step(s, path, pop, pendingReplace);
  popPath = null;
  pendingReplace = false;
  lastNav = { path, pop };
  if (next !== s) {
    stack = next;
    save();
  }
  version++;
  listeners.forEach((l) => l());
}

/** Báo trước: lần điều hướng sắp tới là router.replace() — thay đỉnh, không thêm. */
export function willReplace() {
  pendingReplace = true;
}

/**
 * Đang ở `path`, lùi một bước có còn ở trong app không. Tính như thể track()
 * đã chạy cho `path` (màn mới render trước khi effect của tracker kịp chạy).
 */
export function canGoBackFrom(path: string): boolean {
  if (typeof window === "undefined") return false;
  ensurePopListener();
  const s = load();
  const next = step(s, path, popPath === path, false);
  return next.length > 1;
}

/**
 * Màn `path` vừa mở là do back/forward (không phải bấm link mới)? Dùng để khôi
 * phục trạng thái xem (tháng đang xem ở Lịch…) khi người dùng quay lại.
 */
export function arrivedByHistory(path: string): boolean {
  if (lastNav?.path === path) return lastNav.pop;
  return popPath === path;
}

export function subscribeNav(cb: () => void) {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

export function navVersion() {
  return version;
}
