// Which event this page belongs to. The original Friendsmas lives at the
// site's root (/host, /e/<code>); other events live under their own address
// (/familymas/host, /familymas/e/<code>) and talk to their own /api. Each
// event's settings (name, date, survey, missions) come from the server with
// every update, so they're read when drawing, never copied at load.

import { dateLabel, defaultSettings, RESERVED_SLUGS, validSlug, type EventSettings } from "../../shared/events";
import { setApiBase } from "../../shared/types";

const first = location.pathname.split("/")[1] ?? "";

/** The event's address ("" for the original Friendsmas). */
export const EVENT_SLUG = first && !RESERVED_SLUGS.has(first) && validSlug(first) ? first : "";
/** Put in front of any path on this site: "" or "/familymas". */
export const BASE = EVENT_SLUG ? `/${EVENT_SLUG}` : "";

/** The event's settings: a best guess until the server's arrive. */
export const EVENT: EventSettings = defaultSettings(EVENT_SLUG || null);

const listeners = new Set<() => void>();

/** Takes the settings from the server's latest update. */
export function applySettings(next: EventSettings | undefined): void {
  if (!next) return;
  const before = JSON.stringify(EVENT);
  const oldName = EVENT.name;
  EVENT.name = next.name;
  EVENT.date = next.date;
  EVENT.missions = next.missions;
  Object.assign(EVENT.survey, next.survey);
  if (JSON.stringify(EVENT) !== before) {
    if (oldName !== EVENT.name) document.title = document.title.replace(oldName, EVENT.name);
    for (const f of listeners) f();
  }
}

export function onSettings(f: () => void): () => void {
  listeners.add(f);
  return () => listeners.delete(f);
}

export function eventName(): string {
  return EVENT.name;
}

/** The event's day, like "Friday 25 December" ("the day" if it has no date). */
export function eventDateLabel(): string {
  return dateLabel(EVENT.date) || "the day";
}

/** The path within the event: /host, /stage, /e/<code>. */
export function localPath(): string {
  return location.pathname.slice(BASE.length) || "/";
}

/** A storage key of this event's own, so two events on one phone don't mix. */
export function eventKey(key: string): string {
  return EVENT_SLUG ? key.replace(/^fm\./, `fm.${EVENT_SLUG}.`) : key;
}

setApiBase(BASE);
if (BASE) {
  // Every fetch("/api/...") in the app goes to this event's own /api.
  const original = window.fetch.bind(window);
  window.fetch = (input: RequestInfo | URL, init?: RequestInit) =>
    original(typeof input === "string" && input.startsWith("/api/") ? BASE + input : input, init);
}
