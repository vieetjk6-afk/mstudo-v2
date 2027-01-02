import { cache } from "react";
import { redirect } from "next/navigation";
import { createAdminClient } from "@/lib/supabase/admin";
import { effectivePlan, planAllowsDelivery, planAllowsFaceSearch, planAllowsTextSearch, planAllowsWatermark, type Plan } from "@/lib/plans";
import { khachTuQuetBat } from "@/lib/face-kho-server";
import { albumCoChu } from "@/lib/photo-text-server";
import CustomerAlbum from "./CustomerAlbum";
import CustomerAlbumV2 from "./CustomerAlbumV2";
import LocalAlbumImg from "./LocalAlbumImg";
import { folderPath, parseFolders, pickFolders } from "@/lib/album-folders";
import { loadAlbumLocal } from "@/lib/local-album";
import AlbumUnavailableV2 from "./AlbumUnavailableV2";
import { customerUiV2 } from "@/lib/ui-server";
import LanguageSwitcher from "@/components/LanguageSwitcher";
import StudioBrandMark from "@/components/StudioBrandMark";
import { buildAlbumMetadata } from "@/lib/album-meta";
import { getAlbumOwner, getAlbumOwnerHost } from "@/lib/album-owner";
import { pickFolderLinks, type DriveFolderLink } from "@/lib/album-original";
import { isLocalPhotoAlbum } from "@/lib/studio-drive";
import { resolveDeliveredAlbum } from "@/lib/contract-album";
import { faceChips, type PersonChip } from "@/lib/face-people";
import { tienDoChoKhach, type TienDoQuet } from "@/lib/face-pending";
import { albumDataVersion, loadAlbumPeopleCached, loadAlbumPhotos } from "@/lib/album-data-cache";
import { NO_LOCK, readSelectionLock } from "@/lib/album-lock";
import { albumViewLocked } from "@/lib/album-phase";

export const dynamic = "force-dynamic";

/**
 * Album theo slug — bọc React `cache()` để generateMetadata và page dùng chung
 * MỘT lượt đọc trong cùng request (trước đây mỗi bên tự query albums một lần).
 * Chọn đủ cột cho cả hai phía; slug là duy nhất nên maybeSingle tương đương
 * single() cũ (không thấy → null).
 */
const getAlbumBySlug = cache(async (slug: string) => {
  const { data } = await createAdminClient()
    .from("albums")
    .select(
      "id, owner_id, slug, title, description, status, password_hash, selection_limit, watermark_enabled, watermark_text, download_enabled, phase, is_gallery, cover_url"
    )
    .eq("slug", slug)
    .maybeSingle();
  return data;
});

export async function generateMetadata(props: { params: Promise<{ slug: string }>; searchParams?: Promise<{ f?: string }> }) {
  const params = await props.params;
  const folders = parseFolders((await props.searchParams)?.f);
  const data = await getAlbumBySlug(params.slug);
  // Album chưa xuất bản: không lộ gì qua thẻ xem trước. Album phải có
  // mật khẩu mới XEM được: giữ tên + thương hiệu studio nhưng KHÔNG đưa mô tả /
  // ảnh bìa ra thẻ og.
  if (!data?.title || data.status !== "published") return { title: "Album ảnh" };
  const locked = albumViewLocked(data);
  // Link riêng từng thư mục: thẻ xem trước ghi rõ "… · Nhà trai".
  let folderNames = "";
  if (folders?.length && !locked) {
    const { data: s } = await createAdminClient().from("album_sources").select("name").eq("album_id", data.id).in("id", folders).order("position");
    folderNames = (s ?? []).map((x) => x.name).join(" + ");
  }
  const meta = await buildAlbumMetadata({
    title: folderNames ? `${data.title} · ${folderNames}` : data.title,
    description: locked ? null : data.description,
    coverUrl: locked ? null : data.cover_url,
    path: folderPath(params.slug, folders ?? []),
    ownerId: data.owner_id,
  });
  // Manifest RIÊNG của album này → khách cài được trang chọn ảnh lên màn hình
  // chính, mang tên album và logo studio (xem @/lib/client-manifest).
  return { ...meta, manifest: `/a/${params.slug}/manifest.webmanifest${folders?.length ? `?f=${folders.join(",")}` : ""}` };
}

