import "server-only";
import { after } from "next/server";
import { createHmac, randomBytes } from "crypto";
import { createAdminClient } from "@/lib/supabase/admin";
import { contractBaseName } from "@/lib/desktop/contract-doc";
import { adminDriveUploadCtx } from "@/lib/mstudo-drive";
import { coverImageUrl } from "@/lib/drive";
import { chunk, fetchAllPhotos } from "@/lib/photos";
import { trashOwnedThumbs } from "@/lib/thumb-owner";
import { placeThumbs } from "@/lib/thumb-places";
import { cleanPending, livePending, localFolderName, pendingOf, type LinkMode, type PendingCount } from "@/lib/local-album-core";
export { cleanPending, livePending, type PendingCount };

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * ALBUM TỪ MÁY STUDIO (MStudo Desktop 1.4) — phía máy chủ.
 *
 * Ảnh KHÔNG BAO GIỜ đi qua Vercel: trình duyệt khách → Cloudflare → máy studio
 * (cloudflared + máy chủ ảnh nhỏ trong app). Máy chủ mstudo chỉ:
 *  - tạo Cloudflare Tunnel + tên miền con cố định cho studio (1 lần);
 *  - lưu bản đồ drive_file_id → đường dẫn ảnh trên máy cho từng album;
 *  - ký link ảnh theo album (HMAC) để máy studio chỉ trả ảnh của album đã đăng ký;
 *  - studio TẮT đồng bộ Drive: tạo phiên tải lên Drive mstudo cho ẢNH THU NHỎ dự
 *    phòng (byte do app tải thẳng lên Google).
 * Xem supabase/migrations/album_may_studio.sql và docs/desktop-cong-cu-anh.md.
 */

/** Cổng máy chủ ảnh trên máy studio (cloudflared trỏ vào 127.0.0.1:PORT). */
export const LOCAL_PORT = 47811;

const CF_TOKEN = process.env.CLOUDFLARE_API_TOKEN || "";
const CF_ACCOUNT = process.env.CLOUDFLARE_ACCOUNT_ID || "";
const CF_ZONE = process.env.CLOUDFLARE_ZONE_ID || "";
/** Tên miền gốc cho máy studio, vd "mstudo.vn" → sa-xxxx.mstudo.vn (MỘT cấp, Universal SSL phủ được). */
const LOCAL_DOMAIN = (process.env.LOCAL_ALBUM_DOMAIN || "").replace(/^\.+|\.+$/g, "");

export function tunnelConfigured(): boolean {
  return !!(CF_TOKEN && CF_ACCOUNT && CF_ZONE && LOCAL_DOMAIN);
}

export type StudioLocalRow = {
  owner_id: string;
  drive_sync: boolean;
  link_mode: LinkMode;
  folder_format: string | null;
  folder_format_at: string | null;
  device_id: string | null;
  device_name: string | null;
  hostname: string | null;
  tunnel_id: string | null;
  tunnel_token: string | null;
  dns_record_id: string | null;
  secret: string | null;
};

/** Bảng chưa tạo (chưa chạy migration) — mọi chỗ đọc đều coi như "chưa bật". */
export function missingTable(err: unknown): boolean {
  const e = err as { code?: string; message?: string } | null;
  return !!e && (e.code === "42P01" || e.code === "PGRST205" || /does not exist|Could not find the table/i.test(e.message || ""));
}

export async function loadStudioLocal(db: any, ownerId: string): Promise<StudioLocalRow | null> {
  const { data, error } = await db.from("studio_local").select("*").eq("owner_id", ownerId).maybeSingle();
  if (error) return null;
  return (data as StudioLocalRow) ?? null;
}

/** Phần cài đặt được phép gửi ra giao diện (KHÔNG có token tunnel / khoá ký). */
export function publicSettings(row: StudioLocalRow | null) {
  return {
    driveSync: row?.drive_sync ?? true,
    linkMode: (row?.link_mode ?? "drive") as LinkMode,
    folderFormat: row?.folder_format ?? null,
    folderFormatAt: row?.folder_format_at ?? null,
    device: row?.device_id ? { id: row.device_id, name: row.device_name || "" } : null,
    hostname: row?.hostname ?? null,
    tunnelReady: !!row?.tunnel_id,
  };
}

/** Khoá ký link ảnh của MỘT album (máy studio tính lại y hệt bằng cùng khoá). */
export function albumToken(secretHex: string, albumId: string): string {
  return createHmac("sha256", Buffer.from(secretHex, "hex")).update(`album:${albumId}`).digest("hex").slice(0, 32);
}

// ─── Tên thư mục hợp đồng theo định dạng studio chọn ──────────────────────

/**
 * Tên thư mục hợp đồng. Định dạng studio chọn CHỈ áp dụng cho hợp đồng tạo SAU
 * lúc đặt định dạng; tên đã tính thì chốt lại trong contract_local (đổi định
 * dạng sau này không làm thư mục cũ đổi tên → không lệch máy ↔ Drive).
 */
export async function contractFolderName(db: any, ownerId: string, contract: { id: string } & Record<string, any>): Promise<string> {
  const fallback = contractBaseName(contract as any);
  const { data: cl, error } = await db.from("contract_local").select("folder_name").eq("contract_id", contract.id).maybeSingle();
  if (error) return fallback; // chưa chạy migration
  if (cl?.folder_name) return cl.folder_name as string;
  const st = await loadStudioLocal(db, ownerId);
  if (!st?.folder_format || !st.folder_format_at) return fallback;
  let created = contract.created_at as string | undefined;
  let c = contract;
  if (!created || !("client_name" in contract)) {
    const { data } = await db
      .from("studio_contracts")
      .select("id, code, title, client_name, client_phone, event_date, created_at")
      .eq("id", contract.id)
      .maybeSingle();
    if (!data) return fallback;
    c = { ...contract, ...data };
    created = data.created_at as string;
  }
  if (!created || Date.parse(created) < Date.parse(st.folder_format_at)) return fallback;
  const name = localFolderName(st.folder_format, c as any) || fallback;
  await db
    .from("contract_local")
    .upsert({ contract_id: contract.id, owner_id: ownerId, folder_name: name, updated_at: new Date().toISOString() }, { onConflict: "contract_id" });
  return name;
}

/** Hợp đồng này dùng link máy studio hay link Drive (riêng hợp đồng đè mặc định). */
export async function contractLinkMode(db: any, ownerId: string, contractId: string, st?: StudioLocalRow | null): Promise<LinkMode> {
  const s = st === undefined ? await loadStudioLocal(db, ownerId) : st;
  const { data } = await db.from("contract_local").select("link_mode").eq("contract_id", contractId).maybeSingle();
  const m = (data?.link_mode as LinkMode | null) ?? s?.link_mode ?? "drive";
  return m === "local" ? "local" : "drive";
}

