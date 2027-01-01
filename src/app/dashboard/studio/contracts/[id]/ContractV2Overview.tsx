"use client";

import Link from "next/link";
import {
  AlertCircle,
  Ban,
  CalendarClock,
  CalendarX,
  Check,
  CheckCircle2,
  Clock,
  FileText,
  ListTodo,
  Lock,
  MessageSquareWarning,
  PackageCheck,
  PenLine,
  Pencil,
  Send,
  Trash2,
  UserPlus,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import { Callout, GroupLabel, InfoList, Section, btn, inputCls, toneBg, toneFg, type Tone } from "@/components/v2/kit";
import { SHOOT_TYPE_LABEL, vnd } from "@/lib/types";
import { daysFromToday, fmtDate, fmtDateLunar } from "@/lib/date";
import { kindHasPhotoWork } from "@/lib/contract-kind";
import { dueInfo } from "@/lib/delivery-due";
import { LEAD_SOURCE_LABEL } from "@/lib/lead-source";
import { INTERNAL_NOTE_MISSING, useInternalNote } from "./InternalNoteCard";
import { RailCrew, RailShoot } from "./ContractV2Summary";
import type { V2Ctx } from "./ContractV2Shared";

/* ═══════════════════════════════════════════════════════════════════════════
   Tab TỔNG QUAN (giao diện mới): trái là việc cần làm + thông tin hợp đồng dạng
   đọc (chỉ hiện mục ĐÃ có), phải là buổi sắp tới, ê-kíp, ghi chú nội bộ.
   ═══════════════════════════════════════════════════════════════════════════ */

type Todo = {
  key: string;
  tone: Tone;
  icon: LucideIcon;
  title: React.ReactNode;
  sub?: React.ReactNode;
  action?: { label: string; run: () => void };
};

export default function ContractV2Overview({ ctx }: { ctx: V2Ctx }) {
  const { ed } = ctx;
  const { f, reqMissing } = ed;
  const { contract, sameDayContracts, services, staffList, canAssign, branches } = ed.props;
  const live = f.status !== "cancelled";

  /* ── Việc cần làm: suy ra từ dữ liệu, mỗi việc một nút đi thẳng tới chỗ làm ── */
  const todos: Todo[] = [];
  const missing = [
    reqMissing.title && "tên hợp đồng",
    reqMissing.code && "mã hợp đồng",
    reqMissing.client_name && "tên khách",
    reqMissing.client_phone && "SĐT khách (đủ 10 số)",
  ].filter(Boolean) as string[];
  if (missing.length)
    todos.push({
      key: "req",
      tone: "red",
      icon: AlertCircle,
      title: "Thiếu thông tin bắt buộc",
      sub: `Cần bổ sung ${missing.join(", ")}.`,
      action: { label: "Bổ sung", run: ctx.openInfo },
    });
  if (live && !f.event_date)
    todos.push({
      key: "date",
      tone: "amber",
      icon: CalendarX,
      title: "Chưa có ngày chụp",
      sub: "Đặt ngày để lên lịch thợ và Google Lịch.",
      action: { label: "Đặt ngày", run: ctx.openInfo },
    });
  if (ed.openRequests.length)
    todos.push({
      key: "editreq",
      tone: "amber",
      icon: MessageSquareWarning,
      title: `Khách yêu cầu chỉnh sửa (${ed.openRequests.length})`,
      sub: `“${ed.openRequests[0].message}”`,
      action: { label: "Xem", run: () => ctx.go("send", "v2-requests") },
    });
  // Nhiều đợt quá hạn gộp MỘT dòng: số tiền là tổng, bấm tới tab Thanh toán.
  const od = live ? ed.plan.filter((p) => !p.paid && p.due_date && p.due_date < ed.todayStr) : [];
  if (od.length === 1)
    todos.push({
      key: "od",
      tone: "red",
      icon: Wallet,
      title: `${od[0].label} quá hạn ${-(daysFromToday(od[0].due_date) ?? 0)} ngày`,
      sub: `${vnd(od[0].amount)} · hạn ${fmtDate(od[0].due_date)}`,
      action: { label: "Ghi thu", run: () => ctx.openCollect(od[0].id) },
    });
  else if (od.length)
    todos.push({
      key: "od",
      tone: "red",
      icon: Wallet,
      title: `${od.length} đợt quá hạn · ${vnd(od.reduce((s, p) => s + p.amount, 0))}`,
      sub: od.map((p) => p.label).join(", "),
      action: { label: "Xem các đợt", run: () => ctx.go("pay") },
    });
  // Đã ký mà chưa có đồng nào — kể cả khi đợt cọc chưa đặt hạn (khi đó mục
  // "quá hạn" ở trên không bắt được).
  const firstUnpaid = ed.plan.find((p) => !p.paid);
  if (live && contract.client_signed_at && ed.collected <= 0 && ed.balance > 0 && f.status !== "completed")
    todos.push({
      key: "nodeposit",
      tone: "amber",
      icon: Wallet,
      title: "Khách đã ký nhưng chưa nhận cọc",
      sub: firstUnpaid ? `${firstUnpaid.label} · ${vnd(firstUnpaid.amount)}${firstUnpaid.due_date ? ` · hạn ${fmtDate(firstUnpaid.due_date)}` : " · chưa đặt hạn"}` : `Còn ${vnd(ed.balance)}`,
      action: firstUnpaid ? { label: "Ghi thu", run: () => ctx.openCollect(firstUnpaid.id) } : { label: "Thanh toán", run: () => ctx.go("pay") },
    });
  // Hạn giao ảnh: trễ hoặc còn ≤ 7 ngày. "Chưa đặt hạn" chỉ nhắc khi đã chụp xong.
  const photoWork = kindHasPhotoWork(ed.kind);
  const due = photoWork ? dueInfo({ delivery_due: f.delivery_due, status: f.status, delivered: ed.deliveryDone }, ed.todayStr) : null;
  if (due && due.tone !== "gray")
    todos.push({
      key: "due",
      tone: due.tone,
      icon: PackageCheck,
      title: due.days < 0 ? `Trễ hạn giao ảnh ${-due.days} ngày` : due.days === 0 ? "Hôm nay là hạn giao ảnh" : `Còn ${due.days} ngày tới hạn giao ảnh`,
      sub: `Hẹn khách ${fmtDate(f.delivery_due)}. Giao ảnh, hoặc dời hạn nếu đã báo khách.`,
      action: { label: "Giao ảnh", run: () => ctx.go("album") },
    });
  if (photoWork && f.status === "post_production" && !f.delivery_due && !ed.deliveryDone)
    todos.push({
      key: "nodue",
      tone: "amber",
      icon: CalendarClock,
      title: "Chưa đặt hạn giao ảnh",
      sub: "Có hạn thì app nhắc trước 7 ngày và báo khi trễ.",
      action: { label: "Đặt hạn", run: () => ctx.go("album") },
    });
  // Đang chụp / hậu kỳ, đã có album chọn ảnh mà chưa mời khách chọn.
  const invitedAt = (contract as { select_invited_at?: string | null }).select_invited_at;
  if (live && (f.status === "in_progress" || f.status === "post_production") && f.selection_album_id && !invitedAt && !ed.deliveryDone)
    todos.push({
      key: "invite",
      tone: "blue",
      icon: Send,
      title: "Chưa gửi link chọn ảnh cho khách",
      sub: "Album chọn ảnh đã sẵn — gửi link để khách bắt đầu chọn.",
      action: { label: "Mở album", run: () => ctx.go("album") },
    });
  // Đã giao + đủ tiền mà chưa đóng hợp đồng → một nút hoàn thành.
  if (live && f.status !== "completed" && (ed.deliveryDone || !!f.gallery_album_id) && ed.balance <= 0 && ed.total > 0)
    todos.push({
      key: "finish",
      tone: "green",
      icon: CheckCircle2,
      title: "Đã giao ảnh và thu đủ tiền",
      sub: "Đánh dấu hoàn thành để đóng hợp đồng (và gửi lời mời đánh giá nếu bạn bật).",
      action: { label: "Hoàn thành", run: () => void ed.changeStatus("completed") },
    });
  if (live && f.status === "draft")
    todos.push({ key: "draft", tone: "blue", icon: Send, title: "Hợp đồng còn nháp, chưa gửi khách", action: { label: "Gửi khách", run: ctx.openSend } });
  if (live && f.status === "sent" && !contract.client_signed_at)
    todos.push({
      key: "csign",
      tone: "amber",
      icon: PenLine,
      title: "Khách chưa ký hợp đồng",
      sub: ed.clientViewedAt ? `Khách xem lần cuối ${ed.clientViewedAt}` : "Khách chưa mở link hợp đồng",
      action: { label: "Nhắc khách", run: ctx.openSend },
    });
  if (live && !ed.studioSigned)
    todos.push({
      key: "ssign",
      tone: "amber",
      icon: PenLine,
      title: "Studio chưa ký xác nhận (Bên A)",
      sub: "Chữ ký Bên A hiện trên bản PDF hợp đồng.",
      action: { label: "Ký ngay", run: () => ctx.go("send", "v2-sign") },
    });
  if (live && ed.activeCrew.length === 0 && f.status !== "completed")
    todos.push({ key: "crew", tone: "amber", icon: UserPlus, title: "Chưa phân công ai", action: { label: "Phân công", run: () => ctx.openCrew(null) } });
  const pending = ed.activeCrew.filter((c) => c.id && (c.status || "pending") === "pending");
  if (live && pending.length)
    todos.push({
      key: "pending",
      tone: "amber",
      icon: Clock,
      title: `${pending.length} người chưa nhận việc`,
      sub: pending.map((c) => c.name || c.phone).join(", "),
      action: { label: "Xem ê-kíp", run: () => ctx.go("crew") },
    });
  if (sameDayContracts.length)
    todos.push({
      key: "same",
      tone: "amber",
      icon: CalendarClock,
      title: `Trùng ngày ${f.event_date ? fmtDate(f.event_date) : ""} với ${sameDayContracts.length} hợp đồng khác`,
      sub: (
        <span className="flex flex-wrap gap-x-3 gap-y-1">
          {sameDayContracts.map((c) => (
            <Link key={c.id} href={`/dashboard/studio/contracts/${c.id}`} className="font-medium underline-offset-2 hover:underline" style={{ color: "var(--ac)" }}>
              {c.title}
              {c.client_name ? ` · ${c.client_name}` : ""}
            </Link>
          ))}
        </span>
      ),
      action: { label: "Kiểm tra ê-kíp", run: () => ctx.go("crew") },
    });
  const noAlbum = !!ed.albumMode && !f.selection_album_id && !f.gallery_album_id;
  if (f.status === "completed" && !ed.deliveryDone && kindHasPhotoWork(ed.kind) && noAlbum)
    todos.push({
      key: "deliver",
      tone: "blue",
      icon: PackageCheck,
      title: "Đã hoàn thành nhưng hợp đồng chưa có album",
      sub: "Dán link ảnh hoặc chọn thư mục để tạo album cho khách.",
      action: { label: "Thêm album", run: () => ctx.go("album") },
    });
  else if (f.status === "completed" && !ed.deliveryDone && kindHasPhotoWork(ed.kind) && ed.albumMode !== "manual")
    todos.push({
      key: "deliver",
      tone: "blue",
      icon: PackageCheck,
      title: "Đã hoàn thành nhưng album còn ở giai đoạn Chọn ảnh",
      sub: "Album tự chuyển sang Giao khách khi ảnh chỉnh sửa lên Drive.",
      action: { label: "Xem album", run: () => ctx.go("album") },
    });

  // Việc đỏ (trễ hạn, quá hạn thu, thiếu thông tin) lên đầu; cùng mức giữ thứ tự trên.
  const rank = (t: Todo) => (t.tone === "red" ? 0 : 1);
  todos.sort((a, b) => rank(a) - rank(b));

  /* ── Huỷ: số tiền đã hoàn / studio giữ ── */
  const refunds = ed.payments.filter((p) => p.kind === "refund");
  const refunded = -refunds.reduce((s, p) => s + p.amount, 0);
  const kept = Math.max(0, ed.payments.reduce((s, p) => s + p.amount, 0));

  const svcName = services.find((s) => s.id === f.service_id)?.name || SHOOT_TYPE_LABEL[f.shoot_type];
  const staff = staffList.find((s) => s.id === f.assigned_to);
  const branch = branches.find((b) => b.id === f.branch_id);

  return (
    <>
      {!live && (
        <Callout
          tone="red"
          icon={Ban}
          title={`Hợp đồng đã huỷ${contract.cancelled_at ? ` ngày ${fmtDate(contract.cancelled_at)}` : ""}`}
          action={
            <button
              type="button"
              className={btn("danger", "sm")}
              disabled={ed.busy === "delete"}
              onClick={() =>
                ctx.ask({
                  title: "Xoá hợp đồng này?",
                  desc: "Mọi hạng mục, nhân sự, thanh toán và yêu cầu của hợp đồng sẽ bị xoá theo. Không khôi phục được.",
                  confirm: "Xoá hợp đồng",
                  danger: true,
                  run: ed.deleteContractNow,
                })
              }
            >
              <Trash2 size={15} /> Xoá
            </button>
          }
        >
          {contract.cancel_reason && <p>Lý do: {contract.cancel_reason}</p>}
          {refunds.length > 0 && (
            <p>
              Đã hoàn khách {vnd(refunded)} · studio giữ {vnd(kept)}
            </p>
          )}
        </Callout>
      )}

      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_340px]">
      <div className="flex min-w-0 flex-col gap-5">
      <Section
        title="Việc cần làm"
        icon={ListTodo}
        actions={todos.length ? <span className="text-[12.5px]" style={{ color: "var(--tx3)" }}>{todos.length} việc</span> : undefined}
        flush
      >
        {todos.length === 0 ? (
          <div className="flex items-center gap-3 px-5 py-4 text-[13.5px]" style={{ color: "var(--tx2)" }}>
            <span className="flex h-8 w-8 flex-none items-center justify-center rounded-full" style={{ background: "var(--gnS)", color: "var(--gn)" }}>
              <CheckCircle2 size={17} />
            </span>
            Không có việc nào cần làm ngay.
          </div>
        ) : (
          <ul>
            {todos.map((t) => (
              <li key={t.key} className="flex items-start gap-3 px-4 py-3 sm:px-5" style={{ borderBottom: "1px solid var(--bd2)" }}>
                <span
                  className="mt-0.5 flex h-8 w-8 flex-none items-center justify-center rounded-full"
                  style={{ background: toneBg(t.tone), color: toneFg(t.tone) }}
                >
                  <t.icon size={16} />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-[14px] font-semibold leading-snug">{t.title}</p>
                  {t.sub && (
                    <div className="mt-0.5 text-[12.5px] leading-snug" style={{ color: "var(--tx3)" }}>
                      {t.sub}
                    </div>
                  )}
                </div>
                {t.action && (
                  <button type="button" onClick={t.action.run} className={btn("secondary", "sm", "flex-none")}>
                    {t.action.label}
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </Section>

      {ed.reschedules.length > 0 && (
        <Section title={`Đã dời lịch ${ed.reschedules.length} lần`} icon={CalendarClock} flush>
          <ul>
            {ed.reschedules.map((r) => (
              <li key={r.id} className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 px-4 py-3 text-[13.5px] sm:px-5" style={{ borderBottom: "1px solid var(--bd2)" }}>
                <span style={{ color: "var(--tx2)" }}>{r.old_date ? fmtDate(r.old_date) : "chưa có ngày"}</span>
                <span style={{ color: "var(--tx3)" }}>→</span>
                <b>{fmtDate(r.new_date)}</b>
                {r.reason && <span style={{ color: "var(--tx2)" }}>· {r.reason}</span>}
                {r.fee > 0 && <span style={{ color: "var(--tx2)" }}>· phí {vnd(r.fee)}</span>}
                <span className="ml-auto text-[12px]" style={{ color: "var(--tx3)" }}>
                  {fmtDate(r.created_at)}
                </span>
              </li>
            ))}
          </ul>
        </Section>
      )}

      <Section
        title="Thông tin hợp đồng"
        icon={FileText}
        actions={
          <button type="button" className={btn("secondary", "sm")} onClick={ctx.openInfo}>
            <Pencil size={14} /> Sửa
          </button>
        }
      >
        <div className="grid gap-x-10 gap-y-5 md:grid-cols-2">
          <div className="min-w-0">
            <GroupLabel>Khách hàng</GroupLabel>
            <InfoList
              items={[
                { label: "Họ tên", value: f.client_name || <span style={{ color: "var(--rd)" }}>Chưa có</span> },
                ...([
                  ["Cô dâu", f.bride_name, f.bride_phone, f.bride_address],
                  ["Chú rể", f.groom_name, f.groom_phone, f.groom_address],
                ] as const)
                  .filter(([, n, p, a]) => n.trim() || p.trim() || a.trim())
                  .map(([label, n, p, a]) => ({
                    label,
                    value: (
                      <>
                        {n || "—"}
                        {p ? <span className="tnum block" style={{ color: "var(--tx2)" }}>{p}</span> : null}
                        {a ? <span className="block text-[12.5px]" style={{ color: "var(--tx3)" }}>{a}</span> : null}
                      </>
                    ),
                  })),
                { label: "Điện thoại", value: f.client_phone || <span style={{ color: "var(--rd)" }}>Chưa có</span> },
                ...(f.client_email ? [{ label: "Email", value: <span className="break-all">{f.client_email}</span> }] : []),
                ...(f.client_messenger
                  ? [
                      {
                        label: "Messenger",
                        value: (
                          <a href={f.client_messenger.startsWith("http") ? f.client_messenger : `https://${f.client_messenger}`} target="_blank" rel="noreferrer" className="break-all" style={{ color: "var(--ac)" }}>
                            {f.client_messenger}
                          </a>
                        ),
                      },
                    ]
                  : []),
                ...(f.source ? [{ label: "Nguồn khách", value: LEAD_SOURCE_LABEL[f.source] ?? f.source }] : []),
              ]}
            />
          </div>
          <div className="min-w-0">
            <GroupLabel>Buổi chụp</GroupLabel>
            <InfoList
              items={[
                { label: "Dịch vụ", value: svcName },
                {
                  label: f.event_label.trim() || "Ngày",
                  value: f.event_date ? `${fmtDateLunar(f.event_date)}${f.event_time ? ` · ${f.event_time}` : ""}` : <span style={{ color: "var(--am)" }}>Chưa có</span>,
                },
                ...(f.event_note.trim() ? [{ label: "Ghi chú ngày", value: <span className="whitespace-pre-line">{f.event_note}</span> }] : []),
                ...ed.milestones.map((m) => ({
                  label: m.title || "Ngày phụ",
                  value: (
                    <>
                      {fmtDateLunar(m.event_date)}
                      {m.event_time ? ` · ${m.event_time}` : ""}
                      {m.note ? <span className="block whitespace-pre-line text-[12.5px]" style={{ color: "var(--tx3)" }}>{m.note}</span> : null}
                    </>
                  ),
                })),
                ...(f.location ? [{ label: "Địa điểm", value: f.location }] : []),
                ...(kindHasPhotoWork(ed.kind) && f.delivery_due ? [{ label: "Hạn giao ảnh", value: fmtDate(f.delivery_due) }] : []),
                ...(canAssign && staff ? [{ label: "Nhân viên phụ trách", value: staff.full_name || staff.email }] : []),
                ...(branch ? [{ label: "Chi nhánh", value: branch.name }] : []),
              ]}
            />
          </div>
        </div>
      </Section>

      </div>
      <div className="grid min-w-0 gap-5 sm:grid-cols-2 xl:grid-cols-1">
        <RailShoot ctx={ctx} />
        <RailCrew ctx={ctx} />
        <div className="sm:col-span-2 xl:col-span-1">
          <InternalNote contractId={contract.id} initial={contract.internal_note} />
        </div>
      </div>
      </div>
    </>
  );
}

/** Ghi chú nội bộ — cùng logic tự lưu với thẻ bản cũ (useInternalNote). */
function InternalNote({ contractId, initial }: { contractId: string; initial: string | null | undefined }) {
  const { value, setValue, state } = useInternalNote(contractId, initial);
  const bad = state === "missing" || state === "error";
  return (
    <Section title="Ghi chú nội bộ" icon={Lock} desc="Chỉ người trong studio thấy.">
      <textarea
        className={inputCls}
        rows={3}
        value={value}
        onChange={(e) => setValue(e.target.value)}
        placeholder="vd: khách quen, đã bớt 1tr; cô dâu ngại chụp cận mặt; nhớ mang thêm đèn"
        aria-label="Ghi chú nội bộ"
      />
      <p
        className="mt-2 flex items-center gap-1 text-[12px]"
        style={{ color: state === "saved" ? "var(--gn)" : bad ? "var(--rd)" : "var(--tx3)" }}
      >
        {state === "saving" ? (
          "Đang lưu…"
        ) : state === "saved" ? (
          <>
            <Check size={13} /> Đã lưu
          </>
        ) : state === "missing" ? (
          INTERNAL_NOTE_MISSING
        ) : state === "error" ? (
          "Không lưu được — thử lại sau."
        ) : (
          "Tự động lưu khi nhập"
        )}
      </p>
    </Section>
  );
}
