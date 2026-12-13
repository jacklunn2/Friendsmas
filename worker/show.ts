// The show's extras (Block 4): the welcome screen's agenda, the grand prize,
// the hall of fame and videos. Pure functions over ServerState, like logic.ts.

import {
  AGENDA_ITEM_MAX,
  AGENDA_MAX_ITEMS,
  AGENDA_TIME_MAX,
  CAPTION_MAX,
  MAX_ACTIVITY_CLIPS,
  MAX_MEMORIES,
  MAX_PAST_WINNERS,
  RULE_MAX,
  RULES_MAX,
  VIDEO_MAX_BYTES,
  VIDEO_NAME_MAX,
  VIDEO_TOTAL_MAX_BYTES,
  VIDEO_TYPES,
  type AgendaItem,
  type VideoInfo,
} from "../shared/types";
import { str, UserError, type Handler, type Payload } from "./common";
import { newId, type ServerState } from "./state";

/** Replaces the agenda. Rows keep their ids when re-saved; blank rows are dropped. */
function parseAgenda(s: ServerState, raw: unknown): AgendaItem[] {
  if (!Array.isArray(raw)) throw new UserError("Send the agenda as a list.");
  const rows = raw
    .map((r) => (r && typeof r === "object" ? (r as Record<string, unknown>) : {}))
    .map((r) => ({
      id: typeof r.id === "string" ? r.id : "",
      time: typeof r.time === "string" ? r.time.trim().replace(/\s+/g, " ") : "",
      item: typeof r.item === "string" ? r.item.trim().replace(/\s+/g, " ") : "",
    }))
    .filter((r) => r.time || r.item);
  if (rows.length > AGENDA_MAX_ITEMS) throw new UserError(`The agenda can have up to ${AGENDA_MAX_ITEMS} items.`);
  const known = new Set(s.agenda.map((a) => a.id));
  return rows.map((r, i) => {
    if (!r.item) throw new UserError(`Agenda item ${i + 1} needs a description.`);
    if (r.time.length > AGENDA_TIME_MAX) throw new UserError(`Times must be ${AGENDA_TIME_MAX} characters or fewer.`);
    if (r.item.length > AGENDA_ITEM_MAX) throw new UserError(`Agenda items must be ${AGENDA_ITEM_MAX} characters or fewer.`);
    return { id: known.has(r.id) ? r.id : newId(s, "g"), time: r.time, item: r.item };
  });
}

function imageId(p: Payload): string {
  const id = p.imageId;
  if (typeof id !== "string" || !/^[A-Za-z0-9_-]{6,64}$/.test(id)) throw new UserError("Upload a picture first.");
  return id;
}

// ---------------------------------------------------------------------------
// Videos. The bytes live in the Durable Object's SQLite storage (room.ts);
// these rules keep the list and what's playing on the TV.

/** Checks a new upload before any bytes are stored. */
export function checkVideoUpload(s: ServerState, size: number, type: string): void {
  if (!(VIDEO_TYPES as readonly string[]).includes(type)) throw new UserError("Videos must be MP4, WebM or MOV files.");
  if (!Number.isInteger(size) || size <= 0) throw new UserError("That video is empty.");
  if (size > VIDEO_MAX_BYTES) throw new UserError(`Videos can be up to ${Math.round(VIDEO_MAX_BYTES / 1024 / 1024)} MB. Trim it or lower its quality first.`);
  const used = s.videos.reduce((n, v) => n + v.size, 0);
  if (used + size > VIDEO_TOTAL_MAX_BYTES) {
    throw new UserError(`That would go over the ${Math.round(VIDEO_TOTAL_MAX_BYTES / 1024 / 1024)} MB for all videos. Delete a clip first.`);
  }
}

/** Adds a fully uploaded clip to the list. Called by room.ts, never by a client action. */
export function registerVideo(s: ServerState, v: VideoInfo): void {
  const name = v.name.trim().replace(/\s+/g, " ").slice(0, VIDEO_NAME_MAX) || "Video";
  s.videos.push({ ...v, name });
}

