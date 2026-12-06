// Phone notifications for secret missions. Android phones can turn them on
// straight from the browser; iPhones only once Friendsmas has been added to
// the Home Screen and opened from there (iOS 16.4 or later).

import { VAPID_PUBLIC_KEY } from "../../shared/types";

export type PushState =
  /** Notifications are on for this phone. */
  | "on"
  /** Can be turned on with one tap. */
  | "ready"
  /** An iPhone in Safari: add to the Home Screen first. */
  | "ios-home-screen"
  /** An iPhone too old for notifications. */
  | "ios-update"
  /** The phone has blocked notifications for this site. */
  | "blocked"
  /** Inside Messenger or a similar app's browser: open in the real browser first. */
  | "in-app"
  /** This browser can't do notifications. */
  | "unsupported";

export const isIos = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.userAgent.includes("Mac") && navigator.maxTouchPoints > 1);
export const isStandalone = () =>
  (navigator as Navigator & { standalone?: boolean }).standalone === true || window.matchMedia("(display-mode: standalone)").matches;

const IN_APP = /FBAN|FBAV|FB_IAB|FBIOS|FB4A|Messenger|Instagram|MicroMessenger|Line\/|Snapchat|musical_ly|TikTok|LinkedInApp/i;

export const inAppBrowser = () => IN_APP.test(navigator.userAgent);

const supported = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

/** Registers the background worker that shows notifications. Safe to call on every visit. */
export function registerWorker(): Promise<ServiceWorkerRegistration | null> {
  if (!("serviceWorker" in navigator)) return Promise.resolve(null);
  return navigator.serviceWorker.register("/sw.js").catch(() => null);
}

export async function pushState(): Promise<PushState> {
  if (inAppBrowser()) return "in-app";
  if (isIos() && !isStandalone()) return "ios-home-screen";
  if (!supported()) return isIos() ? "ios-update" : "unsupported";
  if (Notification.permission === "denied") return "blocked";
  const reg = await registerWorker();
  const sub = reg ? await reg.pushManager.getSubscription() : null;
  return sub && Notification.permission === "granted" ? "on" : "ready";
}

function keyBytes(): Uint8Array<ArrayBuffer> {
  const s = VAPID_PUBLIC_KEY.replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(s + "===".slice((s.length + 3) % 4));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Asks permission and subscribes this phone. Must run from a tap. Returns the subscription to send to the server. */
export async function turnOnPush(): Promise<PushSubscriptionJSON> {
  if (!supported()) throw new Error("This phone can't get notifications from a web page.");
  const permission = await Notification.requestPermission();
  if (permission !== "granted") throw new Error("Notifications weren't allowed. You can turn them on in your phone's settings.");
  const reg = await registerWorker();
  if (!reg) throw new Error("Notifications couldn't be set up on this phone.");
  await navigator.serviceWorker.ready;
  const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes() }));
  return sub.toJSON();
}

/**
 * An iPhone's Home Screen app keeps its own storage, separate from Safari's.
 * So the guest's link carries their key (?k=) while they add it to the Home
 * Screen, and the app picks it up the first time it opens.
 */
export function adoptLinkKey(store: { get(): string | null; set(v: string | null): void }): void {
  const k = new URLSearchParams(location.search).get("k");
  if (!k) return;
  if (!store.get()) store.set(k);
  // In the Home Screen app, tidy the address; in Safari keep it, so Add to Home Screen saves it.
  if (isStandalone()) history.replaceState(null, "", location.pathname);
}
