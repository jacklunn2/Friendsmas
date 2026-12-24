// Spotting a new version of Friendsmas. A page opened before an update keeps
// running the old code until it's reloaded, so this checks now and then
// whether the site's main script has changed.

import { useEffect, useState } from "react";
import { EVENT_NAME } from "./event";

/** The main script this page is running, e.g. /assets/index-AbC123.js. Null when developing locally. */
function currentScript(): string | null {
  const s = document.querySelector<HTMLScriptElement>('script[type="module"][src*="/assets/"]');
  return s ? new URL(s.src).pathname : null;
}

async function latestScript(): Promise<string | null> {
  try {
    const html = await (await fetch("/", { cache: "no-store" })).text();
    return html.match(/<script[^>]+type="module"[^>]+src="([^"]*\/assets\/[^"]+\.js)"/)?.[1] ?? null;
  } catch {
    return null;
  }
}

/** True once a newer version of Friendsmas is live than the one on this screen. */
export function useUpdateReady(everyMs = 90_000): boolean {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const mine = currentScript();
    if (!mine) return;
    let stopped = false;
    const check = async () => {
      const latest = await latestScript();
      if (!stopped && latest && latest !== mine) setReady(true);
    };
    const t = setInterval(check, everyMs);
    const onShow = () => document.visibilityState === "visible" && check();
    document.addEventListener("visibilitychange", onShow);
    void check();
    return () => {
      stopped = true;
      clearInterval(t);
      document.removeEventListener("visibilitychange", onShow);
    };
  }, [everyMs]);
  return ready;
}

/** A small banner offering the new version. */
export function UpdateBanner({ ready }: { ready: boolean }) {
  if (!ready) return null;
  return (
    <div className="update-banner" role="status">
      <span>{EVENT_NAME} has been updated.</span>
      <button className="btn btn--small btn--primary" onClick={() => location.reload()}>
        Refresh
      </button>
    </div>
  );
}
