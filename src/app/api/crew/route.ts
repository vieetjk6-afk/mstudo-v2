import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { sendPushToOwner } from "@/lib/push";
import { guardCaptcha } from "@/lib/captcha-guard";
import { limitByIpDurable } from "@/lib/rate-limit";
import { crewRoleLabel, loadCrewRolesMany } from "@/lib/crew-roles";
import { signCrewSession, verifyCrewSession } from "@/lib/crew-session";

export const dynamic = "force-dynamic";

const digits = (s: string | null | undefined) => (s ?? "").replace(/\D/g, "");

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** "8:5" | "08:05" → "08:05"; rác hoặc rỗng → null (nghĩa là cả ngày). */
function normTime(v: string | null | undefined): string | null {
  // Chấp nhận cả GIÂY: <input type="time"> ở Safari/một số trình duyệt di động
  // trả "08:00:00" chứ không phải "08:00". Regex cũ loại thẳng giá trị đó và trả
  // null, nên giờ biến mất im lặng trong khi task/side (kiểu text) vẫn lưu được.
  const m = (v ?? "").trim().match(/^(\d{1,2}):(\d{2})(?::\d{2})?$/);
  if (!m) return null;
  const h = Number(m[1]);
  const mi = Number(m[2]);
  if (h > 23 || mi > 59) return null;
  return `${String(h).padStart(2, "0")}:${m[2]}`;
}

/**
 * Public crew portal (no login). A photographer/cameraman enters their phone to
 * see every job they've been assigned across studios + accept/decline.
 *   POST { phone }                                   -> list assignments + busy days
 *   POST { action: "respond", id, phone, status }    -> accept | decline a job
 *   POST { action: "busy_add", phone, date, start?, end?, title?, note? }
 *                                                    -> add a schedule entry
 *                                                       (no times = cả ngày)
 *   POST { action: "busy_remove", id, phone }        -> clear one entry
 *   POST { action: "shift_set", phone, company, shift } -> set/clear công ty + ca
 */
/** Các action ghi đã có nhánh riêng bên dưới (nhận diện bằng SĐT + id). */
const WRITE_ACTIONS = new Set([
  "clock_in", "clock_out", "free_add", "free_remove", "busy_add", "busy_remove", "shift_set", "respond",
]);

