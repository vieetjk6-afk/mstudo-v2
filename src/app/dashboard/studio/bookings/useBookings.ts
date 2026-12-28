"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { REDEEM_ERROR_TEXT } from "@/lib/vouchers";
import { createClient } from "@/lib/supabase/client";
import { studioUrl } from "@/lib/hosts";
import { nextContractCode } from "@/lib/contract-code";
import { DEFAULT_TASKS_BY_KIND } from "@/lib/contract-kind";
import { fullClauseText } from "@/lib/contract-clauses";
import type { StudioBooking } from "@/lib/types";

/* ═══════════════════════════════════════════════════════════════════════════
   Phần LOGIC dùng chung của màn Đặt lịch khách (bản cũ BookingsView và bản mới
   BookingsV2): link đặt lịch, đổi trạng thái, xác nhận cọc, sửa, xoá, tạo hợp
   đồng từ yêu cầu, lọc theo trạng thái. Hai bản chỉ khác nhau ở cách vẽ.
   ═══════════════════════════════════════════════════════════════════════════ */

export type BookingStatus = "new" | "accepted" | "pending" | "declined" | "handled" | "archived";

export interface EditState {
  id: string;
  name: string;
  phone: string;
  service: string;
  preferred_date: string;
  note: string;
  facebook: string;
}

export type BookingsProps = {
  ownerId: string;
  token: string;
  tokenSaved?: boolean;
  initial: StudioBooking[];
  studioHost?: string | null;
  /** Nhân viên tạo hợp đồng → giao luôn cho chính họ (RLS chỉ cho họ ghi hợp đồng giao cho mình). */
  assignTo?: string | null;
};

/** Trạng thái sửa ban đầu của một yêu cầu. */
export const editStateOf = (b: StudioBooking): EditState => ({
  id: b.id,
  name: b.name,
  phone: b.phone,
  service: b.service ?? "",
  preferred_date: b.preferred_date ?? "",
  note: b.note ?? "",
  facebook: b.facebook ?? "",
});

