// "Get your secret mission on your lock screen": turning on notifications.
// Android: one tap. iPhone: add Friendsmas to the Home Screen first, then
// open it from there and tap the button.

import { useEffect, useState } from "react";
import type { PlayerView } from "../../../shared/types";
import { isIos, pushState, turnOnPush, type PushState } from "../push";

type Send = <T = unknown>(action: string, payload?: Record<string, unknown>) => Promise<T>;

export function NotifyCard({ view, send, getToken }: { view: PlayerView; send: Send; getToken: () => string | null }) {
  const [state, setState] = useState<PushState | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    pushState().then((s) => live && setState(s));
    return () => {
      live = false;
    };
  }, [view.myPushCount]);

  // On for this phone, but the server lost it (say, after a reset): quietly send it again.
  useEffect(() => {
    if (state === "on" && view.myPushCount === 0) {
      turnOnPush()
        .then((subscription) => send("player.push.subscribe", { subscription }))
        .catch(() => setState("ready"));
    }
  }, [state, view.myPushCount, send]);

  if (!view.pushReady || !state || state === "unsupported" || !view.me) return null;

  const turnOn = async () => {
    setBusy(true);
    setError(null);
    try {
      const subscription = await turnOnPush();
      await send("player.push.subscribe", { subscription });
      setState("on");
      setNote("Notifications are on. Try a test to check.");
    } catch (e) {
      setError((e as Error).message);
      setState(await pushState());
    } finally {
      setBusy(false);
    }
  };
  const test = async () => {
    setError(null);
    try {
      await send("player.push.test");
      setNote("Sent! Lock your phone: it should arrive in a few seconds.");
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const linked = new URLSearchParams(location.search).has("k");
  const setUp = () => {
    const token = getToken();
    if (token) location.href = `${location.pathname}?k=${encodeURIComponent(token)}`;
  };

  return (
    <section className={`phone__card notify${state === "on" ? " notify--on" : ""}`}>
      {state === "on" ? (
        <>
          <h2 className="notify__title">🔔 Notifications are on</h2>
          <p>Your secret mission will pop up on this phone, even when it's locked.</p>
          <button className="btn btn--ghost btn--small" onClick={test}>
            Send me a test
          </button>
        </>
      ) : (
        <>
          <h2 className="notify__title">🔔 Get your secret mission on your lock screen</h2>
          {state === "ready" && (
            <>
              <p>Turn on notifications and your mission arrives even when Friendsmas is closed.</p>
              <button className="btn btn--primary btn--block" disabled={busy} onClick={turnOn}>
                {busy ? "Turning on…" : "Turn on notifications"}
              </button>
            </>
          )}
          {state === "ios-home-screen" && (
            <>
              <p>On an iPhone, Friendsmas needs to be on your Home Screen first. In Safari:</p>
              <ol className="notify__steps">
                <li className={linked ? "is-done" : undefined}>
                  {linked ? (
                    "Done: this page is ready to add."
                  ) : (
                    <>
                      Tap{" "}
                      <button className="btn btn--primary btn--small" onClick={setUp}>
                        Get set up
                      </button>
                    </>
                  )}
                </li>
                <li>
                  Tap <strong>Share</strong> (the square with an arrow) at the bottom of the screen.
                </li>
                <li>
                  Scroll down, tap <strong>Add to Home Screen</strong>, then <strong>Add</strong>.
                </li>
                <li>
                  Open <strong>Friendsmas</strong> from your Home Screen and tap <strong>Turn on notifications</strong>.
                </li>
              </ol>
            </>
          )}
          {state === "ios-update" && <p>Notifications need iOS 16.4 or later. Update in Settings → General → Software Update, or keep Friendsmas open on the night.</p>}
          {state === "blocked" && (
            <p>
              Notifications are blocked for Friendsmas. Turn them on in your phone's settings{isIos() ? " (Settings → Notifications → Friendsmas)" : " (tap the padlock next to the address, then Notifications)"}, then
              come back.
            </p>
          )}
        </>
      )}
      {note && <p className="notify__note">{note}</p>}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
