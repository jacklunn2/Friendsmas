// Odds (Beat the House games): one poll in a quiz round can secretly set the
// odds for a later game in the running order. When the poll is revealed the
// teams and the House are ranked by votes (most votes = favourites) and
// split into tiers. Whoever wins the game (all ties for first) gets their
// tier's bonus as its own ledger entry, kept in step with the game's points.
// Nothing about the odds reaches phones, and the TV only sees the board on
// the game's intro screen.

import { HOUSE_ID, MAX_POINTS, ODDS_NAME_MAX, ODDS_PRESETS, ODDS_TIERS_MAX, type HostOddsView, type OddsBoardView, type OddsTier } from "../shared/types";
import { UserError, type Payload } from "./common";
import { newId, type Activity, type Question, type ServerState } from "./state";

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
  const found = oddsQuestionFor(s, gameId);
  if (!found || !s.quiz.revealed.includes(found.q.id) || !s.teams.length) return null;
  const tiers = found.q.oddsTiers?.length ? found.q.oddsTiers : DEFAULT_ODDS_TIERS;
  const votes = votesFor(s, found.round, found.q);
  const entrants = [...s.teams.map((t) => t.id), HOUSE_ID];
  const rank = rankOdds(votes, entrants, tiers);
  const byVotes = [...entrants].sort((a, b) => votes[b] - votes[a]);
  return {
    activityId: gameId,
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
  const taken = oddsQuestionFor(s, q.oddsFor);
  if (taken && taken.q.id !== q.id) throw new UserError(`Another poll (in ${taken.round.name}) already sets the odds for that game.`);
}

/** Each team's (and the House's) points in a game, not counting odds bonuses. */
function gamePoints(s: ServerState, gameId: string): Map<string, number> {
  const out = new Map<string, number>();
  const tag = oddsTag(gameId);
  for (const e of s.ledger) {
    if (e.voided || e.activityId !== gameId || e.questionId === tag) continue;
    out.set(e.teamId, (out.get(e.teamId) ?? 0) + e.points);
  }
  return out;
}

/**
 * Keeps every game's odds bonuses in step: the winners (highest points, all
 * ties) get their tier's bonus. Old entries are voided and replaced when
 * anything changes. Returns true if anything changed.
 */
export function syncOdds(s: ServerState, now: number): boolean {
  let changed = false;
  for (const game of s.activities) {
    if (!game.house) continue;
    const tag = oddsTag(game.id);
    const board = oddsBoard(s, game.id);
    const want = new Map<string, { points: number; reason: string }>();
    if (board) {
      const pts = gamePoints(s, game.id);
      const entrants = new Set(board.tiers.flatMap((t) => t.entrants));
      const scores = [...pts].filter(([id]) => entrants.has(id));
      const top = Math.max(0, ...scores.map(([, n]) => n));
      if (top > 0) {
        for (const [id, n] of scores) {
          if (n !== top) continue;
          const tier = board.tiers.find((t) => t.entrants.includes(id))!;
          if (tier.bonus > 0) want.set(id, { points: tier.bonus, reason: `${tier.name} bonus` });
        }
      }
    }
    const have = s.ledger.filter((e) => !e.voided && e.questionId === tag);
    const same =
      have.length === want.size && have.every((e) => want.get(e.teamId)?.points === e.points && want.get(e.teamId)?.reason === e.reason && e.activityId === game.id);
    if (same) continue;
    for (const e of have) {
      e.voided = true;
      e.voidedAt = now;
    }
    for (const [teamId, w] of want) {
      s.ledger.push({
        id: newId(s, "e"),
        at: now,
        teamId,
        playerId: null,
        activityId: game.id,
        points: w.points,
        reason: w.reason,
        kind: "bonus",
        placement: null,
        questionId: tag,
        voided: false,
        voidedAt: null,
        revealed: false,
      });
    }
    changed = true;
  }
  return changed;
}
