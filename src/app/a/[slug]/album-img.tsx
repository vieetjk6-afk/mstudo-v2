"use client";

import { createContext, useContext } from "react";
import { fullImageUrl, originalImageUrl, thumbnailUrl, rawImageUrl } from "@/lib/drive";

/* ── Địa chỉ ảnh ─────────────────────────────────────────────────────────── */
/**
 * Mọi địa chỉ ảnh của trang khách (V2 và V1) đi qua đây thay vì gọi thẳng @/lib/drive. Trên
 * trang thật nó CHÍNH LÀ ba hàm của @/lib/drive; màn xem trước (không có mạng,
 * không có Drive) bọc <AlbumImgProvider> để trả ảnh SVG dựng sẵn.
 */
export type AlbumImg = {
  thumb: (driveId: string, w: number) => string;
  full: (driveId: string, w: number) => string;
  original: (driveId: string) => string;
  /**
   * Byte ảnh CÙNG MIỀN để vẽ canvas (xuất ảnh ghép). Không khai = đi
   * /api/img?…&raw=1 như ảnh tải lẻ có watermark; màn xem trước khai ảnh giả.
   */
  raw?: (driveId: string, w: number) => string;
  /**
   * Link TẢI ảnh gốc khác Drive (album "link máy studio": tải thẳng từ máy
   * studio qua Cloudflare). null/không khai = tải từ Drive như cũ.
   */
  download?: (driveId: string) => string | null;
};
const DRIVE_IMG: AlbumImg = { thumb: thumbnailUrl, full: fullImageUrl, original: originalImageUrl, raw: rawImageUrl };
const ImgCtx = createContext<AlbumImg>(DRIVE_IMG);
export function AlbumImgProvider({ value, children }: { value: AlbumImg; children: React.ReactNode }) {
  return <ImgCtx.Provider value={value}>{children}</ImgCtx.Provider>;
}
export const useAlbumImg = () => useContext(ImgCtx);
