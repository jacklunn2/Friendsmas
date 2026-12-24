// Going back to a played question, and looking up poll votes afterwards.

import { describe, expect, it } from "vitest";
import { FINAL_REVEAL_MS, SPIN_MS } from "../shared/types";
import { runAction, type Actor } from "../worker/logic";
import { freshState, type ServerState } from "../worker/state";
import { hostView } from "../worker/views";

const HOST: Actor = { role: "host", playerId: null };
const T0 = 1_700_000_000_000;
const player = (id: string): Actor => ({ role: "player", playerId: id });

function ready(n = 4): ServerState {
  const s = freshState(T0);
  runAction(s, HOST, "guest.add", { names: Array.from({ length: n }, (_, i) => `Guest ${i + 1}`).join("\n") }, T0);
  for (const p of s.players) runAction(s, { role: "player", playerId: null }, "player.claim", { playerId: p.id, emoji: "🎅" }, T0);
  runAction(s, HOST, "draw.lock", {}, T0);
  let now = T0 + 1000;
  while (s.draw.phase !== "complete") {
    runAction(s, HOST, "draw.spin", { expectedStep: s.draw.step }, now);
    now += SPIN_MS + FINAL_REVEAL_MS;
  }
  return s;
}

function setup() {
  const s = ready();
  const id = (runAction(s, HOST, "activity.create", { name: "Round 1", format: "quiz", kind: "team", perCorrect: 1, questionSeconds: 20 }, T0).data as { id: string }).id;
  const add = (question: Record<string, unknown>) => (runAction(s, HOST, "quiz.question.save", { activityId: id, question }, T0).data as { questionId: string }).questionId;
  const q1 = add({ type: "truefalse", prompt: "Snow is cold", correctIndex: 0 });
  const q2 = add({ type: "poll", prompt: "Best Christmas film?", optionsKind: "custom", options: ["Elf", "Home Alone", "Love Actually"] });
  const q3 = add({ type: "truefalse", prompt: "Santa lives at the South Pole", correctIndex: 1 });
  runAction(s, HOST, "quiz.start", { activityId: id }, T0);
  return { s, id, q1, q2, q3 };
}

const play = (s: ServerState, answers: (pid: string, i: number) => string | null, t: number) => {
  runAction(s, HOST, "quiz.open", {}, t);
  s.players.forEach((p, i) => {
    const v = answers(p.id, i);
    if (v !== null) {
      try {
        const q = s.activities.at(-1)!.questions![s.quiz.index];
        runAction(s, player(p.id), "quiz.answer", { questionId: q.id, value: q.type === "poll" ? v : Number(v) }, t + 100);
      } catch {
        // teammate already answered for the team
      }
    }
  });
  runAction(s, HOST, "quiz.reveal", {}, t + 200);
};

describe("going back a question", () => {
  it("shows a played question again, re-marks it, and carries on where it left off", () => {
    const { s, q1, q3 } = setup();
    play(s, () => "1", T0 + 1000); // everyone wrong on Q1
    play(s, (_p, i) => String(i % 3), T0 + 2000); // the poll
    expect(s.quiz.index).toBe(1);
    const before = s.ledger.filter((e) => !e.voided && e.questionId === q1).length;
    expect(before).toBe(0);
    runAction(s, HOST, "quiz.revisit", { index: 0 }, T0 + 3000);
    expect(s.quiz).toMatchObject({ index: 0, phase: "revealed" });
    // Mark one team right by hand: they score.
    const answererId = hostView(s, [], T0 + 3000).quizAnswers[0].answererId;
    runAction(s, HOST, "quiz.mark", { answererId, correct: true }, T0 + 3000);
    expect(s.ledger.filter((e) => !e.voided && e.questionId === q1).length).toBe(1);
    // Next carries on from Q3, not the poll again.
    runAction(s, HOST, "quiz.open", { at: 0 }, T0 + 4000);
    expect(s.quiz.index).toBe(2);
    expect(s.activities.at(-1)!.questions![2].id).toBe(q3);
  });

  it("can reopen a question it went back to", () => {
    const { s } = setup();
    play(s, () => "1", T0 + 1000);
    play(s, () => "0", T0 + 2000);
    runAction(s, HOST, "quiz.revisit", { index: 0 }, T0 + 3000);
    runAction(s, HOST, "quiz.reopen", { seconds: 15, at: 0 }, T0 + 3000);
    expect(s.quiz.phase).toBe("open");
  });

  it("won't go back to a question that hasn't been played, or while one is open", () => {
    const { s } = setup();
    play(s, () => "0", T0 + 1000);
    expect(() => runAction(s, HOST, "quiz.revisit", { index: 2 }, T0 + 2000)).toThrow(/hasn't been played/);
    runAction(s, HOST, "quiz.open", {}, T0 + 2000);
    expect(() => runAction(s, HOST, "quiz.revisit", { index: 0 }, T0 + 2100)).toThrow(/Close/);
  });
});

describe("poll results", () => {
  it("list who voted for what on every revealed poll", () => {
    const { s } = setup();
    play(s, () => "0", T0 + 1000);
    expect(hostView(s, [], T0).pollResults).toEqual([]);
    play(s, (_p, i) => (i < 3 ? "1" : "0"), T0 + 2000);
    const [r] = hostView(s, [], T0 + 3000).pollResults;
    expect(r.prompt).toBe("Best Christmas film?");
    expect(r.votes).toBe(4);
    expect(r.options[0]).toEqual({ label: "Home Alone", voters: ["Guest 1", "Guest 2", "Guest 3"] });
    expect(r.options.find((o) => o.label === "Elf")!.voters).toEqual(["Guest 4"]);
  });
});
