// The quiz on the TV.

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { OPTION_LETTERS, imageUrl, signed, teamDisplayName, type LiveQuestion, type OddsTier, type PublicPlayer, type PublicTeam, type StageView } from "../../../shared/types";
import { audioOn, sfx, announceSection, sectionClipFor } from "../audio";
import { useTicker } from "../net";
import { Avatar, formatClock, playerMap, TeamPhoto, teamStyle } from "../ui";
import { HouseCall } from "./HouseCall";
import { OddsBoard } from "./Scoreboard";
import { clipSrc } from "./videoCache";

export function QuizStage({ view, serverNow }: { view: StageView; serverNow: () => number }) {
  const qz = view.quiz!;
  const a = view.activities.find((x) => x.id === qz.activityId);
  const q = qz.question;
  const open = qz.phase === "open";
  const now = useTicker(200, open && !!qz.endsAt);
  const left = qz.endsAt ? qz.endsAt - serverNow() : null;
  const players = useMemo(() => playerMap(view.players), [view.players]);

  // Countdown pips, the buzzer when answers close, and a chime on the reveal.
  const lastSec = useRef<number | null>(null);
  useEffect(() => {
    if (!open || left === null || !audioOn()) return;
    const sec = Math.ceil(left / 1000);
    if (sec !== lastSec.current && sec <= 5 && sec > 0) sfx.pip();
    lastSec.current = sec;
  }, [now, open, left]);
  const prevPhase = useRef(qz.phase);
  useEffect(() => {
    if (audioOn()) {
      if (prevPhase.current === "open" && qz.phase === "closed") sfx.closed();
      // No sound when the answer is revealed: the room's reaction is the sound.
    }
    prevPhase.current = qz.phase;
  }, [qz.phase]);

  // Long questions and answers: shrink the whole question until it fits the screen.
  const bodyRef = useRef<HTMLDivElement>(null);
  const mainRef = useRef<HTMLDivElement>(null);
  const fitKey = `${q?.id}|${qz.phase}|${q?.match?.teamId ?? ""}|${(qz.reveal?.results ?? []).length}|${qz.answeredIds.length}`;
  useLayoutEffect(() => {
    const fit = () => {
      const body = bodyRef.current;
      const main = mainRef.current;
      if (!body || !main) return;
      let z = 1;
      main.style.zoom = "1";
      // Measured on screen (zoom changes an element's own units, not its on-screen size).
      const over = () => {
        const m = main.getBoundingClientRect();
        const b = body.getBoundingClientRect();
        return m.bottom > b.bottom + 2 || m.right > b.right + 2;
      };
      while (over() && z > 0.5) {
        z = Math.round((z - 0.05) * 100) / 100;
        main.style.zoom = String(z);
      }
    };
    fit();
    // Pictures and fonts arrive late: check again once they have.
    const timers = [300, 1200].map((ms) => window.setTimeout(fit, ms));
    window.addEventListener("resize", fit);
    return () => {
      timers.forEach((x) => window.clearTimeout(x));
      window.removeEventListener("resize", fit);
    };
  }, [fitKey]);

  if (!a) return null;

  if (qz.phase === "intro" || !q) {
    return (
      <section className="scene quiz-intro">
        <p className="activity-intro__kind">Quiz · {qz.total} questions</p>
        <h1 className="activity-intro__name">{a.name}</h1>
        <HouseCall view={view} activityId={a.id} />
        <p className="quiz-intro__how">
          📱 {a.kind === "team" ? "Answer on your phones: one answer per team, and the last one in counts." : "Answer on your own phone. Every right answer scores for your team."}
        </p>
        {a.speedBonus > 0 && <p className="quiz-intro__bonus">Fastest right answer: +{a.speedBonus} bonus</p>}
        {a.houseMatchesLowest && <p className="quiz-intro__bonus">🏠 The House scores the same as the lowest team this round.</p>}
      </section>
    );
  }

  // A section divider: a full-screen title card over its cover photo.
  if (q.type === "section") {
    return (
      <section key={q.id} className={`scene section-card${q.imageId ? " has-cover" : ""}`}>
        <SectionVoice id={q.id} title={q.prompt} />
        {q.imageId && (
          <>
            {/* The whole picture, never cropped; a blurred copy fills the edges. */}
            <img className="section-card__backdrop" src={imageUrl(q.imageId, view.eventCode)} alt="" aria-hidden />
            <img className="section-card__cover" src={imageUrl(q.imageId, view.eventCode)} alt="" />
          </>
        )}
        <div className="section-card__text">
          <p className="section-card__kicker">{a.name}</p>
          <h1 className="section-card__title">{q.prompt}</h1>
          {q.subtitle && <p className="section-card__sub">{q.subtitle}</p>}
        </div>
      </section>
    );
  }

  const revealed = qz.phase === "revealed" && qz.reveal;
  const results = new Map((qz.reveal?.results ?? []).map((r) => [r.answererId, r]));
  const answered = new Set(qz.answeredIds);
  const choices = q.type === "choice" || q.type === "truefalse";
  const voting = !!q.choices;
  const mash = q.mash;
  const correctIndex = revealed ? (qz.reveal!.correctIndex ?? -1) : -1;
  const teamMap = new Map(view.teams.map((t) => [t.id, t]));

  const matchTeam = q.match ? teamMap.get(q.match.teamId) : undefined;
  const answerers =
    qz.kind === "team"
      ? view.teams.filter((t) => !q.match || t.id === q.match.teamId).map((t) => ({
          id: t.id,
          team: t,
          label: teamDisplayName(t),
          player: null,
          members: t.memberIds.map((id) => players.get(id)).filter((p) => !!p),
        }))
      : view.teams.flatMap((t) =>
          t.memberIds.map((id) => ({ id, team: t, label: players.get(id)?.name ?? "", player: players.get(id) ?? null, members: [] })),
        );

  return (
    <section className={`scene quiz-q${q.imageId || q.pausedClip || q.odds ? " quiz-q--image" : ""}${q.odds ? " quiz-q--odds" : ""}`}>
      <header className="quiz-q__head">
        <span className="quiz-q__num" key={q.match ? `${q.id}-${q.match.teamId}` : q.id}>
          Question {q.number} <span className="quiz-q__of">of {qz.total}</span>
          <PointsPill q={q} />
        </span>
        <span className={`quiz-q__clock${open && left !== null && left <= 5000 ? " is-low" : ""}`}>
          {open ? (left !== null ? formatClock(left) : qz.pausedMs != null ? `⏸ ${formatClock(qz.pausedMs)}` : "") : qz.phase === "closed" ? "Answers are in" : ""}
        </span>
      </header>
      <div className="quiz-q__body" ref={bodyRef}>
        {q.odds && (
          <div className="quiz-q__media">
            {q.odds.gameImageId && <img className="quiz-q__image" src={imageUrl(q.odds.gameImageId, view.eventCode)} alt="" />}
            <OddsHow tiers={q.odds.tiers} />
          </div>
        )}
        {q.imageId && !q.pausedClip && !q.odds && (
          <div className="quiz-q__media">
            <img className="quiz-q__image" src={imageUrl(q.imageId, view.eventCode)} alt="" />
            {/* With a picture, the "on your own" line goes under it, leaving the question side for the answers. */}
            {q.solo && <SoloKicker q={q} />}
          </div>
        )}
        {q.pausedClip && <PausedClip key={q.id} q={q} code={view.eventCode} revealed={!!revealed} />}
        <div className="quiz-q__main" ref={mainRef}>
          {q.type === "whowrote" && <p className="quiz-q__kicker">Who wrote this?</p>}
          {matchTeam && (
            <p className="quiz-q__kicker match-board__for" style={teamStyle(matchTeam)}>
              <TeamPhoto team={matchTeam} className="team-photo--inline" />🎯 {teamDisplayName(matchTeam)}'s turn{q.match!.turns > 1 ? ` (${q.match!.turn} of ${q.match!.turns})` : ""}
            </p>
          )}
          {q.odds ? (
            <p className="quiz-q__kicker">🎲 Setting the odds for {q.odds.gameName}</p>
          ) : (
            q.solo && !(q.imageId && !q.pausedClip) && <SoloKicker q={q} />
          )}
          <h1 className={`quiz-q__prompt${q.type === "whowrote" ? " quiz-q__prompt--fact" : ""}`}>{q.type === "whowrote" ? `“${q.prompt}”` : q.prompt}</h1>
          {q.match ? (
            <MatchBoard
              key={q.match.teamId}
              q={q}
              view={view}
              players={players}
              reveal={revealed ? qz.reveal! : null}
              locked={qz.phase === "closed" || qz.answeredIds.includes(q.match.teamId)}
            />
          ) : voting ? (
            revealed ? (
              q.type === "whowrote" ? (
                <Writer player={qz.reveal!.writerId ? players.get(qz.reveal!.writerId) : undefined} />
              ) : (
                qz.reveal!.odds ? (
                  <OddsBoard odds={qz.reveal!.odds} view={view} />
                ) : (
                  <VoteBars q={q} counts={qz.reveal!.counts ?? {}} winners={qz.reveal!.winners} players={players} teams={teamMap} />
                )
              )
            ) : (
              <>
                <VoteChoices q={q} players={players} teams={teamMap} />
                {q.odds && <p className="quiz-q__type-hint">Vote on your phone. No points: your votes set the odds.</p>}
                {!q.solo && !q.odds && (
                  <p className="quiz-q__type-hint">
                    {q.type === "whowrote" ? "Guess who wrote it on your phone. Their own team can't score." : "Vote on your phone. Teams that pick the most popular answer score."}
                  </p>
                )}
              </>
            )
          ) : mash ? (
            revealed ? (
              <div className="mash-reveal">
                {qz.reveal!.answerImageId && <img className="mash-reveal__photo" src={imageUrl(qz.reveal!.answerImageId, view.eventCode)} alt="The originals" />}
                <ul className="mash-reveal__who">
                  {[...qz.reveal!.pickNames, ...qz.reveal!.originals.filter((o) => !qz.reveal!.pickNames.includes(o.name)).map((o) => o.name)].map((n) => {
                    const original = qz.reveal!.originals.find((o) => o.name === n);
                    const p = view.players.find((x) => x.name.toLocaleLowerCase() === n.toLocaleLowerCase());
                    return (
                      <li key={n} className={`quiz-face${original ? " quiz-face--original" : ""}`}>
                        {original ? (
                          <img className="quiz-face__original" src={imageUrl(original.imageId, view.eventCode)} alt={n} />
                        ) : (
                          p && <Avatar player={p} className="quiz-face__photo" />
                        )}
                        <span className="quiz-face__name">{n}</span>
                      </li>
                    );
                  })}
                </ul>
                <p className="quiz-q__answer">
                  <span className="quiz-q__answer-label">In the mash</span>
                  {qz.reveal!.answer}
                </p>
              </div>
            ) : (
              <p className="quiz-q__type-hint">
                Tick the {mash.guests === 1 ? "person" : `${mash.guests} people`} in it on your phone
                {mash.celebrity ? " and type the celebrity" : ""}. A point for each one you get, plus a bonus for all of them.
              </p>
            )
          ) : q.clips ? (
            <ClipGrid key={q.id} q={q} code={view.eventCode} revealed={!!revealed} correctIndex={correctIndex ?? null} />
          ) : choices ? (
            <ol className={`quiz-options quiz-options--${q.options.length}${optionsLength(q.options)}`}>
              {q.options.map((o, i) => (
                <li key={i} className={`quiz-option${revealed ? (i === correctIndex ? " is-correct" : " is-dim") : ""}`}>
                  {q.type === "choice" && <span className="quiz-option__letter">{OPTION_LETTERS[i]}</span>}
                  <span className="quiz-option__text">{o}</span>
                </li>
              ))}
            </ol>
          ) : revealed ? (
            <p className="quiz-q__answer">
              <span className="quiz-q__answer-label">{q.type === "number" ? "The answer (closest wins)" : "The answer"}</span>
              {qz.reveal!.answer}
            </p>
          ) : (
            <p className="quiz-q__type-hint">{q.type === "number" ? "Closest number wins. Enter it on your phone." : "Type your answer on your phone."}</p>
          )}
        </div>
      </div>
      {/* Everyone answering on their own: one chip per team (faces light up as they answer), not one per person. */}
      {/* An open odds poll scores nothing, so once the odds are up the strip has nothing to say. */}
      {!q.match && qz.kind === "individual" && !(q.odds && revealed) && (
        <ul className="quiz-status quiz-status--teams">
          {view.teams.map((t) => {
            const members = t.memberIds.map((id) => players.get(id)).filter((p): p is PublicPlayer => !!p);
            const inCount = members.filter((p) => answered.has(p.id)).length;
            const pts = members.reduce((n, p) => n + (results.get(p.id)?.correct ? (results.get(p.id)?.points ?? 0) : 0), 0);
            const state = revealed ? (pts > 0 ? "right" : "wrong") : inCount === members.length && members.length ? "in" : "waiting";
            return (
              <li key={t.id} className={`quiz-chip quiz-chip--${state}`} style={teamStyle(t)}>
                <span className="quiz-chip__members">
                  {members.map((p) => {
                    const r = results.get(p.id);
                    const mark = revealed ? (r?.correct ? " is-right" : " is-out") : answered.has(p.id) ? "" : " is-out";
                    return <Avatar key={p.id} player={p} className={`quiz-chip__avatar${mark}`} />;
                  })}
                </span>
                <span className="quiz-chip__name">{teamDisplayName(t)}</span>
                <span className="quiz-chip__mark">{revealed ? (pts > 0 ? signed(pts) : "✗") : `${inCount}/${members.length}`}</span>
              </li>
            );
          })}
        </ul>
      )}
      {/* Who's who?: just the set while a team plays; the team's score shows at the reveal. */}
      {(!q.match || revealed) && qz.kind !== "individual" && <ul className={`quiz-status${answerers.length > 4 ? " quiz-status--compact" : ""}`}>
        {answerers.map((x) => {
          const r = results.get(x.id);
          const state = revealed ? (r?.correct ? "right" : "wrong") : answered.has(x.id) ? "in" : "waiting";
          return (
            <li key={x.id} className={`quiz-chip quiz-chip--${state}`} style={teamStyle(x.team)}>
              {x.player && <Avatar player={x.player} className="quiz-chip__avatar" />}
              {qz.kind === "team" && x.team.photo ? <TeamPhoto team={x.team} className="quiz-chip__photo" /> : x.members.length > 0 && (
                <span className="quiz-chip__members">
                  {x.members.map((p) => (
                    <Avatar key={p!.id} player={p!} className="quiz-chip__avatar" />
                  ))}
                </span>
              )}
              <span className="quiz-chip__name">{x.label}</span>
              {revealed && r?.value && <span className="quiz-chip__value">{r.value}</span>}
              {revealed && <span className="quiz-chip__mark">{r?.correct ? `${signed(r.points)}${r.fastest ? " ⚡" : ""}` : "✗"}</span>}
              {!revealed && answered.has(x.id) && <span className="quiz-chip__mark">✓</span>}
            </li>
          );
        })}
      </ul>}
    </section>
  );
}