// ─── Cloudflare Tunnel ─────────────────────────────────────────────────────

async function cf(path: string, init: RequestInit = {}): Promise<any> {
  const res = await fetch(`https://api.cloudflare.com/client/v4${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${CF_TOKEN}`, "Content-Type": "application/json", ...(init.headers || {}) },
    cache: "no-store",
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok || j?.success === false) {
    const msg = j?.errors?.[0]?.message || `HTTP ${res.status}`;
    throw new Error(`cloudflare: ${msg}`);
  }
  return j.result;
}

/**
 * Tạo tunnel (cấu hình do Cloudflare giữ) → trỏ tên miền con về máy chủ ảnh
 * 127.0.0.1:LOCAL_PORT trên máy studio → bản ghi CNAME → token chạy cloudflared.
 * Lỗi giữa chừng thì dọn những gì đã tạo.
 */
async function provisionTunnel(ownerId: string): Promise<{ tunnel_id: string; tunnel_token: string; hostname: string; dns_record_id: string }> {
  const label = `sa-${randomBytes(5).toString("hex")}`;
  const hostname = `${label}.${LOCAL_DOMAIN}`;
  const tunnel = await cf(`/accounts/${CF_ACCOUNT}/cfd_tunnel`, {
    method: "POST",
    body: JSON.stringify({ name: `mstudo-${ownerId.slice(0, 8)}-${label}`, config_src: "cloudflare" }),
  });
  const tunnelId = tunnel.id as string;
  try {
    await cf(`/accounts/${CF_ACCOUNT}/cfd_tunnel/${tunnelId}/configurations`, {
      method: "PUT",
      body: JSON.stringify({
        config: {
          ingress: [
            { hostname, service: `http://127.0.0.1:${LOCAL_PORT}`, originRequest: { connectTimeout: 10, noTLSVerify: false } },
            { service: "http_status:404" },
          ],
        },
      }),
    });
    const dns = await cf(`/zones/${CF_ZONE}/dns_records`, {
      method: "POST",
      body: JSON.stringify({ type: "CNAME", name: hostname, content: `${tunnelId}.cfargotunnel.com`, proxied: true, comment: "mstudo album may studio" }),
    });
    const token = await cf(`/accounts/${CF_ACCOUNT}/cfd_tunnel/${tunnelId}/token`);
    return { tunnel_id: tunnelId, tunnel_token: String(token), hostname, dns_record_id: dns.id as string };
  } catch (e) {
    await cf(`/accounts/${CF_ACCOUNT}/cfd_tunnel/${tunnelId}?cascade=true`, { method: "DELETE" }).catch(() => undefined);
    throw e;
  }
}

async function deleteTunnel(row: StudioLocalRow): Promise<void> {
  if (!tunnelConfigured()) return;
  if (row.dns_record_id) await cf(`/zones/${CF_ZONE}/dns_records/${row.dns_record_id}`, { method: "DELETE" }).catch(() => undefined);
  if (row.tunnel_id) {
    // Xoá kết nối đang mở trước (máy studio có thể còn chạy) rồi mới xoá tunnel.
    await cf(`/accounts/${CF_ACCOUNT}/cfd_tunnel/${row.tunnel_id}/connections`, { method: "DELETE" }).catch(() => undefined);
    await cf(`/accounts/${CF_ACCOUNT}/cfd_tunnel/${row.tunnel_id}?cascade=true`, { method: "DELETE" }).catch(() => undefined);
  }
}

export type RegisterResult =
  | { ok: true; hostname: string; tunnelToken: string; secret: string; port: number }
  | { ok: false; status: number; error: string; deviceName?: string | null };

/**
 * Chọn máy này làm MÁY CHÍNH chứa ảnh (quyết định #10: chỉ 1 máy, không đổi —
 * muốn đổi thì "Làm lại" để xoá rồi chọn lại). Gọi lại từ chính máy chính thì
 * trả lại đúng thông tin cũ (app cài lại / mất cấu hình).
 */
export async function registerMainDevice(ownerId: string, deviceId: string, deviceName: string): Promise<RegisterResult> {
  if (!tunnelConfigured()) return { ok: false, status: 503, error: "tunnel_not_configured" };
  const db = createAdminClient();
  const row = await loadStudioLocal(db, ownerId);
  if (row?.device_id && row.device_id !== deviceId) {
    return { ok: false, status: 409, error: "other_main_device", deviceName: row.device_name };
  }
  if (row?.device_id === deviceId && row.tunnel_id && row.tunnel_token && row.hostname && row.secret) {
    return { ok: true, hostname: row.hostname, tunnelToken: row.tunnel_token, secret: row.secret, port: LOCAL_PORT };
  }
  const t = await provisionTunnel(ownerId);
  const secret = row?.secret || randomBytes(32).toString("hex");
  const now = new Date().toISOString();
  const { error } = await db.from("studio_local").upsert(
    { owner_id: ownerId, device_id: deviceId, device_name: deviceName.slice(0, 80), secret, ...t, updated_at: now },
    { onConflict: "owner_id" }
  );
  if (error) {
    await deleteTunnel({ ...(row as StudioLocalRow), ...t } as StudioLocalRow);
    return { ok: false, status: missingTable(error) ? 503 : 500, error: missingTable(error) ? "migration_missing" : error.message };
  }
  return { ok: true, hostname: t.hostname, tunnelToken: t.tunnel_token, secret, port: LOCAL_PORT };
}

/**
 * "Làm lại": xoá tunnel + bỏ máy chính. Album đang dùng link máy studio tạm lùi
 * về ảnh trên Drive cho tới khi máy mới đăng ký và đăng ảnh lại (khoá ký đổi).
 */
export async function resetMainDevice(ownerId: string): Promise<void> {
  const db = createAdminClient();
  const row = await loadStudioLocal(db, ownerId);
  if (!row) return;
  await deleteTunnel(row);
  await db
    .from("studio_local")
    .update({ device_id: null, device_name: null, hostname: null, tunnel_id: null, tunnel_token: null, dns_record_id: null, secret: null, updated_at: new Date().toISOString() })
    .eq("owner_id", ownerId);
  await db.from("album_local").delete().eq("owner_id", ownerId);
}

// ─── Ảnh thu nhỏ dự phòng trên Drive mstudo (studio TẮT đồng bộ Drive) ─────

/** Ảnh thu nhỏ thuộc về: một hợp đồng, hoặc một album tạo từ thư mục (không hợp đồng). */
export type ThumbTarget = { contractId: string } | { albumId: string };

