/* Kiểm thử bộ mẫu trang trí của Thiết kế album (public/vns + vns-core.ts).
 * Chạy: npm run test:album-templates */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import {
  VNS_CATS, VNS_FONTS, VNS_THEMES, buildVnsCells, cloneCells, decorBox, filterVns, isBlankSeed, isUnsaved, ownTexts, placeVns, planVnsSpreads, refillVars, toVnsVars,
} from "../../src/app/dashboard/studio/album-designer/vns-core.ts";
import { SOCIAL_SIZES } from "../../src/app/dashboard/studio/album-designer/designer-data.ts";
import { isLocalUrl, localId, localLib } from "../../src/app/dashboard/studio/album-designer/local-photos.ts";
import { fillText } from "../../src/app/dashboard/studio/album-designer/vns-text.ts";
import { buildSpread, layoutVariants, sizeAspect } from "../../src/app/dashboard/studio/album-designer/designer-core.ts";

let fail = 0;
const ok = (name, cond, note = "") => { if (!cond) fail++; console.log(`${cond ? "✓" : "✗"} ${name}${cond ? "" : `  ${note}`}`); };
const near = (a, b) => Math.abs(a - b) < 1e-6;

const dir = new URL("../../public/vns/", import.meta.url).pathname;
const read = (f) => JSON.parse(readFileSync(`${dir}data/${f}.json`, "utf8"));
const index = read("index");
const measure = (s) => s.length * 0.5;
const photo = (id, r = 1.5) => ({ thumb: `t${id}`, full: `f${id}`, r });

// ── Toàn bộ mẫu dựng được, đủ phông và hoạ tiết ──────────────────────────
const arts = new Set(readdirSync(`${dir}art`).map((f) => f.replace(".webp", "")));
const cats = new Set(VNS_CATS.map((x) => x[0])), themes = new Set(["", ...VNS_THEMES.map((x) => x[0])]);
const files = new Map(), bad = [];
for (const r of index) {
  if (!files.has(r[6])) files.set(r[6], existsSync(`${dir}data/${r[6]}.json`) ? read(r[6]) : {});
  const t = files.get(r[6])[r[0]];
  if (!t || t.slots.length !== r[4] || !cats.has(r[2]) || !themes.has(r[3])) { bad.push(r[0]); continue; }
  if (t.texts.some((x) => !VNS_FONTS[x.font])) bad.push(`${r[0]} phông`);
  if ((t.shapes ?? []).some((s) => (s.art && !arts.has(s.art)) || (s.cut && !arts.has(`${s.cut}-m`))) || t.slots.some((s) => s[5]?.cut && !arts.has(`${s[5].cut}-m`))) bad.push(`${r[0]} hoạ tiết`);
  for (const [aspect, side] of [[2, "left"], [4 / 3, "right"], [9 / 16, undefined], [1640 / 624, undefined]]) {
    const cells = buildVnsCells(r[0], t, aspect, side, [], measure);
    if (cells.some((c) => ![c.x, c.y, c.w, c.h].every(Number.isFinite) || c.w <= 0 || c.h <= 0)) bad.push(`${r[0]} số`);
    if (cells.filter((c) => c.type === "photo").length !== r[4]) bad.push(`${r[0]} số ảnh`);
  }
}
ok("mục lục đủ 12.907 mẫu", index.length === 12907, String(index.length));
ok("mọi mẫu dựng được ở hai khổ, đủ phông và hoạ tiết", !bad.length, bad.slice(0, 5).join(", "));

// phông: mọi họ chữ của mẫu phải có @font-face (ở app/fonts.ts hoặc vns-fonts.ts)
const src = ["src/app/fonts.ts", "src/app/dashboard/studio/album-designer/vns-fonts.ts"].map((f) => readFileSync(new URL(`../../${f}`, import.meta.url), "utf8")).join("\n");
const missing = Object.values(VNS_FONTS).filter(([fam, w]) => fam !== "Song Hy" && !src.includes(`@fontsource/${fam.toLowerCase().replaceAll(" ", "-")}/${w}`)).map((x) => x[0]);
ok("mọi phông của mẫu được nạp", !missing.length, missing.join(", "));