/** Long answer options: smaller text (and one per row for really long ones), so four fit beside a picture. */
function optionsLength(options: string[]): string {
  const longest = Math.max(0, ...options.map((o) => o.length));
  if (longest > 60) return " quiz-options--longer";
  if (longest > 24) return " quiz-options--long";
  return "";
}

/** Secret facts can be long: the longer they are (and the more of them), the smaller the text, so they always fit on the TV. */
function textSize(items: { text?: string | null }[]): string {
  const longest = Math.max(0, ...items.map((i) => (i.text ?? "").length));
  const total = items.reduce((n, i) => n + (i.text ?? "").length, 0);
  if (longest > 200 || total > 520) return " match-board--text-xl";
  if (longest > 130 || total > 360) return " match-board--text-l";
  if (longest > 70 || total > 220) return " match-board--text-m";
  return "";
}

/** What teams can pick in a poll or "Who wrote this?", before the reveal. */
function VoteChoices({ q, players, teams }: { q: LiveQuestion; players: Map<string, PublicPlayer>; teams: Map<string, PublicTeam> }) {
  const list = q.choices ?? [];
  if (q.optionsKind === "players") {
    return (
      <ul className={`quiz-faces${list.length > 12 ? " quiz-faces--lots" : list.length > 8 ? " quiz-faces--many" : ""}`}>
        {list.map((c) => {
          const p = players.get(c.key);
          return (
            <li key={c.key} className="quiz-face">
              {p && <Avatar player={p} className="quiz-face__photo" />}
              <span className="quiz-face__name">{c.label}</span>
            </li>
          );
        })}
      </ul>
    );
  }
  return (
    <ol className={`quiz-options quiz-options--${Math.min(list.length, 6)}${list.length > 6 ? " quiz-options--many" : ""}`}>
      {list.map((c, i) => {
        const t = teams.get(c.key);
        return (
          <li key={c.key} className="quiz-option" style={t ? teamStyle(t) : undefined}>
            {q.optionsKind === "custom" && <span className="quiz-option__letter">{OPTION_LETTERS[i]}</span>}
            {t && <TeamPhoto team={t} className="team-photo--inline" />}
            <span className="quiz-option__text">{t ? teamDisplayName(t) : c.label}</span>
          </li>
        );
      })}
    </ol>
  );
}

