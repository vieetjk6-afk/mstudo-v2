"use client";

/* Thẻ "Mẫu" của trình dàn trang: bộ mẫu trang trí (VNS Design cung cấp). Tìm,
 * lọc, xem thử bằng chính ảnh trong thư viện và đúng khổ album, bấm là dùng cho
 * trang trái / phải; hoặc dàn cả thư viện ảnh theo các mẫu đang lọc. */
import { memo, useEffect, useMemo, useRef, useState } from "react";
import { Heart, Loader2, Wand2 } from "lucide-react";
import { Empty, Field, btn, inputCls } from "@/components/v2/kit";
import { SearchInput, Segmented } from "@/components/v2/kit-client";
import type { ADVars, Lib, Spread } from "./designer-core";
import { SpreadView } from "./designer-parts";
import type { AlbumDesignEditor } from "./useAlbumDesignEditor";
import { VNS_CATS, VNS_NAMES, VNS_THEMES, buildVnsCells, filterVns, toVnsVars, type VnsFilter, type VnsKind, type VnsRow, type VnsSide } from "./vns-core";
import { parseDate } from "./vns-text";
import { loadVnsFavs, measureText, saveVnsFavs, vnsIndex, vnsTemplate } from "./vns-data";

const STEP = 12;
/** Số mẫu lấy ngẫu nhiên cho một lần dàn cả album */
const AUTO_POOL = 40;
const EMPTY: VnsFilter = { q: "", topic: "", count: "", kind: "all", fav: false };
// Nhớ bộ lọc và trang đang chọn khi người dùng qua lại giữa các thẻ.
let keptFilter = EMPTY;
let keptSide: VnsSide = "left";

