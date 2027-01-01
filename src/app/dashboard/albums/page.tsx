import { createClient } from "@/lib/supabase/server";
import { getSessionUser, getProfileById } from "@/lib/auth-guards";
import { effectivePlan, trialBlocked, planAllowsDelivery, planAllowsFaceSearch, planAllowsWatermark } from "@/lib/plans";
import { fetchAlbumContracts, withContracts } from "@/lib/album-contracts";
import { fetchAlbumRows } from "@/lib/album-rows";
import { getPlanUsage } from "@/lib/plan-usage";
import { getStudioHost } from "@/lib/studio-site";
import { doToc } from "@/lib/do-toc";
import AlbumList from "../AlbumList";

// Album library reachable from the studio shell. Lives at its own path so it
// doesn't collide with the bare /dashboard → /dashboard/studio redirect (which
// makes the studio overview the home page on the main host).
export default async function AlbumsPage() {
  // getSessionUser/getProfileById là bản CACHE theo lượt dựng trang: layout đã
  // gọi đúng hai câu này, nên ở đây không tốn thêm round-trip nào.
  const dt = doToc("/dashboard/albums");
  const [supabase, user] = await Promise.all([createClient(), dt.buoc("user", getSessionUser())]);
  const uid = user?.id ?? "";
  const profileP = user ? getProfileById(user.id) : Promise.resolve(null);

  // Mọi thứ còn lại không phụ thuộc nhau — chạy MỘT đợt song song.
  const [rows, profile, studioHost, usage, contracts] = await Promise.all([
    dt.buoc("albums", fetchAlbumRows(supabase, uid)),
    dt.buoc("profile", profileP),
    // Domain riêng của studio: link "mở album" phải mang tên miền studio,
    // không phải mstudo.com của bảng điều khiển.
    dt.buoc("site", user ? getStudioHost(supabase, user.id) : Promise.resolve(null)),
    // Dòng "Gói … · đã tạo N album" tính sẵn ở máy chủ — khỏi ba truy vấn nối
    // đuôi trong trình duyệt sau khi trang đã vẽ.
    dt.buoc("usage", user ? getPlanUsage(supabase, user.id, profileP) : Promise.resolve(null)),
    // Album của hợp đồng nào: tên khách + hạn giao trên thẻ.
    dt.buoc("contracts", fetchAlbumContracts(supabase, uid)),
  ]);
  dt.xong();

  const plan = profile ? effectivePlan(profile.plan, profile.plan_expires_at) : "free";
  const isAdmin = profile?.role === "admin";
  const showTrial = !isAdmin && (plan === "free" || plan === "basic");
  // Đã dùng thử, hoặc đã từng mua gói → không mời dùng thử nữa.
  const trialUsed = trialBlocked(profile);

  return <AlbumList albums={withContracts(rows, contracts)} showTrial={showTrial} trialUsed={trialUsed} canDelivery={planAllowsDelivery(plan, isAdmin)} canWatermark={planAllowsWatermark(plan, isAdmin)} canFaceSearch={planAllowsFaceSearch(plan, isAdmin)} studioHost={studioHost} planUsage={usage} />;
}
