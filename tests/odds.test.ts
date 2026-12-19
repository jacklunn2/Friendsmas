// Odds-setting polls, the House as a poll choice, and reordering the running order.

import { describe, expect, it } from "vitest";
import { HOUSE_ID, type OddsTier } from "../shared/types";
import { nextAlarmAt, onAlarm, runAction, type Actor } from "../worker/logic";
import { rankOdds } from "../worker/odds";
import { freshState, migrate, type ServerState } from "../worker/state";
import { hostView, playerView, stageView } from "../worker/views";

const HOST: Actor = { role: "host", playerId: null };
const T0 = 1_700_000_000_000;
const player = (id: string): Actor => ({ role: "player", playerId: id });

/** Eight guests in four teams of two, and the running order: Round 1, game, Round 2, game, Round 3, game, Round 4. */
function ready(n = 8) {
  const s = migrate(freshState(T0));
  runAction(s, HOST, "guest.add", { names: Array.from({ length: n }, (_, i) => `Guest ${i + 1}`).join("\n") }, T0);
  for (const p of s.players) runAction(s, { role: "player", playerId: null }, "player.claim", { playerId: p.id, emoji: "🎅" }, T0);
  for (const p of s.players) p.snaps = { baby: `snap-baby-${p.id}`, oldest: `snap-old-${p.id}` };
  runAction(s, HOST, "draw.lock", {}, T0);
  runAction(s, HOST, "draw.skip", {}, T0);
  expect(s.draw.phase).toBe("complete");
  const order = s.runSheet!;
  return { s, r1: order[0], g1: order[1], r2: order[2], g2: order[3], r3: order[4] };
}

function addPoll(s: ServerState, roundId: string, extra: Record<string, unknown> = {}) {
  return (
    runAction(s, HOST, "quiz.question.save", { activityId: roundId, question: { type: "poll", optionsKind: "teams", prompt: "Best at a three-legged race?", ...extra } }, T0)
      .data as { questionId: string }
  ).questionId;
}

/** Plays a round's only question: everyone votes as given (guest index → choice key), then it's revealed. */
function playPoll(s: ServerState, roundId: string, qid: string, votes: Record<number, string>) {
  runAction(s, HOST, "quiz.start", { activityId: roundId }, T0);
  const index = s.activities.find((a) => a.id === roundId)!.questions!.findIndex((q) => q.id === qid);
  runAction(s, HOST, "quiz.open", { index }, T0);
  for (const [i, key] of Object.entries(votes)) runAction(s, player(s.players[Number(i)].id), "quiz.answer", { questionId: qid, value: key }, T0 + 1);
  runAction(s, HOST, "quiz.close", { at: index }, T0 + 2);
  runAction(s, HOST, "quiz.reveal", { at: index }, T0 + 3);
}

/** Every guest's phone view and the TV's, as one string. */
function publicJson(s: ServerState) {
  return JSON.stringify([stageView(s, T0), ...s.players.map((p) => playerView(s, p.id, T0)), playerView(s, null, T0)]);
}

const odds = (s: ServerState) => s.ledger.filter((e) => !e.voided && e.questionId?.startsWith("odds:"));

