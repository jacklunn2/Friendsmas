// The quiz on a guest's phone: answer buttons, a shared team answer, and the result.

import { useEffect, useRef, useState, type FormEvent } from "react";
import { ANSWER_MAX, OPTION_LETTERS, formatNumber, imageUrl, signed, teamDisplayName, type PlayerView } from "../../../shared/types";
import { useTicker } from "../net";
import { Avatar, formatClock, playerMap } from "../ui";

type Send = <T = unknown>(action: string, payload?: Record<string, unknown>) => Promise<T>;

export function PhoneQuiz({ view, send, serverNow }: { view: PlayerView; send: Send; serverNow: () => number }) {
  const qz = view.quiz;
  const a = qz ? view.activities.find((x) => x.id === qz.activityId) : undefined;
  const q = qz?.question ?? null;
  const open = qz?.phase === "open";
  useTicker(250, open && !!qz?.endsAt);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [typed, setTyped] = useState("");
  const [picked, setPicked] = useState<string[]>([]);

  // Typed but not locked in as time runs out: send it just before the buzzer, so it still counts.
  // Never over a teammate's answer, and never for picks (Who's who, face mash), which need a deliberate lock-in.
  const draft = typed.trim();
  const mineValue = view.myQuizAnswer?.value ?? null;
  const mineBy = view.myQuizAnswer?.byPlayerId ?? null;
  const endsAt = qz?.endsAt ?? null;
  const qId = q?.id ?? null;
  const qType = q?.type ?? null;
  useEffect(() => {
    if (!open || !endsAt || !qId || (qType !== "text" && qType !== "number")) return;
    if (!draft || draft === mineValue) return;
    if (mineBy && mineBy !== view.me?.id) return;
    const wait = Math.max(300, endsAt - serverNow() - 1500);
    const timer = setTimeout(() => {
      send("quiz.answer", { questionId: qId, value: draft }).catch(() => {});
    }, wait);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, endsAt, qId, qType, draft, mineValue, mineBy, view.me?.id]);

  // New question: clear the form and buzz.
  const lastQ = useRef<string | null>(null);
  useEffect(() => {
    if (q && q.id !== lastQ.current && qz?.phase === "open") navigator.vibrate?.(120);
    if (q?.id !== lastQ.current) {
      setTyped("");
      setPicked([]);
      setError(null);
      setPending(null);
    }
    lastQ.current = q?.id ?? null;
  }, [q, qz?.phase]);

  if (!qz || !a) return null;
  const me = view.me!;
  const team = qz.kind === "team";
  const mine = view.myQuizAnswer;
  const partnerName = (id: string) => (id === me.id ? "you" : (view.players.find((p) => p.id === id)?.name ?? "your teammate"));

  const answer = async (value: string | number | string[] | { guests: string[]; celebrity: string }) => {
    if (!q) return;
    setError(null);
    setPending(typeof value === "object" ? "mash" : String(value));
    try {
      await send("quiz.answer", { questionId: q.id, value });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setPending(null);
    }
  };

  if (qz.phase === "intro" || !q) {
    return (
      <article className="now-playing quiz-phone">
        <span className="now-playing__kicker">Quiz time</span>
        <h2 className="now-playing__name">{a.name}</h2>
        <p className="now-playing__who">
          {team ? "One answer per team: either of you can answer, and the last answer in counts." : "Answer on your own phone. Every right answer scores for your team."}
        </p>
        <p>The questions appear on the TV. Your answer buttons appear here.</p>
      </article>
    );
  }

  // A section divider on the TV: nothing to answer here.
  if (q.type === "section") {
    return (
      <article className="now-playing quiz-phone">
        <span className="now-playing__kicker">{a.name}</span>
        <h2 className="now-playing__name">{q.prompt}</h2>
        {q.subtitle && <p className="now-playing__who">{q.subtitle}</p>}
        <p>Eyes on the TV. The next question's answer buttons appear here.</p>
      </article>
    );
  }

  const left = qz.endsAt ? qz.endsAt - serverNow() : null;
  const choices = q.type === "choice" || q.type === "truefalse";
  const voteChoices = q.choices;
  const players = playerMap(view.players);
  const teamsById = new Map(view.teams.map((t) => [t.id, t]));
  const mashText = (v: string) => {
    try {
      const m = JSON.parse(v) as { guests: string[]; celebrity: string };
      return [...m.guests, ...(m.celebrity ? [m.celebrity] : [])].join(" + ");
    } catch {
      return v;
    }
  };
  const shown = (v: string) =>
    q.type === "facemash"
      ? mashText(v)
      : voteChoices
      ? (voteChoices.find((c) => c.key === v)?.label ?? "")
      : choices
        ? `${q.type === "choice" ? `${OPTION_LETTERS[Number(v)]}: ` : ""}${q.options[Number(v)] ?? ""}`
        : q.type === "number"
          ? formatNumber(Number(v))
          : v;
  const myFact = view.myFactOnTv;
  const myId = team ? me.teamId : me.id;
  const result = qz.reveal?.results.find((r) => r.answererId === myId);
  // Face mash: how many of the faces (and the celebrity) they got.
  const mashScore = q.type === "facemash" && result && result.total ? { right: result.right ?? 0, total: result.total } : null;
  const teammateClosest =
    q?.solo && q.type === "number" && !result?.correct
      ? qz.reveal?.results.find((r) => r.correct && r.points > 0 && r.answererId !== me.id && view.players.find((p) => p.id === r.answererId)?.teamId === me.teamId)
      : undefined;

  const submitTyped = (e: FormEvent) => {
    e.preventDefault();
    if (typed.trim()) answer(typed.trim());
  };

  return (
    <article className={`now-playing quiz-phone quiz-phone--${qz.phase}`}>
      <div className="now-playing__head">
        <span className="now-playing__kicker">
          Question {q.number} of {qz.total}
        </span>
        <span className="naming__clock">{open ? (left !== null ? formatClock(left) : qz.pausedMs != null ? `⏸ ${formatClock(qz.pausedMs)}` : "") : qz.phase === "closed" ? "Closed" : ""}</span>
      </div>
      <p className="quiz-phone__prompt">{q.type === "whowrote" ? `Who wrote this? “${q.prompt}”` : q.prompt}</p>
      {q.imageId && <img className="quiz-phone__image" src={imageUrl(q.imageId, view.eventCode)} alt="" />}
      {q.solo && qz.phase !== "revealed" && (
        <p className="phone__muted">
          {q.type === "poll"
            ? "Everyone votes on their own for this one. Everyone in the majority scores for their team."
            : "Everyone guesses on their own for this one. If you or your teammate is closest, your team scores."}
        </p>
      )}

      {myFact && qz.phase !== "revealed" && (
        <p className="poll-phone__mine">🤫 This one's yours! Keep a straight face. Your team can't score on it, so answer anything to keep the secret.</p>
      )}
      {q.match ? (
        <PhoneMatch
          key={`${q.id}-${q.match.teamId}`}
          view={view}
          match={q.match}
          revealed={qz.phase === "revealed" ? qz.reveal : null}
          mine={mine}
          open={open}
          busy={pending !== null}
          byName={mine ? partnerName(mine.byPlayerId) : ""}
          onSubmit={(picks) => answer(picks)}
        />
      ) : qz.phase === "revealed" ? (
        <div
          className={`quiz-phone__result ${
            q.odds ? "" : mashScore ? (mashScore.right === mashScore.total ? "is-right" : mashScore.right > 0 ? "is-partial" : "is-wrong") : result?.correct || teammateClosest ? "is-right" : "is-wrong"
          }`}
          role="status"
        >
          <p className="quiz-phone__verdict">
            {q.odds
              ? mine
                ? "Vote counted! The odds are on the TV 🎲"
                : "The odds are on the TV 🎲"
              : mashScore
              ? `${mashScore.right} of ${mashScore.total} right${mashScore.right === mashScore.total ? "!" : ""} ${signed(result!.points)}`
              : result?.correct
              ? `${q.type === "poll" ? "With the majority!" : q.type === "number" ? "Closest!" : "Right!"} ${signed(result.points)}${result.fastest ? " ⚡ fastest" : ""}`
              : teammateClosest
                ? `Your teammate was closest! ${signed(teammateClosest.points)} for your team`
                : mine
                ? "Not this time"
                : "No answer"}
          </p>
          <p>
            {q.type === "poll" ? "Most popular: " : q.type === "whowrote" ? "It was " : "The answer: "}
            <strong>{qz.reveal!.answer}</strong>
          </p>
          {q.type === "facemash" && mine ? (
            <p className="mash-mine">
              {team ? "Your team put" : "You put"}: <strong>{shown(mine.value)}</strong>
            </p>
          ) : (
            mine && !result?.correct && <p className="phone__muted">{team ? "Your team" : "You"} said {shown(mine.value)}.</p>
          )}
        </div>
      ) : q.mash ? (
        <>
        {mine && (
          <p className="mash-mine">
            🔒 {team ? "Your team put" : "You put"}: <strong>{shown(mine.value)}</strong>
            {team && <span className="phone__muted"> (from {partnerName(mine.byPlayerId)})</span>}
          </p>
        )}
        <MashForm
          key={q.id}
          need={q.mash.guests}
          celebrity={q.mash.celebrity}
          names={q.mash.names}
          players={view.players}
          picked={picked}
          setPicked={setPicked}
          typed={typed}
          setTyped={setTyped}
          open={open}
          busy={pending !== null}
          hasAnswer={!!mine}
          onSubmit={() => answer({ guests: picked, celebrity: typed.trim() })}
        />
        </>
      ) : voteChoices ? (
        <ul className={`poll-options poll-options--${q.optionsKind ?? "custom"}`}>
          {voteChoices
            .map((c) => {
              const p = players.get(c.key);
              const t = teamsById.get(c.key);
              const chosen = mine?.value === c.key;
              return (
                <li key={c.key}>
                  <button
                    className={`poll-option${chosen ? " is-chosen" : ""}${pending === c.key ? " is-pending" : ""}`}
                    disabled={!open}
                    aria-pressed={chosen}
                    onClick={() => answer(c.key)}
                  >
                    {p && <Avatar player={p} className="poll-option__photo" />}
                    <span className="poll-option__label">{t ? (t.name ?? c.label) : c.label}</span>
                  </button>
                </li>
              );
            })}
        </ul>
      ) : choices ? (
        <div className={`quiz-phone__options quiz-phone__options--${q.options.length}`}>
          {q.options.map((o, i) => {
            const chosen = mine?.value === String(i);
            return (
              <button
                key={i}
                className={`quiz-phone__option${chosen ? " is-chosen" : ""}${pending === String(i) ? " is-pending" : ""}`}
                disabled={!open}
                aria-pressed={chosen}
                onClick={() => answer(i)}
              >
                {q.type === "choice" && <span className="quiz-phone__letter">{OPTION_LETTERS[i]}</span>}
                <span>{o}</span>
              </button>
            );
          })}
        </div>
      ) : (
        <form className="quiz-phone__typed" onSubmit={submitTyped}>
          <input
            className="input"
            inputMode={q.type === "number" ? "decimal" : "text"}
            autoComplete="off"
            autoCapitalize={q.type === "text" ? "sentences" : "off"}
            maxLength={ANSWER_MAX}
            placeholder={q.type === "number" ? "Your number" : "Your answer"}
            value={typed}
            disabled={!open}
            onChange={(e) => setTyped(e.target.value)}
            aria-label="Your answer"
          />
          <button className="btn btn--primary" disabled={!open || !typed.trim() || pending !== null}>
            {mine ? "Change answer" : "Lock in"}
          </button>
        </form>
      )}

      {qz.phase !== "revealed" && !q.match && (
        <p className="quiz-phone__mine" aria-live="polite">
          {mine && q.type === "facemash"
            ? open
              ? "You can change it until time's up."
              : "Locked in."
            : mine
            ? `${team ? "Your team's answer" : "Your answer"}: ${shown(mine.value)}${team ? ` (from ${partnerName(mine.byPlayerId)})` : ""}${open ? ". You can change it until time's up." : "."}`
            : open
              ? team
                ? "No answer from your team yet."
                : "Tap your answer."
              : `Answers are closed. ${team ? "Your team" : "You"} didn't answer.`}
        </p>
      )}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
    </article>
  );
}

