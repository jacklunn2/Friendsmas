// The control room on a phone, for the night: you and Finn are playing the
// Beat the House games too, so you won't be at the laptop. Big buttons for
// the next step, whatever's live on the TV, the running order, and the
// secret missions. Everything else stays in the full control room.

import { useMemo, useState, type ReactNode } from "react";
import { MISSION_POINTS, type ActivityView, type HostView } from "../../../shared/types";
import { goToPlayer, hostBackCode } from "../hostLink";
import { Avatar } from "../ui";
import { HouseGamePoints } from "./House";
import { QuizPad } from "./Quiz";
import { TvControls, tvStatus, type Run } from "./Scoring";
import { VideoBar } from "./Show";

interface Props {
  view: HostView;
  run: Run;
  serverNow: () => number;
  /** The "Next up" panel from the full control room. */
  now: ReactNode;
  banner: ReactNode;
  onFull: () => void;
}

export function Remote({ view, run, serverNow, now, banner, onFull }: Props) {
  const players = useMemo(() => new Map(view.roster.map((p) => [p.id, p])), [view.roster]);
  const live = view.activities.find((a) => a.id === view.stage.activityId);
  const slots = view.runSheet.map((id) => view.activities.find((a) => a.id === id)).filter((a): a is ActivityView => !!a);
  const ready = view.draw.phase === "complete";
  const quizLive = ready && view.quiz && live?.format === "quiz" && view.quiz.activityId === live.id ? live : null;
  const gameLive = ready && live?.housePlays && view.stage.screen === "activity" ? live : null;

  // Opened from a host's Friendsmas app: a way back to their own phone screens.
  const back = useMemo(() => hostBackCode(), []);

  return (
    <main className="remote">
      <header className="remote__head">
        <div>
          <p className="remote__title">Friendsmas</p>
          <p className="remote__tv">On the TV: {tvStatus(view)}</p>
        </div>
        <div className="remote__head-actions">
          {back && (
            <button className="btn btn--small btn--ghost" onClick={() => goToPlayer(back)}>
              📱 My phone view
            </button>
          )}
          <button className="btn btn--small btn--ghost" onClick={onFull}>
            Full control room
          </button>
          <button className="btn btn--small btn--ghost" onClick={() => run("stage.soundTest", {}, "Playing a fanfare on the TV. Can you hear it?")}>
            🔊 Test TV sound
          </button>
        </div>
      </header>
      {banner}
      <VideoBar view={view} run={run} serverNow={serverNow} />
      {now}

      {quizLive && (
        <section className="remote__card">
          <h2 className="remote__h">{quizLive.name}</h2>
          <QuizPad activity={quizLive} view={view} run={run} players={players} serverNow={serverNow} />
        </section>
      )}

      {gameLive && (
        <section className="remote__card">
          <h2 className="remote__h">🏠 {gameLive.name}</h2>
          {gameLive.description && <p className="remote__desc">{gameLive.description}</p>}
          <HouseGamePoints activity={gameLive} view={view} run={run} />
          <button
            className="btn btn--secondary btn--block"
            disabled={!view.ledger.some((e) => e.activityId === gameLive.id && !e.voided)}
            onClick={() => run("results.show", { activityId: gameLive.id })}
          >
            Show the results on the TV
          </button>
        </section>
      )}

      {ready && (
        <section className="remote__card">
          <h2 className="remote__h">Running order</h2>
          <ol className="remote__slots">
            {slots.map((a, i) => (
              <Slot key={a.id} a={a} step={i + 1} view={view} run={run} />
            ))}
          </ol>
        </section>
      )}

      {ready && (
        <section className="remote__card">
          <h2 className="remote__h">The TV</h2>
          <TvControls view={view} run={run} />
          <button
            className={`btn btn--block ${view.intermission ? "btn--warn" : "btn--secondary"}`}
            onClick={() => run("stage.intermission", { on: !view.intermission })}
          >
            {view.intermission ? "End intermission" : "Intermission"}
          </button>
        </section>
      )}

      <Missions view={view} run={run} players={players} />
    </main>
  );
}

function Slot({ a, step, view, run }: { a: ActivityView; step: number; view: HostView; run: Run }) {
  const onTv = view.stage.activityId === a.id && view.stage.screen !== "results";
  const scored = view.ledger.some((e) => e.activityId === a.id && !e.voided);
  const start = () =>
    a.format === "quiz" ? run("quiz.start", { activityId: a.id }) : run("stage.show", { screen: "activity", activityId: a.id });
  return (
    <li className={`remote__slot${onTv ? " is-live" : ""}`}>
      <span className="remote__step">{step}</span>
      <span className="remote__slot-name">
        {a.house ? "🏠 " : ""}
        {a.name}
        <span className="remote__meta">
          {a.format === "quiz" ? `${a.questionCount} questions` : "Beat the House"}
          {scored ? " · scored" : ""}
        </span>
      </span>
      {onTv ? (
        <span className="tag tag--on">on TV</span>
      ) : (
        <button className="btn btn--small btn--secondary" onClick={start}>
          {scored ? "Back on TV" : "Start"}
        </button>
      )}
    </li>
  );
}

function Missions({ view, run, players }: { view: HostView; run: Run; players: Map<string, HostView["roster"][number]> }) {
  const [open, setOpen] = useState(false);
  const list = view.missions.assignments;
  if (!list.length) return null;
  const done = list.filter((a) => a.status !== "active").length;
  return (
    <section className="remote__card">
      <button className="remote__toggle" onClick={() => setOpen(!open)} aria-expanded={open}>
        <span className="remote__h">Secret missions</span>
        <span className="host__muted">
          {done} of {list.length} settled {open ? "▲" : "▼"}
        </span>
      </button>
      {open && (
        <ul className="remote__missions">
          {list.map((a) => {
            const p = players.get(a.playerId);
            if (!p) return null;
            return (
              <li key={a.playerId} className="remote__mission">
                <span className="remote__who">
                  <Avatar player={p} /> {p.name}
                  {a.status !== "active" && <span className={`tag mission-tag mission-tag--${a.status}`}>{a.status === "completed" ? `+${MISSION_POINTS}` : "Noticed"}</span>}
                </span>
                <span className="row__actions">
                  {a.status === "active" ? (
                    <>
                      <button
                        className="btn btn--small btn--secondary"
                        disabled={view.draw.phase !== "complete"}
                        onClick={() => run("missions.complete", { playerId: a.playerId }, `+${MISSION_POINTS} for ${p.name}'s team`)}
                      >
                        Completed
                      </button>
                      <button className="btn btn--small btn--ghost" onClick={() => run("missions.notice", { playerId: a.playerId }, `${p.name}'s mission failed`)}>
                        Noticed
                      </button>
                    </>
                  ) : (
                    <button className="btn btn--small btn--ghost" onClick={() => run("missions.reset", { playerId: a.playerId })}>
                      Undo
                    </button>
                  )}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
