// Events other than the original Friendsmas: their own rules, running order
// and survey, plus keep-together pairs in the draw.

import { describe, expect, it } from "vitest";
import { DEFAULT_RULES } from "../shared/types";
import { eventConfig, OTHER_EVENTS } from "../shared/events";
import { runAction, type Actor } from "../worker/logic";
import { missingAnswers } from "../worker/guests";
import { freshState, migrate, type ServerState } from "../worker/state";
import { stageView } from "../worker/views";

const HOST: Actor = { role: "host", playerId: null };
const T0 = 1_700_000_000_000;

function withGuests(s: ServerState, names: string[]): ServerState {
  runAction(s, HOST, "guest.add", { names: names.join("\n") }, T0);
  for (const p of s.players) runAction(s, { role: "player", playerId: null }, "player.claim", { playerId: p.id, emoji: "🎅" }, T0);
  return s;
}
const player = (id: string): Actor => ({ role: "player", playerId: id });
const names = (s: ServerState) => s.runSheet!.map((id) => s.activities.find((a) => a.id === id)!.name);

describe("the original Friendsmas", () => {
  it("is unchanged: four rounds, three games, the original rules and survey", () => {
    const s = migrate(freshState(T0));
    expect(s.slug).toBeUndefined();
    expect(names(s)).toEqual(["Round 1", "Beat the House 1", "Round 2", "Beat the House 2", "Round 3", "Beat the House 3", "Round 4"]);
    expect(s.rules).toEqual(DEFAULT_RULES);
    expect(eventConfig(undefined).survey).toEqual({ dish: true, facts: true, baby: true, oldest: true, screen: true, extraPhoto: "", memory: "" });
    const ava = withGuests(s, ["Ava"]).players[0];
    expect(missingAnswers(s, ava)).toEqual(["a baby photo", "the oldest photo in your camera roll", "your screen time"]);
  });
});

describe("Familymas", () => {
  it("starts with three rounds, two games and its own rules", () => {
    const s = migrate(freshState(T0, "familymas"));
    expect(s.slug).toBe("familymas");
    expect(names(s)).toEqual(["Round 1", "Beat the House 1", "Round 2", "Beat the House 2", "Round 3"]);
    expect(s.rules).toEqual(OTHER_EVENTS.familymas.rules);
    expect(s.rules!.join(" ")).not.toMatch(/Friendsmas/);
    expect(s.rules!.every((r) => r.length <= 200)).toBe(true);
    expect(s.mashNames).toEqual([]);
  });

  it("asks only its own survey questions", () => {
    const s = withGuests(migrate(freshState(T0, "familymas")), ["Ava", "Ben"]);
    const ava = s.players[0];
    expect(() => runAction(s, player(ava.id), "player.answers", { facts: ["I can juggle"], memory: "Snow!" }, T0)).toThrow(/baby photo/);
    ava.snaps = { baby: "img-baby" };
    expect(() => runAction(s, player(ava.id), "player.answers", { facts: ["I can juggle"], memory: "Snow!" }, T0)).toThrow(/past family Christmas/);
    ava.snaps.extra = "img-extra";
    expect(() => runAction(s, player(ava.id), "player.answers", { facts: ["I can juggle"] }, T0)).toThrow(/favourite Christmas memory/);
    // No dish, no oldest photo, no screen time.
    runAction(s, player(ava.id), "player.answers", { facts: ["I can juggle"], memory: "The year it snowed" }, T0);
    expect(ava.answers).toMatchObject({ dish: "", dishes: [], memory: "The year it snowed" });
    expect(missingAnswers(s, ava)).toEqual([]);
    // Nothing on the welcome menu.
    expect(stageView(s, T0).menu).toEqual([]);
  });

  it("keeps a keep-together pair on the same team, every time", () => {
    for (let round = 0; round < 30; round++) {
      const s = withGuests(migrate(freshState(T0, "familymas")), ["Mum", "Kid", "Dad", "Gran", "Pop", "Aunty", "Uncle", "Cousin"]);
      const [mum, kid, dad] = s.players;
      runAction(s, HOST, "draw.together.add", { a: kid.id, b: mum.id }, T0);
      runAction(s, HOST, "draw.apart.add", { a: mum.id, b: dad.id }, T0);
      runAction(s, HOST, "draw.lock", {}, T0);
      expect(kid.teamId).toBe(mum.teamId);
      expect(dad.teamId).not.toBe(mum.teamId);
    }
  });

  it("won't draw a pair that's on both lists", () => {
    const s = withGuests(migrate(freshState(T0, "familymas")), ["Mum", "Kid", "Dad", "Gran"]);
    const [mum, kid] = s.players;
    runAction(s, HOST, "draw.together.add", { a: kid.id, b: mum.id }, T0);
    runAction(s, HOST, "draw.apart.add", { a: kid.id, b: mum.id }, T0);
    expect(() => runAction(s, HOST, "draw.lock", {}, T0)).toThrow(/keep-together and keep-apart/);
  });
});
