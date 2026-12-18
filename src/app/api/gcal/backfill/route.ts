import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth-guards";
import { createAdminClient } from "@/lib/supabase/admin";
import { upsertGCalEvent, contractToGCal, studioEventToGCal, GCAL_CONTRACT_STATUSES } from "@/lib/gcal";
import { SHOOT_TYPE_LABEL, type ShootType } from "@/lib/types";
import { fetchAllRows } from "@/lib/fetch-all-rows";

export const dynamic = "force-dynamic";
export const maxDuration = 300;
// Dừng sớm hơn trần để luôn trả được kết quả thay vì chết giữa chừng.
const TIME_BUDGET_MS = 260_000;

/**
 * Đẩy TẤT CẢ lịch đã có lên Google Lịch một lượt.
 *
 * Vì sao cần: đồng bộ thường chỉ chạy lúc lưu một hợp đồng/ghi chú. Mọi thứ tạo
 * TRƯỚC khi studio nối Google Lịch không có gì kích hoạt, nên lịch cũ nằm im
 * mãi. Đây là nút "đồng bộ lại từ đầu".
 *
 * An toàn khi bấm nhiều lần: bản ghi nào đã có gcal_event_id thì cập nhật đúng
 * sự kiện đó chứ không tạo trùng.
 */
type ContractRow = {
  id: string; title: string | null; client_name: string | null; shoot_type: string | null;
  event_date: string; event_time: string | null; location: string | null; gcal_event_id: string | null;
};
type EventRow = {
  id: string; title: string | null; event_date: string; event_time: string | null;
  note: string | null; contract_id: string | null; gcal_event_id: string | null;
};

/** Số lượt gọi Google chạy cùng lúc — đủ nhanh, vẫn xa hạn mức của Google. */
const CONCURRENCY = 4;

/**
 * Mục CHƯA có trên Google đi trước, mục đã có (chỉ cập nhật) đi sau.
 *
 * Trước đây xếp theo ngày chụp mới nhất: hết giờ giữa chừng thì lần bấm sau lại
 * cập nhật đúng những mục mới đó trước rồi lại hết giờ — lịch cũ không bao giờ
 * tới lượt, đúng triệu chứng "chỉ thấy lịch gần đây". Giờ mỗi lần bấm đều tiến
 * thêm vào phần còn thiếu.
 */
function missingFirst<T extends { gcal_event_id: string | null }>(rows: T[]): T[] {
  return [...rows.filter((r) => !r.gcal_event_id), ...rows.filter((r) => r.gcal_event_id)];
}

export async function POST() {
  const user = await requireUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const db = createAdminClient();
  const startedAt = Date.now();
  const outOfTime = () => Date.now() - startedAt > TIME_BUDGET_MS;

  // Chưa nối Google Lịch thì đừng đọc cả kho rồi mới biết.
  const { data: prof } = await db.from("profiles").select("google_refresh_token").eq("id", user.id).maybeSingle();
  if (!prof?.google_refresh_token) {
    return NextResponse.json({ ok: false, reason: "chưa kết nối Google Lịch" }, { status: 400 });
  }

  let contracts = 0;
  let events = 0;
  let failed = 0;
  let done = true;
  let firstError: string | null = null;

  /** Chạy `work` cho từng mục, tối đa CONCURRENCY mục một lúc, dừng khi hết giờ. */
  async function runAll<T>(rows: T[], work: (row: T) => Promise<void>) {
    let i = 0;
    const lane = async () => {
      while (i < rows.length) {
        if (outOfTime()) { done = false; return; }
        const row = rows[i++];
        try {
          await work(row);
        } catch (e) {
          failed++;
          firstError ??= (e as Error)?.message || String(e);
        }
      }
    };
    await Promise.all(Array.from({ length: CONCURRENCY }, lane));
  }

  try {
    // ── Hợp đồng đã chốt và có ngày chụp ───────────────────────────────
    // fetchAllRows: `.select()` trơn lặng lẽ cắt ở 1000 dòng.
    const cts = await fetchAllRows<ContractRow>((from, to) =>
      db
        .from("studio_contracts")
        .select("id, title, client_name, shoot_type, event_date, event_time, location, gcal_event_id")
        .eq("owner_id", user.id)
        .not("event_date", "is", null)
        .in("status", GCAL_CONTRACT_STATUSES)
        .order("event_date", { ascending: false })
        .order("id")
        .range(from, to),
    );

    await runAll(missingFirst(cts), async (ct) => {
      const payload = contractToGCal(ct, SHOOT_TYPE_LABEL[ct.shoot_type as ShootType] ?? "");
      const gid = await upsertGCalEvent(user.id, payload, ct.gcal_event_id);
      if (!gid) throw new Error("chưa kết nối Google Lịch");
      if (gid !== ct.gcal_event_id) {
        await db.from("studio_contracts").update({ gcal_event_id: gid }).eq("id", ct.id);
      }
      contracts++;
    });

    // ── Ghi chú lịch ───────────────────────────────────────────────────
    if (done) {
      const evs = await fetchAllRows<EventRow>((from, to) =>
        db
          .from("studio_events")
          .select("id, title, event_date, event_time, note, contract_id, gcal_event_id")
          .eq("owner_id", user.id)
          .not("event_date", "is", null)
          .order("event_date", { ascending: false })
          .order("id")
          .range(from, to),
      );

      await runAll(missingFirst(evs), async (ev) => {
        const gid = await upsertGCalEvent(user.id, studioEventToGCal(ev), ev.gcal_event_id);
        if (!gid) throw new Error("chưa kết nối Google Lịch");
        if (gid !== ev.gcal_event_id) {
          await db.from("studio_events").update({ gcal_event_id: gid }).eq("id", ev.id);
        }
        events++;
      });
    }
  } catch (e) {
    return NextResponse.json({ ok: false, reason: (e as Error)?.message || String(e) }, { status: 500 });
  }

  return NextResponse.json({ ok: true, contracts, events, failed, done, firstError });
}