describe("ranking the odds", () => {
  const tiers: OddsTier[] = [
    { name: "Favourites", bonus: 2, places: 2 },
    { name: "Contenders", bonus: 4, places: null },
    { name: "Long shot", bonus: 6, places: 1 },
  ];
  const five = ["a", "b", "c", "d", HOUSE_ID];

  it("splits by votes: favourites from the top, the long shot from the bottom, everyone else between", () => {
    expect(rankOdds({ a: 5, b: 4, c: 3, d: 2, [HOUSE_ID]: 1 }, five, tiers)).toEqual({ a: 0, b: 0, c: 1, d: 1, [HOUSE_ID]: 2 });
  });

  it("gives ties the longer odds, and everyone with no votes the long shot", () => {
    // b and c tie for 2nd/3rd: both contenders.
    expect(rankOdds({ a: 5, b: 3, c: 3, d: 2, [HOUSE_ID]: 1 }, five, tiers)).toMatchObject({ a: 0, b: 1, c: 1 });
    // c, d and the House got nothing: all long shots.
    expect(rankOdds({ a: 5, b: 3 }, five, tiers)).toEqual({ a: 0, b: 0, c: 2, d: 2, [HOUSE_ID]: 2 });
    // Everyone tied: nobody stands out, so everyone's a contender.
    expect(new Set(Object.values(rankOdds({ a: 1, b: 1, c: 1, d: 1, [HOUSE_ID]: 1 }, five, tiers)))).toEqual(new Set([1]));
  });

  it("makes everyone joint first a favourite and everyone joint last a long shot", () => {
    // Three tie for first: all three favourites, even though favourites has 2 places.
    expect(rankOdds({ a: 4, b: 4, c: 4, d: 2, [HOUSE_ID]: 1 }, five, tiers)).toEqual({ a: 0, b: 0, c: 0, d: 1, [HOUSE_ID]: 2 });
    // Two tie for last: both long shots, even though long shot has 1 place.
    expect(rankOdds({ a: 5, b: 4, c: 3, d: 1, [HOUSE_ID]: 1 }, five, tiers)).toEqual({ a: 0, b: 0, c: 1, d: 2, [HOUSE_ID]: 2 });
    // Two tie for first and three tie for last.
    expect(rankOdds({ a: 3, b: 3, c: 1, d: 1, [HOUSE_ID]: 1 }, five, tiers)).toEqual({ a: 0, b: 0, c: 2, d: 2, [HOUSE_ID]: 2 });
  });

  it("lets the everyone-else tier take up whatever's left, however many teams there are", () => {
    const seven = ["a", "b", "c", "d", "e", "f", HOUSE_ID];
    const votes = { a: 7, b: 6, c: 5, d: 4, e: 3, f: 2, [HOUSE_ID]: 1 };
    expect(rankOdds(votes, seven, tiers)).toEqual({ a: 0, b: 0, c: 1, d: 1, e: 1, f: 1, [HOUSE_ID]: 2 });
    // Only three in it: the long shot and the favourites fill it, no contenders.
    expect(rankOdds({ a: 3, b: 2, [HOUSE_ID]: 1 }, ["a", "b", HOUSE_ID], tiers)).toEqual({ a: 0, b: 0, [HOUSE_ID]: 2 });
    // No everyone-else tier: whoever's left over is in the last tier.
    const fixed: OddsTier[] = [{ name: "Fav", bonus: 1, places: 1 }, { name: "Rest", bonus: 3, places: 1 }];
    expect(rankOdds(votes, seven, fixed)).toMatchObject({ a: 0, b: 1, f: 1, [HOUSE_ID]: 1 });
  });
});

