import { requireStudio } from "@/lib/auth-guards";
import { createClient } from "@/lib/supabase/server";
import { fetchAllRows } from "@/lib/fetch-all-rows";
import { brandFrom } from "@/lib/studio-brand";
import { getStudioHost } from "@/lib/studio-site";
import { PRICE_LISTS } from "@/lib/pricelist-seeds";
import StudioDenied from "@/components/StudioDenied";
import VouchersView from "./VouchersView";
import { VOUCHER_COLS, VOUCHER_COLS_BASE, type Voucher } from "@/lib/vouchers";
import { readProgram, type VoucherProgram } from "@/lib/voucher-program";

/* ═══════════════════════════════════════════════════════════════════════════
   VOUCHER & THẺ QUÀ — /dashboard/studio/vouchers

   Bán thẻ quà mùa lễ, theo dõi thẻ nào đã thu tiền / đã dùng / hết hạn, và in
   thẻ đưa khách. Khách dùng thẻ ở tab Thanh toán của hợp đồng.
   Hạch toán: xem supabase/migrations/studio_vouchers.sql.
   ═══════════════════════════════════════════════════════════════════════════ */

const ROLES = ["owner", "admin", "manager", "branch_manager", "accountant"];

export default async function VouchersPage() {
  const profile = await requireStudio("plus");
  if (!profile) return <StudioDenied title="Cần gói Studio" message="Voucher & thẻ quà dành cho tài khoản gói Studio." />;
  if (!ROLES.includes(profile.actingRole as string)) return <StudioDenied />;

  const supabase = await createClient();
  // Lật trang qua trần 1000 hàng: voucher ưu đãi tặng MỖI hợp đồng một thẻ, nên
  // studio lâu năm vượt 1000 thẻ là chuyện bình thường — trước đây số "còn nợ
  // khách" ở đầu màn thiếu các thẻ cũ nhất.
  const q = async (cols: string) => {
    const probe = await supabase.from("studio_vouchers").select(cols).eq("owner_id", profile.id).limit(1);
    if (probe.error) return { data: null, error: probe.error };
    const rows = await fetchAllRows((a, b) =>
      supabase
        .from("studio_vouchers")
        .select(cols)
        .eq("owner_id", profile.id)
        .order("created_at", { ascending: false })
        .order("id")
        .range(a, b),
    );
    return { data: rows, error: null };
  };
  // Chưa chạy studio_vouchers_loyalty.sql thì đọc bộ cột cũ — thẻ quà vẫn hiện.
  let { data, error } = await q(VOUCHER_COLS);
  if (error) ({ data, error } = await q(VOUCHER_COLS_BASE));

  const studioHost = await getStudioHost(supabase, profile.id);
  // Gói trong bảng giá — để studio chọn gói được dùng voucher ưu đãi.
  const { data: pl } = await supabase
    .from("studio_pricelist")
    .select("name, list_key, category")
    .eq("owner_id", profile.id)
    .eq("active", true)
    .gt("price", 0)
    .order("position");
  const pq = (cols: string) => supabase.from("studio_voucher_program").select(cols).eq("owner_id", profile.id).maybeSingle();
  let prog = await pq("enabled, percent, max_discount, valid_months, title, package_names, tiers");
  if (prog.error) prog = await pq("enabled, percent, max_discount, valid_months, title, package_names");
  if (prog.error) prog = await pq("enabled, percent, max_discount, valid_months, title");

  return (
    <VouchersView
      studioHost={studioHost}
      program={readProgram(prog.data as unknown as Partial<VoucherProgram> | null)}
      programMigrated={!prog.error}
      packages={((pl ?? []) as { name: string; list_key: string | null; category: string | null }[]).map((r) => ({
        name: r.name,
        group: [PRICE_LISTS.find((l) => l.key === r.list_key)?.label, r.category].filter(Boolean).join(" · ") || "Bảng giá",
      }))}
      initial={(data ?? []) as unknown as Voucher[]}
      migrated={!error}
      studioName={brandFrom(profile).name}
      studioPhone={(profile.pl_phone as string | null) ?? null}
    />
  );
}
