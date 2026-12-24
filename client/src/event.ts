// Which event this page belongs to. The original Friendsmas lives at the
// site's root (/host, /e/<code>); other events live under their own address
// (/familymas/host, /familymas/e/<code>) and talk to their own /api.

import { eventConfig, isOtherEvent } from "../../shared/events";
import { setApiBase } from "../../shared/types";

const first = location.pathname.split("/")[1] ?? "";

/** The event's address ("" for the original Friendsmas). */
export const EVENT_SLUG = isOtherEvent(first) ? first : "";
/** Put in front of any path on this site: "" or "/familymas". */
export const BASE = EVENT_SLUG ? `/${EVENT_SLUG}` : "";
export const EVENT = eventConfig(EVENT_SLUG || null);
export const EVENT_NAME = EVENT.name;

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

/** The event's day, like "Friday 25 December". */
export const EVENT_DATE_LABEL = new Date(`${EVENT.date}T12:00:00`).toLocaleDateString("en-AU", { weekday: "long", day: "numeric", month: "long" });
