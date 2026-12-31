import { NextResponse } from "next/server";
import { requireStudio } from "@/lib/auth-guards";
import { createAdminClient } from "@/lib/supabase/admin";
import { logAction } from "@/lib/audit-log";
import { isBranchScopedRole } from "@/lib/studio-roles";
import { setContractOpen } from "@/lib/contract-open";

export const dynamic = "force-dynamic";

/**
 * POST { contractId, open } — bỏ (open = true) hoặc bật lại mật khẩu SĐT của trang
 * khách + album. Chỉ bỏ được khi hợp đồng đã hoàn thành. Quyền: như contract-status.
 */
export async function POST(req: Request) {
  const profile = await requireStudio("plus");
  if (!profile) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  if (profile.actingRole === "accountant") return NextResponse.json({ error: "forbidden" }, { status: 403 });
  const { contractId, open } = (await req.json().catch(() => ({}))) as { contractId?: string; open?: boolean };
  if (!contractId || typeof open !== "boolean") return NextResponse.json({ error: "bad_request" }, { status: 400 });

  const db = createAdminClient();
  const { data: contract } = await db.from("studio_contracts").select("*").eq("id", contractId).maybeSingle();
  if (!contract || contract.owner_id !== profile.id) return NextResponse.json({ error: "not_found" }, { status: 404 });
  if (profile.actingRole === "staff" && contract.assigned_to !== profile.actingUserId) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }
  if (isBranchScopedRole(profile.actingRole as string)) {
    const mine = (profile.actingBranchId as string | null) ?? null;
    if (!mine || contract.branch_id !== mine) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }
  if (open && contract.status !== "completed") return NextResponse.json({ error: "not_completed" }, { status: 409 });

  const r = await setContractOpen(db, contract, open);
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.error === "not_migrated" ? 409 : 500 });
  await logAction(db, {
    ownerId: profile.id as string, actorId: profile.actingUserId as string,
    action: "contract.portal_open", entity: "contract", entityId: contractId,
    summary: open ? "Bỏ mật khẩu SĐT của trang khách và album" : "Bật lại mật khẩu SĐT của trang khách và album",
    before: { portal_open: !!contract.portal_open }, after: { portal_open: open },
  });
  return NextResponse.json({ ok: true, open });
}
