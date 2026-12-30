import { NextResponse, type NextRequest } from "next/server";
import { connectStudioDrive, desktopFromState, ownerFromState } from "@/lib/studio-drive";
import { createAdminClient } from "@/lib/supabase/admin";
import { sessionActsFor } from "@/lib/auth-guards";

export const dynamic = "force-dynamic";

/** Google OAuth callback cho luồng kết nối Drive của studio. state = ký(ownerId). */
export async function GET(req: NextRequest) {
  const { searchParams } = req.nextUrl;
  const code = searchParams.get("code");
  const state = searchParams.get("state");
  const error = searchParams.get("error");
  const ownerId = ownerFromState(state);
  // Quay về ĐÚNG trang có thẻ kết nối Drive (trang này đọc ?drive=… để hiện
  // thông báo). Trước đây trả về /dashboard/studio/desktop — trang đó không đọc
  // tham số nên kết nối xong không thấy báo gì.
  const back = (q: string) => NextResponse.redirect(new URL(`/dashboard/studio/drive-sync?${q}`, req.url));

  // Kết nối mở từ app MStudo Desktop (trình duyệt có thể chưa đăng nhập mstudo).
  const desk = desktopFromState(state);
  if (desk) return desktopCallback(req, desk, code, error);

  if (error || !code || !ownerId) return back("drive=error");
  if (!(await sessionActsFor(ownerId))) return back("drive=error");
  try {
    await connectStudioDrive(ownerId, code);
    return back("drive=connected");
  } catch {
    return back("drive=error");
  }
}

/** Trang báo kết quả cho luồng mở từ app desktop — studio quay lại app. */
function page(ok: boolean, msg: string) {
  const html = `<!doctype html><html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>MStudo Desktop · Google Drive</title>
<style>body{font-family:system-ui,-apple-system,Segoe UI,sans-serif;background:#f6f5f1;color:#1f2937;display:grid;place-items:center;min-height:100vh;margin:0}
.c{background:#fff;border:1px solid #e5e2da;border-radius:16px;padding:28px 32px;max-width:420px;text-align:center}
h1{font-size:18px;margin:8px 0}p{color:#6b7280;font-size:14px;line-height:1.5}.i{font-size:34px;color:${ok ? "#1f9d55" : "#c2410c"}}</style></head>
<body><div class="c"><div class="i">${ok ? "✓" : "!"}</div><h1>${ok ? "Đã kết nối Google Drive" : "Chưa kết nối được Google Drive"}</h1><p>${msg}</p></div></body></html>`;
  return new NextResponse(html, { status: ok ? 200 : 400, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/**
 * Hỏi lại trước khi nối Drive cho app desktop. Trình duyệt ở đây có thể chưa đăng
 * nhập mstudo nên không đối chiếu được phiên: ai đó gửi link kết nối CỦA HỌ cho
 * người khác bấm là Drive người kia bị nối vào studio họ. Vì vậy phải nói rõ tên
 * studio và chờ một lần bấm.
 */
function confirmPage(req: NextRequest, studio: string) {
  const url = new URL(req.url);
  url.searchParams.set("ok", "1");
  const html = `<!doctype html><html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer"><title>MStudo Desktop · Google Drive</title>
<style>body{font-family:system-ui,-apple-system,Segoe UI,sans-serif;background:#f6f5f1;color:#1f2937;display:grid;place-items:center;min-height:100vh;margin:0}
.c{background:#fff;border:1px solid #e5e2da;border-radius:16px;padding:28px 32px;max-width:420px;text-align:center}
h1{font-size:18px;margin:8px 0}p{color:#6b7280;font-size:14px;line-height:1.5}b{color:#1f2937}a{display:inline-block;margin-top:8px;padding:12px 20px;border-radius:10px;background:#1f2937;color:#fff;text-decoration:none;font-size:15px;font-weight:600}</style></head>
<body><div class="c"><h1>Kết nối Google Drive này với studio “${esc(studio)}”?</h1><p>Studio <b>${esc(studio)}</b> sẽ lưu và đọc ảnh trên Drive bạn vừa chọn. Không phải studio của bạn thì đóng trang này.</p><a href="${esc(url.pathname + url.search)}">Đúng, kết nối</a></div></body></html>`;
  return new NextResponse(html, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Referrer-Policy": "no-referrer", "X-Frame-Options": "DENY" } });
}

async function desktopCallback(req: NextRequest, desk: { ownerId: string; deviceId: string }, code: string | null, error: string | null) {
  if (error || !code) return page(false, "Google chưa cấp quyền. Quay lại MStudo Desktop và bấm “Kết nối Google Drive” lần nữa.");
  // Máy đã bị thu hồi (ngắt kết nối) trong 10 phút đó → không nhận.
  const db = createAdminClient();
  const { data: dev } = await db.from("desktop_devices").select("owner_id, revoked_at").eq("id", desk.deviceId).maybeSingle();
  if (!dev || dev.revoked_at || dev.owner_id !== desk.ownerId) return page(false, "Máy này không còn kết nối với tài khoản studio.");
  if (req.nextUrl.searchParams.get("ok") !== "1") {
    const { data: p } = await db.from("profiles").select("studio_brand_name, full_name, email").eq("id", desk.ownerId).maybeSingle();
    return confirmPage(req, (p?.studio_brand_name || p?.full_name || p?.email || "không rõ tên") as string);
  }
  try {
    await connectStudioDrive(desk.ownerId, code);
    return page(true, "Quay lại MStudo Desktop — app tự nhận trong vài giây. Có thể đóng trang này.");
  } catch {
    return page(false, "Google không trả quyền dùng lâu dài. Thử lại, và nếu Google hỏi thì chọn đúng tài khoản rồi tích đủ quyền Drive.");
  }
}
