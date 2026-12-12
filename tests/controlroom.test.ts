// Control room conveniences: hiding old activities, the readiness checklist,
// undo, and guarding against double taps from two hosts.

import { describe, expect, it } from "vitest";
import { FINAL_REVEAL_MS, SPIN_MS } from "../shared/types";
import { runAction, type Actor } from "../worker/logic";
import { freshState, migrate, type ServerState } from "../worker/state";
import { hostView, playerView } from "../worker/views";

const HOST: Actor = { role: "host", playerId: null };
const T0 = 1_700_000_000_000;

describe("old activities", () => {
  it("can be hidden and shown again, but running order slots can't", () => {
    const s = freshState(T0);
    migrate(s);
    const old = (runAction(s, HOST, "activity.create", { name: "Charades", format: "live", kind: "team", scoring: "placement", placements: [3, 2, 1] }, T0).data as { id: string }).id;
    runAction(s, HOST, "activity.hide", { ids: [old] }, T0);
    expect(hostView(s, [], T0).activities.find((a) => a.id === old)!.hidden).toBe(true);
    expect(runAction(s, HOST, "activity.hide", { ids: [old] }, T0).noChange).toBe(true);
    runAction(s, HOST, "activity.hide", { ids: [old], hidden: false }, T0);
    expect(hostView(s, [], T0).activities.find((a) => a.id === old)!.hidden).toBe(false);
    expect(() => runAction(s, HOST, "activity.hide", { ids: [s.runSheet![0]] }, T0)).toThrow(/running order/);
  });
});

