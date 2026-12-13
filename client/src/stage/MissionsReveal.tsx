// The finale's secret missions reveal. After the last leaderboard: "But
// wait…", then every team's mission one at a time, stamped Passed ✓ or
// Failed ✗, then the whole wall of them. Mission points only reach the
// leaderboard with the final results, which the host reveals next.

import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { teamDisplayName, type MissionRevealRow, type MissionStatus, type PublicTeam, type StageView } from "../../../shared/types";
import { audioOn, sfx } from "../audio";
import { Avatar, playerMap } from "../ui";

const BUT_WAIT_MS = 4500;
const STEP_MS = 5200;
/** When, within a guest's turn, the stamp lands (after a drumroll). */
const STAMP_AT_MS = 2600;

const passed = (s: MissionStatus) => s === "completed";

/** Reveals already played on this TV, so going back to the screen shows the wall straight away. */
const played = new Set<string>();

export function MissionsReveal({ view }: { view: StageView }) {
  const players = useMemo(() => playerMap(view.players), [view.players]);
  const teams = useMemo(() => new Map(view.teams.map((t) => [t.id, t])), [view.teams]);
  const rows = useMemo(() => (view.missionsReveal ?? []).filter((r) => teams.has(r.teamId)), [view.missionsReveal, teams]);
  const key = rows.map((r) => `${r.teamId}:${r.status}`).join("|");
  const [start] = useState(() => (played.has(key) ? null : Date.now()));
  const [now, setNow] = useState(Date.now());
  const total = BUT_WAIT_MS + rows.length * STEP_MS;
  const elapsed = start === null ? total : now - start;
  const done = elapsed >= total;

  useEffect(() => {
    if (start === null) return;
    played.add(key);
    const tick = setInterval(() => setNow(Date.now()), 200);
    const timers: ReturnType<typeof setTimeout>[] = [];
    const sound = (at: number, play: () => void) => timers.push(setTimeout(() => audioOn() && play(), at));
    sound(300, () => sfx.thud());
    rows.forEach((r, i) => {
      const at = BUT_WAIT_MS + i * STEP_MS;
      sound(at + 500, () => sfx.drumroll((STAMP_AT_MS - 600) / 1000));
      sound(at + STAMP_AT_MS, () => (passed(r.status) ? sfx.chime() : sfx.buzzer()));
    });
    sound(total, () => sfx.sparkle());
    return () => {
      clearInterval(tick);
      timers.forEach(clearTimeout);
    };
    // Once per showing.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!rows.length) return null;
  if (elapsed < BUT_WAIT_MS) {
    return (
      <section className="scene scene--centre missions-wait">
        <h1 className="missions-wait__title">But wait…</h1>
        <p className="missions-wait__sub">Which teams pulled off their secret mission?</p>
      </section>
    );
  }
  if (!done) {
    const i = Math.min(rows.length - 1, Math.floor((elapsed - BUT_WAIT_MS) / STEP_MS));
    const stamped = elapsed - BUT_WAIT_MS - i * STEP_MS >= STAMP_AT_MS;
    return <MissionCard key={rows[i].teamId} row={rows[i]} team={teams.get(rows[i].teamId)!} players={players} stamped={stamped} n={i + 1} of={rows.length} />;
  }
  return <MissionWall rows={rows} teams={teams} players={players} />;
}

function MissionCard({
  row,
  team,
  players,
  stamped,
  n,
  of,
}: {
  row: MissionRevealRow;
  team: PublicTeam;
  players: ReturnType<typeof playerMap>;
  stamped: boolean;
  n: number;
  of: number;
}) {
  const ok = passed(row.status);
  return (
    <section className="scene scene--centre mission-card">
      <p className="mission-card__count">
        Secret mission {n} of {of}
      </p>
      <div className="mission-card__photos">
        {team.memberIds.map((id) => {
          const p = players.get(id);
          return p ? <Avatar key={id} player={p} className="mission-card__photo" /> : null;
        })}
      </div>
      <h1 className="mission-card__name">{teamDisplayName(team)}</h1>
      <p className="mission-card__text">“{row.text}”</p>
      <p className={`mission-card__verdict${stamped ? " is-in" : ""} mission-card__verdict--${ok ? "pass" : "fail"}`} aria-live="polite">
        {stamped ? (ok ? "✓ Passed" : "✗ Failed") : "…"}
      </p>
    </section>
  );
}

function MissionWall({ rows, teams, players }: { rows: MissionRevealRow[]; teams: Map<string, PublicTeam>; players: ReturnType<typeof playerMap> }) {
  const count = rows.filter((r) => passed(r.status)).length;
  const cols = rows.length <= 4 ? 2 : rows.length <= 9 ? 3 : 4;
  return (
    <section className={`scene missions-reveal${rows.length > 9 ? " is-dense" : ""}`}>
      <header className="missions-reveal__head">
        <p className="missions-reveal__kicker">Declassified</p>
        <h1 className="missions-reveal__title">
          The secret missions · {count} of {rows.length} passed
        </h1>
      </header>
      <ul className="missions-reveal__grid" style={{ "--cols": cols } as CSSProperties}>
        {rows.map((r) => {
          const team = teams.get(r.teamId)!;
          const ok = passed(r.status);
          return (
            <li key={r.teamId} className={`dossier dossier--${ok ? "completed" : "noticed"} is-static`}>
              <span className="dossier__photos">
                {team.memberIds.map((id) => {
                  const p = players.get(id);
                  return p ? <Avatar key={id} player={p} className="dossier__photo" /> : null;
                })}
              </span>
              <span className="dossier__name">{teamDisplayName(team)}</span>
              <p className="dossier__text">{r.text}</p>
              <span className="dossier__stamp">{ok ? "✓ Passed" : "✗ Failed"}</span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
