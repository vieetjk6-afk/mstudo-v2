"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Lock, LockOpen, MessageSquarePlus } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { Callout, btn } from "@/components/v2/kit";
import { fmtDateTime } from "@/lib/date";
import { lockFromRow } from "@/lib/album-lock";

/**
 * Khách đã chốt lựa chọn ⇒ trang chọn ảnh đang KHOÁ (xem @/lib/album-lock).
 * Thẻ này nói rõ điều đó trên trang album của studio, hiện yêu cầu "chọn thêm"
 * của khách (kèm lời nhắn), và là chỗ DUY NHẤT mở lại cho khách chọn tiếp.
 *
 * Không hiện gì khi album đang mở — kể cả khi database chưa có các cột khoá.
 */
export default function SelectionLockCard({
  album,
}: {
  album: { id: string; selection_locked_at?: string | null; selection_more_requested_at?: string | null; selection_more_note?: string | null };
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [reopened, setReopened] = useState(false);
  const lock = lockFromRow(album);
  if (!lock.lockedAt || reopened) return null;

  async function reopen() {
    setBusy(true);
    setErr(null);
    const { error } = await createClient()
      .from("albums")
      .update({ selection_locked_at: null, selection_more_requested_at: null, selection_more_note: null })
      .eq("id", album.id);
    setBusy(false);
    if (error) return setErr(error.message);
    setReopened(true);
    router.refresh();
  }

  const action = (
    <button type="button" onClick={() => void reopen()} disabled={busy} className={btn(lock.moreRequestedAt ? "primary" : "secondary", "sm")}>
      <LockOpen size={15} /> {busy ? "Đang mở…" : "Mở lại cho khách chọn"}
    </button>
  );

  return lock.moreRequestedAt ? (
    <Callout tone="amber" icon={MessageSquarePlus} title="Khách xin chọn thêm ảnh" action={action}>
      {lock.moreNote ? <>“{lock.moreNote}” · </> : null}
      gửi lúc {fmtDateTime(lock.moreRequestedAt)}. Mở lại thì khách chọn tiếp được, chốt lại là album khoá lần nữa.
      {err ? <span style={{ color: "var(--rd)" }}> · {err}</span> : null}
    </Callout>
  ) : (
    <Callout tone="green" icon={Lock} title="Khách đã chốt lựa chọn — trang chọn ảnh đang khoá" action={action}>
      Chốt lúc {fmtDateTime(lock.lockedAt)}. Không ai cầm link đổi được lựa chọn nữa; khách cần chọn thêm sẽ gửi yêu cầu cho bạn.
      {err ? <span style={{ color: "var(--rd)" }}> · {err}</span> : null}
    </Callout>
  );
}
