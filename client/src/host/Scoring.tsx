import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import {
  ACTIVITY_NAME_MAX,
  HOUSE_ID,
  MAX_POINTS,
  REASON_MAX,
  ROUND_QUESTIONS,
  UNDO_MS,
  ordinal,
  signed,
  teamDisplayName,
  type ActivityFormat,
  type ActivityKind,
  type ActivityView,
  type PollKind,
  type HostPlayer,
  type HostView,
  type OddsTier,
  type LedgerEntryView,
  type PublicTeam,
  type ScoringScheme,
} from "../../../shared/types";
import { useTicker } from "../net";
import { Avatar, formatClock, teamStyle } from "../ui";
import { PollPad, pollSummary } from "./Polls";
import { ActivityPhoto, HouseGamePoints, HousePad } from "./House";
import { ActivityVideoPicker } from "./Show";
import { OddsTiersEditor, QuizPad, quizSummary } from "./Quiz";

/** Sends an action; resolves to its data (or true) on success, undefined on failure. */
export type Run = <T = unknown>(action: string, payload?: Record<string, unknown>, okText?: string) => Promise<T | undefined>;
export type Notify = (toast: { kind: "ok" | "error"; text: string; action?: { label: string; onClick: () => void }; ms?: number }) => void;

type Selection = { type: "activity"; id: string } | { type: "edit"; id: string } | { type: "adjust" } | null;

interface Props {
  view: HostView;
  run: Run;
  notify: Notify;
  serverNow: () => number;
}