/** How the teams voted, most popular first. */
function VoteBars({
  q,
  counts,
  winners,
  players,
  teams,
}: {
  q: LiveQuestion;
  counts: Record<string, number>;
  winners: string[];
  players: Map<string, PublicPlayer>;
  teams: Map<string, PublicTeam>;
}) {
  const max = Math.max(1, ...Object.values(counts));
  const all = (q.choices ?? []).filter((c) => counts[c.key]).sort((x, y) => counts[y.key] - counts[x.key]);
  if (!all.length) return <p className="poll-stage__empty">Nobody voted!</p>;
  // Lots of names with a vote or two: the top six (and every winner), then the rest in one line.
  const keep = Math.max(6, all.filter((c) => winners.includes(c.key)).length);
  const ranked = all.length > keep + 1 ? all.slice(0, keep) : all;
  const rest = all.slice(ranked.length);
  return (
    <ol className={`poll-bars quiz-q__bars${ranked.length > 4 ? " poll-bars--many" : ""}${ranked.some((c) => !teams.get(c.key) && c.label.length > 22) ? " poll-bars--long" : ""}`}>
      {ranked.map((c, i) => {
        const p = players.get(c.key);
        const t = teams.get(c.key);
        const win = winners.includes(c.key);
        return (
          <li
            key={c.key}
            className={`poll-bar${win ? " is-winner" : ""}`}
            style={{ "--w": `${(counts[c.key] / max) * 100}%`, animationDelay: `${(ranked.length - 1 - i) * 350}ms`, ...(t ? teamStyle(t) : {}) } as CSSProperties}
          >
            <span className="poll-bar__who">
              {p && <Avatar player={p} className="poll-bar__photo" />}
              {t && <TeamPhoto team={t} className="poll-bar__photo" />}
              <span className="poll-bar__name">{t ? teamDisplayName(t) : c.label}</span>
              {win && (
                <span className="poll-bar__crown" aria-label="Most popular">
                  👑
                </span>
              )}
            </span>
            <span className="poll-bar__track">
              <span className="poll-bar__fill" />
            </span>
            <span className="poll-bar__count">{counts[c.key]}</span>
          </li>
        );
      })}
      {rest.length > 0 && (
        <li className="poll-bars__rest" style={{ animationDelay: `${ranked.length * 350}ms` } as CSSProperties}>
          …and {rest.length} more with {new Set(rest.map((c) => counts[c.key])).size === 1 ? `${counts[rest[0].key]} ${counts[rest[0].key] === 1 ? "vote" : "votes"} each` : "fewer votes"}:{" "}
          {rest.map((c) => (teams.get(c.key) ? teamDisplayName(teams.get(c.key)!) : c.label)).join(", ")}
        </li>
      )}
    </ol>
  );
}

