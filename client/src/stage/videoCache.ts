// The TV downloads the clips it's about to need (the activity on now and the
// next one) into memory, so they start instantly and smoothly instead of
// streaming in piece by piece as they play.

import { videoUrl } from "../../../shared/types";

/** Clips bigger than this stream as before, rather than filling the TV's memory. */
const MAX_CLIP_BYTES = 60 * 1024 * 1024;
/** And at most this much is kept in memory at once. */
const MAX_TOTAL_BYTES = 300 * 1024 * 1024;

const ready = new Map<string, { url: string; bytes: number }>();
const loading = new Set<string>();
let queue: Promise<void> = Promise.resolve();

/** The clip's address: in memory when it's been downloaded, otherwise streamed from the server. */
export function clipSrc(id: string, code: string): string {
  return ready.get(id)?.url ?? videoUrl(id, code);
}

/** Downloads these clips, one at a time, and lets go of clips no longer wanted when memory is tight. */
export function preloadClips(ids: string[], code: string): void {
  const wanted = new Set(ids);
  let total = [...ready.values()].reduce((n, c) => n + c.bytes, 0);
  for (const [id, c] of ready) {
    if (total <= MAX_TOTAL_BYTES / 2) break;
    if (wanted.has(id)) continue;
    URL.revokeObjectURL(c.url);
    ready.delete(id);
    total -= c.bytes;
  }
  for (const id of ids) {
    if (ready.has(id) || loading.has(id)) continue;
    loading.add(id);
    queue = queue.then(async () => {
      try {
        const total = [...ready.values()].reduce((n, c) => n + c.bytes, 0);
        // Its size, from a one-byte request ("bytes 0-0/<size>").
        const probe = await fetch(videoUrl(id, code), { headers: { range: "bytes=0-0" } }).catch(() => null);
        const size = Number(probe?.headers.get("content-range")?.split("/")[1] ?? probe?.headers.get("content-length") ?? "0");
        await probe?.body?.cancel().catch(() => {});
        if (!size || size > MAX_CLIP_BYTES || total + size > MAX_TOTAL_BYTES) return;
        const res = await fetch(videoUrl(id, code));
        if (!res.ok) return;
        const blob = await res.blob();
        ready.set(id, { url: URL.createObjectURL(blob), bytes: blob.size });
      } catch {
        // It'll stream instead.
      } finally {
        loading.delete(id);
      }
    });
  }
}
