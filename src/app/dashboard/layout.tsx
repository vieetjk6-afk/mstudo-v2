import { Suspense } from "react";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { cookies, headers } from "next/headers";
import { createAdminClient } from "@/lib/supabase/admin";
import { getSessionUser, getProfileById, needsMfa } from "@/lib/auth-guards";
import DashboardChrome from "@/components/DashboardChrome";
import NavProgress from "@/components/NavProgress";
import NavHistoryTracker from "@/components/NavHistoryTracker";
import TrialExpiredBanner from "@/components/TrialExpiredBanner";
import AnnouncementPopup from "@/components/AnnouncementPopup";
import ProductTour from "@/components/ProductTour";
import DesktopWelcome from "@/components/DesktopWelcome";
import ActivityPing from "@/components/ActivityPing";
import FaceAutoScan from "@/components/v2/FaceAutoScan";
import MaintenanceScreen from "@/components/MaintenanceScreen";
import {
  MAINTENANCE_REASON,
  MAINTENANCE_UNTIL,
  MAINTENANCE_UNTIL_LABEL,
  maintenanceActive,
} from "@/lib/maintenance";
import { effectivePlan, planAllowsFaceSearch, planProfilePatch, studioTier } from "@/lib/plans";
import { getFeatureFlags, comingSoonNav, desktopHidden } from "@/lib/feature-flags";
import { BRANCH_COOKIE, getBranchScope } from "@/lib/branches";
import type { ChromeProfile, Profile } from "@/lib/types";
import { ACCENT_COOKIE, accentHex, accentKey } from "@/lib/ui-version";
import { getUiState } from "@/lib/ui-server";
import { NAV_PINS_COOKIE, parseNavPins } from "@/lib/nav-pins";
import { getStudioBrand } from "@/lib/studio-brand";

/**
 * Tên app khi studio "Thêm vào MH chính" từ khu quản lý = TÊN STUDIO.
 *
 * iPhone in dòng "from …" dưới tiêu đề mỗi thông báo đẩy bằng tên app đã cài —
 * server không đổi được dòng đó theo từng tin. Đặt tên app theo studio thì
 * thông báo hiện "mstudo / from <tên studio>" (tiêu đề luôn là "mstudo", xem
 * @/lib/push). Nhân viên lấy tên studio của chủ. iOS chỉ đọc tên lúc cài: app
 * đã cài từ trước phải gỡ ra cài lại mới đổi.
 */
