"use client";

import { useEffect, useState } from "react";
import { Check, X } from "lucide-react";
import { CopyLinkRow, NativeShareButton, useShareLink } from "@/components/share/useShareLink";
import type { CustomerAlbumState } from "./useCustomerAlbum";

/**
 * CHIA SẺ RIÊNG TỪNG THƯ MỤC (nhà trai / nhà gái…) — dùng chung cho hai giao diện.
 * Tick một hay nhiều thư mục → một link chỉ thấy ảnh của các thư mục đó; ảnh người
 * nhận chọn vẫn gộp vào album (xem @/lib/album-folders).
 */
export default function FolderShareDialog({ a, hasPassword }: { a: CustomerAlbumState; hasPassword: boolean }) {
  return a.folderShareOpen ? <Body a={a} hasPassword={hasPassword} /> : null;
}

function Body({ a, hasPassword }: { a: CustomerAlbumState; hasPassword: boolean }) {
  const { t, tabSources, photos, activeTab, folderUrl } = a;
  const close = () => a.setFolderShareOpen(false);
  // Đang đứng ở thư mục nào thì tick sẵn thư mục đó.
  const [ids, setIds] = useState<string[]>(() => [tabSources.some((s) => s.id === activeTab) ? activeTab : tabSources[0]?.id].filter(Boolean));
  const picked = tabSources.filter((s) => ids.includes(s.id));
  const url = picked.length ? folderUrl(picked.map((s) => s.id)) : null;
  const { copied, canNativeShare, copy, nativeShare } = useShareLink(url, picked.map((s) => s.name).join(" + "));

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && a.setFolderShareOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [a]);

  return (
    <div className="fixed inset-0 z-[120] flex items-center justify-center p-4" style={{ background: "rgba(6,6,8,.6)" }} onClick={close}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t("caFolderShareTitle")}
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[85vh] w-full max-w-sm flex-col rounded-2xl p-5"
        style={{ background: "var(--surface)", color: "var(--text)", border: "1px solid var(--border)", boxShadow: "0 30px 80px rgba(0,0,0,.4)" }}
      >
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-[17px] font-semibold">{t("caFolderShareTitle")}</h2>
          <button type="button" onClick={close} aria-label={t("close")} className="flex h-9 w-9 items-center justify-center" style={{ color: "var(--text3)" }}>
            <X size={18} />
          </button>
        </div>
        <p className="mt-1 text-[13px]" style={{ color: "var(--text2)" }}>
          {t("caFolderShareBody")}
          {hasPassword ? ` ${t("caFolderSharePw")}` : ""}
        </p>
        <div className="my-3 flex min-h-0 flex-col gap-1.5 overflow-y-auto">
          {tabSources.map((s) => {
            const on = ids.includes(s.id);
            return (
              <button
                key={s.id}
                type="button"
                role="checkbox"
                aria-checked={on}
                onClick={() => setIds((l) => (on ? l.filter((x) => x !== s.id) : [...l, s.id]))}
                className="flex min-h-11 flex-none items-center gap-2.5 rounded-lg px-3 text-left text-[14px] font-medium"
                style={{ border: `1px solid ${on ? "var(--accent)" : "var(--border)"}` }}
              >
                <span
                  className="flex h-5 w-5 flex-none items-center justify-center rounded"
                  style={on ? { background: "var(--accent)", color: "var(--accentInk)" } : { border: "1.5px solid var(--border)" }}
                >
                  {on && <Check size={13} strokeWidth={3} />}
                </span>
                <span className="min-w-0 flex-1 truncate">{s.name}</span>
                <span className="text-[12.5px]" style={{ color: "var(--text3)" }}>
                  {photos.filter((p) => p.source_id === s.id).length}
                </span>
              </button>
            );
          })}
        </div>
        {url ? (
          <>
            <CopyLinkRow url={url} copied={copied} onCopy={copy} />
            {canNativeShare && <NativeShareButton onShare={() => void nativeShare()} />}
          </>
        ) : (
          <p className="text-[13px]" style={{ color: "var(--text3)" }}>
            {t("caFolderShareNone")}
          </p>
        )}
      </div>
    </div>
  );
}
