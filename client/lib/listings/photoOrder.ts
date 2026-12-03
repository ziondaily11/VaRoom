// A listing's photos in the order the host arranged them in the wizard picker,
// where the first one is the cover ("drag to reorder, first is the cover").
//
// Nothing stored that order as a number: listing_photos.sort_order exists but
// the app never writes it (1 row in 66 carries a value). What does hold it is
// created_at — publishing attaches the rows one at a time in picker order
// (lib/listWizard/publish.ts), seconds apart, and no listing has two photos
// sharing a timestamp. So created_at *is* the host's arrangement.
//
// Queries that embed listing_photos directly on `listings` ask PostgREST to
// order it: .order('created_at', { referencedTable: 'listing_photos' }).
// Reached two levels down — a booking's listing, a bookmark, a chat preview —
// that is rejected with PGRST108 ("not an embedded resource in this request"),
// so those rows are ordered here instead.
//
// Both helpers are safe on rows fetched without created_at: every value reads
// as empty, and Array.prototype.sort is stable, so they keep the order they
// arrived in — today's behaviour, never worse.

type PhotoRow = { storage_path?: string | null; created_at?: string | null };

/** A listing's photos, cover first. */
export function orderedPhotos<T extends PhotoRow>(photos: readonly T[] | null | undefined): T[] {
  return [...(photos || [])].sort((a, b) => ((a?.created_at || '') < (b?.created_at || '') ? -1 : (a?.created_at || '') > (b?.created_at || '') ? 1 : 0));
}

/** The cover: the host's first photo that has a stored file. */
export function coverPhoto<T extends PhotoRow>(photos: readonly T[] | null | undefined): T | null {
  return orderedPhotos(photos).find((photo) => photo && photo.storage_path) || null;
}
