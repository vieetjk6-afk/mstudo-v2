import { fetchAllRows } from "@/lib/fetch-all-rows";
import { chunk } from "@/lib/photos";
import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { autoNotify } from "@/lib/zalo/notify";
import {
  clientShootReminderMessage,
  shootReminderMessage,
  paymentDueMessage,
  selectReadyMessage,
  selectNudgeMessage,
  quoteExpiringMessage,
} from "@/lib/zalo/messages";
import { OPEN_QUOTE_STATUSES, QUOTE_NUDGE_DAYS } from "@/lib/quote-expiry";
import { ensureIntakeToken } from "@/lib/contract-intake";
import { folderHasMedia } from "@/lib/drive-server";
import { deliverContractIfReady } from "@/lib/contract-delivery";
import { contractAlbumMode } from "@/lib/studio-drive";
import { resolveDeliveredAlbum } from "@/lib/contract-album";
import { studioUrl } from "@/lib/hosts";
import { getStudioHost } from "@/lib/studio-site";
import { crewPortalUrl } from "@/lib/crew-show";
import { vnd } from "@/lib/types";
import { crewRoleLabel, loadCrewRolesMany } from "@/lib/crew-roles";
import { isCronAuthorized } from "@/lib/cron-auth";
import { withCronLog } from "@/lib/system-runs";
import { zaloCronName } from "@/lib/system-runs-rules";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Hợp đồng hoàn thành trong bao nhiêu ngày qua thì còn ngóng ảnh chỉnh sửa. */
const DELIVER_WATCH_DAYS = 120;

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * Cron Zalo — gửi tin tự động theo NGÀY cho các studio đã KẾT NỐI Zalo + BẬT
 * từng mốc (autoNotify tự kiểm tra, tự bỏ qua nếu tắt). Các mốc theo-thao-tác
 * (xác nhận cọc, giao khách) gửi ngay ở chỗ khác.
 *
 * Chạy HAI nhịp mỗi ngày, xem vercel.json:
 *   • 08h VN — ?only=money: nhắc đợt tới hạn, nhắc & đóng báo giá hết hạn.
 *     Sớm để studio có nguyên ngày làm việc xử lý phản hồi, và báo giá không
 *     nằm quá hạn thêm nửa ngày mới được đóng.
 *   • 11h VN — ?only=work: nhắc buổi chụp ngày mai, mời & nhắc chọn ảnh.
 *     Trưa là lúc khách rảnh và còn cả buổi chiều để sắp xếp.
 *
 * Mốc theo ngày ở đây:
 *   • shoot_reminder — nhắc lịch chụp NGÀY MAI cho khách (kèm link form) & thợ.
 *   • payment_due    — đợt thanh toán tới hạn/quá hạn → nhắc khách + link HĐ.
 *   • select_ready   — mời chọn ảnh: khi thư mục ảnh gốc đã có ảnh (Drive), hoặc
 *                      fallback 1 ngày sau ngày chụp.
 *   • delivery_ready — hợp đồng đã hoàn thành và thư mục ảnh chỉnh sửa đã có
 *                      ảnh → tạo album giao khách rồi gửi link cho khách.
 * Chống gửi trùng: kiểm tra zalo_messages đã 'sent' cùng (contract, kind) gần đây.
 */