async function thumbFolder(db: any, ownerId: string, target: ThumbTarget, ctx: NonNullable<Awaited<ReturnType<typeof adminDriveUploadCtx>>>): Promise<string> {
  if ("albumId" in target) return folderAlbumThumbFolder(db, ownerId, target.albumId, ctx);
  const contractId = target.contractId;
  const { data } = await db.from("contract_local").select("thumb_folder_id").eq("contract_id", contractId).maybeSingle();
  const old = data?.thumb_folder_id as string | undefined;
  if (old) {
    const alive = await ctx.drive.files
      .get({ fileId: old, fields: "id, trashed" })
      .then((r) => !!r.data.id && !r.data.trashed)
      .catch(() => false);
    if (alive) return old;
  }
  const res = await ctx.drive.files.create({
    requestBody: { name: `thu-nho ${contractId}`, mimeType: "application/vnd.google-apps.folder", parents: [ctx.folderId] },
    fields: "id",
  });
  const id = res.data.id as string;
  // Cả thư mục "ai có link xem được" → file bên trong thừa hưởng, khỏi đặt quyền từng ảnh.
  await ctx.drive.permissions.create({ fileId: id, requestBody: { role: "reader", type: "anyone" } });
  await db
    .from("contract_local")
    .upsert({ contract_id: contractId, owner_id: ownerId, thumb_folder_id: id, updated_at: new Date().toISOString() }, { onConflict: "contract_id" });
  // Sổ để cron dọn khi hợp đồng bị xoá (xem cleanupLocalThumbs).
  await db.from("local_thumb_folders").upsert({ folder_id: id, owner_id: ownerId, contract_id: contractId }, { onConflict: "folder_id" });
  return id;
}

type DriveCtx = NonNullable<Awaited<ReturnType<typeof adminDriveUploadCtx>>>;

const driveAlive = (ctx: DriveCtx, id: string) =>
  ctx.drive.files
    .get({ fileId: id, fields: "id, trashed" })
    .then((r) => !!r.data.id && !r.data.trashed)
    .catch(() => false);

/** Thư mục ảnh thu nhỏ của album tạo từ thư mục: tra sổ local_thumb_albums. */
async function folderAlbumThumbFolder(db: any, ownerId: string, albumId: string, ctx: DriveCtx): Promise<string> {
  const { data } = await db.from("local_thumb_albums").select("folder_id").eq("album_id", albumId).limit(1).maybeSingle();
  const old = data?.folder_id as string | undefined;
  if (old && (await driveAlive(ctx, old))) return old;
  const res = await ctx.drive.files.create({
    requestBody: { name: `thu-nho album ${albumId}`, mimeType: "application/vnd.google-apps.folder", parents: [ctx.folderId] },
    fields: "id",
  });
  const id = res.data.id as string;
  await ctx.drive.permissions.create({ fileId: id, requestBody: { role: "reader", type: "anyone" } });
  // contract_id null: cron dọn khi album bị xoá (không còn album nào dùng).
  await db.from("local_thumb_folders").upsert({ folder_id: id, owner_id: ownerId, contract_id: null }, { onConflict: "folder_id" });
  await db.from("local_thumb_albums").upsert({ folder_id: id, album_id: albumId }, { onConflict: "folder_id,album_id" });
  return id;
}

/** Album tạo từ thư mục (không hợp đồng) của studio này? */
export async function isFolderAlbum(db: any, ownerId: string, albumId: unknown): Promise<boolean> {
  if (typeof albumId !== "string" || !/^[0-9a-f-]{36}$/i.test(albumId)) return false;
  const { data } = await db.from("album_local").select("owner_id, contract_id").eq("album_id", albumId).maybeSingle();
  return !!data && data.owner_id === ownerId && !data.contract_id;
}

/** Tối đa mỗi lượt xin phiên tải lên (app gọi nhiều lượt). */
export const MAX_SESSIONS = 50;

/**
 * Tạo phiên tải lên (resumable) trên Drive mstudo cho từng ảnh thu nhỏ. App
 * desktop PUT thẳng byte vào địa chỉ phiên — địa chỉ đó chỉ ghi được ĐÚNG 1 file
 * vào đúng thư mục, không lộ quyền Drive nào khác.
 */
export async function thumbUploadSessions(
  ownerId: string,
  target: ThumbTarget,
  names: string[],
  /** Mục (thư mục con) của từng ảnh — ảnh thu nhỏ vào thư mục con tương ứng trên Drive mstudo. */
  places?: ({ role: "selection" | "delivery"; section: string } | null)[]
): Promise<{ sessions: (string | null)[] } | { error: string }> {
  const ctx = await adminDriveUploadCtx();
  if (!ctx) return { error: "mstudo_drive_not_connected" };
  const db = createAdminClient();
  const root = await thumbFolder(db, ownerId, target, ctx);
  const folders = new Map<string, string>();
  for (const pl of places ?? []) {
    if (!pl) continue;
    const key = sectionFolderName(pl.role, pl.section);
    if (!folders.has(key)) folders.set(key, (await sectionFolder(ctx, root, key, true)) as string);
  }
  const one = async (name: string, i: number): Promise<string | null> => {
    const pl = places?.[i];
    const folder = pl ? folders.get(sectionFolderName(pl.role, pl.section)) ?? root : root;
    const res = await fetch("https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${ctx.accessToken}`,
        "Content-Type": "application/json; charset=UTF-8",
        "X-Upload-Content-Type": "image/jpeg",
      },
      body: JSON.stringify({ name: name.slice(0, 200), parents: [folder] }),
      cache: "no-store",
    });
    return res.ok ? res.headers.get("location") : null;
  };
  const sessions: (string | null)[] = [];
  const list = names.slice(0, MAX_SESSIONS);
  // 25 phiên cùng lúc: một đợt 50 ảnh xong trong ~2 lượt gọi Drive thay vì 5 —
  // app chờ ít hơn giữa hai đợt (vẫn dưới hạn mức gọi Drive mỗi người dùng).
  for (let i = 0; i < list.length; i += 25) {
    sessions.push(...(await Promise.all(list.slice(i, i + 25).map((n, k) => one(n, i + k).catch(() => null)))));
  }
  return { sessions };
}

// ─── Mục album = thư mục con trên máy ─────────────────────────────────────────

/** Tên mục an toàn (tên thư mục con trên máy). */
export function cleanSection(s: unknown): string | null {
  if (typeof s !== "string") return null;
  const v = s.replace(/[\u0000-\u001f]/g, "").trim().slice(0, 100);
  return v || null;
}