export function useBookings({ ownerId, token, initial, studioHost = null, assignTo = null }: BookingsProps) {
  const router = useRouter();
  const supabase = createClient();
  const [list, setList] = useState<StudioBooking[]>(initial);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [bookingUrl, setBookingUrl] = useState(() => studioUrl(studioHost, `/book/${token}`));
  const [editState, setEditState] = useState<EditState | null>(null);
  const [editBusy, setEditBusy] = useState(false);
  const [filterStatus, setFilterStatus] = useState<string>("all");

  useEffect(() => {
    setBookingUrl(studioHost ? studioUrl(studioHost, `/book/${token}`) : `${window.location.origin}/book/${token}`);
  }, [token, studioHost]);

  async function updateStatus(id: string, status: BookingStatus) {
    setBusy(id);
    const { error } = await supabase.from("studio_bookings").update({ status }).eq("id", id);
    setBusy(null);
    // Lưu hỏng thì không đổi trên màn — kẻo studio tưởng đã nhận/từ chối khách.
    if (error) return alert("Chưa lưu được: " + error.message);
    setList((p) => p.map((b) => b.id === id ? { ...b, status } : b));
  }

  /** Studio đã đối chiếu sao kê và xác nhận nhận được cọc. */
  async function confirmDeposit(id: string) {
    setBusy(id);
    const { error } = await supabase.from("studio_bookings").update({ deposit_status: "confirmed" }).eq("id", id);
    setBusy(null);
    if (error) return alert("Chưa xác nhận được cọc: " + error.message);
    setList((p) => p.map((b) => (b.id === id ? { ...b, deposit_status: "confirmed" as const } : b)));
  }

  async function deleteBooking(id: string) {
    if (!confirm("Xoá yêu cầu này? Không thể khôi phục.")) return;
    const { error } = await supabase.from("studio_bookings").delete().eq("id", id);
    if (error) return alert("Chưa xoá được: " + error.message);
    setList((p) => p.filter((b) => b.id !== id));
  }

  async function saveEdit() {
    if (!editState) return;
    setEditBusy(true);
    const patch = {
      name: editState.name.trim(),
      phone: editState.phone.trim(),
      service: editState.service.trim() || null,
      preferred_date: editState.preferred_date || null,
      note: editState.note.trim() || null,
      facebook: editState.facebook.trim() || null,
    };
    const { error } = await supabase.from("studio_bookings").update(patch).eq("id", editState.id);
    setEditBusy(false);
    // Hỏng thì giữ ngăn sửa mở để không mất những gì đã gõ.
    if (error) return alert("Chưa lưu được: " + error.message);
    setList((p) => p.map((b) => b.id === editState.id ? { ...b, ...patch } : b));
    setEditState(null);
  }

  async function toContract(b: StudioBooking) {
    setBusy(b.id);
    const ct = (crypto.randomUUID?.() ?? Math.random().toString(36).slice(2) + Date.now().toString(36)).replace(/-/g, "");
    const code = await nextContractCode(supabase, ownerId);
    // Điều khoản: như màn tạo hợp đồng — ưu tiên điều khoản của DỊCH VỤ chứa gói
    // khách chọn (bảng giá riêng của dịch vụ có list_key = id dịch vụ), thiếu
    // mới dùng mẫu chung. Trước đây luôn dùng mẫu chung nên hợp đồng từ đặt lịch
    // lệch điều khoản với hợp đồng tạo tay cùng dịch vụ.
    const pkNames = (b.details?.packages?.length ? b.details.packages.map((x) => x.name) : b.package_name ? [b.package_name] : []).filter(Boolean);
    let svc: { id: string; clauses: string | null } | null = null;
    if (pkNames.length) {
      const { data: pl } = await supabase.from("studio_pricelist").select("list_key").eq("owner_id", ownerId).in("name", pkNames).limit(5);
      const keys = [...new Set(((pl ?? []) as { list_key: string | null }[]).map((x) => x.list_key).filter((k): k is string => !!k && /^[0-9a-f-]{36}$/i.test(k)))];
      if (keys.length) {
        const { data: sv } = await supabase.from("studio_services").select("id, clauses").eq("owner_id", ownerId).in("id", keys).limit(1).maybeSingle();
        svc = (sv as { id: string; clauses: string | null } | null) ?? null;
      }
    }
    const note = [b.note, svc?.clauses?.trim() || fullClauseText()].filter(Boolean).join("\n\n");
    const core = {
      owner_id: ownerId,
      code,
      title: b.service ? `${b.service} — ${b.name}` : `Hợp đồng — ${b.name}`,
      client_name: b.name,
      client_phone: b.phone,
      // Hợp đồng ở lại cơ sở của yêu cầu đặt lịch: doanh thu chi nhánh tính đúng,
      // và quản lý chi nhánh (RLS ghim theo branch_id) tạo được hợp đồng của mình.
      branch_id: b.branch_id ?? null,
      ...(assignTo ? { assigned_to: assignTo } : {}),
      client_messenger: b.facebook || null,
      event_date: b.preferred_date,
      ...(svc ? { service_id: svc.id, shoot_type: "other" } : {}),
      note,
      client_token: ct,
    };
    // Giữ lại chuỗi quy nguồn. Trước đây bấm "Tạo hợp đồng" là nguồn rơi mất:
    // yêu cầu đặt lịch biết khách từ Facebook hay Google, hợp đồng thì không,
    // nên biểu đồ doanh thu theo nguồn ở màn Thu chi luôn trống.
    //
    // Chưa chạy migration `nguon_khach.sql` thì `booking_id` chưa tồn tại và cả
    // câu insert bị từ chối — thà mất phần quy nguồn còn hơn không tạo được
    // hợp đồng.
    // Phần khách điền thêm (nhiều gói, ngày chính/phụ, cô dâu/chú rể) — xem
    // @/lib/booking-details. Cột của hai migration mới: thiếu cột nào thì bỏ
    // đúng nhóm đó rồi thử lại, không để hỏng cả việc tạo hợp đồng.
    const d = b.details ?? null;
    const coupleCols: Record<string, string | null> = {
      bride_phone: d?.bride?.phone || null,
      bride_address: d?.bride?.address || null,
      groom_phone: d?.groom?.phone || null,
      groom_address: d?.groom?.address || null,
    };
    const dayCols: Record<string, string | null> = {
      bride_name: d?.bride?.name || null,
      groom_name: d?.groom?.name || null,
      event_label: d?.event_label || null,
    };
    const insert = (row: Record<string, unknown>) => supabase.from("studio_contracts").insert(row).select("id").single();
    const attempts: Record<string, unknown>[] = [
      { ...core, ...dayCols, ...coupleCols, source: b.source ?? null, booking_id: b.id },
      { ...core, ...dayCols, source: b.source ?? null, booking_id: b.id },
      { ...core, source: b.source ?? null, booking_id: b.id },
      core,
    ];
    // Hợp đồng mới phải có chế độ album (để trống = hợp đồng cũ, máy chủ sẽ tự tạo
    // album). Chưa có cột album_mode thì lượt sau của cùng dòng bỏ nó ra.
    const albumMode = await fetch("/api/studio/album-mode-status", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => (j?.defaultMode === "desktop" ? "desktop" : "manual"))
      .catch(() => "manual");
    const rows = attempts.flatMap((row) => [{ ...row, album_mode: albumMode }, row]);
    let data: { id: string } | null = null;
    let error: { message: string } | null = null;
    for (const row of rows) {
      ({ data, error } = await insert(row));
      if (!error) break;
    }
    if (error || !data) { setBusy(null); alert("Không tạo được hợp đồng: " + (error?.message || "")); return; }
    // Khách chọn NHIỀU gói → mỗi gói một hạng mục. Yêu cầu cũ (không có
    // details) thì như trước: một dòng theo package_name.
    const pk = d?.packages?.length ? d.packages : b.package_name ? [{ name: b.package_name, price: b.package_price }] : [];
    if (pk.length) {
      const { error: itemsErr } = await supabase
        .from("contract_items")
        .insert(pk.map((p, position) => ({ contract_id: data!.id, name: p.name, qty: 1, unit_price: p.price || 0, position })));
      if (itemsErr) alert("Hợp đồng đã tạo nhưng chưa thêm được gói dịch vụ: " + itemsErr.message + ". Bạn thêm lại ở tab Hạng mục nhé.");
    }
    // Cọc giữ ngày khách ĐÃ chuyển và studio đã xác nhận → ghi thành lần thu
    // "Cọc" của hợp đồng. Trước đây bị bỏ quên: hợp đồng báo khách còn nợ đủ
    // 100%, studio phải nhập tay lại (dễ ghi trùng với đối soát ngân hàng).
    if (b.deposit_status === "confirmed" && (b.deposit_amount ?? 0) > 0) {
      const { data: payRow, error: payErr } = await supabase.from("contract_payments").insert({
        contract_id: data.id,
        amount: b.deposit_amount,
        kind: "deposit",
        method: "transfer",
        paid_at: (b.deposit_paid_at || new Date().toISOString()).slice(0, 10),
        note: `Cọc giữ ngày khi đặt lịch${b.deposit_code ? ` · mã ${b.deposit_code}` : ""}`,
        ...(b.deposit_proof_url ? { proof_url: b.deposit_proof_url } : {}),
      }).select("id").single();
      // Kế hoạch thanh toán: đợt cọc (đã thu, nối với lần thu vừa ghi) + phần còn lại.
      const pkTotal = pk.reduce((sum, x) => sum + (Number(x.price) || 0), 0);
      if (!payErr && payRow) {
        const dep = b.deposit_amount ?? 0;
        await supabase.from("contract_payment_plan").insert([
          { contract_id: data.id, label: "Cọc giữ lịch", amount: dep, position: 0, paid: true, paid_at: new Date().toISOString(), payment_id: (payRow as { id: string }).id },
          // Có voucher thì tổng còn đổi sau khi áp → chưa tạo đợt còn lại.
          ...(!b.voucher_code && pkTotal - dep > 0 ? [{ contract_id: data.id, label: "Thanh toán khi giao sản phẩm", amount: pkTotal - dep, position: 1 }] : []),
        ]);
      }
      if (payErr) alert(`Chưa ghi được khoản cọc ${b.deposit_amount?.toLocaleString("vi-VN")}đ vào hợp đồng: ${payErr.message}. Bạn ghi tay ở tab Thanh toán nhé.`);
    } else if (b.deposit_status === "paid" && (b.deposit_amount ?? 0) > 0) {
      alert(`Khách báo đã chuyển cọc ${b.deposit_amount?.toLocaleString("vi-VN")}đ nhưng bạn chưa xác nhận. Kiểm tra tài khoản rồi ghi khoản cọc ở tab Thanh toán của hợp đồng.`);
    }
    // Ngày phụ → mốc lịch của hợp đồng (hiện trên Lịch, lịch thợ, cổng khách).
    if (d?.extra_days?.length) {
      const { data: evs } = await supabase
        .from("studio_events")
        .insert(
          d.extra_days.map((x) => ({
            owner_id: ownerId,
            contract_id: data!.id,
            title: x.label || "Ngày phụ",
            event_date: x.date,
            remind: true,
          }))
        )
        .select("id");
      for (const ev of (evs ?? []) as { id: string }[]) {
        fetch("/api/gcal/sync", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ kind: "event", id: ev.id, action: "upsert" }),
        }).catch(() => {});
      }
    }
    // Khách đặt lịch kèm voucher ưu đãi → áp luôn vào hợp đồng vừa tạo (dòng
    // giảm giá, máy chủ tự tính % theo gói). Hỏng thì chỉ báo: hợp đồng đã có,
    // studio áp tay ở tab Thanh toán được.
    if (b.voucher_code) {
      const r = await fetch("/api/studio/vouchers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        // bookingId: máy chủ đã kiểm SĐT mở khoá voucher lúc khách gửi yêu cầu.
        body: JSON.stringify({ action: "redeem", code: b.voucher_code, contractId: data.id, bookingId: b.id }),
      }).then((x) => x.json()).catch(() => null);
      if (!r?.ok) {
        alert(
          `Chưa áp được voucher ${b.voucher_code}: ${REDEEM_ERROR_TEXT[r?.error as keyof typeof REDEEM_ERROR_TEXT] ?? (r?.error === "nothing_to_discount" ? "hợp đồng chưa có giá để trừ" : r?.error || "lỗi mạng")}. Bạn áp lại ở tab Thanh toán của hợp đồng nhé.`
        );
      }
    }
    // Yêu cầu đặt lịch chỉ có dịch vụ dạng CHỮ TỰ DO ("makeup cô dâu", "chụp
    // kỷ yếu"…), không phải gói dịch vụ có mã, nên không suy ra nhóm được. Hợp
    // đồng tạo ra nhận shoot_type mặc định của database là 'photo' → nhóm chụp;
    // gieo đúng danh sách của nhóm đó. Studio đổi gói dịch vụ thì sửa lại
    // checklist trong hợp đồng.
    await supabase
      .from("contract_tasks")
      .insert(DEFAULT_TASKS_BY_KIND.shoot.map((label, position) => ({ contract_id: data.id, label, position })));
    await supabase.from("studio_bookings").update({ status: "handled" }).eq("id", b.id);
    router.push(`/dashboard/studio/contracts/${data.id}`);
  }

  // "Tất cả" bỏ qua mục đã lưu trữ (xem riêng ở tab "Lưu trữ").
  const filtered = filterStatus === "all"
    ? list.filter((b) => b.status !== "archived")
    : list.filter((b) => b.status === filterStatus);

  const counts = list.reduce<Record<string, number>>((acc, b) => {
    acc[b.status] = (acc[b.status] ?? 0) + 1;
    return acc;
  }, {});

  function copyLink() {
    navigator.clipboard?.writeText(bookingUrl);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }

  return {
    list, copied, copyLink, busy, bookingUrl, editState, setEditState, editBusy, filterStatus, setFilterStatus,
    updateStatus, confirmDeposit, deleteBooking, saveEdit, toContract, filtered, counts,
  };
}
