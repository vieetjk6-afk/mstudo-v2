"use client";

import { CalendarDays, ChevronDown, MapPin, UserPlus, Users, Wallet } from "lucide-react";
import { Badge, type Tone } from "@/components/v2/kit";
import { CREW_STATUS_LABEL, vnd, type CrewStatus } from "@/lib/types";
import { todayVN } from "@/lib/date";
import { crewRoleLabel } from "@/lib/crew-roles";
import { CREW_TONE, CrewFaces, DateTile, initialsOf, nextSession, relDay, sessionWhen, sessionsOf, toneText, type V2Ctx } from "./ContractV2Shared";

/* ═══════════════════════════════════════════════════════════════════════════
   Hai thẻ tóm tắt của tab Tổng quan — buổi sắp tới, ê-kíp — và khối lợi nhuận
   dự kiến của tab Thanh toán. Tiền đã thu / còn lại nằm ở thẻ đầu trang.
   ═══════════════════════════════════════════════════════════════════════════ */

function RailHead({ icon: Icon, title, action }: { icon: typeof Wallet; title: string; action?: React.ReactNode }) {
  return (
    <div className="mb-3 flex items-center gap-2">
      <Icon size={16} style={{ color: "var(--tx3)" }} />
      <p className="flex-1 text-[13.5px] font-semibold">{title}</p>
      {action}
    </div>
  );
}

const linkBtn = "text-[12.5px] font-semibold";

/* ── Lợi nhuận dự kiến (chân khối Chi phí ở tab Thanh toán) ── */
export function ProfitLine({ ctx }: { ctx: V2Ctx }) {
  const { ed } = ctx;
  const tone: Tone = ed.total <= 0 ? "gray" : ed.marginPct < 45 ? "red" : ed.marginPct < 60 ? "amber" : "green";
  return (
    <details className="group px-4 py-3.5 sm:px-5" style={{ borderTop: "1px solid var(--bd2)", background: "var(--sf2)" }}>
      <summary className="flex cursor-pointer list-none items-center gap-2 text-[13.5px]">
        <span className="font-semibold">Lợi nhuận dự kiến</span>
        <span className="ml-auto flex items-center gap-2">
          <Badge tone={tone}>{ed.marginPct}%</Badge>
          <b className="v2-num text-[16px]" style={{ color: toneText(tone) }}>
            {vnd(ed.profit)}
          </b>
        </span>
        <ChevronDown size={15} className="flex-none transition-transform group-open:rotate-180" style={{ color: "var(--tx3)" }} />
      </summary>
      <dl className="mt-2 flex flex-col gap-1 text-[12.5px]">
        <MoneyLine label="Giá trị hợp đồng" value={vnd(ed.total)} />
        <MoneyLine label="Tiền công nhân sự" value={`− ${vnd(ed.payroll)}`} />
        <MoneyLine label="· đã trả" value={vnd(ed.paidPayroll)} muted />
        <MoneyLine label="Chi phí sản phẩm" value={`− ${vnd(ed.productCost)}`} />
        <MoneyLine label="Chi phí khác" value={`− ${vnd(ed.expenseTotal)}`} />
      </dl>
    </details>
  );
}

function MoneyLine({ label, value, muted = false }: { label: string; value: string; muted?: boolean }) {
  return (
    <div className="flex justify-between gap-2" style={{ color: muted ? "var(--tx3)" : "var(--tx2)" }}>
      <dt>{label}</dt>
      <dd className="v2-num font-medium" style={{ color: muted ? "var(--tx3)" : "var(--tx)" }}>
        {value}
      </dd>
    </div>
  );
}