/** Thư mục con trên Drive mstudo cho ảnh thu nhỏ của một mục (album chọn / giao tách riêng). */
const sectionFolderName = (role: "selection" | "delivery", section: string) => `${role === "delivery" ? "giao" : "chon"} · ${section}`.slice(0, 200);
const FOLDER_MIME = "application/vnd.google-apps.folder";
const driveQ = (v: string) => v.replace(/\\/g, "\\\\").replace(/'/g, "\\'");

async function sectionFolder(ctx: DriveCtx, parent: string, name: string, create: boolean): Promise<string | null> {
  const r = await ctx.drive.files.list({
    q: `'${parent}' in parents and name = '${driveQ(name)}' and mimeType = '${FOLDER_MIME}' and trashed = false`,
    fields: "files(id)",
    pageSize: 1,
  });
  const id = r.data.files?.[0]?.id;
  if (id) return id;
  if (!create) return null;
  const res = await ctx.drive.files.create({ requestBody: { name, mimeType: FOLDER_MIME, parents: [parent] }, fields: "id" });
  const nid = res.data.id as string;
  await ctx.drive.permissions.create({ fileId: nid, requestBody: { role: "reader", type: "anyone" } }).catch(() => undefined);
  return nid;
}

/**
 * Mục của album lấy ảnh từ máy = album_sources (giống thư mục con của album
 * Drive): mỗi mục trỏ tới thư mục ảnh thu nhỏ của nó trên Drive mstudo, nên
 * mọi chỗ đọc nguồn (đồng bộ lại, tải thư mục, in…) vẫn chạy đúng.
 * Album thumb là của luồng này → toàn quyền nguồn của nó. Bỏ mục: gỡ ảnh khỏi
 * mục TRƯỚC rồi mới xoá nguồn (photos.source_id xoá dây chuyền — mất ảnh +
 * lượt chọn của khách). Trả tên mục → id nguồn.
 */
async function syncLocalSources(
  db: any,
  ownerId: string,
  albumId: string,
  role: "selection" | "delivery",
  target: ThumbTarget,
  sections: string[]
): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const { data: existing } = await db.from("album_sources").select("id, name, position, drive_url, stage").eq("album_id", albumId);
  const have = (existing ?? []) as { id: string; name: string; position: number; drive_url: string; stage: string | null }[];
  const keep = new Set<string>();
  if (sections.length) {
    const ctx = await adminDriveUploadCtx();
    if (ctx) {
      const root = await thumbFolder(db, ownerId, target, ctx);
      for (let i = 0; i < sections.length; i++) {
        const name = sections[i];
        const folder = await sectionFolder(ctx, root, sectionFolderName(role, name), true);
        const url = `https://drive.google.com/drive/folders/${folder}`;
        const cur = have.find((h) => h.name === name && !keep.has(h.id));
        if (cur) {
          keep.add(cur.id);
          out.set(name, cur.id);
          if (cur.position !== i || cur.drive_url !== url || cur.stage !== role) {
            await db.from("album_sources").update({ position: i, drive_url: url, kind: "folder", stage: role }).eq("id", cur.id);
          }
        } else {
          const { data: ins, error } = await db
            .from("album_sources")
            .insert({ album_id: albumId, name, drive_url: url, kind: "folder", position: i, stage: role })
            .select("id")
            .single();
          if (error) throw new Error(error.message);
          out.set(name, ins.id as string);
        }
      }
    }
  }
  const drop = have.filter((h) => !keep.has(h.id)).map((h) => h.id);
  if (drop.length) {
    await db.from("photos").update({ source_id: null }).eq("album_id", albumId).in("source_id", drop);
    await db.from("album_sources").delete().in("id", drop);
  }
  return out;
}

/** Thứ tự mục theo lần xuất hiện của ảnh (app đã sắp theo tên tự nhiên). */
const sectionsOf = (files: PublishFile[]) => [...new Set(files.map((f) => f.section).filter((x): x is string => !!x))];

async function trashThumbs(db: any, ownerId: string, ids: string[]): Promise<void> {
  if (!ids.length) return;
  const ctx = await adminDriveUploadCtx();
  if (ctx) await trashOwnedThumbs(db, ctx.drive, ownerId, ids.slice(0, 200));
}

// ─── Đăng ảnh lên album ────────────────────────────────────────────────────

export type PublishFile = {
  /** Đường dẫn tương đối trong thư mục hợp đồng, vd "Photo/JPG Goc/IMG_1.JPG". */
  local_id: string;
  role: "selection" | "delivery";
  name: string;
  /** Ảnh thu nhỏ đã tải lên Drive mstudo (chỉ khi studio TẮT đồng bộ Drive). */
  thumb_id?: string | null;
  /** Mục trong album (thư mục con trên máy); null = album một mục. */
  section?: string | null;
};

/** local_id an toàn: tương đối, dấu "/", không "..", không ký tự điều khiển. */
export function cleanLocalId(s: unknown): string | null {
  if (typeof s !== "string") return null;
  const v = s.replace(/\\/g, "/").replace(/^\/+/, "");
  if (!v || v.length > 400 || /[\u0000-\u001f]/.test(v) || v.split("/").some((p) => p === ".." || p === "." || p === "")) return null;
  return v;
}

const nameKey = (n: string) => n.trim().toLowerCase();

export type PublishResult = {
  /** count = ảnh trong album; matched = ảnh album ghép được với file trên máy; local = file trên máy của album. */
  albums: { id: string; role: "selection" | "delivery"; count: number; matched: number; local?: number; token: string; slug: string | null }[];
  fallback: "drive" | "thumb";
  hostname: string;
  /** Vai có ảnh trên máy nhưng CHƯA có album (studio chưa bấm tạo / chưa chọn). */
  waiting?: ("selection" | "delivery")[];
};

/**
 * Ảnh dự phòng khi máy tắt. Hợp đồng ĐÃ có thư mục Drive (tạo lúc còn bật đồng
 * bộ) giữ kiểu Drive — tắt đồng bộ chỉ áp dụng cho hợp đồng chưa có cây Drive,
 * nếu không album Drive cũ sẽ bị thay bằng ảnh thu nhỏ.
 */
export function publishFallback(st: Pick<StudioLocalRow, "drive_sync">, contract: { drive_folder_id?: string | null }): "drive" | "thumb" {
  return st.drive_sync || contract.drive_folder_id ? "drive" : "thumb";
}

type Contract = { id: string; owner_id: string; drive_folder_id?: string | null; title?: string | null; code?: string | null; client_name?: string | null; client_phone?: string | null; event_date?: string | null; selection_album_id?: string | null; gallery_album_id?: string | null };

/**
 * Album dùng ĐỒNG BỘ DRIVE (ảnh đã lên Drive studio qua luồng cũ): chỉ ghép tên
 * file trên máy ↔ ảnh trong album (theo giai đoạn của nguồn) → bản đồ local_id.
 */
