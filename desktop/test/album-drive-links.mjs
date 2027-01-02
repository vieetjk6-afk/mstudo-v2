/* Kiểm thử luật chọn link thư mục Drive cho nút "Tải ảnh gốc" ở album khách.
 *
 * Nút này là đường tải hàng loạt DUY NHẤT không tốn băng thông Vercel/Supabase
 * (Google tự nén và tự phục vụ). Bốn điều dễ vỡ:
 *  1. Loại link FILE LẺ. `stage` mặc định 'selection' cho mọi nguồn, nên nếu
 *     nhận cả link file thì album ghép từ 30 ảnh sẽ đẻ ra menu 30 dòng.
 *  2. Nhưng KHÔNG được đòi `kind === "folder"`: cờ đó do isFolderLink() đoán từ
 *     dạng URL, studio dán link thư mục dạng "open?id=…" là nguồn bị ghi thành
 *     "file" và nút tải biến mất — đúng lỗi đã từng xảy ra ở album giao khách.
 *  3. Nguồn thiếu drive_url phải bị loại, không được đẻ ra link rỗng.
 *  4. pickOriginalLinks (nút "File gốc" ở album giao khách) vẫn phải giữ nguyên
 *     hành vi cũ — rộng hơn, có nhận link file khi stage='selection'.
 *
 * Nạp thẳng code thật ở src/lib/album-original.ts.
 */
import { cleanOriginalUrl, getCustomerOriginals, getOriginalFolders, pickFolderLinks, pickOriginalLinks } from "../../src/lib/album-original.ts";
import { placeThumbs } from "../../src/lib/thumb-places.ts";

let fail = 0;
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) fail++;
  console.log(`${ok ? "✓" : "✗"} ${name}${ok ? "" : `\n    nhận: ${JSON.stringify(got)}\n    cần : ${JSON.stringify(want)}`}`);
};

const folder = (name, url, stage = "selection") => ({ name, drive_url: url, kind: "folder", stage });
const file = (name, url, stage = "selection") => ({ name, drive_url: url, kind: "file", stage });

check(
  "một thư mục → một link",
  pickFolderLinks([folder("Ảnh cưới", "https://drive.google.com/drive/folders/AAA")]),
  [{ name: "Ảnh cưới", url: "https://drive.google.com/drive/folders/AAA" }]
);

check(
  "album toàn link file lẻ → KHÔNG có link nào (không hiện nút)",
  pickFolderLinks([file("1.jpg", "https://drive.google.com/file/d/A/view"), file("2.jpg", "https://drive.google.com/file/d/B/view")]),
  []
);

check(
  "trộn thư mục và file lẻ → chỉ lấy thư mục",
  pickFolderLinks([file("1.jpg", "https://drive.google.com/file/d/A/view"), folder("Buổi 2", "https://drive.google.com/drive/folders/BBB")]),
  [{ name: "Buổi 2", url: "https://drive.google.com/drive/folders/BBB" }]
);

check(
  "link THƯ MỤC dạng open?id= tuy bị ghi kind='file' → VẪN hiện nút (lỗi từng làm mất nút)",
  pickFolderLinks([file("Ảnh gốc", "https://drive.google.com/open?id=AAA")]),
  [{ name: "Ảnh gốc", url: "https://drive.google.com/open?id=AAA" }]
);

check(
  "trộn link thư mục dạng lạ với ảnh lẻ → chỉ lấy thư mục",
  pickFolderLinks([
    file("1.jpg", "https://drive.google.com/file/d/A/view"),
    file("Ảnh gốc", "https://drive.google.com/open?id=BBB"),
  ]).map((f) => f.name),
  ["Ảnh gốc"]
);

check(
  "nguồn thiếu drive_url → bị loại",
  pickFolderLinks([{ name: "Hỏng", drive_url: null, kind: "folder", stage: "selection" }]),
  []
);

check(
  "thư mục chưa đặt tên → có nhãn dự phòng",
  pickFolderLinks([folder("", "https://drive.google.com/drive/folders/CCC")]),
  [{ name: "Thư mục ảnh", url: "https://drive.google.com/drive/folders/CCC" }]
);

check(
  "nhiều thư mục → giữ đủ và đúng thứ tự",
  pickFolderLinks([folder("Buổi 1", "https://drive.google.com/drive/folders/B1"), folder("Buổi 2", "https://drive.google.com/drive/folders/B2")]).map((f) => f.name),
  ["Buổi 1", "Buổi 2"]
);

// Không được đụng tới hành vi của nút "File gốc" ở album giao khách.
check(
  "pickOriginalLinks vẫn nhận link file khi stage='selection'",
  pickOriginalLinks([file("goc.jpg", "https://drive.google.com/file/d/A/view", "selection")]),
  [{ name: "goc.jpg", url: "https://drive.google.com/file/d/A/view" }]
);

check(
  "pickOriginalLinks bỏ file lẻ khi chưa gắn giai đoạn",
  pickOriginalLinks([file("goc.jpg", "https://drive.google.com/file/d/A/view", null)]),
  []
);

