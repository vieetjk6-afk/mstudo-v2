/* ═══════════════════════════════════════════════════════════════════════════
   CÒN MÓN HAY KHÔNG — tính THEO NGÀY.

   Một món nằm trong đơn chưa trả không có nghĩa là hết: váy thuê 10–12/1 vẫn
   cho đơn 20–22/1 thuê được. Món chỉ kín khi các khoảng ngày giữ đồ CHỒNG
   nhau và cộng lại hết số lượng trong kho. Ngày trả tính là còn giữ: đơn khác
   nhận từ hôm sau.

   Thuần, không phụ thuộc gì — kiểm thử ở desktop/test/rental-availability.mjs.
   ═══════════════════════════════════════════════════════════════════════════ */

const MIN = "0000-00-00";
const MAX = "9999-99-99";

/** Khoảng ngày giữ đồ, tính cả hai đầu ("YYYY-MM-DD"). */
export type DateSpan = { from: string; to: string };

type HoldOrder = {
  status: string;
  pickup_date: string | null;
  return_date: string | null;
  items: { item_id: string | null; qty: number }[];
};

/** Khoảng ngày của đơn ĐANG TẠO. Đầu nào chưa chọn thì coi như không giới hạn. */
export function requestSpan(pickup: string, ret: string): DateSpan {
  return { from: pickup || MIN, to: ret || MAX };
}

/** Khoảng ngày một đơn đã có giữ đồ; null = không giữ gì (đã trả / đã huỷ). */
export function holdSpan(o: HoldOrder, today: string): DateSpan | null {
  if (o.status === "returned" || o.status === "canceled") return null;
  if (o.status === "booked") {
    if (!o.pickup_date && !o.return_date) return { from: MIN, to: MAX };
    // Đặt trước mà chưa hẹn trả: chỉ chắc ngày nhận. Giữ tới vô hạn thì món
    // kẹt mãi (đơn không sửa được ngày) — màn tạo đơn cảnh báo, xem uncertainHold().
    const to = o.return_date ?? o.pickup_date!;
    return { from: o.pickup_date ?? MIN, to: to < today ? today : to };
  }
  // Đồ đang ở chỗ khách: giữ từ hôm nay (hoặc sớm hơn), quá hẹn mà chưa trả
  // thì ít nhất vẫn kẹt hết hôm nay.
  const from = o.pickup_date && o.pickup_date < today ? o.pickup_date : today;
  const to = o.return_date ?? MAX;
  return { from, to: to < today ? today : to };
}

/** Số món bận NHIỀU NHẤT vào cùng một ngày trong khoảng `span`, theo item_id. */
export function unitsBusy(orders: HoldOrder[], span: DateSpan, today: string): Map<string, number> {
  const holds = new Map<string, { from: string; to: string; qty: number }[]>();
  for (const o of orders) {
    const h = holdSpan(o, today);
    if (!h || h.from > span.to || h.to < span.from) continue;
    for (const l of o.items) {
      if (!l.item_id) continue;
      const arr = holds.get(l.item_id) ?? [];
      arr.push({ ...h, qty: l.qty || 0 });
      holds.set(l.item_id, arr);
    }
  }
  const out = new Map<string, number>();
  for (const [id, list] of holds) {
    let peak = 0;
    // Số món bận chỉ tăng ở ngày bắt đầu một đơn → chỉ cần xét các ngày đó.
    for (const a of list) {
      const day = a.from > span.from ? a.from : span.from;
      peak = Math.max(peak, list.reduce((s, b) => s + (b.from <= day && day <= b.to ? b.qty : 0), 0));
    }
    out.set(id, peak);
  }
  return out;
}

/**
 * Đơn trước `span` không chắc trả kịp: đặt trước mà chưa hẹn ngày trả, hoặc
 * khách đang giữ đồ quá hẹn. Không chặn cho thuê, chỉ để màn tạo đơn nhắc.
 */
export function uncertainHold<O extends HoldOrder>(orders: O[], itemId: string, span: DateSpan, today: string): O | null {
  return (
    orders.find((o) => {
      const h = holdSpan(o, today);
      if (!h || h.to >= span.from || !o.items.some((l) => l.item_id === itemId)) return false;
      return !o.return_date || o.return_date < today;
    }) ?? null
  );
}
