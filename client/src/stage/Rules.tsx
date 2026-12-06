// "How tonight works": the rules of the evening on the TV, before the draw.
// The host reveals them one at a time; the newest one is the big one.

import { useEffect, useRef } from "react";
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
  return (
    <section className={`scene rules${many ? " rules--many" : ""}`}>
      <h1 className="rules__title">How tonight works</h1>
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