describe("an odds-setting poll", () => {
  it("can only set the odds for a later game, once per round and once per game, and only when voting for teams", () => {
    const { s, r1, g1, r2, g2 } = ready();
    addPoll(s, r1, { oddsFor: g1 });
    expect(() => addPoll(s, r1, { oddsFor: g2 })).toThrow(/one per round/i);
    expect(() => addPoll(s, r2, { oddsFor: g1 })).toThrow(/comes after this round/);
    addPoll(s, r2, { oddsFor: g2 });
    // A guest-name poll can't set odds: the link is dropped.
    const q = addPoll(s, r1, { optionsKind: "players", oddsFor: g1 });
    expect(s.activities.find((a) => a.id === r1)!.questions!.find((x) => x.id === q)!.oddsFor).toBeNull();
    // Another round's poll for a game that already has one.
    const { s: s2, r1: a1, r2: a2, g2: b2 } = ready();
    addPoll(s2, a1, { oddsFor: b2 });
    expect(() => addPoll(s2, a2, { oddsFor: b2 })).toThrow(/already sets the odds/);
  });

  it("plays like a normal poll, then ranks teams and the House, and stays secret until the game's intro", () => {
    const { s, r1, g1 } = ready();
    const qid = addPoll(s, r1, { oddsFor: g1 });
    const [t1, t2, t3, t4] = s.teams;
    // Nothing anywhere public before or while it's played.
    expect(publicJson(s)).not.toMatch(/oddsFor|oddsTiers|Favourites|Contenders|Long shot/);
    runAction(s, HOST, "quiz.start", { activityId: r1 }, T0);
    runAction(s, HOST, "quiz.open", { index: 0 }, T0);
    expect(publicJson(s)).not.toMatch(/oddsFor|oddsTiers|Favourites|Contenders|Long shot/);
    runAction(s, HOST, "quiz.close", { at: 0 }, T0 + 1);
    runAction(s, HOST, "quiz.reopen", { at: 0, seconds: 15 }, T0 + 1);
    // Votes: team 1 ×4, team 2 ×2, the House ×1, team 3 ×1, team 4 none.
    const votes: Record<number, string> = { 0: t1.id, 1: t1.id, 2: t1.id, 3: t1.id, 4: t2.id, 5: t2.id, 6: HOUSE_ID, 7: t3.id };
    for (const [i, key] of Object.entries(votes)) runAction(s, player(s.players[Number(i)].id), "quiz.answer", { questionId: qid, value: key }, T0 + 2);
    runAction(s, HOST, "quiz.close", { at: 0 }, T0 + 3);
    runAction(s, HOST, "quiz.reveal", { at: 0 }, T0 + 4);
    // It scored like any poll: everyone who voted for team 1 (the majority) got a point.
    expect(s.ledger.filter((e) => !e.voided && e.questionId === qid).map((e) => e.points)).toEqual([1, 1, 1, 1]);
    // Still secret: nothing on phones, nothing on the TV.
    expect(publicJson(s)).not.toMatch(/oddsFor|oddsTiers|Favourites|Contenders|Long shot/);
    expect(stageView(s, T0).odds).toBeNull();
    // The control room sees the board: favourites team 1 and 2; the House and team 3 tie on one vote (contenders); team 4 has none (long shot).
    const board = hostView(s, [], T0).oddsGames[g1].board!;
    expect(board.tiers.map((t) => [t.name, t.entrants])).toEqual([
      ["Favourites", [t1.id, t2.id]],
      ["Contenders", [t3.id, HOUSE_ID]],
      ["Long shot", [t4.id]],
    ]);
    // Another game's intro: no board.
    runAction(s, HOST, "stage.show", { screen: "activity", activityId: s.runSheet![3] }, T0 + 5);
    expect(stageView(s, T0).odds).toBeNull();
    // The game's own intro: the board, on the TV only.
    runAction(s, HOST, "stage.show", { screen: "activity", activityId: g1 }, T0 + 6);
    expect(stageView(s, T0).odds).toEqual(board);
    expect(JSON.stringify(s.players.map((p) => playerView(s, p.id, T0)))).not.toMatch(/Favourites|Long shot/);
  });

  it("never adds the bonus to the scores: the host enters every point, and any old bonus entries are voided", () => {
    const { s, r1, g1 } = ready();
    const qid = addPoll(s, r1, { oddsFor: g1 });
    const [t1, , , t4] = s.teams;
    playPoll(s, r1, qid, { 0: t1.id, 1: t1.id });
    expect(hostView(s, [], T0).oddsGames[g1].board).not.toBeNull();
    // The host enters the game's points, the long shot's bonus already in them.
    runAction(s, HOST, "house.points", { activityId: g1, points: { [t1.id]: 3, [t4.id]: 11 } }, T0 + 10);
    expect(odds(s)).toHaveLength(0);
    expect(s.ledger.filter((e) => !e.voided && e.activityId === g1).map((e) => [e.teamId, e.points])).toEqual([
      [t1.id, 3],
      [t4.id, 11],
    ]);
    // A bonus entry from before this change: voided on the next action.
    s.ledger.push({ ...s.ledger.find((e) => !e.voided && e.activityId === g1)!, id: "e-old", points: 6, reason: "Long shot bonus", questionId: `odds:${g1}` });
    runAction(s, HOST, "house.points", { activityId: g1, points: { [t1.id]: 3, [t4.id]: 11 } }, T0 + 20);
    expect(odds(s)).toHaveLength(0);
    expect(s.ledger.find((e) => e.id === "e-old")!.voided).toBe(true);
  });

  it("has no board until its poll's been played", () => {
    const { s, r1, g1 } = ready();
    addPoll(s, r1, { oddsFor: g1 });
    runAction(s, HOST, "stage.show", { screen: "activity", activityId: g1 }, T0);
    expect(stageView(s, T0).odds).toBeNull();
    expect(hostView(s, [], T0).oddsGames[g1]).toMatchObject({ played: false, board: null });
    runAction(s, HOST, "house.points", { activityId: g1, points: { [s.teams[0].id]: 5 } }, T0);
    expect(odds(s)).toHaveLength(0);
  });
});