/** "Who's who?": the photos or facts, lettered, then who's who at the reveal. */
function MatchBoard({
  q,
  view,
  players,
  reveal,
  locked,
}: {
  q: LiveQuestion;
  view: StageView;
  players: Map<string, PublicPlayer>;
  reveal: NonNullable<StageView["quiz"]>["reveal"] | null;
  locked: boolean;
}) {
  const m = q.match!;
  const photos = m.items.some((i) => i.imageId);
  return (
    <div className={`match-board match-board--${photos ? "photos" : "text"} match-board--${m.items.length}${photos ? "" : textSize(m.items)}${reveal ? " match-board--revealed" : ""}`}>
      <ol className="match-board__items">
        {m.items.map((it, i) => {
          const who = reveal?.match?.[i];
          const pick = reveal?.matchPicks?.[i];
          const p = who ? players.get(who) : undefined;
          const right = !!who && pick === who;
          return (
            <li key={i} className={`match-item${reveal ? (right ? " is-right" : " is-wrong") : ""}`} style={{ animationDelay: `${i * 120}ms` }}>
              <span className="match-item__letter">{OPTION_LETTERS[i]}</span>
              {it.imageId ? <img className="match-item__photo" src={imageUrl(it.imageId, view.eventCode)} alt="" /> : <p className="match-item__text">{it.text}</p>}
              {reveal && (
                <span className="match-item__who">
                  {p && <Avatar player={p} className="match-item__avatar" />}
                  <strong>{p?.name ?? "?"}</strong>
                  <span className="match-item__mark">{right ? "✓" : pick ? `✗ said ${players.get(pick)?.name ?? "?"}` : "✗"}</span>
                </span>
              )}
            </li>
          );
        })}
      </ol>
      {/* Screen times: the team sorts out these people, so the room sees who they are. */}
      {!reveal && m.source === "screen" && (
        <p className="match-board__names">
          {m.names.map((n) => (
            <span key={n.key}>{n.label}</span>
          ))}
        </p>
      )}
      {!reveal && locked && (
        <p className="match-board__locked" role="status">
          🔒 Locked in. Revealed once every team has played.
        </p>
      )}
    </div>
  );
}

