// The TV's welcome screen (Block 4): the menu everyone's bringing, the photo
// slideshow, the trophy, and the QR code to join. It updates live as guests
// arrive and answer the questionnaire.

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import QRCode from "qrcode";
import { DISH_CATEGORIES, DISH_CATEGORY_LABEL, imageUrl, type Memory, type PastWinner, type StageView } from "../../../shared/types";
import { Avatar, playerMap, Wordmark } from "../ui";
import { EVENT, eventName, BASE } from "../event";

const PHOTO_MS = 6_000;

/** Steps through the photos, one every few seconds. */
function usePhotoIndex(count: number) {
  const [i, setI] = useState(0);
  useEffect(() => {
    if (count < 2) return;
    const t = setInterval(() => setI((x) => x + 1), PHOTO_MS);
    return () => clearInterval(t);
  }, [count]);
  return count ? i % count : 0;
}

interface Slide {
  id: string;
  imageId: string;
  caption: string;
  winner: boolean;
}

/** Memories with past winners mixed in: a winner after every two memories. */
/**
 * One lap of the slideshow: every memory and every past-winners photo exactly
 * once (so each shows as often as any other), with the winners spread evenly
 * through the memories rather than bunched together.
 */
function slidesFrom(memories: Memory[], winners: PastWinner[]): Slide[] {
  const m = memories.map((x) => ({ ...x, winner: false }));
  const w = winners.map((x) => ({ ...x, winner: true }));
  if (!m.length || !w.length) return [...m, ...w];
  const out: Slide[] = [];
  const gap = (m.length + w.length) / w.length;
  let wi = 0;
  for (let i = 0; i < m.length + w.length; i++) {
    // Winner k goes at about position k·gap + gap/2; everything else is a memory.
    const due = wi < w.length && i >= Math.floor(wi * gap + gap / 2);
    out.push(due || out.length - wi >= m.length ? w[wi++] : m[out.length - wi]);
  }
  return out;
}

function Slideshow({ slides, index, code }: { slides: Slide[]; index: number; code: string }) {
  const s = slides[index];
  const next = slides[(index + 1) % slides.length];
  return (
    <div className={`memories${s.winner ? " memories--winner" : ""}`}>
      {/* Only past winners get a title; memories speak for themselves. */}
      {s.winner && (
        <h2 key={`title-${s.id}`} className="welcome__title memories__title">
          Hall of Fame
        </h2>
      )}
      <figure key={s.id} className="memories__frame">
        <div className={`memories__stage${s.caption ? " has-caption" : ""}`}>
          <div className="memories__print">
            <div className="memories__mat">
              <div className="memories__window">
                <img className="memories__photo" src={imageUrl(s.imageId, code)} alt={s.caption || (s.winner ? `Past ${eventName()} winners` : `A ${eventName()} memory`)} />
              </div>
            </div>
            {s.caption && <figcaption className="memories__caption">{s.caption}</figcaption>}
          </div>
        </div>
      </figure>
      {/* The next photo, loading quietly so the change is instant. */}
      {slides.length > 1 && <img hidden alt="" src={imageUrl(next.imageId, code)} />}
    </div>
  );
}

const CATEGORY_ICON: Record<string, string> = { main: "🍗", side: "🥔", dessert: "🍮", drinks: "🍷", other: "🧀" };