/** "Who's who?": the answering team picks a name for each item; everyone else watches. */
function PhoneMatch({
  view,
  match,
  revealed,
  mine,
  open,
  busy,
  byName,
  onSubmit,
}: {
  view: PlayerView;
  match: NonNullable<NonNullable<PlayerView["quiz"]>["question"]>["match"] & object;
  revealed: NonNullable<PlayerView["quiz"]>["reveal"] | null;
  mine: PlayerView["myQuizAnswer"];
  open: boolean;
  busy: boolean;
  byName: string;
  onSubmit: (picks: string[]) => void;
}) {
  const me = view.me!;
  const ours = me.teamId === match.teamId;
  const team = view.teams.find((t) => t.id === match.teamId);
  const teamName = team ? teamDisplayName(team) : "another team";
  const saved = (() => {
    try {
      return mine ? (JSON.parse(mine.value) as string[]) : null;
    } catch {
      return null;
    }
  })();
  const [picks, setPicks] = useState<string[]>(() => saved ?? match.items.map(() => ""));
  // A teammate's answer arrives: show it, unless this phone is part-way through changing it.
  const lastSaved = useRef(mine?.value);
  useEffect(() => {
    if (mine?.value !== lastSaved.current && saved) setPicks(saved);
    lastSaved.current = mine?.value;
  }, [mine?.value]); // eslint-disable-line react-hooks/exhaustive-deps
  // Buzz when it's this team's turn.
  useEffect(() => {
    if (ours && open) navigator.vibrate?.(120);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const name = (id: string) => view.players.find((p) => p.id === id)?.name ?? "?";

  if (revealed) {
    const result = revealed.results.find((r) => r.answererId === match.teamId);
    return (
      <div className={`quiz-phone__result ${ours ? (result?.points ? "is-right" : "is-wrong") : ""}`} role="status">
        {ours ? (
          <p className="quiz-phone__verdict">{result ? `${result.value}! ${result.points ? signed(result.points) : ""}` : "No answer"}</p>
        ) : (
          <p className="quiz-phone__verdict">That was {teamName}'s turn</p>
        )}
        <ol className="match-phone__answers">
          {(revealed.match ?? []).map((id, i) => {
            const pick = revealed.matchPicks?.[i];
            return (
              <li key={i}>
                <span className="quiz-phone__letter">{OPTION_LETTERS[i]}</span> <strong>{name(id)}</strong>
                {pick && pick !== id ? <span className="phone__muted"> (said {name(pick)})</span> : pick ? " ✓" : ""}
              </li>
            );
          })}
        </ol>
      </div>
    );
  }

  if (!ours) {
    const upNext = !!me.teamId && match.nextTeamId === me.teamId && !match.playedTeamIds.includes(me.teamId);
    return (
      <div className="match-phone__watch">
        {upNext && <UpNext />}
        <p className="quiz-phone__verdict">🎯 {teamName}'s turn</p>
        {!upNext && <p className="phone__muted">
          {me.teamId && match.playedTeamIds.includes(me.teamId)
            ? match.held
              ? "Your answers are locked in. They're revealed once every team has had its turn."
              : "Your team has had its turn. Watch the TV and see how they do."
            : (() => {
                // Teams go in team order; count the ones still to play before us.
                const waiting = view.teams.filter((t) => !match.playedTeamIds.includes(t.id));
                const ahead = waiting.findIndex((t) => t.id === me.teamId);
                return ahead <= 0
                  ? "Your team is up next, with its own set to match. Watch the TV for now."
                  : `Your team gets its own set after ${ahead} more ${ahead === 1 ? "team" : "teams"}. Watch the TV for now.`;
              })()}
        </p>}
      </div>
    );
  }

  return (
    <form
      className="match-phone"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit(picks);
      }}
    >
      <p className="phone__muted">
        {saved
          ? "Your answers are locked in."
          : match.source === "screen"
            ? `Your team's turn! These are the daily screen times of ${match.names.map((n) => n.label).join(", ").replace(/, ([^,]*)$/, " and $1")}. Sort out whose is whose, then lock in. Either of you can do it, and it's final.`
            : "Your team's turn! Pick a name for each one (each name once), then lock in. Either of you can do it, and it's final."}
      </p>
      <ol className={`match-phone__items${match.items.some((it) => it.imageId) ? " match-phone__items--photos" : ""}`}>
        {match.items.map((it, i) => (
          <li key={i} className="match-phone__item">
            <span className="quiz-phone__letter">{OPTION_LETTERS[i]}</span>
            {it.imageId ? <img src={imageUrl(it.imageId, view.eventCode)} alt="" /> : <p className="match-phone__text">{it.text}</p>}
            <select
              className="input"
              value={picks[i] ?? ""}
              disabled={!open || !!saved}
              aria-label={`Who is ${OPTION_LETTERS[i]}?`}
              onChange={(e) => setPicks(picks.map((x, j) => (j === i ? e.target.value : x)))}
            >
              <option value="">Who is it?</option>
              {match.names.map((n) => (
                <option key={n.key} value={n.key} disabled={picks.includes(n.key) && picks[i] !== n.key}>
                  {n.label}
                </option>
              ))}
            </select>
          </li>
        ))}
      </ol>
      {!saved && (
        <button className="btn btn--primary btn--block" disabled={!open || busy || picks.some((x) => !x)}>
          {picks.some((x) => !x) ? `Pick ${picks.filter((x) => !x).length} more` : "Lock in our answers"}
        </button>
      )}
      <p className="quiz-phone__mine" aria-live="polite">
        {saved
          ? `🔒 Locked in by ${byName}. The correct answers are revealed at the end, once every team has had its turn.`
          : open
            ? "No answer from your team yet."
            : "Time's up for your team."}
      </p>
    </form>
  );
}

