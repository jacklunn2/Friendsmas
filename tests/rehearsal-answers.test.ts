// Rehearsals: test guests answer when a question closes, so the scoring can be tried.

import { describe, expect, it } from "vitest";
import { FINAL_REVEAL_MS, SPIN_MS } from "../shared/types";
import { runAction, type Actor } from "../worker/logic";
import { freshState, migrate, type ServerState } from "../worker/state";

const HOST: Actor = { role: "host", playerId: null };
const T0 = 1_700_000_000_000;

/** A rehearsal: one real guest (Jack) plus test guests, drawn into teams. */
function rehearsal(tests = 7): { s: ServerState; jack: string; now: number } {
  const s = freshState(T0);
  runAction(s, HOST, "guest.add", { names: "Jack" }, T0);
  const jack = s.players[0].id;
  runAction(s, { role: "player", playerId: null }, "player.claim", { playerId: jack, emoji: "🎅" }, T0);
  migrate(s);
  runAction(s, HOST, "rehearsal.start", { count: tests, playerIds: [jack] }, T0);
  runAction(s, HOST, "draw.lock", { oddFallback: "three" }, T0);
  let now = T0 + 1000;
  while (s.draw.phase !== "complete") {
    runAction(s, HOST, "draw.spin", { expectedStep: s.draw.step }, now);
    now += SPIN_MS + FINAL_REVEAL_MS;
  }
  return { s, jack, now };
}

const testTeams = (s: ServerState) => s.teams.filter((t) => t.memberIds.every((id) => s.players.find((p) => p.id === id)!.isTest));

describe("test guests in a rehearsal", () => {
  it("answer every kind of question when it closes, never for a team with a real guest, and get scored", () => {
    const { s, jack, now } = rehearsal();
    const jackTeam = s.players.find((p) => p.id === jack)!.teamId!;
    const quiz = s.runSheet![0];
    const questions = [
      { type: "choice", prompt: "Pick one", options: ["A", "B", "C", "D"], correctIndex: 2 },
      { type: "truefalse", prompt: "True?", correctIndex: 0 },
      { type: "number", prompt: "How many?", numberAnswer: 40 },
      { type: "text", prompt: "Name it", accepted: ["Elf"] },
      { type: "poll", prompt: "Which team?", optionsKind: "teams" },
      { type: "poll", prompt: "Most likely to", optionsKind: "players" },
      { type: "facemash", prompt: "Who's in the mash", pickNames: ["Fleur", "Finn"] },
      { type: "match", matchSource: "baby", matchCount: 4 },
    ];
    const ids = questions.map((q) => (runAction(s, HOST, "quiz.question.save", { activityId: quiz, question: q }, now).data as { questionId: string }).questionId);
    runAction(s, HOST, "quiz.start", { activityId: quiz }, now);
    for (const [i, qid] of ids.entries()) {
      runAction(s, HOST, "quiz.open", { index: i }, now);
      // A Who's who? turn for a test team.
      if (questions[i].type === "match") runAction(s, HOST, "quiz.matchTeam", { teamId: testTeams(s)[0].id, at: i }, now);
      expect(Object.keys(s.quiz.answers[quiz]?.[qid] ?? {})).toHaveLength(0);
      runAction(s, HOST, "quiz.close", { at: i }, now + 5000);
      const answered = Object.keys(s.quiz.answers[quiz][qid]);
      // Polls: every test guest votes on their own. Everything else: one answer per test team.
      const expected =
        questions[i].type === "match" ? [testTeams(s)[0].id] : questions[i].type === "poll" ? s.players.filter((p) => p.isTest && p.teamId).map((p) => p.id) : testTeams(s).map((t) => t.id);
      expect(answered.sort()).toEqual(expected.sort());
      expect(answered).not.toContain(jackTeam);
      expect(answered).not.toContain(jack);
      // The answers are all ones a phone could have sent, and marking takes them.
      runAction(s, HOST, "quiz.reveal", { at: i }, now + 6000);
    }
    // Over eight questions, test teams score something; nothing is ever scored for Jack (he never answered).
    // (His team can score from his test teammate's own poll votes.)
    expect(s.ledger.some((e) => !e.voided && e.playerId === jack)).toBe(false);
    const total = (teamId: string) => s.ledger.filter((e) => !e.voided && e.teamId === teamId && e.activityId === quiz).reduce((n, e) => n + e.points, 0);
    expect(testTeams(s).reduce((n, t) => n + total(t.id), 0)).toBeGreaterThan(0);
    expect(s.ledger.filter((e) => !e.voided && e.teamId === jackTeam && e.activityId === quiz).every((e) => e.playerId !== null && e.playerId !== jack)).toBe(true);
  });

  it("keep a real guest's own answer, and vote in polls on phones", () => {
    const { s, jack, now } = rehearsal(5);
    const { id } = runAction(s, HOST, "activity.create", { name: "Superlatives", format: "poll", perCorrect: 1 }, now).data as { id: string };
    runAction(s, HOST, "poll.question.save", { activityId: id, question: { prompt: "Most likely to sing", optionsKind: "players", scoring: "winner", points: 3 } }, now);
    runAction(s, HOST, "poll.start", { activityId: id }, now);
    runAction(s, HOST, "poll.open", {}, now);
    const qid = s.activities.find((a) => a.id === id)!.polls![0].id;
    const other = s.players.find((p) => p.isTest)!.id;
    runAction(s, { role: "player", playerId: jack }, "poll.vote", { questionId: qid, key: other }, now + 10);
    runAction(s, HOST, "poll.close", {}, now + 5000);
    const votes = s.quiz.answers[id][qid];
    expect(votes[jack].value).toBe(other);
    const tests = s.players.filter((p) => p.isTest && p.teamId);
    for (const p of tests) {
      expect(votes[p.id]).toBeTruthy();
      expect(votes[p.id].value).not.toBe(p.id);
    }
    runAction(s, HOST, "poll.reveal", {}, now + 6000);
    expect(s.ledger.some((e) => e.activityId === id && !e.voided)).toBe(true);
  });

  it("don't answer outside a rehearsal", () => {
    const { s, now } = rehearsal(5);
    s.rehearsal = null;
    const quiz = s.runSheet![0];
    const qid = (runAction(s, HOST, "quiz.question.save", { activityId: quiz, question: { type: "truefalse", prompt: "True?", correctIndex: 0 } }, now).data as { questionId: string }).questionId;
    runAction(s, HOST, "quiz.start", { activityId: quiz }, now);
    runAction(s, HOST, "quiz.open", { index: 0 }, now);
    runAction(s, HOST, "quiz.close", { at: 0 }, now + 1000);
    expect(Object.keys(s.quiz.answers[quiz]?.[qid] ?? {})).toHaveLength(0);
  });
});