export function Welcome({ view, trophyUrl }: { view: StageView; trophyUrl: string | null }) {
  const players = useMemo(() => playerMap(view.players), [view.players]);
  const joinUrl = `${location.origin}${BASE}/e/${view.eventCode}`;
  const [qr, setQr] = useState("");
  useEffect(() => {
    QRCode.toString(joinUrl, { type: "svg", margin: 0, errorCorrectionLevel: "M", color: { dark: "#10241e", light: "#00000000" } })
      .then(setQr)
      .catch(() => setQr(""));
  }, [joinUrl]);

  const menu = view.menu.filter((m) => players.has(m.playerId));
  const groups = DISH_CATEGORIES.map((c) => ({ c, items: menu.filter((m) => m.category === c) })).filter((g) => g.items.length);
  const dense = menu.length > 12;
  // Events that don't ask about food show who's here instead.
  const food = EVENT.survey.dish;
  const here = view.players
    .filter((p) => p.status === "joined" && !p.house)
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  // However long the menu gets, shrink it until it fits its corner of the screen.
  const menuRef = useRef<HTMLDivElement>(null);
  const groupsRef = useRef<HTMLDivElement>(null);
  const menuKey = here.length + "|" + menu.map((m) => `${m.dishId}:${m.dish}:${m.dietary ?? ""}:${m.withIds.length}`).join("|");
  useLayoutEffect(() => {
    const fit = () => {
      const box = menuRef.current;
      const g = groupsRef.current;
      if (!box || !g) return;
      let z = 1;
      g.style.zoom = "1";
      const over = () => {
        const b = box.getBoundingClientRect();
        const r = g.getBoundingClientRect();
        return r.bottom > b.bottom + 1 || g.scrollWidth > g.clientWidth + 1;
      };
      while (over() && z > 0.5) {
        z = Math.round((z - 0.05) * 100) / 100;
        g.style.zoom = String(z);
      }
    };
    fit();
    const timers = [300, 1500].map((ms) => window.setTimeout(fit, ms));
    window.addEventListener("resize", fit);
    return () => {
      timers.forEach((x) => window.clearTimeout(x));
      window.removeEventListener("resize", fit);
    };
  }, [menuKey]);
  const slides = useMemo(() => slidesFrom(view.memories, view.prize.pastWinners), [view.memories, view.prize.pastWinners]);
  const photo = usePhotoIndex(slides.length);
  const photos = slides.length > 0;

  return (
    <section className={`scene welcome${trophyUrl ? " welcome--trophy" : ""}${photos ? " welcome--photos" : ""}`}>
      <header className="welcome__head">
        <Wordmark className="wordmark--stage welcome__wordmark" />
      </header>

      {photos && (
        <div className="welcome__photos">
          <Slideshow slides={slides} index={photo} code={view.eventCode} />
        </div>
      )}
      <div className={`welcome__menu${dense ? " is-dense" : ""}`} ref={menuRef}>
        <h2 className="welcome__title">{food ? "Today's menu" : "Who's here"}</h2>
        {!food ? (
          here.length ? (
            <div className="welcome__groups welcome__groups--here" ref={groupsRef}>
              <ul className={`welcome__dishes welcome__here${here.length > 24 ? " is-3col" : here.length > 8 ? " is-2col" : ""}`}>
                {here.map((p) => (
                  <li key={p.id} className="welcome__dish">
                    <span className="welcome__dish-cooks">
                      <Avatar player={p} className="welcome__dish-photo" />
                    </span>
                    <span className="welcome__dish-text">
                      <span className="welcome__dish-name">{p.name}</span>
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <p className="welcome__empty">Everyone appears here as they join.</p>
          )
        ) : groups.length ? (
          <div className="welcome__groups" ref={groupsRef}>
            {groups.map(({ c, items }) => (
              <section key={c} className="welcome__group">
                <h3 className="welcome__group-title">
                  <span aria-hidden>{CATEGORY_ICON[c]}</span> {DISH_CATEGORY_LABEL[c]}
                </h3>
                <ul className="welcome__dishes">
                  {items.map((m) => {
                    const p = players.get(m.playerId)!;
                    const cooks = [p, ...m.withIds.map((id) => players.get(id)).filter((x) => !!x)];
                    return (
                      <li key={`${m.playerId}-${m.dishId}`} className="welcome__dish">
                        <span className="welcome__dish-cooks">
                          {cooks.map((c) => (
                            <Avatar key={c!.id} player={c!} className="welcome__dish-photo" />
                          ))}
                        </span>
                        <span className="welcome__dish-text">
                          <span className="welcome__dish-name">{m.dish}</span>
                          {m.dietary && <span className="welcome__dish-by welcome__dish-diet">{m.dietary}</span>}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              </section>
            ))}
          </div>
        ) : (
          <p className="welcome__empty">The menu fills in as everyone tells us what they're bringing.</p>
        )}
      </div>

      <aside className="welcome__side">
        <div className="welcome__bottom">
          {trophyUrl && (
            <figure className="welcome__trophy">
              <img src={trophyUrl} alt={`The ${eventName()} trophy`} />
              <figcaption>Up for grabs</figcaption>
            </figure>
          )}
        <div className="welcome__join">
          <div className="welcome__qr" dangerouslySetInnerHTML={{ __html: qr }} aria-label="QR code for the join link" role="img" />
          <p className="welcome__join-text">
            Scan to join
            <span className="welcome__url">{joinUrl.replace(/^https?:\/\//, "")}</span>
          </p>
        </div>
        </div>
      </aside>

    </section>
  );
}