async function mapDriveAlbum(
  db: any,
  albumId: string,
  files: PublishFile[]
): Promise<{ rows: { album_id: string; drive_file_id: string; local_id: string }[]; count: number; stages: Set<string> }> {
  const [{ data: sources }, photos] = await Promise.all([
    db.from("album_sources").select("id, stage").eq("album_id", albumId),
    fetchAllPhotos(db, albumId, "drive_file_id, name, source_id"),
  ]);
  const stage = new Map<string, string>(((sources ?? []) as any[]).map((s) => [s.id, s.stage === "delivery" ? "delivery" : "selection"]));
  const byKey = new Map<string, string>();
  const byName = new Map<string, string>();
  for (const f of files) {
    byKey.set(`${f.role}|${nameKey(f.name)}`, f.local_id);
    if (!byName.has(nameKey(f.name))) byName.set(nameKey(f.name), f.local_id);
  }
  const rows: { album_id: string; drive_file_id: string; local_id: string }[] = [];
  for (const p of photos as any[]) {
    const st = p.source_id ? stage.get(p.source_id) : undefined;
    const lid = (st ? byKey.get(`${st}|${nameKey(p.name || "")}`) : undefined) ?? (st ? undefined : byName.get(nameKey(p.name || "")));
    if (lid) rows.push({ album_id: albumId, drive_file_id: p.drive_file_id, local_id: lid });
  }
  return { rows, count: photos.length, stages: new Set(stage.values()) };
}

/**
 * Album KHÔNG đồng bộ Drive: ảnh của album CHÍNH LÀ danh sách trên máy, mỗi ảnh
 * gắn ảnh thu nhỏ trên Drive mstudo làm drive_file_id (mọi tính năng cũ — chọn
 * ảnh, gom mặt, in… — vẫn chạy trên ảnh thu nhỏ khi máy studio tắt).
 */
async function syncThumbAlbum(
  db: any,
  albumId: string,
  files: PublishFile[],
  sources?: Map<string, string>
): Promise<{ rows: { album_id: string; drive_file_id: string; local_id: string }[]; stale: string[]; moved: boolean }> {
  const withThumb = files.filter((f) => f.thumb_id);
  const keep = new Set(withThumb.map((f) => f.thumb_id as string));
  const existing = await fetchAllPhotos(db, albumId, "id, drive_file_id, source_id");
  const stale = (existing as any[]).filter((p) => !keep.has(p.drive_file_id));
  for (const ids of chunk(stale.map((p) => p.id as string), 200)) await db.from("photos").delete().in("id", ids);
  // Có mục: thứ tự theo mục (giống album Drive: vị trí nguồn × 100000 + thứ tự).
  const secIdx = new Map([...(sources?.keys() ?? [])].map((k, i) => [k, i]));
  const rows = withThumb.map((f, i) => {
    const sid = f.section ? sources?.get(f.section) ?? null : null;
    return {
      album_id: albumId,
      drive_file_id: f.thumb_id as string,
      name: f.name,
      position: sid ? (secIdx.get(f.section as string) ?? 0) * 100000 + i : i,
      is_video: false,
      source_id: sid,
    };
  });
  // Ảnh đã có mà đổi mục (thêm / đổi tên thư mục con trên máy) → chuyển file trên Drive theo sau.
  const was = new Map((existing as any[]).map((p) => [p.drive_file_id as string, (p.source_id as string | null) ?? null]));
  const moved = rows.some((r) => was.has(r.drive_file_id) && was.get(r.drive_file_id) !== r.source_id);
  for (const part of chunk(rows, 500)) {
    const { error } = await db.from("photos").upsert(part, { onConflict: "album_id,drive_file_id" });
    if (error) throw new Error(error.message);
  }
  if (withThumb[0]) {
    const { data: al } = await db.from("albums").select("cover_url").eq("id", albumId).maybeSingle();
    const coverId = (al?.cover_url as string | undefined)?.match(/id=([a-zA-Z0-9_-]+)/)?.[1];
    if (!al?.cover_url || (coverId && !keep.has(coverId))) await db.from("albums").update({ cover_url: coverImageUrl(withThumb[0].thumb_id as string) }).eq("id", albumId);
  }
  return {
    rows: withThumb.map((f) => ({ album_id: albumId, drive_file_id: f.thumb_id as string, local_id: f.local_id })),
    stale: stale.map((p) => p.drive_file_id as string),
    moved,
  };
}

/**
 * Chuyển ảnh thu nhỏ trên Drive mstudo sang thư mục của mục mới. App không tải lại
 * ảnh khi đổi mục (tải lại = ảnh mới, mất lượt chọn của khách). Chạy sau khi đã trả
 * lời app; hỏng / hết giờ thì album vẫn đúng, lần đăng sau chuyển tiếp phần còn lại
 * (xem placeThumbs). Route đăng ảnh đặt maxDuration = 300 cho việc này.
 */
async function moveThumbs(ownerId: string, target: ThumbTarget, albumId: string, budgetMs = 200_000): Promise<void> {
  const ctx = await adminDriveUploadCtx();
  if (!ctx) return;
  const db = createAdminClient();
  const { data, error } = await db.from("album_sources").select("id, drive_url").eq("album_id", albumId);
  if (error) return;
  const folder = new Map<string, string>();
  for (const s of (data ?? []) as { id: string; drive_url: string | null }[]) {
    const f = s.drive_url?.match(/folders\/([a-zA-Z0-9_-]+)/)?.[1];
    if (f) folder.set(s.id, f);
  }
  const want = new Map<string, string | null>();
  for (const p of (await fetchAllPhotos(db, albumId, "id, drive_file_id, source_id", { strict: true })) as { drive_file_id: string; source_id: string | null }[]) {
    if (!p.source_id) want.set(p.drive_file_id, null);
    else if (folder.has(p.source_id)) want.set(p.drive_file_id, folder.get(p.source_id) as string);
  }
  const root = await thumbFolder(db, ownerId, target, ctx);
  const r = await placeThumbs(ctx.drive, root, want, budgetMs);
  if (r.left) console.warn(`[local-album] album ${albumId}: còn ${r.left} ảnh thu nhỏ chưa về đúng thư mục, lần đăng sau chuyển tiếp`);
}

async function replaceLocalMap(db: any, albumId: string, rows: { album_id: string; drive_file_id: string; local_id: string }[]): Promise<void> {
  // Ghi trước, xoá phần thừa sau (không xoá sạch rồi ghi lại): album đăng dần mỗi
  // phút một lần — khách mở trang đúng lúc đó vẫn thấy ảnh từ máy, không chớp sang ảnh dự phòng.
  for (const part of chunk(rows, 500)) {
    const { error } = await db.from("album_local_photos").upsert(part, { onConflict: "album_id,drive_file_id" });
    if (error) throw new Error(error.message);
  }
  const keep = new Set(rows.map((r) => r.drive_file_id));
  const stale: string[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db.from("album_local_photos").select("drive_file_id").eq("album_id", albumId).order("drive_file_id").range(from, from + 999);
    if (error) throw new Error(error.message);
    for (const r of (data ?? []) as { drive_file_id: string }[]) if (!keep.has(r.drive_file_id)) stale.push(r.drive_file_id);
    if (!data || data.length < 1000) break;
  }
  for (const ids of chunk(stale, 200)) await db.from("album_local_photos").delete().eq("album_id", albumId).in("drive_file_id", ids);
}