describe("an odds poll out in the open", () => {
  it("says which game it's for and how the odds work, scores nothing, and shows the odds at the reveal", () => {
    const { s, r2, g2 } = ready();
    const qid = addPoll(s, r2, { oddsFor: g2, oddsOpen: true, prompt: "Who's most likely to win?" });
    const [t1, t2, t3, t4] = s.teams;
    runAction(s, HOST, "quiz.start", { activityId: r2 }, T0);
    runAction(s, HOST, "quiz.open", { index: 0 }, T0);
    const live = stageView(s, T0).quiz!.question!;
    expect(live.odds?.gameId).toBe(g2);
    expect(live.odds?.gameName).toBe(s.activities.find((a) => a.id === g2)!.name);
    expect(live.odds?.tiers.map((x) => x.name)).toEqual(["Favourites", "Contenders", "Long shot"]);
    expect(live.points).toBe(0);
    const votes: Record<number, string> = { 0: t1.id, 1: t1.id, 2: t1.id, 3: t2.id, 4: t2.id, 5: HOUSE_ID, 6: t3.id, 7: t3.id };
    for (const [i, key] of Object.entries(votes)) runAction(s, player(s.players[Number(i)].id), "quiz.answer", { questionId: qid, value: key }, T0 + 1);
    runAction(s, HOST, "quiz.close", { at: 0 }, T0 + 2);
    runAction(s, HOST, "quiz.reveal", { at: 0 }, T0 + 3);
    // Nobody scores.
    expect(s.ledger.filter((e) => !e.voided && e.questionId === qid && e.points !== 0)).toEqual([]);
    // The reveal is the odds board: team 1 favourite (most votes), team 4 and nobody else a long shot (no votes).
    const board = stageView(s, T0).quiz!.reveal!.odds!;
    expect(board.open).toBe(true);
    expect(board.tiers[0].entrants).toContain(t1.id);
    expect(board.tiers[2].entrants).toEqual([t4.id]);
    // And the game's intro still shows it.
    runAction(s, HOST, "stage.show", { screen: "activity", activityId: g2 }, T0 + 4);
    expect(stageView(s, T0).odds).toEqual(board);
  });

  it("is a normal secret poll unless it's ticked", () => {
    const { s, r1, g1 } = ready();
    addPoll(s, r1, { oddsFor: g1 });
    runAction(s, HOST, "quiz.start", { activityId: r1 }, T0);
    runAction(s, HOST, "quiz.open", { index: 0 }, T0);
    expect(stageView(s, T0).quiz!.question!.odds).toBeNull();
    expect(stageView(s, T0).quiz!.question!.points).toBe(1);
  });
});