export default function TemplatePanel({ ed }: { ed: AlbumDesignEditor }) {
  const { lib, single, halves, aspect, vars, setVars, tplBusy, applyTemplate, autoTemplates } = ed;
  const [rows, setRows] = useState<VnsRow[] | null>(null);
  const [err, setErr] = useState("");
  const [tries, setTries] = useState(0);
  const [f, setF] = useState(keptFilter);
  const [side, setSide] = useState(keptSide);
  const [limit, setLimit] = useState(STEP);
  const [favs, setFavs] = useState(loadVnsFavs);
  const [hint, setHint] = useState("");
  const end = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let live = true;
    vnsIndex().then((r) => { if (live) setRows(r); }, (e: Error) => { if (live) setErr(e.message); });
    return () => { live = false; };
  }, [tries]);

  const change = (p: Partial<VnsFilter>) => { const n = { ...f, ...p }; keptFilter = n; setF(n); setLimit(STEP); setHint(""); };
  const favSet = useMemo(() => new Set(favs), [favs]);
  const list = useMemo(() => filterVns(rows ?? [], f, favSet), [rows, f, favSet]);
  const counts = useMemo(() => [...new Set((rows ?? []).map((r) => r[4]))].sort((a, b) => a - b), [rows]);
  const more = list.length > limit;
  // Cuộn gần hết thì tự nạp thêm.
  useEffect(() => {
    const el = end.current;
    if (!el || !more) return;
    const io = new IntersectionObserver((e) => { if (e.some((x) => x.isIntersecting)) setLimit((l) => l + STEP); }, { rootMargin: "300px" });
    io.observe(el);
    return () => io.disconnect();
  }, [more, limit]);

  const toggleFav = (id: string) => { const n = favSet.has(id) ? favs.filter((x) => x !== id) : [...favs, id]; setFavs(n); saveVnsFavs(n); };
  const auto = () => {
    // Không trộn mẫu kỷ yếu vào album cưới: phải chọn chủ đề, tìm hoặc lọc mẫu đã thích trước.
    if (!f.topic && !f.q.trim() && !f.fav) { setHint("Chọn chủ đề mẫu trước (ví dụ Album cưới), rồi bấm lại."); return; }
    void autoTemplates(sample(list, AUTO_POOL));
  };

  if (err) {
    return (
      <div className="flex flex-col items-center gap-3">
        <Empty compact icon={Wand2} title="Chưa mở được bộ mẫu" hint={err} />
        <button type="button" onClick={() => { setErr(""); setTries((n) => n + 1); }} className={btn("secondary", "sm")}>Thử lại</button>
      </div>
    );
  }
  if (!rows) return <p className="flex items-center gap-2 text-[13px]" style={{ color: "var(--tx3)" }}><Loader2 size={15} className="animate-spin" /> Đang mở bộ mẫu…</p>;

  const filtering = !!(f.q || f.topic || f.count || f.kind !== "all" || f.fav);
  return (
    <div className="flex flex-col gap-3">
      {!halves ? null : <div>
        <Segmented<VnsSide>
          size="sm"
          label="Đặt mẫu vào trang"
          value={side}
          onChange={(v) => { keptSide = v; setSide(v); }}
          options={[{ value: "left", label: single ? "Nửa trái" : "Trang trái" }, { value: "right", label: single ? "Nửa phải" : "Trang phải" }]}
        />
      </div>}
      <SearchInput value={f.q} onChange={(q) => change({ q })} placeholder="Tìm: cổng cưới, kỷ yếu…" />
      <select value={f.topic} onChange={(e) => change({ topic: e.target.value })} className={inputCls} aria-label="Chủ đề mẫu">
        <option value="">Mọi chủ đề</option>
        <optgroup label="Thể loại">{VNS_CATS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</optgroup>
        <optgroup label="Phong cách">{VNS_THEMES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</optgroup>
      </select>
      <div className="grid grid-cols-2 gap-2">
        <select value={f.count} onChange={(e) => change({ count: e.target.value })} className={inputCls} aria-label="Số ảnh của mẫu">
          <option value="">Mọi số ảnh</option>
          {counts.map((n) => <option key={n} value={n}>{n} ảnh</option>)}
        </select>
        <select value={f.kind} onChange={(e) => change({ kind: e.target.value as VnsKind })} className={inputCls} aria-label="Kiểu bố cục">
          <option value="all">Mọi bố cục</option>
          <option value="text">Có chữ</option>
          <option value="photo">Chỉ có ảnh</option>
          <option value="bleed">Ảnh sát mép</option>
          <option value="margin">Có viền</option>
        </select>
      </div>

      <VarsForm vars={vars} onSave={setVars} />

      <button type="button" onClick={auto} disabled={tplBusy || !lib.length || !list.length} className={btn("soft")} title={lib.length ? undefined : "Thêm ảnh ở thẻ Ảnh trước"}>
        {tplBusy ? <Loader2 size={16} className="animate-spin" /> : <Wand2 size={16} />} Dàn ảnh chưa dùng theo mẫu
      </button>
      {hint || !lib.length ? <p role="status" className="text-[12px]" style={{ color: hint ? "var(--am)" : "var(--tx3)" }}>{hint || "Thêm ảnh ở thẻ Ảnh để xem thử mẫu bằng ảnh thật."}</p> : null}

      <div className="flex items-center gap-2 text-[12.5px]">
        <span role="status" className="flex-1" style={{ color: "var(--tx3)" }}>{list.length.toLocaleString("vi-VN")} mẫu</span>
        {filtering ? <button type="button" onClick={() => change(EMPTY)} className="font-semibold" style={{ color: "var(--ac)" }}>Bỏ lọc</button> : null}
        <button type="button" onClick={() => change({ fav: !f.fav })} aria-pressed={f.fav} className={btn(f.fav ? "soft" : "ghost", "sm")}>
          <Heart size={13} fill={f.fav ? "currentColor" : "none"} /> Đã thích {favs.length || ""}
        </button>
      </div>

      {list.length ? (
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 lg:grid-cols-2">
          {list.slice(0, limit).map((r) => {
            const on = favSet.has(r[0]);
            return (
              <div key={r[0]} className="relative min-w-0">
                <button type="button" onClick={() => void applyTemplate(r, halves ? side : undefined)} disabled={tplBusy} className="block w-full text-left" aria-label={`Dùng mẫu ${r[1]}, ${r[4]} ảnh`} title={`${r[1]} — bấm để dùng cho ${!halves ? "hình này" : `${single ? "nửa" : "trang"} ${side === "left" ? "trái" : "phải"}`}`}>
                  <Preview row={r} lib={lib} vars={vars} ratio={halves ? aspect / 2 : aspect} />
                  <span className="mt-1 block truncate text-[12px] font-semibold">{r[1]}</span>
                  <span className="block truncate text-[11.5px]" style={{ color: "var(--tx3)" }}>{r[4]} ảnh · {VNS_NAMES.get(r[3]) ?? VNS_NAMES.get(r[2])}</span>
                </button>
                <button type="button" onClick={() => toggleFav(r[0])} aria-pressed={on} aria-label={on ? `Bỏ thích ${r[1]}` : `Thích ${r[1]}`} className="absolute right-1 top-1 flex h-7 w-7 items-center justify-center rounded-full" style={{ background: "var(--sf)", border: "1px solid var(--bd)", color: on ? "var(--rd)" : "var(--tx3)" }}>
                  <Heart size={13} fill={on ? "currentColor" : "none"} />
                </button>
              </div>
            );
          })}
        </div>
      ) : (
        <Empty compact icon={Heart} title="Không có mẫu khớp" hint={f.fav ? "Bấm trái tim trên mẫu ưng ý để lưu vào đây." : "Bỏ bớt lọc hoặc đổi từ khoá."} />
      )}
      {more ? <div ref={end} className="py-2 text-center text-[12px]" style={{ color: "var(--tx3)" }}>Đang nạp thêm…</div> : null}
    </div>
  );
}

/** Tên và ngày để điền vào chữ của mẫu; ghi khi rời ô nhập */
function VarsForm({ vars, onSave }: { vars: ADVars; onSave: (v: ADVars) => void }) {
  const [v, setV] = useState(vars);
  const save = () => { if (v.bride !== vars.bride || v.groom !== vars.groom || v.date !== vars.date) onSave(v); };
  const box = (k: keyof ADVars, label: string, placeholder: string, hint?: string, error?: string) => (
    <Field label={label} hint={hint} error={error}>
      <input value={v[k] ?? ""} onChange={(e) => setV({ ...v, [k]: e.target.value })} onBlur={save} onKeyDown={(e) => { if (e.key === "Enter") save(); }} placeholder={placeholder} className={inputCls} aria-label={label} />
    </Field>
  );
  return (
    <details className="rounded-[10px] px-3 py-2" style={{ background: "var(--sf2)" }}>
      <summary className="cursor-pointer text-[12.5px] font-semibold">Tên và ngày in trên mẫu</summary>
      <div className="mt-2 flex flex-col gap-2 pb-1">
        {box("bride", "Cô dâu", "Bảo Hân")}
        {box("groom", "Chú rể", "Hoàng Phú")}
        {/* Gợi ý và báo lỗi cùng một dòng: hiện / ẩn lúc rời ô sẽ xê dịch nút bên dưới, làm trượt cú bấm */}
        {box("date", "Ngày cưới", "12/10/2026", "Gõ dạng 12/10/2026.", vars.date?.trim() && !parseDate(vars.date) ? "Chưa đúng, gõ dạng 12/10/2026." : undefined)}
      </div>
    </details>
  );
}

function sample(list: VnsRow[], n: number): VnsRow[] {
  const a = [...list];
  for (let i = 0; i < Math.min(n, a.length); i++) { const j = i + Math.floor(Math.random() * (a.length - i)); [a[i], a[j]] = [a[j], a[i]]; }
  return a.slice(0, n);
}

/** Hình mẫu vẽ thật bằng bộ vẽ trang, đúng khổ album; chỉ dựng khi cuộn tới */
const Preview = memo(function Preview({ row, lib, vars, ratio }: { row: VnsRow; lib: Lib[]; vars: ADVars; ratio: number }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [w, setW] = useState(0);
  const [s, setS] = useState<Spread | null>(null);
  const [bad, setBad] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let ro: ResizeObserver | null = null;
    const io = new IntersectionObserver((e) => {
      if (!e.some((x) => x.isIntersecting)) return;
      io.disconnect();
      ro = new ResizeObserver(() => { if (el.clientWidth) setW(el.clientWidth); });
      ro.observe(el);
    }, { rootMargin: "300px" });
    io.observe(el);
    return () => { io.disconnect(); ro?.disconnect(); };
  }, []);
  const seen = w > 0;
  useEffect(() => {
    if (!seen) return;
    let live = true;
    vnsTemplate(row).then((t) => {
      if (!live) return;
      const shots = lib.length ? t.slots.map((_, i) => lib[i % lib.length]).map((p) => ({ thumb: p.thumb, full: p.full, r: p.w && p.h ? p.w / p.h : 0 })) : [];
      setS({ id: 0, layout: "mau", cells: buildVnsCells(row[0], t, ratio, undefined, shots, measureText, toVnsVars(vars)) });
    }, () => { if (live) setBad(true); });
    return () => { live = false; };
  }, [row, lib, vars, ratio, seen]);
  return (
    <span ref={ref} className="block w-full overflow-hidden rounded-[6px]" style={{ aspectRatio: `${ratio}`, background: "var(--sf2)" }}>
      {s && seen ? <SpreadView s={s} w={w} h={w / ratio} page="#ffffff" ink="#1a1a1a" single /> : bad ? <span className="flex h-full items-center justify-center text-[11.5px]" style={{ color: "var(--tx3)" }}>Không tải được</span> : null}
    </span>
  );
});
