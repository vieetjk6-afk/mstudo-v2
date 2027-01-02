/* eslint-disable @typescript-eslint/no-explicit-any */

const FOLDER_MIME = "application/vnd.google-apps.folder";

type Listed = { id?: string | null; mimeType?: string | null };

/** Phần của Drive API mà file này dùng (để test bằng Drive giả). */
type DriveFiles = {
  files: {
    list: (p: any) => Promise<{ data: { files?: Listed[]; nextPageToken?: string | null } }>;
    update: (p: { fileId: string; addParents: string; removeParents: string; fields: string }) => Promise<unknown>;
  };
};

/**
 * Xếp lại ảnh thu nhỏ trên Drive mstudo cho đúng thư mục của mục album.
 *
 * So với THỰC TẾ trên Drive chứ không theo danh sách "vừa đổi mục": trước đây lượt
 * chuyển hết giờ giữa chừng là phần còn lại nằm mãi ở thư mục cũ, vì lần đăng sau
 * không còn thấy ảnh nào đổi mục. Giờ lượt nào dở thì lượt đăng sau làm tiếp.
 *
 * Chỉ đụng tới file tìm thấy trong `root` và thư mục con của nó, và chỉ chuyển
 * tới chính các thư mục đó — `root` là thư mục ảnh thu nhỏ của đúng studio này.
 *
 * @param want mã file → thư mục phải nằm (null = nằm thẳng trong root)
 * @returns số ảnh đã chuyển và số ảnh còn sai chỗ (hết giờ / Drive lỗi)
 */
export async function placeThumbs(drive: DriveFiles, root: string, want: Map<string, string | null>, budgetMs: number): Promise<{ moved: number; left: number }> {
  const t0 = Date.now();
  const list = async (parent: string) => {
    const out: Listed[] = [];
    let pageToken: string | undefined;
    do {
      const r = await drive.files.list({ q: `'${parent}' in parents and trashed = false`, fields: "nextPageToken, files(id, mimeType)", pageSize: 1000, pageToken });
      out.push(...(r.data.files ?? []));
      pageToken = r.data.nextPageToken ?? undefined;
    } while (pageToken);
    return out;
  };
  const top = await list(root);
  const subs = top.filter((f) => f.mimeType === FOLDER_MIME && f.id).map((f) => f.id as string);
  const known = new Set([root, ...subs]);
  const jobs: { id: string; from: string; to: string }[] = [];
  const check = (files: Listed[], from: string) => {
    for (const f of files) {
      if (!f.id || f.mimeType === FOLDER_MIME || !want.has(f.id)) continue;
      const to = want.get(f.id) ?? root;
      if (to !== from && known.has(to)) jobs.push({ id: f.id, from, to });
    }
  };
  check(top, root);
  for (const s of subs) check(await list(s), s);

  let moved = 0;
  for (let i = 0; i < jobs.length && Date.now() - t0 < budgetMs; i += 20) {
    await Promise.all(
      jobs.slice(i, i + 20).map((j) =>
        drive.files
          .update({ fileId: j.id, addParents: j.to, removeParents: j.from, fields: "id" })
          .then(() => void moved++)
          .catch(() => undefined)
      )
    );
  }
  return { moved, left: jobs.length - moved };
}
