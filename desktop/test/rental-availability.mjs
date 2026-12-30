/* Kiểm thử còn/hết trang phục theo NGÀY (src/lib/rental-availability.ts).
 * Sai chiều này: món đã có đơn không cho thuê ngày khác được (lỗi từng gặp).
 * Sai chiều kia: hai khách cùng giữ một chiếc váy trong một ngày. */
import { uncertainHold, requestSpan, unitsBusy } from "../../src/lib/rental-availability.ts";

let fail = 0;
const check = (name, got, want) => {
  if (JSON.stringify(got) !== JSON.stringify(want)) {
    fail++;
    console.log(`✗ ${name}\n    got:  ${JSON.stringify(got)}\n    want: ${JSON.stringify(want)}`);
  } else console.log(`✓ ${name}`);
};
const TODAY = "2027-01-05";
const don = (pickup_date, return_date, status = "booked", qty = 1) => ({ status, pickup_date, return_date, items: [{ item_id: "v", qty }] });
const busy = (orders, a, b) => unitsBusy(orders, requestSpan(a, b), TODAY).get("v") ?? 0;

const o = [don("2027-01-10", "2027-01-12")];
check("khác ngày, sau", busy(o, "2027-01-13", "2027-01-15"), 0);
check("khác ngày, trước", busy(o, "2027-01-07", "2027-01-09"), 0);
check("chồng ngày", busy(o, "2027-01-11", "2027-01-15"), 1);
check("nhận đúng ngày trả = còn bận", busy(o, "2027-01-12", "2027-01-15"), 1);
check("đơn mới bao trùm", busy(o, "2027-01-01", "2027-01-31"), 1);
check("chưa chọn ngày = tính mọi đơn", busy(o, "", ""), 1);
check("chỉ chọn ngày nhận trước đơn cũ", busy(o, "2027-01-07", ""), 1);
check("đã trả / đã huỷ không giữ", busy([don("2027-01-10", "2027-01-12", "returned"), don("2027-01-10", "2027-01-12", "canceled")], "2027-01-10", "2027-01-12"), 0);

const hai = [don("2027-01-10", "2027-01-12"), don("2027-01-14", "2027-01-16")];
check("hai đơn rời nhau chỉ bận 1", busy(hai, "2027-01-10", "2027-01-16"), 1);
check("hai đơn chồng nhau bận 2", busy([...hai, don("2027-01-12", "2027-01-13")], "2027-01-09", "2027-01-20"), 2);

const tre = [don("2026-12-28", "2027-01-02", "picked_up")];
check("quá hẹn chưa trả: hôm nay còn bận", busy(tre, TODAY, "2027-01-06"), 1);
check("quá hẹn chưa trả: tuần sau thuê được", busy(tre, "2027-01-12", "2027-01-13"), 0);
check("khách đang giữ, không hẹn trả", busy([don("2027-01-04", null, "picked_up")], "2027-03-01", "2027-03-02"), 1);
check("đơn không ngày nào", busy([don(null, null)], "2027-03-01", "2027-03-02"), 1);

const ho = [don("2027-01-10", null)];
check("đặt trước không hẹn trả: đúng ngày nhận", busy(ho, "2027-01-10", "2027-01-11"), 1);
check("đặt trước không hẹn trả: ngày khác thuê được", busy(ho, "2027-01-11", "2027-01-12"), 0);
check("…nhưng có cảnh báo", !!uncertainHold(ho, "v", requestSpan("2027-01-11", "2027-01-12"), TODAY), true);
check("đơn mới trước đó thì không cảnh báo", !!uncertainHold(ho, "v", requestSpan("2027-01-07", "2027-01-08"), TODAY), false);
check("quá hẹn chưa trả thì cảnh báo", !!uncertainHold(tre, "v", requestSpan("2027-01-12", "2027-01-13"), TODAY), true);
check("đơn có hẹn trả đúng hạn thì không cảnh báo", !!uncertainHold(o, "v", requestSpan("2027-01-20", "2027-01-21"), TODAY), false);

if (fail) { console.log(`\n${fail} hỏng`); process.exit(1); }
