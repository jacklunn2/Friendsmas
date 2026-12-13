// The finale's secret missions reveal, stepped by the host: "But wait…", then
// each team's mission in turn. The host decides it live (passed +5, or
// failed) and the stamp lands; then the next team; then the wall of them all.
// Mission points only reach the leaderboard with the final results.

import { useEffect, useMemo, type CSSProperties } from "react";
import { MISSION_POINTS, teamDisplayName, type MissionRevealRow, type MissionStatus, type PublicTeam, type StageView } from "../../../shared/types";
import { audioOn, sfx } from "../audio";
import { Avatar, playerMap, TeamPhoto } from "../ui";

const passed = (s: MissionStatus) => s === "completed";

/** Sounds already played on this TV, so going back to the screen doesn't replay them. */
const played = new Set<string>();
function once(key: string, play: () => void) {
  if (played.has(key)) return;
  played.add(key);
  if (audioOn()) play();
}

export function MissionsReveal({ view }: { view: StageView }) {
  const players = useMemo(() => playerMap(view.players), [view.players]);
  const teams = useMemo(() => new Map(view.teams.map((t) => [t.id, t])), [view.teams]);
  const rows = useMemo(() => (view.missionsReveal ?? []).filter((r) => teams.has(r.teamId)), [view.missionsReveal, teams]);
  const step = view.missionsStep ?? -1;
  const row = step >= 0 && step < rows.length ? rows[step] : null;

  // A sound for each step: a thud for "But wait…", a drumroll as a mission comes up, the verdict as it's stamped.
  useEffect(() => {
    if (step < 0) once("but-wait", () => sfx.thud());
    else if (row && !row.stamped) once(`card:${row.teamId}`, () => sfx.drumroll(3));
    else if (row?.stamped) once(`stamp:${row.teamId}:${row.status}`, () => (passed(row.status) ? sfx.chime() : sfx.buzzer()));
    else if (step >= rows.length && rows.length) once("wall", () => sfx.sparkle());
  }, [step, row, rows.length]);

  if (!rows.length) return null;
  if (step < 0) {
    return (
      <section className="scene scene--centre missions-wait">
        <h1 className="missions-wait__title">But wait…</h1>
        <p className="missions-wait__sub">Which teams pulled off their secret mission?</p>
      </section>
    );
  }
  if (row) return <MissionCard key={row.teamId} row={row} team={teams.get(row.teamId)!} players={players} stamped={row.stamped} n={step + 1} of={rows.length} />;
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
      {team.photo ? (
        <TeamPhoto team={team} className="mission-card__team-photo" />
      ) : (
      <div className="mission-card__photos">
          {team.memberIds.map((id) => {
            const p = players.get(id);
            return p ? <Avatar key={id} player={p} className="mission-card__photo" /> : null;
          })}
        </div>
      )}
      <h1 className="mission-card__name">{teamDisplayName(team)}</h1>
      <p className="mission-card__text">“{row.text}”</p>
      <p className={`mission-card__verdict${stamped ? " is-in" : ""} mission-card__verdict--${ok ? "pass" : "fail"}`} aria-live="polite">
        {stamped ? (ok ? `✓ Passed · +${MISSION_POINTS}` : "✗ Failed") : "…"}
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
              {team.photo ? <TeamPhoto team={team} className="dossier__photo" /> : <span className="dossier__photos">
                {team.memberIds.map((id) => {
                  const p = players.get(id);
                  return p ? <Avatar key={id} player={p} className="dossier__photo" /> : null;
                })}
              </span>}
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
