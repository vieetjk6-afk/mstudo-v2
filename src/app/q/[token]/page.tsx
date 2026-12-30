import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { quoteExpiryFrom } from "@/lib/quote-expiry";
import { getStudioBrand } from "@/lib/studio-brand";
import { effectivePlan, planAllowsContracts } from "@/lib/plans";
import QuoteClientView from "./QuoteClientView";
import QuoteClientViewV2 from "./QuoteClientViewV2";
import { customerUiV2 } from "@/lib/ui-server";
import type { StudioQuote, QuoteItem, QuoteAdjustment } from "@/lib/types";
import { studioShareMetadata } from "@/lib/studio-share-meta";

export const dynamic = "force-dynamic";

export async function generateMetadata(props: { params: Promise<{ token: string }> }): Promise<Metadata> {
  const params = await props.params;
  const db = createAdminClient();
  const { data } = await db
    .from("studio_quotes")
    .select("title, client_name, owner_id")
    .eq("client_token", params.token)
    .maybeSingle();

  const title = data?.title
    ? `${data.title}${data.client_name ? ` · ${data.client_name}` : ""}`
    : "Báo giá dịch vụ";
  return studioShareMetadata({
    ownerId: data?.owner_id,
    title,
    description: (studio) => `${studio} — xem và xác nhận báo giá dịch vụ nhiếp ảnh.`,
    path: `/q/${params.token}`,
    noindex: true,
  });
}

export default async function QuoteClientPage(props: { params: Promise<{ token: string }> }) {
  const params = await props.params;
  const db = createAdminClient();
  const { data: quote } = await db.from("studio_quotes").select("*").eq("client_token", params.token).maybeSingle();
  if (!quote) notFound();

  // Đánh dấu "khách đã xem" ở lần mở đầu (không hạ trạng thái sau đó). Báo giá
  // còn NHÁP mà khách đã mở được link (studio chép link gửi tay, không qua nút
  // Gửi) cũng tính là đã gửi + đặt hạn hiệu lực — trước đây nó nằm mãi ở "nháp":
  // không có hạn, không vào "đang chờ khách", tỉ lệ chốt ra 100% trên 0 báo giá
  // đã gửi. Chính chủ studio mở xem thử thì KHÔNG tính.
  if (quote.status === "sent" || quote.status === "draft") {
    const viewer = await (await createClient()).auth.getUser().then((r) => r.data.user?.id ?? null).catch(() => null);
    if (viewer !== quote.owner_id) {
      const patch: Record<string, unknown> = { status: "viewed", viewed_at: new Date().toISOString() };
      if (quote.status === "draft" && !quote.expires_at) {
        const { data: pv } = await db.from("profiles").select("quote_valid_days").eq("id", quote.owner_id).maybeSingle();
        const days = (pv as { quote_valid_days?: number | null } | null)?.quote_valid_days ?? 15;
        const exp = quoteExpiryFrom(days);
        if (exp) patch.expires_at = exp;
      }
      const { error: vErr } = await db.from("studio_quotes").update(patch).eq("id", quote.id);
      if (!vErr) Object.assign(quote, patch);
    }
  }

  const [{ data: items }, { data: adjustments }, { data: owner }, contractRes] = await Promise.all([
    db.from("quote_items").select("*").eq("quote_id", quote.id).order("position"),
    db.from("quote_adjustments").select("*").eq("quote_id", quote.id).order("created_at", { ascending: true }),
    db.from("profiles").select("full_name, email, plan, plan_expires_at, role, contract_deposit_percent").eq("id", quote.owner_id).maybeSingle(),
    // If a contract has already been spawned from this quote (auto-create on a
    // previous visit), fetch its client_token so we can show the link on reload.
    quote.contract_id
      ? db.from("studio_contracts").select("client_token").eq("id", quote.contract_id).maybeSingle()
      : Promise.resolve({ data: null }),
  ]);

  // SĐT khách là "mật khẩu" mở hợp đồng (/c/<token>), mà link hợp đồng hiện ngay
  // trên trang này sau khi chốt. Gửi cả hai xuống trình duyệt thì ai được chuyển
  // tiếp link báo giá cũng mở được hợp đồng → chốt rồi là thôi gửi thông tin liên
  // hệ. Ghi chú nội bộ của studio thì không bao giờ gửi.
  const settled = !!quote.contract_id || quote.status === "accepted" || quote.status === "converted";
  const clientQuote = {
    ...quote,
    note: null,
    ...(settled ? { client_phone: null, client_email: null, client_facebook: null } : {}),
  };

  // Photographers (booking tier) don't have the contract feature, so we hide
  // the "tự động tạo hợp đồng" checkbox for their quotes.
  const studioCanContract = owner
    ? planAllowsContracts(effectivePlan(owner.plan, owner.plan_expires_at), owner.role === "admin")
    : false;

  const [brand, v2] = await Promise.all([getStudioBrand(db, quote.owner_id), customerUiV2(quote.owner_id)]);
  const View = v2 ? QuoteClientViewV2 : QuoteClientView;

  return (
    <View
      quote={clientQuote as StudioQuote}
      initialItems={(items ?? []) as QuoteItem[]}
      initialAdjustments={(adjustments ?? []) as QuoteAdjustment[]}
      studioName={brand.name}
      studioLogo={brand.logoUrl}
      studioCanContract={studioCanContract}
      depositPercent={(owner as { contract_deposit_percent?: number | null } | null)?.contract_deposit_percent ?? null}
      initialContractToken={contractRes?.data?.client_token ?? null}
    />
  );
}