async function run(req: NextRequest) {
  if (!isCronAuthorized(req.headers.get("authorization"))) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  // ?only=money  → chỉ việc TIỀN: nhắc đợt tới hạn, nhắc & đóng báo giá hết hạn.
  // ?only=work   → chỉ việc LỊCH: nhắc buổi chụp ngày mai, mời/nhắc chọn ảnh.
  // Không truyền → chạy tất (gọi tay, hoặc dựng lại lịch cron cũ).
  //
  // Vì sao tách: hai nhóm này có GIỜ ĐẸP khác nhau. Nhắc lịch chụp ngày mai gửi
  // trưa là đúng — khách đang rảnh, còn cả buổi chiều để sắp xếp. Nhưng nhắc
  // tiền và hạn báo giá gửi sớm thì studio có nguyên ngày làm việc để xử lý
  // phản hồi, và báo giá không nằm quá hạn thêm nửa ngày mới được đóng.
  const only = req.nextUrl.searchParams.get("only");
  const doMoney = only !== "work";
  const doWork = only !== "money";

  const db = createAdminClient();
  const nowVN = new Date(Date.now() + 7 * 3600 * 1000);
  const ymd = (d: Date) => d.toISOString().slice(0, 10);
  const today = ymd(nowVN);
  const tomorrow = ymd(new Date(nowVN.getTime() + 24 * 3600 * 1000));
  const yesterday = ymd(new Date(nowVN.getTime() - 24 * 3600 * 1000));

  // Chống gửi trùng: đã có tin 'sent' cùng (owner, contract, kind) trong N ngày?
  async function alreadySent(ownerId: string, contractId: string, kind: string, days: number, crewPhone?: string): Promise<boolean> {
    const since = new Date(Date.now() - days * 24 * 3600 * 1000).toISOString();
    let q = db
      .from("zalo_messages")
      .select("id")
      .eq("owner_id", ownerId)
      .eq("contract_id", contractId)
      .eq("kind", kind)
      .eq("status", "sent")
      .gte("created_at", since);
    // Tin cho thợ: chống gửi lặp theo TỪNG thợ (chạy lại cron / thử lại thì
    // trước đây mỗi thợ nhận thêm một tin nhắc).
    if (crewPhone) q = q.eq("audience", "crew").eq("to_phone", crewPhone);
    // Tin cho khách: đừng tính tin đã gửi cho thợ (gửi thợ xong mà tin khách
    // hỏng thì lần chạy lại vẫn phải gửi cho khách).
    else q = q.or("audience.is.null,audience.neq.crew");
    const { data } = await q.limit(1);
    return !!(data && data.length);
  }

  // Tên studio để ký tin + cổng thợ riêng của studio đó. Nhớ lại theo owner để
  // một đêm chạy hàng trăm hợp đồng không truy vấn lặp.
  const ownerNames = new Map<string, string>();
  const ownerPortals = new Map<string, string>();
  async function loadOwner(ownerId: string): Promise<void> {
    if (ownerNames.has(ownerId)) return;
    const { data } = await db.from("profiles").select("full_name, crew_token").eq("id", ownerId).maybeSingle();
    ownerNames.set(ownerId, (data?.full_name as string) || "Studio");
    ownerPortals.set(ownerId, crewPortalUrl((data?.crew_token as string | null) ?? null));
  }
  async function studioName(ownerId: string): Promise<string> {
    await loadOwner(ownerId);
    return ownerNames.get(ownerId)!;
  }
  async function crewPortal(ownerId: string): Promise<string> {
    await loadOwner(ownerId);
    return ownerPortals.get(ownerId)!;
  }
  // Mọi link GỬI CHO KHÁCH (album, hợp đồng, báo giá) phải mang domain riêng
  // của studio khi studio đã bật website riêng — không phải mstudo.com. Bảng
  // điều khiển vốn đã dựng link theo domain studio, nên nếu ở đây vẫn là
  // mstudo.com thì cùng một hợp đồng gửi ra hai tên miền khác nhau.
  // Nhớ theo owner: một lượt cron quét nhiều hợp đồng của cùng studio.
  const ownerHosts = new Map<string, string | null>();
  async function clientUrl(ownerId: string, path: string): Promise<string> {
    if (!ownerHosts.has(ownerId)) ownerHosts.set(ownerId, await getStudioHost(db, ownerId));
    return studioUrl(ownerHosts.get(ownerId) ?? null, path);
  }

  let shootSent = 0;
  let dueSent = 0;
  let selectSent = 0;
  let nudgeSent = 0;
  let quoteNudged = 0;
  let quoteClosed = 0;
  let delivered = 0;

  // ── 1) SHOOT REMINDER (khách + thợ) — chụp NGÀY MAI ──────────────────────
  if (doWork) {
  const { data: shoots } = await db
    .from("studio_contracts")
    .select("id, owner_id, title, client_name, client_phone, client_email, event_time, location, intake_token, contract_crew(name, role, phone)")
    .eq("event_date", tomorrow)
    .neq("status", "cancelled");

  // Vai trò thợ studio tự đặt — một lượt cho mọi studio có buổi chụp ngày mai.
  const crewRoleSets = await loadCrewRolesMany(db, ((shoots ?? []) as any[]).map((s) => s.owner_id));
  for (const s of (shoots ?? []) as any[]) {
    const studio = await studioName(s.owner_id);

    // Khách có SĐT (Zalo) HOẶC email (autoNotify gửi email song song) đều được nhắc.
    if ((s.client_phone || s.client_email) && !(await alreadySent(s.owner_id, s.id, "shoot_reminder", 1))) {
      const token = await ensureIntakeToken(db, s.id, s.intake_token);
      const r = await autoNotify({
        ownerId: s.owner_id,
        event: "shoot_reminder",
        audience: "client",
        toPhone: s.client_phone,
        toEmail: s.client_email,
        toName: s.client_name,
        body: clientShootReminderMessage({
          name: s.client_name,
          title: s.title,
          date: tomorrow,
          time: s.event_time,
          location: s.location,
          formLink: await clientUrl(s.owner_id, `/form/${token}`),
          studio,
        }),
        contractId: s.id,
      });
      if (r.ok) shootSent++;
    }

    for (const c of (s.contract_crew || []) as any[]) {
      if (!c.phone) continue;
      if (await alreadySent(s.owner_id, s.id, "shoot_reminder", 1, c.phone)) continue;
      const r = await autoNotify({
        ownerId: s.owner_id,
        event: "shoot_reminder",
        audience: "crew",
        toPhone: c.phone,
        toName: c.name,
        body: shootReminderMessage({
          name: c.name,
          title: s.title,
          date: tomorrow,
          time: s.event_time,
          location: s.location,
          role: crewRoleLabel(c.role, crewRoleSets.get(s.owner_id)),
          studio,
          link: await crewPortal(s.owner_id),
        }),
        contractId: s.id,
      });
      if (r.ok) shootSent++;
    }
  }

  }

  // ── 2) PAYMENT DUE — đợt tới hạn/quá hạn → nhắc khách + link HĐ ───────────
  if (doMoney) {
  // Lật trang + loại nháp/huỷ NGAY trong truy vấn: trước đây lọc sau khi đọc, nên
  // đợt của hợp đồng nháp/huỷ chiếm chỗ trong 1000 hàng Supabase trả về và đợt
  // thật phía sau không bao giờ được nhắc.
  const dues = await fetchAllRows((from, to) => db
    .from("contract_payment_plan")
    .select("amount, due_date, contract:studio_contracts!inner(id, owner_id, title, client_name, client_phone, client_email, client_token, status)")
    .eq("paid", false)
    .not("due_date", "is", null)
    .lte("due_date", today)
    .not("contract.status", "in", "(draft,cancelled)")
    .order("id").range(from, to));

  // SỐ DƯ THẬT của từng hợp đồng có đợt tới hạn (tổng hạng mục − mọi lần thu).
  // Số tiền của đợt chưa thu KHÔNG tự giảm khi khách trả ngoài kế hoạch (chuyển
  // dư qua QR cọc, dùng thẻ quà, "Thêm & đã thu"), nên trước đây khách đã trả đủ
  // vẫn nhận "nhắc thanh toán 15.000.000đ" mỗi 3 ngày. Số dư ≤ 0 → không nhắc;
  // còn thiếu → nhắc tối đa bằng số dư. Đọc hỏng thì giữ cách cũ (nhắc theo đợt).
  const balance = new Map<string, number>();
  const dueIds = [...new Set(((dues ?? []) as any[]).map((d) => d.contract?.id as string | undefined).filter(Boolean))] as string[];
  for (const ids of chunk(dueIds, 150)) {
    try {
      const [items, pays] = await Promise.all([
        fetchAllRows((from, to) => db.from("contract_items").select("contract_id, qty, unit_price").in("contract_id", ids).order("id").range(from, to)),
        fetchAllRows((from, to) => db.from("contract_payments").select("contract_id, amount").in("contract_id", ids).order("id").range(from, to)),
      ]);
      const sum = new Map<string, number>(ids.map((id) => [id, 0]));
      for (const it of (items ?? []) as { contract_id: string; qty: number; unit_price: number }[]) {
        sum.set(it.contract_id, (sum.get(it.contract_id) ?? 0) + (Number(it.qty) || 0) * (Number(it.unit_price) || 0));
      }
      for (const p of (pays ?? []) as { contract_id: string; amount: number }[]) {
        sum.set(p.contract_id, (sum.get(p.contract_id) ?? 0) - (Number(p.amount) || 0));
      }
      for (const [id, v] of sum) balance.set(id, v);
    } catch {
      /* đọc số dư hỏng → các hợp đồng này nhắc theo số của đợt như trước */
    }
  }

  for (const d of (dues ?? []) as any[]) {
    const c = d.contract;
    if (!c || !(c.client_phone || c.client_email)) continue;
    if (c.status === "draft" || c.status === "cancelled") continue;
    const bal = balance.get(c.id);
    if (bal !== undefined && bal <= 0) continue;
    const dueAmount = Math.min(Number(d.amount) || 0, bal ?? Number.POSITIVE_INFINITY);
    if (dueAmount <= 0) continue;
    if (await alreadySent(c.owner_id, c.id, "payment_due", 3)) continue;
    const studio = await studioName(c.owner_id);
    const r = await autoNotify({
      ownerId: c.owner_id,
      event: "payment_due",
      audience: "client",
      toPhone: c.client_phone,
      toEmail: c.client_email,
      toName: c.client_name,
      body: paymentDueMessage({
        name: c.client_name,
        amount: vnd(dueAmount),
        title: c.title,
        link: c.client_token ? await clientUrl(c.owner_id, `/c/${c.client_token}`) : null,
        overdue: d.due_date < today,
        studio,
      }),
      contractId: c.id,
    });
    if (r.ok) dueSent++;
  }

  }

  // ── 3) SELECT READY — mời chọn ảnh (Drive có ảnh, hoặc 1 ngày sau chụp) ───
  if (doWork) {
  const { data: selCands } = await db
    .from("studio_contracts")
    .select("id, owner_id, title, client_name, client_phone, client_email, event_date, selection_album_id, gallery_album_id, drive_tree, select_invited_at")
    .lte("event_date", today)
    // Cả hợp đồng ĐÃ HOÀN THÀNH mà chưa có album giao khách: khách trả đủ tiền
    // trước khi hậu kỳ xong là chuyện thường, việc chọn ảnh vẫn còn nguyên đó.
    .in("status", ["in_progress", "post_production", "completed"])
    .not("selection_album_id", "is", null)
    .is("gallery_album_id", null)
    // Lời mời gửi ĐÚNG MỘT LẦN (mốc ghi ngay bên dưới, kể cả khi Zalo hỏng);
    // nhắc lại là việc của bước 4. Thiếu điều kiện này thì danh sách phình mãi
    // theo mọi hợp đồng cũ (mỗi đêm một lượt Drive + vài query cho từng cái), và
    // hết cửa sổ 30 ngày của alreadySent là khách bị mời lại từ đầu.
    .is("select_invited_at", null)
    .limit(300);

  for (const c of (selCands ?? []) as any[]) {
    if (!(c.client_phone || c.client_email)) continue;
    if (await alreadySent(c.owner_id, c.id, "select_ready", 30)) continue;

    // Ưu tiên phát hiện Drive: thư mục ảnh gốc (role selection) đã có ảnh chưa?
    let eligible = false;
    const node = Array.isArray(c.drive_tree) ? c.drive_tree.find((n: any) => n?.role === "selection" && n?.id) : null;
    if (node?.id) {
      try {
        if (await folderHasMedia(node.id)) eligible = true;
      } catch {
        /* Drive lỗi/không công khai — rơi về fallback theo ngày */
      }
    }
    // Fallback theo ngày: đã qua ngày chụp ít nhất 1 ngày.
    if (!eligible && c.event_date && c.event_date <= yesterday) eligible = true;
    if (!eligible) continue;
    // Hợp đồng "Nhập link ảnh riêng" không có thư mục Drive để soi: album là
    // album trống tạo lúc khách xác nhận, studio chưa dán link thì đừng mời
    // khách vào một album rỗng.
    if (!node?.id && (await contractAlbumMode(db, c.id)) === "manual") {
      const { count } = await db.from("photos").select("id", { count: "exact", head: true }).eq("album_id", c.selection_album_id);
      if (!count) continue;
    }

    const { data: al } = await db.from("albums").select("slug").eq("id", c.selection_album_id).maybeSingle();
    if (!al?.slug) continue;
    const studio = await studioName(c.owner_id);
    const r = await autoNotify({
      ownerId: c.owner_id,
      event: "select_ready",
      audience: "client",
      toPhone: c.client_phone,
      toEmail: c.client_email,
      toName: c.client_name,
      body: selectReadyMessage({ name: c.client_name, link: await clientUrl(c.owner_id, `/a/${al.slug}`), studio }),
      contractId: c.id,
    });
    if (r.ok) selectSent++;
    // Ghi mốc mời chọn ảnh DÙ gửi Zalo thất bại (hoặc studio chưa bật Zalo):
    // Tổng quan dựa vào mốc này để biết hợp đồng đang tắc bao lâu, và điều đó
    // đúng với mọi studio chứ không riêng studio đã kết nối Zalo.
    if (!c.select_invited_at) {
      await db.from("studio_contracts").update({ select_invited_at: new Date().toISOString() }).eq("id", c.id);
    }
  }

  // ── 4) SELECT NUDGE — khách nhận link rồi im lặng ─────────────────────────
  // Đây là chỗ tắc kinh điển: mời chọn ảnh gửi ĐÚNG MỘT LẦN, khách quên, hậu kỳ
  // đứng, tiền cuối chưa thu được. Nhắc lại tối đa 3 lần, giãn dần.
  const NUDGE_AFTER_DAYS = [3, 8, 16]; // lần 1 sau 3 ngày, lần 2 sau 8, lần 3 sau 16
  const { data: silent } = await db
    .from("studio_contracts")
    .select("id, owner_id, title, client_name, client_phone, client_email, selection_album_id, select_invited_at, select_nudges, select_nudged_at")
    .in("status", ["in_progress", "post_production", "completed"])
    .not("select_invited_at", "is", null)
    .not("selection_album_id", "is", null)
    .is("gallery_album_id", null)
    .lt("select_nudges", NUDGE_AFTER_DAYS.length);

  for (const c of (silent ?? []) as any[]) {
    if (!(c.client_phone || c.client_email)) continue;
    const invitedDays = Math.floor((Date.now() - new Date(c.select_invited_at).getTime()) / (24 * 3600 * 1000));
    const round = (c.select_nudges as number) ?? 0;
    if (invitedDays < NUDGE_AFTER_DAYS[round]) continue;
    // Giãn cách tối thiểu 3 ngày giữa hai lời nhắc, kể cả khi mốc kế đã tới.
    if (c.select_nudged_at && Date.now() - new Date(c.select_nudged_at).getTime() < 3 * 24 * 3600 * 1000) continue;

    // Khách đã chọn được tấm nào chưa? Chọn rồi thì thôi, đừng nhắc nữa.
    const { count } = await db
      .from("selections")
      .select("id", { count: "exact", head: true })
      .eq("album_id", c.selection_album_id);
    if ((count ?? 0) > 0) {
      // Đánh dấu hết mức nhắc để vòng sau không quét lại hợp đồng này nữa.
      await db.from("studio_contracts").update({ select_nudges: NUDGE_AFTER_DAYS.length }).eq("id", c.id);
      continue;
    }

    const { data: al } = await db.from("albums").select("slug").eq("id", c.selection_album_id).maybeSingle();
    if (!al?.slug) continue;
    const studio = await studioName(c.owner_id);
    const r = await autoNotify({
      ownerId: c.owner_id,
      event: "select_nudge",
      audience: "client",
      toPhone: c.client_phone,
      toEmail: c.client_email,
      toName: c.client_name,
      body: selectNudgeMessage({
        name: c.client_name,
        link: await clientUrl(c.owner_id, `/a/${al.slug}`),
        studio,
        round: round + 1,
        days: invitedDays,
      }),
      contractId: c.id,
    });
    // Tăng bộ đếm DÙ gửi hỏng: nếu không, một studio chưa bật Zalo sẽ bị quét
    // lại mỗi ngày mãi mãi, và bộ đếm không bao giờ tới mức dừng.
    await db
      .from("studio_contracts")
      .update({ select_nudges: round + 1, select_nudged_at: new Date().toISOString() })
      .eq("id", c.id);
    if (r.ok) nudgeSent++;
  }

  }

  // ── 5) DELIVERY READY — ảnh chỉnh sửa đã lên Drive → tạo album giao khách ─
  // Hợp đồng "hoàn thành" là mốc TIỀN, không phải mốc hậu kỳ: chốt xong hợp đồng
  // mà File ChinhSua còn trống thì album vẫn ở giai đoạn chọn ảnh. Mỗi ngày quét
  // lại, ảnh lên tới đâu thì tạo album giao khách + báo khách tới đó.
  if (doWork) {
  // Chỉ soi hợp đồng hoàn thành gần đây: hợp đồng cũ cả năm không có ảnh nữa thì
  // quét mỗi ngày chỉ tổ nện Drive API.
  const deliverSince = new Date(Date.now() - DELIVER_WATCH_DAYS * 24 * 3600 * 1000).toISOString();
  const { data: doneCands } = await db
    .from("studio_contracts")
    .select("id, owner_id, completed_at, selection_album_id")
    .eq("status", "completed")
    .is("gallery_album_id", null)
    // Đã có cây thư mục Drive mới soi được. Hợp đồng chưa có cây thì lối đổi
    // trạng thái đã dựng rồi — ở đây không dựng cây cho cả trăm hợp đồng cũ.
    .not("drive_tree", "is", null)
    .gte("completed_at", deliverSince)
    .order("completed_at", { ascending: false })
    .limit(100);

  // Mỗi hợp đồng tốn vài lượt gọi Drive; cron chỉ có 60s. Hết giờ thì để nhịp
  // ngày mai chạy tiếp — hợp đồng vẫn nằm nguyên trong diện quét.
  // Album của hợp đồng ĐÃ được chuyển sang giao khách (dự án hợp nhất) cũng là
  // đã giao — bỏ qua, đừng tốn lượt Drive (luật chung ở @/lib/contract-album).
  const linkedSelIds = ((doneCands ?? []) as any[]).map((c) => c.selection_album_id).filter(Boolean) as string[];
  const deliveredSel = new Set<string>();
  if (linkedSelIds.length) {
    const { data: selRows } = await db.from("albums").select("id, phase, is_gallery, status").in("id", linkedSelIds);
    for (const a of (selRows ?? []) as any[]) {
      if (resolveDeliveredAlbum({ gallery: null, selection: a })) deliveredSel.add(a.id as string);
    }
  }
  const deliverUntil = Date.now() + 25_000;
  for (const c of (doneCands ?? []) as any[]) {
    if (c.selection_album_id && deliveredSel.has(c.selection_album_id)) continue;
    if (Date.now() > deliverUntil) break;
    const r = await deliverContractIfReady(c.owner_id, c.id);
    if (r.created) delivered++;
  }

  }

  // ── 6) QUOTE EXPIRING / EXPIRED ──────────────────────────────────────────
  if (doMoney) {
  // Báo giá gửi đi vốn có hiệu lực vĩnh viễn (cột expires_at có sẵn nhưng chưa
  // ai ghi). Giờ: nhắc khách trước khi hết hạn, rồi tự đóng khi quá hạn.
  const nowIso = new Date().toISOString();
  const nudgeWindow = new Date(Date.now() + QUOTE_NUDGE_DAYS * 24 * 3600 * 1000).toISOString();

  const { data: expiringQuotes } = await db
    .from("studio_quotes")
    .select("id, owner_id, title, client_name, client_phone, client_token, status, expires_at")
    .in("status", OPEN_QUOTE_STATUSES as unknown as string[])
    .not("expires_at", "is", null)
    .gt("expires_at", nowIso)
    .lte("expires_at", nudgeWindow);

  for (const q of (expiringQuotes ?? []) as any[]) {
    if (!q.client_phone) continue;
    // zalo_messages gắn theo contract_id, mà báo giá chưa có hợp đồng — dùng
    // chính id báo giá làm khoá chống trùng (cùng kiểu uuid, không đụng nhau).
    if (await alreadySent(q.owner_id, q.id, "quote_expiring", QUOTE_NUDGE_DAYS + 1)) continue;
    const studio = await studioName(q.owner_id);
    const r = await autoNotify({
      ownerId: q.owner_id,
      event: "quote_expiring",
      audience: "client",
      toPhone: q.client_phone,
      toName: q.client_name,
      body: quoteExpiringMessage({
        name: q.client_name,
        link: await clientUrl(q.owner_id, `/q/${q.client_token}`),
        studio,
        days: Math.max(0, Math.ceil((new Date(q.expires_at).getTime() - Date.now()) / (24 * 3600 * 1000))),
      }),
      contractId: q.id,
    });
    if (r.ok) quoteNudged++;
  }

  // Tự đóng báo giá đã quá hạn. Chỉ đụng tới trạng thái CÒN MỞ — báo giá đã
  // chốt/huỷ/đã tạo hợp đồng giữ nguyên.
  const { data: closed } = await db
    .from("studio_quotes")
    .update({ status: "expired" })
    .in("status", OPEN_QUOTE_STATUSES as unknown as string[])
    .not("expires_at", "is", null)
    .lt("expires_at", nowIso)
    .select("id");
  quoteClosed = (closed ?? []).length;

  }

  return NextResponse.json({ ok: true, only: only ?? "all", shootSent, dueSent, selectSent, nudgeSent, delivered, quoteNudged, quoteClosed });
}

// Mỗi lượt chạy để lại một dòng ở trang Sức khoẻ hệ thống (system_runs).
export const GET = withCronLog((req: NextRequest) => zaloCronName(req.url), run);