describe("the odds vote as part of the game", () => {
  it("opens on the game's screen, takes everyone's votes, and puts the odds up when it closes", () => {
    const { s, r1, g2 } = ready();
    const [t1, t2, t3, t4] = s.teams;
    expect(() => runAction(s, HOST, "odds.vote.open", { gameId: g2 }, T0)).toThrow(/on the TV first/);
    runAction(s, HOST, "stage.show", { screen: "activity", activityId: g2 }, T0);
    runAction(s, HOST, "odds.vote.open", { gameId: g2, seconds: 45 }, T0);
    const tv = stageView(s, T0).oddsVote!;
    expect(tv.phase).toBe("open");
    expect(tv.choices.map((c) => c.key)).toEqual([...s.teams.map((t) => t.id), HOUSE_ID]);
    expect(tv.voted).toBe(0);
    expect(stageView(s, T0).odds).toBeNull();
    // Votes: t1 ×3, t2 ×2, House ×2, t3 ×1, t4 none. Anyone can vote for their own team.
    const picks = [t1.id, t1.id, t1.id, t2.id, t2.id, HOUSE_ID, HOUSE_ID, t3.id];
    picks.forEach((key, i) => runAction(s, player(s.players[i].id), "odds.vote", { gameId: g2, choice: key }, T0 + 1000));
    expect(stageView(s, T0).oddsVote!.voted).toBe(8);
    // Nobody sees who voted for whom.
    expect(JSON.stringify(stageView(s, T0).oddsVote)).not.toMatch(new RegExp(s.players[0].id));
    expect(playerView(s, s.players[0].id, T0).oddsVote!.mine).toBe(t1.id);
    runAction(s, HOST, "odds.vote.close", { gameId: g2 }, T0 + 2000);
    const board = stageView(s, T0).odds!;
    expect(board.open).toBe(true);
    expect(board.tiers[0].entrants).toContain(t1.id);
    expect(board.tiers[2].entrants).toEqual([t4.id]);
    // No points for anyone, and no more votes.
    expect(s.ledger.filter((e) => !e.voided)).toEqual([]);
    expect(() => runAction(s, player(s.players[7].id), "odds.vote", { gameId: g2, choice: t4.id }, T0 + 3000)).toThrow(/closed/);
    // A quiz poll can't also set this game's odds.
    expect(() => addPoll(s, r1, { oddsFor: g2 })).toThrow();
  });

  it("uses the game's own odds, which can change before or after the vote", () => {
    const { s, g2 } = ready();
    const [t1] = s.teams;
    const tiers = [
      { name: "Hot favourite", bonus: 1, places: 1 },
      { name: "The pack", bonus: 3, places: null },
      { name: "No hope", bonus: 10, places: 1 },
    ];
    runAction(s, HOST, "odds.tiers", { gameId: g2, tiers }, T0);
    expect(hostView(s, [], T0).gameOdds[g2]).toMatchObject({ phase: "none", tiers });
    runAction(s, HOST, "stage.show", { screen: "activity", activityId: g2 }, T0);
    runAction(s, HOST, "odds.vote.open", { gameId: g2, seconds: 0 }, T0);
    expect(stageView(s, T0).oddsVote!.tiers).toEqual(tiers);
    for (const p of s.players) runAction(s, player(p.id), "odds.vote", { gameId: g2, choice: t1.id }, T0 + 1);
    runAction(s, HOST, "odds.vote.close", { gameId: g2 }, T0 + 2);
    expect(stageView(s, T0).odds!.tiers.map((x) => [x.name, x.bonus])).toEqual([["Hot favourite", 1], ["The pack", 3], ["No hope", 10]]);
    // Changed afterwards: the board follows.
    runAction(s, HOST, "odds.tiers", { gameId: g2, tiers: [{ name: "Favourites", bonus: 2, places: 1 }, { name: "Everyone else", bonus: 5, places: null }] }, T0 + 3);
    expect(stageView(s, T0).odds!.tiers.map((x) => [x.name, x.bonus, x.entrants.includes(t1.id)])).toEqual([["Favourites", 2, true], ["Everyone else", 5, false]]);
  });

  it("closes by itself when time's up", () => {
    const { s, g1 } = ready();
    runAction(s, HOST, "stage.show", { screen: "activity", activityId: g1 }, T0);
    runAction(s, HOST, "odds.vote.open", { gameId: g1, seconds: 30 }, T0);
    expect(nextAlarmAt(s)).toBe(T0 + 30_000);
    onAlarm(s, T0 + 30_000);
    expect(s.gameOdds![g1].phase).toBe("closed");
    expect(stageView(s, T0 + 30_000).odds).not.toBeNull();
  });

  it("won't start while a round's poll sets the game's odds", () => {
    const { s, r1, g1 } = ready();
    addPoll(s, r1, { oddsFor: g1 });
    runAction(s, HOST, "stage.show", { screen: "activity", activityId: g1 }, T0);
    expect(() => runAction(s, HOST, "odds.vote.open", { gameId: g1 }, T0)).toThrow(/already sets the odds/);
  });
});

