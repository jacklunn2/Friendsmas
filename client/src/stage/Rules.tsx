// "How tonight works": the rules of the evening on the TV, before the draw.
// The host reveals them one at a time; the newest one is the big one.

import { EVENT_SLUG } from "../event";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { StageView } from "../../../shared/types";
import { audioOn, sfx } from "../audio";

export function Rules({ view }: { view: StageView }) {
  const shown = Math.min(view.rulesShown, view.rules.length);
  const last = useRef(shown);
  useEffect(() => {
    if (shown > last.current && audioOn()) sfx.chime();
    last.current = shown;
  }, [shown]);
  const many = view.rules.length > 6;
  // Long lists shrink until they fit the screen.
  const box = useRef<HTMLElement>(null);
  const [scale, setScale] = useState(1);
  useLayoutEffect(() => setScale(1), [shown, view.rules]);
  useLayoutEffect(() => {
    const el = box.current;
    if (el && el.scrollHeight > el.clientHeight + 1 && scale > 0.55) setScale((s) => Math.round((s - 0.05) * 100) / 100);
  }, [scale, shown, view.rules]);
  useEffect(() => {
    const fit = () => setScale(1);
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, []);
  return (
    <section ref={box} className={`scene rules${many ? " rules--many" : ""}`} style={{ "--rules-scale": scale } as React.CSSProperties}>
      <h1 className="rules__title">{EVENT_SLUG ? "How it works" : "How tonight works"}</h1>
      <ol className="rules__list">
        {view.rules.slice(0, shown).map((r, i) => (
          <li key={i} className={`rules__rule${i === shown - 1 ? " is-new" : ""}`}>
            <span className="rules__num">{i + 1}</span>
            <span className="rules__text">{r}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}
