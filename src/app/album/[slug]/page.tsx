import { cache } from "react";
import { redirect } from "next/navigation";
import { createAdminClient } from "@/lib/supabase/admin";
import { filterDeliveryPhotos } from "@/lib/photos";
import { faceChips, type PersonChip } from "@/lib/face-people";
import { tienDoChoKhach, type TienDoQuet } from "@/lib/face-pending";
import { isDeliveryPhase } from "@/lib/album-phase";
import { getAlbumOwner, getAlbumOwnerHost } from "@/lib/album-owner";
import StudioBrandMark from "@/components/StudioBrandMark";
import GalleryView from "./GalleryView";
import GalleryViewV2 from "./GalleryViewV2";
import LocalAlbumImg from "@/app/a/[slug]/LocalAlbumImg";
import { loadAlbumLocal } from "@/lib/local-album";
import AlbumUnavailableV2 from "@/app/a/[slug]/AlbumUnavailableV2";
import { customerUiV2 } from "@/lib/ui-server";
import { buildAlbumMetadata } from "@/lib/album-meta";
import { effectivePlan, planAllowsFaceSearch, planAllowsTextSearch, planAllowsWatermark, type Plan } from "@/lib/plans";
import { khachTuQuetBat } from "@/lib/face-kho-server";
import { albumCoChu } from "@/lib/photo-text-server";
import { getOriginalFolders } from "@/lib/album-original";
import type { Feedback } from "@/lib/types";
import { loadPrintState } from "@/lib/album-print";
import { loadCollageState } from "@/lib/album-collage";
import { studioUrl } from "@/lib/hosts";
import { albumDataVersion, loadAlbumPeopleCached, loadAlbumPhotos } from "@/lib/album-data-cache";

export const dynamic = "force-dynamic";

/**
 * Album theo slug — bọc React `cache()` để generateMetadata và page dùng chung
 * MỘT lượt đọc trong cùng request. Chọn đủ cột cho cả hai phía (thêm
 * `description` cho thẻ chia sẻ); slug duy nhất nên maybeSingle tương đương
 * single() cũ.
 */
const getAlbumBySlug = cache(async (slug: string) => {
  const { data } = await createAdminClient()
    .from("albums")
    .select("id, slug, title, description, status, is_gallery, phase, password_hash, gallery_pinned, event_date, cover_url, category, category_label, client_name, download_enabled, watermark_delivery, watermark_text, owner_id")
    .eq("slug", slug)
    .maybeSingle();
  return data;
});

export async function generateMetadata(props: { params: Promise<{ slug: string }> }) {
  const params = await props.params;
  const data = await getAlbumBySlug(params.slug);
  // Album chưa xuất bản: không lộ gì qua thẻ xem trước. Album có mật khẩu: giữ
  // tên + thương hiệu studio nhưng KHÔNG đưa mô tả / ảnh bìa ra thẻ og — ai đoán
  // được đường dẫn cũng không xem trộm được ảnh khi chưa có mật khẩu.
  if (!data?.title || data.status !== "published") return { title: "Album ảnh" };
  const locked = !!data.password_hash;
  const meta = await buildAlbumMetadata({
    title: data.title,
    description: locked ? null : data.description,
    coverUrl: locked ? null : data.cover_url,
    path: `/album/${params.slug}`,
    ownerId: data.owner_id,
  });
  return { ...meta, manifest: `/album/${params.slug}/manifest.webmanifest` };
}