describe("the House in polls", () => {
  it("is a choice whenever guests vote for a team, and voting with a House majority scores", () => {
    const { s, r1 } = ready();
    const qid = addPoll(s, r1);
    runAction(s, HOST, "quiz.start", { activityId: r1 }, T0);
    runAction(s, HOST, "quiz.open", { index: 0 }, T0);
    const live = stageView(s, T0).quiz!.question!;
    expect(live.choices?.map((c) => c.key) ?? []).toContain(HOUSE_ID);
    for (const i of [0, 1, 2]) runAction(s, player(s.players[i].id), "quiz.answer", { questionId: qid, value: HOUSE_ID }, T0 + 1);
    runAction(s, player(s.players[3].id), "quiz.answer", { questionId: qid, value: s.teams[0].id }, T0 + 1);
    runAction(s, HOST, "quiz.close", { at: 0 }, T0 + 2);
    runAction(s, HOST, "quiz.reveal", { at: 0 }, T0 + 3);
    const scored = s.ledger.filter((e) => !e.voided && e.questionId === qid);
    expect(scored.map((e) => e.playerId).sort()).toEqual([s.players[0].id, s.players[1].id, s.players[2].id].sort());
    expect(scored.every((e) => e.teamId !== HOUSE_ID)).toBe(true);
  });

  it("is a choice in team polls outside the rounds too", () => {
    const { s } = ready();
    const { id } = runAction(s, HOST, "activity.create", { name: "Superlatives", format: "poll", perCorrect: 1 }, T0).data as { id: string };
    runAction(s, HOST, "poll.question.save", { activityId: id, question: { prompt: "Best singers", optionsKind: "teams", scoring: "majority", points: 1 } }, T0);
    runAction(s, HOST, "poll.start", { activityId: id }, T0);
    runAction(s, HOST, "poll.open", { index: 0 }, T0);
    expect(JSON.stringify(stageView(s, T0).poll)).toContain(HOUSE_ID);
  });
});

