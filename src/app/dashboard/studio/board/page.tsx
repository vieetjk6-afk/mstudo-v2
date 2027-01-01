import { createClient } from "@/lib/supabase/server";
import { requireStudio } from "@/lib/auth-guards";
import BoardView, { type BoardCard } from "./BoardView";
import { createAdminClient } from "@/lib/supabase/admin";
import { deliveredContractIds } from "@/lib/live-delivery";
import { applyBranch, getBranchScope } from "@/lib/branches";


export default async function BoardPage() {
  const profile = await requireStudio();
  if (!profile) {
    return (
      <div className="mx-auto max-w-lg text-center">
        <div className="card p-8">
          <h1 className="font-serif text-2xl font-medium">Cần gói Studio</h1>
          <p className="mt-2 text-sm" style={{ color: "var(--text2)" }}>Tính năng này chỉ dành cho tài khoản gói Studio.</p>
          <a href="/dashboard/upgrade" className="btn-primary mt-5">Xem gói Studio</a>
        </div>
      </div>
    );
  }

  const supabase = await createClient();
  let q = supabase
    .from("studio_contracts")
    .select("id, title, client_name, status, event_date, delivery_due, gallery_album_id, selection_album_id, contract_items(qty, unit_price), contract_tasks(done)")
    .eq("owner_id", profile.id);
  if (profile.actingRole === "staff") q = q.eq("assigned_to", profile.actingUserId);
  q = applyBranch(q, (await getBranchScope(profile.id, profile.actingBranchId as string | null, profile.actingRole as string)).selected);
  const { data } = await q.order("event_date", { ascending: true, nullsFirst: false });

  // Khách đã nhận album giao thì thẻ thôi báo trễ, dù hợp đồng chưa bấm hoàn thành.
  const rows = (data ?? []) as unknown as (BoardCard & { gallery_album_id: string | null; selection_album_id: string | null })[];
  const done = await deliveredContractIds(createAdminClient(), rows, profile.id as string);

  return <BoardView initial={rows.map((c) => (done.has(c.id) ? { ...c, delivery_due: null, delivered: true } : c))} />;
}
