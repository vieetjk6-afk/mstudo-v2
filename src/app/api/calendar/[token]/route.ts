import { createAdminClient } from "@/lib/supabase/admin";
import { fetchAllRows } from "@/lib/fetch-all-rows";
import { todayVN } from "@/lib/date";

export const dynamic = "force-dynamic";

const pad = (n: number) => String(n).padStart(2, "0");
function stamp(d: Date) {
  return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`;
}
const ymd = (s: string) => s.replace(/-/g, "");
const esc = (s: string) => (s || "").replace(/([,;\\])/g, "\\$1").replace(/\n/g, "\\n");

function vevent(uid: string, date: string, time: string | null, summary: string, location: string | null, desc: string | null, now: Date) {
  const lines = ["BEGIN:VEVENT", `UID:${uid}@mstudo`, `DTSTAMP:${stamp(now)}`];
  const mt = (time || "").match(/(\d{1,2}):(\d{2})/);
  if (mt) {
    const start = `${ymd(date)}T${pad(+mt[1])}${pad(+mt[2])}00`;
    // +2h end (floating local time). Ca bắt đầu ≥22h phải lăn DTEND sang NGÀY
    // HÔM SAU, nếu không end < start và Google/Apple Calendar bỏ sự kiện.
    const endH = (+mt[1] + 2) % 24;
    let endDate = date;
    if (+mt[1] + 2 >= 24) {
      const d = new Date(date + "T00:00:00Z");
      endDate = new Date(d.getTime() + 86400000).toISOString().slice(0, 10);
    }
    lines.push(`DTSTART:${start}`, `DTEND:${ymd(endDate)}T${pad(endH)}${pad(+mt[2])}00`);
  } else {
    // "Z" như nhánh trên: không có Z thì Date hiểu theo giờ máy, ở múi +7 rồi
    // toISOString() lùi một ngày → DTEND = DTSTART, sự kiện cả ngày biến mất.
    const d = new Date(date + "T00:00:00Z");
    const next = new Date(d.getTime() + 86400000).toISOString().slice(0, 10);
    lines.push(`DTSTART;VALUE=DATE:${ymd(date)}`, `DTEND;VALUE=DATE:${ymd(next)}`);
  }
  lines.push(`SUMMARY:${esc(summary)}`);
  if (location) lines.push(`LOCATION:${esc(location)}`);
  if (desc) lines.push(`DESCRIPTION:${esc(desc)}`);
  lines.push("END:VEVENT");
  return lines.join("\r\n");
}

/** Read-only iCalendar feed of a studio's shoots + schedule notes. */
export async function GET(_req: Request, props: { params: Promise<{ token: string }> }) {
  const params = await props.params;
  const db = createAdminClient();
  const { data: owner } = await db.from("profiles").select("id, full_name").eq("calendar_token", params.token).maybeSingle();
  if (!owner) return new Response("Not found", { status: 404 });

  // Cửa sổ 180 ngày trước → tương lai, lật trang, thứ tự tổng. Trước đây đọc
  // TOÀN BỘ lịch sử không lật trang: quá 1000 dòng thì một phần ngẫu nhiên buổi
  // chụp — kể cả buổi sắp tới — biến khỏi lịch Google/Apple đã đăng ký, và mỗi
  // lượt ứng dụng lịch hỏi lại là một lượt đọc cả lịch sử.
  const since = new Date(Date.parse(`${todayVN()}T00:00:00Z`) - 180 * 86_400_000).toISOString().slice(0, 10);
  const [contracts, events] = await Promise.all([
    fetchAllRows((a, b) =>
      db
        .from("studio_contracts")
        .select("id, title, client_name, event_date, event_time, location, status")
        .eq("owner_id", owner.id)
        .gte("event_date", since)
        .in("status", ["approved", "in_progress", "post_production", "completed"])
        .order("id")
        .range(a, b),
    ),
    fetchAllRows((a, b) =>
      db
        .from("studio_events")
        .select("id, title, event_date, event_time, note, contract:studio_contracts(title, event_date)")
        .eq("owner_id", owner.id)
        .gte("event_date", since)
        .order("id")
        .range(a, b),
    ),
  ]);

  const now = new Date();
  const body: string[] = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//mstudo//Studio//VI",
    "CALSCALE:GREGORIAN",
    `X-WR-CALNAME:${esc((owner.full_name || "Studio") + " — Lịch chụp")}`,
  ];
  for (const c of (contracts ?? []) as Array<{ id: string; title: string; client_name: string | null; event_date: string; event_time: string | null; location: string | null }>) {
    body.push(vevent(`c-${c.id}`, c.event_date, c.event_time, c.title + (c.client_name ? ` · ${c.client_name}` : ""), c.location, null, now));
  }
  for (const e of (events ?? []) as Array<{ id: string; title: string; event_date: string; event_time: string | null; note: string | null; contract: { title: string; event_date: string | null } | { title: string; event_date: string | null }[] | null }>) {
    // Mốc khác ngày hợp đồng chính → ghi rõ "{Tên mốc} — [Tên hợp đồng chính]".
    const cc = Array.isArray(e.contract) ? e.contract[0] : e.contract;
    const summary = cc && cc.event_date && cc.event_date !== e.event_date ? `${e.title} — [${cc.title}]` : e.title;
    body.push(vevent(`e-${e.id}`, e.event_date, e.event_time, summary, null, e.note, now));
  }
  body.push("END:VCALENDAR");

  return new Response(body.join("\r\n"), {
    headers: {
      "Content-Type": "text/calendar; charset=utf-8",
      // s-maxage: CDN của Vercel giữ bản đã dựng (URL mang token riêng của
      // studio) — ứng dụng lịch hỏi lại liên tục mà không chạy lại function.
      "Cache-Control": "public, max-age=300, s-maxage=900, stale-while-revalidate=3600",
    },
  });
}