/** Ghi số ảnh app còn đang chuẩn bị (đăng dần). Ghi riêng, lỗi thì bỏ qua (chưa chạy migration). */
async function notePending(db: any, albumId: string, pending: number): Promise<void> {
  try {
    await db.from("album_local").update({ pending, pending_at: pending ? new Date().toISOString() : null }).eq("album_id", albumId);
  } catch {
    /* chưa có cột */
  }
}


/**
 * Đăng danh sách ảnh trên máy studio vào album của hợp đồng.
 *  - Đồng bộ Drive BẬT: album do luồng Drive tạo (prepare) — chỉ thêm bản đồ.
 *  - Đồng bộ Drive TẮT: tạo album chọn ảnh / giao khách nếu chưa có, ảnh = ảnh
 *    thu nhỏ đã tải lên Drive mstudo.
 * `createAlbum` do lớp gọi truyền vào (studio-drive.insertContractAlbum) để
 * album tạo ra cùng mặc định với album tạo từ Drive.
 */
export async function publishLocal(
  ownerId: string,
  contract: Contract,
  files: PublishFile[],
  st: StudioLocalRow,
  createAlbum: (role: "selection" | "delivery") => Promise<{ id: string | null; error?: string }>,
  opts?: {
    thumbRoles?: ("selection" | "delivery")[];
    pending?: PendingCount;
    /** Studio bấm đăng tay → được tạo album. */
    create?: boolean;
    /** Hợp đồng cũ: app tự đăng cũng được tạo album (@/lib/album-mode → autoCreatesAlbum). */
    autoAlbum?: boolean;
  }
): Promise<PublishResult | { error: string }> {
  if (!st.secret || !st.hostname) return { error: "no_main_device" };
  const db = createAdminClient();
  // Album gắn ở hợp đồng phải là của chính studio — không thì coi như chưa gắn
  // (database cũng chặn, xem migrations/bao_mat_ra_soat_12_2026.sql).
  const slots = [contract.selection_album_id, contract.gallery_album_id].filter((x): x is string => !!x);
  if (slots.length) {
    const { data, error } = await db.from("albums").select("id").in("id", slots).eq("owner_id", ownerId);
    if (error) return { error: error.message };
    const mine = new Set((data ?? []).map((a) => a.id as string));
    const own = (id?: string | null) => (id && mine.has(id) ? id : null);
    contract = { ...contract, selection_album_id: own(contract.selection_album_id), gallery_album_id: own(contract.gallery_album_id) };
  }
  const fallback = publishFallback(st, contract);
  const roles: ("selection" | "delivery")[] = ["selection", "delivery"];
  // Vai lấy ảnh THẲNG từ máy (ảnh thu nhỏ trên Drive mstudo làm dự phòng): tắt
  // đồng bộ Drive → mọi vai; bật Drive mà studio chọn thư mục riêng cho vai đó
  // (thư mục riêng không được tải lên Drive) → vai đó.
  const thumbRoles = fallback === "thumb" ? roles : roles.filter((r) => opts?.thumbRoles?.includes(r));
  const driveRoles = roles.filter((r) => !thumbRoles.includes(r));
  const out: PublishResult["albums"] = [];
  const waiting: ("selection" | "delivery")[] = [];
  const staleThumbs: string[] = [];

  const mark = async (albumId: string, fb: "drive" | "thumb") =>
    db
      .from("album_local")
      .upsert({ album_id: albumId, owner_id: ownerId, contract_id: contract.id, fallback: fb, published_at: new Date().toISOString() }, { onConflict: "album_id" });

  if (driveRoles.length) {
    // Album do luồng Drive tạo. Album giao khách có thể là CHÍNH album chọn ảnh
    // đã chuyển giai đoạn → gom theo album, mỗi album ghép với file các vai của nó.
    const sel = driveRoles.includes("selection") ? contract.selection_album_id ?? null : null;
    const del = driveRoles.includes("delivery") ? contract.gallery_album_id ?? contract.selection_album_id ?? null : null;
    const groups = new Map<string, ("selection" | "delivery")[]>();
    if (sel) groups.set(sel, ["selection"]);
    if (del) groups.set(del, [...(groups.get(del) ?? []), "delivery"]);
    for (const [albumId, rs] of groups) {
      const mine = files.filter((f) => rs.includes(f.role));
      if (!mine.length || (await isFolderAlbum(db, ownerId, albumId))) continue; // album từ thư mục khác: app đăng riêng, không đè
      const { rows, count, stages } = await mapDriveAlbum(db, albumId, mine);
      await replaceLocalMap(db, albumId, rows);
      await mark(albumId, "drive");
      // Album chưa có nguồn của vai đó (album chọn ảnh chưa chuyển sang giao khách)
      // → file vai đó chưa ghép được: không tính vào "local", báo là đang chờ album.
      const live = stages.size ? rs.filter((r) => stages.has(r)) : rs;
      for (const r of rs) if (!live.includes(r) && files.some((f) => f.role === r)) waiting.push(r);
      out.push({
        id: albumId,
        role: rs.includes("delivery") ? "delivery" : "selection",
        count,
        matched: rows.length,
        local: mine.filter((f) => live.includes(f.role)).length,
        token: albumToken(st.secret, albumId),
        slug: null,
      });
    }
    const covered = new Set([...groups.values()].flat());
    waiting.push(...driveRoles.filter((r) => !covered.has(r) && files.some((f) => f.role === r)));
  }

  for (const role of thumbRoles) {
    const mine = files.filter((f) => f.role === role);
    const slot = (role === "selection" ? contract.selection_album_id : contract.gallery_album_id) ?? null;
    // Album của ô hợp đồng chỉ được dùng khi CHẮC là album lấy ảnh từ máy (đã đánh
    // dấu thumb) hoặc còn trống — album có sẵn ảnh từ nguồn khác (Drive, gắn tay)
    // mà đem đồng bộ thì mất hết ảnh + lượt chọn của khách.
    let albumId: string | null = fallback === "thumb" ? await thumbSlotAlbum(db, contract.id, role, slot) : await localThumbAlbum(db, contract.id, role, slot);
    if (!mine.length && !albumId) continue;
    // Ô này đang là album tạo từ một thư mục khác (mục "Album từ thư mục") → không đè.
    if (slot && (await isFolderAlbum(db, ownerId, slot))) {
      if (opts?.create) return { error: "folder_album" };
      continue;
    }
    if (!albumId) {
      // Hợp đồng mới không tự có album. Đã có album chọn ảnh thì ảnh giao khách
      // vẫn tự lên album giao như trước (studio đã chọn cách làm album).
      const allowed = opts?.create || opts?.autoAlbum || (role === "delivery" && !!contract.selection_album_id);
      if (!allowed) {
        waiting.push(role);
        continue;
      }
      const created = await createAlbum(role);
      if (!created.id) return { error: created.error || "album_create_failed" };
      albumId = created.id;
      // Ô album của hợp đồng còn trống → album này là album của hợp đồng. Đã có
      // album Drive thì để nguyên (không thay link khách đang dùng).
      if (!slot) await db.from("studio_contracts").update(role === "selection" ? { selection_album_id: albumId } : { gallery_album_id: albumId }).eq("id", contract.id);
    }
    const sources = await syncLocalSources(db, ownerId, albumId, role, { contractId: contract.id }, sectionsOf(mine));
    const { rows, stale, moved } = await syncThumbAlbum(db, albumId, mine, sources);
    // Đăng xong (không còn ảnh chờ) cũng soát lại: lượt chuyển trước có thể dở dang.
    const thumbAlbum = albumId;
    if (moved || (sources.size && !pendingOf(opts?.pending, role))) after(() => moveThumbs(ownerId, { contractId: contract.id }, thumbAlbum).catch(() => undefined));
    staleThumbs.push(...stale);
    if (rows.length) await noteThumbAlbum(db, contract.id, albumId);
    await replaceLocalMap(db, albumId, rows);
    await mark(albumId, "thumb");
    await notePending(db, albumId, pendingOf(opts?.pending, role));
    out.push({ id: albumId, role, count: rows.length, matched: rows.length, local: mine.length, token: albumToken(st.secret, albumId), slug: null });
  }

  if (out.length) {
    const { data: slugs } = await db.from("albums").select("id, slug").in("id", out.map((a) => a.id));
    for (const a of out) a.slug = ((slugs ?? []) as any[]).find((s) => s.id === a.id)?.slug ?? null;
  }
  await trashThumbs(db, ownerId, staleThumbs).catch(() => undefined);
  return { albums: out, fallback, hostname: st.hostname, waiting };
}

