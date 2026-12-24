// The TV's scoring screens: an activity's intro and timer, its results, the
// leaderboard (revealed from last place up) and the final results.

import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import {
  HOUSE_ID,
  imageUrl,
  ordinal,
  placeLabel,
  signed,
  teamDisplayName,
  type OddsBoardView,
  type OddsTier,
  type OddsVoteView,
  type PublicPlayer,
  type PublicTeam,
  type StageView,
  type StandingsRow,
} from "../../../shared/types";
import { audioOn, sfx } from "../audio";
import { useTicker } from "../net";
import { rowDelays, WINNER_DELAY_MS } from "../timing";
import { Avatar, formatClock, playerMap, TeamPhoto, teamStyle } from "../ui";
import { HouseCall } from "./HouseCall";
import { eventName } from "../event";

/** Reveals already shown on this TV, so switching screens doesn't replay them. */
const seenReveals = new Set<string>();

function prefersReducedMotion() {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

// ---------------------------------------------------------------------------
// Activity intro

export function ActivityIntro({ view, serverNow }: { view: StageView; serverNow: () => number }) {
  const a = view.activities.find((x) => x.id === view.stage.activityId);
  const timer = view.stage.timer;
  const running = !!timer?.endsAt;
  const now = useTicker(200, running);
  const left = timer ? (timer.endsAt ? timer.endsAt - serverNow() : (timer.remainingMs ?? timer.durationMs)) : 0;
  const done = !!timer && left <= 0;

  // Pips for the last ten seconds, then the buzzer.
  const lastSecond = useRef<number | null>(null);
  useEffect(() => {
    if (!running || !audioOn()) return;
    const sec = Math.ceil(left / 1000);
    if (sec === lastSecond.current) return;
    lastSecond.current = sec;
    if (sec <= 0) sfx.closed();
    else if (sec <= 10) sfx.pip();
  }, [now, running, left]);

  if (!a) return null;
  const odds = view.odds?.activityId === a.id ? view.odds : null;
  const vote = view.oddsVote?.gameId === a.id ? view.oddsVote : null;
  const text = (
      <div className="activity-intro__text">
        <p className="activity-intro__kind">{a.kind === "team" ? "Team challenge" : "Every player for their team"}</p>
        <h1 className="activity-intro__name">{a.name}</h1>
        {!running && <HouseCall view={view} activityId={a.id} />}
        {!timer && <p className="activity-intro__hint">📱 Instructions are on your phones</p>}
        {timer && (
          <p className={`activity-intro__timer${done ? " is-done" : left <= 10_000 && running ? " is-low" : ""}`} aria-live="off">
            {done ? "Time's up!" : formatClock(left)}
          </p>
        )}
        {timer && <p className="activity-intro__hint">📱 Instructions are on your phones</p>}
      </div>
  );
  const photo = a.imageId && <img className="activity-intro__photo" src={imageUrl(a.imageId, view.eventCode)} alt="" />;
  if (a.housePlays && a.house) {
    // A Beat the House game: how the points work (and the odds, once set) on the left; the photo and the game on the right.
    return (
      <section className={`scene activity-intro activity-intro--odds ${odds || vote?.phase === "open" ? "activity-intro--has-odds" : "activity-intro--no-odds"}`}>
        <div className="odds-board">
          <HousePoints teamPoints={a.house.teamPoints} housePoints={a.house.housePoints} odds={!!odds || vote?.phase === "open"} voting={vote?.phase === "open"} />
          {vote?.phase === "open" && <OddsVotePanel vote={vote} />}
          {odds && <OddsBoard odds={odds} view={view} />}
        </div>
        <div className="activity-intro__side">
          {photo}
          {text}
        </div>
      </section>
    );
  }
  return (
    <section className={`scene activity-intro${a.imageId ? " activity-intro--photo" : ""}`}>
      {photo}
      {text}
    </section>
  );
}

/** How a Beat the House game scores, under its name on the TV. The odds line only once there's an odds board. */
function HousePoints({ teamPoints, housePoints, odds, voting = false }: { teamPoints: number; housePoints: number; odds: boolean; voting?: boolean }) {
  return (
    <div className="house-points">
      <p className="house-points__title">How the points work</p>
      <ul className="house-points__list">
        <li>
          <span className="house-points__pts">+{teamPoints}</span>
          <span>for every team that beats the House</span>
        </li>
        <li>
          <span className="house-points__pts">+{housePoints}</span>
          <span>to the House if nobody beats it</span>
        </li>
        {odds && (
          <li>
            <span className="house-points__pts">🎲</span>
            <span>{voting ? "Win it and collect your odds bonus, set by the vote below (the House included)" : "Win it and collect your odds bonus below (the House included)"}</span>
          </li>
        )}
      </ul>
    </div>
  );
}

/** The odds for this game, set (secretly) by an earlier poll: each tier with its bonus and who's in it. */
export function OddsBoard({ odds, view }: { odds: OddsBoardView; view: StageView }) {
  const teams = new Map(view.teams.map((t) => [t.id, t]));
  return (
    <div className="odds-board__odds">
      <p className="odds-board__kicker">{odds.open ? "Your votes set the odds 🎲" : "Remember that poll? 🎲"}</p>
      <h2 className="odds-board__title">The odds</h2>
      <ol className="odds-board__tiers">
        {odds.tiers.map((tier, i) => (
          <li key={tier.name} className="odds-tier" style={{ animationDelay: `${300 + i * 350}ms` } as CSSProperties}>
            <div className="odds-tier__head">
              <span className="odds-tier__name">{tier.name}</span>
              <span className="odds-tier__bonus">+{tier.bonus} if they win</span>
            </div>
            <div className="odds-tier__who">
              {tier.entrants.length === 0 && <span className="odds-tier__none">Nobody</span>}
              {tier.entrants.map((id) => {
                const t = teams.get(id);
                if (id === HOUSE_ID || !t)
                  return (
                    <span key={id} className="odds-chip odds-chip--house">
                      🏠 The House
                    </span>
                  );
                return (
                  <span key={id} className="odds-chip" style={teamStyle(t)}>
                    <TeamPhoto team={t} className="team-photo--inline" />
                    {teamDisplayName(t)}
                  </span>
                );
              })}
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}


// ---------------------------------------------------------------------------
// Activity results

export function ActivityResults({ view }: { view: StageView }) {
  const players = useMemo(() => playerMap(view.players), [view.players]);
  const teams = useMemo(() => new Map(view.teams.map((t) => [t.id, t])), [view.teams]);
  const res = view.results;
  const a = view.activities.find((x) => x.id === res?.activityId);
  const key = `results:${res?.activityId}:${res?.rows.map((r) => r.points).join(",")}`;
  const animate = useFirstShowing(key);
  if (!res || !a) return null;
  const delays = rowDelays(res.rows.length, false).map((d) => d * 0.6);
  const houseAt = res.house === null ? -1 : (() => {
    const i = res.rows.findIndex((r) => r.points <= res.house!);
    return i === -1 ? res.rows.length : i;
  })();
  const houseRow = res.house !== null && (
    <li
      key="house"
      className={`board-row board-row--house${animate ? " is-animated" : ""}`}
      style={{ animationDelay: `${a.housePlays ? (delays[Math.min(houseAt, delays.length - 1)] ?? 0) : (delays[0] ?? 0) + 600}ms` } as CSSProperties}
    >
      <span className="board-row__place">{a.housePlays ? ordinal(houseAt + 1) : "🏠"}</span>
      <span className="board-row__team">
        <span className="board-row__name">{a.housePlays ? "🏠 The House" : "The House"}</span>
        {!a.housePlays && <span className="board-row__house-note">{a.house ? "nobody beat it" : "matches the lowest team"}</span>}
      </span>
      <span className="board-row__earners" />
      <span className="board-row__points">{signed(res.house)}</span>
    </li>
  );

  return (
    <section className="scene board">
      <header className="board__head">
        <p className="board__kicker">Results</p>
        <h1 className="board__title">{a.name}</h1>
      </header>
      <ol className={boardRows(res.rows.length + (res.house !== null ? 1 : 0))}>
        {res.rows.map((r, i) => {
          const team = teams.get(r.teamId);
          if (!team) return null;
          // Beat the House rounds: the House played too, so it takes its place among the teams (it wins ties).
          const houseHere = a.housePlays && res.house !== null && i === houseAt;
          return [
            houseHere ? houseRow : null,
            (
            <li key={r.teamId} className={`board-row${animate ? " is-animated" : ""}`} style={rowStyle(team, delays[i])}>
              <span className="board-row__place">{r.points > 0 ? ordinal(r.rank + (a.housePlays && res.house !== null && r.points <= res.house ? 1 : 0)) : "–"}</span>
              <TeamName team={team} players={players} />
              <span className="board-row__earners">
                {a.kind === "individual" &&
                  r.earners.map((e) => {
                    const p = players.get(e.playerId);
                    return p ? (
                      <span key={e.playerId} className="earner-badge">
                        <Avatar player={p} /> {signed(e.points)}
                      </span>
                    ) : null;
                  })}
              </span>
              <span className="board-row__points">{signed(r.points)}</span>
            </li>
            ),
          ];
        })}
        {a.housePlays && res.house !== null && houseAt >= res.rows.length && houseRow}
        {res.house !== null && !a.housePlays && houseRow}
      </ol>
    </section>
  );
}

// ---------------------------------------------------------------------------
// The leaderboard

export function Standings({ view }: { view: StageView }) {
  const final = !!view.standings?.final && view.stage.screen === "final";
  return final ? <FinalBoard view={view} /> : <StandingsBoard view={view} />;
}

/** The list of places: compact once there are six or more (six teams and the House fit on screen). */
function boardRows(n: number): string {
  return `board__rows${n >= 6 ? " board__rows--many" : ""}`;
}

/** Final steps already played on this TV (seq:hidden), so a reload doesn't replay them. */
const seenFinal = new Set<string>();

/**
 * The final results, revealed by the host one place at a time from the
 * bottom: the places still to come are "?" rows, each press brings in the next
 * team up, and the last one (the winners) gets the fanfare and confetti.
 */
function FinalBoard({ view }: { view: StageView }) {
  const players = useMemo(() => playerMap(view.players), [view.players]);
  const teams = useMemo(() => new Map(view.teams.map((t) => [t.id, t])), [view.teams]);
  const st = view.standings!;
  const rows = st.rows;
  const hidden = st.hiddenAbove;
  const house = st.house;
  const hosts = view.players.filter((p) => p.house);
  const houseAt = house ? (() => {
    const i = rows.findIndex((r) => r.points <= house.points);
    return i === -1 ? rows.length : i;
  })() : -1;
  // Is this step new to this TV? Then the row that just came in animates, with a sound.
  const key = `${st.seq}:${hidden}`;
  const step = useRef<{ key: string; fresh: boolean } | null>(null);
  if (step.current?.key !== key) {
    step.current = { key, fresh: !seenFinal.has(key) && !prefersReducedMotion() };
    seenFinal.add(key);
  }
  const fresh = step.current.fresh;
  const done = hidden === 0;
  const [showWinner, setShowWinner] = useState(done && !fresh);
  useEffect(() => {
    if (!fresh) {
      if (done) setShowWinner(true);
      return;
    }
    if (!done) {
      if (audioOn()) sfx.thud();
      return;
    }
    if (audioOn()) sfx.finale();
    const timer = setTimeout(() => setShowWinner(true), WINNER_DELAY_MS);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const entries: ("house" | StandingsRow)[] = [];
  rows.forEach((r, i) => {
    if (i === houseAt) entries.push("house");
    entries.push(r);
  });
  if (house && houseAt === rows.length) entries.push("house");
  const winners = rows.filter((r) => r.rank === 1);
  const houseWins = done && house?.rank === 1;

  return (
    <section className="scene board board--final">
      <header className="board__head">
        <p className="board__kicker">{eventName()}</p>
        <h1 className="board__title">Final results</h1>
        {rows.some((r) => r.missionPoints != null) && <p className="board__sub">With the secret mission points added</p>}
      </header>
      <ol className={boardRows(hidden + entries.length)}>
        {Array.from({ length: hidden }, (_, i) => (
          <li key={`hidden-${i}`} className="board-row board-row--mystery">
            <span className="board-row__place">{ordinal(i + 1)}</span>
            <span className="board-row__team">
              <span className="board-row__name">?</span>
            </span>
            <span className="board-row__move" />
            <span className="board-row__points">?</span>
          </li>
        ))}
        {entries.map((e, i) => {
          const newest = fresh && i === 0;
          if (e === "house") return <HouseLine key="house" house={house!} hosts={hosts} delay={0} animate={newest} />;
          const team = teams.get(e.teamId);
          if (!team) return null;
          return <StandingsLine key={e.teamId} row={e} team={team} players={players} delay={0} animate={newest} leader={done && i === 0} />;
        })}
      </ol>
      {showWinner && (houseWins ? <HouseWins hosts={hosts} /> : <Winners rows={winners} teams={teams} players={players} />)}
    </section>
  );
}

function StandingsBoard({ view }: { view: StageView }) {
  const players = useMemo(() => playerMap(view.players), [view.players]);
  const teams = useMemo(() => new Map(view.teams.map((t) => [t.id, t])), [view.teams]);
  const st = view.standings;
  const final = !!st?.final && view.stage.screen === "final";
  const animate = useFirstShowing(`standings:${st?.seq}:${final}`);
  const rows = st?.rows ?? [];
  const delays = useMemo(() => (animate ? rowDelays(rows.length, final) : rows.map(() => 0)), [animate, rows.length, final]);
  const winners = rows.filter((r) => r.rank === 1);
  const house = st?.house ?? null;
  const houseWins = house?.rank === 1;
  const hosts = view.players.filter((p) => p.house);
  // Where the House goes: above every team it has at least matched (it wins ties).
  const houseAt = house ? (() => {
    const i = rows.findIndex((r) => r.points <= house.points);
    return i === -1 ? rows.length : i;
  })() : -1;
  // A House in the lead is revealed last, after the top team.
  const houseDelay = !animate ? 0 : houseAt >= rows.length ? Math.max(0, (delays[rows.length - 1] ?? 0) - 700) : houseAt === 0 ? delays[0] + 1400 : delays[houseAt] + 450;
  const [showWinner, setShowWinner] = useState(!animate && final);

  // Sound and the winner moment, timed to the rows.
  useEffect(() => {
    if (!animate || !rows.length) return;
    const timers: ReturnType<typeof setTimeout>[] = [];
    const leaderAt = houseWins ? houseDelay : delays[0];
    rows.forEach((_, i) => {
      if (i === 0) return;
      timers.push(setTimeout(() => audioOn() && sfx.thud(), delays[i]));
    });
    // Dramatic music under the reveal, resolving as the leader appears.
    if (rows.length > 1 && audioOn()) sfx.bed(leaderAt);
    timers.push(setTimeout(() => audioOn() && (final ? sfx.finale() : sfx.victory()), leaderAt));
    if (final) timers.push(setTimeout(() => setShowWinner(true), leaderAt + WINNER_DELAY_MS));
    return () => timers.forEach(clearTimeout);
    // Runs once per reveal.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [animate, st?.seq]);

  if (!st) return null;

  return (
    <section className={`scene board${final ? " board--final" : ""}`}>
      <header className="board__head">
        <p className="board__kicker">{final ? `${eventName()}` : view.blackout ? "Frozen until the finale" : "Standings"}</p>
        <h1 className="board__title">{final ? "Final results" : "The leaderboard"}</h1>
        {final && rows.some((r) => r.missionPoints != null) && <p className="board__sub">With the secret mission points added</p>}
      </header>
      <ol className={boardRows(rows.length + (st?.house ? 1 : 0))}>
        {rows.map((r, i) => {
          const team = teams.get(r.teamId);
          if (!team) return null;
          const line = <StandingsLine key={r.teamId} row={r} team={team} players={players} delay={delays[i]} animate={animate} leader={i === 0} />;
          // The House takes its place among the teams.
          return houseAt === i ? [<HouseLine key="house" house={st.house!} hosts={hosts} delay={houseDelay} animate={animate} />, line] : line;
        })}
        {st.house && houseAt === rows.length && <HouseLine key="house" house={st.house} hosts={hosts} delay={houseDelay} animate={animate} />}
      </ol>
      {final && showWinner && (houseWins ? <HouseWins hosts={hosts} /> : <Winners rows={winners} teams={teams} players={players} />)}
    </section>
  );
}

function StandingsLine({
  row,
  team,
  players,
  delay,
  animate,
  leader,
}: {
  row: StandingsRow;
  team: PublicTeam;
  players: Map<string, PublicPlayer>;
  delay: number;
  animate: boolean;
  leader: boolean;
}) {
  const from = animate ? (row.prevPoints ?? 0) : row.points;
  const points = useCountUp(from, row.points, delay + 250, 900);
  const gained = row.prevPoints === null ? null : row.points - row.prevPoints;
  const moved = row.prevRank === null ? 0 : row.prevRank - row.rank;
  return (
    <li className={`board-row${animate ? " is-animated" : ""}${leader && row.rank === 1 ? " board-row--leader" : ""}`} style={rowStyle(team, delay)}>
      <span className="board-row__place">{placeLabel(row)}</span>
      <TeamName team={team} players={players} />
      <span className="board-row__move">
        {row.missionPoints != null ? (
          <span className={`board-row__missions${row.missionPoints ? "" : " is-none"}`}>🕵️ {row.missionPoints ? `+${row.missionPoints} missions` : "no missions"}</span>
        ) : (
          gained !== null && gained !== 0 && <span className="board-row__gained">{signed(gained)}</span>
        )}
        {moved !== 0 && (
          <span className={`board-row__arrow ${moved > 0 ? "is-up" : "is-down"}`} aria-label={moved > 0 ? `Up ${moved}` : `Down ${-moved}`}>
            {moved > 0 ? "▲" : "▼"} {Math.abs(moved)}
          </span>
        )}
      </span>
      <span className="board-row__points">{points}</span>
    </li>
  );
}

function HouseLine({
  house,
  hosts,
  delay,
  animate,
}: {
  house: NonNullable<NonNullable<StageView["standings"]>["house"]>;
  hosts: PublicPlayer[];
  delay: number;
  animate: boolean;
}) {
  const points = useCountUp(animate ? (house.prevPoints ?? 0) : house.points, house.points, delay + 250, 900);
  const gained = house.prevPoints === null ? null : house.points - house.prevPoints;
  const moved = house.prevRank === null ? 0 : house.prevRank - house.rank;
  return (
    <li className={`board-row board-row--house${house.rank === 1 ? " board-row--leader" : ""}${animate ? " is-animated" : ""}`} style={{ animationDelay: `${delay}ms` } as CSSProperties}>
      <span className="board-row__place">{ordinal(house.rank)}</span>
      <span className="board-row__team">
        <span className="board-row__name">🏠 The House</span>
        <span className="board-row__members">
          {hosts.map((p) => (
            <Avatar key={p.id} player={p} className="board-row__avatar" />
          ))}
        </span>
      </span>
      <span className="board-row__move">
        {gained !== null && gained !== 0 && <span className="board-row__gained">{signed(gained)}</span>}
        {moved !== 0 && (
          <span className={`board-row__arrow ${moved > 0 ? "is-up" : "is-down"}`} aria-label={moved > 0 ? `Up ${moved}` : `Down ${-moved}`}>
            {moved > 0 ? "▲" : "▼"} {Math.abs(moved)}
          </span>
        )}
      </span>
      <span className="board-row__points">{points}</span>
    </li>
  );
}

function TeamName({ team, players }: { team: PublicTeam; players: Map<string, PublicPlayer> }) {
  return (
    <span className="board-row__team">
      <TeamPhoto team={team} className="board-row__photo" />
      <span className="board-row__name">{teamDisplayName(team)}</span>
      <span className="board-row__members">
        {team.memberIds.map((id) => {
          const p = players.get(id);
          return p ? <Avatar key={id} player={p} className="board-row__avatar" /> : null;
        })}
      </span>
    </span>
  );
}

function Winners({ rows, teams, players }: { rows: StandingsRow[]; teams: Map<string, PublicTeam>; players: Map<string, PublicPlayer> }) {
  const winners = rows.map((r) => teams.get(r.teamId)).filter((t): t is PublicTeam => !!t);
  const tie = winners.length > 1;
  return (
    <div className="winner" role="status">
      <Confetti colours={winners.map((t) => t.colour)} />
      <div className="winner__card">
        <p className="winner__kicker">{tie ? "It's a tie for first!" : `The winners of ${eventName()}`}</p>
        {winners.map((t) => (
          <div key={t.id} className="winner__team" style={teamStyle(t)}>
            <TeamPhoto team={t} className="winner__team-photo" />
            <div className="winner__photos">
              {t.memberIds.map((id) => {
                const p = players.get(id);
                return p ? <Avatar key={id} player={p} className="winner__photo" /> : null;
              })}
            </div>
            <h2 className="winner__name">
              {teamDisplayName(t)}
            </h2>
            <p className="winner__members">{t.memberIds.map((id) => players.get(id)?.name).filter(Boolean).join(" & ")}</p>
          </div>
        ))}
        {tie && <p className="winner__hint">Time for a sudden-death tie-breaker.</p>}
      </div>
    </div>
  );
}

function HouseWins({ hosts }: { hosts: PublicPlayer[] }) {
  return (
    <div className="winner winner--house" role="status">
      <div className="winner__card">
        <p className="winner__kicker">The winner of {eventName()} is…</p>
        <div className="winner__team">
          {hosts.length ? (
            <div className="winner__photos">
              {hosts.map((p) => (
                <Avatar key={p.id} player={p} className="winner__photo" />
              ))}
            </div>
          ) : (
            <div className="winner__house-mark" aria-hidden>
              🏠
            </div>
          )}
          <h2 className="winner__name">The House</h2>
          {hosts.length > 0 && <p className="winner__members">{hosts.map((p) => p.name).join(" & ")}</p>}
          <p className="winner__members">The House always wins. Better luck next Christmas.</p>
        </div>
      </div>
    </div>
  );
}

function Confetti({ colours }: { colours: string[] }) {
  const pieces = useMemo(() => {
    const palette = [...colours, "#f2b544", "#eef4f1", "#e2445c", "#5fd6a0"];
    return Array.from({ length: prefersReducedMotion() ? 0 : 140 }, (_, i) => ({
      id: i,
      left: Math.random() * 100,
      delay: Math.random() * 2.5,
      duration: 3.2 + Math.random() * 2.6,
      colour: palette[i % palette.length],
      size: 0.5 + Math.random() * 0.7,
      drift: (Math.random() - 0.5) * 18,
      round: Math.random() < 0.3,
    }));
  }, [colours]);
  return (
    <div className="confetti" aria-hidden>
      {pieces.map((p) => (
        <span
          key={p.id}
          className={`confetti__piece${p.round ? " is-round" : ""}`}
          style={
            {
              left: `${p.left}%`,
              background: p.colour,
              animationDelay: `${p.delay}s`,
              animationDuration: `${p.duration}s`,
              "--size": `${p.size}vw`,
              "--drift": `${p.drift}vw`,
            } as CSSProperties
          }
        />
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Helpers

function rowStyle(team: PublicTeam, delay: number): CSSProperties {
  return { ...teamStyle(team), animationDelay: `${delay}ms` } as CSSProperties;
}

/** True only the first time this TV shows a given reveal. */
function useFirstShowing(key: string): boolean {
  const [first] = useState(() => {
    if (prefersReducedMotion()) return false;
    const isNew = !seenReveals.has(key);
    seenReveals.add(key);
    return isNew;
  });
  return first;
}

/** Counts from `from` to `to`, starting after `delay`. */
function useCountUp(from: number, to: number, delay: number, duration: number): number {
  const [value, setValue] = useState(from);
  useEffect(() => {
    if (from === to) {
      setValue(to);
      return;
    }
    let raf = 0;
    const start = performance.now() + delay;
    const frame = (now: number) => {
      const t = Math.min(1, Math.max(0, (now - start) / duration));
      setValue(Math.round(from + (to - from) * (1 - Math.pow(1 - t, 3))));
      if (t < 1) raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [from, to, delay, duration]);
  return value;
}

/** An open odds poll: how the votes turn into odds. */
export function OddsHow({ tiers }: { tiers: OddsTier[] }) {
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

/** The odds vote, while it's open on the game's screen: how the odds work, and how many have voted. */
function OddsVotePanel({ vote }: { vote: OddsVoteView }) {
  useTicker(500, !!vote.endsAt);
  const left = vote.endsAt ? Math.max(0, vote.endsAt - Date.now()) : null;
  return (
    <div className="odds-vote">
      <p className="odds-board__kicker">📱 Vote on your phone</p>
      <h2 className="odds-vote__title">Who's going to win?</h2>
      <OddsHow tiers={vote.tiers} />
      <p className="odds-vote__count">
        {vote.voted} of {vote.voters} voted{left !== null ? <span className={`odds-vote__clock${left <= 5000 ? " is-low" : ""}`}>{formatClock(left)}</span> : null}
      </p>
    </div>
  );
}
