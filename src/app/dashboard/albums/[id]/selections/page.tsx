import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { fetchAllPhotos } from "@/lib/photos";
import { loadHeartPicks } from "@/lib/album-hearts";
import { isDeliveryPhase } from "@/lib/album-phase";
import SelectionsView from "./SelectionsView";
import type { Album, Dislike, Photo, Selection } from "@/lib/types";


export default async function SelectionsPage(
  props: {
    params: Promise<{ id: string }>;
  }
) {
  const params = await props.params;
  const supabase = await createClient();

  const { data: album } = await supabase
    .from("albums")
    .select("*")
    .eq("id", params.id)
    .single();
  if (!album) notFound();

  const [{ data: selections }, { data: dislikes }, { data: photos }, hearts] = await Promise.all([
    supabase
      .from("selections")
      .select("*")
      .eq("album_id", params.id)
      .order("created_at", { ascending: true }),
    supabase
      .from("dislikes")
      .select("*")
      .eq("album_id", params.id)
      .order("created_at", { ascending: true }),
    // Trang chỉ cần map id → drive_file_id (useSelections). `select("*")` cũ kéo
    // mọi cột của mọi ảnh và lặng lẽ dừng ở 1.000 dòng của PostgREST.
    fetchAllPhotos(supabase, params.id, "id, drive_file_id").then((data) => ({ data })),
    // Tim khách thả ở album giao khách (chỉ khi album đang giao khách).
    isDeliveryPhase(album as Album) ? loadHeartPicks(supabase, params.id) : Promise.resolve([]),
  ]);

  return (
    <SelectionsView
      album={album as Album}
      selections={(selections ?? []) as Selection[]}
      hearts={hearts}
      dislikes={(dislikes ?? []) as Dislike[]}
      photos={(photos ?? []) as Photo[]}
    />
  );
}