export default async function GalleryPage(
  props: { params: Promise<{ slug: string }>; searchParams?: Promise<{ share?: string; s?: string }> }
) {
  const searchParams = await props.searchParams;
  const params = await props.params;
  const admin = createAdminClient();
  let shareIds: string[] | null = searchParams?.share ? searchParams.share.split(",").filter(Boolean) : null;
  // Tra token chia sẻ (?s=) và album SONG SONG — hai câu độc lập, trước đây
  // chạy nối tiếp nên mỗi link chia sẻ tốn thêm một round-trip.
  const [sh, album] = await Promise.all([
    !shareIds && searchParams?.s
      ? admin.from("album_shares").select("photo_ids").eq("token", searchParams.s).maybeSingle().then((r) => r.data)
      : Promise.resolve(null),
    getAlbumBySlug(params.slug),
  ]);
  if (sh?.photo_ids?.length) shareIds = sh.photo_ids as string[];

  // Giai đoạn quyết định trang này có nội dung hay không — `phase` thắng cờ cũ
  // `is_gallery` (xem @/lib/album-phase).
  const isDelivery = isDeliveryPhase(album);
  // Studio đã đưa album VỀ giai đoạn chọn ảnh: link giao khách cũ không được
  // chết, đưa khách sang đúng trang chọn ảnh của chính album đó.
  if (album && !isDelivery && album.status === "published") redirect(`/a/${album.slug}`);
  if (!album || !isDelivery || album.status !== "published") {
    const ownerBrand = album?.owner_id ? (await getAlbumOwner(album.owner_id)).brand : null;
    // Giao diện mới theo studio sở hữu album (xem customerUiV2).
    if (await customerUiV2(album?.owner_id)) return <AlbumUnavailableV2 brand={ownerBrand} title="Album không khả dụng" />;
    return (
      <main className="flex min-h-screen flex-col">
        <header className="flex items-center px-6 py-5 md:px-10">
          <StudioBrandMark brand={ownerBrand} />
        </header>
        <div className="flex flex-1 items-center justify-center px-6 text-center">
          <p style={{ color: "var(--text2)" }}>Album không khả dụng.</p>
        </div>
      </main>
    );
  }

  const hasPassword = !album.gallery_pinned && !!album.password_hash;
  // Phiên bản dữ liệu ảnh / khuôn mặt — khoá nhớ của danh sách ảnh và khuôn mặt
  // (xem @/lib/album-data-cache). Album có mật khẩu: trang chưa đọc ảnh nào.
  const versionP = hasPassword ? Promise.resolve("") : albumDataVersion(album.id);

  // Chạy song song: brand, ảnh, sources, feedback và gói của chủ studio — gộp
  // Promise.all thay vì nhiều round-trip tuần tự (giảm TTFB trang khách).
  // Chủ album (gói + thương hiệu) lấy từ getAlbumOwner — đã cache theo request
  // nên dùng lại đúng dòng profiles generateMetadata vừa đọc.
  const [{ brand, profile: owner }, studioHost, allPhotos, { data: s }, { data: feedback }, peopleData, print, v2, collageInfo] = await Promise.all([
    getAlbumOwner(album.owner_id),
    // Domain riêng của studio — link chia sẻ phải mang tên miền studio chứ
    // không phải mstudo.com, kể cả khi khách đang mở album trên host nào.
    getAlbumOwnerHost(album.owner_id),
    // Danh sách ảnh nhớ giữa các request (link giao khách mở bởi cả trăm người).
    hasPassword
      ? Promise.resolve(null)
      : versionP.then((v) => loadAlbumPhotos(album.id, "id, drive_file_id, name, source_id, position, is_video", v)),
    // drive_url/kind cần cho cả 2 trường hợp: có mật khẩu vẫn cần để tính link
    // Drive (nhưng chỉ gửi cho client SAU khi mở khoá — xem access route).
    admin.from("album_sources").select("id, name, position, stage, drive_url, kind").eq("album_id", album.id).order("position"),
    admin
      .from("feedback")
      .select("*")
      .eq("album_id", album.id)
      .eq("approved", true)
      .order("created_at", { ascending: false }),
    // Nhóm khuôn mặt studio đã gom — chỉ đọc khi gói có tìm theo khuôn mặt và
    // album không khoá, không kéo vector descriptor, nhớ giữa các request.
    Promise.all([getAlbumOwner(album.owner_id), versionP])
      .then(([{ profile }, v]) =>
        loadAlbumPeopleCached(
          album.id,
          !hasPassword && planAllowsFaceSearch(effectivePlan(profile?.plan as Plan, profile?.plan_expires_at), profile?.role === "admin"),
          v,
        ),
      )
      .catch(() => ({ people: [], links: [] })),
    // Ảnh in tặng của hợp đồng (null = không tặng in, hoặc DB chưa chạy
    // migrations/anh_in_tang.sql). Chỉ là id ảnh — gửi cả khi album có mật khẩu.
    loadPrintState(admin, album.id).catch(() => null),
    // Giao diện mới (V2) hay bản cũ — theo studio sở hữu album. Cache theo lượt dựng.
    customerUiV2(album.owner_id),
    // Ghép layout ảnh đăng mạng xã hội: chỉ gói Photographer Plus / Studio (gói
    // của chủ album — getAlbumOwner đã cache theo request nên không đọc lại) VÀ
    // hợp đồng dùng album đang bật (mặc định bật; chưa chạy
    // migrations/ghep_layout.sql → tắt). Gói thấp thì không tốn thêm truy vấn nào.
    // SĐT cô dâu / chú rể chỉ để biết có hỏi SĐT trước khi ghép hay không — bản
    // thân các số KHÔNG bao giờ gửi xuống trình duyệt.
    getAlbumOwner(album.owner_id)
      .then(({ profile }) => loadCollageState(admin, album.id, profile, album.owner_id))
      .catch(() => null),
  ]);
  const studioName = brand.name;

  // Watermark chỉ mở cho Studio & Photographer Plus (và admin). Chốt ở ĐÂY chứ
  // không chỉ ở form trong dashboard: album được bật watermark từ trước, hoặc
  // của một gói đã hết hạn, phải tự thôi watermark — nếu không thì mỗi lượt tải
  // vẫn đi vòng qua proxy thay vì tải thẳng từ Drive.
  const ownerPlan = effectivePlan(owner?.plan as Plan, owner?.plan_expires_at);
  const canWatermark = planAllowsWatermark(ownerPlan, owner?.role === "admin");
  // Tìm ảnh theo khuôn mặt: chỉ Photographer Plus & Studio. Chốt ở ĐÂY, không
  // chỉ ở bộ quét: album của gói đã hạ hoặc đã hết hạn vẫn còn nguyên khuôn mặt
  // gom từ trước trong DB, nên nếu chỉ chặn bộ quét thì ô tìm mặt vẫn hiện và
  // vẫn bấm được — tính năng của gói cao tiếp tục dùng free.
  const canFaceSearch = planAllowsFaceSearch(ownerPlan, owner?.role === "admin");
  // Route /api/album/[slug]/collage/* tự kiểm lại y hệt — đây chỉ là để biết có
  // hiện thẻ "Ghép ảnh" hay không.
  // Cài đặt ghép ảnh của studio + tên / logo / đường dẫn để ký tên và làm slide
  // cuối "Xem cả album" (tên miền riêng của studio nếu có).
  const collage = collageInfo
    ? {
        coupleOnly: collageInfo.coupleOnly,
        brand: {
          ...collageInfo.brand,
          name: brand.name,
          logoUrl: brand.logoUrl,
          siteUrl: studioUrl(studioHost, "/"),
          albumUrl: studioUrl(studioHost, `/album/${album.slug}`),
        },
      }
    : null;

  // Sources hiển thị (ưu tiên stage 'delivery', fallback tất cả nếu chưa gắn).
  const delSources = (s ?? []).filter((x) => x.stage === "delivery");
  const useStages = delSources.length > 0;
  const shownSources = useStages ? delSources : (s ?? []);

  // Chỉ serialize LÔ ẢNH ĐẦU vào HTML SSR; phần còn lại client nạp qua
  // GET /api/album/[slug]/photos (có CDN cache). Ở chế độ share (?s/?share) gửi
  // đủ vì cần đúng các ảnh được chọn (có thể nằm ngoài lô đầu).
  const INITIAL_PHOTOS = 300;
  const shareMode = !!shareIds && shareIds.length > 0;
  let photos = null;
  let totalPhotos: number | null = null;
  let sources = null;
  // Link Drive của các folder trong album — dùng cho nút "Tải album". Với album
  // có mật khẩu, KHÔNG lộ trước khi mở khoá; access route trả về sau khi đúng mk.
  let driveFolders: { name: string; url: string }[] = [];
  // Link Drive file gốc ở giai đoạn chọn ảnh (JPG Goc) — hiện trong album hoàn thiện.
  let originalFolders: { name: string; url: string }[] = [];
  let people: PersonChip[] = [];
  // Máy chủ còn đang quét → khối tìm theo khuôn mặt nói ĐÃ QUÉT BAO NHIÊU/BAO
  // NHIÊU thay vì biến mất. Album có mật khẩu thì để route mở khoá trả lời.
  let faceScan: TienDoQuet | null = null;
  if (!hasPassword) {
    const filtered = filterDeliveryPhotos(allPhotos ?? [], s ?? []);
    totalPhotos = filtered.length;
    // Dựng chip từ TOÀN BỘ ảnh giao khách, không phải lô 300 ảnh đầu: số ảnh
    // trên mỗi khuôn mặt phải đúng ngay từ đầu. Lưới thì tự đầy dần — trang này
    // đã tải nốt phần còn lại trong nền sau khi mở.
    people = canFaceSearch ? faceChips(peopleData.people, peopleData.links, new Set(filtered.map((ph) => ph.id))) : [];
    if (canFaceSearch && people.length === 0) faceScan = await tienDoChoKhach(admin, album.id);
    // Share: cần đủ ảnh để lọc theo shareIds. Ngược lại chỉ gửi lô đầu.
    photos = shareMode ? filtered : filtered.slice(0, INITIAL_PHOTOS);
    sources = shownSources.map(({ id, name, position }) => ({ id, name, position }));
    // Giai đoạn giao khách: nhận MỌI link Drive, không đòi kind === "folder".
    // kind do isFolderLink() đoán từ URL lúc lưu, chỉ khớp dạng ".../folders/…";
    // studio dán link chia sẻ dạng khác là thành "file" và nút biến mất, dù link
    // vẫn mở đúng thư mục. Ở nhánh fallback (album chưa gắn giai đoạn) thì vẫn
    // lọc theo folder, nếu không một album ghép từ nhiều link file lẻ sẽ đẻ ra
    // cả danh sách nút vô nghĩa.
    driveFolders = shownSources
      .filter((x) => x.drive_url && (useStages || x.kind === "folder"))
      .map(({ name, drive_url }) => ({ name, url: drive_url as string }));
    originalFolders = await getOriginalFolders(admin, album.id, s ?? []);
  }

  // Ô tìm theo số BIB / chữ: chỉ khi gói cho phép VÀ studio đã quét chữ album
  // này (câu đếm một dòng trên chỉ mục GIN). Album cưới không ai quét → ẩn.
  const textSearch = planAllowsTextSearch(ownerPlan, owner?.role === "admin") && (await albumCoChu(admin, album.id));

  // Hai bản nhận ĐÚNG cùng một bộ prop (logic chung ở ./useGalleryView).
  const Gallery = v2 ? GalleryViewV2 : GalleryView;
  // Album "link máy studio": ảnh giao khách + tải ảnh gốc thẳng từ máy studio
  // (xem @/app/a/[slug]/LocalAlbumImg). Có mật khẩu: /access gửi link ảnh sau
  // khi khách mở khoá. Cả V1 lẫn V2.
  const local = !hasPassword ? await loadAlbumLocal(admin, album.id, album.owner_id) : null;
  return (
    <LocalAlbumImg local={local}>
      <Gallery
        gallery={{
          id: album.id,
          slug: album.slug,
          title: album.title,
          event_date: album.event_date,
          // Có mật khẩu: ảnh bìa đến cùng /access sau khi mở khoá, như mọi ảnh khác.
          cover_url: hasPassword ? null : album.cover_url,
          hasPassword,
          allowDownload: album.download_enabled !== false,
          // Nguồn có gắn giai đoạn "giao khách" ⇒ thư mục Drive đúng là FILE
          // CHỈNH SỬA. Album chưa gắn giai đoạn thì shownSources rơi về TẤT CẢ
          // nguồn (kể cả thư mục ảnh chọn), lúc đó không được gọi là file chỉnh sửa.
          driveIsEdited: useStages,
          watermark: canWatermark && album.watermark_delivery ? (album.watermark_text || studioName) : null,
        }}
        initialPhotos={photos}
        initialPeople={people}
        faceScan={faceScan}
        faceSelfScan={canFaceSearch && khachTuQuetBat()}
        textSearch={textSearch}
        totalPhotos={totalPhotos}
        initialSources={sources}
        initialDriveFolders={driveFolders}
        initialOriginalFolders={originalFolders}
        feedback={(feedback ?? []) as Feedback[]}
        shareIds={shareIds}
        studioName={studioName}
        logoUrl={brand.logoUrl}
        studioHost={studioHost}
        print={print}
        collage={collage}
      />
    </LocalAlbumImg>
  );
}