/* ── Buổi sắp tới ── */
export function RailShoot({ ctx }: { ctx: V2Ctx }) {
  const { ed } = ctx;
  const sessions = sessionsOf(ed);
  const today = todayVN();
  const up = nextSession(sessions, today);
  const later = sessions.filter((s) => s.date && s.date >= today).length;
  const shown = up ?? sessions[0];
  const rel = relDay(shown.date);
  const live = shown.crew.filter((c) => (c.row.status || "pending") !== "declined").map((c) => c.row);
  return (
    <section className="v2-card v2-card-pad">
      <RailHead
        icon={CalendarDays}
        title={up ? "Buổi sắp tới" : "Lịch chụp"}
        action={
          <button type="button" className={linkBtn} style={{ color: "var(--ac)" }} onClick={() => ctx.go("crew")}>
            {sessions.length > 1 ? `Cả ${sessions.length} buổi` : "Xem lịch"}
          </button>
        }
      />
      {shown.date ? (
        <div className="flex gap-3">
          <DateTile iso={shown.date} muted={!up} size={50} />
          <div className="min-w-0 flex-1">
            <p className="truncate text-[14px] font-semibold">{shown.title}</p>
            <p className="mt-0.5 text-[12.5px]" style={{ color: "var(--tx2)" }}>
              {sessionWhen(shown)}
            </p>
            {rel && (
              <p className="text-[12.5px] font-medium" style={{ color: up ? toneText(rel.tone) : "var(--tx3)" }}>
                {up ? rel.text : `Đã qua · ${rel.text}`}
              </p>
            )}
          </div>
        </div>
      ) : (
        <p className="text-[13px]" style={{ color: "var(--am)" }}>
          Chưa có ngày chụp.{" "}
          <button type="button" className="font-semibold underline underline-offset-2" onClick={ctx.openInfo}>
            Đặt ngày
          </button>
        </p>
      )}
      {ed.f.location && shown.main && (
        <p className="mt-2.5 flex gap-1.5 text-[12.5px]" style={{ color: "var(--tx2)" }}>
          <MapPin size={14} className="mt-[1px] flex-none" style={{ color: "var(--tx3)" }} />
          <span className="line-clamp-2">{ed.f.location}</span>
        </p>
      )}
      <div className="mt-2.5 flex items-center gap-2">
        {live.length ? (
          <>
            <CrewFaces rows={live} />
            <span className="truncate text-[12.5px]" style={{ color: "var(--tx3)" }}>
              {live.length} người làm buổi này
            </span>
          </>
        ) : (
          <Badge tone="amber" icon={UserPlus}>
            Chưa có thợ
          </Badge>
        )}
      </div>
      {up && later > 1 && (
        <p className="mt-2 text-[12px]" style={{ color: "var(--tx3)" }}>
          Còn {later - 1} buổi khác sau buổi này.
        </p>
      )}
    </section>
  );
}

/* ── Ê-kíp ── */
export function RailCrew({ ctx }: { ctx: V2Ctx }) {
  const { ed } = ctx;
  const { crewRoles } = ed.props;
  const live = ed.activeCrew;
  const pending = live.filter((c) => (c.status || "pending") === "pending").length;
  const declined = ed.crew.length - live.length;
  return (
    <section className="v2-card v2-card-pad">
      <RailHead
        icon={Users}
        title="Ê-kíp"
        action={
          <button type="button" className={linkBtn} style={{ color: "var(--ac)" }} onClick={() => ctx.go("crew")}>
            {live.length ? "Sửa" : "Phân công"}
          </button>
        }
      />
      {live.length === 0 ? (
        <button
          type="button"
          onClick={() => ctx.openCrew(null)}
          className="flex w-full items-center justify-center gap-1.5 rounded-[12px] p-3.5 text-[13px] font-semibold"
          style={{ border: "1.5px dashed color-mix(in srgb, var(--am) 60%, transparent)", color: "var(--am)", background: "var(--amS)" }}
        >
          <UserPlus size={16} /> Chưa có ai — phân công ngay
        </button>
      ) : (
        <>
          {(pending > 0 || declined > 0) && (
            <div className="mb-2 flex flex-wrap gap-1.5">
              {pending > 0 && <Badge tone="amber">{pending} chờ xác nhận</Badge>}
              {declined > 0 && <Badge tone="red">{declined} từ chối</Badge>}
            </div>
          )}
          <ul className="flex flex-col">
            {live.slice(0, 6).map((c, i) => {
              const st = (c.status || "pending") as CrewStatus;
              return (
                <li key={c.id ?? `n${i}`} className="flex items-center gap-2.5 py-1.5">
                  <span
                    className="flex h-8 w-8 flex-none items-center justify-center rounded-full text-[11px] font-bold"
                    style={{ background: "var(--acS)", color: "var(--ac)" }}
                  >
                    {initialsOf(c.name || c.phone || "?")}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[13px] font-semibold">{c.name || c.phone || "Chưa đặt tên"}</p>
                    <p className="truncate text-[12px]" style={{ color: "var(--tx3)" }}>
                      {crewRoleLabel(c.role, crewRoles)} · {vnd(c.salary || 0)} · {c.paid ? "đã trả" : "chưa trả"}
                    </p>
                  </div>
                  <span
                    className="h-2 w-2 flex-none rounded-full"
                    title={CREW_STATUS_LABEL[st]}
                    aria-label={CREW_STATUS_LABEL[st]}
                    style={{ background: toneText(CREW_TONE[st] ?? "gray") }}
                  />
                </li>
              );
            })}
          </ul>
          {live.length > 6 && (
            <p className="mt-1 text-[12px]" style={{ color: "var(--tx3)" }}>
              và {live.length - 6} người khác
            </p>
          )}
        </>
      )}
    </section>
  );
}
