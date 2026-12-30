"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { dict, useLang } from "@/lib/i18n";
import { fullImageUrl, stripExtension } from "@/lib/drive";
import { filterByView, type AlbumView } from "@/lib/album-dislike";
import { filterByPerson, type PersonChip } from "@/lib/face-people";
import type { TienDoQuet } from "@/lib/face-pending";
import {
  applyEdit,
  changedIds,
  isPending,
  markSynced,
  mergeFromServer,
  newLedger,
  type AlbumLedger,
  type AlbumPicks,
  type SaveActivity,
} from "@/lib/album-offline";
import { folderPath } from "@/lib/album-folders";
import { loadLedger, saveLedger } from "@/lib/album-store";
import { triggerDownload } from "@/lib/download";
import { useFullImageWidth } from "@/lib/use-img-width";
import { studioUrl } from "@/lib/hosts";
import type { DriveFolder } from "@/components/DriveFolderLinks";
import type { TextFilter } from "@/components/album/TextSearchBar";
import { duplicatesToHide, type DuplicateGroup } from "@/lib/photo-ai";
import { useLocalPending, useSetLocalAlbum } from "./LocalAlbumImg";
import { NO_LOCK, type SelectionLock } from "@/lib/album-lock";

/* ═══════════════════════════════════════════════════════════════════════════
   ALBUM CHỌN ẢNH (/a/[slug]) — TOÀN BỘ LOGIC, dùng chung cho bản cũ
   (CustomerAlbum.tsx) và bản giao diện mới (CustomerAlbumV2.tsx).

   Chuyển nguyên văn từ CustomerAlbum: mở khoá, sổ lựa chọn trên máy + đồng bộ
   lên studio, chọn / không thích / ghi chú, báo "đã chọn xong", chia sẻ, chép
   / xuất danh sách, lọc theo người, ẩn ảnh trùng, khung xem ảnh. Hai bản chỉ
   khác nhau ở cách VẼ; mọi thay đổi hành vi sửa ở đây một lần.

   Phần duy nhất bản cũ không có: `onlyUnpicked` (tab "Chưa chọn" của bản mới).
   Mặc định tắt nên bản cũ chạy y như trước.
   ═══════════════════════════════════════════════════════════════════════════ */

export interface PublicPhoto {
  id: string;
  drive_file_id: string;
  name: string;
  source_id: string | null;
  position: number;
}
export interface PublicSource {
  id: string;
  name: string;
  position: number;
}
export interface PublicAlbum {
  id: string;
  slug: string;
  title: string;
  description: string | null;
  cover_url?: string | null;
  selection_limit: number | null;
  watermark_enabled: boolean;
  watermark_text: string | null;
  /** Có mật khẩu: phải nhập mới CHỌN được ảnh. */
  hasPassword: boolean;
  /** Phải nhập mật khẩu mới XEM được (album đã giao khách). Mặc định: xem tự do. */
  viewLocked?: boolean;
  /** Tải ảnh ngay trong app (byte đi qua hệ thống) — khoá theo gói. */
  allowDownload: boolean;
  /** Mở thư mục Drive của studio — mọi gói, vì Google tự phục vụ file. */
  allowDrive: boolean;
  allowNotes: boolean;
}

export type CustomerAlbumProps = {
  album: PublicAlbum;
  initialPhotos: PublicPhoto[] | null;
  initialSources: PublicSource[] | null;
  initialSelected?: string[];
  initialDisliked?: string[];
  initialNotes?: Record<string, string>;
  /** Khách đã chốt gửi studio ⇒ chỉ xem (xem @/lib/album-lock). Album có mật khẩu: đến cùng /access. */
  initialLock?: SelectionLock;
  shareIds?: string[] | null;
  /** Link riêng từng thư mục (?f=) — ảnh đã lọc sẵn từ máy chủ; lựa chọn chung cả album. */
  folders?: string[] | null;
  initialDriveFolders?: DriveFolder[];
  /**
   * Người trong album, do studio gom & đặt tên sẵn (studio quét MỘT LẦN trên máy
   * họ). Khách chỉ nhận danh sách id ảnh — không tải một byte mô hình AI nào.
   */
  initialPeople?: PersonChip[];
  /**
   * Tiến độ quét khuôn mặt của máy chủ (xem @/lib/face-pending), hoặc null khi
   * không có gì đang chạy — kể cả khi gói của studio không mở tính năng này.
   */
  faceScan?: TienDoQuet | null;
  /** Khách được tự tìm ảnh có mình trên máy (không cần studio quét trước). */
  faceSelfScan?: boolean;
  /** Album đã được studio quét chữ (số BIB) → hiện ô tìm theo chữ. */
  textSearch?: boolean;
  studioName?: string;
  logoUrl?: string | null;
  /** Domain riêng của studio — link chia sẻ phải mang tên miền đó, không phải mstudo.com. */
  studioHost?: string | null;
};

/** Một mục của lưới: ảnh nhóm theo nguồn Drive, kèm chỉ số trong visiblePhotos. */
export type AlbumSection = { id: string; name: string; items: { p: PublicPhoto; idx: number }[]; ids: string[] };

// One shared selection per album (the share link belongs to one client), so it
// persists and is visible from any browser that opens the link.
const SHARED = "shared";

/** Vé mở khoá nhớ trên máy: khách quay lại / tải lại trang không phải gõ lại mật
 *  khẩu và thấy ngay ảnh mình đã chọn. Studio đổi mật khẩu là vé hết hiệu lực. */
const veKey = (slug: string) => `mstudo_album_ve:${slug}`;
function docVe(slug: string): string {
  try {
    return localStorage.getItem(veKey(slug)) ?? "";
  } catch {
    return "";
  }
}
function luuVe(slug: string, ve: string) {
  try {
    if (ve) localStorage.setItem(veKey(slug), ve);
    else localStorage.removeItem(veKey(slug));
  } catch {
    /* trình duyệt chặn bộ nhớ — lần sau nhập lại mật khẩu */
  }
}