export function ScoringPanel({ view, run, notify, serverNow }: Props) {
  const ready = view.draw.phase === "complete";
  const first = view.runSheet[0] ?? view.activities[0]?.id;
  const [sel, setSel] = useState<Selection>(() => (first ? { type: "activity", id: first } : null));
  const players = useMemo(() => new Map(view.roster.map((p) => [p.id, p])), [view.roster]);
  const teams = useMemo(() => new Map(view.teams.map((t) => [t.id, t])), [view.teams]);

  // The readiness checklist's "Go there" picks an activity here.
  useEffect(() => {
    const pick = (e: Event) => setSel({ type: "activity", id: (e as CustomEvent<string>).detail });
    window.addEventListener("fm:select-activity", pick);
    return () => window.removeEventListener("fm:select-activity", pick);
  }, []);

  // If the selected activity disappears, fall back to the first one.
  useEffect(() => {
    if ((sel?.type === "activity" || sel?.type === "edit") && !view.activities.some((a) => a.id === sel.id)) {
      setSel(first ? { type: "activity", id: first } : null);
    }
  }, [sel, view.activities, first]);

  /** Awards points and offers a 10-second undo. */
  const scored = async (action: string, payload: Record<string, unknown>, label: string) => {
    const data = await run<{ entryId: string }>(action, payload);
    if (!data?.entryId) return;
    notify({
      kind: "ok",
      text: label,
      ms: UNDO_MS,
      action: { label: "Undo", onClick: () => run("score.void", { entryId: data.entryId }, "Undone") },
    });
  };

  const selected = sel?.type === "activity" ? view.activities.find((a) => a.id === sel.id) : undefined;
  const editing = sel?.type === "edit" ? view.activities.find((a) => a.id === sel.id) : undefined;

  return (
    <section className="panel scoring" aria-labelledby="scoring-h">
      <header className="panel__head">
        <h2 id="scoring-h" className="panel__title">
          Scoring
        </h2>
        <span className="panel__meta">On the TV: {tvStatus(view)}</span>
      </header>

      {ready && <TvControls view={view} run={run} />}

      <div className="scoring__grid">
        <aside className="scoring__side">
          <RunSheet view={view} run={run} selectedId={sel?.type === "activity" || sel?.type === "edit" ? sel.id : null} onSelect={(id) => setSel({ type: "activity", id })} />
          {ready && (
            <div className="scoring__side-actions">
              <button className={`btn btn--secondary${sel?.type === "adjust" ? " is-active" : ""}`} onClick={() => setSel({ type: "adjust" })}>
                Bonus or penalty
              </button>
            </div>
          )}
          {ready && <TotalsTable view={view} />}
        </aside>

        <div className="scoring__main">
          {editing &&
            (view.runSheet.includes(editing.id) ? (
              <SlotForm run={run} activity={editing} onDone={() => setSel({ type: "activity", id: editing.id })} />
            ) : (
              <ActivityForm run={run} activity={editing} onDone={() => setSel({ type: "activity", id: editing.id })} />
            ))}
          {selected && (
            <ActivityPad
              activity={selected}
              view={view}
              run={run}
              scored={scored}
              players={players}
              serverNow={serverNow}
              onEdit={() => setSel({ type: "edit", id: selected.id })}
            />
          )}
          {sel?.type === "adjust" && <AdjustForm view={view} players={players} scored={scored} />}
          {!sel && <p className="host__muted scoring__empty">Choose a round from the running order.</p>}
          {(selected || sel?.type === "adjust") && (
            <History
              entries={view.ledger.filter((e) => (selected ? e.activityId === selected.id : e.activityId === null))}
              players={players}
              teams={teams}
              run={run}
              notify={notify}
              title={selected ? `Points in ${selected.name}` : "Bonuses and penalties"}
            />
          )}
        </div>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// The running order

function onTvNow(view: HostView, a: ActivityView): boolean {
  if (view.stage.activityId !== a.id) return false;
  return ["activity", "results", "quiz", "poll", "house"].includes(view.stage.screen);
}

function slotMeta(view: HostView, a: ActivityView): string {
  if (a.format === "quiz") {
    const n = a.questionCount;
    return `Quiz round · ${n} of ${ROUND_QUESTIONS} questions`;
  }
  if (a.housePlays) {
    const any = view.ledger.some((e) => e.activityId === a.id && !e.voided);
    return `Beat the House · ${any ? "points in" : "no points yet"}`;
  }
  if (a.house) {
    const locked = view.house[a.id]?.houseScore !== null && view.house[a.id]?.houseScore !== undefined;
    return `Beat the House · ${a.house.settled ? "settled" : locked ? "House's score locked" : "House's score not set"}`;
  }
  return a.format === "poll" ? "Poll" : `${a.kind === "team" ? "Team" : "Individual"} · ${schemeSummary(a)}`;
}

function RunSheet({ view, run, selectedId, onSelect }: { view: HostView; run: Run; selectedId: string | null; onSelect: (id: string) => void }) {
  const slots = view.runSheet.map((id) => view.activities.find((a) => a.id === id)).filter((a): a is ActivityView => !!a);
  const others = view.activities.filter((a) => !view.runSheet.includes(a.id));
  const extras = others.filter((a) => !a.hidden);
  const hidden = others.filter((a) => a.hidden);
  const [showHidden, setShowHidden] = useState(false);
  const item = (a: ActivityView, step: number | null) => {
    const pts = view.ledger.filter((e) => e.activityId === a.id && !e.voided && e.teamId !== HOUSE_ID).length;
    const selected = selectedId === a.id;
    const short = a.format === "quiz" && a.questionCount < ROUND_QUESTIONS;
    return (
      <button
        key={a.id}
        className={`activity-list__item${selected ? " is-selected" : ""}${a.house ? " activity-list__item--house" : ""}`}
        aria-current={selected ? "true" : undefined}
        onClick={() => onSelect(a.id)}
      >
        {step !== null && <span className="activity-list__step">{step}</span>}
        <span className="activity-list__name">
          {a.house ? "🏠 " : ""}
          {a.name}
        </span>
        <span className="activity-list__meta">
          <span className={short ? "activity-list__todo" : undefined}>{slotMeta(view, a)}</span>
          {pts > 0 && ` · ${pts} scored`}
          {onTvNow(view, a) && <span className="tag tag--on">on TV</span>}
          {a.resultsShown && !onTvNow(view, a) && <span className="tag">results shown</span>}
        </span>
      </button>
    );
  };
  // Moving: ↑ ↓ beside each slot. The one on the TV and played ones are locked, and so are swaps with them.
  const move = (a: ActivityView, direction: "up" | "down") => run("runSheet.move", { activityId: a.id, direction });
  const lock = (a: ActivityView | undefined) => (a ? view.runSheetLocks[a.id] : undefined);
  const isGame = (a: ActivityView) => !!a.house && a.format !== "quiz";
  const clashes = slots.slice(1).flatMap((a, i) => {
    const prev = slots[i];
    if (a.format === "quiz" && prev.format === "quiz") return [`${prev.name} and ${a.name} are two quiz rounds in a row.`];
    if (isGame(a) && isGame(prev)) return [`${prev.name} and ${a.name} are two games in a row.`];
    return [];
  });
  return (
    <nav className="activity-list run-sheet" aria-label="Running order">
      <p className="run-sheet__title">Running order</p>
      {slots.map((a, i) => {
        const mine = lock(a);
        const upBlock = i === 0 ? "Already first" : (mine ?? lock(slots[i - 1]));
        const downBlock = i === slots.length - 1 ? "Already last" : (mine ?? lock(slots[i + 1]));
        return (
          <div key={a.id} className={`run-sheet__row${mine ? " is-locked" : ""}`}>
            {item(a, i + 1)}
            <span className="run-sheet__move" role="group" aria-label={`Move ${a.name}`}>
              {mine && (
                <span className="run-sheet__lock" title={`Can't move: ${mine}`} aria-label={`Locked: ${mine}`}>
                  🔒
                </span>
              )}
              <button
                type="button"
                className="btn btn--small btn--ghost"
                disabled={!!upBlock}
                title={upBlock ? (upBlock.startsWith("Already") ? upBlock : `Can't move: ${upBlock === mine ? mine : `${slots[i - 1].name}: ${upBlock}`}`) : `Move ${a.name} up`}
                aria-label={`Move ${a.name} up`}
                onClick={() => move(a, "up")}
              >
                ↑
              </button>
              <button
                type="button"
                className="btn btn--small btn--ghost"
                disabled={!!downBlock}
                title={downBlock ? (downBlock.startsWith("Already") ? downBlock : `Can't move: ${downBlock === mine ? mine : `${slots[i + 1].name}: ${downBlock}`}`) : `Move ${a.name} down`}
                aria-label={`Move ${a.name} down`}
                onClick={() => move(a, "down")}
              >
                ↓
              </button>
              <button
                type="button"
                className="btn btn--small btn--ghost run-sheet__remove"
                disabled={!!mine || slots.length <= 1}
                title={mine ? `Can't remove: ${mine}` : `Take ${a.name} out of the running order`}
                aria-label={`Remove ${a.name}`}
                onClick={() => {
                  const written = (a.questionCount ?? 0) > 0;
                  const ask = written
                    ? `Take ${a.name} out of the running order? Its questions are kept under Other activities.`
                    : `Take ${a.name} out of the running order?`;
                  if (window.confirm(ask)) run("runSheet.remove", { activityId: a.id }, `${a.name} removed`);
                }}
              >
                ✕
              </button>
            </span>
          </div>
        );
      })}
      <div className="run-sheet__add">
        <button type="button" className="btn btn--small btn--secondary" onClick={() => run("runSheet.add", { kind: "round" }, "Quiz round added")}>
          + Quiz round
        </button>
        <button type="button" className="btn btn--small btn--secondary" onClick={() => run("runSheet.add", { kind: "house" }, "Game added")}>
          + Beat the House game
        </button>
      </div>
      {clashes.length > 0 && (
        <div className="run-sheet__warn" role="note">
          ⚠️ {clashes.join(" ")} That's allowed, but the night usually alternates.
        </div>
      )}
      {slots.some((a) => lock(a)) && <p className="run-sheet__note">🔒 The activity on the TV and anything already played stay where they are.</p>}
      {extras.length > 0 && (
        <details className="run-sheet__extras">
          <summary>Other activities ({extras.length})</summary>
          {extras.map((a) => item(a, null))}
          <button
            type="button"
            className="btn btn--small btn--ghost run-sheet__hide"
            onClick={() => run("activity.hide", { ids: extras.map((a) => a.id), hidden: true }, `Hid ${extras.length} old ${extras.length === 1 ? "activity" : "activities"}`)}
          >
            Hide these
          </button>
        </details>
      )}
      {hidden.length > 0 && (
        <div className="run-sheet__hidden">
          <button type="button" className="link-button" onClick={() => setShowHidden(!showHidden)} aria-expanded={showHidden}>
            {showHidden ? "Hide" : "Show"} {hidden.length} hidden old {hidden.length === 1 ? "activity" : "activities"}
          </button>
          {showHidden && (
            <>
              {hidden.map((a) => item(a, null))}
              <button
                type="button"
                className="btn btn--small btn--ghost"
                onClick={() => run("activity.hide", { ids: hidden.map((a) => a.id), hidden: false }, "Old activities shown again")}
              >
                Unhide them all
              </button>
            </>
          )}
        </div>
      )}
    </nav>
  );
}

/** Edits a run sheet slot: its name, and for quiz rounds the points and time per question. */
function SlotForm({ run, activity: a, onDone }: { run: Run; activity: ActivityView; onDone: () => void }) {
  const [name, setName] = useState(a.name);
  const [perCorrect, setPerCorrect] = useState(String(a.perCorrect));
  const [questionSeconds, setQuestionSeconds] = useState(String(a.questionSeconds));
  const [description, setDescription] = useState(a.description);
  const quiz = a.format === "quiz";
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const ok = await run(
      "activity.update",
      {
        id: a.id,
        name,
        format: a.format,
        kind: a.kind,
        scoring: a.scoring,
        placements: a.placements,
        perCorrect: Number(perCorrect) || 1,
        questionSeconds: Math.max(0, Number(questionSeconds) || 0),
        description,
        timerSeconds: a.timerSeconds,
      },
      "Saved",
    );
    if (ok !== undefined) onDone();
  };
  return (
    <form className="pad activity-form" onSubmit={submit}>
      <h3 className="pad__title">Edit {a.name}</h3>
      <label className="field">
        <span className="field__label">{quiz ? "Name of the round" : "Name of the game (e.g. Frisbee, Charades)"}</span>
        <input className="input" value={name} maxLength={ACTIVITY_NAME_MAX} onChange={(e) => setName(e.target.value)} required autoFocus />
      </label>
      {quiz ? (
        <div className="qform__row">
          <label className="field field--inline">
            <span className="field__label">Points per right answer (each question can override it)</span>
            <input className="input input--small input--num" type="number" min={1} value={perCorrect} onChange={(e) => setPerCorrect(e.target.value)} />
          </label>
          <label className="field field--inline">
            <span className="field__label">Seconds per question (0 for no timer)</span>
            <input className="input input--small input--num" type="number" min={0} value={questionSeconds} onChange={(e) => setQuestionSeconds(e.target.value)} />
          </label>
        </div>
      ) : (
        <label className="field">
          <span className="field__label">How it works (shown on everyone's phones)</span>
          <textarea className="input input--area" rows={3} maxLength={1000} value={description} onChange={(e) => setDescription(e.target.value)} />
        </label>
      )}
      <div className="activity-form__actions">
        <button type="button" className="btn btn--ghost" onClick={onDone}>
          Cancel
        </button>
        <button className="btn btn--primary">Save</button>
      </div>
    </form>
  );
}

// ---------------------------------------------------------------------------

export function tvStatus(view: HostView): string {
  if (view.intermission) return "Intermission";
  if (view.stage.screen === "rules") {
    return `The rules (${Math.min(view.rulesShown, view.rules.length)} of ${view.rules.length})`;
  }
  if (view.draw.phase === "draft") return "Welcome screen";
  if (view.draw.phase !== "complete") return "The team draw";
  const a = view.activities.find((x) => x.id === view.stage.activityId);
  switch (view.stage.screen) {
    case "activity":
      return a?.name ?? "An activity";
    case "quiz":
      return view.quiz && view.quiz.index >= 0 ? view.quiz.question?.type === "section" ? `${a?.name ?? "Quiz"}, section "${view.quiz.question.prompt}"` : `${a?.name ?? "Quiz"}, question ${view.quiz.question?.number ?? view.quiz.index + 1}` : (a?.name ?? "Quiz");
    case "results":
      return `${a?.name ?? "Activity"} results`;
    case "standings":
      return view.blackout ? "Leaderboard (frozen)" : "Leaderboard";
    case "final":
      return "Final results";
    case "welcome":
      return "Welcome screen";
    case "missions":
      return "The secret missions reveal";
    case "house":
      return `${a?.name ?? "Activity"}: Beat the House`;
    case "prize":
      return "The Grand Prize";
    case "poll":
      return view.poll && view.poll.index >= 0 ? `${a?.name ?? "Poll"}, question ${view.poll.index + 1}` : (a?.name ?? "Poll");
    default:
      return view.naming.phase === "open" ? "Team naming" : "The teams";
  }
}

function schemeSummary(a: Pick<ActivityView, "scoring" | "placements" | "perCorrect">): string {
  if (a.scoring === "placement") return a.placements.map((p, i) => `${ordinal(i + 1)} ${p}`).join(", ");
  if (a.scoring === "perCorrect") return `${a.perCorrect} per correct answer`;
  return "Host judges";
}

export function TvControls({ view, run }: { view: HostView; run: Run }) {
  const screen = view.stage.screen;
  return (
    <div className="tv-controls" role="group" aria-label="What's on the TV">
      <button className={`btn btn--small ${screen === "teams" ? "btn--on" : "btn--ghost"}`} onClick={() => run("stage.show", { screen: "teams" })}>
        Show the teams
      </button>
      <button className={`btn btn--small ${screen === "welcome" ? "btn--on" : "btn--ghost"}`} onClick={() => run("stage.show", { screen: "welcome" })}>
        Show the welcome screen
      </button>
      <button
        className={`btn btn--small ${screen === "rules" ? "btn--on" : "btn--ghost"}`}
        disabled={!view.rules.length}
        onClick={() => run("stage.show", { screen: "rules" })}
      >
        Show the rules
      </button>
      <button
        className={`btn btn--small ${screen === "standings" || screen === "final" ? "btn--on" : "btn--ghost"}`}
        disabled={!view.standings}
        onClick={() => run("stage.show", { screen: "standings" })}
      >
        Show the leaderboard
      </button>
      <label className="field field--inline" title="If the TV cuts off the edges of the picture, make it smaller until everything shows.">
        <span className="field__label">TV picture size</span>
        <select className="input input--small" value={view.tvFit} onChange={(e) => run("stage.fit", { percent: Number(e.target.value) })}>
          {[100, 97, 95, 92, 90, 87, 85].map((v) => (
            <option key={v} value={v}>
              {v === 100 ? "100% (full screen)" : `${v}%`}
            </option>
          ))}
        </select>
      </label>
      <label className="switch">
        <input type="checkbox" checked={view.blackout} onChange={(e) => run("standings.blackout", { on: e.target.checked })} />
        <span>Blackout (freeze the leaderboard until the finale)</span>
      </label>
      <button
        className="btn btn--small btn--ghost btn--finale"
        disabled={!view.ledger.some((e) => !e.voided)}
        onClick={() => {
          if (confirm("Reveal the final results? Every point so far goes on the TV, from last place up, then the winners.")) {
            run("standings.final");
          }
        }}
      >
        Reveal the final results
      </button>
    </div>
  );
}

function TotalsTable({ view }: { view: HostView }) {
  const shown = new Map(view.standings?.rows.map((r) => [r.teamId, r.points]) ?? []);
  const rows = [...view.teams].sort((a, b) => (view.liveTotals[b.id] ?? 0) - (view.liveTotals[a.id] ?? 0) || a.order - b.order);
  return (
    <table className="totals">
      <caption className="totals__caption">Team totals</caption>
      <thead>
        <tr>
          <th scope="col">Team</th>
          <th scope="col" className="num">
            On the TV
          </th>
          <th scope="col" className="num">
            Actual
          </th>
        </tr>
      </thead>
      <tbody>
        {rows.map((t) => {
          const live = view.liveTotals[t.id] ?? 0;
          const tv = shown.get(t.id);
          return (
            <tr key={t.id} style={teamStyle(t)}>
              <th scope="row" className="totals__team">
                {teamDisplayName(t)}
              </th>
              <td className="num">{tv ?? "–"}</td>
              <td className={`num${tv !== undefined && tv !== live ? " totals__changed" : ""}`}>{live}</td>
            </tr>
          );
        })}
        {(view.standings?.house || view.liveHouseTotal !== 0 || view.activities.some((a) => a.house)) && (
          <tr className="totals__house">
            <th scope="row" className="totals__team">
              🏠 The House
            </th>
            <td className="num">{view.standings?.house?.points ?? "–"}</td>
            <td className={`num${(view.standings?.house?.points ?? 0) !== view.liveHouseTotal ? " totals__changed" : ""}`}>{view.liveHouseTotal}</td>
          </tr>
        )}
      </tbody>
    </table>
  );
}

// ---------------------------------------------------------------------------
// One activity

interface PadProps {
  activity: ActivityView;
  view: HostView;
  run: Run;
  scored: (action: string, payload: Record<string, unknown>, label: string) => Promise<void>;
  players: Map<string, HostPlayer>;
  serverNow: () => number;
  onEdit: () => void;
}

function ActivityPad(props: PadProps) {
  const { activity: a, view, run, players, serverNow, onEdit } = props;
  const slot = view.runSheet.includes(a.id);
  if (a.format === "quiz" || a.format === "poll") {
    const hasPoints = view.ledger.some((e) => e.activityId === a.id && !e.voided);
    return (
      <div className="pad">
        <header className="pad__head">
          <div>
            <h3 className="pad__title">{a.name}</h3>
            <p className="host__muted pad__summary">
              {a.format === "poll" ? pollSummary(a) : quizSummary(a)}
              {slot && a.format === "quiz" ? " · The House scores the same as the lowest team" : ""}
            </p>
          </div>
          <div className="pad__tools">
            <button className="btn btn--small btn--ghost" onClick={onEdit}>
              Edit
            </button>
            {!hasPoints && !slot && (
              <button
                className="btn btn--small btn--ghost"
                onClick={() => {
                  if (confirm(`Remove ${a.name} and all its questions?`)) run("activity.delete", { id: a.id });
                }}
              >
                Remove
              </button>
            )}
            {hasPoints && (
              <button className="btn btn--small btn--secondary" onClick={() => run("results.show", { activityId: a.id })}>
                Show the results on the TV
              </button>
            )}
          </div>
        </header>
        <ActivityVideoPicker activity={a} view={view} run={run} />
        {!slot && <HousePad activity={a} view={view} run={run} />}
        {a.format === "poll" ? (
          <PollPad activity={a} view={view} run={run} players={players} serverNow={serverNow} />
        ) : (
          <QuizPad activity={a} view={view} run={run} players={players} serverNow={serverNow} />
        )}
      </div>
    );
  }
  return <LiveActivityPad {...props} />;
}

function LiveActivityPad({ activity: a, view, run, scored, players, serverNow, onEdit }: PadProps) {
  const ready = view.draw.phase === "complete";
  // Beat the House rounds: the House plays too, and the host enters everyone's points together.
  const houseSlot = a.housePlays;
  const entries = view.ledger.filter((e) => e.activityId === a.id && !e.voided);
  const onTv = view.stage.activityId === a.id && view.stage.screen === "activity";
  const hasPoints = entries.length > 0;

  return (
    <div className="pad">
      <header className="pad__head">
        <div>
          <h3 className="pad__title">{a.name}</h3>
          <p className="host__muted pad__summary">
            {houseSlot
              ? "Beat the House: every team and the House play the game. Enter everyone's points when it's done."
              : `${a.kind === "team" ? "Teams play together" : "Everyone plays for their team"} · ${schemeSummary(a)}`}
            {a.timerSeconds ? ` · ${formatClock(a.timerSeconds * 1000)} timer` : ""}
          </p>
        </div>
        <div className="pad__tools">
          <button className="btn btn--small btn--ghost" onClick={onEdit}>
            Edit
          </button>
          {!hasPoints && !houseSlot && (
            <button
              className="btn btn--small btn--ghost"
              onClick={() => {
                if (confirm(`Remove ${a.name}?`)) run("activity.delete", { id: a.id });
              }}
            >
              Remove
            </button>
          )}
        </div>
      </header>
      {houseSlot &&
        (a.description ? (
          <p className="house-game__desc">{a.description}</p>
        ) : (
          <p className="callout">
            Describe the game with <strong>Edit</strong>. The description shows on everyone's phones.
          </p>
        ))}
      {houseSlot && <ActivityPhoto activity={a} run={run} />}
      {houseSlot && view.settings.odds && <OddsSummary view={view} game={a} />}
      <ActivityVideoPicker activity={a} view={view} run={run} />
      {!houseSlot && <HousePad activity={a} view={view} run={run} />}

      <div className="pad__tv">
        <button className={`btn btn--small ${onTv ? "btn--on" : "btn--secondary"}`} onClick={() => run("stage.show", { screen: "activity", activityId: a.id })}>
          {onTv ? "On the TV now" : "Show on the TV"}
        </button>
        {onTv && <TimerControls view={view} run={run} serverNow={serverNow} />}
      </div>
      {houseSlot && ready && view.settings.odds && <GameOddsControls view={view} game={a} run={run} serverNow={serverNow} />}
      <div className="pad__tv">
        <button
          className="btn btn--small btn--secondary"
          disabled={!hasPoints}
          onClick={() => run("results.show", { activityId: a.id })}
          title={hasPoints ? undefined : "Award some points first"}
        >
          {a.resultsShown ? "Show the results again" : "Show the results on the TV"}
        </button>
      </div>

      {houseSlot ? (
        ready ? (
          <HouseGamePoints activity={a} view={view} run={run} />
        ) : (
          <p className="callout">You can enter points once the teams are drawn.</p>
        )
      ) : !ready ? (
        <p className="callout">You can award points once the teams are drawn.</p>
      ) : (
        <div className="pad__teams">
          {view.teams.map((t) => (
            <TeamPad key={t.id} team={t} activity={a} entries={entries.filter((e) => e.teamId === t.id)} players={players} run={run} scored={scored} />
          ))}
        </div>
      )}
    </div>
  );
}

function TimerControls({ view, run, serverNow }: { view: HostView; run: Run; serverNow: () => number }) {
  const t = view.stage.timer;
  useTicker(250, !!t?.endsAt);
  const [custom, setCustom] = useState("60");
  if (!t) {
    return (
      <form
        className="timer-controls"
        onSubmit={(e) => {
          e.preventDefault();
          run("stage.timer", { action: "set", seconds: Number(custom) });
        }}
      >
        <input className="input input--small input--num" type="number" min={5} value={custom} onChange={(e) => setCustom(e.target.value)} aria-label="Timer length in seconds" />
        <button className="btn btn--small btn--ghost">Add a timer (seconds)</button>
      </form>
    );
  }
  const left = t.endsAt ? t.endsAt - serverNow() : (t.remainingMs ?? t.durationMs);
  return (
    <div className="timer-controls">
      <span className={`timer-controls__clock${t.endsAt && left <= 10_000 ? " is-low" : ""}`}>{formatClock(left)}</span>
      {t.endsAt ? (
        <button className="btn btn--small btn--secondary" onClick={() => run("stage.timer", { action: "pause" })}>
          Pause
        </button>
      ) : (
        <button className="btn btn--small btn--primary" onClick={() => run("stage.timer", { action: "start" })}>
          {left > 0 && left < t.durationMs ? "Resume" : "Start the timer"}
        </button>
      )}
      <button className="btn btn--small btn--ghost" onClick={() => run("stage.timer", { action: "reset" })}>
        Reset
      </button>
    </div>
  );
}

interface TeamPadProps {
  team: PublicTeam;
  activity: ActivityView;
  entries: LedgerEntryView[];
  players: Map<string, HostPlayer>;
  run: Run;
  scored: PadProps["scored"];
}

function TeamPad({ team, activity: a, entries, players, run, scored }: TeamPadProps) {
  const total = entries.reduce((n, e) => n + e.points, 0);
  const members = team.memberIds.map((id) => players.get(id)).filter((p): p is HostPlayer => !!p);
  const [earner, setEarner] = useState<string | null>(null);
  const name = teamDisplayName(team);

  return (
    <article className="team-pad" style={teamStyle(team)}>
      <header className="team-pad__head">
        <span className="team-pad__name">
          {name}
        </span>
        <span className="team-pad__total">{signed(total)}</span>
      </header>
      {a.kind === "team" ? (
        <>
          {members.length > 1 && (
            <div className="earner" role="radiogroup" aria-label={`Who earned it (optional) for ${name}`}>
              {members.map((p) => (
                <button
                  key={p.id}
                  role="radio"
                  aria-checked={earner === p.id}
                  className={`earner__chip${earner === p.id ? " is-selected" : ""}`}
                  onClick={() => setEarner(earner === p.id ? null : p.id)}
                  title={`Credit ${p.name}`}
                >
                  <Avatar player={p} /> {p.name}
                </button>
              ))}
            </div>
          )}
          <ScoreControls
            activity={a}
            entries={entries}
            recipient={earner ? `${name} (${players.get(earner)?.name})` : name}
            award={(payload, label) => {
              scored("score.award", { activityId: a.id, teamId: team.id, playerId: earner, ...payload }, label);
              setEarner(null);
            }}
            run={run}
          />
        </>
      ) : (
        <ul className="team-pad__members">
          {members.map((p) => {
            const mine = entries.filter((e) => e.playerId === p.id);
            return (
              <li key={p.id} className="team-pad__member">
                <span className="team-pad__member-name">
                  <Avatar player={p} /> {p.name}
                  <span className="host__muted">{signed(mine.reduce((n, e) => n + e.points, 0))}</span>
                </span>
                <ScoreControls
                  activity={a}
                  entries={mine}
                  recipient={`${name} (${p.name})`}
                  compact
                  award={(payload, label) => scored("score.award", { activityId: a.id, teamId: team.id, playerId: p.id, ...payload }, label)}
                  run={run}
                />
              </li>
            );
          })}
        </ul>
      )}
    </article>
  );
}

interface ScoreControlsProps {
  activity: ActivityView;
  /** Live entries for this team (or this guest, in individual activities). */
  entries: LedgerEntryView[];
  recipient: string;
  compact?: boolean;
  award: (payload: Record<string, unknown>, label: string) => void;
  run: Run;
}

function ScoreControls({ activity: a, entries, recipient, compact, award, run }: ScoreControlsProps) {
  const [custom, setCustom] = useState("");
  if (a.scoring === "placement") {
    const held = entries.find((e) => e.placement !== null);
    return (
      <div className={`place-chips${compact ? " place-chips--compact" : ""}`}>
        {a.placements.map((pts, i) => {
          const place = i + 1;
          const isHeld = held?.placement === place;
          return (
            <button
              key={place}
              className={`place-chip${isHeld ? " is-held" : ""}`}
              aria-pressed={isHeld}
              aria-label={isHeld ? `Remove ${ordinal(place)} place from ${recipient}` : `${ordinal(place)} place: +${pts} → ${recipient}`}
              onClick={() => {
                if (isHeld) run("score.void", { entryId: held!.id }, `Removed ${ordinal(place)} place`);
                else award({ placement: place }, `${ordinal(place)} place: +${pts} → ${recipient}`);
              }}
            >
              <span className="place-chip__place">{ordinal(place)}</span>
              <span className="place-chip__pts">+{pts}</span>
            </button>
          );
        })}
      </div>
    );
  }
  if (a.scoring === "perCorrect") {
    const count = entries.length;
    const last = entries.reduce<LedgerEntryView | null>((acc, e) => (!acc || e.at > acc.at ? e : acc), null);
    return (
      <div className="counter">
        <button className="btn btn--small btn--ghost" disabled={!last} onClick={() => last && run("score.void", { entryId: last.id })} aria-label={`Take one away from ${recipient}`}>
          −1
        </button>
        <span className="counter__count" aria-live="polite">
          {count} correct
        </span>
        <button className="btn btn--small btn--primary" onClick={() => award({}, `Correct: +${a.perCorrect} → ${recipient}`)}>
          +{a.perCorrect} correct
        </button>
      </div>
    );
  }
  const n = Number(custom);
  const valid = Number.isInteger(n) && n !== 0 && Math.abs(n) <= MAX_POINTS;
  return (
    <div className={`judged${compact ? " judged--compact" : ""}`}>
      {[1, 2, 3, 5].map((v) => (
        <button key={v} className="btn btn--small btn--ghost" onClick={() => award({ points: v }, `+${v} → ${recipient}`)}>
          +{v}
        </button>
      ))}
      <form
        className="judged__custom"
        onSubmit={(e) => {
          e.preventDefault();
          if (!valid) return;
          award({ points: n }, `${signed(n)} → ${recipient}`);
          setCustom("");
        }}
      >
        <input
          className="input input--small input--num"
          type="number"
          inputMode="numeric"
          value={custom}
          placeholder="Other"
          onChange={(e) => setCustom(e.target.value)}
          aria-label={`Other amount for ${recipient}`}
        />
        <button className="btn btn--small btn--secondary" disabled={!valid}>
          {valid ? `${signed(n)} → ${compact ? "award" : recipient}` : "Award"}
        </button>
      </form>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Bonuses and penalties

function AdjustForm({ view, players, scored }: { view: HostView; players: Map<string, HostPlayer>; scored: PadProps["scored"] }) {
  const [teamId, setTeamId] = useState<string | null>(null);
  const [playerId, setPlayerId] = useState<string>("");
  const [sign, setSign] = useState<1 | -1>(1);
  const [amount, setAmount] = useState("3");
  const [reason, setReason] = useState("");
  const team = view.teams.find((t) => t.id === teamId);
  const n = Number(amount) * sign;
  const valid = !!team && Number.isInteger(n) && n !== 0 && Math.abs(n) <= MAX_POINTS && reason.trim().length > 0;
  const who = playerId ? players.get(playerId)?.name : null;
  const label = team ? `${signed(n)} → ${teamDisplayName(team)}${who ? ` (${who})` : ""}` : "Choose a team";

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!valid || !team) return;
    await scored("score.adjust", { teamId: team.id, playerId: playerId || null, points: n, reason }, `${label}: ${reason.trim()}`);
    setReason("");
  };

  return (
    <form className="pad adjust" onSubmit={submit}>
      <h3 className="pad__title">Bonus or penalty</h3>
      <div className="adjust__teams" role="radiogroup" aria-label="Team">
        {view.teams.map((t) => (
          <button
            type="button"
            key={t.id}
            role="radio"
            aria-checked={teamId === t.id}
            className={`adjust__team${teamId === t.id ? " is-selected" : ""}`}
            style={teamStyle(t)}
            onClick={() => {
              setTeamId(t.id);
              setPlayerId("");
            }}
          >
            {teamDisplayName(t)}
          </button>
        ))}
      </div>
      <div className="adjust__row">
        <div className="segmented" role="radiogroup" aria-label="Bonus or penalty">
          <button type="button" role="radio" aria-checked={sign === 1} className={sign === 1 ? "is-selected" : ""} onClick={() => setSign(1)}>
            Bonus
          </button>
          <button type="button" role="radio" aria-checked={sign === -1} className={sign === -1 ? "is-selected" : ""} onClick={() => setSign(-1)}>
            Penalty
          </button>
        </div>
        <label className="field field--inline">
          <span className="field__label">Points</span>
          <input className="input input--small input--num" type="number" min={1} max={MAX_POINTS} value={amount} onChange={(e) => setAmount(e.target.value)} />
        </label>
        {team && team.memberIds.length > 0 && (
          <label className="field field--inline">
            <span className="field__label">Earned by (optional)</span>
            <select className="input input--small" value={playerId} onChange={(e) => setPlayerId(e.target.value)}>
              <option value="">The whole team</option>
              {team.memberIds.map((id) => (
                <option key={id} value={id}>
                  {players.get(id)?.name}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      <label className="field">
        <span className="field__label">Reason (shown in the points history)</span>
        <input className="input" value={reason} maxLength={REASON_MAX} placeholder={sign === 1 ? "Best costume" : "Phone at the dinner table"} onChange={(e) => setReason(e.target.value)} />
      </label>
      <button className="btn btn--primary" disabled={!valid}>
        {label}
      </button>
    </form>
  );
}

// ---------------------------------------------------------------------------
// Creating and editing activities

function ActivityForm({ run, activity, onDone }: { run: Run; activity?: ActivityView; onDone: (id?: string) => void }) {
  const [name, setName] = useState(activity?.name ?? "");
  const [format, setFormat] = useState<ActivityFormat>(activity?.format ?? "live");
  const [speedBonus, setSpeedBonus] = useState(String(activity?.speedBonus ?? 0));
  const [questionSeconds, setQuestionSeconds] = useState(String(activity?.questionSeconds ?? 30));
  const [kind, setKind] = useState<ActivityKind>(activity?.kind ?? "team");
  const [scoring, setScoring] = useState<ScoringScheme>(activity?.scoring ?? "placement");
  const [placements, setPlacements] = useState((activity?.placements ?? [5, 3, 1]).join(", "));
  const [perCorrect, setPerCorrect] = useState(String(activity?.perCorrect ?? 1));
  const [description, setDescription] = useState(activity?.description ?? "");
  const [timer, setTimer] = useState(activity?.timerSeconds ? String(activity.timerSeconds) : "");
  const [pollKind, setPollKind] = useState<PollKind>(activity?.pollKind ?? "general");
  const [foolBonus, setFoolBonus] = useState(String(activity?.foolBonus ?? 3));
  const [busy, setBusy] = useState(false);

  const parsedPlaces = placements
    .split(/[,\s]+/)
    .filter(Boolean)
    .map(Number);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    const quiz = format === "quiz";
    const onPhones = format !== "live";
    const payload = {
      name,
      format,
      speedBonus: quiz ? Number(speedBonus) || 0 : 0,
      questionSeconds: onPhones ? Math.max(0, Number(questionSeconds) || 0) : 30,
      kind: format === "poll" ? "individual" : kind,
      scoring: onPhones ? "perCorrect" : scoring,
      pollKind,
      foolBonus: format === "poll" && pollKind === "whowrote" ? Math.max(0, Number(foolBonus) || 0) : 0,
      placements: parsedPlaces,
      perCorrect: Number(perCorrect) || 1,
      description,
      timerSeconds: Number(timer) || 0,
    };
    const res = activity
      ? await run("activity.update", { id: activity.id, ...payload }, "Activity saved")
      : await run<{ id: string }>("activity.create", payload, "Activity added");
    setBusy(false);
    if (res === undefined) return;
    onDone(activity ? undefined : (res as { id: string }).id);
  };

  return (
    <form className="pad activity-form" onSubmit={submit}>
      <h3 className="pad__title">{activity ? `Edit ${activity.name}` : "New activity"}</h3>
      <label className="field">
        <span className="field__label">Name</span>
        <input className="input" value={name} maxLength={ACTIVITY_NAME_MAX} placeholder="Name of the game" onChange={(e) => setName(e.target.value)} required autoFocus />
      </label>
      <Fieldset legend="Format">
        <Radio name="format" checked={format === "live"} onChange={() => setFormat("live")} title="Played in the room" body="You award the points as it's played." />
        <Radio name="format" checked={format === "quiz"} onChange={() => setFormat("quiz")} title="Quiz on phones" body="Questions on the TV, answers on phones, marked automatically." />
        <Radio name="format" checked={format === "poll"} onChange={() => setFormat("poll")} title="Poll on phones" body="Everyone votes on their phone: for each other, the teams, or your own options." />
      </Fieldset>
      {format === "poll" ? (
        <>
          <Fieldset legend="Kind of poll">
            <Radio name="pollKind" checked={pollKind === "general"} onChange={() => setPollKind("general")} title="General polls" body="Vote for a guest, a team or your own options. Each question scores its own way." />
            <Radio
              name="pollKind"
              checked={pollKind === "whowrote"}
              onChange={() => setPollKind("whowrote")}
              title="Who wrote this?"
              body="Guests' secret facts, shown anonymously. Everyone guesses whose it is."
            />
          </Fieldset>
          <div className="qform__row">
            {pollKind === "whowrote" && (
              <>
                <label className="field field--inline">
                  <span className="field__label">Points per right guess</span>
                  <input className="input input--small input--num" type="number" min={1} value={perCorrect} onChange={(e) => setPerCorrect(e.target.value)} />
                </label>
                <label className="field field--inline">
                  <span className="field__label">Bonus for the writer who fools the most people (0 for none)</span>
                  <input className="input input--small input--num" type="number" min={0} value={foolBonus} onChange={(e) => setFoolBonus(e.target.value)} />
                </label>
              </>
            )}
            <label className="field field--inline">
              <span className="field__label">Seconds per question (0 for no timer)</span>
              <input className="input input--small input--num" type="number" min={0} value={questionSeconds} onChange={(e) => setQuestionSeconds(e.target.value)} />
            </label>
          </div>
          <p className="host__muted">
            {pollKind === "whowrote" ? "You'll choose which facts to use, and their order, after saving." : "You'll write the questions after saving."} Votes stay
            hidden until you reveal them, and nobody can vote for themselves.
          </p>
        </>
      ) : format === "quiz" ? (
        <>
          <Fieldset legend="Who answers">
            <Radio name="kind" checked={kind === "team"} onChange={() => setKind("team")} title="Teams" body="One shared answer per team, from either phone." />
            <Radio name="kind" checked={kind === "individual"} onChange={() => setKind("individual")} title="Individuals" body="Everyone answers on their own phone, for their team." />
          </Fieldset>
          <div className="qform__row">
            <label className="field field--inline">
              <span className="field__label">Points per correct answer</span>
              <input className="input input--small input--num" type="number" min={1} value={perCorrect} onChange={(e) => setPerCorrect(e.target.value)} />
            </label>
            <label className="field field--inline">
              <span className="field__label">Seconds per question (0 for no timer)</span>
              <input className="input input--small input--num" type="number" min={0} value={questionSeconds} onChange={(e) => setQuestionSeconds(e.target.value)} />
            </label>
            <label className="field field--inline">
              <span className="field__label">Speed bonus (0 for none)</span>
              <input className="input input--small input--num" type="number" min={0} value={speedBonus} onChange={(e) => setSpeedBonus(e.target.value)} />
            </label>
          </div>
          <p className="host__muted">You can change the points and time for any single question. You'll write the questions after saving.</p>
        </>
      ) : (
        <>
      <Fieldset legend="Who plays">
        <Radio name="kind" checked={kind === "team"} onChange={() => setKind("team")} title="Teams" body="Each pair plays together. You can still credit the player who earned the points." />
        <Radio name="kind" checked={kind === "individual"} onChange={() => setKind("individual")} title="Individuals" body="Everyone plays alone, and their points go to their team." />
      </Fieldset>
      <Fieldset legend="How it's scored">
        <Radio name="scoring" checked={scoring === "placement"} onChange={() => setScoring("placement")} title="Places" body="Points for 1st, 2nd, 3rd…" />
        <Radio name="scoring" checked={scoring === "perCorrect"} onChange={() => setScoring("perCorrect")} title="Correct answers" body="The same points for every correct answer." />
        <Radio name="scoring" checked={scoring === "judged"} onChange={() => setScoring("judged")} title="You judge" body="Award any amount as you go." />
      </Fieldset>
      {scoring === "placement" && (
        <label className="field">
          <span className="field__label">Points for each place, best first</span>
          <input className="input" value={placements} onChange={(e) => setPlacements(e.target.value)} placeholder="5, 3, 1" />
          <span className="host__muted">
            {parsedPlaces.every((p) => Number.isInteger(p) && p >= 0)
              ? parsedPlaces.map((p, i) => `${ordinal(i + 1)}: ${p}`).join(" · ")
              : "Use whole numbers separated by commas."}
          </span>
        </label>
      )}
      {scoring === "perCorrect" && (
        <label className="field field--inline">
          <span className="field__label">Points per correct answer</span>
          <input className="input input--small input--num" type="number" min={1} value={perCorrect} onChange={(e) => setPerCorrect(e.target.value)} />
        </label>
      )}
      <label className="field">
        <span className="field__label">Instructions for players' phones (optional)</span>
        <textarea
          className="input input--area"
          rows={5}
          maxLength={1000}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="Write the rules players will see on their phones. Put each rule on its own line."
        />
        <span className="host__muted">The TV shows only the game's name. Players see these on their phones when you show the game on the TV.</span>
      </label>
      <label className="field field--inline">
        <span className="field__label">Timer in seconds (optional)</span>
        <input className="input input--small input--num" type="number" min={0} value={timer} onChange={(e) => setTimer(e.target.value)} placeholder="None" />
      </label>
        </>
      )}
      <div className="activity-form__actions">
        <button type="button" className="btn btn--ghost" onClick={() => onDone()}>
          Cancel
        </button>
        <button className="btn btn--primary" disabled={busy || !name.trim()}>
          {activity ? "Save changes" : "Add activity"}
        </button>
      </div>
    </form>
  );
}

function Fieldset({ legend, children }: { legend: string; children: ReactNode }) {
  return (
    <fieldset className="choice">
      <legend className="choice__legend">{legend}</legend>
      <div className="choice__row">{children}</div>
    </fieldset>
  );
}

function Radio({ name, checked, onChange, title, body }: { name: string; checked: boolean; onChange: () => void; title: string; body: string }) {
  return (
    <label className={`choice__option${checked ? " is-checked" : ""}`}>
      <input type="radio" name={name} checked={checked} onChange={onChange} />
      <span>
        <span className="choice__title">{title}</span>
        <span className="choice__body">{body}</span>
      </span>
    </label>
  );
}

// ---------------------------------------------------------------------------

function History({
  entries,
  players,
  teams,
  run,
  notify,
  title,
}: {
  entries: LedgerEntryView[];
  players: Map<string, HostPlayer>;
  teams: Map<string, PublicTeam>;
  run: Run;
  notify: Notify;
  title: string;
}) {
  if (!entries.length) return null;
  /** Voiding asks first, then offers an Undo for a few seconds. */
  const voidEntry = async (e: LedgerEntryView, label: string) => {
    if (!confirm(`Void ${signed(e.points)} for ${label}?\n${e.reason}`)) return;
    if ((await run("score.void", { entryId: e.id })) === undefined) return;
    notify({ kind: "ok", text: `Voided ${signed(e.points)} for ${label}`, ms: UNDO_MS, action: { label: "Undo", onClick: () => run("score.restore", { entryId: e.id }, "Restored") } });
  };
  return (
    <details className="history" open>
      <summary className="history__summary">
        {title} ({entries.filter((e) => !e.voided).length})
      </summary>
      <ol className="history__list">
        {entries.map((e) => {
          const team = teams.get(e.teamId);
          const who = e.playerId ? players.get(e.playerId)?.name : null;
          return (
            <li key={e.id} className={`history__row${e.voided ? " is-voided" : ""}`} style={team ? teamStyle(team) : undefined}>
              <time className="log__time">{new Date(e.at).toLocaleTimeString("en-AU", { hour: "2-digit", minute: "2-digit" })}</time>
              <span className={`history__pts${e.points < 0 ? " is-neg" : ""}`}>{signed(e.points)}</span>
              <span className="history__what">
                <span className="history__team">{e.teamId === HOUSE_ID ? "🏠 The House" : team ? teamDisplayName(team) : "Removed team"}</span>
                {who && ` (${who})`} · {e.reason}
              </span>
              <span className="history__tags">
                {e.voided ? <span className="tag">voided</span> : !e.revealed && <span className="tag">not shown yet</span>}
              </span>
              <button
                className="btn btn--small btn--ghost"
                onClick={() =>
                  e.voided
                    ? run("score.restore", { entryId: e.id }, "Restored")
                    : voidEntry(e, e.teamId === HOUSE_ID ? "the House" : team ? teamDisplayName(team) : "a removed team")
                }
              >
                {e.voided ? "Restore" : "Void"}
              </button>
            </li>
          );
        })}
      </ol>
    </details>
  );
}


/** A game's odds, for the host: which poll sets them, and (once it's played) the board. */
/**
 * The odds vote as part of the game: once the game's on the TV and explained,
 * everyone votes on their phone for who'll win; closing it puts the odds up.
 */
export function GameOddsControls({ view, game, run, serverNow }: { view: HostView; game: ActivityView; run: Run; serverNow: () => number }) {
  const v = view.gameOdds[game.id];
  const [secs, setSecs] = useState("45");
  useTicker(500, !!v?.endsAt);
  const onTv = view.stage.screen === "activity" && view.stage.activityId === game.id;
  if (view.oddsGames[game.id]) return null; // A quiz poll sets this game's odds instead.
  const name = (id: string) => (id === HOUSE_ID ? "🏠 The House" : teamDisplayName(view.teams.find((t) => t.id === id) ?? { order: 0, name: null }));
  if (!v) return null;
  const tiersEditor = <GameOddsTiers key={JSON.stringify(v.tiers)} game={game} tiers={v.tiers} run={run} />;
  if (v.phase === "none")
    return (
      <div className="odds-vote-controls">
        <p className="host__muted">🎲 Odds vote: once you've explained the game, everyone votes on their phone for who'll win (any team or the House). No points; it sets the odds.</p>
        <div className="odds-vote-controls__row">
          <select className="input input--small" value={secs} onChange={(e) => setSecs(e.target.value)} aria-label="Voting time">
            <option value="30">30 seconds</option>
            <option value="45">45 seconds</option>
            <option value="60">1 minute</option>
            <option value="0">No timer</option>
          </select>
          <button className="btn btn--small btn--primary" disabled={!onTv} title={onTv ? undefined : "Show the game on the TV first"} onClick={() => run("odds.vote.open", { gameId: game.id, seconds: Number(secs) })}>
            🎲 Start the odds vote
          </button>
        </div>
        {tiersEditor}
      </div>
    );
  const left = v.endsAt ? Math.max(0, v.endsAt - serverNow()) : null;
  return (
    <div className="odds-vote-controls">
      {v.phase === "open" ? (
        <>
          <p>
            🎲 <strong>Odds vote open</strong>: {v.voted} of {v.voters} voted{left !== null ? ` · ${formatClock(left)} left` : ""}
          </p>
          <button className="btn btn--small btn--primary" onClick={() => run("odds.vote.close", { gameId: game.id })}>
            Close the vote and show the odds
          </button>
        </>
      ) : (
        <>
          <p>
            🎲 <strong>Odds set</strong> ({v.voted} votes): {Object.entries(v.votes).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]).map(([id, n]) => `${name(id)} ${n}`).join(", ") || "no votes"}
          </p>
          <div className="odds-vote-controls__row">
            <button className="btn btn--small btn--ghost" onClick={() => run("odds.vote.open", { gameId: game.id, seconds: 30 })}>
              Reopen for 30s
            </button>
            <button
              className="btn btn--small btn--ghost"
              onClick={() => {
                if (confirm("Clear the odds vote and its votes?")) run("odds.vote.clear", { gameId: game.id });
              }}
            >
              Clear
            </button>
          </div>
        </>
      )}
      {tiersEditor}
    </div>
  );
}

/** The game's odds: each tier's name, bonus and places. Changing them after the vote re-sorts the board. */
function GameOddsTiers({ game, tiers: saved, run }: { game: ActivityView; tiers: OddsTier[]; run: Run }) {
  const [open, setOpen] = useState(false);
  const [tiers, setTiers] = useState<OddsTier[]>(saved.map((t) => ({ ...t })));
  const changed = JSON.stringify(tiers) !== JSON.stringify(saved);
  if (!open)
    return (
      <p className="host__muted">
        Odds: {saved.map((t) => `${t.name} +${t.bonus}`).join(" · ")}{" "}
        <button type="button" className="btn btn--small btn--ghost" onClick={() => setOpen(true)}>
          Change the odds
        </button>
      </p>
    );
  return (
    <div className="odds-editor">
      <OddsTiersEditor tiers={tiers} setTiers={setTiers} />
      <div className="odds-vote-controls__row">
        <button type="button" className="btn btn--small btn--primary" disabled={!changed} onClick={() => void run("odds.tiers", { gameId: game.id, tiers }, "Odds saved")}>
          Save the odds
        </button>
        <button
          type="button"
          className="btn btn--small btn--ghost"
          onClick={() => {
            setTiers(saved.map((t) => ({ ...t })));
            setOpen(false);
          }}
        >
          Cancel
        </button>
      </div>
    </div>
  );
}

function OddsSummary({ view, game }: { view: HostView; game: ActivityView }) {
  const o = view.oddsGames[game.id];
  if (view.gameOdds[game.id] && view.gameOdds[game.id].phase !== "none") return null;
  if (!o) {
    return (
      <p className="host__muted odds-summary">
        🎲 No odds poll in a round for this game. Use the odds vote below when the game's on the TV, or set one up as a secret poll in an earlier round ("Sets the odds for…").
      </p>
    );
  }
  const round = view.activities.find((x) => x.id === o.roundId);
  const name = (id: string) => (id === HOUSE_ID ? "🏠 The House" : teamDisplayName(view.teams.find((t) => t.id === id) ?? { order: 0, name: null }));
  return (
    <div className="odds-summary">
      <p>
        🎲 <strong>Odds</strong> set by a poll in {round?.name ?? "a round"}
        {!o.inOrder && <strong> (that round now comes after this game: move one of them, or pick another poll)</strong>}.
      </p>
      {!o.played ? (
        <p className="host__muted">That poll hasn't been played yet, so there's no odds board. If the game starts before it's played, it runs without odds.</p>
      ) : (
        <ul className="odds-summary__tiers">
          {o.board?.tiers.map((t) => (
            <li key={t.name}>
              <strong>
                {t.name} +{t.bonus}
              </strong>
              : {t.entrants.length ? t.entrants.map((id) => `${name(id)} (${o.votes[id] ?? 0})`).join(", ") : "nobody"}
            </li>
          ))}
        </ul>
      )}
      <p className="host__muted">Ties get the longer odds. Nothing is added for you: include the winner's bonus in the points you enter for this game.</p>
    </div>
  );
}