// ── Album lấy ảnh từ máy studio: thư mục nguồn chỉ có ảnh thu nhỏ ──
const fakeDb = (thumbAlbums, pasted = {}) => ({
  from: (t) => {
    let id;
    const q = {
      select: () => q,
      eq: (_c, v) => { id = v; return q; },
      order: () => q,
      limit: async () => ({ data: [{ selection_album_id: "sel" }] }),
      maybeSingle: async () => t === "albums" ? (pasted === null ? { data: null, error: { code: "42703" } } : { data: { original_url: pasted[id] ?? null } }) : ({ data: thumbAlbums.includes(id) ? { fallback: "thumb" } : null }),
      then: (ok) => ok({ data: t === "album_sources" ? [folder("Gốc", "https://drive.google.com/drive/folders/SEL")] : [] }),
    };
    return q;
  },
});
const own = [folder("Gốc", "https://drive.google.com/drive/folders/OWN")];
const names = async (thumbs, sources) => (await getOriginalFolders(fakeDb(thumbs), "gal", sources)).map((f) => f.url.split("/").pop());
check("album Drive → có file gốc", [await names([], own), await names([], [])], [["OWN"], ["SEL"]]);
check("album từ máy studio → KHÔNG có nút file gốc", [await names(["gal"], own), await names(["sel"], [])], [[], []]);

// ── Link ảnh gốc studio tự dán ──
const DAN = "https://drive.google.com/drive/folders/DAN";
const khach = async (thumbs, pasted, scoped = false) => (await getCustomerOriginals(fakeDb(thumbs, pasted), "gal", own, scoped)).map((f) => f.url.split("/").pop());
check("album từ máy + link dán → mở link dán", await khach(["gal"], { gal: DAN }), ["DAN"]);
check("album Drive + link dán → link dán thay thư mục nguồn", await khach([], { gal: DAN }), ["DAN"]);
check("không dán: album Drive như cũ, album từ máy không có nút", [await khach([], {}), await khach(["gal"], {})], [["OWN"], []]);
check("link riêng từng thư mục → không lộ link cả album", [await khach([], { gal: DAN }, true), await khach(["gal"], { gal: DAN }, true)], [["OWN"], []]);
check("database chưa có cột → như cũ", await khach([], null), ["OWN"]);
check("album giao khách dùng link dán của album chọn ảnh", (await getOriginalFolders(fakeDb(["sel"], { sel: DAN }), "gal", [])).map((f) => f.url), [DAN]);
check("link dán: chỉ nhận http(s) Google Drive", [
  cleanOriginalUrl(` ${DAN} `), cleanOriginalUrl("1AbCdEfGhIjKlMnOpQrStUv"), cleanOriginalUrl("javascript://drive.google.com/%0aalert(1)?id=abc"), cleanOriginalUrl("https://example.com/folders/abc"), cleanOriginalUrl(""),
], [DAN, "https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOpQrStUv", null, null, null]);

// ── Ảnh thu nhỏ về đúng thư mục mục, lượt dở thì lượt sau làm tiếp ──
const FOLDER = "application/vnd.google-apps.folder";
const at = new Map([["mucA", "root"], ["mucB", "root"], ["x", "root"], ["cu", "mucB"], ["la", "ngoai"]]);
for (let i = 0; i < 1091; i++) at.set("p" + i, i < 700 ? "mucA" : "root");
let broken = true;
const drive = {
  files: {
    list: async ({ q, pageToken }) => {
      const parent = q.split("'")[1];
      const all = [...at].filter(([, p]) => p === parent).map(([id]) => ({ id, mimeType: id.startsWith("muc") ? FOLDER : "image/jpeg" }));
      const from = Number(pageToken || 0);
      return { data: { files: all.slice(from, from + 300), nextPageToken: from + 300 < all.length ? String(from + 300) : null } };
    },
    update: async ({ fileId, addParents, removeParents }) => {
      if (broken && Number(fileId.slice(1)) >= 900) throw new Error("rate");
      if (at.get(fileId) !== removeParents) throw new Error("sai thư mục cũ");
      at.set(fileId, addParents);
    },
  },
};
const want = new Map([["cu", null], ["la", "mucA"], ["x", "ngoai"]]);
for (let i = 0; i < 1091; i++) want.set("p" + i, "mucA");
check("lượt đầu dở dang → báo đúng số còn lại", await placeThumbs(drive, "root", want, 10_000), { moved: 201, left: 191 });
broken = false;
check("hết giờ → không chuyển, không mất", await placeThumbs(drive, "root", want, 0), { moved: 0, left: 191 });
check("lượt sau chuyển nốt phần còn lại", await placeThumbs(drive, "root", want, 10_000), { moved: 191, left: 0 });
check("đủ 1091 ảnh trong mục", [...at.values()].filter((p) => p === "mucA").length, 1091);
check("không đụng file ngoài thư mục studio, không chuyển ra thư mục lạ", [at.get("la"), at.get("x"), at.get("cu")], ["ngoai", "root", "root"]);

console.log(fail === 0 ? "\nTất cả kiểm thử đạt" : `\n${fail} kiểm thử KHÔNG đạt`);
process.exit(fail === 0 ? 0 : 1);