function ready(): ServerState {
  const s = freshState(T0);
  runAction(s, HOST, "guest.add", { names: ["Ava", "Ben", "Cleo", "Dev"].join("\n") }, T0);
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

describe("two control rooms", () => {
  it("refuse a quiz step meant for a question that's already gone", () => {
    const s = ready();
    const r1 = s.runSheet![0];
    for (const prompt of ["One?", "Two?"]) runAction(s, HOST, "quiz.question.save", { activityId: r1, question: { type: "choice", prompt, options: ["a", "b"], correctIndex: 0 } }, T0);
    runAction(s, HOST, "quiz.start", { activityId: r1 }, T0);
    runAction(s, HOST, "quiz.open", { at: -1 }, T0);
    runAction(s, HOST, "quiz.reveal", { at: 0 }, T0);
    // Jack opens question 2; Finn, still looking at question 1, taps Next and Reveal.
    runAction(s, HOST, "quiz.open", { at: 0 }, T0);
    expect(s.quiz.index).toBe(1);
    expect(() => runAction(s, HOST, "quiz.reveal", { at: 0 }, T0)).toThrow(/moved on/);
    expect(() => runAction(s, HOST, "quiz.close", { at: 0 }, T0)).toThrow(/moved on/);
    expect(s.quiz.phase).toBe("open");
    runAction(s, HOST, "quiz.reveal", { at: 1 }, T0);
    expect(() => runAction(s, HOST, "quiz.open", { at: 0 }, T0)).toThrow(/moved on|last question/);
  });

  it("don't reveal the leaderboard twice", () => {
    const s = ready();
    runAction(s, HOST, "score.adjust", { teamId: s.teams[0].id, points: 3, reason: "Bonus" }, T0);
    runAction(s, HOST, "standings.reveal", { seq: 0 }, T0);
    expect(() => runAction(s, HOST, "standings.reveal", { seq: 0 }, T0)).toThrow(/just revealed/);
  });
});

describe("rehearsals", () => {
  it("draw only test guests, and ending one clears only what it made", () => {
    const s = freshState(T0);
    migrate(s);
    runAction(s, HOST, "guest.add", { names: "Ava\nBen" }, T0);
    for (const p of s.players) runAction(s, { role: "player", playerId: null }, "player.claim", { playerId: p.id, emoji: "🎅" }, T0);
    const [ava, ben] = s.players;
    ava.snaps = { baby: "snap-baby-ava", oldest: "snap-old-ava" };
    runAction(s, { role: "player", playerId: ava.id }, "player.answers", { dish: "Trifle", category: "dessert", dietary: "", facts: ["x"], screenMinutes: 60 }, T0);
    for (const text of ["Mission one", "Mission two"]) runAction(s, HOST, "missions.add", { text }, T0);
    runAction(s, HOST, "missions.handOut", {}, T0);
    const avaMission = s.missions.assigned[ava.id]?.missionId;
    expect(avaMission).toBeTruthy();

    runAction(s, HOST, "rehearsal.start", { count: 4 }, T0);
    expect(() => runAction(s, HOST, "rehearsal.start", {}, T0)).toThrow(/already/);
    expect(s.players.filter((p) => p.isTest)).toHaveLength(4);
    expect(hostView(s, [], T0).rehearsal).toBe(true);

    runAction(s, HOST, "draw.lock", {}, T0);
    let now = T0 + 1000;
    while (s.draw.phase !== "complete") {
      runAction(s, HOST, "draw.spin", { expectedStep: s.draw.step }, now);
      now += SPIN_MS + FINAL_REVEAL_MS;
    }
    expect(ava.teamId).toBeNull();
    expect(ben.teamId).toBeNull();
    expect(s.players.filter((p) => p.isTest).every((p) => p.teamId)).toBe(true);
    expect(() => runAction(s, HOST, "team.add", { playerId: ben.id, teamId: "random" }, now)).toThrow(/isn.t playing in this rehearsal/);
    runAction(s, HOST, "score.adjust", { teamId: s.teams[0].id, points: 3, reason: "Rehearsal bonus" }, now);

    expect(() => runAction(s, HOST, "rehearsal.end", {}, now)).toThrow(/Confirm/);
    runAction(s, HOST, "rehearsal.end", { confirm: true }, now);
    expect(s.players.map((p) => p.name)).toEqual(["Ava", "Ben"]);
    expect(s.ledger).toHaveLength(0);
    expect(s.teams).toHaveLength(0);
    expect(s.draw.phase).toBe("draft");
    expect(s.rehearsal).toBeNull();
    // Real guests keep their answers, photos and missions.
    expect(ava.answers?.dish).toBe("Trifle");
    expect(ava.snaps?.baby).toBe("snap-baby-ava");
    expect(s.missions.assigned[ava.id]?.missionId).toBe(avaMission);
    expect(s.missions.assigned[ava.id]?.status).toBe("active");
  });
});

describe("the rules of the evening", () => {
  it("start with a set to edit, show one at a time before the draw, and give way to the draw", () => {
    const s = freshState(T0);
    migrate(s);
    expect(s.rules!.length).toBeGreaterThan(3);
    runAction(s, HOST, "rules.save", { items: ["  Be nice  ", "", "No cheating"] }, T0);
    expect(s.rules).toEqual(["Be nice", "No cheating"]);
    expect(() => runAction(s, HOST, "rules.next", {}, T0)).toThrow(/first/);
    runAction(s, HOST, "stage.show", { screen: "rules" }, T0);
    expect(hostView(s, [], T0).rulesShown).toBe(1);
    runAction(s, HOST, "rules.next", { at: 1 }, T0);
    expect(s.rulesShown).toBe(2);
    // A second control room's stale tap doesn't skip ahead.
    expect(runAction(s, HOST, "rules.next", { at: 1 }, T0).noChange).toBe(true);
    runAction(s, HOST, "guest.add", { names: "Ava\nBen" }, T0);
    for (const p of s.players) runAction(s, { role: "player", playerId: null }, "player.claim", { playerId: p.id, emoji: "🎅" }, T0);
    runAction(s, HOST, "draw.lock", {}, T0);
    expect(s.stage.screen).toBe("teams");
    expect(() => runAction(s, HOST, "rules.save", { items: Array.from({ length: 9 }, (_, i) => `Rule ${i}`) }, T0)).toThrow(/Up to/);
  });
});

describe("the rules, after notifications were added", () => {
  it("update rules nobody has edited, and leave edited ones alone", () => {
    const s = freshState(T0);
    migrate(s);
    const latest = [...s.rules!];
    expect(latest.some((r) => r.startsWith("Set up Friendsmas on your phone"))).toBe(true);
    expect(latest.length).toBeLessThanOrEqual(8);
    // Guests don't know about secret missions until one arrives.
    expect(latest.join(" ")).not.toMatch(/mission/i);
    const missions = "Everyone has a secret mission on their phone. Pull it off unnoticed for 5 bonus points. Get caught and it fails.";
    const notify =
      "Turn on notifications so your mission reaches you. iPhone: in Safari tap Share, Add to Home Screen, open Friendsmas from there and tap Turn on notifications. Android: just tap it.";
    expect(latest.join(" ")).toMatch(/last tap before time's up counts/);
    const previous = [
      "The TV draws the teams. No swapping, no complaints.",
      "Four quiz rounds of 10 questions. Answer on your phones: usually one answer per team, sometimes everyone on their own.",
      "Between the quiz rounds, three Beat the House games. The hosts play too.",
      "The House matches the lowest team's score in every quiz round, and wins any tie.",
      "To play, set up Friendsmas on your phone. iPhone: in Safari tap Share, Add to Home Screen, open Friendsmas from there and tap Turn on notifications. Android: tap Turn on notifications.",
      "The leaderboard is revealed between rounds. Some points stay secret until then.",
      "If the House finishes top, the House wins Friendsmas. Don't let that happen.",
      "The hosts' decision is final.",
    ];
    const at = previous.findIndex((r) => r.startsWith("To play"));
    const rest = previous.filter((_, i) => i !== at);
    for (const old of [
      previous,
      [...rest.slice(0, at), missions, ...rest.slice(at)],
      [...rest.slice(0, at), missions, notify, ...rest.slice(at)],
    ]) {
      s.rules = old;
      migrate(s);
      expect(s.rules).toEqual(latest);
    }
    // The 11 rules from before they were cut to 8, even mid-way through showing them.
    s.rules = [

  "The TV draws the teams. No swapping, no complaints.",
  "Four quiz rounds of 10 questions, answered on your phones.",
  "Most questions take one answer per team. It shows on both your phones and either of you can change it: the last tap before time's up counts. Talk it over, then one of you taps.",
  "Some questions are every person for themselves. Polls: everyone in the majority scores for their team. Closest guess: if either of you is closest, your team scores.",
  "Who's who? goes team by team. Each team gets its own set of photos or facts from people on the other teams, and matches each one to a name.",
  "Between the quiz rounds, three Beat the House games. The hosts play too.",
  "The House matches the lowest team's score in every quiz round, and wins any tie.",
  "To play, set up Friendsmas on your phone. iPhone: in Safari tap Share, Add to Home Screen, open Friendsmas from there and tap Turn on notifications. Android: tap Turn on notifications.",
  "The leaderboard is revealed between rounds. Some points stay secret until then.",
  "If the House finishes top, the House wins Friendsmas. Don't let that happen.",
  "The hosts' decision is final.",
    ];
    s.rulesShown = 11;
    migrate(s);
    expect(s.rules).toEqual(latest);
    expect(s.rulesShown).toBe(latest.length);
    s.rules = ["Our own rule"];
    migrate(s);
    expect(s.rules).toEqual(["Our own rule"]);
  });
});

describe("the rules during the draw", () => {
  it("can go up after the draw is locked, and give way when the wheel spins", () => {
    const s = freshState(T0);
    migrate(s);
    runAction(s, HOST, "guest.add", { names: "Ava\nBen\nCleo\nDev" }, T0);
    for (const p of s.players) runAction(s, { role: "player", playerId: null }, "player.claim", { playerId: p.id, emoji: "🎅" }, T0);
    runAction(s, HOST, "draw.lock", {}, T0);
    runAction(s, HOST, "stage.show", { screen: "rules" }, T0);
    expect(s.stage.screen).toBe("rules");
    runAction(s, HOST, "draw.spin", { expectedStep: s.draw.step }, T0 + 1000);
    expect(s.stage.screen).not.toBe("rules");
  });
});

describe("rehearsals with real phones", () => {
  it("let picked guests and hosts play, leave everyone else out, and put missions back afterwards", () => {
    const s = freshState(T0);
    migrate(s);
    runAction(s, HOST, "guest.add", { names: "Jack\nAva\nBen\nCleo" }, T0);
    for (const p of s.players) runAction(s, { role: "player", playerId: null }, "player.claim", { playerId: p.id, emoji: "🎅" }, T0);
    const [jack, ava, ben, cleo] = s.players;
    runAction(s, HOST, "guest.house", { id: jack.id, on: true }, T0);
    for (const text of ["One", "Two", "Three", "Four"]) runAction(s, HOST, "missions.add", { text }, T0);
    runAction(s, HOST, "missions.assign", { playerId: cleo.id, missionId: s.missions.list[0].id }, T0);

    expect(() => runAction(s, HOST, "rehearsal.start", { count: 0, playerIds: [jack.id] }, T0)).toThrow(/at least two/);
    runAction(s, HOST, "rehearsal.start", { count: 0, playerIds: [jack.id, ava.id] }, T0 + 1);
    expect(playerView(s, jack.id, T0).rehearsalIds).toEqual([jack.id, ava.id]);

    // Missions in a rehearsal only go to the people playing in it, hosts included.
    runAction(s, HOST, "missions.handOut", {}, T0 + 2);
    expect(Object.keys(s.missions.assigned).sort()).toEqual([jack.id, ava.id, cleo.id].sort());
    expect(s.missions.assigned[ben.id]).toBeUndefined();

    runAction(s, HOST, "draw.lock", {}, T0 + 3);
    let now = T0 + 1000;
    while (s.draw.phase !== "complete") {
      runAction(s, HOST, "draw.spin", { expectedStep: s.draw.step }, now);
      now += SPIN_MS + FINAL_REVEAL_MS;
    }
    expect(jack.teamId).toBeTruthy();
    expect(ava.teamId).toBeTruthy();
    expect(ben.teamId).toBeNull();
    expect(cleo.teamId).toBeNull();
    expect(() => runAction(s, HOST, "team.add", { playerId: ben.id, teamId: "random" }, now)).toThrow(/isn.t playing/);

    runAction(s, HOST, "rehearsal.end", { confirm: true }, now);
    // Back to how things were: only Cleo's mission from before, and Jack is a host again with no team.
    expect(Object.keys(s.missions.assigned)).toEqual([cleo.id]);
    expect(jack.teamId).toBeNull();
    expect(jack.house).toBe(true);
    expect(s.teams).toHaveLength(0);
  });
});