function Writer({ player }: { player: PublicPlayer | undefined }) {
  return (
    <div className="unmask__writer quiz-q__writer">
      {player ? <Avatar player={player} className="unmask__photo" /> : <span className="unmask__photo">?</span>}
      <p className="unmask__name">It was {player?.name ?? "a mystery"}!</p>
    </div>
  );
}

/**
 * Multiple choice with a clip for each option: all of them side by side,
 * muted, started together once they've loaded. With a pause time they freeze
 * there while teams answer, then play on to the end at the reveal.
 */
function ClipGrid({ q, code, revealed, correctIndex }: { q: LiveQuestion; code: string; revealed: boolean; correctIndex: number | null }) {
  const clips = q.clips!;
  const refs = useRef<(HTMLVideoElement | null)[]>([]);
  const pauseAt = clips.pauseAt;
  const revealedRef = useRef(revealed);
  revealedRef.current = revealed;
  // Fixed for this question: switching to a downloaded copy mid-play would restart a clip.
  const [srcs] = useState(() => clips.ids.map((id) => (id ? clipSrc(id, code) : "")));
  // Clips that have played to the end: only those dim at the reveal, so everyone watches the rest finish.
  const [ended, setEnded] = useState<boolean[]>([]);

  // Start them all together once loaded (or after 5 seconds, whatever's ready), then hold at the pause point.
  useEffect(() => {
    const vids = refs.current.filter((v): v is HTMLVideoElement => !!v);
    let cancelled = false;
    let frame = 0;
    const hold = () => {
      if (cancelled) return;
      if (pauseAt !== null && !revealedRef.current) {
        for (const v of vids) {
          if (!v.paused && v.currentTime >= pauseAt) {
            v.pause();
            v.currentTime = pauseAt;
          }
        }
      }
      frame = requestAnimationFrame(hold);
    };
    const ready = Promise.all(vids.map((v) => (v.readyState >= 3 ? Promise.resolve() : new Promise<void>((r) => v.addEventListener("canplay", () => r(), { once: true })))));
    void Promise.race([ready, new Promise((r) => setTimeout(r, 5000))]).then(() => {
      if (cancelled) return;
      for (const v of vids) {
        // Opened straight onto the reveal (the TV reloaded): carry on from the pause point.
        v.currentTime = revealedRef.current && pauseAt !== null ? pauseAt : 0;
        v.play().catch(() => {});
      }
      frame = requestAnimationFrame(hold);
    });
    return () => {
      cancelled = true;
      cancelAnimationFrame(frame);
    };
  }, [q.id, pauseAt]);

  // The reveal: everyone watches them play on to the end.
  useEffect(() => {
    if (!revealed) return;
    for (const v of refs.current) if (v && v.paused && !v.ended) v.play().catch(() => {});
  }, [revealed]);

  return (
    <ol className={`clip-grid clip-grid--${clips.ids.length}`}>
      {q.options.map((o, i) => (
        <li key={i} className={`clip-tile${revealed ? (i === correctIndex ? " is-correct" : ended[i] ? " is-dim" : "") : ""}`}>
          {clips.ids[i] ? (
            <video
              ref={(el) => {
                refs.current[i] = el;
              }}
              className="clip-tile__video"
              src={srcs[i]}
              muted
              playsInline
              preload="auto"
              loop={pauseAt === null && !revealed}
              onEnded={() => setEnded((e) => Object.assign([...e], { [i]: true }))}
            />
          ) : (
            <div className="clip-tile__video clip-tile__none" />
          )}
          <span className="clip-tile__label">
            <span className="quiz-option__letter">{OPTION_LETTERS[i]}</span> {o}
          </span>
        </li>
      ))}
    </ol>
  );
}

