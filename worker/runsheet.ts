// Reordering the running order. Everything stays attached to an activity
// (it all hangs off the activity's id), so a move is just a swap of two ids.
// The activity on the TV and anything already played are locked in place.
// Default names ("Round 2", "Beat the House 1") follow their new position.

import { UserError, type Handler } from "./common";
import type { Activity, ServerState } from "./state";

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

export const runSheetHost: Record<string, Handler> = {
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