export async function generateMetadata(): Promise<Metadata> {
  const user = await getSessionUser();
  if (!user) return {};
  const profile = await getProfileById(user.id);
  const owner = profile?.studio_owner_id ?? user.id;
  const brand = await getStudioBrand(createAdminClient(), owner).catch(() => null);
  return {
    appleWebApp: {
      capable: true,
      statusBarStyle: "black-translucent",
      ...(brand && brand.name !== "Studio" ? { title: brand.name } : {}),
    },
  };
}

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  // Cờ tính năng không phụ thuộc người dùng (đọc bằng service-role, tự nuốt lỗi)
  // — khởi động NGAY để chạy chồng lên các bước xác thực bên dưới thay vì đợi
  // tới cuối layout mới bắt đầu.
  const flagsP = getFeatureFlags();
  const user = await getSessionUser();

  if (!user) redirect("/login");
  // MFA và hồ sơ không phụ thuộc nhau → hỏi song song. Cần MFA thì hồ sơ đọc
  // thừa một lần, vô hại (RLS chỉ trả dòng của chính mình).
  const [mfa, profile0] = await Promise.all([needsMfa(), getProfileById(user.id)]);
  // Đã bật xác thực 2 lớp mà phiên mới qua mật khẩu → nhập mã trước đã.
  if (mfa) redirect("/login/mfa");

  let profile = profile0;

  // Detect expired trial BEFORE the downgrade resets the plan column.
  const trialJustExpired =
    profile?.role !== "admin" &&
    profile?.plan_cycle === "trial" &&
    profile?.plan !== "free" &&
    effectivePlan(profile?.plan, profile?.plan_expires_at) === "free";
  // Cron hạ gói (api/cron/plan-expiry) có thể đã hạ trước khi người dùng mở
  // dashboard: nó đánh dấu plan_cycle = 'trial_expired' để băng thông báo vẫn
  // hiện được một lần — không còn biết gói cũ nên hiện chữ chung "dùng thử".
  const trialExpiredByCron = profile?.role !== "admin" && profile?.plan_cycle === "trial_expired";
  const expiredTrialPlan = trialJustExpired ? (profile!.plan as string) : trialExpiredByCron ? "trial" : null;

  // Auto-downgrade an expired paid plan back to free (resets the synced limits).
  if (profile && profile.role !== "admin" && effectivePlan(profile.plan, profile.plan_expires_at) === "free" && profile.plan !== "free") {
    const patch = { ...planProfilePatch("free"), plan_cycle: null, plan_expires_at: null };
    // Cột plan* là cột nhạy cảm — chỉ service-role được ghi (xem grant ở schema C1).
    await createAdminClient().from("profiles").update(patch).eq("id", user.id);
    profile = { ...profile, ...patch };
  } else if (profile && trialExpiredByCron) {
    // Đã hiện băng thông báo ở lượt này → xoá dấu để không hiện lại mãi.
    await createAdminClient().from("profiles").update({ plan_cycle: null }).eq("id", user.id);
    profile = { ...profile, plan_cycle: null };
  }

  // Authenticated but no profile row (e.g. the account was created before
  // schema.sql ran, so the new-user trigger never created a profile).
  // Don't bounce to /login — that loops. Explain how to fix it.
  if (!profile) {
    return (
      <div className="flex min-h-screen items-center justify-center px-6 text-center">
        <div className="card max-w-lg p-8">
          <h1 className="font-serif text-2xl font-medium">Chưa có hồ sơ cho tài khoản này</h1>
          <p className="mt-2 text-sm" style={{ color: "var(--text2)" }}>
            Bạn đã đăng nhập với <b>{user.email}</b> nhưng chưa có hàng trong bảng{" "}
            <code>profiles</code>. Chạy lệnh sau trong Supabase SQL Editor để tạo
            &amp; cấp quyền admin:
          </p>
          <pre className="mt-4 overflow-x-auto rounded-lg p-4 text-left text-xs" style={{ background: "var(--surface2)", border: "1px solid var(--border)" }}>
{`insert into public.profiles (id, email, role, is_active, full_name)
select id, email, 'admin', true, 'Admin'
from auth.users where email = '${user.email}'
on conflict (id) do update set role='admin', is_active=true;`}
          </pre>
          <a href="/dashboard" className="btn-ghost mt-5">Tải lại</a>
        </div>
      </div>
    );
  }

  if (!profile.is_active) {
    return (
      <div className="flex min-h-screen items-center justify-center px-6 text-center">
        <div className="card max-w-md p-8">
          <h1 className="text-lg font-medium text-accent">
            Tài khoản chưa được kích hoạt
          </h1>
          <p className="mt-2 text-sm text-accent-muted">
            Account pending activation. Vui lòng liên hệ quản trị viên để được
            cấp quyền truy cập.
          </p>
        </div>
      </div>
    );
  }

  // Bảo trì khu quản trị: chặn toàn bộ /dashboard tới mốc trong @/lib/maintenance.
  // Admin vẫn vào được để xử lý. Trang chủ và mọi trang khách (site studio,
  // album, thiệp, form, báo giá…) nằm ngoài layout này nên không bị ảnh hưởng.
  if (MAINTENANCE_UNTIL && maintenanceActive() && profile.role !== "admin") {
    return (
      <MaintenanceScreen
        untilIso={MAINTENANCE_UNTIL}
        untilLabel={MAINTENANCE_UNTIL_LABEL}
        reason={MAINTENANCE_REASON}
      />
    );
  }

  // The header shows a focused menu per subdomain: just the compress tool on
  // img.mstudo.com, the studio-management nav on studio.mstudo.com.
  const host = (await headers()).get("host")?.split(":")[0] ?? "";
  const kind: "app" | "img" | "admin" =
    process.env.NEXT_PUBLIC_IMG_HOST && host === process.env.NEXT_PUBLIC_IMG_HOST
      ? "img"
      : process.env.NEXT_PUBLIC_ADMIN_HOST && host === process.env.NEXT_PUBLIC_ADMIN_HOST
      ? "admin"
      : "app";

  // Staff belong to a full Studio account, so they inherit the full tier;
  // otherwise it's derived from the user's own plan (matches DashboardHeader).
  const tier = profile.studio_owner_id
    ? "full"
    : studioTier(effectivePlan(profile.plan, profile.plan_expires_at), profile.role === "admin");
  const showFooter = tier !== "none";
  const actingRole = profile.studio_owner_id
    ? (profile.studio_role ?? "staff")
    : profile.role === "admin" ? "admin" : "owner";
  // Tự quét khuôn mặt trên máy studio khi đang mở dashboard: chỉ giao diện mới,
  // chỉ CHỦ tài khoản (album thuộc chủ; nhân viên không có album riêng), chỉ gói
  // có tìm theo khuôn mặt. Xem @/components/v2/FaceAutoScan.
  const tuQuetMat =
    !profile.studio_owner_id &&
    planAllowsFaceSearch(effectivePlan(profile.plan, profile.plan_expires_at), profile.role === "admin");

  // Hai truy vấn này KHÔNG phụ thuộc nhau — chạy song song, vì layout dựng lại ở
  // MỌI lần chuyển màn trong khu quản lý nên một round-trip thừa là thừa ở khắp
  // nơi.
  //   • flags: cờ "Sắp ra mắt" + khoá menu với người thường.
  //   • branchScope: chi nhánh đang xem, nạp một lần ở layout rồi đưa xuống
  //     topbar để mỗi màn khỏi tự truy vấn lại chỉ để vẽ ô chọn. Studio chưa
  //     khai chi nhánh (hoặc chưa chạy migration) → enabled = false.
  const owner = profile.studio_owner_id ?? profile.id;
  const [flags, branchScope] = await Promise.all([
    flagsP,
    tier === "none"
      ? Promise.resolve({ branches: [], selected: null, enabled: false, locked: false })
      // Ở layout, `profile` là dòng của CHÍNH người đang đăng nhập (không đi qua
      // requireStudio), nên chi nhánh của họ nằm ngay ở studio_branch_id.
      : getBranchScope(owner as string, profile.studio_branch_id as string | null, actingRole),
  ]);
  const comingSoon = comingSoonNav(flags);
  // Giao diện mới (thử nghiệm): cờ ui_v2 quyết định AI được dùng, cookie là lựa
  // chọn của từng người. Đọc ở server để vẽ đúng khung ngay lần đầu, không nháy.
  const [ui, jar] = await Promise.all([getUiState(), cookies()]);
  const accent = accentKey(jar.get(ACCENT_COOKIE)?.value);
  const navPins = parseNavPins(jar.get(NAV_PINS_COOKIE)?.value);
  // Chưa xuất bản (ẩn hoàn toàn với non-admin, không hiện cả nhãn "Sắp ra mắt").
  const hiddenNav = desktopHidden(flags) ? ["/dashboard/studio/desktop"] : [];
  // Thẻ giới thiệu MStudo Desktop (hiện một lần): chỉ CHỦ tài khoản gói Studio /
  // Photographer Plus — đúng những gói app cho vào — và chỉ khi app đã xuất bản.
  const moiDesktop = !profile.studio_owner_id && (tier === "full" || tier === "plus") && !desktopHidden(flags);

  return (
    <div className="min-h-screen">
      <Suspense fallback={null}>
        {/* `tier` để thanh tiến độ mang màu của khu đang mở (xanh trong khu
            studio, vàng ngoài đó) — nó nằm NGOÀI .studio-shell nên không tự
            thừa hưởng token màu. Xem @/lib/studio-shell-paths. */}
        <NavProgress tier={tier} color={ui.active ? accentHex(accent) : undefined} />
      </Suspense>
      {/* Nhớ trang trước để nút "← Quay lại" về đúng chỗ — @/lib/nav-history. */}
      <NavHistoryTracker />
      {expiredTrialPlan && <TrialExpiredBanner expiredPlan={expiredTrialPlan} />}
      <DashboardChrome
        profile={chromeProfile(profile as Profile)}
        kind={kind}
        tier={tier}
        role={actingRole}
        showFooter={showFooter}
        comingSoon={comingSoon}
        hiddenNav={hiddenNav}
        branches={branchScope.branches.map((b) => ({ id: b.id, name: b.name, code: b.code, active: b.active }))}
        branchSelected={branchScope.selected}
        branchCookie={branchScope.enabled ? BRANCH_COOKIE : undefined}
        branchLocked={branchScope.locked}
        ui={ui}
        accent={accent}
        navPins={navPins}
      >
        {children}
        {ui.active && tuQuetMat && <FaceAutoScan />}
      </DashboardChrome>
      <AnnouncementPopup />
      <ProductTour />
      {moiDesktop && <DesktopWelcome />}
      {/* Ghi nhận "tài khoản này vừa mở app" — không hiện gì trên màn hình. */}
      <ActivityPing />
    </div>
  );
}

/**
 * Chỉ những cột khung dashboard thật sự đọc (xem ChromeProfile). Viết tường minh
 * từng trường — KHÔNG `...profile` — để thêm cột bí mật vào profiles về sau
 * cũng không tự chảy xuống trình duyệt.
 */
function chromeProfile(p: Profile): ChromeProfile {
  return {
    id: p.id,
    email: p.email,
    full_name: p.full_name,
    role: p.role,
    plan: p.plan,
    plan_expires_at: p.plan_expires_at,
    studio_owner_id: p.studio_owner_id,
    studio_role: p.studio_role,
  };
}