function findVideo(s: ServerState, id: unknown): VideoInfo {
  const v = s.videos.find((x) => x.id === id);
  if (!v) throw new UserError("That video no longer exists.");
  return v;
}

function findActivity(s: ServerState, id: unknown) {
  const a = s.activities.find((x) => x.id === id);
  if (!a) throw new UserError("That activity no longer exists.");
  return a;
}

function play(s: ServerState, videoId: string, activityId: string | null, now: number) {
  s.video = { videoId, activityId, playing: true, positionMs: 0, since: now, seq: ++s.videoSeq };
}

/** Plays a clip on the TV now, over whatever is showing. */
export function playClip(s: ServerState, videoId: string, activityId: string | null, now: number): void {
  play(s, videoId, activityId, now);
}

/** When an activity goes on the TV, its clip plays first. Anything else playing stops. */
export function startActivityVideo(s: ServerState, activityId: string | null, now: number): void {
  s.video = null;
  const a = activityId ? s.activities.find((x) => x.id === activityId) : undefined;
  if (a?.videoId && s.videos.some((v) => v.id === a.videoId)) play(s, a.videoId, a.id, now);
}

/** When the clip will have finished, if we know how long it is. */
export function videoEndsAt(s: ServerState): number | null {
  const pb = s.video;
  if (!pb?.playing) return null;
  const v = s.videos.find((x) => x.id === pb.videoId);
  if (!v?.durationMs) return null;
  return pb.since + (v.durationMs - pb.positionMs) + 1000;
}

/** Called by the alarm: clears a clip that has finished. */
export function videoAlarm(s: ServerState, now: number): boolean {
  const end = videoEndsAt(s);
  if (end !== null && now >= end - 250) {
    s.video = null;
    return true;
  }
  return false;
}

function findWinner(s: ServerState, id: unknown) {
  const w = s.prize.pastWinners.find((x) => x.id === id);
  if (!w) throw new UserError("That photo no longer exists.");
  return w;
}

function findMemory(s: ServerState, id: unknown) {
  const m = s.memories.find((x) => x.id === id);
  if (!m) throw new UserError("That photo no longer exists.");
  return m;
}