describe("reordering the running order", () => {
  it("swaps neighbours, keeps everything attached, and renumbers only default names", () => {
    const { s, r1, g1, r2, r3 } = ready();
    const qid = addPoll(s, r2, { oddsFor: s.runSheet![5] });
    runAction(s, HOST, "activity.update", { id: r3, name: "Movie round", format: "quiz", kind: "team", scoring: "perCorrect", placements: [5, 3, 1], perCorrect: 1, questionSeconds: 30, description: "", timerSeconds: 0 }, T0);
    // Round 2 up past the game, then past Round 1.
    runAction(s, HOST, "runSheet.move", { activityId: r2, direction: "up" }, T0);
    expect(s.runSheet!.slice(0, 3)).toEqual([r1, r2, g1]);
    runAction(s, HOST, "runSheet.move", { activityId: r2, direction: "up" }, T0);
    expect(s.runSheet!.slice(0, 3)).toEqual([r2, r1, g1]);
    const name = (id: string) => s.activities.find((a) => a.id === id)!.name;
    // The one that's now first is Round 1; the old Round 1 is Round 2. "Movie round" is left alone.
    expect([name(r2), name(r1), name(r3)]).toEqual(["Round 1", "Round 2", "Movie round"]);
    // Its question (and odds link) came with it.
    const moved = s.activities.find((a) => a.id === r2)!.questions!;
    expect(moved.map((q) => q.id)).toEqual([qid]);
    expect(moved[0].oddsFor).toBe(s.runSheet![5]);
    // At the top already: nothing happens.
    expect(runAction(s, HOST, "runSheet.move", { activityId: r2, direction: "up" }, T0).noChange).toBe(true);
    // Moving a game updates the games' default names too.
    const g2 = s.runSheet![3];
    runAction(s, HOST, "runSheet.move", { activityId: g2, direction: "up" }, T0);
    expect(s.runSheet![2]).toBe(g2);
  });

  it("locks the activity on the TV and anything already played, so nothing moves past them", () => {
    const { s, r1, g1, r2 } = ready();
    runAction(s, HOST, "house.points", { activityId: g1, points: { [s.teams[0].id]: 4 } }, T0);
    expect(hostView(s, [], T0).runSheetLocks[g1]).toBe("it's been played");
    expect(() => runAction(s, HOST, "runSheet.move", { activityId: g1, direction: "down" }, T0)).toThrow(/been played/);
    // Its neighbour can't swap with it either.
    expect(() => runAction(s, HOST, "runSheet.move", { activityId: r2, direction: "up" }, T0)).toThrow(/been played/);
    // On the TV: locked.
    runAction(s, HOST, "quiz.question.save", { activityId: r1, question: { type: "truefalse", prompt: "Snow?", correctIndex: 0 } }, T0);
    runAction(s, HOST, "quiz.start", { activityId: r1 }, T0);
    expect(hostView(s, [], T0).runSheetLocks[r1]).toBe("it's on the TV");
    expect(() => runAction(s, HOST, "runSheet.move", { activityId: r1, direction: "down" }, T0)).toThrow(/on the TV/);
    // Everything else still moves.
    const r3 = s.runSheet![4];
    runAction(s, HOST, "runSheet.move", { activityId: r3, direction: "up" }, T0);
    expect(s.runSheet![3]).toBe(r3);
  });
});

describe("rehearsals with the hosts playing", () => {
  it("always put Jack and Finn on the same team", () => {
    for (let run = 0; run < 25; run++) {
      const s = migrate(freshState(T0));
      runAction(s, HOST, "guest.add", { names: "Jack\nFinn" }, T0);
      for (const p of s.players) runAction(s, { role: "player", playerId: null }, "player.claim", { playerId: p.id, emoji: "🎅" }, T0);
      for (const p of s.players) p.house = true;
      const [jack, finn] = s.players;
      runAction(s, HOST, "rehearsal.start", { count: 6, playerIds: [jack.id, finn.id] }, T0);
      runAction(s, HOST, "draw.lock", {}, T0);
      expect(jack.teamId).toBeTruthy();
      expect(jack.teamId).toBe(finn.teamId);
      expect(s.teams.find((t) => t.id === jack.teamId)!.memberIds).toHaveLength(2);
    }
  });

  it("puts the two real players together even when they're not marked as hosts", () => {
    for (let run = 0; run < 25; run++) {
      const s = migrate(freshState(T0));
      runAction(s, HOST, "guest.add", { names: "Jack\nNoss" }, T0);
      for (const p of s.players) runAction(s, { role: "player", playerId: null }, "player.claim", { playerId: p.id, emoji: "🎅" }, T0);
      const [jack, noss] = s.players;
      runAction(s, HOST, "rehearsal.start", { count: 10, playerIds: [jack.id, noss.id] }, T0);
      runAction(s, HOST, "draw.lock", {}, T0);
      expect(jack.teamId).toBe(noss.teamId);
    }
  });

  it("can't keep them together if they're on the keep-apart list", () => {
    const s = migrate(freshState(T0));
    runAction(s, HOST, "guest.add", { names: "Jack\nFinn" }, T0);
    for (const p of s.players) runAction(s, { role: "player", playerId: null }, "player.claim", { playerId: p.id, emoji: "🎅" }, T0);
    for (const p of s.players) p.house = true;
    s.keepApart = [[s.players[0].id, s.players[1].id]];
    runAction(s, HOST, "rehearsal.start", { count: 4, playerIds: s.players.map((p) => p.id) }, T0);
    expect(() => runAction(s, HOST, "draw.lock", {}, T0)).toThrow(/keep-apart/);
  });
});
