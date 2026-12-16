// "Who's who?": one team at a time matches other teams' survey answers to names.

import { describe, expect, it } from "vitest";
import { FINAL_REVEAL_MS, SPIN_MS } from "../shared/types";
import { runAction, type Actor } from "../worker/logic";
import { freshState, migrate, type ServerState } from "../worker/state";
import { hostView, playerView, stageView } from "../worker/views";

const HOST: Actor = { role: "host", playerId: null };
const T0 = 1_700_000_000_000;
const player = (id: string): Actor => ({ role: "player", playerId: id });
const NAMES = ["Ava", "Ben", "Cleo", "Dev", "Eli", "Fran", "Gus", "Hana"];

/** Eight guests with baby photos, facts and screen times, drawn into four teams. */
function ready(): ServerState {
  const s = freshState(T0);
  runAction(s, HOST, "guest.add", { names: NAMES.join("\n") }, T0);
  for (const p of s.players) {
    runAction(s, { role: "player", playerId: null }, "player.claim", { playerId: p.id, emoji: "🎅" }, T0);
    p.snaps = { baby: `snap-baby-${p.name}`, oldest: `snap-old-${p.name}` };
    p.answers = {
      dish: "x", category: "main", dietary: "", completedAt: T0, updatedAt: T0, screenMinutes: 60 + p.name.length,
      facts: [{ id: `f-${p.name}-1`, text: `${p.name} fact one` }, { id: `f-${p.name}-2`, text: `${p.name} fact two` }],
    };
  }
  migrate(s);
  runAction(s, HOST, "draw.lock", {}, T0);
  let now = T0 + 1000;
  while (s.draw.phase !== "complete") {
    runAction(s, HOST, "draw.spin", { expectedStep: s.draw.step }, now);
    now += SPIN_MS + FINAL_REVEAL_MS;
  }
  return s;
}
const r1 = (s: ServerState) => s.runSheet![0];
function addQ(s: ServerState, question: Record<string, unknown>): string {
  return (runAction(s, HOST, "quiz.question.save", { activityId: r1(s), question }, T0).data as { questionId: string }).questionId;
}
const pts = (s: ServerState, qid: string, teamId: string) =>
  s.ledger.filter((e) => !e.voided && e.questionId === qid && e.teamId === teamId).reduce((n, e) => n + e.points, 0);