export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as {
    phone?: string;
    action?: string;
    id?: string;
    status?: string;
    date?: string;
    note?: string;
    start?: string;
    end?: string;
    title?: string;
    company?: string;
    shift?: string;
    studioId?: string;
    contractId?: string;
    captcha?: string;
    session?: string;
  };
  const phone = digits(body.phone);
  if (!phone) return NextResponse.json({ error: "no_phone" }, { status: 400 });

  // Chống lạm dụng: cổng thợ chỉ nhận diện bằng SĐT (không token/đăng nhập), nên
  // các action GHI (respond/busy_add/busy_remove) không có captcha là bề mặt phá
  // hoại (đánh dấu bận, từ chối buổi của người khác nếu biết SĐT). Giới hạn theo
  // IP+SĐT để chặn dò/spam hàng loạt. Lookup vẫn có Turnstile (token dùng-một-lần).
  const rl = await limitByIpDurable(req, `crew:${phone}`, 30, 60_000);
  if (rl) return rl;

  // Action lạ KHÔNG được rơi xuống nhánh tra cứu cuối hàm: trước đây gửi
  // `action: "x"` là bỏ qua được captcha mà vẫn nhận nguyên danh sách việc.
  const isLookup = !body.action || body.action === "lookup";
  if (!isLookup && !WRITE_ACTIONS.has(body.action!) && body.action !== "calendar_token") {
    return NextResponse.json({ error: "bad_action" }, { status: 400 });
  }

  // Tra cứu bằng SĐT trả về LỊCH LÀM VIỆC của thợ — dò hàng loạt là moi được
  // dữ liệu cá nhân. Cần captcha, HOẶC phiên do lượt tra cứu đã qua captcha cấp
  // (mã Turnstile chỉ dùng một lần, mà cổng nạp lại sau mỗi thao tác). Khi
  // captcha không xác minh được thì chỉ cho vài lượt mỗi giờ trên mỗi IP.
  const hasSession = verifyCrewSession(body.session, phone);
  if (isLookup && !hasSession) {
    const captcha = await guardCaptcha(req, "crew-lookup", body.captcha);
    if (captcha) return captcha;
  }

  // Thao tác GHI (chấm công, báo bận/rảnh, ca, nhận/từ chối buổi) cũng phải có
  // phiên do lượt tra cứu qua captcha cấp. Chỉ biết SĐT thì không được ghi: số
  // điện thoại thợ không phải bí mật, ai cầm được là chấm công giả vào sổ lương
  // của studio hay đánh dấu bận lịch người khác.
  if (!isLookup && !hasSession) {
    return NextResponse.json({ error: "no_session" }, { status: 401 });
  }

  const db = createAdminClient();

  /* ── CHẤM CÔNG ─────────────────────────────────────────────────────────────
     Thợ bấm "Đã đến" khi tới nơi và "Đã xong" khi rời. Đây là thứ biến màn Đối
     soát tiền công từ nhập tay thành đối chiếu được — xem src/lib/timesheet.ts.

     Chỉ studio ĐÃ CÓ thợ này trong sổ mới ghi được (cùng hàng rào với busy_add):
     nếu không, ai cầm một SĐT cũng nhét được giờ làm vào studio bất kỳ. */
  if (body.action === "clock_in" || body.action === "clock_out") {
    const studioId = (body.studioId || "").trim();
    if (!studioId) return NextResponse.json({ error: "no_studio" }, { status: 400 });
    const { data: roster } = await db
      .from("studio_crew")
      .select("id, phone, name")
      .eq("owner_id", studioId);
    const me = (roster ?? []).find((r) => digits(r.phone as string) === phone);
    if (!me) return NextResponse.json({ error: "not_in_roster" }, { status: 403 });

    // Dòng đang mở của thợ này (nếu có). Bảng có unique index trên (phone) khi
    // ended_at is null, nên nhiều nhất là MỘT.
    // Dòng mở CỦA STUDIO NÀY. Trước đây tìm theo SĐT trên mọi studio, và chỉ
    // mục duy nhất cũng chỉ theo SĐT: một tài khoản bất kỳ chèn sẵn một dòng mở
    // cho SĐT của thợ (RLS cho phép) là thợ không chấm công được ở studio thật,
    // còn giờ ra của thợ bị ghi vào dòng của kẻ đó. Chỉ mục nay theo
    // (owner_id, phone) — migrations/ra_soat_28_11_2026.sql.
    const { data: openRows } = await db
      .from("crew_timesheet")
      .select("id, started_at, work_date")
      .eq("phone", phone)
      .eq("owner_id", studioId)
      .is("ended_at", null)
      .limit(1);
    const open = (openRows ?? [])[0] as { id: string; started_at: string | null; work_date: string } | undefined;

    if (body.action === "clock_in") {
      // Đã có dòng mở → KHÔNG mở thêm. Thợ bấm hai lần vì mạng chậm là chuyện
      // thường, và hai dòng mở nghĩa là giờ làm bị tính đôi. Trả về dòng đang mở
      // để cổng thợ hiện đúng trạng thái "đang làm".
      if (open) return NextResponse.json({ ok: true, already: true, entry: open });
      const now = new Date();
      const { data, error } = await db
        .from("crew_timesheet")
        .insert({
          owner_id: studioId,
          phone,
          crew_id: me.id,
          name: (me.name as string) || null,
          contract_id: body.contractId || null,
          // Ngày làm theo giờ Việt Nam, tách khỏi started_at: buổi tiệc bắt đầu
          // 19:00 và xong 02:00 hôm sau vẫn thuộc kỳ của NGÀY CHỤP.
          work_date: new Date(now.getTime() + 7 * 3600_000).toISOString().slice(0, 10),
          started_at: now.toISOString(),
          source: "crew",
        })
        .select("id, started_at, work_date")
        .maybeSingle();
      if (error) return NextResponse.json({ error: "server_error", message: error.message }, { status: 500 });
      return NextResponse.json({ ok: true, entry: data });
    }

    // clock_out
    if (!open) return NextResponse.json({ error: "not_clocked_in" }, { status: 409 });
    const { error } = await db
      .from("crew_timesheet")
      .update({ ended_at: new Date().toISOString(), note: body.note?.trim()?.slice(0, 500) || null })
      .eq("id", open.id);
    if (error) return NextResponse.json({ error: "server_error", message: error.message }, { status: 500 });
    return NextResponse.json({ ok: true });
  }

  /* ── KHOẢNG RẢNH (ngược của "báo bận") ─────────────────────────────────────
     Thợ tự đăng ký khoảng trống để lúc phân công studio thấy ngay ai rảnh. Luật
     ưu tiên: BÁO BẬN thắng KHAI RẢNH (xem `availabilityOn`). */
  if (body.action === "free_add" || body.action === "free_remove") {
    const studioId = (body.studioId || "").trim();
    if (!studioId) return NextResponse.json({ error: "no_studio" }, { status: 400 });
    const { data: roster } = await db.from("studio_crew").select("phone").eq("owner_id", studioId);
    if (!(roster ?? []).some((r) => digits(r.phone as string) === phone)) {
      return NextResponse.json({ error: "not_in_roster" }, { status: 403 });
    }

    if (body.action === "free_remove") {
      if (!body.id) return NextResponse.json({ error: "no_id" }, { status: 400 });
      // Lọc theo CẢ id lẫn phone: id là uuid đoán được về lý thuyết, nhưng không
      // ai xoá được khoảng rảnh của thợ khác nếu SĐT không khớp.
      const { error } = await db.from("crew_available").delete().eq("id", body.id).eq("phone", phone);
      if (error) return NextResponse.json({ error: "server_error" }, { status: 500 });
      return NextResponse.json({ ok: true });
    }

    if (!DATE_RE.test(body.date ?? "")) return NextResponse.json({ error: "no_date" }, { status: 400 });
    const start = normTime(body.start);
    const end = normTime(body.end);
    if ((start && !end) || (!start && end)) return NextResponse.json({ error: "bad_time" }, { status: 400 });
    const { error } = await db.from("crew_available").upsert(
      {
        phone,
        date: body.date,
        start_time: start,
        end_time: end,
        note: body.note?.trim()?.slice(0, 300) || null,
        owner_id: studioId,
      },
      { onConflict: "phone,date,start_time" }
    );
    if (error) return NextResponse.json({ error: "server_error", message: error.message }, { status: 500 });
    return NextResponse.json({ ok: true });
  }

  if (body.action === "busy_add") {
    if (!DATE_RE.test(body.date ?? "")) return NextResponse.json({ error: "no_date" }, { status: 400 });
    // Mốc bận thuộc về ĐÚNG MỘT studio: thợ chạy nhiều nơi thì báo riêng cho
    // từng nơi. Phải là studio đã nhận thợ này vào sổ, nếu không ai cầm SĐT
    // người khác cũng nhét được lịch vào studio bất kỳ.
    const studioId = (body.studioId || "").trim();
    if (!studioId) return NextResponse.json({ error: "no_studio" }, { status: 400 });
    const { data: roster } = await db.from("studio_crew").select("phone").eq("owner_id", studioId);
    if (!(roster ?? []).some((r) => digits(r.phone as string) === phone)) {
      return NextResponse.json({ error: "not_in_roster" }, { status: 403 });
    }
    const start = normTime(body.start);
    const end = normTime(body.end);
    // Chỉ nhận CẢ HAI giờ hoặc KHÔNG giờ nào. Một đầu giờ lửng thì không biểu
    // diễn được khoảng thời gian nào cả.
    if ((start && !end) || (!start && end)) {
      return NextResponse.json({ error: "bad_time" }, { status: 400 });
    }
    // insert chứ không upsert: một ngày thợ có thể nhận nhiều việc, và ràng buộc
    // duy nhất (phone, date) đã được gỡ ở migration crew_schedule.sql.
    const { error } = await db.from("crew_unavailable").insert({
      phone,
      date: body.date,
      start_time: start,
      end_time: end,
      // Giờ kết thúc nhỏ hơn giờ bắt đầu ⇒ vắt qua nửa đêm (vd 20:00 → 08:00).
      overnight: !!(start && end && end <= start),
      title: body.title?.trim() || null,
      note: body.note?.trim() || null,
      owner_id: studioId,
      created_by: "crew",
    });
    if (error) return NextResponse.json({ error: "server_error" }, { status: 500 });
    return NextResponse.json({ ok: true });
  }

  if (body.action === "busy_remove") {
    if (!body.id) return NextResponse.json({ error: "bad_request" }, { status: 400 });
    // Chỉ xoá mốc của chính SĐT này và do CHÍNH THỢ thêm — mốc studio xếp thì
    // studio mới được gỡ. Phân biệt bằng created_by chứ không bằng owner_id
    // nữa, vì giờ mốc nào cũng có owner_id.
    await db.from("crew_unavailable").delete().eq("id", body.id).eq("phone", phone).eq("created_by", "crew");
    return NextResponse.json({ ok: true });
  }

  if (body.action === "calendar_token") {
    // Token mở feed lịch (khách, giờ, địa điểm) — chỉ cấp cho người đã qua tra cứu.
    if (!hasSession) return NextResponse.json({ error: "no_session" }, { status: 401 });
    // Cấp một lần rồi dùng mãi — token nằm trong URL feed nên đổi token là mọi
    // lịch đã đăng ký ở máy thợ chết theo.
    const { data: existing } = await db.from("crew_account").select("calendar_token").eq("phone", phone).maybeSingle();
    let token = existing?.calendar_token as string | undefined;
    if (!token) {
      // Web Crypto có sẵn trên Node 18+/edge — không lùi về Math.random (đoán được).
      token = crypto.randomUUID().replace(/-/g, "");
      await db.from("crew_account").upsert({ phone, calendar_token: token }, { onConflict: "phone" });
    }
    return NextResponse.json({ token });
  }

  if (body.action === "shift_set") {
    const shift = (body.shift || "").toUpperCase();
    if (!shift) {
      await db.from("crew_shift_plan").delete().eq("phone", phone);
      return NextResponse.json({ ok: true });
    }
    if (!["A", "B", "C"].includes(shift)) return NextResponse.json({ error: "bad_shift" }, { status: 400 });
    const { error } = await db.from("crew_shift_plan").upsert(
      { phone, company: body.company || "hoa_phat", shift, updated_at: new Date().toISOString() },
      { onConflict: "phone" },
    );
    if (error) return NextResponse.json({ error: "server_error" }, { status: 500 });
    return NextResponse.json({ ok: true });
  }

  if (body.action === "respond") {
    if (!body.id || (body.status !== "accepted" && body.status !== "declined")) {
      return NextResponse.json({ error: "bad_request" }, { status: 400 });
    }
    // Verify the crew row belongs to this phone before updating.
    const { data: row } = await db
      .from("contract_crew")
      .select("id, phone, name, contract:studio_contracts(owner_id, title)")
      .eq("id", body.id)
      .maybeSingle();
    if (!row || digits(row.phone) !== phone) {
      return NextResponse.json({ error: "forbidden" }, { status: 403 });
    }
    const { error } = await db
      .from("contract_crew")
      .update({ status: body.status, responded_at: new Date().toISOString() })
      .eq("id", body.id);
    if (error) return NextResponse.json({ error: "server_error" }, { status: 500 });
    const ct = (row as unknown as { contract: { owner_id: string; title: string } | null }).contract;
    if (ct?.owner_id) {
      const crewMsg = `${row.name || phone} đã ${body.status === "accepted" ? "nhận" : "từ chối"} buổi “${ct.title}”`;
      await db.from("studio_notifications").insert({
        owner_id: ct.owner_id,
        contract_id: null,
        kind: body.status === "accepted" ? "crew_accepted" : "crew_declined",
        message: crewMsg,
      });
      await sendPushToOwner(ct.owner_id, { title: "Phản hồi từ thợ", body: crewMsg, url: "/dashboard/studio/calendar?tab=team", tag: "crew" });
    }
    return NextResponse.json({ ok: true });
  }

  // Việc được phân cho thợ này. Lọc thẳng trong SQL theo `phone_digits` — cột
  // sinh tự động chứa SĐT chỉ-số, có chỉ mục (migration crew_phone_digits.sql).
  //
  // Trước đây chỗ này TẢI TOÀN BỘ contract_crew của MỌI studio rồi lọc bằng JS,
  // vì SĐT lưu đúng như người ta gõ ("0912 345 678") nên không .eq() được. Chi
  // phí một lần mở cổng thợ tăng theo số studio trên nền tảng chứ không theo số
  // việc của thợ đó.
  const CREW_COLS =
    "id, contract_id, name, role, salary, status, note, phone, responded_at, contract:studio_contracts(owner_id, title, client_name, shoot_type, event_date, event_time, location, status)";
  const byDigits = await db
    .from("contract_crew")
    .select(CREW_COLS)
    .eq("phone_digits", phone)
    .order("created_at", { ascending: false });

  // Chưa chạy migration → cột chưa tồn tại. Lùi về lối cũ để cổng thợ vẫn chạy
  // (chậm nhưng đúng), giống cách crew_unavailable đang làm bên dưới.
  let mine = byDigits.data ?? [];
  if (byDigits.error) {
    const { data: all } = await db.from("contract_crew").select(CREW_COLS).order("created_at", { ascending: false });
    mine = (all ?? []).filter((r) => digits(r.phone) === phone);
  }

  // Việc gán theo MỐC thời gian (đãi trước, thử đồ…): thợ thấy ngày/giờ của mốc
  // và tên "<tên mốc> · <tên hợp đồng>" thay vì buổi chính. Truy vấn riêng và
  // nuốt lỗi để cổng thợ vẫn chạy khi chưa chạy contract_crew_milestone.sql.
  if (mine.length) {
    const { data: evs, error: evErr } = await db
      .from("contract_crew")
      .select("id, event:studio_events(title, event_date, event_time)")
      .in("id", mine.map((r) => r.id as string))
      .not("event_id", "is", null);
    if (!evErr && evs?.length) {
      type Ev = { title: string; event_date: string; event_time: string | null };
      const byId = new Map(
        (evs as unknown as { id: string; event: Ev | null }[]).filter((e) => e.event).map((e) => [e.id, e.event as Ev]),
      );
      mine = mine.map((r) => {
        const ev = byId.get(r.id as string);
        const c = r.contract as unknown as { title: string; event_date: string | null; event_time: string | null } | null;
        if (!ev || !c) return r;
        return { ...r, contract: { ...c, title: `${ev.title} · ${c.title}`, event_date: ev.event_date, event_time: ev.event_time } } as unknown as typeof r;
      });
    }
  }

  // Tên vai trò: studio có thể tự đặt vai trò (studio_crew_roles) — tra theo
  // studio của TỪNG hợp đồng (thợ chạy nhiều studio thì mỗi nơi một bộ tên).
  // Xong thì bỏ owner_id khỏi dữ liệu trả về: thợ không cần id studio.
  {
    type C = { owner_id?: string | null } & Record<string, unknown>;
    const ownerOf = (r: (typeof mine)[number]) => (r.contract as unknown as C | null)?.owner_id ?? null;
    const roleSets = await loadCrewRolesMany(db, mine.map(ownerOf));
    mine = mine.map((r) => {
      const c = r.contract as unknown as C | null;
      const owner = ownerOf(r);
      const contract = c ? { ...c } : null;
      if (contract) delete contract.owner_id;
      return {
        ...r,
        contract,
        role_label: crewRoleLabel(r.role as string, owner ? roleSets.get(owner) : null),
      } as unknown as typeof r;
    });
  }

  const [{ data: busy }, { data: shiftPlan }] = await Promise.all([
    // select("*") để cổng thợ vẫn chạy trước khi migration crew_schedule.sql
    // được chạy — xem ghi chú ở dashboard/studio/team/page.tsx.
    db.from("crew_unavailable").select("*").eq("phone", phone).order("date"),
    db.from("crew_shift_plan").select("company, shift").eq("phone", phone).maybeSingle(),
  ]);
  const { data: acc } = await db.from("crew_account").select("calendar_token").eq("phone", phone).maybeSingle();

  // Chấm công + khoảng rảnh. Bọc riêng và nuốt lỗi: project chưa chạy
  // migration crew_timesheet.sql thì hai bảng chưa tồn tại, và cổng thợ KHÔNG
  // được sập chỉ vì thiếu phần chấm công — cùng cách `phone_digits` đang lùi.
  let openEntry: unknown = null;
  let recent: unknown[] = [];
  let free: unknown[] = [];
  try {
    const [{ data: open }, { data: rows }, { data: slots }] = await Promise.all([
      db.from("crew_timesheet").select("id, started_at, work_date, contract_id").eq("phone", phone).is("ended_at", null).limit(1),
      db
        .from("crew_timesheet")
        .select("id, work_date, started_at, ended_at, contract_id, note")
        .eq("phone", phone)
        .not("ended_at", "is", null)
        .order("work_date", { ascending: false })
        .limit(20),
      db.from("crew_available").select("id, date, start_time, end_time, note, owner_id").eq("phone", phone).order("date"),
    ]);
    openEntry = (open ?? [])[0] ?? null;
    recent = rows ?? [];
    free = slots ?? [];
  } catch {
    /* chưa chạy migration crew_timesheet.sql → cổng thợ vẫn dùng được bình thường */
  }

  return NextResponse.json({
    assignments: mine,
    busy: busy ?? [],
    shift: shiftPlan ?? null,
    calendarToken: acc?.calendar_token ?? null,
    timesheet: { open: openEntry, recent },
    free,
    session: signCrewSession(phone),
  });
}
