// Polls and "Closest to" questions where everyone answers on their own phone,
// inside a team round.

import { describe, expect, it } from "vitest";
import { FINAL_REVEAL_MS, SPIN_MS } from "../shared/types";
import { runAction, type Actor } from "../worker/logic";
import { freshState, migrate, type ServerState } from "../worker/state";
import { hostView, playerView, stageView } from "../worker/views";

const HOST: Actor = { role: "host", playerId: null };
const T0 = 1_700_000_000_000;
const player = (id: string): Actor => ({ role: "player", playerId: id });

/** Six guests in three teams of two, with the run sheet made. */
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

const r1 = (s: ServerState) => s.runSheet![0];
function addQ(s: ServerState, question: Record<string, unknown>): string {
  return (runAction(s, HOST, "quiz.question.save", { activityId: r1(s), question }, T0).data as { questionId: string }).questionId;
}
/** Opens the question and lets each listed guest answer, then reveals. */
function play(s: ServerState, index: number, byGuest: [string, unknown][]) {
  runAction(s, HOST, "quiz.start", { activityId: r1(s) }, T0);
  runAction(s, HOST, "quiz.open", { index }, T0);
  const qid = stageView(s, T0).quiz!.question!.id;
  for (const [id, value] of byGuest) runAction(s, player(id), "quiz.answer", { questionId: qid, value }, T0 + 10);
  runAction(s, HOST, "quiz.reveal", {}, T0 + 20);
  return qid;
}
const awards = (s: ServerState, qid: string) => s.ledger.filter((e) => !e.voided && e.questionId === qid);
const pts = (s: ServerState, qid: string, teamId: string) => awards(s, qid).filter((e) => e.teamId === teamId).reduce((n, e) => n + e.points, 0);

describe("everyone answers on their own", () => {
  it("scores a point for each guest in the poll majority, for their team", () => {
    const s = ready();
    addQ(s, { type: "poll", optionsKind: "custom", prompt: "Best Christmas film?", options: ["Elf", "Home Alone"], points: 1, solo: true });
    const [t1, t2, t3] = s.teams;
    // Elf wins 4–2. Team 1 both Elf, team 2 split, team 3 both Home Alone... minus one.
    const votes: [string, unknown][] = [
      [t1.memberIds[0], "0"], [t1.memberIds[1], "0"],
      [t2.memberIds[0], "0"], [t2.memberIds[1], "1"],
      [t3.memberIds[0], "1"], [t3.memberIds[1], "0"],
    ];
    expect(stageView(s, T0).quiz).toBeNull();
    runAction(s, HOST, "quiz.start", { activityId: r1(s) }, T0);
    runAction(s, HOST, "quiz.open", { index: 0 }, T0);
    expect(stageView(s, T0).quiz!.kind).toBe("individual");
    expect(stageView(s, T0).quiz!.question!.solo).toBe(true);
    const qid = stageView(s, T0).quiz!.question!.id;
    for (const [id, value] of votes) runAction(s, player(id), "quiz.answer", { questionId: qid, value }, T0 + 10);
    // Each guest's own vote stands: a teammate doesn't overwrite it.
    expect(stageView(s, T0).quiz!.answeredIds).toHaveLength(6);
    expect(playerView(s, t2.memberIds[1], T0).myQuizAnswer?.value).toBe("1");
    runAction(s, HOST, "quiz.reveal", {}, T0 + 20);
    expect(pts(s, qid, t1.id)).toBe(2);
    expect(pts(s, qid, t2.id)).toBe(1);
    expect(pts(s, qid, t3.id)).toBe(1);
    expect(awards(s, qid).every((e) => e.playerId)).toBe(true);
    expect(stageView(s, T0).quiz!.reveal!.results.filter((r) => r.correct)).toHaveLength(4);
  });

  it("gives the team the points once when a teammate is closest", () => {
    const s = ready();
    addQ(s, { type: "number", prompt: "How far did the frisbee go (m)?", numberAnswer: 30, points: 3, solo: true });
    const [t1, t2, t3] = s.teams;
    const qid = play(s, 0, [
      [t1.memberIds[0], 29], [t1.memberIds[1], 31], // both one off: team 1 scores once
      [t2.memberIds[0], 50], [t2.memberIds[1], 29], // one teammate one off: team 2 scores
      [t3.memberIds[0], 10],
    ]);
    expect(pts(s, qid, t1.id)).toBe(3);
    expect(pts(s, qid, t2.id)).toBe(3);
    expect(pts(s, qid, t3.id)).toBe(0);
    const results = stageView(s, T0).quiz!.reveal!.results;
    expect(results.filter((r) => r.points > 0)).toHaveLength(2);
    expect(awards(s, qid).map((e) => e.reason).join(" ")).toContain("closest (");
  });

  it("lets the host mark a guest's guess by hand", () => {
    const s = ready();
    addQ(s, { type: "number", prompt: "Guess", numberAnswer: 30, points: 3, solo: true });
    const [t1, t2] = s.teams;
    const qid = play(s, 0, [[t1.memberIds[0], 30], [t2.memberIds[1], 80]]);
    expect(pts(s, qid, t2.id)).toBe(0);
    runAction(s, HOST, "quiz.mark", { answererId: t2.memberIds[1], correct: true }, T0 + 30);
    expect(pts(s, qid, t2.id)).toBe(3);
    expect(hostView(s, [], T0).quizAnswers.map((a) => a.answererId)).toContain(t2.memberIds[1]);
  });

  it("only applies to polls and Closest to, and can't switch once answers are in", () => {
    const s = ready();
    const choice = addQ(s, { type: "choice", prompt: "2+2?", options: ["3", "4"], correctIndex: 1, solo: true });
    expect(s.activities.find((a) => a.id === r1(s))!.questions!.find((q) => q.id === choice)!.solo).toBe(false);
    const poll = addQ(s, { type: "poll", optionsKind: "custom", prompt: "Elf?", options: ["Yes", "No"] });
    runAction(s, HOST, "quiz.start", { activityId: r1(s) }, T0);
    runAction(s, HOST, "quiz.open", { index: 1 }, T0);
    expect(stageView(s, T0).quiz!.kind).toBe("team");
    runAction(s, player(s.teams[0].memberIds[0]), "quiz.answer", { questionId: poll, value: "0" }, T0 + 10);
    expect(() =>
      runAction(s, HOST, "quiz.question.save", { activityId: r1(s), questionId: poll, question: { type: "poll", optionsKind: "custom", prompt: "Elf?", options: ["Yes", "No"], solo: true } }, T0),
    ).toThrow(/can't switch/);
  });
});