describe("Who's who?", () => {
  it("goes to one team, only shows other teams' guests (names list everyone), and scores each right match", () => {
    const s = ready();
    const qid = addQ(s, { type: "match", matchSource: "baby", matchCount: 4, points: 2, bonus: 3 });
    expect(s.activities.find((a) => a.id === r1(s))!.questions![0].prompt).toBe("Whose baby photo is whose?");
    runAction(s, HOST, "quiz.start", { activityId: r1(s) }, T0);
    runAction(s, HOST, "quiz.open", { index: 0 }, T0);
    const team = s.teams[0];
    const live = stageView(s, T0).quiz!.question!.match!;
    expect(live.teamId).toBe(team.id);
    expect(live.items).toHaveLength(4);
    // Nothing from the answering team, in the pictures or the names.
    const key = hostView(s, [], T0).quizMatchKey!;
    expect(key.some((id) => team.memberIds.includes(id))).toBe(false);
    expect(live.names).toHaveLength(8);
    // Guests and the TV never see who's who before the reveal.
    expect(stageView(s, T0).quiz!.reveal).toBeNull();
    expect(live.items.every((i) => i.imageId?.startsWith("snap-baby-"))).toBe(true);
    expect(playerView(s, team.memberIds[0], T0).quiz!.question!.match).toEqual(live);

    // Other teams can't answer.
    const outsider = s.teams[1].memberIds[0];
    expect(() => runAction(s, player(outsider), "quiz.answer", { questionId: qid, value: key }, T0)).toThrow(/This one's for/);
    // Every one needs a name, names can't repeat, and they come from the list.
    expect(() => runAction(s, player(team.memberIds[0]), "quiz.answer", { questionId: qid, value: [key[0], "", "", ""] }, T0)).toThrow(/a name for each one/);
    expect(() => runAction(s, player(team.memberIds[0]), "quiz.answer", { questionId: qid, value: [key[0], key[0], key[1], key[2]] }, T0)).toThrow(/only be used once/);
    expect(() => runAction(s, player(team.memberIds[0]), "quiz.answer", { questionId: qid, value: ["nobody", key[1], key[2], key[3]] }, T0)).toThrow(/from the list/);

    // Three of four right (the fourth is someone not in the set): 6 points, no bonus. Locking in ends the turn.
    const other = live.names.find((n) => !key.includes(n.key))!.key;
    runAction(s, player(team.memberIds[1]), "quiz.answer", { questionId: qid, value: [key[0], key[1], key[2], other] }, T0 + 5);
    expect(s.quiz.phase).toBe("closed");
    runAction(s, HOST, "quiz.reveal", {}, T0 + 10);
    expect(pts(s, qid, team.id)).toBe(6);
    const reveal = stageView(s, T0).quiz!.reveal!;
    expect(reveal.match).toEqual(key);
    expect(reveal.results).toEqual([expect.objectContaining({ answererId: team.id, value: "3 of 4 right", points: 6 })]);
  });

  it("gives every team a turn on one question, each with its own set, before the quiz moves on", () => {
    const s = ready();
    const qid = addQ(s, { type: "match", matchSource: "oldest", matchCount: 2, points: 1 });
    addQ(s, { type: "truefalse", prompt: "Next?", correctIndex: 0 });
    runAction(s, HOST, "quiz.start", { activityId: r1(s) }, T0);
    runAction(s, HOST, "quiz.open", { at: -1 }, T0);
    const teams: string[] = [];
    const shown: string[] = [];
    for (let turn = 1; turn <= 4; turn++) {
      const live = stageView(s, T0).quiz!.question!.match!;
      expect(live.turn).toBe(turn);
      expect(live.turns).toBe(4);
      teams.push(live.teamId);
      const key = hostView(s, [], T0).quizMatchKey!;
      expect(key.some((id) => s.teams.find((t) => t.id === live.teamId)!.memberIds.includes(id))).toBe(false);
      shown.push(...key);
      // Teams that have had their turn (or are waiting) can't answer.
      const other = s.teams.find((t) => t.id !== live.teamId)!.memberIds[0];
      const wrong = live.names.find((n) => !key.includes(n.key))!.key;
      expect(() => runAction(s, player(other), "quiz.answer", { questionId: qid, value: [key[0], wrong] }, T0)).toThrow(/This one's for/);
      // Each team gets the first one right.
      const member = s.teams.find((t) => t.id === live.teamId)!.memberIds[0];
      runAction(s, player(member), "quiz.answer", { questionId: qid, value: [key[0], wrong] }, T0);
      runAction(s, HOST, "quiz.reveal", { at: 0 }, T0);
      expect(live.nextTeamId === null).toBe(turn === 4);
      runAction(s, HOST, "quiz.open", { at: 0 }, T0);
    }
    expect(teams).toEqual(s.teams.map((t) => t.id));
    expect(new Set(shown).size).toBe(8);
    // Every team scored for its own turn, and the quiz moved on to question 2.
    for (const t of s.teams) expect(pts(s, qid, t.id)).toBe(1);
    expect(stageView(s, T0).quiz!.question!.type).toBe("truefalse");
  });

  it("lets the host give it to another team before anyone answers, and copes with too few answers", () => {
    const s = ready();
    addQ(s, { type: "match", matchSource: "screen", matchCount: 6 });
    runAction(s, HOST, "quiz.start", { activityId: r1(s) }, T0);
    runAction(s, HOST, "quiz.open", { index: 0 }, T0);
    const other = s.teams[2];
    runAction(s, HOST, "quiz.matchTeam", { teamId: other.id, at: 0 }, T0);
    expect(stageView(s, T0).quiz!.question!.match!.nextTeamId).toBe(s.teams[0].id);
    const live = stageView(s, T0).quiz!.question!.match!;
    expect(live.teamId).toBe(other.id);
    expect(live.items.every((i) => /a day$/.test(i.text!))).toBe(true);
    runAction(s, player(other.memberIds[0]), "quiz.answer", { questionId: stageView(s, T0).quiz!.question!.id, value: hostView(s, [], T0).quizMatchKey! }, T0);
    expect(() => runAction(s, HOST, "quiz.matchTeam", { teamId: s.teams[0].id, at: 0 }, T0)).toThrow(/while the question is open|already answered/);

    // Only two guests outside the team have a baby photo: it shows two.
    const s2 = ready();
    for (const p of s2.players) if (p.teamId !== s2.teams[0].id && p.teamId !== s2.teams[1].id) delete p.snaps;
    addQ(s2, { type: "match", matchSource: "baby", matchCount: 4 });
    runAction(s2, HOST, "quiz.start", { activityId: r1(s2) }, T0);
    runAction(s2, HOST, "quiz.open", { index: 0 }, T0);
    expect(stageView(s2, T0).quiz!.question!.match!.items).toHaveLength(2);
    runAction(s2, HOST, "quiz.reveal", {}, T0);
    for (const p of s2.players) if (p.teamId === s2.teams[0].id) delete p.snaps;
    // Next turn: nobody outside that team has one left, so the host is told and nothing opens.
    expect(() => runAction(s2, HOST, "quiz.open", { at: 0 }, T0)).toThrow(/Nobody outside .* has a baby photo yet/);
    expect(s2.quiz.phase).toBe("revealed");
  });

  it("no answers or points come out until every team has played, then the reveal goes team by team", () => {
    const s = ready();
    const qid = addQ(s, { type: "match", matchSource: "fact", matchCount: 2, points: 1 });
    addQ(s, { type: "truefalse", prompt: "Next?", correctIndex: 0 });
    runAction(s, HOST, "quiz.start", { activityId: r1(s) }, T0);
    runAction(s, HOST, "quiz.open", { at: -1 }, T0);
    const facts: string[] = [];
    const keys: Record<string, string[]> = {};
    for (let turn = 1; turn <= 4; turn++) {
      const live = stageView(s, T0).quiz!.question!.match!;
      expect(live.held).toBe(true);
      expect(live.turn).toBe(turn);
      facts.push(...live.items.map((x) => x.text!));
      const key = hostView(s, [], T0).quizMatchKey!;
      keys[live.teamId] = key;
      const member = s.teams.find((t) => t.id === live.teamId)!.memberIds[0];
      const wrong = live.names.find((n) => !key.includes(n.key))!.key;
      runAction(s, player(member), "quiz.answer", { questionId: qid, value: [key[0], wrong] }, T0);
      // Locking in ends the turn: the TV says the answers are locked in.
      // Nothing revealed, no points, and the next step is the next team's turn.
      expect(s.quiz.phase).toBe("closed");
      expect(stageView(s, T0).quiz!.reveal).toBeNull();
      expect(playerView(s, member, T0).quiz!.reveal).toBeNull();
      expect(s.ledger.filter((e) => e.questionId === qid)).toHaveLength(0);
      const nextTeam = stageView(s, T0).quiz!.question!.match!.nextTeamId;
      expect(nextTeam === null).toBe(turn === 4);
      if (turn < 4) runAction(s, HOST, "quiz.open", { at: 0 }, T0);
    }
    expect(new Set(facts).size).toBe(8);
    // Every team has played: the reveal starts with the first team's answers, and only theirs.
    runAction(s, HOST, "quiz.reveal", { at: 0 }, T0);
    for (const t of s.teams) expect(pts(s, qid, t.id)).toBe(1);
    for (const [i, team] of s.teams.entries()) {
      const view = stageView(s, T0).quiz!;
      expect(view.question!.match!.teamId).toBe(team.id);
      expect(view.reveal!.match).toEqual(keys[team.id]);
      expect(view.reveal!.results.map((r) => r.answererId)).toEqual(s.teams.slice(0, i + 1).map((t) => t.id));
      expect(view.question!.match!.nextRevealTeamId).toBe(s.teams[i + 1]?.id ?? null);
      runAction(s, HOST, "quiz.open", { at: 0 }, T0);
    }
    // Then the quiz moves on.
    expect(stageView(s, T0).quiz!.question!.type).toBe("truefalse");
  });
});

describe("test guests in a rehearsal", () => {
  it("come with baby and oldest photos, secret facts and screen times, so every Who's who? can run", () => {
    const s = freshState(T0);
    migrate(s);
    runAction(s, HOST, "rehearsal.start", { count: 6 }, T0);
    const tests = s.players.filter((p) => p.isTest);
    expect(tests).toHaveLength(6);
    for (const p of tests) {
      expect(p.snaps?.baby).toBe(`test-baby-${p.id}`);
      expect(p.snaps?.oldest).toBe(`test-oldest-${p.id}`);
      expect(p.answers?.facts).toHaveLength(2);
      expect(typeof p.answers?.screenMinutes).toBe("number");
    }
    // Their made-up dishes stay off the menu.
    expect(stageView(s, T0).menu).toEqual([]);
    runAction(s, HOST, "draw.lock", {}, T0);
    let now = T0 + 1000;
    while (s.draw.phase !== "complete") {
      runAction(s, HOST, "draw.spin", { expectedStep: s.draw.step }, now);
      now += SPIN_MS + FINAL_REVEAL_MS;
    }
    for (const source of ["baby", "oldest", "fact", "screen"]) addQ(s, { type: "match", matchSource: source, matchCount: 4 });
    runAction(s, HOST, "quiz.start", { activityId: r1(s) }, now);
    for (let i = 0; i < 4; i++) {
      runAction(s, HOST, "quiz.open", { index: i }, now);
      expect(stageView(s, now).quiz!.question!.match!.items.length).toBe(4);
      runAction(s, HOST, "quiz.close", { at: i }, now);
    }
  });
});

describe("Whose screen time is whose?", () => {
  it("offers just the people in the set, so the team sorts them out", () => {
    const s = ready();
    const qid = addQ(s, { type: "match", matchSource: "screen", matchCount: 4 });
    runAction(s, HOST, "quiz.start", { activityId: r1(s) }, T0);
    runAction(s, HOST, "quiz.open", { index: 0 }, T0);
    const live = stageView(s, T0).quiz!.question!.match!;
    const key = hostView(s, [], T0).quizMatchKey!;
    expect(live.names.map((n) => n.key).sort()).toEqual([...key].sort());
    // Someone outside the set can't be picked.
    const team = s.teams.find((t) => t.id === live.teamId)!;
    const outsider = s.players.find((p) => !key.includes(p.id) && !team.memberIds.includes(p.id))!.id;
    expect(() => runAction(s, player(team.memberIds[0]), "quiz.answer", { questionId: qid, value: [outsider, key[1], key[2], key[3]] }, T0)).toThrow(/from the list/);
    runAction(s, player(team.memberIds[0]), "quiz.answer", { questionId: qid, value: key }, T0);
    expect(s.quiz.phase).toBe("closed");
  });
});

describe("Who's who? asked again in a later round", () => {
  it("shows people who weren't shown earlier in the night first", () => {
    const s = ready();
    const [ra, rb] = s.runSheet!.filter((id) => s.activities.find((a) => a.id === id)?.format === "quiz").slice(0, 2);
    const save = (activityId: string) =>
      (runAction(s, HOST, "quiz.question.save", { activityId, question: { type: "match", matchSource: "baby", matchCount: 3 } }, T0).data as { questionId: string }).questionId;
    const qa = save(ra);
    const qb = save(rb);
    const team = s.teams[0];
    runAction(s, HOST, "quiz.start", { activityId: ra }, T0);
    runAction(s, HOST, "quiz.open", { index: 0 }, T0);
    const first = s.quiz.matches![qa].turns![team.id].map((i) => i.playerId);
    expect(first).toHaveLength(3);
    runAction(s, HOST, "quiz.start", { activityId: rb, confirm: true }, T0 + 1000);
    runAction(s, HOST, "quiz.open", { index: 0 }, T0 + 1000);
    const second = s.quiz.matches![qb].turns![team.id].map((i) => i.playerId);
    // Six guests outside the team: the second set is the three not shown the first time.
    expect(second.filter((id) => first.includes(id))).toEqual([]);
  });
});

describe("Who's who? on the phones: the team up next", () => {
  it("tells every phone which team plays after the one that's on", () => {
    const s = ready();
    addQ(s, { type: "match", matchSource: "baby", matchCount: 2 });
    runAction(s, HOST, "quiz.start", { activityId: r1(s) }, T0);
    runAction(s, HOST, "quiz.open", { index: 0 }, T0);
    const [t1, t2, t3] = s.teams;
    const next = (teamId: string) => playerView(s, s.teams.find((t) => t.id === teamId)!.memberIds[0], T0).quiz!.question!.match!.nextTeamId;
    // Team 1's turn: team 2 is next, and every phone is told so.
    expect(stageView(s, T0).quiz!.question!.match!.teamId).toBe(t1.id);
    expect([next(t1.id), next(t2.id), next(t3.id)]).toEqual([t2.id, t2.id, t2.id]);
    runAction(s, HOST, "quiz.close", { at: 0 }, T0 + 2);
    runAction(s, HOST, "quiz.open", { at: 0 }, T0 + 3);
    // Team 2's turn: team 3 is next.
    expect(stageView(s, T0).quiz!.question!.match!.teamId).toBe(t2.id);
    expect(next(t3.id)).toBe(t3.id);
  });
});

describe("pausing the timer", () => {
  it("freezes the clock (answers still come in), and resumes with the time that was left", () => {
    const s = ready();
    const qid = addQ(s, { type: "truefalse", prompt: "Snow?", correctIndex: 0, seconds: 30 });
    runAction(s, HOST, "quiz.start", { activityId: r1(s) }, T0);
    runAction(s, HOST, "quiz.open", { index: 0 }, T0);
    const ends = s.quiz.endsAt!;
    runAction(s, HOST, "timer.pause", {}, ends - 12_000);
    expect(s.quiz.endsAt).toBeNull();
    expect(stageView(s, T0).quiz!.pausedMs).toBe(12_000);
    // Long after it would have run out: still open, and an answer still counts.
    runAction(s, player(s.teams[0].memberIds[0]), "quiz.answer", { questionId: qid, value: 0 }, ends + 60_000);
    expect(s.quiz.phase).toBe("open");
    runAction(s, HOST, "timer.resume", {}, ends + 100_000);
    expect(s.quiz.endsAt).toBe(ends + 112_000);
    expect(stageView(s, T0).quiz!.pausedMs).toBeNull();
    expect(runAction(s, HOST, "timer.resume", {}, ends + 100_000).noChange).toBe(true);
    // No timer, nothing to pause.
    runAction(s, HOST, "quiz.close", { at: 0 }, ends + 101_000);
    expect(() => runAction(s, HOST, "timer.pause", {}, ends + 101_000)).toThrow(/no question open/);
  });
});