/**
 * "What happens next?": the question's clip plays full screen with sound and
 * freezes at its pause point, then sits beside the question while teams
 * answer. At the reveal it goes full screen again and plays on to the end.
 */
function PausedClip({ q, code, revealed }: { q: LiveQuestion; code: string; revealed: boolean }) {
  const clip = q.pausedClip!;
  const ref = useRef<HTMLVideoElement>(null);
  // Fixed for this question: switching to a downloaded copy mid-play would restart it.
  const [src] = useState(() => clipSrc(clip.id, code));
  const [full, setFull] = useState(true);
  const revealedRef = useRef(revealed);
  revealedRef.current = revealed;

  useEffect(() => {
    const v = ref.current;
    if (!v) return;
    let cancelled = false;
    let frame = 0;
    const hold = () => {
      if (cancelled) return;
      if (!revealedRef.current && !v.paused && v.currentTime >= clip.pauseAt) {
        v.pause();
        v.currentTime = clip.pauseAt;
        setFull(false);
      }
      frame = requestAnimationFrame(hold);
    };
    const play = () => v.play().catch(() => {
      // Sound not allowed (the stage wasn't started): play muted rather than not at all.
      v.muted = true;
      return v.play().catch(() => {});
    });
    let started = false;
    const go = () => {
      if (cancelled || started) return;
      started = true;
      // Opened straight onto the reveal (the TV reloaded): carry on from the pause point.
      v.currentTime = revealedRef.current ? clip.pauseAt : 0;
      void play();
      frame = requestAnimationFrame(hold);
    };
    if (v.readyState >= 3) go();
    else v.addEventListener("canplay", go, { once: true });
    const fallback = setTimeout(go, 3000);
    return () => {
      cancelled = true;
      clearTimeout(fallback);
      cancelAnimationFrame(frame);
      v.removeEventListener("canplay", go);
    };
  }, [clip.id, clip.pauseAt]);

  // The reveal: full screen again, and see what happened.
  useEffect(() => {
    const v = ref.current;
    if (!revealed || !v || v.ended) return;
    setFull(true);
    v.play().catch(() => {});
  }, [revealed]);

  return (
    <div className={`paused-clip${full ? " is-full" : ""}`}>
      <video ref={ref} className="paused-clip__video" src={src} playsInline preload="auto" onEnded={() => setFull(false)} />
    </div>
  );
}

