// The quiz in the control room: running it (presenter view) and writing it
// (question editor and spreadsheet import).

import { useContext, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import {
  ANSWER_MAX,
  MAX_MASH_GUESTS,
  POLL_POINTS,
  SOLO_TYPES,
  MATCH_SOURCES,
  matchSourceLabel,
  matchSourcePrompt,
  MATCH_DEFAULT_PROMPTS,
  MAX_MATCH_ITEMS,
  type MatchSource,
  snapLabel,
  type MashOriginal,
  MAX_OPTIONS,
  OPTION_LETTERS,
  ODDS_NAME_MAX,
  ODDS_PRESETS,
  ODDS_TIERS_MAX,
  OPTION_MAX,
  QUESTION_MAX,
  QUESTION_TYPE_LABEL,
  ROUND_QUESTIONS,
  VOTE_TYPES,
  answerText,
  formatNumber,
  imageUrl,
  teamDisplayName,
  type ActivityView,
  type OddsTier,
  type HostPlayer,
  type HostQuizAnswer,
  type HostView,
  type PollOptionsKind,
  type QuestionType,
  type QuestionView,
} from "../../../shared/types";
import { uploadQuizImage } from "../image";
import { useTicker } from "../net";
import { EventCodeContext, formatClock, teamStyle } from "../ui";
import type { Run } from "./Scoring";
import { EVENT } from "../event";
import { storage } from "../net";

interface Props {
  activity: ActivityView;
  view: HostView;
  run: Run;
  players: Map<string, HostPlayer>;
  serverNow: () => number;
}

export function quizSummary(a: ActivityView): string {
  const parts = [
    a.kind === "team" ? "Teams answer together" : "Everyone answers for their team",
    `${a.perCorrect} ${a.perCorrect === 1 ? "point" : "points"} per correct answer`,
    a.questionSeconds ? `${a.questionSeconds} seconds per question` : "no timer",
  ];
  if (a.speedBonus) parts.push(`+${a.speedBonus} for the fastest correct answer`);
  return parts.join(" · ");
}

export function QuizPad({ activity: a, view, run, players, serverNow }: Props) {
  const questions = view.questions[a.id] ?? [];
  const [tab, setTab] = useState<"run" | "questions">(questions.length ? "run" : "questions");
  return (
    <div className="quiz-pad">
      <div className="tabs" role="tablist">
        <button role="tab" aria-selected={tab === "run"} className={`tabs__tab${tab === "run" ? " is-selected" : ""}`} onClick={() => setTab("run")}>
          Run the quiz
        </button>
        <button role="tab" aria-selected={tab === "questions"} className={`tabs__tab${tab === "questions" ? " is-selected" : ""}`} onClick={() => setTab("questions")}>
          Questions ({questions.filter((x) => x.type !== "section").length}
          {view.runSheet.includes(a.id) ? ` of ${ROUND_QUESTIONS}` : ""})
        </button>
      </div>
      {tab === "run" ? (
        <Presenter activity={a} view={view} run={run} players={players} serverNow={serverNow} onEdit={() => setTab("questions")} />
      ) : (
        <QuestionBank activity={a} view={view} run={run} />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Presenter view

function Presenter({ activity: a, view, run, players, serverNow, onEdit }: Props & { onEdit: () => void }) {
  const questions = view.questions[a.id] ?? [];
  const revealed = new Set(view.revealedQuestions[a.id] ?? []);
  const live = view.quiz && view.quiz.activityId === a.id ? view.quiz : null;
  const q = live && live.index >= 0 ? questions[live.index] : undefined;
  // After going back to an earlier question, "next" carries on from the first question not played yet.
  const nextIndex = live ? questions.findIndex((x, i) => i > live.index && !revealed.has(x.id)) : questions.findIndex((x) => !revealed.has(x.id));
  const next = nextIndex >= 0 ? questions[nextIndex] : undefined;
  // The played question before this one (not a title card or a Who's who?), to go back to.
  const back = live
    ? [...questions.slice(0, Math.max(0, live.index))].map((x, i) => ({ x, i })).reverse().find(({ x }) => revealed.has(x.id) && x.type !== "section" && x.type !== "match")
    : undefined;
  const number = (i: number) => questions.slice(0, i + 1).filter((x) => x.type !== "section").length;
  const wentBack = !!live && questions.slice(live.index + 1).some((x) => revealed.has(x.id));
  useTicker(250, live?.phase === "open");

  if (!questions.length) {
    return (
      <div className="callout">
        <p>This quiz has no questions yet.</p>
        <button className="btn btn--small btn--secondary" onClick={onEdit}>
          Add questions
        </button>
      </div>
    );
  }

  if (!live) {
    const played = questions.filter((x) => revealed.has(x.id)).length;
    return (
      <div className="presenter">
        <p className="host__muted">
          {questions.filter((x) => x.type !== "section").length} questions{played ? `, ${played} played so far` : ""}.
        </p>
        <button className="btn btn--primary" disabled={view.draw.phase !== "complete"} onClick={() => run("quiz.start", { activityId: a.id })}>
          {played ? "Put the quiz back on the TV" : "Start the quiz on the TV"}
        </button>
        {view.draw.phase !== "complete" && <p className="host__muted">You can start it once the teams are drawn.</p>}
      </div>
    );
  }

  const kind = view.quiz?.question?.id === q?.id ? (view.quiz?.kind ?? a.kind) : a.kind;
  const total =
    view.draw.phase === "complete"
      ? view.quiz?.question?.match
        ? 1
        : kind === "team"
          ? view.teams.length
          : view.teams.reduce((n, t) => n + t.memberIds.length, 0)
      : 0;
  const left = live.endsAt ? live.endsAt - serverNow() : null;

  return (
    <div className="presenter">
      {live.phase === "intro" || !q ? (
        <div className="presenter__card">
          <p className="presenter__meta">The TV shows the round's title. Open the first question when everyone's ready.</p>
          {next && <NextUp q={next} number={questions.slice(0, live.index + 2).filter((x) => x.type !== "section").length} />}
        </div>
      ) : (
        <div className="presenter__card">
          <div className="presenter__meta">
            <span>
              {q.type === "section"
                ? "Section"
                : `Question ${questions.slice(0, live.index + 1).filter((x) => x.type !== "section").length} of ${questions.filter((x) => x.type !== "section").length} · ${QUESTION_TYPE_LABEL[q.type]}`}
              {q.solo ? " · everyone answers on their own" : ""}
            </span>
            <span className={`phase phase--${live.phase}`}>
              {q.type === "section" ? "On the TV" : live.phase === "open" ? (left !== null ? `Open · ${formatClock(left)}` : live.pausedMs != null ? `Open · ⏸ paused at ${formatClock(live.pausedMs)}` : "Open · no timer") : live.phase === "closed" ? "Answers closed" : "Answer revealed"}
            </span>
          </div>
          <QuestionBody q={q} view={view} showAnswer />
          {q.videoId && (
            <button className="btn btn--small btn--secondary" onClick={() => run("video.play", { videoId: q.videoId, activityId: a.id }, "Playing the clip on the TV")}>
              ▶ Play the clip again
            </button>
          )}
          {(q.notes || q.fact) && (
            <div className="presenter__notes">
              {q.notes && (
                <p>
                  <strong>Your notes:</strong> {q.notes}
                </p>
              )}
              {q.fact && (
                <p>
                  <strong>Fun fact to share:</strong> {q.fact}
                </p>
              )}
            </div>
          )}
          <div className="presenter__actions">
            {live.phase === "open" && (live.endsAt !== null || live.pausedMs != null) && (
              <button className={`btn ${live.pausedMs != null ? "btn--primary" : "btn--ghost"}`} onClick={() => run(live.pausedMs != null ? "timer.resume" : "timer.pause", {})}>
                {live.pausedMs != null ? "▶ Resume the timer" : "⏸ Pause the timer"}
              </button>
            )}
            {live.phase === "open" && (
              <button className="btn btn--secondary" onClick={() => run("quiz.close", { at: live.index })}>
                Close answers now
              </button>
            )}
            {live.phase === "closed" && view.quiz?.question?.match?.held && view.quiz.question.match.nextTeamId && (
              <button className="btn btn--primary" onClick={() => run("quiz.open", { at: live.index })}>
                Next: {teamName(view, view.quiz.question.match.nextTeamId)}'s turn (answers stay hidden)
              </button>
            )}
            {live.phase === "closed" && (
              <>
                <button
                  className={`btn ${view.quiz?.question?.match?.held && view.quiz.question.match.nextTeamId ? "btn--ghost" : "btn--primary"}`}
                  onClick={() => run("quiz.reveal", { at: live.index })}
                >
                  {view.quiz?.question?.match?.held
                    ? view.quiz.question.match.nextTeamId
                      ? "Reveal now (before every team has played)"
                      : "Reveal everyone's answers"
                    : "Reveal the answer"}
                </button>
                <button className="btn btn--ghost" onClick={() => run("quiz.reopen", { seconds: 15, at: live.index }, "Reopened for 15 seconds")}>
                  Reopen for 15 seconds
                </button>
                <button className="btn btn--ghost" onClick={() => run("quiz.reopen", { seconds: 30, at: live.index }, "Reopened for 30 seconds")}>
                  Reopen for 30 seconds
                </button>
              </>
            )}
          </div>
          {q.type === "match" && <MatchPanel view={view} run={run} />}
          {q.type !== "section" && <Answers view={view} activity={a} q={q} players={players} total={total} run={run} phase={live.phase} />}
        </div>
      )}

      {live.phase === "revealed" && q && q.type !== "section" && q.type !== "match" && (
        <p className="presenter__reopen">
          Someone missed it?{" "}
          <button
            className="btn btn--small btn--ghost"
            onClick={() => run("quiz.reopen", { seconds: 15, at: live.index }, "Reopened for 15 seconds. Reveal again to re-score it.")}
          >
            Reopen for 15 seconds
          </button>{" "}
          <span className="host__muted">Takes back the reveal and its points; reveal again when they're in.</span>
        </p>
      )}
      {live.phase === "revealed" && q && (
        <div className="presenter__actions">
          {view.quiz?.question?.match?.nextRevealTeamId ? (
            <button className="btn btn--primary" onClick={() => run("quiz.open", { at: live.index })}>
              Show {teamName(view, view.quiz.question.match.nextRevealTeamId)}'s answers
            </button>
          ) : view.quiz?.question?.match?.nextTeamId ? (
            <button className="btn btn--primary" onClick={() => run("quiz.open", { at: live.index })}>
              Next: {teamName(view, view.quiz.question.match.nextTeamId)}'s turn
            </button>
          ) : next ? (
            <button className="btn btn--primary" onClick={() => run("quiz.open", { at: live.index })}>
              {next.type === "section"
                ? `${wentBack ? "Carry on: " : ""}Show the section: ${next.prompt}`
                : `${wentBack ? "Carry on: open" : "Open"} question ${questions.slice(0, nextIndex + 1).filter((x) => x.type !== "section").length}`}
            </button>
          ) : (
            <button className="btn btn--primary" onClick={() => run("results.show", { activityId: a.id })}>
              Show the round results on the TV
            </button>
          )}
        </div>
      )}
      {back && live.phase !== "open" && (
        <p className="presenter__back">
          <button className="btn btn--small btn--ghost" onClick={() => run("quiz.revisit", { index: back.i }, `Back to question ${number(back.i)}`)}>
            ← Back to question {number(back.i)}
          </button>{" "}
          <span className="host__muted">Its answer goes back on the TV, to re-mark answers or reopen it.</span>
        </p>
      )}
      {live.phase === "revealed" && next && !view.quiz?.question?.match?.nextTeamId && !view.quiz?.question?.match?.nextRevealTeamId && <NextUp q={next} number={questions.slice(0, nextIndex + 1).filter((x) => x.type !== "section").length} />}

      <details className="presenter__list">
        <summary>All questions</summary>
        <ol className="qlist">
          {questions.map((x, i) => (
            <li key={x.id} className={`qlist__row${live.index === i ? " is-current" : ""}`}>
              <span className="qlist__num">{i + 1}</span>
              <span className="qlist__prompt">{x.prompt}</span>
              <span className="host__muted">{revealed.has(x.id) ? "played" : ""}</span>
              {revealed.has(x.id) && x.type !== "section" && x.type !== "match" && live.index !== i && (
                <button className="btn btn--small btn--ghost" disabled={live.phase === "open"} onClick={() => run("quiz.revisit", { index: i }, `Back to question ${number(i)}`)}>
                  Go back to it
                </button>
              )}
              <button
                className="btn btn--small btn--ghost"
                disabled={live.phase === "open"}
                onClick={() => {
                  if (revealed.has(x.id) && !confirm(`Play question ${i + 1} again? Its answers and points will be cleared.`)) return;
                  run("quiz.open", { index: i });
                }}
              >
                {revealed.has(x.id) ? "Replay" : "Play now"}
              </button>
            </li>
          ))}
        </ol>
      </details>
    </div>
  );
}

function NextUp({ q, number }: { q: QuestionView; number: number }) {
  if (q.type === "section") {
    return (
      <div className="next-up">
        <p className="host__muted">Next: a section title card</p>
        <p className="next-up__prompt">§ {q.prompt}</p>
        {q.subtitle && <p className="host__muted">{q.subtitle}</p>}
      </div>
    );
  }
  return (
    <div className="next-up">
      <p className="host__muted">Next: question {number}</p>
      <p className="next-up__prompt">{q.type === "whowrote" ? "Who wrote this? (a secret fact)" : q.prompt}</p>
      <p className="host__muted">Answer: {answerText(q)}</p>
    </div>
  );
}

/** "Who's who?" while it's on: the team answering (changeable until they answer) and who's behind each item. */
function teamName(view: HostView, id: string): string {
  const t = view.teams.find((x) => x.id === id);
  return t ? teamDisplayName(t) : "The next team";
}

function MatchPanel({ view, run }: { view: HostView; run: Run }) {
  const code = useContext(EventCodeContext);
  const qz = view.quiz;
  const m = qz?.question?.match;
  const key = view.quizMatchKey;
  if (!qz || !m || !key) return null;
  const name = (id: string) => view.roster.find((p) => p.id === id)?.name ?? "?";
  const canChange = qz.phase === "open" && !view.quizAnswers.some((x) => x.answererId === m.teamId);
  return (
    <div className="match-key">
      <label className="field field--inline">
        <span className="field__label">
          Turn {m.turn} of {m.turns}:
        </span>
        <select
          className="input"
          value={m.teamId}
          disabled={!canChange}
          onChange={(e) => run("quiz.matchTeam", { teamId: e.target.value, at: qz.index })}
        >
          {view.teams.map((t) => (
            <option key={t.id} value={t.id} disabled={t.id !== m.teamId && m.playedTeamIds.includes(t.id)}>
              {teamDisplayName(t)}
              {t.id !== m.teamId && m.playedTeamIds.includes(t.id) ? " (had a turn)" : ""}
            </option>
          ))}
        </select>
        {canChange && <span className="host__muted">Changing it picks fresh guests.</span>}
      </label>
      <ol className="match-key__list">
        {m.items.map((it, i) => (
          <li key={i}>
            <span className="qbody__letter">{OPTION_LETTERS[i]}</span>
            {it.imageId ? <img src={imageUrl(it.imageId, code)} alt="" /> : <span className="match-key__text">{it.text}</span>}
            <strong>{name(key[i])}</strong>
          </li>
        ))}
      </ol>
    </div>
  );
}

/** A guest's secret fact and who wrote it, for "Who wrote this?" questions. */
/** How many guests have each kind of survey answer a "Who's who?" can show. */
export function matchAvailable(view: HostView, source: MatchSource): number {
  return view.roster.filter((p) => {
    if (p.isTest || p.status === "pending") return false;
    const qn = view.questionnaires[p.id];
    if (source === "fact") return !!qn?.facts.length;
    if (source === "screen") return qn?.screenMinutes != null;
    if (source === "baby" || source === "oldest") return !!p.snaps[source];
    const custom = EVENT.survey.custom.find((q) => q.id === source);
    return custom?.kind === "text" ? !!qn?.custom?.[source]?.trim() : !!p.snaps[source];
  }).length;
}

/** The survey items this event asks for, and so the ones a "Who's who?" can use: built-in ones, then the host's own. */
function matchChoices(): MatchSource[] {
  const sv = EVENT.survey;
  const builtIn = MATCH_SOURCES.filter((k) => (k === "fact" ? sv.facts : sv[k]));
  return [...builtIn, ...sv.custom.map((q) => q.id)];
}

function sourceLabel(k: MatchSource): string {
  return matchSourceLabel(k, EVENT.survey);
}

function MatchFields(props: {
  view: HostView;
  source: MatchSource;
  setSource: (s: MatchSource) => void;
  count: string;
  setCount: (c: string) => void;
  bonus: string;
  setBonus: (b: string) => void;
}) {
  const { view, source } = props;
  return (
    <fieldset className="choice">
      <legend className="choice__legend">Match up</legend>
      <div className="segmented" role="radiogroup" aria-label="What to match">
        {[...new Set([...matchChoices(), source])].map((k) => (
          <button type="button" key={k} role="radio" aria-checked={source === k} className={source === k ? "is-selected" : ""} onClick={() => props.setSource(k)}>
            {sourceLabel(k)} ({matchAvailable(view, k)})
          </button>
        ))}
      </div>
      <label className="field field--inline">
        <span className="field__label">How many to show</span>
        <input className="input input--small input--num" type="number" min={1} max={MAX_MATCH_ITEMS} value={props.count} onChange={(e) => props.setCount(e.target.value)} />
      </label>
      <label className="field field--inline">
        <span className="field__label">Bonus for getting them all right</span>
        <input className="input input--small input--num" type="number" min={0} value={props.bonus} onChange={(e) => props.setBonus(e.target.value)} />
      </label>
      <p className="host__muted">
        Every team takes a turn on this one question, one after another, each with its own set: {sourceLabel(source).toLowerCase()} from guests
        on the other teams only, picked at the start of the turn, so nothing gives the answer away. The team matches each one to a name, scoring the
        question's points for each right match. Nothing is revealed until every team has played (or later teams would know who's who), then the
        answers are shown team by team before the quiz moves on.
      </p>
    </fieldset>
  );
}

export function factLookup(view: HostView, factId: string | null) {
  if (!factId) return null;
  for (const [playerId, qn] of Object.entries(view.questionnaires)) {
    const f = qn.facts.find((x) => x.id === factId);
    if (f) return { text: f.text, writer: view.roster.find((p) => p.id === playerId)?.name ?? "A guest" };
  }
  return null;
}

const POLL_KIND_LABEL: Record<PollOptionsKind, string> = { custom: "Your own options", players: "A guest", teams: "A team" };

function QuestionBody({ q, view, showAnswer }: { q: QuestionView; view: HostView; showAnswer?: boolean }) {
  const code = useContext(EventCodeContext);
  const fact = q.type === "whowrote" ? factLookup(view, q.factId) : null;
  const videoName = q.videoId ? view.videos.find((v) => v.id === q.videoId)?.name : null;
  if (q.type === "section") {
    return (
      <div className="qbody">
        {q.imageId && <img className="qbody__image" src={imageUrl(q.imageId, code)} alt="" />}
        <div className="qbody__text">
          <p className="qbody__prompt">§ {q.prompt}</p>
          {q.subtitle && <p className="host__muted">{q.subtitle}</p>}
          <p className="host__muted">A section title card. Introduce it, then open the next question.</p>
        </div>
      </div>
    );
  }
  return (
    <div className="qbody">
      {q.imageId && <img className="qbody__image" src={imageUrl(q.imageId, code)} alt="" />}
      <div className="qbody__text">
        {videoName && <p className="host__muted">🎬 Plays first on the TV: {videoName}</p>}
        <p className="qbody__prompt">{q.type === "whowrote" ? `“${fact?.text ?? "(this fact has been removed)"}”` : q.prompt}</p>
        {q.type === "whowrote" && showAnswer && fact && (
          <p className="qbody__answer">
            Written by <strong>{fact.writer}</strong>. Their team can't score on this one.
          </p>
        )}
        {q.type === "match" && (
          <p className="host__muted">
            {sourceLabel(q.matchSource)}: every team takes a turn matching {q.matchCount} from the other teams
            {q.bonus ? ` · +${q.bonus} for all of them` : ""}
          </p>
        )}
        {q.type === "facemash" && showAnswer && (
          <p className="qbody__answer">
            In it: <strong>{[...q.pickNames, ...(q.accepted[0] ? [q.accepted[0]] : [])].join(" + ")}</strong>
            {q.bonus ? ` · +${q.bonus} for all of them` : ""}
          </p>
        )}
        {q.type === "poll" && (
          <>
            <p className="host__muted">
              Guests vote for: {POLL_KIND_LABEL[q.optionsKind]}
              {q.optionsKind === "teams" ? " (and the House)" : ""}. Each vote with the most popular answer scores.
            </p>
            {q.oddsFor && (
              <p className="qbody__odds">
                🎲 {q.oddsOpen ? "Openly sets (no points)" : "Secretly sets"} the odds for <strong>{view.activities.find((x) => x.id === q.oddsFor)?.name ?? "a game"}</strong>:{" "}
                {(q.oddsTiers ?? []).map((t) => `${t.name} +${t.bonus}`).join(" · ")}
              </p>
            )}
            {q.optionsKind === "custom" && (
              <ol className="qbody__options">
                {q.options.map((o, i) => (
                  <li key={i}>{o}</li>
                ))}
              </ol>
            )}
          </>
        )}
        {(q.type === "choice" || q.type === "truefalse") && (
          <ol className="qbody__options">
            {q.options.map((o, i) => (
              <li key={i} className={showAnswer && i === q.correctIndex ? "is-correct" : ""}>
                <span className="qbody__letter">{q.type === "choice" ? OPTION_LETTERS[i] : ""}</span> {o}
              </li>
            ))}
          </ol>
        )}
        {showAnswer && (q.type === "number" || q.type === "text") && (
          <p className="qbody__answer">
            Answer: <strong>{q.type === "number" ? formatNumber(q.numberAnswer ?? 0) : q.accepted.join(" / ")}</strong>
          </p>
        )}
      </div>
    </div>
  );
}

function Answers({
  view,
  activity: a,
  q,
  players,
  total,
  run,
  phase,
}: {
  view: HostView;
  activity: ActivityView;
  q: QuestionView;
  players: Map<string, HostPlayer>;
  total: number;
  run: Run;
  phase: string;
}) {
  const teams = new Map(view.teams.map((t) => [t.id, t]));
  const answers = view.quizAnswers;
  const kind = view.quiz?.kind ?? a.kind;
  const name = (ans: HostQuizAnswer) => {
    if (kind === "team") {
      const t = teams.get(ans.answererId);
      return t ? teamDisplayName(t) : "A team";
    }
    return players.get(ans.answererId)?.name ?? "A guest";
  };
  const choices = view.quiz?.question?.choices ?? [];
  const mashShown = (ans: HostQuizAnswer) => {
    try {
      const v = JSON.parse(ans.value) as { guests: string[]; celebrity: string };
      const names = v.guests;
      return [...names, ...(v.celebrity ? [`“${v.celebrity}”`] : [])].join(" + ");
    } catch {
      return ans.value;
    }
  };
  const matchShown = (ans: HostQuizAnswer) => {
    try {
      const picks = JSON.parse(ans.value) as string[];
      return picks.map((id, i) => `${OPTION_LETTERS[i]}: ${id ? (players.get(id)?.name ?? "?") : "–"}`).join(", ");
    } catch {
      return ans.value;
    }
  };
  const shown = (ans: HostQuizAnswer) =>
    q.type === "match"
      ? `${matchShown(ans)} (${ans.detail}${ans.points ? `, ${ans.points} pts` : ""})`
      : q.type === "facemash"
      ? `${mashShown(ans)}${ans.detail ? ` (${ans.detail}${ans.points ? `, ${ans.points} pts` : ""})` : ""}`
      : VOTE_TYPES.includes(q.type)
      ? (choices.find((c) => c.key === ans.value)?.label ?? "?")
      : q.type === "choice" || q.type === "truefalse"
        ? `${q.type === "choice" ? `${OPTION_LETTERS[Number(ans.value)]}: ` : ""}${q.options[Number(ans.value)] ?? "?"}`
        : q.type === "number"
          ? formatNumber(Number(ans.value))
          : ans.value;
  const toReview = answers.filter((x) => x.auto === "close" && x.override === null).length;

  return (
    <div className="answers">
      <p className="answers__count">
        {total === 1 && view.quiz?.question?.match ? (answers.some((x) => x.answererId === view.quiz!.question!.match!.teamId) ? "The team has answered" : "Waiting for the team") : `${answers.length} of ${total} ${kind === "team" ? "teams" : "players"} answered`}
        {toReview > 0 && <span className="tag tag--warn">{toReview} to check</span>}
      </p>
      {answers.length > 0 && (
        <ul className="answers__list">
          {answers.map((ans) => {
            const team = kind === "team" ? teams.get(ans.answererId) : teams.get(players.get(ans.answererId)?.teamId ?? "");
            return (
              <li key={ans.answererId} className={`answers__row answers__row--${ans.correct ? "right" : ans.auto === "close" && ans.override === null ? "close" : "wrong"}`} style={team ? teamStyle(team) : undefined}>
                <span className="answers__who">{name(ans)}</span>
                <span className={`answers__value${q.type === "facemash" ? " answers__value--long" : ""}`}>{phase === "open" && q.type !== "text" && q.type !== "number" && q.type !== "facemash" && q.type !== "match" ? "Answered" : shown(ans)}</span>
                <span className="answers__mark">
                  {q.type === "match"
                    ? ans.auto === "correct"
                      ? "All right"
                      : ""
                    : q.type === "facemash"
                    ? ans.override !== null
                      ? `Celebrity marked ${ans.override ? "right" : "wrong"}`
                      : ans.auto === "close"
                        ? "Celebrity close: check it"
                        : ans.auto === "correct"
                          ? "All right"
                          : ""
                    : ans.override !== null
                      ? ans.override
                        ? "Marked right"
                        : "Marked wrong"
                      : ans.auto === "correct"
                        ? "Right"
                        : ans.auto === "close"
                          ? "Close: check it"
                          : "Wrong"}
                </span>
                {q.type !== "match" && (
<span className="answers__buttons">
                  <button className="btn btn--small btn--ghost" aria-pressed={ans.override === true} onClick={() => run("quiz.mark", { answererId: ans.answererId, correct: true })} aria-label={q.type === "facemash" ? `Mark ${name(ans)}'s celebrity right` : `Mark ${name(ans)} right`}>
                    ✓
                  </button>
                  <button className="btn btn--small btn--ghost" aria-pressed={ans.override === false} onClick={() => run("quiz.mark", { answererId: ans.answererId, correct: false })} aria-label={q.type === "facemash" ? `Mark ${name(ans)}'s celebrity wrong` : `Mark ${name(ans)} wrong`}>
                    ✗
                  </button>
                  {ans.override !== null && (
                    <button className="btn btn--small btn--ghost" onClick={() => run("quiz.mark", { answererId: ans.answererId, correct: null })}>
                      Auto
                    </button>
                  )}
                </span>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Writing the quiz

function QuestionBank({ activity: a, view, run }: { activity: ActivityView; view: HostView; run: Run }) {
  const questions = view.questions[a.id] ?? [];
  const [editing, setEditing] = useState<string | "new" | null>(null);
  const [importing, setImporting] = useState(false);
  const [copying, setCopying] = useState(false);
  const onTv = view.stage.screen === "quiz" && view.quiz?.activityId === a.id;
  // The other quiz rounds a question can move to, in running order first.
  const otherRounds = view.activities
    .filter((x) => x.format === "quiz" && x.id !== a.id && !x.hidden)
    .sort((x, y) => (view.runSheet.indexOf(x.id) + 1 || 999) - (view.runSheet.indexOf(y.id) + 1 || 999));

  // Numbers count questions only: section dividers sit between them, unnumbered.
  const numberOf = (i: number) => questions.slice(0, i + 1).filter((x) => x.type !== "section").length;
  const realCount = questions.filter((x) => x.type !== "section").length;

  if (editing) {
    const q = editing === "new" || editing === "new-section" ? undefined : questions.find((x) => x.id === editing);
    return (
      <QuestionForm
        activity={a}
        view={view}
        question={q}
        number={q ? numberOf(questions.indexOf(q)) : realCount + 1}
        run={run}
        onDone={() => setEditing(null)}
        startAs={editing === "new-section" ? "section" : undefined}
      />
    );
  }
  if (importing) return <ImportForm activity={a} run={run} onDone={() => setImporting(false)} />;
  if (copying) return <CopyFromEvent activity={a} onDone={() => setCopying(false)} />;

  return (
    <div className="bank">
      <div className="bank__actions">
        <button className="btn btn--primary btn--small" onClick={() => setEditing("new")}>
          Add a question
        </button>
        <button className="btn btn--secondary btn--small" onClick={() => setEditing("new-section")}>
          Add a section divider
        </button>
        <button className="btn btn--secondary btn--small" onClick={() => setImporting(true)}>
          Paste from a spreadsheet
        </button>
        <button className="btn btn--secondary btn--small" onClick={() => setCopying(true)}>
          Copy from another event
        </button>
      </div>
      {view.runSheet.includes(a.id) && (
        <p className={`host__muted bank__count${realCount === ROUND_QUESTIONS ? " is-full" : ""}`}>
          {realCount} of {ROUND_QUESTIONS} questions written
          {realCount > ROUND_QUESTIONS ? ` (${realCount - ROUND_QUESTIONS} more than planned)` : ""}
        </p>
      )}
      {questions.length === 0 ? (
        <p className="host__muted">No questions yet. Guests never see them until you open each one during the game.</p>
      ) : (
        <ol className="qlist">
          {questions.map((q, i) => (
            <li key={q.id} className={`qlist__row${q.type === "section" ? " qlist__row--section" : ""}`}>
              <span className="qlist__num">{q.type === "section" ? "§" : numberOf(i)}</span>
              <span className="qlist__prompt">
                {q.type === "whowrote" ? `“${factLookup(view, q.factId)?.text ?? "(fact removed)"}”` : q.prompt}
                <span className="host__muted qlist__detail">
                  {QUESTION_TYPE_LABEL[q.type]}
                  {q.type === "section" ? (q.subtitle ? ` · ${q.subtitle}` : "") : " · "}
                  {q.type === "section" ? null : q.type === "whowrote"
                    ? `written by ${factLookup(view, q.factId)?.writer ?? "?"}`
                    : q.type === "facemash"
                      ? [...q.pickNames, ...(q.accepted[0] ? [q.accepted[0]] : [])].join(" + ")
                      : answerText(q)}
                  {q.solo ? " · everyone answers" : ""}
                  {q.imageId ? " · photo" : ""}
                  {q.videoId ? " · video" : ""}
                </span>
              </span>
              <span className="qlist__tools">
                <button className="btn btn--small btn--ghost" disabled={i === 0 || onTv} onClick={() => run("quiz.question.move", { activityId: a.id, questionId: q.id, direction: "up" })} aria-label="Move up">
                  ↑
                </button>
                <button className="btn btn--small btn--ghost" disabled={i === questions.length - 1 || onTv} onClick={() => run("quiz.question.move", { activityId: a.id, questionId: q.id, direction: "down" })} aria-label="Move down">
                  ↓
                </button>
                <button className="btn btn--small btn--ghost" onClick={() => setEditing(q.id)}>
                  Edit
                </button>
                {otherRounds.length > 0 && (
                  <details className="menu">
                    <summary className="btn btn--small btn--ghost" aria-label={`Move question ${i + 1} to another round`}>
                      Move to…
                    </summary>
                    <div className="menu__list">
                      {otherRounds.map((r) => (
                        <button
                          key={r.id}
                          className="menu__item"
                          onClick={(e) => {
                            (e.currentTarget.closest("details") as HTMLDetailsElement | null)?.removeAttribute("open");
                            void run("quiz.question.transfer", { activityId: a.id, questionId: q.id, toActivityId: r.id }, `Moved to the end of ${r.name}`);
                          }}
                        >
                          {r.name} ({view.questions[r.id]?.length ?? 0} questions)
                        </button>
                      ))}
                    </div>
                  </details>
                )}
                <button
                  className="btn btn--small btn--ghost"
                  onClick={() => {
                    if (confirm(q.type === "section" ? `Delete the section "${q.prompt}"?` : `Delete question ${numberOf(i)}?`)) run("quiz.question.delete", { activityId: a.id, questionId: q.id });
                  }}
                >
                  Delete
                </button>
              </span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

function QuestionForm({
  activity: a,
  view,
  question,
  number,
  run,
  onDone,
  startAs,
}: {
  activity: ActivityView;
  view: HostView;
  question?: QuestionView;
  number: number;
  run: Run;
  onDone: () => void;
  /** A new entry that starts as this type (a section divider). */
  startAs?: QuestionType;
}) {
  const code = useContext(EventCodeContext);
  const [type, setType] = useState<QuestionType>(question?.type ?? startAs ?? "choice");
  const section = type === "section";
  // Default lines (filled in when left empty) show as empty, so they follow the chosen type.
  const [prompt, setPrompt] = useState(
    question?.type === "whowrote" || (question?.type === "match" && MATCH_DEFAULT_PROMPTS.includes(question.prompt)) ? "" : (question?.prompt ?? ""),
  );
  const [matchSource, setMatchSource] = useState<MatchSource>(question?.matchSource ?? (EVENT.survey.baby ? "baby" : "fact"));
  const [matchCount, setMatchCount] = useState(String(question?.matchCount ?? 4));
  const [options, setOptions] = useState<string[]>(question?.type === "choice" || question?.type === "poll" ? question.options : ["", "", "", ""]);
  const [optionsKind, setOptionsKind] = useState<PollOptionsKind>(question?.optionsKind ?? "custom");
  // Odds: a team poll can secretly set the odds for a later Beat the House game.
  const [oddsFor, setOddsFor] = useState<string>(question?.oddsFor ?? "");
  const [oddsOpen, setOddsOpen] = useState<boolean>(question?.oddsOpen ?? false);
  const [oddsTiers, setOddsTiers] = useState<OddsTier[]>(question?.oddsTiers ?? ODDS_PRESETS[0].tiers.map((x) => ({ ...x })));
  const [factId, setFactId] = useState<string>(question?.factId ?? "");
  const [videoId, setVideoId] = useState<string>(question?.videoId ?? "");
  const [videoPause, setVideoPause] = useState(question?.videoPause != null ? String(question.videoPause) : "");
  const [subtitle, setSubtitle] = useState(question?.subtitle ?? "");
  const [pickNames, setPickNames] = useState<string[]>(question?.pickNames ?? []);
  const [bonus, setBonus] = useState(question?.bonus != null ? String(question.bonus) : "2");
  const [answerImageId, setAnswerImageId] = useState<string | null>(question?.answerImageId ?? null);
  const answerFile = useRef<HTMLInputElement>(null);
  const [originals, setOriginals] = useState<MashOriginal[]>(question?.originals ?? []);
  const [originalFor, setOriginalFor] = useState<string | null>(null);
  const [correct, setCorrect] = useState(question?.correctIndex ?? 0);
  // Multiple choice: a clip for each option, played side by side on the TV.
  const [clips, setClips] = useState<string[]>(() => {
    const c = question?.optionClips ?? [];
    return (question?.type === "choice" ? question.options : ["", "", "", ""]).map((_, i) => c[i] ?? "");
  });
  const [withClips, setWithClips] = useState(!!question?.optionClips?.some(Boolean));
  const [clipPause, setClipPause] = useState(question?.clipPause != null ? String(question.clipPause) : "");
  const [numberAnswer, setNumberAnswer] = useState(question?.numberAnswer !== null && question?.numberAnswer !== undefined ? String(question.numberAnswer) : "");
  const [accepted, setAccepted] = useState((question?.accepted ?? []).join("\n"));
  const [imageId, setImageId] = useState<string | null>(question?.imageId ?? null);
  // Every section divider in any round, once each: pick one to add the same divider here.
  const savedSections = useMemo(() => {
    const seen = new Map<string, { prompt: string; subtitle: string; imageId: string | null; rounds: string[] }>();
    for (const act of view.activities) {
      for (const q of view.questions[act.id] ?? []) {
        if (q.type !== "section") continue;
        const key = `${q.prompt.trim().toLowerCase()}|${q.subtitle}|${q.imageId ?? ""}`;
        const s = seen.get(key) ?? { prompt: q.prompt, subtitle: q.subtitle, imageId: q.imageId ?? null, rounds: [] };
        if (!s.rounds.includes(act.name)) s.rounds.push(act.name);
        seen.set(key, s);
      }
    }
    return [...seen.values()].sort((a, b) => a.prompt.localeCompare(b.prompt));
  }, [view.activities, view.questions]);
  const [points, setPoints] = useState(question?.points != null ? String(question.points) : "");
  const [solo, setSolo] = useState(question?.solo ?? false);
  // Guests' baby photos and oldest photos, to use as a question's picture.
  const surveyPhotos = view.roster.flatMap((p) =>
    Object.entries(p.snaps).flatMap(([kind, id]) => (id ? [{ id, kind, name: p.name }] : [])),
  ).sort((x, y) => x.name.localeCompare(y.name));
  // Polls are always everyone-on-their-own; only closest-number questions have the choice.
  const canSolo = a.kind === "team" && SOLO_TYPES.includes(type) && type !== "poll";
  const [seconds, setSeconds] = useState(question?.seconds != null ? String(question.seconds) : "");
  const [notes, setNotes] = useState(question?.notes ?? "");
  const [fact, setFact] = useState(question?.fact ?? "");
  const [busy, setBusy] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const file = useRef<HTMLInputElement>(null);

  const upload = async (f: File | undefined, set: (id: string) => void = setImageId) => {
    if (!f) return;
    setBusy(true);
    setUploadError(null);
    try {
      set(await uploadQuizImage(f));
    } catch (e) {
      setUploadError((e as Error).message);
    } finally {
      setBusy(false);
      if (file.current) file.current.value = "";
      if (answerFile.current) answerFile.current.value = "";
    }
  };

  // Everyone in the mash, in order, then any celebrity (the first spelling given).
  const celebrity = type === "facemash" ? accepted.split("\n").map((x) => x.trim()).find(Boolean) : undefined;
  const mashPeople = type === "facemash" ? [...pickNames, ...(celebrity ? [celebrity] : [])] : [];

  const submit = async (e: FormEvent, another: boolean) => {
    e.preventDefault();
    setBusy(true);
    const filled = options.map((o) => o.trim());
    const kept = filled.filter(Boolean);
    const correctText = filled[correct];
    const res = await run(
      "quiz.question.save",
      {
        activityId: a.id,
        questionId: question?.id,
        question: {
          type,
          prompt,
          options: kept,
          correctIndex: type === "choice" ? Math.max(0, kept.indexOf(correctText)) : correct,
          numberAnswer,
          accepted: accepted.split("\n"),
          imageId,
          videoId: videoId || null,
          videoPause: videoId && videoPause !== "" ? Number(videoPause) : null,
          subtitle,
          // Each kept option's clip, in order.
          optionClips: type === "choice" && withClips ? options.map((o, i) => (o.trim() ? (clips[i] ?? "") : null)).filter((x) => x !== null) : [],
          clipPause: type === "choice" && withClips && clipPause !== "" ? Number(clipPause) : null,
          optionsKind,
          oddsFor: type === "poll" && optionsKind === "teams" && oddsFor ? oddsFor : null,
          oddsTiers: type === "poll" && optionsKind === "teams" && oddsFor ? oddsTiers : null,
          oddsOpen: type === "poll" && optionsKind === "teams" && !!oddsFor && oddsOpen,
          factId: factId || null,
          pickNames,
          matchSource,
          matchCount: Number(matchCount) || 4,
          bonus: bonus === "" ? null : Number(bonus),
          answerImageId,
          originals,
          solo: type === "poll" || (canSolo && solo),
          points: points === "" ? null : Number(points),
          seconds: seconds === "" ? null : Number(seconds),
          notes,
          fact,
        },
      },
      question ? "Question saved" : "Question added",
    );
    setBusy(false);
    if (res === undefined) return;
    if (another && !question) {
      setPrompt("");
      setOptions(["", "", "", ""]);
      setCorrect(0);
      setNumberAnswer("");
      setAccepted("");
      setImageId(null);
      setVideoId("");
      setFactId("");
      setPickNames([]);
      setAnswerImageId(null);
      setOriginals([]);
      setNotes("");
      setFact("");
    } else onDone();
  };

  return (
    <form className="qform" onSubmit={(e) => submit(e, false)}>
      <h4 className="qform__title">{section ? (question ? "Edit section" : "New section") : question ? `Edit question ${number}` : `New question ${number}`}</h4>
      {section && (
        <p className="host__muted">
          A title card on the TV between questions, e.g. "How well do you know the House?" or "Time for a poll". Not a question: nothing to
          answer, not numbered, no points. On the night it comes up full screen, and your next press opens the question after it.
        </p>
      )}
      {!section && <div className="segmented segmented--scroll" role="radiogroup" aria-label="Question type">
        {(Object.keys(QUESTION_TYPE_LABEL) as QuestionType[]).filter((t) => t !== "section").map((t) => (
          <button
            type="button"
            key={t}
            role="radio"
            aria-checked={type === t}
            className={type === t ? "is-selected" : ""}
            onClick={() => {
              setType(t);
              if (t === "truefalse" && correct > 1) setCorrect(0);
            }}
          >
            {QUESTION_TYPE_LABEL[t]}
          </button>
        ))}
      </div>}
      {!section && <p className="segmented__hint">Swipe sideways for more question types →</p>}
      {section && !question && savedSections.length > 0 && (
        <label className="field">
          <span className="field__label">Use a section you've made</span>
          <select
            className="input"
            value=""
            onChange={(e) => {
              const s = savedSections[Number(e.target.value)];
              if (!s) return;
              setPrompt(s.prompt);
              setSubtitle(s.subtitle);
              setImageId(s.imageId);
            }}
          >
            <option value="">New section…</option>
            {savedSections.map((s, i) => (
              <option key={i} value={i}>
                {s.prompt}
                {s.subtitle ? ` · ${s.subtitle}` : ""}
                {s.imageId ? " · photo" : ""} ({s.rounds.join(", ")})
              </option>
            ))}
          </select>
        </label>
      )}
      {type === "whowrote" ? (
        <FactPicker view={view} factId={factId} setFactId={setFactId} currentQuestionId={question?.id} />
      ) : (
        <label className="field">
          <span className="field__label">{section ? "Section title" : "Question"}</span>
          <textarea
            className="input input--area"
            rows={2}
            maxLength={QUESTION_MAX}
            value={prompt}
            placeholder={type === "facemash" ? "Who's in this face mash?" : type === "match" ? matchSourcePrompt(matchSource, EVENT.survey) : undefined}
            onChange={(e) => setPrompt(e.target.value)}
            required={type !== "facemash" && type !== "match"}
            autoFocus
          />
        </label>
      )}
      {section && (
        <label className="field">
          <span className="field__label">A line under the title (optional)</span>
          <input className="input" value={subtitle} maxLength={QUESTION_MAX} placeholder="e.g. Five questions about Jack and Finn" onChange={(e) => setSubtitle(e.target.value)} />
        </label>
      )}

      {type === "poll" && (
        <fieldset className="choice">
          <legend className="choice__legend">Teams vote for</legend>
          <div className="segmented" role="radiogroup" aria-label="Teams vote for">
            {(Object.keys(POLL_KIND_LABEL) as PollOptionsKind[]).map((k) => (
              <button type="button" key={k} role="radio" aria-checked={optionsKind === k} className={optionsKind === k ? "is-selected" : ""} onClick={() => setOptionsKind(k)}>
                {POLL_KIND_LABEL[k]}
              </button>
            ))}
          </div>
          {optionsKind === "custom" &&
            options.map((o, i) => (
              <div key={i} className="qform__option qform__option--plain">
                <span className="qbody__letter">{OPTION_LETTERS[i]}</span>
                <input className="input input--small" value={o} maxLength={OPTION_MAX} onChange={(e) => setOptions(options.map((x, j) => (j === i ? e.target.value : x)))} />
                {options.length > 2 && (
                  <button type="button" className="btn btn--small btn--ghost" aria-label={`Remove option ${OPTION_LETTERS[i]}`} onClick={() => setOptions(options.filter((_, j) => j !== i))}>
                    ✕
                  </button>
                )}
              </div>
            ))}
          {optionsKind === "custom" && options.length < MAX_OPTIONS && (
            <button type="button" className="btn btn--small btn--ghost" onClick={() => setOptions([...options, ""])}>
              Add an option
            </button>
          )}
          <p className="host__muted">
            {optionsKind === "players"
              ? "Every guest's photo and name appear as the choices."
              : optionsKind === "teams"
                ? "Every team appears as a choice, and so does the House. Guests can vote for their own team."
                : "Write the choices guests pick between."}{" "}
            Everyone votes on their own; each vote with the most popular answer scores.
          </p>
          {optionsKind === "teams" && view.settings.odds && (
            <OddsEditor view={view} round={a} questionId={question?.id ?? null} oddsFor={oddsFor} setOddsFor={setOddsFor} tiers={oddsTiers} setTiers={setOddsTiers} oddsOpen={oddsOpen} setOddsOpen={setOddsOpen} />
          )}
        </fieldset>
      )}

      {type === "choice" && (
        <fieldset className="choice">
          <legend className="choice__legend">Options (select the right one)</legend>
          {options.map((o, i) => (
            <div key={i} className="qform__option">
              <input type="radio" name="correct" checked={correct === i} onChange={() => setCorrect(i)} aria-label={`Option ${OPTION_LETTERS[i]} is right`} />
              <span className="qbody__letter">{OPTION_LETTERS[i]}</span>
              <input className="input input--small" value={o} maxLength={OPTION_MAX} onChange={(e) => setOptions(options.map((x, j) => (j === i ? e.target.value : x)))} />
              {withClips && (
                <select
                  className="input input--small"
                  aria-label={`Clip for option ${OPTION_LETTERS[i]}`}
                  value={clips[i] ?? ""}
                  onChange={(e) => setClips(options.map((_, j) => (j === i ? e.target.value : (clips[j] ?? ""))))}
                >
                  <option value="">No clip</option>
                  {view.videos.map((v) => (
                    <option key={v.id} value={v.id}>
                      🎬 {v.name}
                    </option>
                  ))}
                </select>
              )}
              {options.length > 2 && (
                <button
                  type="button"
                  className="btn btn--small btn--ghost"
                  aria-label={`Remove option ${OPTION_LETTERS[i]}`}
                  onClick={() => {
                    setOptions(options.filter((_, j) => j !== i));
                    setClips(clips.filter((_, j) => j !== i));
                    if (correct >= i && correct > 0) setCorrect(correct - 1);
                  }}
                >
                  ✕
                </button>
              )}
            </div>
          ))}
          {options.length < MAX_OPTIONS && (
            <button
              type="button"
              className="btn btn--small btn--ghost"
              onClick={() => {
                setOptions([...options, ""]);
                setClips([...clips, ""]);
              }}
            >
              Add an option
            </button>
          )}
          <label className="switch">
            <input type="checkbox" checked={withClips} disabled={!view.videos.length && !withClips} onChange={(e) => setWithClips(e.target.checked)} />
            <span>Play a clip for each option, side by side on the TV{view.videos.length ? "" : " (upload the clips under Videos first)"}</span>
          </label>
          {withClips && (
            <label className="field">
              <span className="field__label">Freeze them after (seconds)</span>
              <input
                className="input input--small"
                type="number"
                min={0.5}
                max={120}
                step={0.5}
                placeholder="Play through"
                value={clipPause}
                onChange={(e) => setClipPause(e.target.value)}
              />
              <span className="host__muted">
                All the clips start together, muted, and freeze here while teams answer. At the reveal they play on to the end. Leave blank to let
                them loop. Keep clips short and small: four at once is hard work for a TV.
              </span>
            </label>
          )}
        </fieldset>
      )}
      {type === "truefalse" && (
        <div className="segmented" role="radiogroup" aria-label="The right answer">
          <button type="button" role="radio" aria-checked={correct === 0} className={correct === 0 ? "is-selected" : ""} onClick={() => setCorrect(0)}>
            True
          </button>
          <button type="button" role="radio" aria-checked={correct === 1} className={correct === 1 ? "is-selected" : ""} onClick={() => setCorrect(1)}>
            False
          </button>
        </div>
      )}
      {type === "number" && (
        <label className="field field--inline">
          <span className="field__label">Right answer (the closest guess wins)</span>
          <input className="input input--small" inputMode="decimal" value={numberAnswer} onChange={(e) => setNumberAnswer(e.target.value)} required />
        </label>
      )}
      {type === "text" && (
        <label className="field">
          <span className="field__label">Accepted answers, one per line</span>
          <textarea className="input input--area" rows={3} maxLength={ANSWER_MAX * 6} value={accepted} onChange={(e) => setAccepted(e.target.value)} required />
          <span className="host__muted">Case, punctuation and a leading "the" don't matter. Near misses come to you to check.</span>
        </label>
      )}

      {type === "match" && (
        <MatchFields view={view} source={matchSource} setSource={setMatchSource} count={matchCount} setCount={setMatchCount} bonus={bonus} setBonus={setBonus} />
      )}

      {type === "facemash" && (
        <fieldset className="choice">
          <legend className="choice__legend">Who's in the mash (up to {MAX_MASH_GUESTS})</legend>
          <div className="mash-pick">
            {view.mashNames.map((n) => {
              const on = pickNames.includes(n);
              return (
                <label key={n} className={`mash-pick__guest${on ? " is-on" : ""}`}>
                  <input
                    type="checkbox"
                    checked={on}
                    disabled={!on && pickNames.length >= MAX_MASH_GUESTS}
                    onChange={() => setPickNames(on ? pickNames.filter((x) => x !== n) : [...pickNames, n])}
                  />
                  {n}
                </label>
              );
            })}
          </div>
          <MashNamesEditor view={view} run={run} />
          <label className="field">
            <span className="field__label">A celebrity too? Type them, with other spellings to accept, one per line (leave empty for none)</span>
            <textarea className="input input--area" rows={2} maxLength={ANSWER_MAX * 6} value={accepted} onChange={(e) => setAccepted(e.target.value)} />
            <span className="host__muted">Teams tick the names from the list, in any order. A point for each one right, plus the bonus for all of them.</span>
          </label>
          <label className="field field--inline">
            <span className="field__label">Bonus for getting everyone right</span>
            <input className="input input--small input--num" type="number" min={0} value={bonus} onChange={(e) => setBonus(e.target.value)} />
          </label>
          {mashPeople.length > 0 && (
            <div className="field">
              <span className="field__label">Original photos, shown above each name after everyone guesses</span>
              <ul className="mash-originals">
                {mashPeople.map((n) => {
                  const o = originals.find((x) => x.name === n);
                  return (
                    <li key={n} className="mash-originals__item">
                      {o ? <img src={imageUrl(o.imageId, code)} alt="" /> : <span className="mash-originals__empty" />}
                      <span className="mash-originals__name">{n}</span>
                      {o ? (
                        <button type="button" className="btn btn--small btn--ghost" onClick={() => setOriginals(originals.filter((x) => x.name !== n))}>
                          Remove
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="btn btn--small btn--ghost"
                          disabled={busy}
                          onClick={() => {
                            setOriginalFor(n);
                            answerFile.current?.click();
                          }}
                        >
                          {busy && originalFor === n ? "Uploading…" : "Add photo"}
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
          {answerImageId && (
            <div className="qform__picture">
              <img src={imageUrl(answerImageId, code)} alt="" />
              <button type="button" className="btn btn--small btn--ghost" onClick={() => setAnswerImageId(null)}>
                Remove the answer photo
              </button>
            </div>
          )}
          <input
            ref={answerFile}
            type="file"
            accept="image/*"
            hidden
            onChange={(e) => {
              const n = originalFor;
              if (n) upload(e.target.files?.[0], (id) => setOriginals((prev) => [...prev.filter((x) => x.name !== n), { name: n, imageId: id }]));
            }}
          />
        </fieldset>
      )}

      {/* Who's who? shows the guests' own photos: the question has no picture of its own. */}
      {type !== "match" && <div className="qform__picture">
        {imageId ? (
          <>
            <img src={imageUrl(imageId, code)} alt="" />
            <button type="button" className="btn btn--small btn--ghost" onClick={() => setImageId(null)}>
              Remove the photo
            </button>
          </>
        ) : (
          <>
            <button type="button" className="btn btn--small btn--ghost" disabled={busy} onClick={() => file.current?.click()}>
              {busy ? "Uploading…" : type === "facemash" ? "Add the face mash photo" : "Add a photo (shown on the TV and phones)"}
            </button>
            {surveyPhotos.length > 0 && type !== "facemash" && (
              <select className="input qform__survey-photo" value="" onChange={(e) => e.target.value && setImageId(e.target.value)} aria-label="Use a survey photo">
                <option value="">…or use a guest's survey photo</option>
                {[...new Set(surveyPhotos.map((x) => x.kind))].map((k) => (
                  <optgroup key={k} label={snapLabel(k, EVENT.survey)}>
                    {surveyPhotos
                      .filter((x) => x.kind === k)
                      .map((x) => (
                        <option key={x.id} value={x.id}>
                          {x.name}
                        </option>
                      ))}
                  </optgroup>
                ))}
              </select>
            )}
          </>
        )}
        <input ref={file} type="file" accept="image/*" hidden onChange={(e) => upload(e.target.files?.[0])} />
        {uploadError && <p className="form-error">{uploadError}</p>}
      </div>}
      {!section && <label className="field field--inline video-pick">
        <span className="field__label">Video clip (plays on the TV when the question opens; the timer starts after it)</span>
        <select className="input input--small" value={videoId} onChange={(e) => setVideoId(e.target.value)}>
          <option value="">None</option>
          {view.videos.map((v) => (
            <option key={v.id} value={v.id}>
              {v.name}
            </option>
          ))}
        </select>
        {!view.videos.length && <span className="host__muted">Upload clips in the Videos panel at the bottom of the page.</span>}
      </label>}
      {videoId && !section && (
        <label className="field">
          <span className="field__label">Pause it at (seconds), for "What happens next?"</span>
          <input
            className="input input--small"
            type="number"
            min={0.5}
            max={600}
            step={0.5}
            placeholder="Play it all first"
            value={videoPause}
            onChange={(e) => setVideoPause(e.target.value)}
          />
          <span className="host__muted">
            The clip plays full screen and freezes here, then the question comes up beside the frozen picture (the timer starts from the freeze). At
            the reveal it plays on to the end. Leave blank to play the whole clip before the question.
          </span>
        </label>
      )}

      {type === "poll" && a.kind === "team" && (
        <p className="host__muted qform__solo">
          Everyone votes on their own phone, so teammates can hedge or double down. Each vote with the majority scores {POLL_POINTS} for their team.
        </p>
      )}
      {canSolo && (
        <label className="check qform__solo">
          <input
            type="checkbox"
            checked={solo}
            onChange={(e) => {
              setSolo(e.target.checked);
              if (e.target.checked && type === "number" && points === "") setPoints("3");
            }}
          />
          <span>
            <strong>Everyone answers on their own</strong>
            <span className="host__muted">
              {" Each person guesses on their own phone. If either teammate is closest, the team scores the points once."}
            </span>
          </span>
        </label>
      )}
      {!section && <div className="qform__row">
        <label className="field field--inline">
          <span className="field__label">{type === "poll" ? "Points per vote with the majority" : canSolo && solo ? "Points for the team" : "Points"}</span>
          <input className="input input--small input--num" type="number" min={0} value={points} placeholder={String(type === "poll" ? POLL_POINTS : a.perCorrect)} onChange={(e) => setPoints(e.target.value)} />
        </label>
        <label className="field field--inline">
          <span className="field__label">Seconds (0 for no timer)</span>
          <input className="input input--small input--num" type="number" min={0} value={seconds} placeholder={String(a.questionSeconds)} onChange={(e) => setSeconds(e.target.value)} />
        </label>
      </div>}
      <label className="field">
        <span className="field__label">Notes for you (optional, never shown to guests)</span>
        <input className="input" value={notes} maxLength={500} onChange={(e) => setNotes(e.target.value)} />
      </label>
      {!section && <label className="field">
        <span className="field__label">Fun fact to read out after the answer (optional)</span>
        <input className="input" value={fact} maxLength={500} onChange={(e) => setFact(e.target.value)} />
      </label>}
      <div className="activity-form__actions">
        <button type="button" className="btn btn--ghost" onClick={onDone}>
          Cancel
        </button>
        {!question && (
          <button type="button" className="btn btn--secondary" disabled={busy} onClick={(e) => submit(e as unknown as FormEvent, true)}>
            Save and add another
          </button>
        )}
        <button className="btn btn--primary" disabled={busy}>
          {section ? "Save section" : "Save question"}
        </button>
      </div>
    </form>
  );
}

/** The names teams pick from in face mash questions, shared by every face mash. */
function MashNamesEditor({ view, run }: { view: HostView; run: Run }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState(view.mashNames.join("\n"));
  if (!open) {
    return (
      <button
        type="button"
        className="btn btn--small btn--ghost"
        onClick={() => {
          setText(view.mashNames.join("\n"));
          setOpen(true);
        }}
      >
        Edit the names list (used by every face mash)
      </button>
    );
  }
  return (
    <div className="field">
      <span className="field__label">Names teams pick from, one per line</span>
      <textarea className="input input--area" rows={6} value={text} onChange={(e) => setText(e.target.value)} />
      <div className="row__actions">
        <button
          type="button"
          className="btn btn--small btn--secondary"
          onClick={async () => {
            if (await run("quiz.mashNames", { names: text.split("\n") }, "Names list saved")) setOpen(false);
          }}
        >
          Save the names
        </button>
        <button type="button" className="btn btn--small btn--ghost" onClick={() => setOpen(false)}>
          Cancel
        </button>
      </div>
    </div>
  );
}

/** Picks a guest's secret fact for a "Who wrote this?" question. */
function FactPicker({
  view,
  factId,
  setFactId,
  currentQuestionId,
}: {
  view: HostView;
  factId: string;
  setFactId: (id: string) => void;
  currentQuestionId?: string;
}) {
  const used = new Set(
    view.activities
      .flatMap((x) => view.questions[x.id] ?? [])
      .filter((q) => q.type === "whowrote" && q.id !== currentQuestionId)
      .map((q) => q.factId),
  );
  // The hosts (the House) can't be guessed, so only players' facts.
  const facts = view.roster.filter((p) => !p.house).flatMap((p) => (view.questionnaires[p.id]?.facts ?? []).map((f) => ({ ...f, writer: p.name })));
  if (!facts.length) return <p className="callout">No secret facts yet. They come from the guests' surveys.</p>;
  return (
    <label className="field">
      <span className="field__label">The secret fact (only you can see who wrote it)</span>
      <select className="input" value={factId} onChange={(e) => setFactId(e.target.value)} required autoFocus>
        <option value="">Choose a fact…</option>
        {facts.map((f) => (
          <option key={f.id} value={f.id}>
            {f.writer}: {f.text}
            {used.has(f.id) ? " (already used)" : ""}
          </option>
        ))}
      </select>
      <span className="host__muted">The fact goes up on the TV and teams guess who wrote it. The writer's team can't score on it.</span>
    </label>
  );
}

interface CopySource {
  slug: string | null;
  name: string;
  rounds: { id: string; name: string; count: number; skipped: number }[];
}

/** Copies a round's questions (photos included) from another event onto the end of this round. */
function CopyFromEvent({ activity: a, onDone }: { activity: ActivityView; onDone: () => void }) {
  const [sources, setSources] = useState<CopySource[] | null>(null);
  const [pick, setPick] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const token = storage("fm.hostToken").get() ?? "";
  useEffect(() => {
    fetch("/api/host/copy-sources", { headers: { authorization: `Bearer ${token}` } })
      .then(async (r) => {
        const body = (await r.json().catch(() => ({}))) as { events?: CopySource[]; error?: string };
        if (!r.ok) throw new Error(body.error ?? "Couldn't load the other events.");
        setSources(body.events ?? []);
      })
      .catch((e: Error) => {
        setSources([]);
        setMessage(e.message);
      });
  }, [token]);
  const options = (sources ?? []).flatMap((ev) => ev.rounds.map((r) => ({ key: `${ev.slug ?? ""}|${r.id}`, ev, r })));
  const chosen = options.find((o) => o.key === pick);
  const copy = async (e: FormEvent) => {
    e.preventDefault();
    if (!chosen) return;
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch("/api/host/copy-round", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
        body: JSON.stringify({ from: chosen.ev.slug, activityId: chosen.r.id, toActivityId: a.id }),
      });
      const body = (await res.json().catch(() => ({}))) as { added?: number; error?: string };
      if (!res.ok) throw new Error(body.error ?? "Couldn't copy those questions. Try again.");
      onDone();
    } catch (err) {
      setMessage((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className="qform" onSubmit={copy}>
      <h4 className="qform__title">Copy questions from another event</h4>
      <p>
        Copies every question in a round, photos included, onto the end of {a.name}. The other event keeps its own. Questions made from that event's guests
        (Who's who?, Who wrote this? and face mashes) aren't copied, and nor are videos.
      </p>
      {sources === null ? (
        <p className="host__muted">Loading the other events…</p>
      ) : options.length === 0 ? (
        <p className="host__muted">No other event has quiz questions to copy.</p>
      ) : (
        <label className="field">
          <span className="field__label">Round to copy</span>
          <select className="input" value={pick} onChange={(e) => setPick(e.target.value)}>
            <option value="">Choose a round…</option>
            {(sources ?? []).map((ev) => (
              <optgroup key={ev.slug ?? "original"} label={ev.name}>
                {ev.rounds.map((r) => (
                  <option key={r.id} value={`${ev.slug ?? ""}|${r.id}`}>
                    {r.name}: {r.count} {r.count === 1 ? "question" : "questions"}
                    {r.skipped ? ` (${r.skipped} skipped)` : ""}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </label>
      )}
      {message && (
        <p className="form-error" role="alert">
          {message}
        </p>
      )}
      <div className="activity-form__actions">
        <button type="button" className="btn btn--ghost" onClick={onDone}>
          Cancel
        </button>
        <button className="btn btn--primary" disabled={busy || !chosen}>
          {busy ? "Copying…" : chosen ? `Copy ${chosen.r.count} questions` : "Copy questions"}
        </button>
      </div>
    </form>
  );
}

const TEMPLATE =
  "Type,Question,Answer,Wrong answer 1,Wrong answer 2,Wrong answer 3,Wrong answer 4,Wrong answer 5,Seconds,Points,Notes,Fun fact\n";

function ImportForm({ activity: a, run, onDone }: { activity: ActivityView; run: Run; onDone: () => void }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const template = useMemo(() => URL.createObjectURL(new Blob([TEMPLATE], { type: "text/csv" })), []);
  useEffect(() => () => URL.revokeObjectURL(template), [template]);

  return (
    <form
      className="qform"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        const res = await run<{ added: number }>("quiz.import", { activityId: a.id, text });
        setBusy(false);
        if (res) onDone();
      }}
    >
      <h4 className="qform__title">Paste questions from a spreadsheet</h4>
      <p>
        Copy the rows from Google Sheets or Excel (or paste a CSV file's contents) with these columns. Only Question and Answer are required.
      </p>
      <table className="import-help">
        <thead>
          <tr>
            <th>Type</th>
            <th>Question</th>
            <th>Answer</th>
            <th>Wrong answers 1–5</th>
            <th>Seconds</th>
            <th>Points</th>
            <th>Notes</th>
            <th>Fun fact</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>choice, truefalse, number, text or poll (or blank)</td>
            <td>The question</td>
            <td>The right answer. For typed answers, separate alternatives with |</td>
            <td>For multiple choice (shuffled); for a poll, the other choices</td>
            <td>Optional</td>
            <td>Optional</td>
            <td>Optional</td>
            <td>Optional</td>
          </tr>
        </tbody>
      </table>
      <p className="host__muted">
        A blank type is worked out for you: wrong answers make it multiple choice, True or False makes it true or false, a number makes it closest number, and anything
        else is a typed answer. A header row is skipped. <a href={template} download="friendsmas-quiz-template.csv">Download a template</a>
      </p>
      <textarea className="input input--area import-area" rows={8} value={text} onChange={(e) => setText(e.target.value)} placeholder="Paste rows here" />
      <div className="activity-form__actions">
        <button type="button" className="btn btn--ghost" onClick={onDone}>
          Cancel
        </button>
        <button className="btn btn--primary" disabled={busy || !text.trim()}>
          Import questions
        </button>
      </div>
    </form>
  );
}


/**
 * A team poll can secretly set the odds for a later Beat the House game: one
 * per round, one per game. Teams and the House are ranked by votes and split
 * into tiers, shown on the game's intro; the host adds the winner's bonus to the points.
 */
function OddsEditor({
  view,
  round,
  questionId,
  oddsFor,
  setOddsFor,
  tiers,
  setTiers,
  oddsOpen,
  setOddsOpen,
}: {
  view: HostView;
  round: ActivityView;
  questionId: string | null;
  oddsFor: string;
  setOddsFor: (id: string) => void;
  tiers: OddsTier[];
  setTiers: (t: OddsTier[]) => void;
  oddsOpen: boolean;
  setOddsOpen: (on: boolean) => void;
}) {
  const at = view.runSheet.indexOf(round.id);
  const games =
    at < 0
      ? []
      : view.runSheet
          .slice(at + 1)
          .map((id) => view.activities.find((x) => x.id === id))
          .filter((x): x is ActivityView => !!x && !!x.house && x.format !== "quiz");
  // Another poll in this round already sets odds?
  const roundOther = Object.values(view.oddsGames).find((o) => o.roundId === round.id && o.questionId !== questionId);
  const takenBy = (gameId: string) => {
    const o = view.oddsGames[gameId];
    return o && o.questionId !== questionId ? (view.activities.find((x) => x.id === o.roundId)?.name ?? "another round") : null;
  };
  const current = oddsFor && !games.some((g) => g.id === oddsFor) ? view.activities.find((x) => x.id === oddsFor) : null;
  return (
    <div className="odds-editor">
      <label className="field">
        <span className="field__label">🎲 Sets the odds for…</span>
        <select className="input" value={oddsFor} onChange={(e) => setOddsFor(e.target.value)} disabled={!!roundOther && !oddsFor}>
          <option value="">None</option>
          {current && <option value={current.id}>{current.name} (now before this round: pick again)</option>}
          {games.map((g) => {
            const taken = takenBy(g.id);
            return (
              <option key={g.id} value={g.id} disabled={!!taken}>
                {g.name}
                {taken ? ` (set by a poll in ${taken})` : ""}
              </option>
            );
          })}
        </select>
      </label>
      {roundOther && !oddsFor && (
        <p className="host__muted">
          Another poll in this round already sets the odds for {view.activities.find((x) => x.id === Object.keys(view.oddsGames).find((k) => view.oddsGames[k] === roundOther))?.name ?? "a game"}. One per round.
        </p>
      )}
      {!games.length && <p className="host__muted">No Beat the House games come after this round in the running order.</p>}
      {oddsFor && (
        <>
          <label className="check">
            <input type="checkbox" checked={oddsOpen} onChange={(e) => setOddsOpen(e.target.checked)} />
            <span>
              <strong>Out in the open</strong>: the TV shows the game's photo, says it's setting the odds for it and explains how the odds work. The reveal goes
              straight to the odds board, and nobody scores for voting. Ask something like "Who's most likely to win?". Leave it unticked for a secret poll.
            </span>
          </label>
          <p className="host__muted">
            {oddsOpen ? "" : "It plays like any poll and nothing hints at the odds until the game's intro, when the TV shows the odds board. "} Teams and the House are ranked by votes
            (most votes: favourites). Everyone tied for the most votes is a favourite, everyone tied for the fewest is in the last tier, and other ties get the longer odds. Nothing is added to the scores for you: when you enter
            the game's points, add the winner's bonus yourself.
          </p>
          <OddsTiersEditor tiers={tiers} setTiers={setTiers} />
        </>
      )}
    </div>
  );
}

/** The odds tiers: a name, a bonus for winning, and how many places each takes. */
export function OddsTiersEditor({ tiers, setTiers }: { tiers: OddsTier[]; setTiers: (t: OddsTier[]) => void }) {
  const set = (i: number, patch: Partial<OddsTier>) => setTiers(tiers.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const open = tiers.findIndex((x) => x.places === null);
  return (
    <>
          <label className="field field--inline">
            <span className="field__label">Start from</span>
            <select
              className="input input--small"
              value=""
              onChange={(e) => {
                const p = ODDS_PRESETS[Number(e.target.value)];
                if (p) setTiers(p.tiers.map((x) => ({ ...x })));
              }}
            >
              <option value="">A preset…</option>
              {ODDS_PRESETS.map((p, i) => (
                <option key={p.label} value={i}>
                  {p.label}
                </option>
              ))}
            </select>
          </label>
          <ol className="odds-editor__tiers">
            {tiers.map((tier, i) => (
              <li key={i} className="odds-editor__tier">
                <input className="input input--small" aria-label={`Tier ${i + 1} name`} value={tier.name} maxLength={ODDS_NAME_MAX} onChange={(e) => set(i, { name: e.target.value })} />
                <label className="odds-editor__bonus">
                  +
                  <input
                    className="input input--small input--num"
                    type="number"
                    min={0}
                    aria-label={`${tier.name} bonus`}
                    value={tier.bonus}
                    onChange={(e) => set(i, { bonus: Math.max(0, Number(e.target.value) || 0) })}
                  />
                </label>
                <select
                  className="input input--small"
                  aria-label={`${tier.name}: places`}
                  value={tier.places === null ? "rest" : String(tier.places)}
                  onChange={(e) => set(i, { places: e.target.value === "rest" ? null : Number(e.target.value) })}
                >
                  {(open === -1 || open === i) && <option value="rest">everyone else</option>}
                  {[1, 2, 3, 4, 5, 6].map((n) => (
                    <option key={n} value={n}>
                      {open !== -1 && i > open ? `bottom ${n}` : `top ${n}`}
                    </option>
                  ))}
                </select>
                {tiers.length > 1 && (
                  <button type="button" className="btn btn--small btn--ghost" aria-label={`Remove ${tier.name}`} onClick={() => setTiers(tiers.filter((_, j) => j !== i))}>
                    ✕
                  </button>
                )}
              </li>
            ))}
          </ol>
          {tiers.length < ODDS_TIERS_MAX && (
            <button type="button" className="btn btn--small btn--ghost" onClick={() => setTiers([...tiers, { name: "Long shot", bonus: 6, places: 1 }])}>
              Add a tier
            </button>
          )}
          <p className="host__muted">
            Favourites first. Tiers above "everyone else" count from the top, tiers below it from the bottom, and "everyone else" takes whoever's left, however many
            teams there are. Everyone tied for the most votes goes in the top tier, and everyone tied for the fewest in the bottom tier.
          </p>
    </>
  );
}
