/* eslint-disable @typescript-eslint/no-explicit-any */

/** Phần của Drive API mà file này dùng (để test bằng Drive giả). */
type DriveFiles = {
  files: {
    get: (p: { fileId: string; fields: string }) => Promise<{ data: { parents?: string[] | null } }>;
    delete: (p: { fileId: string }) => Promise<unknown>;
  };
};

/**
 * File trên Drive mstudo có nằm trong thư mục ảnh thu nhỏ CỦA STUDIO NÀY không.
 *
 * Drive mstudo chứa ảnh của mọi studio và mã file hiện công khai trong album, còn
 * `thumb_id` là do app gửi lên. Xoá / chuyển file mà không hỏi câu này thì studio
 * này khai mã file của studio khác rồi "bỏ ảnh" là file của họ mất thật.
 * Ảnh nằm thẳng trong thư mục hợp đồng, hoặc trong thư mục con của một mục.
 * Không chắc → không đụng (file thừa đã có cron dọn).
 */
export async function thumbOwnerCheck(db: any, ownerId: string, drive: DriveFiles): Promise<(parents: string[]) => Promise<boolean>> {
  const mine = new Set<string>();
  for (const [table, col] of [["local_thumb_folders", "folder_id"], ["contract_local", "thumb_folder_id"]] as const) {
    for (let from = 0; ; from += 1000) {
      const { data } = await db.from(table).select(col).eq("owner_id", ownerId).order(col).range(from, from + 999);
      for (const r of (data ?? []) as Record<string, string | null>[]) if (r[col]) mine.add(r[col] as string);
      if (!data || data.length < 1000) break;
    }
  }
  const sub = new Map<string, Promise<boolean>>();
  const own = (folder: string) => {
    if (mine.has(folder)) return Promise.resolve(true);
    let p = sub.get(folder);
    if (!p) {
      p = drive.files
        .get({ fileId: folder, fields: "parents" })
        .then((r) => (r.data.parents ?? []).some((x) => mine.has(x)))
        .catch(() => false);
      sub.set(folder, p);
    }
    return p;
  };
  return async (parents) => parents.length > 0 && (await Promise.all(parents.map(own))).every(Boolean);
}

/** Xoá ảnh thu nhỏ khỏi Drive mstudo — chỉ những file của chính studio này. */
export async function trashOwnedThumbs(db: any, drive: DriveFiles, ownerId: string, ids: string[]): Promise<void> {
  const owned = await thumbOwnerCheck(db, ownerId, drive);
  for (let i = 0; i < ids.length; i += 10) {
    await Promise.all(
      ids
        .slice(i, i + 10)
        .map(async (fileId) => {
          const parents = (await drive.files.get({ fileId, fields: "parents" })).data.parents ?? [];
          if (await owned(parents)) await drive.files.delete({ fileId });
        })
        .map((p) => p.catch(() => undefined))
    );
  }
}