function SoloKicker({ q }: { q: LiveQuestion }) {
  return (
    <p className="quiz-q__kicker">
      📱 Everyone on their own · {q.type === "poll" ? "score by voting with the majority" : "the team scores if either of you is closest"}
    </p>
  );
}

/** Section dividers this TV has already announced, so going back to one doesn't repeat it. */
const announcedSections = new Set<string>();

/** "Face… mash!": plays the divider's recorded announcement once, when it first comes up. */
function SectionVoice({ id, title }: { id: string; title: string }) {
  useEffect(() => {
    const key = sectionClipFor(title);
    if (!key || announcedSections.has(id)) return;
    announcedSections.add(id);
    void announceSection(key);
  }, [id, title]);
  return null;
}

/** What a question is worth, small and in the same place every time (next to the question number). */
function PointsPill({ q }: { q: LiveQuestion }) {
  if (q.type === "section") return null;
  const n = q.points;
  const pts = (x: number) => `+${x} ${x === 1 ? "pt" : "pts"}`;
  const text = q.odds
    ? "No points: sets the odds"
    : n <= 0
      ? null
      : q.type === "poll"
        ? `${pts(n)} each`
        : q.type === "facemash" && q.mash && q.mash.guests + (q.mash.celebrity ? 1 : 0) <= 4
          ? mashLadder(n, q.bonus ?? 0, q.mash.guests + (q.mash.celebrity ? 1 : 0))
          : q.type === "match" || q.type === "facemash"
          ? `${pts(n)} per right answer${q.bonus ? ` · +${q.bonus} for all` : ""}`
          : pts(n);
  if (!text) return null;
  return <span className="quiz-q__pts">{text}</span>;
}

