// Reordering the running order. Everything stays attached to an activity
// (it all hangs off the activity's id), so a move is just a swap of two ids.
// The activity on the TV and anything already played are locked in place.
// Default names ("Round 2", "Beat the House 1") follow their new position.

import { rulesUnedited, suggestedRules } from "../shared/events";
import { UserError, type Handler } from "./common";
import { makeSlot, settingsOf, type Activity, type ServerState } from "./state";

const SHOWS_ACTIVITY = new Set(["activity", "quiz", "results", "house", "poll"]);

/** Why an activity can't move, or null. */
export function runSheetLock(s: ServerState, a: Activity): string | null {
  if (s.stage.activityId === a.id && SHOWS_ACTIVITY.has(s.stage.screen)) return "it's on the TV";
  if ((s.stage.screen === "quiz" || s.stage.screen === "poll") && s.quiz.activityId === a.id) return "it's on the TV";
  if (s.ledger.some((e) => !e.voided && e.activityId === a.id)) return "it's been played";
  if (a.resultsShown || a.house?.settled) return "it's been played";
  if ((a.questions ?? []).some((q) => s.quiz.revealed.includes(q.id))) return "it's been played";
  if ((a.polls ?? []).some((q) => s.quiz.revealed.includes(q.id))) return "it's been played";
  return null;
}

const DEFAULT_ROUND = /^Round \d+$/;
const DEFAULT_GAME = /^Beat the House \d+$/;

/** Renumbers default-named rounds and games by where they now sit. Names the host has changed are left alone. */
export function renumberRunSheet(s: ServerState): void {
  let round = 0;
  let game = 0;
  for (const id of s.runSheet ?? []) {
    const a = s.activities.find((x) => x.id === id);
    if (!a) continue;
    if (a.format === "quiz") {
      round++;
      if (DEFAULT_ROUND.test(a.name)) a.name = `Round ${round}`;
    } else if (a.house) {
      game++;
      if (DEFAULT_GAME.test(a.name)) a.name = `Beat the House ${game}`;
    }
  }
}

/** How many quiz rounds and Beat the House games the running order has. */
export function runSheetShape(s: ServerState): { rounds: number; games: number } {
  let rounds = 0;
  let games = 0;
  for (const id of s.runSheet ?? []) {
    const a = s.activities.find((x) => x.id === id);
    if (a?.format === "quiz") rounds++;
    else if (a?.house) games++;
  }
  return { rounds, games };
}

/**
 * After a round or game is added or removed: rules nobody has edited are
 * rewritten for the new numbers. Returns true if they were.
 */
export function followRules(s: ServerState, before: { rounds: number; games: number }, nameBefore?: string): boolean {
  // The original Friendsmas's rules are its own: never rewritten.
  if (!s.slug) return false;
  const settings = settingsOf(s);
  if (!rulesUnedited(s.rules, nameBefore ?? settings.name, before.rounds, before.games)) return false;
  const after = runSheetShape(s);
  s.rules = suggestedRules(settings.name, after.rounds, after.games, settings.missions);
  s.rulesShown = Math.min(s.rulesShown ?? 0, s.rules.length);
  return true;
}

const MAX_SLOTS = 15;

export const runSheetHost: Record<string, Handler> = {
  /** Adds an empty quiz round or Beat the House game to the end of the running order. */
  "runSheet.add": (s, _a, p, now) => {
    if (p.kind !== "round" && p.kind !== "house") throw new UserError("Add a quiz round or a game.");
    const order = (s.runSheet ??= []);
    if (order.length >= MAX_SLOTS) throw new UserError(`The running order can have up to ${MAX_SLOTS} rounds and games.`);
    const before = runSheetShape(s);
    const n = (p.kind === "round" ? before.rounds : before.games) + 1;
    const id = makeSlot(s, p.kind, n, now);
    order.push(id);
    renumberRunSheet(s);
    const rules = followRules(s, before);
    const name = s.activities.find((x) => x.id === id)!.name;
    return { audit: ["runSheet.add", `Added ${name}${rules ? " (rules updated)" : ""}`] };
  },

  /**
   * Takes a round or game out of the running order. An empty one is deleted;
   * one with questions or polls is kept under Other activities, so nothing
   * written is lost.
   */
  "runSheet.remove": (s, _a, p) => {
    const order = s.runSheet ?? [];
    const i = order.indexOf(p.activityId as string);
    if (i < 0) throw new UserError("That isn't in the running order.");
    const a = s.activities.find((x) => x.id === order[i])!;
    const why = runSheetLock(s, a);
    if (why) throw new UserError(`${a.name} can't be removed: ${why}.`);
    if (order.length <= 1) throw new UserError("Keep at least one round in the running order.");
    if (s.activities.some((x) => (x.questions ?? []).some((q) => q.oddsFor === a.id)))
      throw new UserError(`An odds poll in the quiz is about ${a.name}. Delete that poll question first.`);
    const before = runSheetShape(s);
    const name = a.name;
    order.splice(i, 1);
    const written = (a.questions?.length ?? 0) > 0 || (a.polls?.length ?? 0) > 0 || !!s.gameOdds?.[a.id];
    if (!written) s.activities = s.activities.filter((x) => x.id !== a.id);
    else a.name = `${name} (removed)`;
    renumberRunSheet(s);
    const rules = followRules(s, before);
    return {
      audit: ["runSheet.remove", `Removed ${name}${written ? " (kept under Other activities)" : ""}${rules ? " (rules updated)" : ""}`],
    };
  },

  /** Moves an activity one place up or down the running order. */
  "runSheet.move": (s, _a, p) => {
    const order = s.runSheet ?? [];
    const i = order.indexOf(p.activityId as string);
    if (i < 0) throw new UserError("That activity isn't in the running order.");
    const j = i + (p.direction === "up" ? -1 : 1);
    if (p.direction !== "up" && p.direction !== "down") throw new UserError("Move it up or down.");
    if (j < 0 || j >= order.length) return { noChange: true };
    const a = s.activities.find((x) => x.id === order[i])!;
    const b = s.activities.find((x) => x.id === order[j])!;
    for (const x of [a, b]) {
      const why = runSheetLock(s, x);
      if (why) throw new UserError(`${x.name} can't move: ${why}.`);
    }
    [order[i], order[j]] = [order[j], order[i]];
    const before = a.name;
    renumberRunSheet(s);
    return { audit: ["runSheet.move", `Moved ${before} ${p.direction} (now number ${j + 1}${a.name !== before ? `, renamed ${a.name}` : ""})`] };
  },
};