export function useCustomerAlbum({
  album,
  initialPhotos,
  initialSources,
  initialSelected,
  initialDisliked,
  initialNotes,
  initialLock = NO_LOCK,
  shareIds,
  folders = null,
  initialDriveFolders,
  initialPeople,
  faceScan = null,
  faceSelfScan = false,
  textSearch = false,
  studioName = "Studio",
  studioHost = null,
}: CustomerAlbumProps) {
  const { t, lang } = useLang();

  const viewLocked = !!album.viewLocked;
  const [unlocked, setUnlocked] = useState(!viewLocked);
  // Được CHỌN ảnh chưa (album có mật khẩu: sau khi nhập đúng). Ref để trình xử lý
  // sự kiện và lượt đọc lại đọc được ngay.
  const [canPick, setCanPick] = useState(!album.hasPassword);
  const canPickRef = useRef(!album.hasPassword);
  const [pwOpen, setPwOpen] = useState(false);
  /** Thao tác khách vừa bấm lúc chưa mở khoá — làm nốt ngay sau khi mật khẩu đúng. */
  const afterUnlock = useRef<(() => void) | null>(null);
  // Album lấy ảnh từ máy studio: link ảnh chỉ đến sau khi mở khoá (xem LocalAlbumImg).
  const setLocalAlbum = useSetLocalAlbum();
  // Studio đang đăng dần ảnh từ máy (app desktop): còn bao nhiêu ảnh chưa lên album.
  const { pending: pendingPhotos, setPending: setPendingPhotos } = useLocalPending();
  const pendingRef = useRef(pendingPhotos);
  const pendingActive = pendingPhotos > 0;
  const [photos, setPhotos] = useState<PublicPhoto[]>(initialPhotos ?? []);
  const [sources, setSources] = useState<PublicSource[]>(initialSources ?? []);
  // Link thư mục Drive của album. Album có mật khẩu thì server chưa trả về gì
  // cho tới khi mở khoá, nên nhận thêm ở bước unlock().
  const [driveFolders, setDriveFolders] = useState<DriveFolder[]>(initialDriveFolders ?? []);
  // Chip lọc theo người. Album có mật khẩu thì server chưa gửi gì cho tới khi mở
  // khoá, nên cũng nhận thêm ở bước unlock() — giống photos/sources.
  const [people, setPeople] = useState<PersonChip[]>(initialPeople ?? []);
  /** Thêm / thay một "người" (dùng cho kết quả khách tự tìm — @/app/a/[slug]/useFaceSearch). */
  const upsertPerson = useCallback((chip: PersonChip) => {
    setPeople((ds) => (ds.some((p) => p.id === chip.id) ? ds.map((p) => (p.id === chip.id ? chip : p)) : [chip, ...ds]));
  }, []);
  // Album có mật khẩu: server component chưa biết gì trước khi mở khoá, nên tiến
  // độ này đến cùng lượt trả lời của /access.
  const [scan, setScan] = useState<TienDoQuet | null>(faceScan);
  /** Người đang lọc. null = không lọc. */
  const [personId, setPersonId] = useState<string | null>(null);
  /** Lọc theo số BIB / chữ trên ảnh (@/components/album/TextSearchBar). null = không lọc. */
  const [textFilter, setTextFilter] = useState<TextFilter | null>(null);

  const [password, setPassword] = useState("");
  // Vé mở khoá do /access phát ra (album có mật khẩu). Đính kèm mọi lượt ghi /
  // đồng bộ lựa chọn để máy chủ biết khách đã nhập đúng mật khẩu. Album không mật
  // khẩu thì vé rỗng và server không đòi.
  const accessRef = useRef<string>("");
  // Bản state của vé để thanh tìm chữ / yêu cầu sửa ảnh gửi vé thay mật khẩu.
  const [accessTok, setAccessTok] = useState("");
  const [pwError, setPwError] = useState(false);
  const [pwLoading, setPwLoading] = useState(false);

  // CẢ ALBUM (kể cả ảnh thư mục khác khi mở bằng link riêng từng thư mục). Phần
  // hiển thị dùng `selected` / `disliked` ở dưới — chỉ ảnh của link này.
  const [allSelected, setSelected] = useState<Set<string>>(new Set(initialSelected ?? []));
  // Ảnh khách KHÔNG THÍCH: ẩn khỏi lưới chọn, chỉ hiện ở tab riêng để khách xem
  // lại / bỏ đánh dấu. Studio dùng danh sách này để xoá file trên Drive gốc.
  const [allDisliked, setDisliked] = useState<Set<string>>(new Set(initialDisliked ?? []));
  const folderMode = !!folders?.length;
  const folderKey = folders?.join(",") ?? "";
  const ownIds = useMemo(() => (folderMode ? new Set(photos.map((p) => p.id)) : null), [folderMode, photos]);
  const selected = useMemo(() => (ownIds ? new Set([...allSelected].filter((id) => ownIds.has(id))) : allSelected), [allSelected, ownIds]);
  const disliked = useMemo(() => (ownIds ? new Set([...allDisliked].filter((id) => ownIds.has(id))) : allDisliked), [allDisliked, ownIds]);
  const [notes, setNotes] = useState<Record<string, string>>(initialNotes ?? {});
  // Ba chế độ xem: tất cả (đã ẩn ảnh không thích) · chỉ ảnh đã chọn · ảnh không thích.
  const [view, setView] = useState<AlbumView>("all");
  const selectedOnly = view === "selected";
  const dislikedOnly = view === "disliked";
  // Bản mới thêm tab "Chưa chọn": vẫn là chế độ "all", chỉ bớt thêm ảnh đã chọn.
  // Bản cũ không bao giờ bật cờ này.
  const [onlyUnpicked, setOnlyUnpicked] = useState(false);
  const [activeTab, setActiveTab] = useState<string>("all");
  // Nút "Xem album" trên ảnh bìa cuộn thẳng xuống phần chọn ảnh.
  const contentRef = useRef<HTMLDivElement | null>(null);
  const scrollToContent = useCallback(() => {
    contentRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, []);

  const [lbIdx, setLbIdx] = useState<number | null>(null);

  // Nạp danh sách ảnh mới nhất (album đang đăng dần). Đang mở ảnh lớn thì để sau
  // khi đóng — đổi danh sách lúc ấy sẽ làm ảnh đang xem nhảy sang tấm khác.
  const lbOpenRef = useRef(false);
  lbOpenRef.current = lbIdx !== null;
  const liveDue = useRef(false);
  const loadLive = useCallback(async () => {
    if (lbOpenRef.current) {
      liveDue.current = true;
      return;
    }
    liveDue.current = false;
    try {
      const res = await fetch(`/api/a/${album.slug}/live${folderKey ? `?f=${folderKey}` : ""}`, {
        cache: "no-store",
        headers: accessRef.current ? { "x-album-access": accessRef.current } : undefined,
      });
      if (!res.ok) return;
      const d = await res.json();
      if (Array.isArray(d.photos) && d.photos.length) setPhotos(d.photos);
      if (Array.isArray(d.sources)) setSources(d.sources);
      if (d.local) setLocalAlbum(d.local);
    } catch {
      /* mất mạng — lượt hỏi sau thử lại */
    }
  }, [album.slug, setLocalAlbum, folderKey]);
  useEffect(() => {
    if (lbIdx === null && liveDue.current) void loadLive();
  }, [lbIdx, loadLive]);
  /**
   * Khung xem ảnh đang lật qua danh sách nào.
   *
   * `null` = lưới ảnh (mặc định). Một mảng id = MỘT CHUỖI ảnh na ná nhau trong
   * khối gợi ý: những tấm đó đã bị tách khỏi lưới, nên nếu khung xem cứ bám vào
   * `visiblePhotos` thì khách KHÔNG có đường nào xem lớn chúng — mà xem lớn mới
   * là lúc khách quyết định có lấy thêm tấm nào không.
   *
   * Dùng LẠI đúng khung xem của lưới chứ không dựng khung thứ hai: khách được
   * phóng to, xem chìm/nổi, thả tim, ghi chú y như mọi tấm khác — một khung xem
   * riêng cho ảnh trùng sẽ thiếu mất vài thứ trong số đó và không ai nhớ ra.
   */
  const [lbGroup, setLbGroup] = useState<string[] | null>(null);
  // Trạng thái lưu. `ledger` là sổ trên máy (xem @/lib/album-offline): nó — chứ
  // không phải lượt fetch gần nhất — mới là nguồn sự thật cho "đã lưu hay chưa".
  const [ledger, setLedger] = useState<AlbumLedger>(() =>
    newLedger(album.slug, { selected: initialSelected ?? [], disliked: initialDisliked ?? [], notes: initialNotes ?? {} }, Date.now())
  );
  const [saveActivity, setSaveActivity] = useState<SaveActivity>("idle");
  const [online, setOnline] = useState(true);
  const [copied, setCopied] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [notifyingDone, setNotifyingDone] = useState(false);
  /** Cùng việc với `notifyingDone` nhưng đọc được NGAY — xem notifyDone(). */
  const dangBaoRef = useRef(false);
  const [doneSent, setDoneSent] = useState(false);
  // KHOÁ LỰA CHỌN (xem @/lib/album-lock): khách chốt gửi studio ⇒ chỉ còn xem,
  // mọi máy cùng mở link cũng thấy khoá ở nhịp đọc kế tiếp. Ref để các trình xử
  // lý sự kiện / lượt lưu đã hẹn giờ đọc được ngay, không chờ vòng render.
  const [lock, setLock] = useState<SelectionLock>(initialLock);
  const lockRef = useRef<SelectionLock>(initialLock);
  // Hộp xác nhận "chốt & gửi" (chốt là khoá nên phải hỏi lại một lần) và hộp
  // "yêu cầu chọn thêm".
  const [doneAsk, setDoneAsk] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [moreNote, setMoreNote] = useState("");
  const [requestingMore, setRequestingMore] = useState(false);
  // Các chuỗi ảnh na ná nhau (do khách tự bấm tìm) và có đang ẩn bản trùng không.
  // Không lưu xuống sổ ngoại tuyến: đây là kết quả của một lượt quét, không phải
  // lựa chọn của khách — gửi nó lên máy chủ là gửi một thứ studio không cần.
  const [dupGroups, setDupGroups] = useState<DuplicateGroup[] | null>(null);
  const [hideDupes, setHideDupes] = useState(false);
  // Nút "bỏ chọn tất cả" đã bấm lần một, đang chờ xác nhận. Xoá một buổi chiều
  // ngồi chọn ảnh cưới bằng MỘT cú bấm nhầm là thứ không có đường quay lại — sổ
  // trên máy cũng đã ghi đè, và bản trên máy chủ sẽ bị đè ngay lượt lưu kế tiếp.
  const [resetArmed, setResetArmed] = useState(false);

  const wm = album.watermark_enabled ? album.watermark_text || studioName : null;

  // Share-mode: viewing a pre-filtered set of photos shared by the customer.
  const shareMode = shareIds != null && shareIds.length > 0;
  const shareSet = useMemo(() => shareIds ? new Set(shareIds) : null, [shareIds]);

  const [shareUrl, setShareUrl] = useState<string | null>(null);
  const [folderShareOpen, setFolderShareOpen] = useState(false);
  /** Link chỉ thấy ảnh của các thư mục này, trên tên miền của studio. */
  function folderUrl(ids: string[]): string {
    const rel = folderPath(album.slug, ids);
    const built = studioUrl(studioHost, rel);
    return /^https?:\/\//i.test(built) ? built : `${window.location.origin}${rel}`;
  }
  const [shareBusy, setShareBusy] = useState(false);
  async function shareSelected() {
    if (selected.size === 0 || shareBusy) return;
    setShareBusy(true);
    // Domain studio (nếu đã bật website riêng) chứ không phải host khách đang
    // mở — khách có thể vào từ link mstudo.com, link chia sẻ vẫn phải là của studio.
    const rel = `/a/${album.slug}`;
    const built = studioUrl(studioHost, rel);
    const abs = /^https?:\/\//i.test(built) ? built : `${window.location.origin}${rel}`;
    try {
      const res = await fetch(`/api/album/${album.slug}/share`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ photoIds: [...selected] }),
      });
      if (res.ok) {
        const { token } = await res.json();
        setShareUrl(`${abs}?s=${token}`);
      } else {
        setShareUrl(`${abs}?share=${[...selected].join(",")}`);
      }
    } catch {
      setShareUrl(`${abs}?share=${[...selected].join(",")}`);
    }
    setShareBusy(false);
  }

  // Refs hold the latest selection so the debounced save uses fresh data.
  const selectedRef = useRef(allSelected);
  const dislikedRef = useRef(allDisliked);
  const notesRef = useRef(notes);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Sổ trên máy, bản ref — để lượt lưu đã hẹn giờ và các trình xử lý sự kiện đọc
  // được bản mới nhất mà không phải phụ thuộc vào vòng render.
  const ledgerRef = useRef(ledger);
  const savingRef = useRef(false);
  // Hẹn giờ THỬ LẠI, tách khỏi `saveTimer` (hẹn giờ gộp lượt bấm): `saveTimer`
  // có giá trị nghĩa là "khách vừa bấm, chờ 250ms gộp lại", còn thử lại là việc
  // của mạng — hai thứ này lẫn vào nhau thì vòng đọc lại sẽ bị chặn vĩnh viễn
  // khi đang mất mạng.
  const retryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const retryDelay = useRef(0);
  // Máy chủ đã TỪ CHỐI hẳn bản này (quá hạn mức, album đóng): dừng mọi lượt gửi
  // lại tự động cho tới khi khách thao tác tiếp. Không có cờ này thì khối
  // `finally` bên dưới lại hẹn giờ gửi tiếp sau 250ms và ta có một vòng lặp vô
  // hạn nã 4xx vào máy chủ.
  const rejectedRef = useRef(false);
  // Ảnh nằm trong lượt gửi KHÔNG rõ kết quả (rớt mạng giữa chừng, máy chủ lỗi): có
  // thể đã ghi rồi, nên lượt sau phải gửi lại dù khách đã bấm trả về như cũ.
  const unsureRef = useRef<Set<string>>(new Set());

  /** Ghi sổ vào state + ổ đĩa. Mọi thay đổi sổ đều phải đi qua đây. */
  const commitLedger = useCallback((next: AlbumLedger) => {
    ledgerRef.current = next;
    setLedger(next);
    void saveLedger(next);
  }, []);

  /** Bản lựa chọn khách đang thấy trên máy này. */
  const currentPicks = useCallback((): AlbumPicks => {
    const sel = [...selectedRef.current];
    const dis = [...dislikedRef.current];
    const noteMap: Record<string, string> = {};
    for (const id of [...sel, ...dis]) if (notesRef.current[id]?.trim()) noteMap[id] = notesRef.current[id];
    return { selected: sel, disliked: dis, notes: noteMap };
  }, []);

  /** Đưa một bản lựa chọn (đã hoà giải) lên màn hình. */
  const applyPicks = useCallback((p: AlbumPicks) => {
    const sel = new Set(p.selected);
    const dis = new Set(p.disliked);
    selectedRef.current = sel;
    dislikedRef.current = dis;
    notesRef.current = p.notes;
    setSelected(sel);
    setDisliked(dis);
    setNotes(p.notes);
  }, []);

  /**
   * Nhận trạng thái khoá mới từ máy chủ. Studio vừa MỞ LẠI (khoá → mở) thì báo
   * khách một câu và cho gửi lại bình thường.
   */
  const applyLock = useCallback((next: SelectionLock | null | undefined) => {
    const n = next ?? NO_LOCK;
    const was = !!lockRef.current.lockedAt;
    lockRef.current = n;
    setLock(n);
    if (n.lockedAt) {
      setDoneSent(true);
    } else if (was) {
      setDoneSent(false);
      rejectedRef.current = false;
      flashToastRef.current?.(dict.caReopened[langRef.current]);
    }
  }, []);

  /** Vé không còn dùng được (studio đổi mật khẩu) → về chế độ chỉ xem. */
  const mustReenter = useCallback(() => {
    luuVe(album.slug, "");
    accessRef.current = "";
    setAccessTok("");
    setPassword("");
    canPickRef.current = false;
    setCanPick(false);
  }, [album.slug]);

  const scheduleRetry = useCallback(() => {
    if (retryTimer.current) return;
    // Lùi dần 3s → 6s → 12s… tối đa 1 phút. Khách ngồi chọn ảnh trong vùng sóng
    // yếu cả tiếng: thử lại mỗi 3 giây suốt cả tiếng là đốt pin vô ích.
    retryDelay.current = Math.min(retryDelay.current ? retryDelay.current * 2 : 3000, 60_000);
    retryTimer.current = setTimeout(() => {
      retryTimer.current = null;
      void saveNowRef.current?.();
    }, retryDelay.current);
  }, []);

  const saveNow = useCallback(async () => {
    if (saveTimer.current) {
      clearTimeout(saveTimer.current);
      saveTimer.current = null;
    }
    if (savingRef.current) return; // một lượt đang bay; xong nó sẽ tự gửi tiếp nếu còn chờ
    const l = ledgerRef.current;
    if (!isPending(l)) {
      setSaveActivity("idle");
      return;
    }
    // Chụp lại mốc + bản ĐANG GỬI. Khách bấm thêm giữa chừng thì `editedAt` đã
    // nhảy lên, và markSynced sẽ chỉ đóng dấu tới đúng mốc này — lượt bấm mới
    // vẫn còn trong hàng chờ thay vì bị coi là đã lưu.
    const sentAt = l.editedAt;
    const sentPicks = l.picks;
    const changed = [...new Set([...changedIds(l.base, sentPicks), ...unsureRef.current])];
    savingRef.current = true;
    setSaveActivity("saving");
    try {
      const res = await fetch(`/api/a/${album.slug}/select`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sessionId: SHARED,
          photoIds: sentPicks.selected,
          // Máy chủ chỉ ghi các ảnh này — không đè lựa chọn của người đang chọn cùng.
          changed,
          dislikedIds: sentPicks.disliked,
          notes: sentPicks.notes,
          access: accessRef.current || undefined,
        }),
        keepalive: true,
      });
      if (res.status === 423) {
        // Máy khác vừa chốt gửi studio: bỏ phần sửa dở trên máy này, lấy đúng
        // bản đã chốt trên máy chủ (đọc lại ngay sau khi lượt này đóng).
        const d = await res.json().catch(() => ({}));
        applyLock({ lockedAt: d.lockedAt ?? new Date().toISOString(), moreRequestedAt: d.moreRequestedAt ?? null, moreNote: d.moreNote ?? null });
        rejectedRef.current = true;
        setSaveActivity("idle");
        flashToast(t("caLockedToast"));
        window.setTimeout(() => void refreshRef.current?.(), 0);
        return;
      }
      if (res.status === 401) {
        // Studio vừa đổi mật khẩu: vé cũ hết hiệu lực. Lựa chọn vẫn nằm trong sổ
        // trên máy, nhập mật khẩu mới là gửi nốt.
        rejectedRef.current = true;
        setSaveActivity("failed");
        mustReenter();
        setPwOpen(true);
        return;
      }
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        setSaveActivity("failed");
        // 4xx là máy chủ TỪ CHỐI (quá hạn mức, album đóng…) — thử lại cũng chỉ
        // bị từ chối tiếp, nên báo cho khách một câu rồi thôi. 429/5xx là trục
        // trặc tạm thời thì cứ thử lại.
        if (res.status >= 400 && res.status < 500 && res.status !== 429) {
          rejectedRef.current = true;
          flashToast(d.error === "limit_exceeded" ? t("limitReached") : `${t("saveErr")} (${d.error ?? res.status})`);
        } else {
          unsureRef.current = new Set(changed);
          scheduleRetry();
        }
        return;
      }
      retryDelay.current = 0;
      rejectedRef.current = false;
      unsureRef.current = new Set();
      commitLedger(markSynced(ledgerRef.current, sentAt, sentPicks));
      setSaveActivity("idle");
    } catch {
      // Mất mạng. KHÔNG báo toast: lựa chọn đã nằm an toàn trên máy, và viên
      // trạng thái đã nói "chờ mạng" — hiện thêm thông báo lỗi mỗi lần bấm chỉ
      // làm khách tưởng mình mất công chọn lại.
      unsureRef.current = new Set(changed);
      setSaveActivity("failed");
      scheduleRetry();
    } finally {
      savingRef.current = false;
      // Bấm thêm trong lúc gửi → gửi tiếp ngay bản mới. KHÔNG làm điều này khi
      // máy chủ vừa từ chối hẳn: gửi lại cũng chỉ bị từ chối tiếp.
      if (!rejectedRef.current && isPending(ledgerRef.current) && !retryTimer.current && !saveTimer.current) {
        saveTimer.current = setTimeout(() => void saveNowRef.current?.(), 250);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [album.slug, commitLedger, scheduleRetry, applyLock]);

  // `scheduleRetry` và khối `finally` ở trên cần gọi lại chính `saveNow` — giữ
  // qua ref để hai callback không phải phụ thuộc lẫn nhau vòng tròn.
  const saveNowRef = useRef<(() => Promise<void>) | null>(null);
  saveNowRef.current = saveNow;

  /**
   * Khách vừa chạm vào lựa chọn: ghi xuống MÁY trước (đồng bộ, không thể hỏng),
   * rồi mới hẹn giờ gửi lên máy chủ.
   */
  const recordEdit = useCallback(() => {
    commitLedger(applyEdit(ledgerRef.current, currentPicks(), Date.now()));
    // Khách vừa đổi lựa chọn ⇒ bản mới có thể được máy chủ nhận (ví dụ vừa bỏ
    // chọn để về dưới hạn mức), nên bỏ cờ từ chối và cho gửi lại.
    rejectedRef.current = false;
    if (retryTimer.current) {
      // Khách vừa thao tác ⇒ thử lại ngay, đừng bắt chờ hết nhịp lùi.
      clearTimeout(retryTimer.current);
      retryTimer.current = null;
      retryDelay.current = 0;
    }
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => void saveNowRef.current?.(), 250);
  }, [commitLedger, currentPicks]);

  // Flush a pending save immediately (e.g. before the page unloads).
  const flush = useCallback(() => {
    if (saveTimer.current) void saveNow();
  }, [saveNow]);

  /**
   * Gộp bản của máy chủ vào sổ. `fromDisk` = lần đầu mở trang: đọc sổ đã cất
   * trên máy ra để hoà giải với bản máy chủ mà server component vừa dựng.
   */
  const hydrate = useCallback(
    async (server: AlbumPicks, fromDisk: boolean) => {
      // Đã khoá: bản trên máy chủ là bản studio nhận — bỏ mọi phần sửa dở còn
      // nằm trong sổ máy này (gửi lên cũng bị từ chối).
      if (lockRef.current.lockedAt) {
        applyPicks(server);
        commitLedger(newLedger(album.slug, server, Date.now()));
        return;
      }
      const stored = fromDisk ? await loadLedger(album.slug) : ledgerRef.current;
      const out = mergeFromServer(stored, server, album.slug, Date.now());
      applyPicks(out.picks);
      commitLedger(out.ledger);
      // `rejectedRef`: máy chủ đã từ chối hẳn bản này. Vòng đọc lại chạy mỗi 20
      // giây, nên nếu vẫn đẩy thì cứ 20 giây khách lại ăn một thông báo lỗi y
      // như cũ. Chờ khách thao tác tiếp (recordEdit bỏ cờ) rồi hãy gửi.
      if (out.needsPush && !rejectedRef.current) {
        if (saveTimer.current) clearTimeout(saveTimer.current);
        saveTimer.current = setTimeout(() => void saveNowRef.current?.(), 250);
      }
    },
    [album.slug, applyPicks, commitLedger]
  );

  /** Lúc lượt đọc lại gần nhất THẬT SỰ được gửi đi — xem `refreshOnReturn` bên dưới. */
  const lastRefreshAt = useRef(0);
  // Keep the shared selection in sync with other people viewing the same link.
  // Không còn "cửa sổ ân hạn" theo thời gian như trước: sổ biết chính xác thay
  // đổi nào chưa lên máy chủ, nên hoà giải theo từng ảnh (xem @/lib/album-offline)
  // thay vì chặn cả lượt đọc.
  const refresh = useCallback(async () => {
    if (saveTimer.current || savingRef.current) return; // có bản đang chờ gửi — đọc sau
    lastRefreshAt.current = Date.now();
    try {
      const res = await fetch(`/api/a/${album.slug}/select`, {
        cache: "no-store",
        headers: accessRef.current ? { "x-album-access": accessRef.current } : undefined,
      });
      if (!res.ok) return;
      const data = await res.json();
      if (data.needsPassword) {
        // Chưa mở khoá: máy chủ không gửi lựa chọn. TUYỆT ĐỐI không hoà giải bản
        // rỗng này vào sổ trên máy — sẽ xoá mất lựa chọn đã cất. Đang giữ vé mà
        // vẫn bị đòi = studio vừa đổi mật khẩu.
        if (canPickRef.current) mustReenter();
      } else {
        // Máy chủ cũ (chưa trả `lock`) thì giữ nguyên trạng thái đang có.
        if ("lock" in data) applyLock(data.lock);
        await hydrate(
          { selected: data.selected ?? [], disliked: data.disliked ?? [], notes: data.notes ?? {} },
          false
        );
      }
      // Album đăng dần: số ảnh còn lại đổi = vừa có thêm ảnh lên album → nạp lại danh sách.
      if (typeof data.pending === "number" && data.pending !== pendingRef.current) {
        pendingRef.current = data.pending;
        setPendingPhotos(data.pending);
        void loadLive();
      }
    } catch {
      /* mất mạng — sổ trên máy vẫn nguyên, thử lại ở nhịp sau */
    }
  }, [album.slug, hydrate, loadLive, setPendingPhotos, applyLock, mustReenter]);
  const refreshRef = useRef<(() => Promise<void>) | null>(null);
  refreshRef.current = refresh;

  // Khách bấm "đã chọn xong" → lưu nốt lựa chọn rồi báo studio (chuông + push +
  // Zalo). Giữ cờ doneSent để đổi nhãn nút; vẫn cho báo lại nếu khách đổi ý.
  async function notifyDone() {
    // Chốt bằng REF chứ không bằng state: state chỉ đổi ở lượt dựng sau, nên hai
    // cú chạm sát nhau (hay tay run trên điện thoại) lọt cả hai và studio nhận
    // hai thông báo cho cùng một lần chọn.
    setDoneAsk(false);
    if (dangBaoRef.current || lockRef.current.lockedAt) return;
    dangBaoRef.current = true;
    setNotifyingDone(true);
    if (saveTimer.current) {
      clearTimeout(saveTimer.current);
      saveTimer.current = null;
    }
    await saveNow();
    // CHỐT QUAN TRỌNG: chỉ báo "khách đã chọn xong" khi lựa chọn THẬT SỰ đã lên
    // máy chủ. Trước đây lượt lưu hỏng vẫn gửi thông báo, nên studio nhận tin
    // "chọn xong 42 ảnh" rồi mở ra thấy danh sách cũ — tệ hơn cả không báo gì.
    if (isPending(ledgerRef.current)) {
      setNotifyingDone(false);
      dangBaoRef.current = false;
      flashToast(
        online
          ? t("caDoneNotSynced")
          : t("caDoneOffline")
      );
      return;
    }
    try {
      const res = await fetch(`/api/a/${album.slug}/done`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ access: accessRef.current || undefined }),
      });
      if (res.ok) {
        const d = await res.json().catch(() => ({}));
        setDoneSent(true);
        if (d.lock) applyLock(d.lock);
        flashToast(t("caDoneSent"));
      } else {
        flashToast(t("caDoneFailed"));
      }
    } catch {
      flashToast(t("caDoneNoConn"));
    }
    setNotifyingDone(false);
    dangBaoRef.current = false;
  }

  /** Khách đã chốt nhưng muốn chọn thêm: gửi yêu cầu, studio quyết định mở lại. */
  async function requestMore() {
    if (requestingMore) return;
    setRequestingMore(true);
    try {
      const res = await fetch(`/api/a/${album.slug}/more`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ note: moreNote, access: accessRef.current || undefined }),
      });
      const d = await res.json().catch(() => ({}));
      if (res.ok) {
        applyLock(d.lock);
        setMoreOpen(false);
        flashToast(t("caMoreSent"));
      } else if (res.status === 409) {
        // Studio đã mở lại trước khi yêu cầu tới: chọn tiếp luôn được.
        applyLock(d.lock);
        setMoreOpen(false);
      } else {
        flashToast(t("caMoreFailed"));
      }
    } catch {
      flashToast(t("caMoreFailed"));
    }
    setRequestingMore(false);
  }

  /** Mở hộp hỏi mật khẩu; `then` = thao tác làm nốt sau khi mở khoá. */
  function askPassword(then?: () => void) {
    afterUnlock.current = then ?? null;
    setPwError(false);
    setPwOpen(true);
  }
  const closePw = useCallback(() => {
    afterUnlock.current = null;
    setPwOpen(false);
  }, []);

  /**
   * Chặn thao tác chọn: album có mật khẩu mà chưa nhập ⇒ hỏi mật khẩu; lựa chọn
   * đang khoá ⇒ nhắc khách một câu.
   */
  function blocked(then?: () => void) {
    if (!canPickRef.current) {
      askPassword(then);
      return true;
    }
    if (!lockRef.current.lockedAt) return false;
    flashToast(t("caLockedToast"));
    return true;
  }

  const limit = album.selection_limit;

  function toggle(id: string) {
    // Mở khoá xong mới biết ảnh này đã được chọn từ trước hay chưa — chọn rồi thì
    // để yên, đừng làm nốt cú bấm thành BỎ chọn.
    if (blocked(() => !selectedRef.current.has(id) && toggle(id))) return;
    const next = new Set(selectedRef.current);
    if (next.has(id)) next.delete(id);
    else {
      if (limit != null && next.size >= limit) {
        flashToast(t("limitReached"));
        return;
      }
      next.add(id);
      // Thích lại một ảnh đã đánh dấu không thích ⇒ bỏ khỏi danh sách không thích.
      if (dislikedRef.current.has(id)) {
        const d = new Set(dislikedRef.current);
        d.delete(id);
        dislikedRef.current = d;
        setDisliked(d);
      }
    }
    selectedRef.current = next;
    setSelected(next);
    recordEdit();
  }

  // Không thích / bỏ không thích. Khi đánh dấu không thích: ảnh rời khỏi lựa chọn
  // (hai trạng thái loại trừ nhau) và bị ẩn khỏi lưới, chuyển sang tab riêng.
  function toggleDislike(id: string) {
    if (blocked(() => !dislikedRef.current.has(id) && toggleDislike(id))) return;
    const next = new Set(dislikedRef.current);
    const adding = !next.has(id);
    if (adding) next.add(id);
    else next.delete(id);
    dislikedRef.current = next;
    setDisliked(next);

    if (adding && selectedRef.current.has(id)) {
      const s = new Set(selectedRef.current);
      s.delete(id);
      selectedRef.current = s;
      setSelected(s);
    }
    recordEdit();
    flashToast(adding ? t("dislikedMoved") : t("undislikedBack"));
  }

  /**
   * Bỏ TOÀN BỘ lựa chọn: ảnh đã chọn, ảnh không thích, và mọi ghi chú.
   *
   * Đi qua đúng đường của một lượt sửa bình thường (`recordEdit`) chứ không gọi
   * thẳng máy chủ: nhờ vậy nó cũng được sổ trên máy ghi lại, cũng thử lại khi
   * mất mạng, và cũng hoà giải đúng nếu album đang mở trên một điện thoại khác —
   * "xoá hết" là một thay đổi như mọi thay đổi khác, không phải một lối đi riêng.
   */
  function resetPicks() {
    setResetArmed(false);
    if (blocked()) return;
    if (selected.size === 0 && disliked.size === 0) return;
    // Link riêng từng thư mục: chỉ bỏ ảnh của thư mục này, không đụng phía bên kia.
    const other = (id: string) => !!ownIds && !ownIds.has(id);
    selectedRef.current = new Set([...selectedRef.current].filter(other));
    dislikedRef.current = new Set([...dislikedRef.current].filter(other));
    notesRef.current = Object.fromEntries(Object.entries(notesRef.current).filter(([id]) => other(id)));
    setSelected(selectedRef.current);
    setDisliked(dislikedRef.current);
    setNotes(notesRef.current);
    // Về lại lưới đầy đủ: đứng ở tab "ảnh đã chọn" sau khi vừa xoá sạch thì
    // khách nhìn thấy một trang trắng và tưởng album hỏng.
    setView("all");
    setOnlyUnpicked(false);
    recordEdit();
    flashToast(t("resetDone"));
  }

  function setNote(id: string, text: string) {
    if (blocked()) return;
    const next = { ...notesRef.current, [id]: text };
    notesRef.current = next;
    setNotes(next);
    recordEdit();
  }

  function flashToast(msg: string) {
    setToast(msg);
    window.setTimeout(() => setToast(null), 2400);
  }
  // applyLock (useCallback) cần báo toast + đọc ngôn ngữ hiện tại.
  const flashToastRef = useRef<((m: string) => void) | null>(null);
  flashToastRef.current = flashToast;
  const langRef = useRef(lang);
  langRef.current = lang;

  function unlock(e: React.FormEvent) {
    e.preventDefault();
    void openWith({ password });
  }

  /** Mở khoá bằng mật khẩu khách gõ, hoặc bằng vé máy này đã nhớ (`access`). */
  async function openWith(cred: { password: string } | { access: string }) {
    const quiet = "access" in cred;
    setPwLoading(true);
    setPwError(false);
    // Mất mạng / máy chủ trả trang lỗi: fetch hoặc .json() ném lỗi — không bắt
    // thì nút kẹt ở "Đang mở…" tới khi khách tải lại trang.
    let data;
    try {
      const res = await fetch(`/api/a/${album.slug}/access`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...cred, f: folderKey || undefined }),
      });
      if (!res.ok) {
        // Vé nhớ sẵn hỏng thì im lặng ở chế độ chỉ xem, khách bấm chọn sẽ được hỏi.
        if (!quiet) setPwError(true);
        else if (res.status === 401) luuVe(album.slug, "");
        return;
      }
      data = await res.json();
    } catch {
      if (!quiet) setPwError(true);
      return;
    } finally {
      setPwLoading(false);
    }
    accessRef.current = typeof data.access === "string" ? data.access : "";
    setAccessTok(accessRef.current);
    luuVe(album.slug, accessRef.current);
    setDriveFolders(data.driveFolders ?? []);
    // Album xem tự do đã có sẵn ảnh, người, link ảnh từ trang — không đè lại (đè
    // là mất kết quả khách vừa tự tìm theo khuôn mặt).
    if (viewLocked) {
      setPhotos(data.photos ?? []);
      setSources(data.sources ?? []);
      setPeople(data.people ?? []);
      setScan((data.faceScan ?? null) as TienDoQuet | null);
    }
    rejectedRef.current = false;
    applyLock(data.lock);
    // Album có mật khẩu: server component chưa gửi lựa chọn nào, nên bản của máy
    // chủ đến ở đây. Vẫn phải hoà giải với sổ trên máy — khách nhập mật khẩu lại
    // sau khi chọn dở lúc mất mạng là đúng tình huống cần cứu.
    await hydrate(
      { selected: data.selected ?? [], disliked: data.disliked ?? [], notes: data.notes ?? {} },
      true
    );
    if (viewLocked) setLocalAlbum(data.local ?? null);
    canPickRef.current = true;
    setCanPick(true);
    setUnlocked(true);
    setPwOpen(false);
    const then = afterUnlock.current;
    afterUnlock.current = null;
    then?.();
  }

  // Máy này đã nhập đúng mật khẩu lần trước → mở lại quyền chọn, khỏi gõ lại.
  // Link chia sẻ chỉ để xem nên không cần.
  useEffect(() => {
    if (!album.hasPassword || viewLocked || shareMode) return;
    const access = docVe(album.slug);
    if (access) void openWith({ access });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [album.slug]);

  // Các tấm bị ẩn khi khách bật "chỉ hiện bản nét nhất". Ảnh khách ĐÃ CHỌN không
  // bao giờ nằm trong đây — một tấm biến mất khỏi lưới ngay sau khi vừa bấm chọn
  // là lỗi khó chịu nhất mà tính năng này có thể gây ra.
  const dupHidden = useMemo(
    () => (hideDupes && dupGroups ? duplicatesToHide(dupGroups, selected) : null),
    [hideDupes, dupGroups, selected]
  );

  /** Người đang lọc — giữ ở đây để cả lưới và dòng đếm dùng chung. */
  const activePerson = useMemo(
    () => people.find((p) => p.id === personId) ?? null,
    [people, personId]
  );
  /** id ảnh → id file Drive, để ảnh bìa chip không phải quét mảng photos mỗi lần vẽ. */
  const driveIdOf = useMemo(
    () => new Map(photos.map((p) => [p.id, p.drive_file_id])),
    [photos]
  );
  // Cỡ ảnh lớn theo màn hình thật (xem @/lib/use-img-width) — dùng để gọi sẵn
  // ảnh kế bên trong khung xem.
  const fullW = useFullImageWidth();

  const visiblePhotos = useMemo(() => {
    const tabbed = activeTab === "all" ? photos : photos.filter((p) => p.source_id === activeTab);
    // Lọc theo người TRƯỚC mọi luật khác: nó là câu hỏi "cho tôi xem ảnh của mẹ
    // tôi", còn "đã chọn / không thích" là cách xem TRONG tập ảnh đó.
    const byPerson = filterByPerson(tabbed, activePerson);
    const base = textFilter ? byPerson.filter((p) => textFilter.ids.has(p.id)) : byPerson;
    // Luật lọc (kể cả "ảnh không thích biến khỏi lưới") nằm ở lib dùng chung với
    // route lưu lựa chọn — xem src/lib/album-dislike.ts.
    const viewed = filterByView(base, { view, selected, disliked, shareSet });
    // Tab "Chưa chọn" (chỉ bản mới): chế độ "all" bớt thêm ảnh đã chọn.
    const shown = onlyUnpicked && view === "all" && !shareSet ? viewed.filter((p) => !selected.has(p.id)) : viewed;
    // Ẩn bản trùng CHỈ ở tab "tất cả": vào tab "ảnh đã chọn" mà vẫn bị giấu bớt
    // thì khách đếm lại lựa chọn của mình sẽ ra thiếu.
    return dupHidden && view === "all" ? shown.filter((p) => !dupHidden.has(p.id)) : shown;
  }, [photos, activeTab, activePerson, textFilter, view, selected, disliked, shareSet, dupHidden, onlyUnpicked]);
  const selectedPhotos = useMemo(() => photos.filter((p) => selected.has(p.id)), [photos, selected]);

  /** Dãy ảnh khung xem đang lật qua — xem ghi chú ở `lbGroup`. */
  const lbPhotos = useMemo(() => {
    if (!lbGroup) return visiblePhotos;
    const byId = new Map(photos.map((p) => [p.id, p]));
    return lbGroup.map((id) => byId.get(id)).filter((p): p is PublicPhoto => !!p);
  }, [lbGroup, visiblePhotos, photos]);

  // Only sources that actually contain photos become tabs/sections (a parent
  // folder with only sub-folders has no direct photos and is skipped).
  const tabSources = useMemo(
    () => sources.filter((s) => photos.some((p) => p.source_id === s.id)),
    [sources, photos]
  );

  // Group visible photos into sections by Drive source (each link = a section),
  // keeping each photo's index within visiblePhotos for lightbox navigation.
  const sections = useMemo((): AlbumSection[] => {
    const indexed = visiblePhotos.map((p, idx) => ({ p, idx }));
    if (activeTab !== "all" || selectedOnly || dislikedOnly || tabSources.length <= 1) {
      return [{ id: "all", name: "", items: indexed, ids: indexed.map((x) => x.p.id) }];
    }
    const byId = new Map<string, { p: PublicPhoto; idx: number }[]>();
    for (const it of indexed) {
      const sid = it.p.source_id ?? "none";
      if (!byId.has(sid)) byId.set(sid, []);
      byId.get(sid)!.push(it);
    }
    const ordered: AlbumSection[] = [];
    for (const s of sources) {
      if (byId.has(s.id)) {
        ordered.push({ id: s.id, name: s.name, items: byId.get(s.id)!, ids: byId.get(s.id)!.map((x) => x.p.id) });
        byId.delete(s.id);
      }
    }
    for (const [sid, items] of byId) ordered.push({ id: sid, name: sid === "none" ? dict.caOtherGroup[lang] : "", items, ids: items.map((x) => x.p.id) });
    return ordered;
  }, [visiblePhotos, sources, selectedOnly, dislikedOnly, activeTab, tabSources.length, lang]);

  function copyList() {
    navigator.clipboard.writeText(selectedPhotos.map((p) => stripExtension(p.name)).join("\n"));
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
    flashToast(t("copied"));
  }
  function exportList() {
    const text = selectedPhotos
      .map((p) => {
        const note = notes[p.id]?.trim();
        return stripExtension(p.name) + (note ? ` — ${note}` : "");
      })
      .join("\n");
    triggerDownload(
      new Blob([text], { type: "text/plain;charset=utf-8" }),
      `${album.slug}-selection.txt`
    );
  }

  /** Đóng khung xem. LUÔN trả danh sách về lưới — mở lại từ lưới mà vẫn còn kẹt
   *  trong một chuỗi ảnh trùng thì mũi tên chỉ đi được ba tấm rồi hết. */
  const closeLightbox = useCallback(() => {
    setLbIdx(null);
    setLbGroup(null);
  }, []);

  /** Mở khung xem trên MỘT CHUỖI ảnh na ná nhau, dừng ở tấm được bấm. */
  const openGroup = useCallback((ids: string[], id: string) => {
    setLbGroup(ids);
    setLbIdx(Math.max(0, ids.indexOf(id)));
  }, []);

  /** Mở khung xem từ LƯỚI. Luôn xoá chuỗi đang giữ trước khi mở: quên bước này
   *  thì mở một tấm ở lưới ngay sau khi vừa xem một chuỗi sẽ lật nhầm danh sách. */
  //
  //  Dãy ảnh được CHỐT tại lúc mở: bấm "Không thích" (ảnh rời khỏi lưới) hay bỏ
  //  chọn ở tab "Đã chọn" không còn làm khung xem tự trôi sang tấm kế — trước đây
  //  khách bấm "Ghi chú" ngay sau đó là ghi chú gắn nhầm vào ảnh bên cạnh. Tấm
  //  vừa đánh dấu vẫn đứng đó (nút đổi màu), khách tự lật tiếp hoặc bấm lại để
  //  hoàn tác.
  const openFromGrid = useCallback((idx: number) => {
    setLbGroup(visiblePhotos.map((p) => p.id));
    setLbIdx(idx);
  }, [visiblePhotos]);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (lbIdx === null) return;
      // Đang gõ ghi chú cho ảnh: ←/→ là để di con trỏ, không phải chuyển ảnh.
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable)) return;
      if (e.key === "ArrowRight") setLbIdx((i) => (i === null ? i : Math.min(lbPhotos.length - 1, i + 1)));
      else if (e.key === "ArrowLeft") setLbIdx((i) => (i === null ? i : Math.max(0, i - 1)));
      else if (e.key === "Escape") closeLightbox();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [lbIdx, lbPhotos.length, closeLightbox]);

  // Đánh dấu "không thích" ngay trong lightbox làm ảnh rời khỏi danh sách đang
  // xem. Kẹp lại chỉ số để lightbox trôi sang ảnh kế tiếp, chỉ đóng khi hết ảnh.
  useEffect(() => {
    if (lbIdx === null) return;
    if (lbPhotos.length === 0) closeLightbox();
    else if (lbIdx > lbPhotos.length - 1) setLbIdx(lbPhotos.length - 1);
  }, [lbIdx, lbPhotos.length, closeLightbox]);

  // Preload neighbouring full images so prev/next switches feel instant
  // (otherwise each step fetches a fresh full-size image from Drive and lags).
  useEffect(() => {
    if (lbIdx === null) return;
    for (const off of [1, -1, 2, -2]) {
      const p = lbPhotos[lbIdx + off];
      if (p) {
        const img = new Image();
        img.src = fullImageUrl(p.drive_file_id, fullW);
      }
    }
  }, [lbIdx, lbPhotos, fullW]);

  // Step to the prev/next photo (clamped to the visible list).
  function go(delta: number) {
    setLbIdx((i) => (i === null ? i : Math.max(0, Math.min(lbPhotos.length - 1, i + delta))));
  }
  // Load the current selection immediately on open (don't wait for SSR/poll),
  // keep it in sync, and flush any pending save before the page goes away.
  // Sổ trên máy: đọc ra NGAY khi mở trang và hoà giải với bản máy chủ do server
  // component dựng sẵn. Đây là chỗ lựa chọn của lần trước (bấm khi mất mạng, rồi
  // đóng tab) được cứu về — và cũng là chỗ nó được gửi nốt lên studio.
  useEffect(() => {
    if (!unlocked || album.hasPassword) return; // album có mật khẩu: unlock() đã hoà giải
    void hydrate(
      { selected: initialSelected ?? [], disliked: initialDisliked ?? [], notes: initialNotes ?? {} },
      true
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [unlocked, album.slug]);

  // Có mạng lại → gửi ngay bản đang chờ, không đợi hết nhịp lùi. Trình duyệt báo
  // `online` khá sớm (có sóng nhưng chưa ra được internet) nên lượt gửi này vẫn
  // có thể hỏng — hỏng thì `scheduleRetry` lại lùi tiếp, không mất gì.
  useEffect(() => {
    const sync = () => {
      setOnline(navigator.onLine);
      // `rejectedRef` cố ý KHÔNG được bỏ ở đây: 4xx là máy chủ từ chối nội dung,
      // không liên quan gì tới việc có mạng hay không.
      if (navigator.onLine && !rejectedRef.current && isPending(ledgerRef.current)) {
        retryDelay.current = 0;
        void saveNowRef.current?.();
      }
    };
    sync();
    window.addEventListener("online", sync);
    window.addEventListener("offline", sync);
    return () => {
      window.removeEventListener("online", sync);
      window.removeEventListener("offline", sync);
    };
  }, []);

  // Dọn hẹn giờ khi rời trang, và gửi nốt bản đang chờ.
  useEffect(() => {
    return () => {
      if (retryTimer.current) clearTimeout(retryTimer.current);
      if (saveTimer.current) clearTimeout(saveTimer.current);
    };
  }, []);

  useEffect(() => {
    if (!unlocked) return;
    refresh(); // fresh load right away — avoids showing stale/empty picks
    // 60s (trước 20s), and only while the tab is actually on screen. An album
    // left open in a background tab used to poll every 5s forever — 17k requests
    // a day per tab against the Supabase egress quota, for a page nobody is
    // looking at. Lựa chọn của CHÍNH khách đã nằm sẵn trên máy (sổ offline); vòng
    // này chỉ để thấy thay đổi từ thiết bị KHÁC (cô dâu + chú rể cùng chọn), nên
    // chậm hơn một chút không sao — mỗi lượt là một lần gọi hàm trên Vercel.
    // Nothing is lost by waiting: the visibilitychange/focus handlers below
    // refresh the moment the viewer comes back.
    // Studio đang đăng dần ảnh: hỏi 20 giây một lần cho tới khi xong (app đăng
    // khoảng mỗi phút một lượt) — xong thì về nhịp 60 giây như cũ.
    const iv = setInterval(() => {
      if (document.visibilityState === "visible") refresh();
    }, pendingActive ? 20_000 : 60_000);
    // Quay lại tab: trình duyệt bắn CẢ `visibilitychange` lẫn `focus`, gần như cùng
    // lúc — trước đây là hai lượt gọi (hai lần chạy hàm Vercel + truy vấn) cho mỗi
    // lần quay lại. Gộp lại: vừa đọc chưa đầy 10 giây thì thôi.
    const refreshOnReturn = () => {
      if (Date.now() - lastRefreshAt.current >= 10_000) refresh();
    };
    const onFocus = () => refreshOnReturn();
    const onVisibility = () => {
      if (document.visibilityState === "hidden") flush();
      else refreshOnReturn();
    };
    const onHide = () => flush();
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", onHide);
    return () => {
      clearInterval(iv);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", onHide);
    };
  }, [unlocked, refresh, flush, pendingActive]);

  const lbPhoto = lbIdx !== null ? lbPhotos[lbIdx] ?? null : null;

  return {
    t,
    // mở khoá
    unlocked,
    password,
    /** Vé mở khoá (album có mật khẩu) — gửi thay mật khẩu, không tốn lượt đoán. */
    access: accessTok,
    setPassword,
    pwError,
    pwLoading,
    unlock,
    /** Đã được chọn ảnh chưa (album có mật khẩu: sau khi nhập đúng). */
    canPick,
    pwOpen,
    askPassword,
    closePw,
    // dữ liệu album
    photos,
    /** Số ảnh studio còn đang tải lên album (đăng dần); 0 = xong. */
    pendingPhotos,
    sources,
    tabSources,
    driveFolders,
    people,
    upsertPerson,
    selfScan: faceSelfScan,
    textSearch,
    scan,
    personId,
    textFilter,
    setTextFilter,
    setPersonId,
    activePerson,
    driveIdOf,
    wm,
    limit,
    // lựa chọn
    selected,
    disliked,
    notes,
    selectedPhotos,
    toggle,
    toggleDislike,
    setNote,
    resetPicks,
    resetArmed,
    setResetArmed,
    ledger,
    saveActivity,
    online,
    notifyDone,
    notifyingDone,
    doneSent,
    // khoá lựa chọn sau khi chốt + yêu cầu chọn thêm
    /** Khách đã chốt gửi studio — lưới chỉ còn xem. Link chia sẻ không bao giờ khoá. */
    locked: !!lock.lockedAt && !shareMode,
    lock,
    doneAsk,
    setDoneAsk,
    moreOpen,
    setMoreOpen,
    moreNote,
    setMoreNote,
    requestingMore,
    requestMore,
    // xem / lọc
    view,
    setView,
    selectedOnly,
    dislikedOnly,
    onlyUnpicked,
    setOnlyUnpicked,
    activeTab,
    setActiveTab,
    visiblePhotos,
    sections,
    contentRef,
    scrollToContent,
    // ảnh trùng
    dupGroups,
    setDupGroups,
    hideDupes,
    setHideDupes,
    dupHidden,
    // chia sẻ & danh sách
    shareMode,
    shareSet,
    shareUrl,
    setShareUrl,
    shareBusy,
    shareSelected,
    // link riêng từng thư mục
    /** Đang mở bằng link riêng từng thư mục: không có quyền chốt cả album. */
    folderMode,
    folderName: folderMode ? sources.map((s) => s.name).join(" + ") : "",
    /** Số ảnh đã chọn của CẢ album — hạn mức tính theo số này. */
    totalSelected: allSelected.size,
    canShareFolders: !shareMode && !folderMode && !viewLocked && tabSources.length > 1,
    folderShareOpen,
    setFolderShareOpen,
    folderUrl,
    copied,
    copyList,
    exportList,
    // thông báo
    toast,
    flashToast,
    // khung xem
    lbIdx,
    setLbIdx,
    lbGroup,
    lbPhotos,
    lbPhoto,
    closeLightbox,
    openGroup,
    openFromGrid,
    go,
    fullW,
  };
}

export type CustomerAlbumState = ReturnType<typeof useCustomerAlbum>;