export const showHost: Record<string, Handler> = {
  /** Photos from past Friendsmases, for the welcome screen slideshow. */
  "memories.add": (s, _a, p) => {
    if (s.memories.length >= MAX_MEMORIES) throw new UserError(`The slideshow holds up to ${MAX_MEMORIES} photos.`);
    const caption = str(p, "caption", { max: CAPTION_MAX, optional: true, label: "the caption" });
    s.memories.push({ id: newId(s, "y"), imageId: imageId(p), caption });
    return { audit: ["memories.add", "Added a Friendsmas memory"] };
  },

  "memories.update": (s, _a, p) => {
    findMemory(s, p.id).caption = str(p, "caption", { max: CAPTION_MAX, optional: true, label: "the caption" });
    return {};
  },

  "memories.move": (s, _a, p) => {
    const i = s.memories.indexOf(findMemory(s, p.id));
    const j = i + (p.direction === "up" ? -1 : 1);
    if (j < 0 || j >= s.memories.length) return { noChange: true };
    [s.memories[i], s.memories[j]] = [s.memories[j], s.memories[i]];
    return {};
  },

  "memories.remove": (s, _a, p) => {
    const m = findMemory(s, p.id);
    s.memories = s.memories.filter((x) => x !== m);
    return { audit: ["memories.remove", "Removed a Friendsmas memory"], deleteImages: [m.imageId] };
  },

  "video.rename": (s, _a, p) => {
    const v = findVideo(s, p.id);
    v.name = str(p, "name", { max: VIDEO_NAME_MAX, label: "a name for the video" });
    return {};
  },

  "video.delete": (s, _a, p) => {
    const v = findVideo(s, p.id);
    if (s.video?.videoId === v.id) s.video = null;
    for (const a of s.activities) {
      if (a.videoId === v.id) a.videoId = null;
      if (a.clips) a.clips = a.clips.filter((id) => id !== v.id);
      for (const q of a.questions ?? []) {
        if (q.videoId === v.id) q.videoId = null;
        if (q.optionClips?.includes(v.id)) q.optionClips = q.optionClips.map((id) => (id === v.id ? "" : id));
      }
    }
    s.videos = s.videos.filter((x) => x !== v);
    return { audit: ["video.delete", v.name], deleteVideos: [v.id] };
  },

  /** Attaches a clip to an activity (null detaches it). */
  "activity.video": (s, _a, p) => {
    const a = findActivity(s, p.activityId);
    a.videoId = p.videoId === null ? null : findVideo(s, p.videoId).id;
    return { audit: ["activity.video", a.videoId ? `${a.name} opens with ${findVideo(s, a.videoId).name}` : `${a.name}: no video`] };
  },

  /** Sets the photo the TV shows while the activity is up (null removes it). */
  "activity.image": (s, _a, p) => {
    const a = findActivity(s, p.activityId);
    const old = a.imageId ?? null;
    const next = p.imageId === null ? null : imageId(p);
    if (old === next) return { noChange: true };
    a.imageId = next;
    return {
      audit: ["activity.image", next ? `${a.name}: photo added` : `${a.name}: photo removed`],
      deleteImages: old ? [old] : undefined,
    };
  },

  /** Links a clip to an activity, to play when the host reaches that point. */
  "activity.clip.add": (s, _a, p) => {
    const a = findActivity(s, p.activityId);
    const v = findVideo(s, p.videoId);
    a.clips ??= [];
    if (a.clips.includes(v.id)) return { noChange: true };
    if (a.clips.length >= MAX_ACTIVITY_CLIPS) throw new UserError(`An activity can have up to ${MAX_ACTIVITY_CLIPS} clips.`);
    a.clips.push(v.id);
    return { audit: ["activity.clip.add", `${v.name} linked to ${a.name}`] };
  },

  "activity.clip.remove": (s, _a, p) => {
    const a = findActivity(s, p.activityId);
    if (!a.clips?.includes(p.videoId as string)) return { noChange: true };
    a.clips = a.clips.filter((id) => id !== p.videoId);
    return { audit: ["activity.clip.remove", `A clip was unlinked from ${a.name}`] };
  },

  "activity.clip.move": (s, _a, p) => {
    const a = findActivity(s, p.activityId);
    const list = a.clips ?? [];
    const i = list.indexOf(p.videoId as string);
    const j = i + (p.direction === "up" ? -1 : 1);
    if (i < 0 || j < 0 || j >= list.length) return { noChange: true };
    [list[i], list[j]] = [list[j], list[i]];
    return {};
  },

  /** Plays any clip on the TV now, over whatever is showing. */
  "video.play": (s, _a, p, now) => {
    const v = findVideo(s, p.videoId);
    const activityId = p.activityId == null ? null : findActivity(s, p.activityId).id;
    play(s, v.id, activityId, now);
    return { audit: ["video.play", `${v.name} on the TV`] };
  },

  "video.pause": (s, _a, _p, now) => {
    const pb = s.video;
    if (!pb) throw new UserError("Nothing is playing.");
    if (!pb.playing) return { noChange: true };
    s.video = { ...pb, playing: false, positionMs: pb.positionMs + (now - pb.since), since: now };
    return {};
  },

  "video.resume": (s, _a, _p, now) => {
    const pb = s.video;
    if (!pb) throw new UserError("Nothing is playing.");
    if (pb.playing) return { noChange: true };
    s.video = { ...pb, playing: true, since: now };
    return {};
  },

  "video.restart": (s, _a, _p, now) => {
    const pb = s.video;
    if (!pb) throw new UserError("Nothing is playing.");
    play(s, pb.videoId, pb.activityId, now);
    return {};
  },

  /** Stops the clip and shows whatever is underneath. */
  "video.skip": (s) => {
    if (!s.video) return { noChange: true };
    s.video = null;
    return { audit: ["video.skip", "Video skipped"] };
  },

  /** The trophy photo (null removes it). */
  "prize.trophy": (s, _a, p) => {
    const old = s.prize.trophyImageId;
    s.prize.trophyImageId = p.imageId === null ? null : imageId(p);
    return {
      audit: ["prize.trophy", s.prize.trophyImageId ? "Trophy photo added" : "Trophy photo removed"],
      deleteImages: old && old !== s.prize.trophyImageId ? [old] : undefined,
    };
  },

  "prize.winner.add": (s, _a, p) => {
    if (s.prize.pastWinners.length >= MAX_PAST_WINNERS) throw new UserError(`The hall of fame holds up to ${MAX_PAST_WINNERS} photos.`);
    const caption = str(p, "caption", { max: CAPTION_MAX, optional: true, label: "the caption" });
    s.prize.pastWinners.push({ id: newId(s, "w"), imageId: imageId(p), caption });
    return { audit: ["prize.winner.add", caption || "Past winners photo added"] };
  },

  "prize.winner.update": (s, _a, p) => {
    const w = findWinner(s, p.id);
    w.caption = str(p, "caption", { max: CAPTION_MAX, optional: true, label: "the caption" });
    return {};
  },

  "prize.winner.move": (s, _a, p) => {
    const list = s.prize.pastWinners;
    const i = list.indexOf(findWinner(s, p.id));
    const j = i + (p.direction === "up" ? -1 : 1);
    if (j < 0 || j >= list.length) return { noChange: true };
    [list[i], list[j]] = [list[j], list[i]];
    return {};
  },

  "prize.winner.remove": (s, _a, p) => {
    const w = findWinner(s, p.id);
    s.prize.pastWinners = s.prize.pastWinners.filter((x) => x !== w);
    return { audit: ["prize.winner.remove", w.caption || "Past winners photo removed"], deleteImages: [w.imageId] };
  },

  /** Replaces the rules of the evening. Blank lines are dropped. */
  "rules.save": (s, _a, p) => {
    if (!Array.isArray(p.items)) throw new UserError("Send the rules as a list.");
    const items = p.items.map((x, i) => {
      if (typeof x !== "string") throw new UserError("Rules must be text.");
      const t = x.trim().replace(/\s+/g, " ");
      if (t.length > RULE_MAX) throw new UserError(`Rule ${i + 1} must be ${RULE_MAX} characters or fewer.`);
      return t;
    }).filter(Boolean);
    if (items.length > RULES_MAX) throw new UserError(`Up to ${RULES_MAX} rules.`);
    s.rules = items;
    s.rulesShown = Math.min(s.rulesShown ?? 0, items.length);
    return { audit: ["rules.save", `Rules saved (${items.length})`] };
  },

  /** Shows the next rule on the TV, or all of them. */
  "rules.next": (s, _a, p) => {
    if (s.stage.screen !== "rules") throw new UserError("Show the rules on the TV first.");
    const total = s.rules?.length ?? 0;
    const shown = s.rulesShown ?? 0;
    if (shown >= total) return { noChange: true };
    // Two control rooms: a tap meant for rule 3 doesn't skip rule 4.
    if (p.at !== undefined && p.at !== shown) throw new UserError("That rule's already up, probably from the other control room.");
    s.rulesShown = p.all === true ? total : shown + 1;
    return { audit: ["rules.next", p.all === true ? "All the rules on the TV" : `Rule ${s.rulesShown} on the TV`] };
  },

  "agenda.save": (s, _a, p) => {
    s.agenda = parseAgenda(s, p.items);
    return { audit: ["agenda.save", `Agenda saved (${s.agenda.length} items)`] };
  },
};
