import { NextResponse } from "next/server";
import { requireDesktopOwner, studioDriveAllowed } from "@/lib/desktop/auth";
import { studioDriveAuthUrl, studioDriveAuthUrlDesktop, studioDriveStatus } from "@/lib/studio-drive";

export const dynamic = "force-dynamic";

/**
 * Kết nối Google Drive của studio NGAY TỪ APP DESKTOP.
 * GET → { configured, connected, url } — app mở `url` bằng trình duyệt mặc
 * định; Google trả về /api/studio/drive/callback (state ký kèm máy này), máy
 * chủ lưu quyền rồi hiện trang "quay lại app". App hỏi lại GET để biết đã xong.
 * `account` = tài khoản Google đang dùng ({ email, name }) để studio biết.
 */
export async function GET(req: Request) {
  const auth = await requireDesktopOwner(req);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
  // Drive của studio chỉ có ở gói Studio: Photographer Plus dùng app với ảnh trên máy.
  if (!studioDriveAllowed(auth)) {
    return NextResponse.json({ configured: true, connected: false, account: null, url: null, planLocked: true }, { headers: { "Cache-Control": "no-store" } });
  }
  const st = await studioDriveStatus(auth.ownerId, { withAccount: true });
  let url: string | null = null;
  if (st.configured) url = auth.deviceId ? studioDriveAuthUrlDesktop(auth.ownerId, auth.deviceId) : studioDriveAuthUrl(auth.ownerId);
  return NextResponse.json({ configured: st.configured, connected: st.connected, account: st.account ?? null, url }, { headers: { "Cache-Control": "no-store" } });
}
