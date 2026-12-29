"use client";

import { useState } from "react";
import Link from "next/link";
import { Copy, ExternalLink, Images, Plus, Trash2 } from "lucide-react";
import ZaloSendButton from "@/components/ZaloSendButton";
import { btn, inputCls } from "@/components/v2/kit";
import { albumPhaseLabel, albumOptionLabel, type ContractAlbumOption } from "@/lib/contract-album";
import { studioUrl } from "@/lib/hosts";
import { albumShareMessage } from "@/lib/share-messages";
import type { useContractAlbumMode } from "./ContractAlbumModeCard";

export type ExtraAlbumsProps = {
  /** Album có sẵn của studio, để gắn thêm. */
  albumOptions?: ContractAlbumOption[];
  studioHost?: string | null;
  clientName?: string | null;
  clientPhone?: string | null;
};

/**
 * "Album theo sự kiện": hợp đồng nhiều sự kiện (đính hôn + đám cưới) thì mỗi sự
 * kiện một album riêng. Dùng chung hai giao diện; dữ liệu và thao tác đi qua
 * /api/studio/contract-album (extra_add / extra_remove).
 */
export default function ContractExtraAlbums({
  h,
  contractId,
  v2 = false,
  toast,
  albumOptions = [],
  studioHost = null,
  clientName,
  clientPhone,
}: ExtraAlbumsProps & { h: ReturnType<typeof useContractAlbumMode>; contractId: string; v2?: boolean; toast: (m: string) => void }) {
  const { snap, busy, post } = h;
  const [open, setOpen] = useState(false);
  const [label, setLabel] = useState("");
  const [from, setFrom] = useState("");
  const [url, setUrl] = useState("");

  const extras = snap?.extras ?? [];
  // Album đầu tiên là album chính của hợp đồng — có rồi mới thêm album thứ hai.
  if (!snap || (!extras.length && !snap.album && !snap.gallery)) return null;
  const btnCls = v2 ? btn("secondary", "sm") : "btn-ghost whitespace-nowrap";
  const field = v2 ? inputCls : "input";
  const muted = { color: "var(--tx3)" };
  const used = new Set([snap.selectionAlbumId, snap.galleryAlbumId, ...extras.map((x) => x.id)]);
  const options = albumOptions.filter((a, i, all) => !used.has(a.id) && all.findIndex((x) => x.id === a.id) === i);

  if (snap.extrasReady === false)
    return (
      <p className="text-[12.5px]" style={muted}>
        Muốn thêm album cho sự kiện khác: chạy <code>supabase/migrations/album_theo_su_kien.sql</code> (hoặc <code>cap-nhat.sql</code>) trên Supabase.
      </p>
    );

  async function add() {
    const ok = await post("extra_add", { label: label.trim(), ...(from ? { albumId: from } : { url: url.trim() }) }, "Đã thêm album");
    if (ok) {
      setOpen(false);
      setLabel("");
      setFrom("");
      setUrl("");
    }
  }

  return (
    <div className="flex flex-col gap-3">
      {extras.map((x) => {
        const link = studioUrl(studioHost, `/${x.phase === "delivery" ? "album" : "a"}/${x.slug}`);
        return (
          <div key={x.id} className="flex flex-col gap-2.5 rounded-[12px] px-3.5 py-3" style={{ background: "var(--sf2)" }}>
            <div className="min-w-0">
              <p className="truncate text-[14px] font-semibold">{x.label}</p>
              <p className="mt-0.5 text-[12.5px]" style={muted}>
                {albumPhaseLabel(x)} · {x.photoCount ? `${x.photoCount} ảnh/video` : "chưa có ảnh nên khách chưa thấy album này"}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {x.photoCount > 0 && (
                <>
                  <button type="button" className={btnCls} onClick={() => navigator.clipboard.writeText(link).then(() => toast("Đã chép link album"), () => window.prompt("Link album:", link))}>
                    <Copy size={15} /> Chép link
                  </button>
                  <ZaloSendButton
                    phone={clientPhone}
                    name={clientName}
                    contractId={contractId}
                    audience="client"
                    kind="album_share"
                    wrapClassName="w-auto"
                    className={btnCls}
                    message={albumShareMessage(clientName, link)}
                  />
                </>
              )}
              <Link href={`/dashboard/albums/${x.id}`} className={btnCls}>
                <ExternalLink size={15} /> Mở album
              </Link>
              <button
                type="button"
                className={btnCls}
                disabled={!!busy}
                onClick={() => {
                  if (confirm(`Gỡ album “${x.label}” khỏi hợp đồng? Album vẫn còn trong thư viện.`)) void post("extra_remove", { albumId: x.id }, "Đã gỡ album khỏi hợp đồng");
                }}
              >
                <Trash2 size={15} /> Gỡ
              </button>
            </div>
          </div>
        );
      })}

      {!open ? (
        <div>
          <button type="button" className={btnCls} disabled={!!busy} onClick={() => setOpen(true)}>
            <Plus size={15} /> Thêm album cho sự kiện khác
          </button>
        </div>
      ) : (
        <div className="flex flex-col gap-2.5 rounded-[12px] px-3.5 py-3" style={{ border: "1px solid var(--bd)" }}>
          <p className="flex items-center gap-2 text-[13.5px] font-semibold">
            <Images size={16} style={muted} /> Thêm album
          </p>
          <input
            className={field}
            aria-label="Tên sự kiện"
            placeholder="Tên sự kiện, vd: Đính hôn"
            maxLength={120}
            list={`ev-${contractId}`}
            value={label}
            onChange={(e) => setLabel(e.target.value)}
          />
          <datalist id={`ev-${contractId}`}>
            {(snap.events ?? []).map((x) => (
              <option key={x} value={x} />
            ))}
          </datalist>
          <select className={field} aria-label="Nguồn ảnh" value={from} onChange={(e) => setFrom(e.target.value)}>
            <option value="">Tạo album từ link Google Drive</option>
            {options.map((a) => (
              <option key={a.id} value={a.id}>
                Album có sẵn: {albumOptionLabel(a)}
              </option>
            ))}
          </select>
          {!from && (
            <input
              className={field}
              inputMode="url"
              aria-label="Link Google Drive"
              placeholder="https://drive.google.com/drive/folders/…"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
            />
          )}
          <p className="text-[12.5px]" style={muted}>
            Ảnh nằm trên máy: mở MStudo Desktop, “Tạo album từ thư mục” rồi chọn hợp đồng này.
          </p>
          <div className="flex gap-2">
            <button type="button" className={btnCls} disabled={!!busy || !label.trim() || (!from && !url.trim())} onClick={() => void add()}>
              {busy === "extra_add" ? "Đang thêm…" : "Thêm album"}
            </button>
            <button type="button" className={v2 ? btn("ghost", "sm") : "btn-ghost"} onClick={() => setOpen(false)}>
              Thôi
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
