// Odds (Beat the House games): one poll in a quiz round can secretly set the
// odds for a later game in the running order. When the poll is revealed the
// teams and the House are ranked by votes (most votes = favourites) and
// split into tiers (joint first are all favourites, joint last all long shots), shown on the game's intro. The host adds the winner's
// bonus themselves when they enter the game's points.
// Nothing about the odds reaches phones, and the TV only sees the board on
// the game's intro screen.

import { HOUSE_ID, HOUSE_LABEL, MAX_POINTS, ODDS_NAME_MAX, ODDS_PRESETS, ODDS_TIERS_MAX, type HostGameOddsView, type HostOddsView, type OddsBoardView, type OddsTier, type OddsVoteView } from "../shared/types";
import { UserError, type Handler, type Payload } from "./common";
import { settingsOf, type Activity, type Question, type ServerState } from "./state";

export const oddsTag = (gameId: string) => `odds:${gameId}`;

export const DEFAULT_ODDS_TIERS: OddsTier[] = ODDS_PRESETS[0].tiers;

function tierName(v: unknown, label: string): string {
  const t = typeof v === "string" ? v.trim().replace(/\s+/g, " ") : "";
  if (!t) throw new UserError(`Enter ${label}.`);
  if (t.length > ODDS_NAME_MAX) throw new UserError(`${label[0].toUpperCase()}${label.slice(1)} must be ${ODDS_NAME_MAX} characters or fewer.`);
  return t;
}

/** Reads the tiers from the editor. */
export function parseOddsTiers(raw: unknown): OddsTier[] {
  if (!Array.isArray(raw) || !raw.length) return DEFAULT_ODDS_TIERS.map((x) => ({ ...x }));
  if (raw.length > ODDS_TIERS_MAX) throw new UserError(`The odds can have up to ${ODDS_TIERS_MAX} tiers.`);
  const tiers = raw.map((x, i) => {
    const r = (x ?? {}) as Payload;
    const name = tierName(r.name, `a name for tier ${i + 1}`);
    const bonus = Number(r.bonus);
    if (!Number.isInteger(bonus) || bonus < 0 || bonus > MAX_POINTS) throw new UserError(`${name}'s bonus must be a whole number from 0 to ${MAX_POINTS}.`);
    let places: number | null = null;
    if (r.places !== null && r.places !== undefined && r.places !== "") {
      places = Number(r.places);
      if (!Number.isInteger(places) || places < 1 || places > 20) throw new UserError(`${name} must cover from 1 to 20 places, or everyone else.`);
    }
    return { name, bonus, places };
  });
  if (tiers.filter((x) => x.places === null).length > 1) throw new UserError("Only one tier can be \"everyone else\".");
  return tiers;
}

/** Ranked from most votes down. Returns each entrant's tier index (into tiers). */
export function rankOdds(votes: Record<string, number>, entrants: string[], tiers: OddsTier[]): Record<string, number> {
  const order = [...entrants].sort((a, b) => (votes[b] ?? 0) - (votes[a] ?? 0));
  const n = order.length;
  const last = tiers.length - 1;
  const slot: number[] = new Array(n).fill(-1);
  const open = tiers.findIndex((x) => x.places === null);
  // Tiers below "everyone else" (or, with none, the last tier) count up from the bottom, and take their places first.
  const bottom = open === -1 ? [] : tiers.map((_, i) => i).filter((i) => i > open).reverse();
  let lo = n - 1;
  for (const i of bottom) for (let k = 0; k < tiers[i].places! && lo >= 0; k++) slot[lo--] = i;
  // Then the tiers above it, from the top.
  const top = tiers.map((_, i) => i).filter((i) => (open === -1 ? true : i < open));
  let hi = 0;
  for (const i of top) for (let k = 0; k < (tiers[i].places ?? 0) && hi <= lo; k++) slot[hi++] = i;
  // Everyone left over: the "everyone else" tier, or with none, the last tier.
  for (let k = 0; k < n; k++) if (slot[k] === -1) slot[k] = open === -1 ? last : open;
  // Ties share the longer odds: everyone on the same votes gets the lowest-placed one's tier.
  const out: Record<string, number> = {};
  for (let k = 0; k < n; k++) {
    const v = votes[order[k]] ?? 0;
    let worst = slot[k];
    for (let j = k; j < n; j++) if ((votes[order[j]] ?? 0) === v) worst = Math.max(worst, slot[j]);
    // No votes at all: a long shot.
    out[order[k]] = v === 0 ? last : worst;
  }
  // Ties at the very top or bottom: everyone joint first is a favourite (the
  // top tier), everyone joint last is a long shot (the bottom tier), however
  // many places those tiers normally have. All on the same votes: nobody
  // stands out, so everyone takes the middle ("everyone else") tier.
  if (n) {
    const vs = order.map((id) => votes[id] ?? 0);
    const max = Math.max(...vs);
    const min = Math.min(...vs);
    if (max === min) {
      if (open !== -1) for (const id of order) out[id] = open;
    } else {
      for (const id of order) {
        const v = votes[id] ?? 0;
        if (v === max) out[id] = 0;
        else if (v === min) out[id] = last;
      }
    }
  }
  return out;
}

