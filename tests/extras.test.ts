// The survey's baby photo, oldest photo and screen time.

import { describe, expect, it } from "vitest";
import { runAction, type Actor } from "../worker/logic";
import { missingAnswers } from "../worker/guests";
import { freshState } from "../worker/state";
import { hostView, playerView, stageView } from "../worker/views";

const HOST: Actor = { role: "host", playerId: null };
const T0 = 1_700_000_000_000;

function setup() {
  const s = freshState(T0);
  runAction(s, HOST, "guest.add", { names: "Ava\nBen" }, T0);
  for (const p of s.players) runAction(s, { role: "player", playerId: null }, "player.claim", { playerId: p.id, emoji: "🎅" }, T0);
  const ava = s.players[0];
  return { s, ava, me: { role: "player", playerId: ava.id } as Actor };
}
const answers = { dish: "Trifle", category: "dessert", dietary: "", facts: ["I once met a goat"] };

describe("survey photos and screen time", () => {
  it("are required for players", () => {
    const { s, ava, me } = setup();
    expect(() => runAction(s, me, "player.answers", { ...answers, screenMinutes: 120 }, T0)).toThrow(/baby photo/);
    ava.snaps = { baby: "snap-1" };
    expect(() => runAction(s, me, "player.answers", { ...answers, screenMinutes: 120 }, T0)).toThrow(/oldest photo/);
    ava.snaps.oldest = "snap-2";
    expect(() => runAction(s, me, "player.answers", answers, T0)).toThrow(/screen time/);
    expect(() => runAction(s, me, "player.answers", { ...answers, screenMinutes: 25 * 60 }, T0)).toThrow(/24 hours/);
    runAction(s, me, "player.answers", { ...answers, screenMinutes: 270 }, T0);
    expect(ava.answers!.screenMinutes).toBe(270);
    expect(missingAnswers(s, ava)).toEqual([]);
    expect(playerView(s, ava.id, T0).myQuestionnaire!.screenMinutes).toBe(270);
    expect(playerView(s, ava.id, T0).mySnaps).toEqual({ baby: "snap-1", oldest: "snap-2" });
    expect(hostView(s, [], T0).roster.find((p) => p.id === ava.id)!.snaps.oldest).toBe("snap-2");
  });

  it("stay private: never sent to the TV or other phones", () => {
    const { s, ava, me } = setup();
    ava.snaps = { baby: "snap-baby", oldest: "snap-oldest" };
    runAction(s, me, "player.answers", { ...answers, screenMinutes: 271 }, T0);
    const out = JSON.stringify([stageView(s, T0), playerView(s, s.players[1].id, T0), playerView(s, null, T0)]);
    expect(out).not.toContain("snap-baby");
    expect(out).not.toContain("snap-oldest");
    expect(out).not.toContain("271");
  });

  it("are optional for the House, and kept when the control room edits other answers", () => {
    const { s, ava, me } = setup();
    runAction(s, me, "player.answers", { ...answers, facts: [], house: true }, T0);
    expect(missingAnswers(s, ava)).toEqual([]);
    // Switching to playing makes them required.
    expect(() => runAction(s, me, "player.answers", { ...answers, house: false, screenMinutes: 60 }, T0 + 1)).toThrow(/baby photo/);
  });

  it("flags guests who answered before these questions were added", () => {
    const { s, ava } = setup();
    ava.answers = { dish: "Trifle", category: "dessert", dietary: "", facts: [{ id: "f1", text: "x" }], completedAt: T0, updatedAt: T0 };
    expect(missingAnswers(s, ava)).toEqual(["a baby photo", "the oldest photo in your camera roll", "your screen time"]);
    expect(playerView(s, ava.id, T0).myQuestionnaire!.screenMinutes).toBeNull();
    // The control room's editor leaves screen time alone.
    ava.answers.screenMinutes = 200;
    runAction(s, HOST, "guest.answers", { playerId: ava.id, ...answers }, T0);
    expect(ava.answers!.screenMinutes).toBe(200);
  });

  it("lets a guest remove a photo, which deletes it", () => {
    const { s, ava, me } = setup();
    ava.snaps = { baby: "snap-1", oldest: "snap-2" };
    const r = runAction(s, me, "player.snap.remove", { kind: "baby" }, T0);
    expect(r.deleteImages).toEqual(["snap-1"]);
    expect(ava.snaps).toEqual({ oldest: "snap-2" });
    expect(() => runAction(s, me, "player.snap.remove", { kind: "selfie" }, T0)).toThrow(/photo questions/);
  });
});
