// A poll on a guest's phone (Block 4): tap a face, a team or an option.
// Votes can change until voting closes, and stay secret until the reveal.

import { useEffect, useRef, useState } from "react";
import { signed, teamDisplayName, type PlayerView } from "../../../shared/types";
import { useTicker } from "../net";
import { Avatar, formatClock, playerMap, TeamPhoto } from "../ui";

type Send = <T = unknown>(action: string, payload?: Record<string, unknown>) => Promise<T>;

export function PhonePoll({ view, send, serverNow }: { view: PlayerView; send: Send; serverNow: () => number }) {
  const pl = view.poll;
  const a = pl ? view.activities.find((x) => x.id === pl.activityId) : undefined;
  const q = pl?.question ?? null;
  const open = pl?.phase === "open";
  useTicker(250, open && !!pl?.endsAt);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const players = playerMap(view.players);
  const teams = new Map(view.teams.map((t) => [t.id, t]));

  const lastQ = useRef<string | null>(null);
  useEffect(() => {
    if (q && q.id !== lastQ.current && pl?.phase === "open") navigator.vibrate?.(120);
    if (q?.id !== lastQ.current) {
      setError(null);
      setPending(null);
    }
    lastQ.current = q?.id ?? null;
  }, [q, pl?.phase]);

  if (!pl || !a) return null;
  const me = view.me!;
  const whowrote = pl.pollKind === "whowrote";

  if (pl.phase === "intro" || !q) {
    return (
      <article className="now-playing quiz-phone">
        <span className="now-playing__kicker">{whowrote ? "Who wrote this?" : "Poll time"}</span>
        <h2 className="now-playing__name">{a.name}</h2>
        <p className="now-playing__who">
          {whowrote
            ? "A secret fact goes up on the TV. Guess who wrote it. If it's yours, keep a straight face."
            : "The questions go up on the TV. Vote here. Nobody sees the votes until the reveal."}
        </p>
      </article>
    );
  }

  const vote = async (key: string) => {
    setError(null);
    setPending(key);
    try {
      await send("poll.vote", { questionId: q.id, key });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setPending(null);
    }
  };

  const left = pl.endsAt ? pl.endsAt - serverNow() : null;
  const mine = view.myPollVote;
  const options = q.options.filter((o) => o.key !== me.id);
  const reveal = pl.reveal;
  const myPoints = reveal?.points[me.id] ?? 0;
  const labelFor = (key: string) => {
    const t = teams.get(key);
    return t ? t.name ?? `Team ${t.order + 1}` : (q.options.find((o) => o.key === key)?.label ?? "");
  };

  return (
    <article className={`now-playing quiz-phone quiz-phone--${pl.phase}`}>
      <div className="now-playing__head">
        <span className="now-playing__kicker">
          {whowrote ? "Who wrote this?" : "Poll"} · {q.number} of {pl.total}
        </span>
        {open && left !== null && <span className="naming__clock">{formatClock(left)}</span>}
        {open && left === null && pl.pausedMs != null && <span className="naming__clock">⏸ {formatClock(pl.pausedMs)}</span>}
      </div>
      <p className="quiz-phone__prompt">{whowrote ? `“${q.prompt}”` : q.prompt}</p>

      {view.myFactOnTv ? (
        <p className="poll-phone__mine">🤫 This one's yours! Keep a straight face. You sit this one out.</p>
      ) : reveal ? (
        <div className="poll-phone__result">
          {whowrote ? (
            <p>
              {reveal.correctIds.includes(me.id) ? `You got it! ${signed(myPoints)} for your team.` : "Not this time."}{" "}
              {reveal.writerId && `It was ${players.get(reveal.writerId)?.name ?? "someone"}.`}
            </p>
          ) : (
            <p>
              {mine ? `You voted for ${labelFor(mine)}. ` : "You didn't vote. "}
              {myPoints ? `${signed(myPoints)} for your team!` : ""}
            </p>
          )}
        </div>
      ) : (
        <>
          <ul className={`poll-options poll-options--${q.optionsKind}`}>
            {options.map((o) => {
              const p = players.get(o.key);
              const t = teams.get(o.key);
              return (
                <li key={o.key}>
                  <button
                    className={`poll-option${mine === o.key ? " is-chosen" : ""}`}
                    disabled={!open || pending !== null}
                    onClick={() => vote(o.key)}
                    aria-pressed={mine === o.key}
                  >
                    {p && <Avatar player={p} className="poll-option__photo" />}
                    <span className="poll-option__label">{t ? labelFor(o.key) : o.label}</span>
                  </button>
                </li>
              );
            })}
          </ul>
          <p className="phone__muted">
            {!open ? "Voting has closed. Watch the TV!" : mine ? "Vote saved. You can change it until time's up." : "Tap to vote. Nobody sees it until the reveal."}
          </p>
        </>
      )}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
    </article>
  );
}

/** A Beat the House game's odds vote: who's most likely to win it? Any team (your own included) or the House. */
export function PhoneOddsVote({ view, send, serverNow }: { view: PlayerView; send: Send; serverNow: () => number }) {
  const v = view.oddsVote!;
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useTicker(500, v.phase === "open" && !!v.endsAt);
  const left = v.endsAt ? v.endsAt - serverNow() : null;
  const open = v.phase === "open" && (left === null || left > 0);
  const teams = new Map(view.teams.map((t) => [t.id, t]));
  const vote = async (choice: string) => {
    setError(null);
    setPending(choice);
    try {
      await send("odds.vote", { gameId: v.gameId, choice });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setPending(null);
    }
  };
  return (
    <article className="now-playing quiz-phone">
      <div className="now-playing__head">
        <span className="now-playing__kicker">🎲 The odds</span>
        {open && left !== null && <span className="naming__clock">{formatClock(left)}</span>}
      </div>
      <p className="quiz-phone__prompt">Who's going to win {v.gameName}?</p>
      {v.phase === "closed" ? (
        <p className="phone__muted">{v.mine ? "Thanks for voting! " : ""}The odds are on the TV. 🎲</p>
      ) : (
        <>
          <ul className="poll-options poll-options--teams">
            {v.choices.map((c) => {
              const t = c.teamId ? teams.get(c.teamId) : undefined;
              return (
                <li key={c.key}>
                  <button className={`poll-option${v.mine === c.key ? " is-chosen" : ""}`} disabled={!open || pending !== null} onClick={() => vote(c.key)} aria-pressed={v.mine === c.key}>
                    {t && <TeamPhoto team={t} className="team-photo--inline" />}
                    <span className="poll-option__label">{t ? teamDisplayName(t) : c.label}</span>
                  </button>
                </li>
              );
            })}
          </ul>
          <p className="phone__muted">{!open ? "Voting has closed. Watch the TV!" : v.mine ? "Vote saved. You can change it until voting closes." : "No points for this one: your votes set the odds. Most votes = favourites."}</p>
        </>
      )}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
    </article>
  );
}