// ── Đặt vào spread ───────────────────────────────────────────────────────
const T = {
  bg: "#eeeeee", slots: [[0, 0, 100, 50], [10, 55, 40, 30, "", { tilt: 5, frame: "#ffffff" }]],
  shapes: [{ box: [8, 54, 44, 32], color: "#112233", at: 1 }, { box: [20, 90, 10, 2], color: "#445566", at: 2 }],
  texts: [{ box: [55, 60, 40], size: 6, font: "serif", or: "Minh & Lan", color: "#000000" }],
};
const A = 2 * 25 / 35; // khổ 25×35, đúng tỉ lệ tờ mẫu
const put = (s, id, side, photos = [], vars) => placeVns(s, side, buildVnsCells(id, T, A, side, photos, measure, vars));
const empty = { id: 1, layout: "mau", cells: [] };
const L = put(empty, "a", "left", [photo(1)]);
ok("thứ tự lớp: giấy, ảnh, mảng màu dưới ảnh 2, ảnh, mảng trên, chữ", L.cells.map((c) => c.decor?.color ?? c.type).join() === "#eeeeee,photo,#112233,photo,#445566,text");
const ph = L.cells.filter((c) => c.type === "photo");
ok("ảnh 1 kín nửa trên trang trái và nhận ảnh trước", near(ph[0].x, 0) && near(ph[0].w, 50) && near(ph[0].h, 50) && ph[0].photo === "t1" && ph[1].photo === null);
const LR = put(L, "b", "right");
const LR2 = put(LR, "c", "right");
ok("thay trang phải không đụng trang trái", LR2.cells.slice(0, 6).every((c, i) => c === L.cells[i]) && LR2.cells.length === 12 && LR2.cells.slice(6).every((c) => c.tplId === "c" && c.x >= 50));
const full = { ...buildSpread("full", 1) };
ok("ảnh trùm hai trang nhường chỗ cho mẫu", !put(full, "a", "left").cells.some((c) => !c.tplId));

const moved = L.cells.map((c) => (c === ph[1] ? { ...c, x: c.x + 5 } : c));
const deco = L.cells[2];
ok("viền ôm ảnh đi theo khi dời ảnh", near(decorBox(deco, moved).x, deco.x + 5) && near(decorBox(deco, L.cells).x, deco.x));
const cl = cloneCells(L.cells);
ok("nhân đôi trang: mã mới, viền vẫn theo ảnh của bản mới", !cl.some((c) => L.cells.some((o) => o.uid === c.uid)) && cl.some((c) => c.uid === cl[2].decor.host.uid));
ok("đổi bố cục: chữ của mẫu bỏ, chữ tự thêm giữ", ownTexts({ ...L, cells: [...L.cells, { ...L.cells[5], tplId: undefined }] }).length === 1);

const wide = buildVnsCells("a", T, 4, undefined, [], measure).filter((c) => c.type === "photo");
ok("khổ khác hẳn tờ mẫu: phần sát mép kéo tới mép, ảnh không méo", near(wide[0].w, 100) && near((wide[1].w * 4) / wide[1].h, (40 / 30) * (25 / 35)));

const torn = buildVnsCells("a", { bg: "#fff", texts: [], shapes: [{ box: [0, 0, 100, 48], color: "#fff", at: 0, art: "xe-duoi" }], slots: [[0, 0, 100, 48, "", { cut: "xe-duoi" }]] }, 9 / 16, undefined, [], measure);
ok("ảnh giấy rách chạm mép khớp với lớp giấy của nó", near(torn[2].y, 0) && ["x", "y", "w", "h"].every((k) => near(torn[1][k], torn[2][k])));

// ── Tên, ngày ────────────────────────────────────────────────────────────
ok("chữ minh hoạ được đánh dấu", L.cells.filter(isUnsaved).length === 1);
const V = toVnsVars({ bride: "Bảo Hân", groom: "Hoàng Phú", date: "12/10/2026" });
ok("điền tên khi dùng mẫu", put(empty, "a", "left", [], V).cells.at(-1).text.replace("\n", " ") === "Bảo Hân & Hoàng Phú");
const day = (d) => fillText("12 / 10 / 2026", { date: d });
ok("đọc ngày gõ kiểu nào cũng ra", ["20/2/2027", "20 · 02 · 2027", "2027-02-20"].every((d) => day(d) === "20 / 02 / 2027"));
ok("ngày không có thật thì bỏ qua", ["31/2/2027", "2027-13-01", "abc"].every((d) => day(d) === "12 / 10 / 2026"));
const re = refillVars([L], V)[0].cells.at(-1);
ok("điền tên vào trang đã dàn, thu chữ cho vừa", re.text === "Bảo Hân & Hoàng Phú" && !re.sample && re.size < L.cells.at(-1).size);
const edited = { ...L, cells: L.cells.map((c) => (c.type === "text" ? { ...c, text: "Chữ của tôi" } : c)) };
ok("không đụng chữ người dùng đã sửa", refillVars([edited], V)[0].cells.at(-1).text === "Chữ của tôi");

