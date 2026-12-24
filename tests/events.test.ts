// Events other than the original Friendsmas: their own rules, running order
// and survey, plus keep-together pairs in the draw.

import { describe, expect, it } from "vitest";
import { DEFAULT_RULES } from "../shared/types";
import { defaultSettings, suggestedRules } from "../shared/events";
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
    expect(defaultSettings(undefined).survey).toEqual({ dish: true, facts: true, baby: true, oldest: true, screen: true, custom: [] });
    const ava = withGuests(s, ["Ava"]).players[0];
    expect(missingAnswers(s, ava)).toEqual(["a baby photo", "the oldest photo in your camera roll", "your screen time"]);
  });
});

describe("Familymas", () => {
  it("starts with three rounds, two games and its own rules", () => {
    const s = migrate(freshState(T0, "familymas"));
    expect(s.slug).toBe("familymas");
    expect(names(s)).toEqual(["Round 1", "Beat the House 1", "Round 2", "Beat the House 2", "Round 3"]);
    expect(s.rules).toEqual(suggestedRules("Familymas", 3, 2, true));
    expect(s.rules![1]).toMatch(/^Three quiz rounds/);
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
    expect(ava.answers).toMatchObject({ dish: "", dishes: [], custom: { memory: "The year it snowed" } });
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

describe("changing the running order", () => {
  it("adds and removes rounds and games, renumbering them and keeping the rules in step", () => {
    const s = migrate(freshState(T0, "familymas"));
    const game2 = s.runSheet![3];
    runAction(s, HOST, "runSheet.remove", { activityId: game2 }, T0);
    expect(names(s)).toEqual(["Round 1", "Beat the House 1", "Round 2", "Round 3"]);
    expect(s.activities.some((a) => a.id === game2)).toBe(false);
    expect(s.rules![4]).toMatch(/^Between rounds, one Beat the House game\./);
    runAction(s, HOST, "runSheet.remove", { activityId: s.runSheet![1] }, T0);
    expect(s.rules![4]).toMatch(/^The House scores the same/);
    runAction(s, HOST, "runSheet.add", { kind: "round" }, T0);
    expect(names(s)).toEqual(["Round 1", "Round 2", "Round 3", "Round 4"]);
    expect(s.rules![1]).toMatch(/^Four quiz rounds/);
    runAction(s, HOST, "runSheet.add", { kind: "house" }, T0);
    expect(names(s).at(-1)).toBe("Beat the House 1");
  });

  it("keeps a removed round's questions, and leaves edited rules alone", () => {
    const s = migrate(freshState(T0, "familymas"));
    const r1 = s.runSheet![0];
    runAction(s, HOST, "quiz.question.save", { activityId: r1, question: { type: "truefalse", prompt: "Is the sky blue?", correctIndex: 0 } }, T0);
    s.rules = ["Our own rules"];
    runAction(s, HOST, "runSheet.remove", { activityId: r1 }, T0);
    expect(s.activities.find((a) => a.id === r1)!.name).toBe("Round 1 (removed)");
    expect(names(s)[0]).toBe("Beat the House 1");
    expect(s.rules).toEqual(["Our own rules"]);
  });

  it("won't remove what's on the TV", () => {
    const s = migrate(freshState(T0, "familymas"));
    const g = s.runSheet![1];
    s.stage = { screen: "activity", activityId: g, timer: null };
    expect(() => runAction(s, HOST, "runSheet.remove", { activityId: g }, T0)).toThrow(/on the TV/);
  });
});

describe("team size", () => {
  it("makes even teams, at most one person apart", async () => {
    const { teamSizesFor, teamShape } = await import("../shared/types");
    expect(teamSizesFor(15, 4, null)).toEqual([4, 4, 4, 3]);
    expect(teamSizesFor(16, 4, null)).toEqual([4, 4, 4, 4]);
    expect(teamSizesFor(14, 3, null)).toEqual([3, 3, 3, 3, 2]);
    expect(teamSizesFor(7, 5, null)).toEqual([4, 3]);
    expect(teamSizesFor(15, 2, null)).toBeNull();
    expect(teamSizesFor(15, 2, "trio")).toEqual([...Array(6).fill(2), 3]);
    expect(teamShape(16, 4, null)).toBe("4 teams of 4");
    expect(teamShape(15, 4, null)).toBe("4 teams (4, 4, 4 and 3)");
  });

  it("draws teams of the chosen size, keeping pairs together", () => {
    const s = withGuests(migrate(freshState(T0, "familymas")), Array.from({ length: 15 }, (_, i) => `Guest ${i + 1}`));
    runAction(s, HOST, "draw.options", { teamSize: 4 }, T0);
    runAction(s, HOST, "draw.together.add", { a: s.players[0].id, b: s.players[1].id }, T0);
    runAction(s, HOST, "draw.lock", {}, T0);
    expect(s.teams.map((t) => t.memberIds.length).sort()).toEqual([3, 4, 4, 4]);
    expect(s.players[0].teamId).toBe(s.players[1].teamId);
    expect(() => runAction(s, HOST, "draw.options", { teamSize: 3 }, T0)).toThrow();
    expect(() => runAction(migrate(freshState(T0)), HOST, "draw.options", { teamSize: 9 }, T0)).toThrow(/2 to 6/);
  });
});

describe("event settings", () => {
  it("default to the original Friendsmas for the original event, even from before settings were stored", () => {
    const s = freshState(T0);
    delete s.settings;
    migrate(s);
    expect(s.settings).toMatchObject({ name: "Friendsmas", date: "2026-12-19", missions: true });
  });

  it("change from the control room, and the rules follow the name", () => {
    const s = migrate(freshState(T0, "familymas"));
    runAction(s, HOST, "settings.update", { name: "Boxing Day", date: "2026-12-26", survey: { custom: [], screen: true } }, T0);
    expect(s.settings).toMatchObject({ name: "Boxing Day", date: "2026-12-26" });
    expect(s.settings!.survey).toMatchObject({ custom: [], screen: true, baby: true });
    expect(s.rules!.join(" ")).toMatch(/House wins Boxing Day/);
    expect(() => runAction(s, HOST, "settings.update", { name: " " }, T0)).toThrow(/name/);
    expect(() => runAction(s, HOST, "settings.update", { date: "26/12" }, T0)).toThrow(/date/);
  });

  it("never rewrite the original Friendsmas's rules", () => {
    const s = migrate(freshState(T0));
    runAction(s, HOST, "settings.update", { missions: false }, T0);
    runAction(s, HOST, "runSheet.remove", { activityId: s.runSheet![1] }, T0);
    expect(s.rules).toEqual(DEFAULT_RULES);
  });
});

describe("secret missions off", () => {
  it("hands out none, shows none, and refuses the missions finale", () => {
    const s = withGuests(migrate(freshState(T0, "familymas")), ["Ava", "Ben", "Cam", "Dee"]);
    runAction(s, HOST, "missions.auto", { on: true }, T0);
    runAction(s, HOST, "settings.update", { missions: false }, T0);
    expect(s.rules!.join(" ")).not.toMatch(/mission/);
    runAction(s, HOST, "draw.lock", {}, T0);
    runAction(s, HOST, "draw.skip", {}, T0);
    expect(Object.keys(s.missions.assigned)).toEqual([]);
    expect(() => runAction(s, HOST, "missions.handOut", {}, T0)).toThrow(/turned off/);
    expect(() => runAction(s, HOST, "stage.show", { screen: "missions" }, T0)).toThrow(/turned off/);
    expect(stageView(s, T0).settings.missions).toBe(false);
  });

  it("can be turned off after handing out, which takes them back", () => {
    const s = withGuests(migrate(freshState(T0, "familymas")), ["Ava", "Ben", "Cam", "Dee"]);
    runAction(s, HOST, "draw.lock", {}, T0);
    runAction(s, HOST, "draw.skip", {}, T0);
    runAction(s, HOST, "missions.handOut", {}, T0);
    expect(Object.keys(s.missions.assigned).length).toBe(2);
    runAction(s, HOST, "settings.update", { missions: false }, T0);
    expect(Object.keys(s.missions.assigned)).toEqual([]);
    runAction(s, HOST, "settings.update", { missions: true }, T0);
    expect(s.rules!.join(" ")).toMatch(/secret mission/);
  });
});

describe("the host's own survey questions", () => {
  it("can be added, kept and removed, and guests must answer them", () => {
    const s = withGuests(migrate(freshState(T0, "familymas")), ["Ava", "Ben"]);
    const ava = s.players[0];
    expect(s.settings!.survey.custom.map((q) => q.id)).toEqual(["extra", "memory"]);
    runAction(s, HOST, "settings.update", {
      survey: {
        custom: [
          { id: "memory", kind: "text", prompt: "Your favourite Christmas memory" },
          { kind: "text", prompt: "Best present you ever got" },
          { kind: "photo", prompt: "Your pet" },
        ],
      },
    }, T0);
    const [memory, present, pet] = s.settings!.survey.custom;
    expect(memory.id).toBe("memory");
    expect(present.id).toMatch(/^q\d+$/);
    expect(pet).toMatchObject({ kind: "photo", prompt: "Your pet" });
    ava.snaps = { baby: "img-baby" };
    expect(() => runAction(s, player(ava.id), "player.answers", { facts: ["x"], custom: { memory: "Snow", [present.id]: "A bike" } }, T0)).toThrow(/your pet/);
    ava.snaps[pet.id] = "img-pet";
    expect(() => runAction(s, player(ava.id), "player.answers", { facts: ["x"], custom: { memory: "Snow" } }, T0)).toThrow(/best present/);
    runAction(s, player(ava.id), "player.answers", { facts: ["x"], custom: { memory: "Snow", [present.id]: "A bike" } }, T0);
    expect(ava.answers!.custom).toEqual({ memory: "Snow", [present.id]: "A bike" });
    // Who's who can use them.
    expect(() => runAction(s, HOST, "quiz.question.save", { activityId: s.runSheet![0], question: { type: "match", matchSource: present.id, matchCount: 2 } }, T0)).not.toThrow();
    expect(() => runAction(s, HOST, "settings.update", { survey: { custom: [{ kind: "text", prompt: " " }] } }, T0)).toThrow(/needs some words/);
  });

  it("carry over from the old single extra questions", () => {
    const s = migrate(freshState(T0, "familymas"));
    (s.settings as unknown as { survey: Record<string, unknown> }).survey = { dish: false, facts: true, baby: true, oldest: false, screen: false, extraPhoto: "A photo", memory: "A memory" };
    s.players.push({ ...structuredClone(withGuests(migrate(freshState(T0)), ["Old"]).players[0]), answers: { dish: "", category: "other", dietary: "", facts: [], completedAt: T0, updatedAt: T0, memory: "Old answer" } });
    migrate(s);
    expect(s.settings!.survey.custom).toEqual([
      { id: "extra", kind: "photo", prompt: "A photo" },
      { id: "memory", kind: "text", prompt: "A memory" },
    ]);
    expect(s.players.at(-1)!.answers!.custom).toEqual({ memory: "Old answer" });
  });
});

describe("odds on or off", () => {
  it("are on for the original Friendsmas and off for other events, and the switch works", () => {
    expect(migrate(freshState(T0)).settings!.odds).toBe(true);
    const s = withGuests(migrate(freshState(T0, "familymas")), ["Ava", "Ben", "Cam", "Dee"]);
    expect(s.settings!.odds).toBe(false);
    runAction(s, HOST, "draw.lock", {}, T0);
    runAction(s, HOST, "draw.skip", {}, T0);
    const game = s.runSheet![1];
    runAction(s, HOST, "stage.show", { screen: "activity", activityId: game }, T0);
    expect(() => runAction(s, HOST, "odds.vote.open", { gameId: game }, T0)).toThrow(/turned off/);
    // An odds poll can't be set up either: the question saves as a plain poll.
    const id = (runAction(s, HOST, "quiz.question.save", { activityId: s.runSheet![0], question: { type: "poll", optionsKind: "teams", prompt: "Who wins?", oddsFor: game } }, T0).data as { questionId: string }).questionId;
    expect(s.activities.find((a) => a.id === s.runSheet![0])!.questions!.find((q) => q.id === id)!.oddsFor).toBeNull();
    runAction(s, HOST, "settings.update", { odds: true }, T0);
    expect(() => runAction(s, HOST, "odds.vote.open", { gameId: game }, T0)).not.toThrow();
    expect(() => runAction(s, HOST, "settings.update", { odds: false }, T0)).toThrow(/Close it first/);
  });
});
