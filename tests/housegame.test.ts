// Beat the House rounds in the running order: the House plays the game too,
// and the host enters every team's and the House's points.

import { describe, expect, it } from "vitest";
import { FINAL_REVEAL_MS, HOUSE_ID, SPIN_MS } from "../shared/types";
import { runAction, type Actor } from "../worker/logic";
import { freshState, migrate, type ServerState } from "../worker/state";
import { hostView, stageView } from "../worker/views";

const HOST: Actor = { role: "host", playerId: null };
const T0 = 1_700_000_000_000;

function ready(): ServerState {
  const s = freshState(T0);
  runAction(s, HOST, "guest.add", { names: ["Ava", "Ben", "Cleo", "Dev", "Eli", "Fran"].join("\n") }, T0);
  for (const p of s.players) runAction(s, { role: "player", playerId: null }, "player.claim", { playerId: p.id, emoji: "🎅" }, T0);
  migrate(s);
  runAction(s, HOST, "draw.lock", {}, T0);
  let now = T0 + 1000;
  while (s.draw.phase !== "complete") {
    runAction(s, HOST, "draw.spin", { expectedStep: s.draw.step }, now);
    now += SPIN_MS + FINAL_REVEAL_MS;
  }
  return s;
}
const live = (s: ServerState, id: string) => s.ledger.filter((e) => !e.voided && e.activityId === id);
const total = (s: ServerState, id: string, who: string) => live(s, id).filter((e) => e.teamId === who).reduce((n, e) => n + e.points, 0);

describe("Beat the House rounds", () => {
  it("take each team's and the House's points, and replace them when saved again", () => {
    const s = ready();
    const bth = s.runSheet![1];
    const [t1, t2, t3] = s.teams;
    expect(hostView(s, [], T0).activities.find((a) => a.id === bth)!.housePlays).toBe(true);
    expect(hostView(s, [], T0).activities.find((a) => a.id === s.runSheet![0])!.housePlays).toBe(false);

    runAction(s, HOST, "house.points", { activityId: bth, points: { [t1.id]: 5, [t2.id]: "3", [t3.id]: "", [HOUSE_ID]: 8 } }, T0);
    expect(total(s, bth, t1.id)).toBe(5);
    expect(total(s, bth, t2.id)).toBe(3);
    expect(total(s, bth, t3.id)).toBe(0);
    expect(total(s, bth, HOUSE_ID)).toBe(8);
    expect(live(s, bth)).toHaveLength(3);

    // Change one team, clear another: only those change; the old entries are voided, not deleted.
    const before = s.ledger.length;
    runAction(s, HOST, "house.points", { activityId: bth, points: { [t1.id]: 5, [t2.id]: "", [t3.id]: 2, [HOUSE_ID]: 8 } }, T0 + 1);
    expect(total(s, bth, t2.id)).toBe(0);
    expect(total(s, bth, t3.id)).toBe(2);
    expect(s.ledger.length).toBe(before + 1);
    expect(s.ledger.filter((e) => e.voided && e.activityId === bth)).toHaveLength(1);

    // Same again: nothing changes.
    expect(runAction(s, HOST, "house.points", { activityId: bth, points: { [t1.id]: 5, [t3.id]: 2, [HOUSE_ID]: 8 } }, T0 + 2).noChange).toBe(true);
  });

  it("show the House among the teams in the results, even on zero", () => {
    const s = ready();
    const bth = s.runSheet![1];
    const [t1] = s.teams;
    runAction(s, HOST, "house.points", { activityId: bth, points: { [t1.id]: 4 } }, T0);
    runAction(s, HOST, "results.show", { activityId: bth }, T0);
    const res = stageView(s, T0).results!;
    expect(res.house).toBe(0);
    expect(res.rows.find((r) => r.teamId === t1.id)!.points).toBe(4);
  });

  it("let the House top the leaderboard", () => {
    const s = ready();
    const bth = s.runSheet![1];
    runAction(s, HOST, "house.points", { activityId: bth, points: { [s.teams[0].id]: 3, [HOUSE_ID]: 10 } }, T0);
    runAction(s, HOST, "standings.reveal", {}, T0);
    expect(stageView(s, T0).standings!.house!.rank).toBe(1);
  });

  it("can have a photo for the TV, replaced or removed", () => {
    const s = ready();
    const bth = s.runSheet![1];
    runAction(s, HOST, "activity.image", { activityId: bth, imageId: "image-one" }, T0);
    // The TV only learns about a game once it's on screen.
    expect(stageView(s, T0).activities.some((a) => a.id === bth)).toBe(false);
    runAction(s, HOST, "stage.show", { screen: "activity", activityId: bth }, T0);
    expect(stageView(s, T0).activities.find((a) => a.id === bth)!.imageId).toBe("image-one");
    expect(runAction(s, HOST, "activity.image", { activityId: bth, imageId: "image-two" }, T0).deleteImages).toEqual(["image-one"]);
    expect(runAction(s, HOST, "activity.image", { activityId: bth, imageId: "image-two" }, T0).noChange).toBe(true);
    expect(runAction(s, HOST, "activity.image", { activityId: bth, imageId: null }, T0).deleteImages).toEqual(["image-two"]);
    expect(hostView(s, [], T0).activities.find((a) => a.id === bth)!.imageId).toBeNull();
  });

  it("refuse bad points, quiz rounds and activities outside the running order", () => {
    const s = ready();
    const bth = s.runSheet![1];
    expect(() => runAction(s, HOST, "house.points", { activityId: bth, points: { [HOUSE_ID]: -1 } }, T0)).toThrow(/whole number/);
    expect(() => runAction(s, HOST, "house.points", { activityId: bth, points: { [HOUSE_ID]: 2.5 } }, T0)).toThrow(/whole number/);
    expect(() => runAction(s, HOST, "house.points", { activityId: bth, points: { nope: 1 } }, T0)).toThrow(/no longer exists/);
    expect(() => runAction(s, HOST, "house.points", { activityId: s.runSheet![0], points: {} }, T0)).toThrow(/isn't a Beat the House/);
  });
});