/**
 * Album lấy ảnh từ máy (kiểu ảnh thu nhỏ) của một vai trong hợp đồng kiểu
 * Drive. Chỉ nhận album CHẮC CHẮN là của luồng này (album_local.fallback =
 * "thumb") — tuyệt đối không ghi đè ảnh album Drive (xoá ảnh + bỏ file Drive).
 * Album của ô hợp đồng được dùng khi nó đã là album thumb; không thì tìm album
 * thumb khác của hợp đồng đúng vai; không có → null (tạo mới).
 */
async function thumbSlotAlbum(db: any, contractId: string, role: "selection" | "delivery", slot: string | null): Promise<string | null> {
  const mine = await localThumbAlbum(db, contractId, role, slot);
  if (!slot || mine === slot) return mine;
  const { data: loc } = await db.from("album_local").select("fallback").eq("album_id", slot).maybeSingle();
  if (loc?.fallback === "thumb") return slot;
  const { count } = await db.from("photos").select("id", { count: "exact", head: true }).eq("album_id", slot);
  return count === 0 ? slot : mine;
}

async function localThumbAlbum(db: any, contractId: string, role: "selection" | "delivery", slot: string | null): Promise<string | null> {
  const { data } = await db.from("album_local").select("album_id").eq("contract_id", contractId).eq("fallback", "thumb");
  const ids = ((data ?? []) as { album_id: string }[]).map((r) => r.album_id);
  if (!ids.length) return null;
  if (slot && ids.includes(slot)) return slot;
  const { data: al } = await db.from("albums").select("id, is_gallery").in("id", ids);
  const hit = ((al ?? []) as { id: string; is_gallery: boolean | null }[]).find((a) => !!a.is_gallery === (role === "delivery"));
  return hit?.id ?? null;
}

/**
 * Album tạo từ THƯ MỤC trên máy (không có hợp đồng): studio chọn thư mục, app
 * tạo album trên mstudo rồi đăng ảnh. Luôn kiểu ảnh thu nhỏ dự phòng (không có
 * thư mục Drive của studio để lùi về).
 */
export async function createFolderAlbum(
  ownerId: string,
  st: StudioLocalRow,
  createAlbum: () => Promise<{ id: string | null; error?: string }>
): Promise<{ albumId: string; slug: string | null; token: string } | { error: string }> {
  if (!st.secret || !st.hostname) return { error: "no_main_device" };
  const db = createAdminClient();
  const created = await createAlbum();
  if (!created.id) return { error: created.error || "album_create_failed" };
  const { error } = await db
    .from("album_local")
    .upsert({ album_id: created.id, owner_id: ownerId, contract_id: null, fallback: "thumb", published_at: new Date().toISOString() }, { onConflict: "album_id" });
  if (error) return { error: error.message };
  const { data: al } = await db.from("albums").select("slug").eq("id", created.id).maybeSingle();
  return { albumId: created.id, slug: (al?.slug as string | undefined) ?? null, token: albumToken(st.secret, created.id) };
}

export async function publishFolderAlbum(ownerId: string, albumId: string, files: PublishFile[], st: StudioLocalRow, pending: PendingCount = 0): Promise<PublishResult | { error: string }> {
  if (!st.secret || !st.hostname) return { error: "no_main_device" };
  const db = createAdminClient();
  const { data: al } = await db.from("albums").select("slug, is_gallery").eq("id", albumId).maybeSingle();
  if (!al) return { error: "album_gone" };
  const sources = await syncLocalSources(db, ownerId, albumId, al.is_gallery ? "delivery" : "selection", { albumId }, sectionsOf(files));
  const { rows, stale, moved } = await syncThumbAlbum(db, albumId, files, sources);
  // Đăng xong (không còn ảnh chờ) cũng soát lại: lượt chuyển trước có thể dở dang.
  if (moved || (sources.size && !pendingOf(pending, al.is_gallery ? "delivery" : "selection"))) after(() => moveThumbs(ownerId, { albumId }, albumId).catch(() => undefined));
  await replaceLocalMap(db, albumId, rows);
  await db.from("album_local").update({ published_at: new Date().toISOString() }).eq("album_id", albumId);
  await notePending(db, albumId, pendingOf(pending, al.is_gallery ? "delivery" : "selection"));
  await trashThumbs(db, ownerId, stale).catch(() => undefined);
  return {
    albums: [{ id: albumId, role: al.is_gallery ? "delivery" : "selection", count: rows.length, matched: rows.length, token: albumToken(st.secret, albumId), slug: (al.slug as string) ?? null }],
    fallback: "thumb",
    hostname: st.hostname,
  };
}

