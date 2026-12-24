// Hosts use the same Friendsmas app as everyone else. On a host's phone the
// app opens the control room instead of the "You're the House" screen, with
// a way back to their own phone view (and in a rehearsal, when they play,
// the player screens stay and the control room is a tap away).

import { storage } from "./net";
import { BASE, eventKey } from "./event";

const back = storage("fm.hostBack");

function stayFlag(): Storage | null {
  try {
    return sessionStorage;
  } catch {
    return null;
  }
}

/** Opens the control room, remembering which event's phone view to come back to. */
export function goToHost(code: string): void {
  back.set(code);
  location.href = `${BASE}/host?back=${encodeURIComponent(code)}`;
}

/** The event whose phone view the control room was opened from, if any. */
export function hostBackCode(): string | null {
  const fromLink = new URLSearchParams(location.search).get("back");
  if (fromLink) back.set(fromLink);
  return fromLink ?? back.get();
}

/** Back to the phone view, staying there (no bounce back to the control room) until the app is reopened. */
export function goToPlayer(code: string): void {
  stayFlag()?.setItem(eventKey("fm.stayPlayer"), "1");
  location.href = `${BASE}/e/${encodeURIComponent(code)}`;
}

/** True when the host chose their phone view in this visit. */
export function stayOnPlayer(): boolean {
  return stayFlag()?.getItem(eventKey("fm.stayPlayer")) === "1";
}
