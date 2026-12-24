import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import {
  MISSION_POINTS,
  RULES_MAX,
  ordinal,
  TEAM_NAME_MAX,
  TEAM_SIZE_MAX,
  TEAM_SIZE_MIN,
  teamShape,
  TEAM_COLOURS,
  teamDisplayName,
  type HostPlayer,
  type HostView,
  type PublicTeam,
} from "../../../shared/types";
import { storage, useTicker, type ConnStatus } from "../net";
import { Avatar, ConnectionBanner, EventCodeContext, formatClock, TeamPhoto, teamStyle, Wordmark } from "../ui";
import { uploadQuizImage } from "../image";
import { QuestionnairePanel } from "./Questionnaire";
import { MissionsPanel } from "./Missions";
import { MemoriesPanel, PrizePanel, VideoBar, VideosPanel } from "./Show";
import { ScoringPanel, type Notify, type Run } from "./Scoring";
import { ReadinessChecklist } from "./Prepare";
import { EventSettingsPanel } from "./Settings";
import { PollResultsPanel } from "./PollResults";
import { Remote } from "./Remote";
import { UpdateBanner, useUpdateReady } from "../update";
import { eventName, BASE } from "../event";

/** The control room's views: getting ready before the day, running the night, and the night on a phone. */
type Mode = "prepare" | "run" | "phone";
const modeStore = storage("fm.hostMode");
/** Who's using this control room ("Jack", "Finn"), so the other one can see who did what. */
const nameStore = storage("fm.hostName");

type Send = <T = unknown>(action: string, payload?: Record<string, unknown>) => Promise<T>;

interface Toast {
  kind: "ok" | "error";
  text: string;
  id: number;
  action?: { label: string; onClick: () => void };
  ms?: number;
}

interface Props {
  view: HostView;
  status: ConnStatus;
  send: Send;
  serverNow: () => number;
}

export function ControlRoom({ view, status, send, serverNow }: Props) {
  const [toast, setToast] = useState<Toast | null>(null);
  const notify: Notify = useCallback((t) => setToast({ ...t, id: Date.now() }), []);

  const [hostName, setHostNameState] = useState(() => nameStore.get() ?? "");
  const setHostName = (n: string) => {
    nameStore.set(n);
    setHostNameState(n);
  };
  const run: Run = useCallback(
    async (action, payload, okText) => {
      try {
        const data = await send(action, hostName ? { ...payload, _by: hostName } : payload);
        if (okText) setToast({ kind: "ok", text: okText, id: Date.now() });
        // Success always returns something, so callers can tell it worked.
        return (data ?? true) as never;
      } catch (e) {
        setToast({ kind: "error", text: (e as Error).message, id: Date.now() });
        return undefined;
      }
    },
    [send, hostName],
  );

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), toast.ms ?? (toast.kind === "error" ? 6000 : 3000));
    return () => clearTimeout(t);
  }, [toast]);

  const drafting = view.draw.phase === "draft";
  const updateReady = useUpdateReady();
  // Until the draw starts, the control room opens on Prepare; after that, on Run the night. A choice is remembered.
  const [mode, setModeState] = useState<Mode>(() => {
    // Opened from a host's Friendsmas app on their phone: the phone remote.
    if (new URLSearchParams(location.search).has("back") && window.innerWidth < 760) return "phone";
    const saved = modeStore.get();
    if (saved === "prepare" || saved === "run" || saved === "phone") return saved;
    if (window.innerWidth < 760) return "phone";
    return drafting ? "prepare" : "run";
  });
  const setMode = (m: Mode) => {
    modeStore.set(m);
    setModeState(m);
    window.scrollTo({ top: 0 });
  };
  const teamsPanels = (
    <div className="host__grid">
      <GuestsPanel view={view} run={run} />
      {drafting ? <DrawSetup view={view} run={run} /> : <TeamsPanel view={view} run={run} />}
    </div>
  );

  const banner = view.rehearsal ? <RehearsalBanner view={view} run={run} /> : null;
  const toastEl = toast && (
    <div key={toast.id} className={`toast toast--${toast.kind}`} role={toast.kind === "error" ? "alert" : "status"}>
      <span>{toast.text}</span>
      {toast.action && (
        <button
          className="toast__action"
          onClick={() => {
            toast.action!.onClick();
            setToast(null);
          }}
        >
          {toast.action.label}
        </button>
      )}
    </div>
  );
  if (mode === "phone") {
    return (
      <EventCodeContext.Provider value={view.eventCode}>
        <ConnectionBanner status={status} />
        <UpdateBanner ready={updateReady} />
        <Remote
          view={view}
          run={run}
          serverNow={serverNow}
          banner={banner}
          now={<NowPanel view={view} run={run} serverNow={serverNow} />}
          onFull={() => setMode(view.draw.phase === "draft" ? "prepare" : "run")}
        />
        {toastEl}
      </EventCodeContext.Provider>
    );
  }

  return (
    <EventCodeContext.Provider value={view.eventCode}>
    <main className="host">
      <ConnectionBanner status={status} />
      <UpdateBanner ready={updateReady} />
      <TopBar view={view} run={run} status={status} mode={mode} setMode={setMode} />
      <OtherHost view={view} hostName={hostName} setHostName={setHostName} />
      {banner}
      <VideoBar view={view} run={run} serverNow={serverNow} />
      {mode === "run" ? (
        <>
          <NowPanel view={view} run={run} serverNow={serverNow} />
          {view.draw.phase === "complete" ? (
            <>
              <ScoringPanel view={view} run={run} notify={notify} serverNow={serverNow} />
              <PollResultsPanel view={view} />
              {teamsPanels}
            </>
          ) : (
            teamsPanels
          )}
          {view.settings.missions && <MissionsPanel view={view} run={run} />}
          <PrizePanel view={view} run={run} />
          <footer className="host__footer">
            <ActivityLog view={view} />
          </footer>
        </>
      ) : (
        <>
          <ReadinessChecklist view={view} />
          <EventSettingsPanel view={view} run={run} />
          <RulesPanel view={view} run={run} />
          {!view.rehearsal && <RehearsalPanel view={view} run={run} onStarted={() => setMode("run")} />}
          <ScoringPanel view={view} run={run} notify={notify} serverNow={serverNow} />
          <QuestionnairePanel view={view} run={run} />
          {view.settings.missions && <MissionsPanel view={view} run={run} />}
          {teamsPanels}
          <div className="prep__grid">
            <MemoriesPanel view={view} run={run} />
            <PrizePanel view={view} run={run} />
            <VideosPanel view={view} run={run} />
          </div>
          <footer className="host__footer">
            <ActivityLog view={view} />
            <StartFresh run={run} />
          </footer>
        </>
      )}
      {toastEl}
    </main>
    </EventCodeContext.Provider>
  );
}

// ---------------------------------------------------------------------------

function TopBar({
  view,
  run,
  status,
  mode,
  setMode,
}: {
  view: HostView;
  run: Run;
  status: ConnStatus;
  mode: Mode;
  setMode: (m: Mode) => void;
}) {
  const joinUrl = `${location.origin}${BASE}/e/${view.eventCode}`;
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(joinUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      window.prompt("Copy the guest link:", joinUrl);
    }
  };
  return (
    <header className="topbar">
      <div className="topbar__brand">
        <Wordmark className="wordmark--host" />
        <span className="topbar__title">Control room</span>
        <span className={`pill pill--${status === "open" ? "ok" : "warn"}`}>{status === "open" ? "Live" : "Reconnecting"}</span>
        <TvPill view={view} />
      </div>
      <div className="segmented topbar__mode" role="tablist" aria-label="Control room view">
        {(
          [
            ["prepare", "Prepare"],
            ["run", "Run the night"],
            ["phone", "Phone view"],
          ] as const
        ).map(([m, label]) => (
          <button key={m} type="button" role="tab" aria-selected={mode === m} className={mode === m ? "is-selected" : ""} onClick={() => setMode(m)}>
            {label}
          </button>
        ))}
      </div>
      <div className="topbar__actions">
        <a className="btn btn--ghost" href="/admin">
          All events
        </a>
        <button className="btn btn--secondary" onClick={copy}>
          {copied ? "Guest link copied" : "Copy guest link"}
        </button>
        <button
          className="btn btn--secondary"
          onClick={() => window.open(`${BASE}/stage?c=${view.eventCode}`, "friendsmas-stage", "popup,width=1280,height=720")}
        >
          Open TV screen on this laptop
        </button>
        <ConnectTv run={run} />
        <button className="btn btn--secondary" onClick={() => run("stage.soundTest", {}, "Playing a fanfare on the TV. Can you hear it?")}>
          🔊 Test the TV sound
        </button>
        <button
          className={`btn ${view.intermission ? "btn--warn" : "btn--secondary"}`}
          aria-pressed={view.intermission}
          onClick={() => run("stage.intermission", { on: !view.intermission })}
        >
          {view.intermission ? "End intermission" : "Intermission"}
        </button>
      </div>
    </header>
  );
}