// ── Dàn cả album ─────────────────────────────────────────────────────────
const one = { ...T, slots: [T.slots[0]], shapes: [] };
const shots = Array.from({ length: 11 }, (_, i) => photo(i));
const plan = planVnsSpreads([{ id: "a", t: T }, { id: "o", t: one }], shots, A, measure, {}, 7);
const used = plan.spreads.flatMap((s) => s.cells.map((c) => c.photo).filter(Boolean));
ok("dàn hết ảnh, mỗi ảnh một lần, không khung trống", used.length === 11 && new Set(used).size === 11 && plan.left === 0 && !plan.spreads.some((s) => s.cells.some((c) => c.type === "photo" && !c.photo)));
ok("số thứ tự spread nối tiếp", plan.spreads.every((s, i) => s.id === 7 + i));
ok("ảnh không vừa mẫu nào thì để lại", planVnsSpreads([{ id: "a", t: T }], [photo(1)], A, measure, {}, 1).left === 1);
ok("trang trống lúc tạo mới được nhận ra", isBlankSeed(buildSpread("cover", 1)) && isBlankSeed(buildSpread("duo", 2)) && !isBlankSeed(L));

// ── Khổ mạng xã hội (một hình đơn, px) ───────────────────────────────────
ok("khổ in hai trang, khổ mạng xã hội một hình", sizeAspect({ name: "", w: 30, h: 20 }) === 3 && sizeAspect({ name: "", w: 1080, h: 1920, unit: "px" }) === 9 / 16);
ok("tên khổ và số pixel hợp lệ", SOCIAL_SIZES.every((s) => s.unit === "px" && Number.isInteger(s.w) && Number.isInteger(s.h) && s.name.includes(`${s.w}×${s.h}`)) && new Set(SOCIAL_SIZES.map((s) => s.id)).size === SOCIAL_SIZES.length);
const S1 = placeVns(LR, undefined, buildVnsCells("m", T, 0.8, undefined, [], measure));
ok("mẫu thay cả hình, không để sót ô cũ", S1.cells.length && S1.cells.every((c) => c.tplId === "m" && !c.side));
const sp = planVnsSpreads([{ id: "a", t: T }, { id: "o", t: one }], shots, 0.8, measure, {}, 1, true);
ok("dàn cả bộ hình: hết ảnh, mỗi hình một mẫu", sp.left === 0 && sp.spreads.every((s) => new Set(s.cells.map((c) => c.tplId)).size === 1) && sp.spreads.flatMap((s) => s.cells.filter((c) => c.photo)).length === 11);
const ratio = ([, , w, h], a) => (w / h) * a;
ok("gợi ý bố cục cho story không có ô mảnh như sợi", [2, 3, 4, 5, 6].every((n) => layoutVariants(n, 9 / 16, true).slice(0, 4).every((v) => v.length === n && v.every((r) => ratio(r, 9 / 16) > 0.3 && ratio(r, 9 / 16) < 3.4))));
ok("gợi ý bố cục album in giữ nguyên", layoutVariants(3, 2)[0].join() === layoutVariants(3, 0.5)[0].join() && layoutVariants(3, 2).length > 15);
ok("hình trống lúc mới tạo được nhận ra", isBlankSeed(buildSpread("bleed", 1)));

// ── Ảnh từ máy ───────────────────────────────────────────────────────────
const ids = new Set(Array.from({ length: 5000 }, (_, i) => localId(`IMG_${i}.JPG`, 9e6 + (i % 7))));
ok("mã ảnh từ máy không trùng, chọn lại đúng file thì ra đúng mã", ids.size === 5000 && localId("Ảnh 1.jpg".normalize("NFD"), 5) === localId("Ảnh 1.jpg".normalize("NFC"), 5));
const LP = localLib({ id: "mabc", name: "a.jpg", w: 6, h: 4 });
ok("địa chỉ ảnh từ máy nhận ra được và mang mã ảnh", isLocalUrl(LP.full) && LP.thumb.match(/id=([^&]+)/)[1] === "mabc" && !isLocalUrl("/api/img?id=x&w=400") && !isLocalUrl(null));

// ── Tìm ──────────────────────────────────────────────────────────────────
const F = { q: "", topic: "", count: "", kind: "all", fav: false };
const none = new Set();
ok("tìm không dấu theo chủ đề", filterVns(index, { ...F, q: "cong cuoi" }, none).length >= 1000);
ok("lọc chủ đề và số ảnh", filterVns(index, { ...F, topic: "ky-yeu", count: "3" }, none).every((r) => r[2] === "ky-yeu" && r[4] === 3));
ok("lọc mẫu đã thích", filterVns(index, { ...F, fav: true }, new Set([index[3][0]])).length === 1);

console.log(fail ? `\n${fail} bài hỏng` : "\nTất cả đạt");
process.exit(fail ? 1 : 0);