/** The odds poll for a game, and the round it's in. */
export function oddsQuestionFor(s: ServerState, gameId: string): { round: Activity; q: Question } | null {
  for (const round of s.activities) {
    if (round.format !== "quiz") continue;
    const q = (round.questions ?? []).find((x) => x.type === "poll" && x.oddsFor === gameId);
    if (q) return { round, q };
  }
  return null;
}

function votesFor(s: ServerState, round: Activity, q: Question): Record<string, number> {
  const votes: Record<string, number> = Object.fromEntries([...s.teams.map((t) => t.id), HOUSE_ID].map((id) => [id, 0]));
  for (const a of Object.values(s.quiz.answers[round.id]?.[q.id] ?? {})) if (a.value in votes) votes[a.value]++;
  return votes;
}

/** The board, once the poll's been played. */
export function oddsBoard(s: ServerState, gameId: string): OddsBoardView | null {
  if (!settingsOf(s).odds) return null;
  const own = s.gameOdds?.[gameId];
  if (own) {
    if (own.phase !== "closed" || !s.teams.length) return null;
    const votes = gameVoteCounts(s, gameId);
    const entrants = [...s.teams.map((t) => t.id), HOUSE_ID];
    const rank = rankOdds(votes, entrants, own.tiers);
    const byVotes = [...entrants].sort((a, b) => votes[b] - votes[a]);
    return { activityId: gameId, open: true, tiers: own.tiers.map((t, i) => ({ name: t.name, bonus: t.bonus, entrants: byVotes.filter((id) => rank[id] === i) })) };
  }
  const found = oddsQuestionFor(s, gameId);
  if (!found || !s.quiz.revealed.includes(found.q.id) || !s.teams.length) return null;
  const tiers = found.q.oddsTiers?.length ? found.q.oddsTiers : DEFAULT_ODDS_TIERS;
  const votes = votesFor(s, found.round, found.q);
  const entrants = [...s.teams.map((t) => t.id), HOUSE_ID];
  const rank = rankOdds(votes, entrants, tiers);
  const byVotes = [...entrants].sort((a, b) => votes[b] - votes[a]);
  return {
    activityId: gameId,
    open: !!found.q.oddsOpen,
    tiers: tiers.map((t, i) => ({ name: t.name, bonus: t.bonus, entrants: byVotes.filter((id) => rank[id] === i) })),
  };
}

/** For the TV: only on the game's own intro screen. */
export function stageOddsView(s: ServerState): OddsBoardView | null {
  if (s.stage.screen !== "activity" || !s.stage.activityId) return null;
  return oddsBoard(s, s.stage.activityId);
}

export function hostOddsView(s: ServerState): Record<string, HostOddsView> {
  const out: Record<string, HostOddsView> = {};
  if (!settingsOf(s).odds) return out;
  const order = s.runSheet ?? [];
  for (const round of s.activities) {
    if (round.format !== "quiz") continue;
    for (const q of round.questions ?? []) {
      if (q.type !== "poll" || !q.oddsFor) continue;
      const played = s.quiz.revealed.includes(q.id);
      out[q.oddsFor] = {
        questionId: q.id,
        roundId: round.id,
        played,
        board: oddsBoard(s, q.oddsFor),
        votes: played ? votesFor(s, round, q) : {},
        inOrder: order.indexOf(round.id) > -1 && order.indexOf(round.id) < order.indexOf(q.oddsFor),
      };
    }
  }
  return out;
}

/** The games a round's poll can set the odds for: Beat the House games after it in the running order. */
export function oddsGamesAfter(s: ServerState, roundId: string): Activity[] {
  const order = s.runSheet ?? [];
  const at = order.indexOf(roundId);
  if (at < 0) return [];
  return order
    .slice(at + 1)
    .map((id) => s.activities.find((a) => a.id === id))
    .filter((a): a is Activity => !!a && !!a.house && a.format !== "quiz");
}