/** Ghi album nào đang hiện ảnh trong thư mục ảnh thu nhỏ của hợp đồng. */
async function noteThumbAlbum(db: any, contractId: string, albumId: string): Promise<void> {
  const { data } = await db.from("contract_local").select("thumb_folder_id").eq("contract_id", contractId).maybeSingle();
  const folder = data?.thumb_folder_id as string | undefined;
  if (folder) await db.from("local_thumb_albums").upsert({ folder_id: folder, album_id: albumId }, { onConflict: "folder_id,album_id" });
}

// ─── Dọn ảnh thu nhỏ của hợp đồng đã xoá (cron hằng tuần) ──────────────────

const driveStatus = (e: unknown) => Number((e as { code?: number; status?: number })?.code ?? (e as { status?: number })?.status ?? 0);

/**
 * Thư mục ảnh thu nhỏ của hợp đồng ĐÃ XOÁ: album đi kèm có thể vẫn còn (xoá hợp
 * đồng không xoá album) và vẫn hiện các ảnh này, nên chỉ xoá ảnh không album
 * nào còn dùng; không còn album nào thì xoá cả thư mục (Drive xoá luôn file
 * bên trong). Thư mục còn album thì xem lại sau 7 ngày.
 */
export async function cleanupLocalThumbs(budgetMs = 240_000): Promise<{ ok: boolean; folders: number; deletedFolders: number; deletedFiles: number; error?: string }> {
  const t0 = Date.now();
  const db = createAdminClient();
  const out = { ok: true, folders: 0, deletedFolders: 0, deletedFiles: 0 };
  const week = new Date(Date.now() - 7 * 86_400_000).toISOString();
  const { data: rows, error } = await db
    .from("local_thumb_folders")
    .select("folder_id")
    .is("contract_id", null)
    .or(`checked_at.is.null,checked_at.lt.${week}`)
    .order("checked_at", { ascending: true, nullsFirst: true })
    .limit(100);
  if (error) return missingTable(error) ? out : { ...out, ok: false, error: error.message };
  if (!rows?.length) return out;
  const ctx = await adminDriveUploadCtx();
  if (!ctx) return { ...out, ok: false, error: "admin_drive_not_connected" };

  for (const r of rows as { folder_id: string }[]) {
    if (Date.now() - t0 > budgetMs) break;
    out.folders++;
    const folder = r.folder_id;
    const { data: al } = await db.from("local_thumb_albums").select("album_id").eq("folder_id", folder);
    const albums = ((al ?? []) as { album_id: string }[]).map((a) => a.album_id);
    if (!albums.length) {
      try {
        await ctx.drive.files.delete({ fileId: folder });
      } catch (e) {
        if (driveStatus(e) !== 404) continue; // lỗi tạm → lần sau
      }
      await db.from("local_thumb_folders").delete().eq("folder_id", folder);
      out.deletedFolders++;
      continue;
    }
    // Còn album: xoá ảnh không album nào trong số đó còn dùng. Thư mục con (mục
    // album) thì dọn bên trong, KHÔNG xoá chính nó (xoá thư mục = mất cả ảnh).
    let gone = false;
    const sweep = async (parent: string, depth: number) => {
      let pageToken: string | undefined;
      do {
        const res = await ctx.drive.files.list({ q: `'${parent}' in parents and trashed = false`, fields: "nextPageToken, files(id, mimeType)", pageSize: 1000, pageToken });
        const all = res.data.files ?? [];
        const subs = all.filter((f) => f.mimeType === FOLDER_MIME).map((f) => f.id as string).filter(Boolean);
        const ids = all.filter((f) => f.mimeType !== FOLDER_MIME).map((f) => f.id as string).filter(Boolean);
        for (const part of chunk(ids, 200)) {
          const { data: used, error: e2 } = await db.from("photos").select("drive_file_id").in("album_id", albums).in("drive_file_id", part);
          if (e2) throw new Error(e2.message);
          const keep = new Set(((used ?? []) as { drive_file_id: string }[]).map((u) => u.drive_file_id));
          const drop = part.filter((id) => !keep.has(id));
          for (const d of chunk(drop, 10)) await Promise.all(d.map((fileId) => ctx.drive.files.delete({ fileId }).catch(() => undefined)));
          out.deletedFiles += drop.length;
        }
        if (depth < 1) for (const sub of subs) if (Date.now() - t0 < budgetMs) await sweep(sub, depth + 1);
        pageToken = res.data.nextPageToken ?? undefined;
      } while (pageToken && Date.now() - t0 < budgetMs);
    };
    try {
      await sweep(folder, 0);
    } catch (e) {
      if (driveStatus(e) === 404) gone = true;
      else continue;
    }
    if (gone) await db.from("local_thumb_folders").delete().eq("folder_id", folder);
    else await db.from("local_thumb_folders").update({ checked_at: new Date().toISOString() }).eq("folder_id", folder);
  }
  return out;
}

// ─── Trang album của khách ─────────────────────────────────────────────────

export type AlbumLocalView = {
  /** https://<máy studio>/a/<album>/<khoá ký> — thêm /t|m|f|d/<local_id>. */
  base: string;
  ping: string;
  fallback: "drive" | "thumb";
  /** drive_file_id → local_id */
  map: Record<string, string>;
  /** Số ảnh studio còn đang tải lên (đăng dần); 0 = xong. */
  pending?: number;
};

/**
 * Album này có dùng link máy studio không → địa chỉ gốc + bản đồ ảnh cho trang
 * khách. null = không (hoặc chưa chạy migration / chưa có máy chính) → trang
 * chạy y như album Drive bình thường. Chỉ 1 câu đọc với album thường.
 */
export async function loadAlbumLocal(db: any, albumId: string, ownerId: string): Promise<AlbumLocalView | null> {
  try {
    let { data: al, error } = await db.from("album_local").select("fallback, pending, pending_at").eq("album_id", albumId).maybeSingle();
    if (error) ({ data: al, error } = await db.from("album_local").select("fallback").eq("album_id", albumId).maybeSingle()); // chưa có cột pending
    if (error || !al) return null;
    const st = await loadStudioLocal(db, ownerId);
    if (!st?.hostname || !st.secret) return null;
    const map: Record<string, string> = {};
    for (let from = 0; ; from += 1000) {
      const { data, error: e2 } = await db
        .from("album_local_photos")
        .select("drive_file_id, local_id")
        .eq("album_id", albumId)
        .order("drive_file_id")
        .range(from, from + 999);
      if (e2) return null;
      for (const r of (data ?? []) as any[]) map[r.drive_file_id] = r.local_id;
      if (!data || data.length < 1000 || from > 50_000) break;
    }
    if (!Object.keys(map).length) return null;
    const origin = `https://${st.hostname}`;
    return { base: `${origin}/a/${albumId}/${albumToken(st.secret, albumId)}`, ping: `${origin}/ping`, fallback: al.fallback === "thumb" ? "thumb" : "drive", map, pending: livePending(al) };
  } catch {
    return null;
  }
}