// ---------------------------------------------------------------------------
// The one big next action

function drawShape(n: number, fallback: HostView["draw"]["oddFallback"], size = 2): string | null {
  return teamShape(n, size, fallback);
}

function NowPanel({ view, run, serverNow }: { view: HostView; run: Run; serverNow: () => number }) {
  const [busy, setBusy] = useState(false);
  const { draw, naming, roster } = view;
  const cooling = view.spinCooldownUntil !== null && view.spinCooldownUntil > serverNow();
  const namingOpen = naming.phase === "open";
  useTicker(250, cooling || namingOpen || view.quiz?.phase === "open");

  const act = async (action: string, payload?: Record<string, unknown>) => {
    setBusy(true);
    await run(action, payload);
    setBusy(false);
  };

  // The first slot in the running order that hasn't been played yet.
  const played = (a: (typeof view.activities)[number]) =>
    a.house ? a.house.settled : a.format === "quiz" && a.questionCount > 0 && (view.revealedQuestions[a.id]?.length ?? 0) >= a.questionCount;
  const next = view.runSheet.map((id) => view.activities.find((a) => a.id === id)).find((a) => a && !played(a));

  let label = "";
  let hint: ReactNode = "";
  let onClick: (() => void) | null = null;
  let secondary: ReactNode = null;

  // In a rehearsal only the people playing in it are drawn (test guests, and anyone picked, hosts included).
  const eligible = roster.filter((p) => p.status === "joined" && (view.rehearsal ? p.isTest || view.rehearsalIds.includes(p.id) : !p.house));
  const notJoined = view.rehearsal ? [] : roster.filter((p) => p.status === "expected");

  const rulesOn = view.stage.screen === "rules" && !view.intermission;
  if (rulesOn && view.rulesShown < view.rules.length) {
    // The rules, one at a time.
    label = `Show rule ${view.rulesShown + 1} of ${view.rules.length}`;
    hint = `Next: "${view.rules[view.rulesShown]}"`;
    onClick = () => act("rules.next", { at: view.rulesShown });
    secondary = (
      <>
        <button className="btn btn--ghost" onClick={() => act("rules.next", { all: true, at: view.rulesShown })}>
          Show them all
        </button>
        <button className="btn btn--ghost" onClick={() => act("stage.show", { screen: draw.phase === "complete" ? "teams" : "welcome" })}>
          Leave the rules
        </button>
      </>
    );
  } else if (draw.phase === "draft") {
    const shape = drawShape(eligible.length, draw.oddFallback, draw.teamSize);
    label = shape ? `Lock the draw: ${shape}` : "Lock the draw";
    if (eligible.length < 2) hint = "At least two guests need to join first.";
    else if (!shape) hint = `${eligible.length} guests is an odd number. Choose how to handle it under Team draw.`;
    else {
      hint = notJoined.length
        ? `${notJoined.length} on the guest list ${notJoined.length === 1 ? "hasn't" : "haven't"} joined yet and will miss the draw. Wait for them, or exclude them.`
        : "Everyone on the guest list is here. Locking saves the teams; the wheel then reveals them.";
      onClick = () => act("draw.lock");
    }
    secondary = rulesOn ? (
      <button className="btn btn--ghost" onClick={() => act("stage.show", { screen: "welcome" })}>
        Back to the welcome screen
      </button>
    ) : view.rules.length ? (
      <button className="btn btn--ghost" onClick={() => act("stage.show", { screen: "rules" })}>
        Show the rules on the TV
      </button>
    ) : null;
  } else if (draw.phase === "locked" || draw.phase === "revealing") {
    label = draw.nextIsFinal ? "Reveal the final team" : "Spin the wheel";
    hint = cooling ? "The wheel is turning…" : `Reveal ${draw.step + 1} of ${draw.totalSteps}`;
    onClick = cooling ? null : () => act("draw.spin", { expectedStep: draw.step });
    secondary = (
      <button
        className="btn btn--ghost"
        onClick={() => {
          if (confirm("Skip the rest of the reveal and show all teams now?")) act("draw.skip");
        }}
      >
        Skip to results
      </button>
    );
  } else if (naming.phase === "idle") {
    label = "Open team naming (2 minutes)";
    hint = "Each team types its own name on their phones. Teams that don't choose stay as Team 1, Team 2 and so on.";
    onClick = () => act("naming.start");
  } else if (namingOpen) {
    const named = view.teams.filter((t) => t.name).length;
    label = "Close team naming now";
    hint = `${formatClock((naming.deadline ?? 0) - serverNow())} left · ${named} of ${view.teams.length} teams named`;
    onClick = () => act("naming.close");
  } else if (view.stage.screen === "missions" && view.missionsStep !== null && !view.intermission) {
    // The finale, step 1: "But wait…", then each team's mission, decided live.
    const order = view.teams.filter((t) => view.missions.assignments.some((a) => a.teamId === t.id));
    const step = view.missionsStep;
    const team = step >= 0 ? order[step] : undefined;
    const showNext = () => act("missions.revealNext", { at: step });
    const nextLabel = (i: number) => (order[i] ? `Show ${teamDisplayName(order[i])}'s mission` : "Show all the missions together");
    if (step < 0) {
      label = nextLabel(0);
      hint = `"But wait…" is on the TV. Then each team's secret mission, one at a time: you decide passed (+${MISSION_POINTS}) or failed as it comes up.`;
      onClick = showNext;
    } else if (team) {
      const a = view.missions.assignments.find((x) => x.teamId === team.id)!;
      const name = teamDisplayName(team);
      const verdict = (passed: boolean) => act("missions.verdict", { teamId: team.id, passed });
      if (!view.missionsStamped.includes(team.id)) {
        // Whatever was marked during the night comes first.
        const failFirst = a.status === "noticed";
        label = failFirst ? `Failed: no points for ${name}` : `Passed: +${MISSION_POINTS} to ${name}`;
        hint = (
          <>
            Mission {step + 1} of {order.length}: “{a.text}”{" "}
            {a.status === "completed" ? "You marked it passed during the night." : a.status === "noticed" ? "You marked it failed (noticed) during the night." : "Not marked yet: decide now."}
          </>
        );
        onClick = () => verdict(!failFirst);
        secondary = (
          <button className="btn btn--ghost" onClick={() => verdict(failFirst)}>
            {failFirst ? `Passed: +${MISSION_POINTS}` : "Failed: no points"}
          </button>
        );
      } else {
        label = nextLabel(step + 1);
        hint = `${name}: ${a.status === "completed" ? `passed, +${MISSION_POINTS}` : "failed"}. Mission ${step + 1} of ${order.length}.`;
        onClick = showNext;
        secondary = (
          <button className="btn btn--ghost" onClick={() => verdict(a.status !== "completed")}>
            Change to {a.status === "completed" ? "failed" : "passed"}
          </button>
        );
      }
    } else {
      label = "Reveal the final results";
      hint = "Every mission is in. Next: the final leaderboard, with the mission points added, one place at a time from last to first.";
      onClick = () => act("standings.final");
    }
  } else if (view.stage.screen === "final" && view.standings?.final && view.standings.hiddenAbove > 0 && !view.intermission) {
    // The finale, step 2: one place at a time, last to first.
    const st = view.standings;
    const hidden = st.hiddenAbove;
    const shown = st.rows.length + (st.house ? 1 : 0);
    label = hidden === 1 ? "Reveal the winners" : `Reveal ${ordinal(hidden)} place`;
    hint = `${shown} of ${shown + hidden} places showing.`;
    onClick = () => act("standings.finalNext", { at: shown });
    secondary = (
      <button className="btn btn--ghost" onClick={() => confirm("Show every place at once, winners included?") && act("standings.finalNext", { at: shown, all: true })}>
        Show them all
      </button>
    );
  } else if (view.stage.screen === "quiz" && view.quiz && !view.intermission) {
    const qz = view.quiz;
    const quizName = view.activities.find((a) => a.id === qz.activityId)?.name ?? "The quiz";
    const total = qz.kind === "team" ? view.teams.length : view.teams.reduce((n, t) => n + t.memberIds.length, 0);
    // The round's list, with any section dividers: numbers count questions only.
    const entries = view.questions[qz.activityId] ?? [];
    const numberAt = (i: number) => entries.slice(0, i + 1).filter((x) => x.type !== "section").length;
    const stepTo = (i: number) => (entries[i]?.type === "section" ? `Show the section: ${entries[i].prompt}` : `Open question ${numberAt(i)}`);
    const n = qz.question?.number ?? numberAt(qz.index);
    if (qz.phase === "intro") {
      label = stepTo(0);
      hint = `${quizName} is on the TV. Open the first question when everyone's ready.`;
      onClick = () => act("quiz.open", { at: qz.index });
    } else if (qz.phase === "open") {
      const left = qz.endsAt ? ` · ${formatClock(qz.endsAt - serverNow())} left` : qz.pausedMs != null ? ` · ⏸ paused, ${formatClock(qz.pausedMs)} left` : "";
      label = "Close answers";
      const m = qz.question?.match;
      const teamOf = (id: string) => view.teams.find((t) => t.id === id);
      hint = m
        ? `Question ${n} of ${qz.total}: ${teamOf(m.teamId) ? teamDisplayName(teamOf(m.teamId)!) : "A team"}'s turn (${m.turn} of ${m.turns})${view.quizAnswers.some((x) => x.answererId === m.teamId) ? ", answered" : ""}${left}`
        : `Question ${n} of ${qz.total}: ${view.quizAnswers.length} of ${total} answered${left}`;
      onClick = () => act("quiz.close", { at: qz.index });
      if (qz.endsAt !== null || qz.pausedMs != null) secondary = <PauseTimer paused={qz.pausedMs != null} act={act} />;
    } else if (qz.phase === "closed" && qz.question?.match?.held && qz.question.match.nextTeamId) {
      // Who's who?: no reveal between turns, or later teams would know who's who.
      const m = qz.question.match;
      const t = view.teams.find((x) => x.id === m.nextTeamId);
      const left = m.turns - m.turn;
      label = `Next: ${t ? teamDisplayName(t) : "the next team"}'s turn`;
      hint = `Who's who?: answers stay hidden until every team has played. ${left} more ${left === 1 ? "team" : "teams"} to go.`;
      onClick = () => act("quiz.open", { at: qz.index });
    } else if (qz.phase === "closed") {
      const toCheck = view.quizAnswers.filter((x) => x.auto === "close" && x.override === null).length;
      label = qz.question?.match?.held ? "Reveal everyone's answers" : "Reveal the answer";
      hint = qz.question?.match?.held
        ? "Every team has played. The TV shows the answers one team at a time."
        : toCheck
        ? `${toCheck} typed ${toCheck === 1 ? "answer is" : "answers are"} close. Check ${toCheck === 1 ? "it" : "them"} under Scoring first, or after the reveal.`
        : `Question ${n} of ${qz.total}: answers are in.`;
      onClick = () => act("quiz.reveal", { at: qz.index });
    } else if (qz.question?.match?.nextRevealTeamId) {
      const t = view.teams.find((x) => x.id === qz.question!.match!.nextRevealTeamId);
      label = `Show ${t ? teamDisplayName(t) : "the next team"}'s answers`;
      hint = "Who's who?: revealing the answers team by team.";
      onClick = () => act("quiz.open", { at: qz.index });
    } else if (qz.question?.match?.nextTeamId) {
      const t = view.teams.find((x) => x.id === qz.question!.match!.nextTeamId);
      label = `Next: ${t ? teamDisplayName(t) : "the next team"}'s turn`;
      hint = `Who's who? ${qz.question.match.turns - qz.question.match.turn} more ${qz.question.match.turns - qz.question.match.turn === 1 ? "team" : "teams"} to go, each with their own set.`;
      onClick = () => act("quiz.open", { at: qz.index });
    } else if (qz.index + 1 < entries.length) {
      const toGo = entries.slice(qz.index + 1).filter((x) => x.type !== "section").length;
      label = stepTo(qz.index + 1);
      hint =
        qz.question?.type === "section"
          ? `The section "${qz.question.prompt}" is on the TV. Introduce it, then carry on.`
          : `${toGo} ${toGo === 1 ? "question" : "questions"} to go in ${quizName}.`;
      onClick = () => act("quiz.open", { at: qz.index });
    } else {
      label = "Show the round results";
      hint = `That was the last question in ${quizName}. Points stay hidden until now.`;
      onClick = () => act("results.show", { activityId: qz.activityId });
    }
  } else if (view.stage.screen === "poll" && view.poll && !view.intermission) {
    const pl = view.poll;
    const pollName = view.activities.find((a) => a.id === pl.activityId)?.name ?? "The poll";
    if (pl.phase === "intro") {
      label = "Open question 1";
      hint = `${pollName} is on the TV. Open the first question when everyone's ready.`;
      onClick = () => act("poll.open");
    } else if (pl.phase === "open" || pl.phase === "closed") {
      const left = pl.endsAt ? ` · ${formatClock(pl.endsAt - serverNow())} left` : pl.pausedMs != null ? ` · ⏸ paused, ${formatClock(pl.pausedMs)} left` : "";
      label = "Reveal the votes";
      hint = `Question ${pl.index + 1} of ${pl.total}: ${view.pollVotes.length} voted${pl.phase === "open" ? left : " · voting closed"}`;
      onClick = () => act("poll.reveal");
      if (pl.phase === "open" && (pl.endsAt !== null || pl.pausedMs != null)) secondary = <PauseTimer paused={pl.pausedMs != null} act={act} />;
    } else if (pl.index + 1 < pl.total) {
      label = `Open question ${pl.index + 2}`;
      hint = `${pl.total - pl.index - 1} to go in ${pollName}.`;
      onClick = () => act("poll.open");
    } else {
      label = "Show the round results";
      hint = `That was the last question in ${pollName}. Points stay hidden until now.`;
      onClick = () => act("results.show", { activityId: pl.activityId });
    }
  } else {
    const anyPoints = view.ledger.some((e) => !e.voided);
    const onBoard = view.stage.screen === "standings" || view.stage.screen === "final";
    if (view.blackout && next) {
      label = "Reveal the final results";
      hint = "The blackout is on, so the leaderboard is frozen. The final reveal shows every point from last place up, then the winners.";
      onClick = anyPoints
        ? () => {
            if (confirm("Reveal the final results now?")) act("standings.final");
          }
        : null;
    } else if (!next && anyPoints && !view.standings?.final && view.draw.phase === "complete" && view.missions.assignments.length && view.missionsStep !== null && view.missionsStep < view.missions.assignments.length) {
      label = "Back to the secret missions";
      hint = "The secret missions reveal isn't finished.";
      onClick = () => act("stage.show", { screen: "missions" });
    } else if (!next && anyPoints && !view.standings?.final && view.draw.phase === "complete" && view.missions.assignments.length && !view.missionsRevealed) {
      // The finale, step 1: "But wait…". No leaderboard after the last round: the final results come after the missions.
      label = "But wait… reveal the secret missions";
      hint = `That's the whole running order, so no leaderboard now. "But wait…", then each team's secret mission: you decide passed (+${MISSION_POINTS}) or failed, live. Then the final results.`;
      onClick = () => act("stage.show", { screen: "missions" });
    } else if (!next && anyPoints && !view.standings?.final && view.draw.phase === "complete") {
      label = "Reveal the final results";
      hint = "One place at a time, from last to first. You press for each one.";
      onClick = () => act("standings.final");
    } else if (view.standingsStale && anyPoints) {
      const changed = view.teams.filter((t) => (view.liveTotals[t.id] ?? 0) !== (view.standings?.rows.find((r) => r.teamId === t.id)?.points ?? 0)).length;
      label = view.standings ? "Reveal the new leaderboard" : "Reveal the first leaderboard";
      hint = `${changed} ${changed === 1 ? "team's score has" : "teams' scores have"} changed since the leaderboard was last shown. The TV reveals it from last place up.`;
      onClick = () => act("standings.reveal", { seq: view.standings?.seq ?? 0 });
    } else if (!next && anyPoints && !view.standings?.final && view.draw.phase === "complete" && view.missions.assignments.length && !view.missionsRevealed) {
      // The finale, step 1: "But wait…" and every secret mission, pass or fail.
      const passed = view.missions.assignments.filter((a) => a.status === "completed").length;
      label = "But wait… reveal the secret missions";
      hint = `That's the whole running order. Before the final results: every team's secret mission, one at a time, passed or failed (${passed} of ${view.missions.assignments.length} passed). Mission points aren't on the leaderboard yet.`;
      onClick = () => act("stage.show", { screen: "missions" });
    } else if (!next && anyPoints && !view.standings?.final && view.draw.phase === "complete") {
      // The finale, step 2: the true final leaderboard, with the mission points added.
      label = "Reveal the final results";
      hint = view.missionsRevealed
        ? "The true final leaderboard: from last place up, one team at a time, with their secret mission points added. Then the winners."
        : "From last place up, one team at a time, then the winners.";
      onClick = () => {
        if (confirm("Reveal the final results now?")) act("standings.final");
      };
    } else if (view.standings && !onBoard) {
      label = "Show the leaderboard";
      hint = "The leaderboard is up to date.";
      onClick = () => act("stage.show", { screen: "standings" });
    } else if (next && !view.standings?.final && view.draw.phase === "complete" && view.stage.activityId === next.id) {
      label = `${next.name} is on the TV`;
      const odds = view.oddsGames[next.id];
      hint = next.house ? (
        <>
          When the game's done, enter each team's and the House's points under Scoring, then show the results.
          {odds?.played && " The odds board is on the TV: include the winner's odds bonus in the points you enter."}
          {odds && !odds.played && <strong> No odds board: its odds poll hasn't been played yet.</strong>}
        </>
      ) : (
        "Run it under Scoring."
      );
    } else if (next && !view.standings?.final && view.draw.phase === "complete") {
      const slot = next;
      label = `Start ${slot.name}`;
      const odds = view.oddsGames[slot.id];
      hint = slot.house ? (
        <>
          Next in the running order: {slot.name}, a Beat the House round. Everyone plays, the House too.
          {odds?.played && " Its intro shows the odds board."}
          {odds && !odds.played && <strong> Its odds poll hasn't been played yet, so there'll be no odds board.</strong>}
        </>
      ) : (
        `Next in the running order: ${slot.name}, ${slot.questionCount} ${slot.questionCount === 1 ? "question" : "questions"}.`
      );
      onClick = () => (slot.format === "quiz" ? act("quiz.start", { activityId: slot.id }) : act("stage.show", { screen: "activity", activityId: slot.id }));
    } else if (!anyPoints) {
      label = "Waiting for points";
      hint = "Start the first round from the running order under Scoring.";
    } else {
      label = view.standings?.final ? "Final results are on the TV" : "Leaderboard is up to date";
      hint = view.standings?.final
        ? "Award a tie-breaker and reveal the final results again if you need to."
        : "That's the whole running order. Reveal the final results when you're ready.";
    }
  }

  return (
    <section className="now" aria-label="Next action">
      <div className="now__text">
        <h1 className="now__label">Next up</h1>
        <p className="now__hint">{hint}</p>
      </div>
      <div className="now__actions">
        {secondary}
        <button className="btn btn--primary btn--huge" disabled={!onClick || busy} onClick={onClick ?? undefined}>
          {label}
        </button>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Guests

const STATUS_TEXT: Record<HostPlayer["status"], string> = {
  joined: "Here",
  expected: "Not joined yet",
  pending: "Waiting for approval",
  excluded: "Excluded",
  left: "Gone home",
};

function GuestsPanel({ view, run }: { view: HostView; run: Run }) {
  const [names, setNames] = useState("");
  const drafting = view.draw.phase === "draft";
  const pending = view.roster.filter((p) => p.status === "pending");
  const listed = view.roster.filter((p) => p.status !== "pending");
  const here = listed.filter((p) => p.status === "joined").length;
  const teams = useMemo(() => new Map(view.teams.map((t) => [t.id, t])), [view.teams]);
  const tests = listed.some((p) => p.isTest);

  const add = async (e: FormEvent) => {
    e.preventDefault();
    const data = await run<{ added: number }>("guest.add", { names });
    if (data) setNames("");
  };

  return (
    <section className="panel" aria-labelledby="guests-h">
      <header className="panel__head">
        <h2 id="guests-h" className="panel__title">
          Guests
        </h2>
        <span className="panel__meta">
          {here} here of {listed.length}
        </span>
      </header>

      <label className="switch">
        <input type="checkbox" checked={view.openJoin} onChange={(e) => run("guest.openJoin", { on: e.target.checked })} />
        <span>Guests can join with their own nickname, without waiting for you</span>
      </label>

      {pending.length > 0 && (
        <div className="callout">
          <h3 className="callout__title">Asking to join</h3>
          <ul className="plain-list">
            {pending.map((p) => (
              <li key={p.id} className="row">
                <span className="row__name">
                  <Avatar player={p} /> {p.name}
                </span>
                <span className="row__actions">
                  <button className="btn btn--small btn--primary" onClick={() => run("guest.approve", { id: p.id })}>
                    Let in
                  </button>
                  <button className="btn btn--small btn--ghost" onClick={() => run("guest.reject", { id: p.id })}>
                    Turn away
                  </button>
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <ul className="roster">
        {listed.map((p) => (
          <RosterRow key={p.id} player={p} team={p.teamId ? teams.get(p.teamId) : undefined} run={run} />
        ))}
        {listed.length === 0 && (
          <li className="roster__empty">
            {view.openJoin
              ? "Nobody yet. Send the guest link: guests type their own nickname. You can also add names below for them to tap."
              : "Add your guest list below. Guests then tap their name on their phones."}
          </li>
        )}
      </ul>

      <form className="add-guests" onSubmit={add}>
        <label className="field">
          <span className="field__label">Add guests, one per line</span>
          <textarea className="input input--area" rows={3} value={names} onChange={(e) => setNames(e.target.value)} />
        </label>
        <button className="btn btn--secondary" disabled={!names.trim()}>
          Add to guest list
        </button>
      </form>

      {drafting && tests && !view.rehearsal && (
        <div className="test-guests">
          <button className="btn btn--small btn--ghost" onClick={() => run("guest.removeTests", {}, "Removed test guests")}>
            Remove test guests
          </button>
        </div>
      )}
    </section>
  );
}

function RosterRow({ player: p, team, run }: { player: HostPlayer; team?: PublicTeam; run: Run }) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(p.name);
  const menu = useRef<HTMLDetailsElement>(null);
  const close = () => menu.current?.removeAttribute("open");

  if (editing) {
    return (
      <li className="roster__row">
        <form
          className="inline-form"
          onSubmit={async (e) => {
            e.preventDefault();
            await run("guest.rename", { id: p.id, name });
            setEditing(false);
          }}
        >
          <input className="input input--small" value={name} onChange={(e) => setName(e.target.value)} autoFocus aria-label="Guest name" />
          <button className="btn btn--small btn--primary">Save</button>
          <button type="button" className="btn btn--small btn--ghost" onClick={() => setEditing(false)}>
            Cancel
          </button>
        </form>
      </li>
    );
  }

  const actions: { label: string; onClick: () => void }[] = [{ label: "Rename", onClick: () => setEditing(true) }];
  if (!p.teamId && !p.isTest) {
    actions.push(
      p.house
        ? { label: "Make them a player", onClick: () => run("guest.house", { id: p.id, on: false }, `${p.name} is a player`) }
        : { label: "Make them a host (the House)", onClick: () => run("guest.house", { id: p.id, on: true }, `${p.name} is one of the hosts`) },
    );
  }
  if ((p.status === "joined" || p.status === "expected") && !p.teamId) {
    actions.push({ label: "Exclude from the draw", onClick: () => run("guest.exclude", { id: p.id }) });
  }
  if (p.status === "excluded" || p.status === "left") actions.push({ label: "Include again", onClick: () => run("guest.include", { id: p.id }) });
  if (p.teamId && p.status === "joined") actions.push({ label: "Mark as gone home", onClick: () => run("guest.leave", { id: p.id }) });
  if (!p.isTest) actions.push({ label: "Make a rejoin code", onClick: () => run("guest.rejoinCode", { id: p.id }) });
  if (p.photo) {
    actions.push({
      label: "Remove their photo",
      onClick: () => {
        if (confirm(`Remove ${p.name}'s photo? They can add a new one from their phone.`)) run("guest.removePhoto", { id: p.id });
      },
    });
  }
  if (p.pushOn) {
    actions.push({ label: "Send a test notification", onClick: () => run("guest.push.test", { playerId: p.id }, `Test notification sent to ${p.name}`) });
  }
  if (p.hasDevice) {
    actions.push({
      label: "Unlink their phone",
      onClick: () => {
        if (confirm(`Unlink ${p.name}'s phone? They'll need to join again.`)) run("guest.release", { id: p.id });
      },
    });
  }
  if (!p.teamId) {
    actions.push({
      label: "Remove from the list",
      onClick: () => {
        if (confirm(`Remove ${p.name} from the guest list? Their survey answers and photo are deleted too.`)) run("guest.remove", { id: p.id });
      },
    });
  }

  return (
    <li className={`roster__row roster__row--${p.status}`}>
      <span className="row__name">
        {p.status === "expected" ? <span aria-hidden>·</span> : <Avatar player={p} />} {p.name}
        {p.isTest && <span className="tag">test</span>}
        {p.house && <span className="tag tag--house">🏠 House</span>}
        {p.pushOn && (
          <span className="roster__bell" title="Notifications are on" aria-label="Notifications are on">
            🔔
          </span>
        )}
      </span>
      <span className="row__status">
        {team ? (
          <span className="team-tag" style={teamStyle(team)}>
            {teamDisplayName(team)}
          </span>
        ) : (
          STATUS_TEXT[p.status]
        )}
        {p.rejoinCode && <span className="rejoin">Rejoin code {p.rejoinCode}</span>}
      </span>
      <details className="menu" ref={menu}>
        <summary className="btn btn--small btn--ghost" aria-label={`Actions for ${p.name}`}>
          ⋯
        </summary>
        <div className="menu__list">
          {actions.map((a) => (
            <button
              key={a.label}
              className="menu__item"
              onClick={() => {
                close();
                a.onClick();
              }}
            >
              {a.label}
            </button>
          ))}
        </div>
      </details>
    </li>
  );
}

// ---------------------------------------------------------------------------
// Draw set-up (before locking)

function DrawSetup({ view, run }: { view: HostView; run: Run }) {
  // The hosts (the House) aren't drawn.
  const eligible = view.roster.filter((p) => p.status === "joined" && (view.rehearsal ? p.isTest || view.rehearsalIds.includes(p.id) : !p.house));
  const notJoined = view.rehearsal ? [] : view.roster.filter((p) => p.status === "expected");
  const n = eligible.length;
  const size = view.draw.teamSize;
  const odd = size === 2 && n % 2 === 1;
  const shape = drawShape(n, view.draw.oddFallback, size);

  return (
    <section className="panel" aria-labelledby="draw-h">
      <header className="panel__head">
        <h2 id="draw-h" className="panel__title">
          Team draw
        </h2>
        <span className="panel__meta">{shape ? `${n} guests → ${shape}` : `${n} guests`}</span>
      </header>

      <fieldset className="choice">
        <legend className="choice__legend">Team size</legend>
        <div className="segmented" role="radiogroup" aria-label="People per team">
          {Array.from({ length: TEAM_SIZE_MAX - TEAM_SIZE_MIN + 1 }, (_, i) => i + TEAM_SIZE_MIN).map((k) => (
            <button
              type="button"
              key={k}
              role="radio"
              aria-checked={size === k}
              className={size === k ? "is-selected" : ""}
              onClick={() => run("draw.options", { teamSize: k })}
            >
              {k === 2 ? "Pairs" : `${k} each`}
            </button>
          ))}
        </div>
        <p className="host__muted">
          {size === 2
            ? "Two people a team."
            : `About ${size} people a team. If the numbers don't divide evenly, some teams get one more or one fewer.`}
          {shape ? ` With ${n} guests: ${shape}.` : ""}
        </p>
      </fieldset>

      {size === 2 && (
      <fieldset className="choice" disabled={!odd}>
        <legend className="choice__legend">If there's an odd number</legend>
        {!odd && <p className="host__muted">Not needed right now: everyone gets a partner.</p>}
        <Choice
          name="odd"
          checked={view.draw.oddFallback === "trio"}
          onChange={() => run("draw.options", { oddFallback: "trio" })}
          title="One team of three"
          body="In head-to-head challenges, two of the three play each round."
        />
        <Choice
          name="odd"
          checked={view.draw.oddFallback === "solo"}
          onChange={() => run("draw.options", { oddFallback: "solo" })}
          title="One solo player"
          body="One guest plays alone, with team scores scaled to match a pair."
        />
      </fieldset>
      )}

      <fieldset className="choice">
        <legend className="choice__legend">How phones see the draw</legend>
        <Choice
          name="reveal"
          checked={view.draw.revealMode === "live"}
          onChange={() => run("draw.options", { revealMode: "live" })}
          title="Live"
          body="Each phone buzzes when its owner is drawn."
        />
        <Choice
          name="reveal"
          checked={view.draw.revealMode === "finale"}
          onChange={() => run("draw.options", { revealMode: "finale" })}
          title="Grand finale"
          body="Phones say “Eyes on the TV” until every team is drawn."
        />
      </fieldset>

      <KeepApart view={view} run={run} />
      <KeepApart view={view} run={run} together />

      {notJoined.length > 0 && (
        <div className="callout callout--warn">
          <h3 className="callout__title">Not joined yet</h3>
          <p>{notJoined.map((p) => p.name).join(", ")}</p>
          <p className="host__muted">They'll miss the draw. You can wait, exclude them now, or add them to a team later.</p>
        </div>
      )}
    </section>
  );
}

/** Pairs the draw keeps on different teams (couples, exes), or always together (a young kid and a parent). */
function KeepApart({ view, run, together = false }: { view: HostView; run: Run; together?: boolean }) {
  const list = together ? view.keepTogether : view.keepApart;
  const action = together ? "draw.together" : "draw.apart";
  const guests = view.roster.filter((p) => !p.house && p.status !== "pending").sort((a, b) => a.name.localeCompare(b.name));
  const names = new Map(view.roster.map((p) => [p.id, p.name]));
  const [a, setA] = useState("");
  const [b, setB] = useState("");
  return (
    <fieldset className="choice keep-apart">
      <legend className="choice__legend">{together ? "Keep together" : "Keep apart"}</legend>
      <p className="host__muted">
        {together
          ? "A young kid and a parent, or anyone who needs a buddy. The draw always puts each pair on the same team."
          : "Couples, exes, anyone who shouldn't be on a team together. The draw makes sure each pair ends up on different teams."}
      </p>
      {list.length > 0 && (
        <ul className="plain-list keep-apart__list">
          {list.map(([x, y]) => (
            <li key={`${x}-${y}`} className="keep-apart__pair">
              <span>
                {names.get(x)} <span className="host__muted">and</span> {names.get(y)}
              </span>
              <button className="btn btn--small btn--ghost" aria-label={together ? `Stop keeping ${names.get(x)} and ${names.get(y)} together` : `Let ${names.get(x)} and ${names.get(y)} be on a team`} onClick={() => run(`${action}.remove`, { a: x, b: y })}>
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
      <form
        className="inline-form__row keep-apart__add"
        onSubmit={async (e) => {
          e.preventDefault();
          if (await run(`${action}.add`, { a, b })) {
            setA("");
            setB("");
          }
        }}
      >
        <select className="input input--small" value={a} onChange={(e) => setA(e.target.value)} aria-label="First guest">
          <option value="">Choose a guest…</option>
          {guests.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        <span className="host__muted">and</span>
        <select className="input input--small" value={b} onChange={(e) => setB(e.target.value)} aria-label="Second guest">
          <option value="">Choose a guest…</option>
          {guests
            .filter((p) => p.id !== a)
            .map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
        </select>
        <button className="btn btn--small btn--secondary" disabled={!a || !b}>
          {together ? "Keep together" : "Keep apart"}
        </button>
      </form>
    </fieldset>
  );
}

function Choice({ name, checked, onChange, title, body }: { name: string; checked: boolean; onChange: () => void; title: string; body: string }) {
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
// Teams (after locking)

function TeamsPanel({ view, run }: { view: HostView; run: Run }) {
  const complete = view.draw.phase === "complete";
  const players = useMemo(() => new Map(view.roster.map((p) => [p.id, p])), [view.roster]);
  const unassigned = view.roster.filter(
    (p) => p.status === "joined" && !p.teamId && (view.rehearsal ? p.isTest || view.rehearsalIds.includes(p.id) : !p.house),
  );
  const [resetOpen, setResetOpen] = useState(false);
  // After the draw the teams rarely change, so they're shown compactly until you ask to edit them.
  const [editing, setEditing] = useState(false);
  const compact = complete && !editing;

  return (
    <section className="panel" aria-labelledby="teams-h">
      <header className="panel__head">
        <h2 id="teams-h" className="panel__title">
          Teams
        </h2>
        <span className="panel__meta">
          {complete ? `${view.teams.length} teams` : `Revealed ${view.draw.step} of ${view.draw.totalSteps}`}
          {complete && (
            <button className="btn btn--small btn--ghost" onClick={() => setEditing(!editing)}>
              {editing ? "Done" : "Edit teams"}
            </button>
          )}
        </span>
      </header>

      {complete && unassigned.length > 0 && (
        <div className="callout callout--warn">
          <h3 className="callout__title">Not on a team</h3>
          <ul className="plain-list">
            {unassigned.map((p) => (
              <li key={p.id} className="row">
                <span className="row__name">
                  <Avatar player={p} /> {p.name}
                </span>
                <AddToTeam player={p} teams={view.teams} run={run} />
              </li>
            ))}
          </ul>
        </div>
      )}

      {compact ? (
        <ul className="team-summary">
          {view.teams.map((t) => (
            <li key={t.id} className="team-summary__team" style={teamStyle(t)}>
              <span className="team-summary__name">{teamDisplayName(t)}</span>
              <span className="team-summary__members">
                {t.memberIds.map((id) => {
                  const p = players.get(id);
                  return p ? (
                    <span key={id} className="team-summary__member">
                      <Avatar player={p} /> {p.name}
                    </span>
                  ) : null;
                })}
              </span>
            </li>
          ))}
        </ul>
      ) : (
      <div className="team-editors">
        {view.teams.map((t) => (
          <TeamEditor
            key={t.id}
            team={t}
            teams={view.teams}
            players={players}
            complete={complete}
            run={run}
          />
        ))}
      </div>
      )}

      {!compact && (
      <div className="danger">
        {view.ledger.some((e) => !e.voided) ? (
          <span className="host__muted">Points have been awarded, so the teams are fixed. Use Start fresh at the bottom of the page to rehearse again.</span>
        ) : (
          <>
            <button className="btn btn--ghost btn--danger" onClick={() => setResetOpen(true)}>
              Reset the draw
            </button>
            <span className="host__muted">Clears all teams and names. Only possible before any points are awarded.</span>
          </>
        )}
      </div>
      )}
      {resetOpen && <ResetDialog onClose={() => setResetOpen(false)} run={run} />}
    </section>
  );
}

function AddToTeam({ player, teams, run }: { player: HostPlayer; teams: PublicTeam[]; run: Run }) {
  const [target, setTarget] = useState("random");
  return (
    <span className="row__actions">
      <select className="input input--small" value={target} onChange={(e) => setTarget(e.target.value)} aria-label={`Team for ${player.name}`}>
        <option value="random">Spin for a team (smallest teams)</option>
        {teams.map((t) => (
          <option key={t.id} value={t.id}>
            {teamDisplayName(t)} ({t.memberCount})
          </option>
        ))}
      </select>
      <button className="btn btn--small btn--primary" onClick={() => run("team.add", { playerId: player.id, teamId: target }, `${player.name} is on a team`)}>
        Add
      </button>
    </span>
  );
}

function TeamEditor({
  team,
  teams,
  players,
  complete,
  run,
}: {
  team: PublicTeam;
  teams: PublicTeam[];
  players: Map<string, HostPlayer>;
  complete: boolean;
  run: Run;
}) {
  const [name, setName] = useState(team.name ?? "");
  useEffect(() => setName(team.name ?? ""), [team.name]);

  return (
    <article className="team-editor" style={teamStyle(team)}>
      <header className="team-editor__head">
        <h3 className="team-editor__name">{teamDisplayName(team)}</h3>
        <span className="host__muted">{team.memberCount} players</span>
      </header>

      <ul className="team-editor__members">
        {team.memberIds.map((id) => {
          const p = players.get(id);
          if (!p) return null;
          return (
            <li key={id} className="row">
              <span className="row__name">
                <Avatar player={p} /> {p.name}
                {p.status === "left" && <span className="tag">gone home</span>}
              </span>
              {complete && (
                <select
                  className="input input--small"
                  value=""
                  aria-label={`Move ${p.name}`}
                  onChange={(e) => e.target.value && run("team.move", { playerId: id, teamId: e.target.value }, `${p.name} moved`)}
                >
                  <option value="">Move to…</option>
                  {teams
                    .filter((t) => t.id !== team.id)
                    .map((t) => (
                      <option key={t.id} value={t.id}>
                        {teamDisplayName(t)}
                      </option>
                    ))}
                </select>
              )}
            </li>
          );
        })}
        {team.memberIds.length < team.memberCount && (
          <li className="host__muted">{team.memberCount - team.memberIds.length} still to be revealed</li>
        )}
      </ul>

      <form
        className="inline-form"
        onSubmit={(e) => {
          e.preventDefault();
          run("team.update", { teamId: team.id, name }, "Team name saved");
        }}
      >
        <input
          className="input input--small"
          value={name}
          maxLength={TEAM_NAME_MAX}
          placeholder={`Team ${team.order + 1}`}
          onChange={(e) => setName(e.target.value)}
          aria-label="Team name"
        />
        <button className="btn btn--small btn--secondary" disabled={!name.trim() || name === team.name}>
          Save name
        </button>
        {team.name && (
          <button
            type="button"
            className="btn btn--small btn--ghost"
            title="Clear the name and ask the team to type a new one"
            onClick={() => {
              if (confirm(`Reject "${team.name}"? The team will be asked to type a new name on their phones.`)) {
                run("team.rejectName", { teamId: team.id }, "Name rejected");
              }
            }}
          >
            Reject
          </button>
        )}
      </form>
      <div className="team-editor__photo">
        {team.photo ? <TeamPhoto team={team} className="team-editor__img" /> : <span className="host__muted">No team photo yet.</span>}
        <label className="btn btn--small btn--ghost">
          {team.photo ? "Replace" : "Add a photo"}
          <input
            type="file"
            accept="image/*"
            hidden
            onChange={async (e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (!f) return;
              try {
                const id = await uploadQuizImage(f);
                run("team.photo", { teamId: team.id, imageId: id }, "Team photo saved");
              } catch (err) {
                alert((err as Error).message);
              }
            }}
          />
        </label>
        {team.photo && (
          <button className="btn btn--small btn--ghost" onClick={() => confirm("Remove this team's photo?") && run("team.photo", { teamId: team.id, imageId: null }, "Team photo removed")}>
            Remove
          </button>
        )}
      </div>
      <div className="team-editor__look">
        <div className="swatches" role="radiogroup" aria-label="Team colour">
          {TEAM_COLOURS.map((c) => (
            <button
              key={c}
              role="radio"
              aria-checked={team.colour === c}
              className={`swatch${team.colour === c ? " is-selected" : ""}`}
              style={{ background: c }}
              onClick={() => run("team.update", { teamId: team.id, colour: c })}
              aria-label={`Colour ${c}`}
            />
          ))}
        </div>
      </div>
    </article>
  );
}

function ResetDialog({ onClose, run }: { onClose: () => void; run: Run }) {
  const [text, setText] = useState("");
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  return (
    <dialog ref={ref} className="dialog" onClose={onClose}>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          await run("draw.reset", { confirm: text }, "Draw reset");
          ref.current?.close();
        }}
      >
        <h2 className="dialog__title">Reset the team draw?</h2>
        <p>Every team and team name will be cleared, and the guest list goes back to the draw set-up.</p>
        <label className="field">
          <span className="field__label">Type RESET to confirm</span>
          <input className="input" value={text} onChange={(e) => setText(e.target.value)} autoFocus />
        </label>
        <div className="dialog__actions">
          <button type="button" className="btn btn--ghost" onClick={() => ref.current?.close()}>
            Keep the teams
          </button>
          <button className="btn btn--danger-solid" disabled={text !== "RESET"}>
            Reset the draw
          </button>
        </div>
      </form>
    </dialog>
  );
}

// ---------------------------------------------------------------------------

function ActivityLog({ view }: { view: HostView }) {
  return (
    <details className="log">
      <summary className="log__summary">Activity log</summary>
      <ol className="log__list">
        {view.audit.map((a, i) => (
          <li key={`${a.at}-${i}`}>
            <time className="log__time">{new Date(a.at).toLocaleTimeString("en-AU", { hour: "2-digit", minute: "2-digit", second: "2-digit" })}</time>
            <span>
              {a.by && <strong>{a.by}: </strong>}
              {a.detail}
            </span>
          </li>
        ))}
      </ol>
    </details>
  );
}

// ---------------------------------------------------------------------------

/** Is a TV connected, and is it running the latest version? */
function TvPill({ view }: { view: HostView }) {
  const { connected, outdated } = view.tvs;
  if (!connected) return <span className="pill pill--warn" title="Open the TV link on the TV, or use Open TV screen on this laptop">📺 No TV connected</span>;
  if (outdated) {
    return (
      <span className="pill pill--warn" title={`Reload the TV page so it gets the latest ${eventName()}`}>
        📺 {outdated === 1 ? "The TV is" : `${outdated} TVs are`} on an old version: reload it
      </span>
    );
  }
  return <span className="pill pill--ok">📺 {connected === 1 ? "TV connected" : `${connected} TVs connected`}</span>;
}

// ---------------------------------------------------------------------------
// The rules of the evening, for the TV before the draw.

function RulesPanel({ view, run }: { view: HostView; run: Run }) {
  const [text, setText] = useState(view.rules.join("\n"));
  const saved = view.rules.join("\n");
  useEffect(() => setText(saved), [saved]);
  const dirty = text.trim() !== saved.trim();
  const onTv = view.stage.screen === "rules";
  return (
    <section className="panel" aria-labelledby="rules-h">
      <header className="panel__head">
        <h2 id="rules-h" className="panel__title">
          Rules of the evening
        </h2>
        <span className="panel__meta">{view.rules.length} rules</span>
      </header>
      <p className="host__muted">
        Shown on the TV one at a time, so you can talk through each: press "Show the rules on the TV", then "Show rule 2" and so on, here or
        under Next up. One rule per line, up to {RULES_MAX}.
      </p>
      <textarea className="input input--area" rows={Math.min(12, Math.max(4, text.split("\n").length + 1))} value={text} onChange={(e) => setText(e.target.value)} />
      {onTv && (
        <div className="rules-steps" role="group" aria-label="The rules on the TV">
          <span>
            On the TV: <strong>{Math.min(view.rulesShown, view.rules.length)} of {view.rules.length}</strong> rules showing
          </span>
          {view.rulesShown < view.rules.length && (
            <>
              <button className="btn btn--primary btn--small" onClick={() => run("rules.next", { at: view.rulesShown })}>
                Show rule {view.rulesShown + 1}
              </button>
              <button className="btn btn--ghost btn--small" onClick={() => run("rules.next", { all: true, at: view.rulesShown })}>
                Show them all
              </button>
            </>
          )}
          <button className="btn btn--ghost btn--small" onClick={() => run("stage.show", { screen: view.draw.phase === "complete" ? "teams" : "welcome" })}>
            {view.draw.phase === "complete" ? "Back to the teams" : "Back to the welcome screen"}
          </button>
        </div>
      )}
      <div className="row">
        {!onTv && (
          <button
            className="btn btn--secondary btn--small"
            onClick={() => run("stage.show", { screen: "rules" }, "The rules are on the TV")}
            title={dirty ? "Save your changes first" : undefined}
          >
            Show the rules on the TV
          </button>
        )}
        <button className="btn btn--primary btn--small" disabled={!dirty} onClick={() => run("rules.save", { items: text.split("\n") }, "Rules saved")}>
          Save the rules
        </button>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Rehearsals: test guests play a full run-through on the TV, without touching
// real guests. Ending one clears only what it made.

function RehearsalPanel({ view, run, onStarted }: { view: HostView; run: Run; onStarted: () => void }) {
  const [asGuests, setAsGuests] = useState(true);
  const [count, setCount] = useState("0");
  const canStart = view.draw.phase === "draft" && !view.ledger.some((e) => !e.voided);
  // Real guests who could play on their own phones: they need to have joined. The hosts are ticked to start with.
  const joined = view.roster.filter((p) => !p.isTest && p.status === "joined").sort((a, b) => Number(!!b.house) - Number(!!a.house) || a.name.localeCompare(b.name));
  const [picked, setPicked] = useState<string[]>(() => joined.filter((p) => p.house).map((p) => p.id));
  const toggle = (id: string) => setPicked(picked.includes(id) ? picked.filter((x) => x !== id) : [...picked, id]);
  const notJoined = view.roster.filter((p) => !p.isTest && p.status === "expected");
  // Who the test guests would play as: everyone else who's joined, except the hosts (the House).
  const standIns = view.roster.filter((p) => !p.isTest && !p.house && !picked.includes(p.id) && p.status === "joined");
  return (
    <section className="panel rehearsal" aria-labelledby="rehearsal-h">
      <header className="panel__head">
        <h2 id="rehearsal-h" className="panel__title">
          Rehearse
        </h2>
      </header>
      <p>
        Try the whole night on the TV: the draw, quiz rounds, Beat the House and the leaderboard. Tick yourselves to play on your own phones, and
        add test guests to fill the teams. Nobody else is drawn, and everyone keeps their survey answers and photos. When you're
        done, end the rehearsal and everything it made is cleared.
      </p>
      {canStart ? (
        <form
          className="rehearsal__form"
          onSubmit={async (e) => {
            e.preventDefault();
            const ok = await run("rehearsal.start", { count: Number(count) || 0, asGuests, playerIds: picked.filter((id) => joined.some((p) => p.id === id)) }, "Rehearsal started");
            if (ok !== undefined) onStarted();
          }}
        >
          <fieldset className="rehearsal__who">
            <legend className="field__label">Who's playing on their own phone</legend>
            {joined.length ? (
              <div className="rehearsal__people">
                {joined.map((p) => (
                  <label key={p.id} className="check rehearsal__person">
                    <input type="checkbox" checked={picked.includes(p.id)} onChange={() => toggle(p.id)} />
                    <span>
                      <Avatar player={p} /> {p.name}
                      {p.house && <span className="tag tag--house">host</span>}
                    </span>
                  </label>
                ))}
              </div>
            ) : (
              <p className="host__muted">Nobody has joined on their phone yet. Open the guest link on your phone and join first.</p>
            )}
            <p className="host__muted">
              Hosts play as normal players in a rehearsal, so you see exactly what guests will.
              {notJoined.length > 0 && ` Guests who haven't joined on their phone yet can't be picked.`}
            </p>
          </fieldset>
          <label className="check">
            <input type="checkbox" checked={asGuests} onChange={(e) => setAsGuests(e.target.checked)} />
            <span>
              Test guests play as your real guests ({standIns.length}): their names, photos and survey answers, so the questions look like the
              real night. The test guests answer, not the real guests, and nobody's phone is touched.
            </span>
          </label>
          {asGuests && (
            <p className="host__muted">
              Heads up: this shows their secret facts, baby photos and screen times on the TV, so rehearse where guests can't see.
              {standIns.length === 0 && " Nobody else has joined yet, so there's nobody to play as."}
            </p>
          )}
          <div className="inline-form__row">
            <label className="field field--inline">
              <span className="field__label">{asGuests ? "Plus extra test guests" : "Plus test guests"}</span>
              <input className="input input--small input--num" type="number" min={0} max={12} value={count} onChange={(e) => setCount(e.target.value)} />
            </label>
            <button className="btn btn--primary">Start a rehearsal</button>
          </div>
        </form>
      ) : (
        <p className="host__muted">A rehearsal can only start before the real draw, with no points awarded.</p>
      )}
    </section>
  );
}

function RehearsalBanner({ view, run }: { view: HostView; run: Run }) {
  const tests = view.roster.filter((p) => p.isTest).length;
  const real = view.roster.filter((p) => view.rehearsalIds.includes(p.id)).map((p) => p.name);
  const who = [...real, ...(tests ? [`${tests} test ${tests === 1 ? "guest" : "guests"}`] : [])];
  return (
    <div className="rehearsal-banner" role="status">
      <span>
        <strong>🎭 Rehearsal.</strong> Playing: {who.join(", ").replace(/, ([^,]*)$/, " and $1")}. Everyone else is left out.
      </span>
      <button
        className="btn btn--small btn--secondary"
        onClick={() => {
          if (confirm("End the rehearsal? The test guests, the draw, teams, every point and the leaderboard are cleared. Real guests and your questions stay.")) {
            run("rehearsal.end", { confirm: true }, "Rehearsal ended");
          }
        }}
      >
        End the rehearsal
      </button>
    </div>
  );
}

/**
 * Two control rooms at once (Jack and Finn): who this one is, how many are
 * open, and what the other one just did.
 */
function OtherHost({ view, hostName, setHostName }: { view: HostView; hostName: string; setHostName: (n: string) => void }) {
  const hosts = view.roster.filter((p) => p.house).map((p) => p.name);
  const names = [...new Set([...hosts, ...(hostName && !hosts.includes(hostName) ? [hostName] : [])])];
  const now = useTicker(5000, true);
  const latest = view.audit.find((a) => a.by && a.by !== hostName);
  const recent = latest && now - latest.at < 2 * 60_000 ? latest : null;
  const ago = recent ? Math.max(0, Math.round((now - recent.at) / 1000)) : 0;
  if (view.hostsOnline < 2 && !recent && names.length < 2) return null;
  return (
    <div className="other-host" role="status">
      {view.hostsOnline > 1 && <span className="pill pill--ok">👥 {view.hostsOnline} control rooms open</span>}
      {names.length > 0 && (
        <label className="other-host__me">
          <span>This is</span>
          <select className="input input--small" value={hostName} onChange={(e) => setHostName(e.target.value)} aria-label="Who's using this control room">
            <option value="">choose…</option>
            {names.map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </label>
      )}
      {recent && (
        <span className="other-host__last">
          <strong>{recent.by}</strong> {ago < 10 ? "just now" : ago < 60 ? `${ago}s ago` : `${Math.round(ago / 60)} min ago`}: {recent.detail}
        </span>
      )}
    </div>
  );
}

/** Pairs a TV that's showing friendsmas…/tv and a 4-digit code. */
function ConnectTv({ run }: { run: Run }) {
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState("");
  return (
    <div className="connect-tv">
      <button className="btn btn--secondary" aria-expanded={open} onClick={() => setOpen(!open)}>
        Connect a TV
      </button>
      {open && (
        <form
          className="connect-tv__pop"
          onSubmit={async (e) => {
            e.preventDefault();
            const ok = await run("tv.connect", { code }, "TV connected. It will show the stage in a moment.");
            if (ok !== undefined) {
              setCode("");
              setOpen(false);
            }
          }}
        >
          <p className="host__muted">
            On the TV's browser, go to <strong>{location.host}/tv</strong>, then type the code it shows.
          </p>
          <div className="row__actions">
            <input
              className="input input--small connect-tv__code"
              inputMode="numeric"
              maxLength={4}
              placeholder="0000"
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
              aria-label="Code on the TV"
              autoFocus
            />
            <button className="btn btn--small btn--primary" disabled={code.length !== 4}>
              Connect
            </button>
          </div>
        </form>
      )}
    </div>
  );
}

function StartFresh({ run }: { run: Run }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [clearGuests, setClearGuests] = useState(false);
  const [guestsText, setGuestsText] = useState("");
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (open) ref.current?.showModal();
  }, [open]);
  return (
    <>
      <button className="btn btn--ghost btn--danger btn--small" onClick={() => setOpen(true)}>
        Start fresh
      </button>
      {open && (
        <dialog
          ref={ref}
          className="dialog"
          onClose={() => {
            setOpen(false);
            setText("");
            setClearGuests(false);
            setGuestsText("");
          }}
        >
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const ok = await run("event.startFresh", { confirm: text, clearGuests, guestsConfirm: guestsText }, "Started fresh");
              if (ok !== undefined) ref.current?.close();
            }}
          >
            <h2 className="dialog__title">Start fresh?</h2>
            <p>
              <strong>Cleared:</strong> the team draw, team names, every point and the leaderboard, quiz and poll answers, House scores, who has which
              secret mission, and test guests.
            </p>
            <p>
              <strong>Kept:</strong> your activities, quiz and poll questions, the missions list, trophy, past winners, memories, videos and the
              guest link.
            </p>
            <label className="check">
              <input type="checkbox" checked={clearGuests} onChange={(e) => setClearGuests(e.target.checked)} />
              <span>
                Also remove every guest, with their photos and survey answers. Leave this unticked once you've sent the guest link, or their
                answers are lost for good.
              </span>
            </label>
            {clearGuests && (
              <label className="field">
                <span className="field__label">Removing real guests can't be undone. Type REMOVE EVERYONE as well</span>
                <input className="input" value={guestsText} onChange={(e) => setGuestsText(e.target.value)} />
              </label>
            )}
            <label className="field">
              <span className="field__label">Type START FRESH to confirm</span>
              <input className="input" value={text} onChange={(e) => setText(e.target.value)} autoFocus />
            </label>
            <div className="dialog__actions">
              <button type="button" className="btn btn--ghost" onClick={() => ref.current?.close()}>
                Keep everything
              </button>
              <button className="btn btn--danger-solid" disabled={text !== "START FRESH" || (clearGuests && guestsText !== "REMOVE EVERYONE")}>
                Start fresh
              </button>
            </div>
          </form>
        </dialog>
      )}
    </>
  );
}


/** Pauses (or resumes) the open question's clock: answers can still come in while it's paused. */
function PauseTimer({ paused, act }: { paused: boolean; act: (action: string, payload?: Record<string, unknown>) => void }) {
  return (
    <button className={`btn ${paused ? "btn--primary" : "btn--ghost"}`} onClick={() => act(paused ? "timer.resume" : "timer.pause", {})}>
      {paused ? "▶ Resume the timer" : "⏸ Pause the timer"}
    </button>
  );
}