/** Checks a poll's odds link when it's saved: a later game, one odds poll per round and per game. */
export function checkOddsLink(s: ServerState, round: Activity, q: Pick<Question, "id" | "type" | "optionsKind" | "oddsFor">): void {
  if (!q.oddsFor) return;
  if (q.type !== "poll" || q.optionsKind !== "teams") throw new UserError("Only a poll where guests vote for a team can set the odds.");
  if (!oddsGamesAfter(s, round.id).some((g) => g.id === q.oddsFor)) throw new UserError("Choose a Beat the House game that comes after this round.");
  const other = (round.questions ?? []).find((x) => x.id !== q.id && x.oddsFor);
  if (other) throw new UserError("This round already has a poll that sets the odds. Only one per round.");
  if (s.gameOdds?.[q.oddsFor]) throw new UserError("That game has its own odds vote. Clear it in the game's controls first.");
  const taken = oddsQuestionFor(s, q.oddsFor);
  if (taken && taken.q.id !== q.id) throw new UserError(`Another poll (in ${taken.round.name}) already sets the odds for that game.`);
}

/**
 * The odds are for show: the host enters every challenge point themselves,
 * the winner's odds bonus included. Earlier versions added the bonus as its
 * own ledger entry; any of those still standing are voided here. Returns true
 * if anything changed.
 */
export function syncOdds(s: ServerState, now: number): boolean {
  let changed = false;
  for (const e of s.ledger) {
    if (!e.voided && e.questionId?.startsWith("odds:")) {
      e.voided = true;
      e.voidedAt = now;
      changed = true;
    }
  }
  return changed;
}

// ---------------------------------------------------------------------------
// The odds vote as part of a game: the game's screen explains it, then
// everyone votes on their phone for who's most likely to win (any team or the
// House). Closing the vote puts the odds on the game's screen. No points.

const voters = (s: ServerState) => s.players.filter((p) => p.teamId && p.status === "joined");

function gameVoteCounts(s: ServerState, gameId: string): Record<string, number> {
  const votes: Record<string, number> = Object.fromEntries([...s.teams.map((t) => t.id), HOUSE_ID].map((id) => [id, 0]));
  for (const v of Object.values(s.gameOdds?.[gameId]?.votes ?? {})) if (v in votes) votes[v]++;
  return votes;
}

function findGame(s: ServerState, gameId: unknown): Activity {
  const g = s.activities.find((a) => a.id === gameId);
  if (!g || !g.house || g.format === "quiz") throw new UserError("That isn't a Beat the House game.");
  return g;
}

export const oddsVoteHost: Record<string, Handler> = {
  "odds.vote.open": (s, _a, p, now) => {
    if (!settingsOf(s).odds) throw new UserError("Odds are turned off for this event. Turn them on under Event settings.");
    const g = findGame(s, p.gameId);
    if (s.draw.phase !== "complete" || !s.teams.length) throw new UserError("Draw the teams first.");
    if (s.stage.screen !== "activity" || s.stage.activityId !== g.id) throw new UserError(`Show ${g.name} on the TV first.`);
    const poll = oddsQuestionFor(s, g.id);
    if (poll) throw new UserError(`A poll in ${poll.round.name} already sets the odds for ${g.name}. Turn that off first ("Sets the odds for…": None).`);
    const secs = p.seconds === null || p.seconds === undefined || p.seconds === "" ? 45 : Math.round(Number(p.seconds));
    if (!Number.isFinite(secs) || secs < 0 || secs > 600) throw new UserError("Choose up to 10 minutes, or 0 for no timer.");
    s.gameOdds ??= {};
    const was = s.gameOdds[g.id];
    s.gameOdds[g.id] = {
      phase: "open",
      votes: was?.votes ?? {},
      tiers: gameTiers(g),
      endsAt: secs > 0 ? now + secs * 1000 : null,
    };
    // Rehearsals: the test guests vote straight away.
    if (s.rehearsal) {
      const keys = [...s.teams.map((t) => t.id), HOUSE_ID];
      for (const pl of voters(s)) if (pl.isTest && !s.gameOdds[g.id].votes[pl.id]) s.gameOdds[g.id].votes[pl.id] = keys[Math.floor(Math.random() * keys.length)];
    }
    return { audit: ["odds.vote.open", `${g.name}: odds vote open`] };
  },
  "odds.tiers": (s, _a, p) => {
    const g = findGame(s, p.gameId);
    const tiers = parseOddsTiers(p.tiers);
    g.gameOddsTiers = tiers;
    // Changing them after the vote re-sorts the board straight away.
    const v = s.gameOdds?.[g.id];
    if (v) v.tiers = tiers.map((t) => ({ ...t }));
    return { audit: ["odds.tiers", `${g.name}: odds ${tiers.map((t) => `${t.name} +${t.bonus}`).join(", ")}`] };
  },
  "odds.vote.close": (s, _a, p) => {
    const g = findGame(s, p.gameId);
    const v = s.gameOdds?.[g.id];
    if (!v) throw new UserError("The odds vote hasn't started.");
    v.phase = "closed";
    v.endsAt = null;
    return { audit: ["odds.vote.close", `${g.name}: odds set`] };
  },
  "odds.vote.clear": (s, _a, p) => {
    const g = findGame(s, p.gameId);
    if (s.gameOdds) delete s.gameOdds[g.id];
    return { audit: ["odds.vote.clear", `${g.name}: odds vote cleared`] };
  },
};