/** An open odds poll: how the votes turn into odds. */
function OddsHow({ tiers }: { tiers: OddsTier[] }) {
  const open = tiers.findIndex((t) => t.places === null);
  const who = (t: OddsTier, i: number) => {
    if (t.places === null) return "everyone else";
    const top = open === -1 ? i < tiers.length - 1 : i < open;
    if (top) return i === 0 ? (t.places === 1 ? "most votes" : `top ${t.places} by votes`) : `the next ${t.places === 1 ? "one" : t.places}`;
    return i === tiers.length - 1 ? (t.places === 1 ? "fewest votes" : `bottom ${t.places} by votes`) : `the ${t.places === 1 ? "one" : t.places} above them`;
  };
  return (
    <div className="odds-how">
      <p className="odds-how__title">How the odds work</p>
      <ul className="odds-how__list">
        {tiers.map((t, i) => (
          <li key={i}>
            <span className="odds-how__name">{t.name}</span>
            <span className="odds-how__who">{who(t, i)}</span>
            <span className="odds-how__bonus">+{t.bonus} if they win</span>
          </li>
        ))}
      </ul>
      <p className="odds-how__note">Ties at the top are all favourites; ties at the bottom are all long shots. The House is in it too.</p>
    </div>
  );
}

/** Who's in the mash: what each number right is worth, e.g. "1 right +1 · 2 right +2 · all 3 +4". */
function mashLadder(per: number, bonus: number, total: number): string {
  if (total <= 1) return `+${per + bonus} ${per + bonus === 1 ? "pt" : "pts"}`;
  return Array.from({ length: total }, (_, i) => {
    const k = i + 1;
    return k === total ? `all ${k} +${k * per + bonus}` : `${k} right +${k * per}`;
  }).join(" · ");
}