export default async function PublicAlbumPage(
  props: {
    params: Promise<{ slug: string }>;
    searchParams?: Promise<{ share?: string; s?: string; f?: string }>;
  }
) {
  const searchParams = await props.searchParams;
  const params = await props.params;
  const admin = createAdminClient();

  const album = await getAlbumBySlug(params.slug);

  // Đồng bộ Drive (2 album riêng): sau khi giao khách, hợp đồng đã có album giao
  // khách hoàn thiện → album chọn ảnh không còn hiện cho khách. Chuyển hướng
  // link chọn ảnh sang album giai đoạn hoàn thiện.
  //
  // Chỉ chuyển khi album giao khách THẬT SỰ đang ở giai đoạn giao khách: studio
  // đưa nó về "Chọn ảnh" thì link này phải quay lại trang chọn ảnh, nếu không
  // nút đổi giai đoạn coi như vô tác dụng.
  if (album && album.phase !== "delivery") {
    // Hai hợp đồng có thể cùng gắn một album (nhân bản hợp đồng, gắn tay) —
    // .maybeSingle() khi đó báo lỗi và trả null, link khách không bao giờ được
    // chuyển. Lấy hợp đồng mới nhất.
    const { data: contracts } = await admin
      .from("studio_contracts")
      .select("gallery_album_id")
      .eq("selection_album_id", album.id)
      .eq("owner_id", album.owner_id)
      .order("created_at", { ascending: false })
      .limit(1);
    const galleryId = (contracts?.[0] as { gallery_album_id?: string | null } | undefined)?.gallery_album_id;
    if (galleryId) {
      const { data: g } = await admin
        .from("albums")
        .select("id, slug, status, is_gallery, phase")
        .eq("id", galleryId)
        .eq("owner_id", album.owner_id)
        .maybeSingle();
      // Luật chung ở @/lib/contract-album: album giao riêng đang giao khách +
      // đã xuất bản thì thắng album này (album này chưa ở giai đoạn giao khách).
      const delivered = resolveDeliveredAlbum<{ id: string; slug?: string; phase?: string | null; is_gallery?: boolean | null; status?: string | null }>({
        gallery: g,
        selection: { id: album.id, phase: album.phase, status: album.status },
      });
      if (delivered?.via === "gallery") {
        redirect(`/album/${delivered.album.slug}`);
      }
    }
  }

  // Unified project: once the studio switches to the delivery phase, the same
  // client link leads to the finished-photo delivery experience. Free-plan
  // owners don't get delivery, so their albums stay on the selection view even
  // if a stale phase value says otherwise.
  if (album && album.phase === "delivery") {
    // Cùng dòng profiles đã cache cho metadata — không đọc lại.
    const ownerRow = (await getAlbumOwner(album.owner_id)).profile;
    const ownerIsAdmin = ownerRow?.role === "admin";
    const ownerEffective = ownerRow ? effectivePlan(ownerRow.plan, ownerRow.plan_expires_at) : "free";
    if (planAllowsDelivery(ownerEffective, ownerIsAdmin)) {
      redirect(`/album/${params.slug}`);
    }
  }

  const unavailable = async () => {
    const ownerBrand = album?.owner_id ? (await getAlbumOwner(album.owner_id)).brand : null;
    // Giao diện mới theo studio sở hữu album (xem customerUiV2).
    if (await customerUiV2(album?.owner_id)) return <AlbumUnavailableV2 brand={ownerBrand} title="Album này hiện không xem được" />;
    return (
      <main className="flex min-h-screen flex-col">
        <header className="flex items-center justify-between px-6 py-5 md:px-10">
          <StudioBrandMark brand={ownerBrand} />
          <LanguageSwitcher />
        </header>
        <div className="flex flex-1 items-center justify-center px-6 text-center">
          <p className="text-accent-muted">This album is not available.</p>
        </div>
      </main>
    );
  };
  if (!album || album.status !== "published") return unavailable();

  // Giai đoạn CHỌN ẢNH: mật khẩu chỉ chặn việc CHỌN, ai có link cũng xem được.
  // `viewLocked` = phải nhập mật khẩu mới xem được (album đã giao khách).
  // Lựa chọn + ghi chú của khách và link thư mục Drive thì luôn chờ mật khẩu.
  const hasPassword = !!album.password_hash;
  const viewLocked = albumViewLocked(album);

  // View only specific photos (read-only): ?s=token (short link) or the legacy
  // ?share=id1,id2,id3. Token links keep the URL short for large selections.
  let shareIds: string[] | null = searchParams?.share ? searchParams.share.split(",").filter(Boolean) : null;

  // Link riêng từng thư mục (?f=): chỉ thấy ảnh thư mục đó, vẫn chọn được và lựa
  // chọn gộp chung vào album (xem @/lib/album-folders).
  const folders = shareIds || searchParams?.s ? null : parseFolders(searchParams?.f);

  // Owner permissions gate customer download (ZIP) and notes.
  // getAlbumOwner (cache theo request) đọc profiles MỘT lần cho cả quyền lẫn
  // thương hiệu; cột thương hiệu chưa migrate thì nó tự lùi về cột an toàn nên
  // quyền tải/ghi chú không bao giờ hỏng vì brand. Tra token chia sẻ (?s=)
  // chạy song song luôn — nó độc lập với owner.
  const [{ profile: owner, brand }, studioHost, sh, v2] = await Promise.all([
    getAlbumOwner(album.owner_id),
    // Domain riêng của studio cho link "chia sẻ ảnh đã chọn".
    getAlbumOwnerHost(album.owner_id),
    !shareIds && searchParams?.s
      ? admin.from("album_shares").select("photo_ids").eq("token", searchParams.s).maybeSingle().then((r) => r.data)
      : Promise.resolve(null),
    // Giao diện mới (V2) hay bản cũ — theo studio sở hữu album. Cache theo lượt dựng.
    customerUiV2(album.owner_id),
  ]);
  if (sh?.photo_ids?.length) shareIds = sh.photo_ids as string[];
  const studioName = brand.name;
  const isAdminOwner = owner?.role === "admin";
  // HAI quyền tải, KHÁC nhau có chủ ý:
  //
  //  - allowDownload: tải ảnh NGAY TRONG APP (nút tải ở khung xem ảnh). Byte đi
  //    qua /api/img, tốn băng thông của hệ thống → vẫn khoá theo gói bằng cờ
  //    `can_zip` (tên cột cũ từ thời còn nén ZIP, giữ nguyên để khỏi di trú).
  //  - allowDrive: mở THƯ MỤC DRIVE của studio. Google tự nén và tự phục vụ nên
  //    hệ thống không tốn byte nào → mọi gói đều được, chỉ cần studio bật cho
  //    phép tải ở album này.
  //
  // Cờ can_zip / can_notes chỉ được hạ khi cron/ dashboard hạ gói — gói đã hết
  // hạn mà chưa kịp hạ vẫn còn cờ cũ, nên chặn thêm theo gói hiệu lực.
  const ownerPlan = effectivePlan(owner?.plan as Plan, owner?.plan_expires_at);
  const ownerLapsed = ownerPlan === "free";
  const allowDownload = (isAdminOwner || (!!owner?.can_zip && !ownerLapsed)) && album.download_enabled !== false;
  const allowDrive = album.download_enabled !== false;
  const allowNotes = isAdminOwner || (!!owner?.can_notes && !ownerLapsed);
  // Watermark: chỉ Photographer Plus & Studio. Chốt phía server để album bật từ
  // trước, hoặc của gói đã hết hạn, tự thôi watermark — ảnh không watermark mới
  // tải thẳng từ Drive được.
  const canWatermark = planAllowsWatermark(ownerPlan, isAdminOwner);
  // Tìm ảnh theo khuôn mặt: chỉ Photographer Plus & Studio. Chốt ở ĐÂY, không
  // chỉ ở bộ quét: album của gói đã hạ hoặc đã hết hạn vẫn còn nguyên khuôn mặt
  // gom từ trước trong DB, nên nếu chỉ chặn bộ quét thì ô tìm mặt vẫn hiện và
  // vẫn bấm được — tính năng của gói cao tiếp tục dùng free.
  const canFaceSearch = planAllowsFaceSearch(ownerPlan, isAdminOwner);

  let photos = null;
  let sources = null;
  // Link thư mục Drive của chính album này — nút "Tải ảnh từ Drive" cho khách.
  // Google tự nén và tự phục vụ nên không byte nào đi qua Vercel/Supabase.
  let driveFolders: DriveFolderLink[] = [];
  let selected: string[] = [];
  let disliked: string[] = [];
  const notes: Record<string, string> = {};
  let people: PersonChip[] = [];
  // Máy chủ còn đang quét → khối tìm theo khuôn mặt nói ĐÃ QUÉT BAO NHIÊU/BAO
  // NHIÊU thay vì biến mất. Album khoá xem thì để route mở khoá trả lời.
  let faceScan: TienDoQuet | null = null;
  if (!viewLocked) {
    // Ảnh + khuôn mặt nhớ giữa các request (xem @/lib/album-data-cache); lựa
    // chọn / không thích của khách luôn đọc mới.
    const versionP = albumDataVersion(album.id);
    const [p, { data: s }, { data: sel }, { data: dis }, peopleData] =
      await Promise.all([
      versionP.then((v) => loadAlbumPhotos(album.id, "id, drive_file_id, name, source_id, position", v)),
      admin
        .from("album_sources")
        .select("id, name, position, stage, drive_url, kind")
        .eq("album_id", album.id)
        .order("position"),
      hasPassword
        ? { data: null }
        : admin.from("selections").select("photo_id, client_note").eq("album_id", album.id),
      hasPassword
        ? { data: null }
        : admin.from("dislikes").select("photo_id, client_note").eq("album_id", album.id),
      // Nhóm người studio đã lưu. Chưa chạy migration album_people.sql thì
      // trả rỗng — album vẫn chạy y như trước, chỉ không có hàng chip. Gói không
      // có tìm theo khuôn mặt thì không đọc gì (xem @/lib/face-people-load).
      versionP.then((v) => loadAlbumPeopleCached(album.id, canFaceSearch, v)).catch(() => ({ people: [], links: [] })),
    ]);
    // Selection view prefers selection-stage photos. Only apply the filter when
    // there are BOTH selection and delivery sources — otherwise (e.g. every
    // source is tagged 'delivery', or stages are unset) showing nothing would
    // look like a stuck "Đang tải…". Fall back to all photos so the album is
    // never mysteriously empty.
    const selSources = (s ?? []).filter((x) => x.stage !== "delivery");
    const selSourceIds = new Set(selSources.map((x) => x.id));
    const filtered = (p ?? []).filter((ph) => !ph.source_id || selSourceIds.has(ph.source_id));
    const only = pickFolders(filtered.length > 0 ? filtered : (p ?? []), filtered.length > 0 ? selSources : (s ?? []), folders);
    // Thư mục đã bị studio gỡ: báo không xem được, đừng mở ra cả album.
    if (folders && only.sources.length === 0) return unavailable();
    photos = only.photos;
    const shown = only.sources;
    sources = shown.map(({ id, name, position }) => ({ id, name, position }));
    // Link thư mục mở ra CẢ album nên vẫn theo cờ "cho phép tải" của album, chỉ
    // không còn theo gói (xem allowDrive ở trên).
    // Album lấy ảnh từ máy studio: thư mục nguồn chỉ có ảnh thu nhỏ → không có nút
    // "Tải ảnh gốc" (cùng luật với /api/a/[slug]/access).
    if (allowDrive && !hasPassword && !(await isLocalPhotoAlbum(admin, album.id))) driveFolders = pickFolderLinks(shown);
    selected = (sel ?? []).map((r) => r.photo_id);
    disliked = (dis ?? []).map((r) => r.photo_id);
    for (const r of sel ?? []) if (r.client_note) notes[r.photo_id] = r.client_note;
    for (const r of dis ?? []) if (r.client_note) notes[r.photo_id] = r.client_note;
    // Chỉ những ảnh THẬT SỰ hiện trong lưới: album giao khách / album chọn ảnh
    // lọc theo source, nên một chip trỏ vào ảnh không hiện là một chip bấm vào
    // ra lưới trống.
    people = canFaceSearch ? faceChips(peopleData.people, peopleData.links, new Set(photos.map((ph) => ph.id))) : [];
    if (canFaceSearch && people.length === 0) faceScan = await tienDoChoKhach(admin, album.id);
  }

  // Ô tìm theo số BIB / chữ: chỉ khi gói cho phép VÀ studio đã quét chữ album
  // này (câu đếm một dòng trên chỉ mục GIN). Album cưới không ai quét → ẩn.
  const textSearch = planAllowsTextSearch(ownerPlan, isAdminOwner) && (await albumCoChu(admin, album.id));

  // Album "link máy studio": ảnh lấy thẳng từ máy studio (qua Cloudflare), máy
  // tắt thì lùi về Drive. Album khoá xem: khoá ký link ảnh không được lộ
  // trước khi khách nhập mật khẩu — /access gửi sau khi mở khoá (xem
  // LocalAlbumImg). Album thường: 1 câu đọc. Cả V1 lẫn V2.
  const local = !viewLocked ? await loadAlbumLocal(admin, album.id, album.owner_id) : null;
  // Khách đã chốt gửi studio ⇒ trang mở ở chế độ chỉ xem. Album có mật khẩu: lấy
  // cùng lượt mở khoá (/access), như lựa chọn.
  const lock = !hasPassword && !shareIds ? await readSelectionLock(admin, album.id) : NO_LOCK;

  // Hai bản nhận ĐÚNG cùng một bộ prop (logic chung ở ./useCustomerAlbum).
  const Album = v2 ? CustomerAlbumV2 : CustomerAlbum;
  return (
    <LocalAlbumImg local={local}>
      <Album
        album={{
          id: album.id,
          slug: album.slug,
          title: album.title,
          description: album.description,
          cover_url: album.cover_url,
          selection_limit: album.selection_limit,
          watermark_enabled: canWatermark && album.watermark_enabled,
          watermark_text: album.watermark_text,
          hasPassword,
          viewLocked,
          allowDownload,
          allowDrive,
          allowNotes,
        }}
        initialPhotos={photos}
        initialSources={sources}
        initialSelected={selected}
        initialDisliked={disliked}
        initialNotes={notes}
        initialLock={lock}
        shareIds={shareIds}
        folders={viewLocked ? null : folders}
        initialDriveFolders={driveFolders}
        initialPeople={people}
        faceScan={faceScan}
        faceSelfScan={canFaceSearch && khachTuQuetBat()}
        textSearch={textSearch}
        studioName={studioName}
        logoUrl={brand.logoUrl}
        studioHost={studioHost}
      />
    </LocalAlbumImg>
  );
}