export const oddsVotePlayer: Record<string, Handler> = {
  "odds.vote": (s, actor, p, now) => {
    const me = s.players.find((x) => x.id === actor.playerId);
    if (!me?.teamId) throw new UserError("You're not on a team yet.");
    const v = typeof p.gameId === "string" ? s.gameOdds?.[p.gameId] : undefined;
    if (!v || v.phase !== "open" || (v.endsAt !== null && now > v.endsAt + 1500)) throw new UserError("Voting has closed.");
    const choice = String(p.choice ?? "");
    if (choice !== HOUSE_ID && !s.teams.some((t) => t.id === choice)) throw new UserError("Pick a team or the House.");
    v.votes[me.id] = choice;
    return {};
  },
};

/** Closes a game's odds vote when its time runs out. */
export function oddsVoteAlarm(s: ServerState, now: number): boolean {
  let changed = false;
  for (const v of Object.values(s.gameOdds ?? {})) {
    if (v.phase === "open" && v.endsAt !== null && now >= v.endsAt) {
      v.phase = "closed";
      v.endsAt = null;
      changed = true;
    }
  }
  return changed;
}

export function oddsVoteNextAlarm(s: ServerState): number | null {
  const t = Object.values(s.gameOdds ?? {}).filter((v) => v.phase === "open" && v.endsAt !== null).map((v) => v.endsAt!);
  return t.length ? Math.min(...t) : null;
}

/** The vote for the game on the TV. Phones get their own pick in `mine`. */
export function oddsVoteView(s: ServerState, playerId: string | null): OddsVoteView | null {
  if (s.stage.screen !== "activity" || !s.stage.activityId) return null;
  const g = s.activities.find((a) => a.id === s.stage.activityId);
  const v = g && s.gameOdds?.[g.id];
  if (!g || !v) return null;
  const who = voters(s);
  return {
    gameId: g.id,
    gameName: g.name,
    phase: v.phase,
    endsAt: v.endsAt,
    tiers: v.tiers.map((t) => ({ ...t })),
    voters: who.length,
    voted: who.filter((p) => v.votes[p.id]).length,
    choices: [
      ...[...s.teams].sort((a, b) => a.order - b.order).map((t) => ({ key: t.id, label: t.name || `Team ${t.order + 1}`, teamId: t.id })),
      { key: HOUSE_ID, label: HOUSE_LABEL, teamId: null },
    ],
    mine: (playerId && v.votes[playerId]) || "",
  };
}

export function hostGameOddsView(s: ServerState): Record<string, HostGameOddsView> {
  const who = voters(s);
  return Object.fromEntries(
    s.activities
      .filter((g) => g.house && g.format !== "quiz")
      .map((g) => {
        const v = s.gameOdds?.[g.id];
        return [
          g.id,
          v
            ? { phase: v.phase, tiers: v.tiers.map((t) => ({ ...t })), endsAt: v.endsAt, voted: who.filter((p) => v.votes[p.id]).length, voters: who.length, votes: gameVoteCounts(s, g.id) }
            : { phase: "none" as const, tiers: gameTiers(g), endsAt: null, voted: 0, voters: who.length, votes: {} },
        ];
      }),
  );
}

function gameTiers(g: Activity): OddsTier[] {
  return (g.gameOddsTiers?.length ? g.gameOddsTiers : DEFAULT_ODDS_TIERS).map((t) => ({ ...t }));
}
