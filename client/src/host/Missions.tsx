// Control room: secret missions (Block 4), one per team. The host writes the
// list, hands missions out once the teams are drawn, sees which teammates have
// opened theirs, and marks each one Completed (+5, off the leaderboard until
// the finale) or Noticed (fails it, voiding any +5).

import { useState, type FormEvent } from "react";
import { MAX_MISSIONS, MISSION_MAX, MISSION_POINTS, teamDisplayName, type HostView, type MissionStatus } from "../../../shared/types";
import { Avatar } from "../ui";
import type { Run } from "./Scoring";
import { eventName } from "../event";

const STATUS_LABEL: Record<MissionStatus, string> = { active: "In progress", completed: `Completed (+${MISSION_POINTS})`, noticed: "Noticed" };

export function MissionsPanel({ view, run }: { view: HostView; run: Run }) {
  const m = view.missions;
  const players = new Map(view.roster.map((p) => [p.id, p]));
  const byTeam = new Map(m.assignments.map((a) => [a.teamId, a]));
  const drawn = view.draw.phase === "complete";
  const without = drawn ? view.teams.filter((t) => !byTeam.has(t.id)) : [];
  const held = new Set(m.assignments.map((a) => a.missionId));
  const free = m.list.filter((x) => !held.has(x.id));
  const [showText, setShowText] = useState(false);
  const teamCount = drawn ? view.teams.length : null;

  const members = (teamId: string) => view.teams.find((t) => t.id === teamId)?.memberIds.map((id) => players.get(id)).filter((p): p is NonNullable<typeof p> => !!p) ?? [];

  return (
    <section className="panel" aria-labelledby="missions-h">
      <header className="panel__head">
        <h2 id="missions-h" className="panel__title">
          Secret missions
        </h2>
        <span className="panel__meta">
          {m.assignments.length} handed out · {free.length} unused
        </span>
      </header>
      <p className="host__muted">
        One mission per team, so the two of them can work together. Write your missions below; once the teams are drawn, each team gets a
        different one at random, and it pops up on both their phones. Completed adds +{MISSION_POINTS} to the team, kept off the leaderboard
        until the finale ("But wait…"). Noticed fails the mission and voids the +{MISSION_POINTS}.
      </p>
      <NotifyStatus view={view} />

      <MissionList view={view} run={run} />

      <h3 className="callout__title">Send them out at random</h3>
      <div className="row">
        <label className="switch">
          <input type="checkbox" checked={m.autoOnJoin} onChange={(e) => run("missions.auto", { on: e.target.checked })} />
          <span>Hand them out as soon as the teams are drawn</span>
        </label>
        <button
          className="btn btn--small btn--primary"
          disabled={!without.length}
          title={drawn ? undefined : "Missions go out once the teams are drawn"}
          onClick={async () => {
            const r = await run<{ given: number; short: number }>("missions.handOut", {});
            if (r && typeof r === "object" && r.short) alert(`Handed out ${r.given}. ${r.short} teams still need a mission: add more to the list.`);
          }}
        >
          Send to every team{without.length ? ` (${without.length} waiting)` : ""}
        </button>
      </div>
      {!drawn && <p className="host__muted">Missions go out once the teams are drawn.</p>}
      {teamCount !== null && without.length > free.length && (
        <p className="callout callout--warn">
          {without.length === 1 ? "1 team is" : `${without.length} teams are`} waiting for a mission but{" "}
          {free.length === 0 ? "none are" : free.length === 1 ? "only 1 is" : `only ${free.length} are`} unused. Add {without.length - free.length} more to the
          list.
        </p>
      )}

      {(m.assignments.length > 0 || without.length > 0) && (
        <>
          <div className="row">
            <h3 className="callout__title">Who has what</h3>
            <button className="btn btn--small btn--ghost" aria-pressed={showText} onClick={() => setShowText(!showText)}>
              {showText ? "Hide the missions" : "Show the missions"}
            </button>
          </div>
          <table className="data-table">
            <thead>
              <tr>
                <th>Team</th>
                <th>Mission</th>
                <th>Status</th>
                <th aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {without.map((team) => (
                <tr key={team.id} className="mission-row--waiting">
                  <td>
                    <TeamWho name={teamDisplayName(team)} members={members(team.id)} seenBy={null} />
                  </td>
                  <td>
                    <span className="host__muted">No mission yet</span>
                  </td>
                  <td>
                    <span className="tag">Waiting</span>
                  </td>
                  <td>
                    <span className="row__actions">
                      <button
                        className="btn btn--small btn--primary"
                        disabled={!free.length}
                        title={free.length ? undefined : "Every mission is taken. Add another to the list."}
                        onClick={() => run("missions.redraw", { teamId: team.id }, `Mission sent to ${teamDisplayName(team)}`)}
                      >
                        Send a mission
                      </button>
                      {free.length > 0 && (
                        <details className="menu">
                          <summary className="btn btn--small btn--ghost" aria-label={`Choose ${teamDisplayName(team)}'s mission`}>
                            Choose…
                          </summary>
                          <div className="menu__list">
                            {free.map((x) => (
                              <button
                                key={x.id}
                                className="menu__item"
                                onClick={() => run("missions.assign", { teamId: team.id, missionId: x.id }, `Mission sent to ${teamDisplayName(team)}`)}
                              >
                                Send: {x.text.length > 50 ? `${x.text.slice(0, 49)}…` : x.text}
                              </button>
                            ))}
                          </div>
                        </details>
                      )}
                    </span>
                  </td>
                </tr>
              ))}
              {m.assignments.map((a) => {
                const team = view.teams.find((t) => t.id === a.teamId);
                if (!team) return null;
                const name = teamDisplayName(team);
                const who = members(team.id);
                const seen = who.filter((p) => a.seenBy.includes(p.id)).length;
                return (
                  <tr key={a.teamId}>
                    <td>
                      <TeamWho name={name} members={who} seenBy={a.seenBy} />
                    </td>
                    <td>
                      {showText ? a.text : <span className="host__muted">Hidden</span>}
                      <div className={seen ? "mission-seen" : "host__muted"}>
                        {seen === who.length ? "👀 Both have seen it" : seen ? `👀 ${seen} of ${who.length} have seen it` : "Not opened yet"}
                      </div>
                    </td>
                    <td>
                      <span className={`tag mission-tag mission-tag--${a.status}`}>{STATUS_LABEL[a.status]}</span>
                    </td>
                    <td>
                      <span className="row__actions">
                        {a.status !== "completed" && (
                          <button
                            className="btn btn--small btn--secondary"
                            onClick={() => run("missions.complete", { teamId: a.teamId }, `+${MISSION_POINTS} for ${name}, hidden until the finale`)}
                          >
                            Completed
                          </button>
                        )}
                        {a.status !== "noticed" && (
                          <button className="btn btn--small btn--ghost" onClick={() => run("missions.notice", { teamId: a.teamId }, `${name}'s mission failed`)}>
                            Noticed
                          </button>
                        )}
                        {a.status !== "active" && (
                          <button className="btn btn--small btn--ghost" onClick={() => run("missions.reset", { teamId: a.teamId })}>
                            Undo
                          </button>
                        )}
                        <details className="menu">
                          <summary className="btn btn--small btn--ghost" aria-label={`More for ${name}`}>
                            ⋯
                          </summary>
                          <div className="menu__list">
                            <button
                              className="menu__item"
                              disabled={!free.length}
                              onClick={() => confirm(`Give ${name} a new random mission?`) && run("missions.redraw", { teamId: a.teamId })}
                            >
                              Redraw at random
                            </button>
                            {free.map((x) => (
                              <button
                                key={x.id}
                                className="menu__item"
                                onClick={() => confirm(`Give ${name} this mission instead?\n\n${x.text}`) && run("missions.assign", { teamId: a.teamId, missionId: x.id })}
                              >
                                Give: {x.text.length > 50 ? `${x.text.slice(0, 49)}…` : x.text}
                              </button>
                            ))}
                            <button className="menu__item" onClick={() => confirm(`Take back ${name}'s mission?`) && run("missions.remove", { teamId: a.teamId })}>
                              Take it back
                            </button>
                          </div>
                        </details>
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {drawn && (
            <button
              className="btn btn--small btn--ghost btn--finale"
              disabled={view.stage.screen === "missions"}
              onClick={() => confirm("Reveal every secret mission on the TV?") && run("stage.show", { screen: "missions" })}
            >
              {view.stage.screen === "missions" ? "Missions are on the TV" : "Finale: reveal every mission on the TV"}
            </button>
          )}
        </>
      )}
    </section>
  );
}

/** A team, with a ✓ on each teammate who has opened the mission. */
function TeamWho({ name, members, seenBy }: { name: string; members: HostView["roster"]; seenBy: string[] | null }) {
  return (
    <span className="data-table__who mission-team">
      <strong>{name}</strong>
      <span className="mission-team__members">
        {members.map((p) => (
          <span key={p.id} className="mission-team__member" title={seenBy ? (seenBy.includes(p.id) ? `${p.name} has seen it` : `${p.name} hasn't opened it yet`) : p.name}>
            <Avatar player={p} /> {p.name}
            {seenBy && (seenBy.includes(p.id) ? <span className="mission-team__seen" aria-label="has seen it"> ✓</span> : <span className="mission-team__unseen" aria-label="not opened yet"> ·</span>)}
          </span>
        ))}
      </span>
    </span>
  );
}

function MissionList({ view, run }: { view: HostView; run: Run }) {
  const m = view.missions;
  const held = new Set(m.assignments.map((a) => a.missionId));
  const [text, setText] = useState("");
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);

  const lines = text
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  const room = MAX_MISSIONS - m.list.length;
  const add = async (e: FormEvent) => {
    e.preventDefault();
    let added = 0;
    for (const line of lines.slice(0, room)) {
      if (!(await run("missions.add", { text: line }))) break;
      added++;
    }
    setText(lines.slice(added).join("\n"));
  };

  return (
    <div className="mission-list-box">
      <h3 className="callout__title">
        Your missions ({m.list.length})
      </h3>
      {!m.list.length && <p className="host__muted">No missions yet. Write some below.</p>}
      <ul className="plain-list mission-list">
        {m.list.map((x) => (
          <li key={x.id} className="mission-list__row">
            {editing?.id === x.id ? (
              <form
                className="mission-list__edit"
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (await run("missions.update", { id: x.id, text: editing.text })) setEditing(null);
                }}
              >
                <input className="input input--small" value={editing.text} maxLength={MISSION_MAX} onChange={(e) => setEditing({ ...editing, text: e.target.value })} autoFocus />
                <button className="btn btn--small btn--primary">Save</button>
                <button type="button" className="btn btn--small btn--ghost" onClick={() => setEditing(null)}>
                  Cancel
                </button>
              </form>
            ) : (
              <>
                <span>
                  {x.text} {held.has(x.id) && <span className="tag">handed out</span>}
                </span>
                <span className="row__actions">
                  <button className="btn btn--small btn--ghost" onClick={() => setEditing({ id: x.id, text: x.text })}>
                    Edit
                  </button>
                  <button
                    className="btn btn--small btn--ghost"
                    disabled={held.has(x.id)}
                    title={held.has(x.id) ? "Someone has this mission" : undefined}
                    onClick={() => confirm("Delete this mission?") && run("missions.delete", { id: x.id })}
                  >
                    Delete
                  </button>
                </span>
              </>
            )}
          </li>
        ))}
      </ul>
      <form className="mission-list__add" onSubmit={add}>
        <textarea
          className="input"
          rows={3}
          placeholder={"Write missions here, one per line. Paste a whole list if you like."}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <div className="row__actions">
          <button className="btn btn--small btn--secondary" disabled={!lines.length || room <= 0 || lines.some((l) => l.length > MISSION_MAX)}>
            {lines.length > 1 ? `Add ${Math.min(lines.length, room)} missions` : "Add to the list"}
          </button>
          {lines.some((l) => l.length > MISSION_MAX) && <span className="host__muted">Keep each mission under {MISSION_MAX} characters.</span>}
          {room <= 0 && <span className="host__muted">The list is full ({MAX_MISSIONS} missions).</span>}
        </div>
      </form>
    </div>
  );
}

/** Who'll get their mission as a notification, even with Friendsmas closed. */
function NotifyStatus({ view }: { view: HostView }) {
  const players = view.roster.filter((p) => !p.house && !p.isTest && p.status !== "excluded" && p.status !== "pending");
  const on = players.filter((p) => p.pushOn);
  if (!view.pushReady) {
    return (
      <div className="callout callout--warn">
        <strong>Notifications aren't set up yet.</strong> Add the VAPID_PRIVATE_KEY secret in Cloudflare (Workers → friendsmas → Settings → Variables and
        Secrets). Until then, missions only show up while a guest has {eventName()} open.
      </div>
    );
  }
  return (
    <p className="notify-status">
      🔔 <strong>
        {on.length} of {players.length}
      </strong>{" "}
      guests get their mission as a notification, even with {eventName()} closed.
      {on.length < players.length && (
        <span className="host__muted"> Not yet: {players.filter((p) => !p.pushOn).map((p) => p.name).join(", ")}. Send a test from ⋯ next to a guest.</span>
      )}
    </p>
  );
}