/** Face mash: tap the guests in it (any order), type the celebrity, lock it in. */
function MashForm({
  need,
  celebrity,
  names,
  players,
  picked,
  setPicked,
  typed,
  setTyped,
  open,
  busy,
  hasAnswer,
  onSubmit,
}: {
  need: number;
  celebrity: boolean;
  names: string[];
  players: PlayerView["players"];
  picked: string[];
  setPicked: (ids: string[]) => void;
  typed: string;
  setTyped: (v: string) => void;
  open: boolean;
  busy: boolean;
  hasAnswer: boolean;
  onSubmit: () => void;
}) {
  const toggle = (id: string) => {
    if (picked.includes(id)) setPicked(picked.filter((x) => x !== id));
    else if (picked.length < need) setPicked([...picked, id]);
  };
  return (
    <form
      className="mash-phone"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit();
      }}
    >
      <p className="phone__muted">
        Tick the {need === 1 ? "person" : `${need} people`} in it, in any order ({picked.length} of {need}).
      </p>
      <ul className="mash-names">
        {names.map((n) => {
          const on = picked.includes(n);
          const who = players.find((p) => p.name.toLocaleLowerCase() === n.toLocaleLowerCase());
          return (
            <li key={n}>
              <button
                type="button"
                className={`mash-name${on ? " is-chosen" : ""}`}
                aria-pressed={on}
                disabled={!open || (!on && picked.length >= need)}
                onClick={() => toggle(n)}
              >
                <span className="mash-name__tick" aria-hidden>
                  {on ? "✓" : ""}
                </span>
                {who && <Avatar player={who} className="mash-name__photo" />}
                <span>{n}</span>
              </button>
            </li>
          );
        })}
      </ul>
      {celebrity && (
        <input
          className="input"
          autoComplete="off"
          autoCapitalize="words"
          maxLength={ANSWER_MAX}
          placeholder="And the celebrity is…"
          value={typed}
          disabled={!open}
          onChange={(e) => setTyped(e.target.value)}
          aria-label="The celebrity"
        />
      )}
      <button className="btn btn--primary" disabled={!open || busy || (!picked.length && !typed.trim())}>
        {hasAnswer ? "Change our answer" : "Lock it in"}
      </button>
    </form>
  );
}


/** Who's who: your team plays after the one that's on now. Buzzes once when it appears. */
function UpNext() {
  useEffect(() => {
    navigator.vibrate?.([80, 60, 80]);
  }, []);
  return (
    <div className="up-next" role="status">
      <p className="up-next__title">⏭ You're up next!</p>
      <p className="up-next__text">Get ready: your team gets its own set to match after this turn.</p>
    </div>
  );
}
