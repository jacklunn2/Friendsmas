// The quiz: a question bank on each quiz activity, a live question flow
// (open → closed → revealed), answers from phones, and automatic marking.
//
// Guests and the TV only ever see the question that's open, and only see its
// answer once it's revealed. Marking writes ordinary ledger entries, which stay
// hidden until the host shows the round's results.

import {
  ANSWER_MAX,
  MAX_OPTIONS,
  MAX_POINTS,
  OPTION_LETTERS,
  OPTION_MAX,
  QUESTION_MAX,
  answerText,
  formatNumber,
  teamDisplayName,
  HOUSE_ID,
  HOUSE_LABEL,
  VOTE_TYPES,
  DEFAULT_MASH_NAMES,
  MASH_NAME_MAX,
  MAX_MASH_GUESTS,
  POLL_POINTS,
  SOLO_TYPES,
  MATCH_SOURCES,
  matchSourcePrompt,
  MAX_MATCH_ITEMS,
  formatMinutes,
  type MatchItemView,
  type MatchSource,
  type MashOriginal,
  MAX_MASH_NAMES,
  type HostQuizAnswer,
  type MashAnswer,
  type PollOptionsKind,
  type PollOptionView,
  type QuestionType,
  type QuestionView,
  type QuizResult,
  type QuizView,
} from "../shared/types";
import { findPlayer, findTeam, int, requireComplete, UserError, type Actor, type Handler, type Payload } from "./common";
import { allFacts } from "./guests";
import { pick, randomInt, shuffle } from "./random";
import { testVotes } from "./polls";
import { defaultSettings } from "../shared/events";
import { checkOddsLink, DEFAULT_ODDS_TIERS, oddsBoard, parseOddsTiers } from "./odds";
import { playClip, startActivityVideo } from "./show";
import { settingsOf, newId, type Activity, type MatchItem, type MatchRun, type Question, type QuizAnswer, type ServerPlayer, type ServerState } from "./state";

const MAX_QUESTIONS = 100;
const NOTES_MAX = 500;
const MAX_SECONDS = 600;
const GRACE_MS = 600;

// ---------------------------------------------------------------------------
// Lookups

function findQuiz(s: ServerState, id: unknown): Activity & { questions: Question[] } {
  const a = s.activities.find((x) => x.id === id);
  if (!a) throw new UserError("That quiz no longer exists.");
  if (a.format !== "quiz") throw new UserError(`${a.name} isn't a quiz.`);
  a.questions ??= [];
  return a as Activity & { questions: Question[] };
}

function currentQuiz(s: ServerState) {
  if (!s.quiz.activityId || s.stage.screen !== "quiz") throw new UserError("Start a quiz on the TV first.");
  return findQuiz(s, s.quiz.activityId);
}

function currentQuestion(s: ServerState): { quiz: Activity & { questions: Question[] }; q: Question } {
  const quiz = currentQuiz(s);
  const q = quiz.questions[s.quiz.index];
  if (!q) throw new UserError("There's no question open.");
  return { quiz, q };
}

/** Who answers this question: one answer per team, or everyone on their own. */
export function answerKind(quiz: Activity, q: Question): "team" | "individual" {
  if (q.type === "match") return "team";
  // Polls: everyone votes on their own phone, so a team can hedge or double down.
  if (q.type === "poll") return "individual";
  return q.solo && SOLO_TYPES.includes(q.type) ? "individual" : quiz.kind === "team" ? "team" : "individual";
}

function answersFor(s: ServerState, activityId: string, questionId: string): Record<string, QuizAnswer> {
  return s.quiz.answers[activityId]?.[questionId] ?? {};
}

export function pointsFor(quiz: Activity, q: Question): number {
  // An open odds poll only sets the odds: nobody scores.
  if (q.oddsOpen && q.oddsFor) return 0;
  // A poll: 1 point for each vote with the majority, unless the question says otherwise.
  return q.points ?? (q.type === "poll" ? POLL_POINTS : quiz.perCorrect);
}

export function secondsFor(quiz: Activity, q: Question): number {
  // Matching several takes longer than one answer: at least a minute unless the host says otherwise.
  if (q.type === "match" && q.seconds == null) return Math.max(60, quiz.questionSeconds ?? 30);
  return q.seconds ?? quiz.questionSeconds ?? 30;
}

// ---------------------------------------------------------------------------
// Polls and "Who wrote this?" inside a round

/** Guests who can be picked or can play: on a team and not waiting for approval. With `house`, the hosts too. */
function guestsInPlay(s: ServerState, house = false) {
  return s.players
    .filter((p) => p.status !== "pending" && ((p.teamId && s.teams.some((t) => t.id === p.teamId)) || (house && p.house && p.status === "joined")))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export function factFor(s: ServerState, q: Question) {
  return q.type === "whowrote" && q.factId ? (allFacts(s).find((f) => f.id === q.factId) ?? null) : null;
}

/** What teams pick between on a poll or "Who wrote this?" question. */
export function choicesFor(s: ServerState, q: Question): PollOptionView[] {
  if (q.type === "whowrote") return guestsInPlay(s).map((p) => ({ key: p.id, label: p.name }));
  if (q.type !== "poll") return [];
  const kind = q.optionsKind ?? "custom";
  // Voting for a team: the House is always one of the choices.
  if (kind === "teams") return [...s.teams.map((t) => ({ key: t.id, label: teamDisplayName(t) })), { key: HOUSE_ID, label: HOUSE_LABEL }];
  if (kind === "players") return guestsInPlay(s, true).map((p) => ({ key: p.id, label: p.name }));
  return q.options.map((label, i) => ({ key: String(i), label }));
}

/** What marking needs to know about all the answers at once. */
export interface MarkContext {
  closest: number | null;
  /** Polls: the most popular choice(s). */
  winners: string[];
  counts: Record<string, number>;
  /** "Who wrote this?": the writer and their team (which can't score on its own fact). */
  writerId: string | null;
  writerTeamId: string | null;
}

function markContext(s: ServerState, q: Question, answers: Record<string, QuizAnswer>): MarkContext {
  const counts: Record<string, number> = {};
  if (VOTE_TYPES.includes(q.type)) for (const a of Object.values(answers)) counts[a.value] = (counts[a.value] ?? 0) + 1;
  const top = Math.max(0, ...Object.values(counts));
  const writer = factFor(s, q);
  return {
    closest: closestDistance(q, answers),
    winners: q.type === "poll" && top > 0 ? Object.keys(counts).filter((k) => counts[k] === top) : [],
    counts,
    writerId: writer?.playerId ?? null,
    writerTeamId: writer ? (s.players.find((p) => p.id === writer.playerId)?.teamId ?? null) : null,
  };
}

// ---------------------------------------------------------------------------
// Face mash: guests picked from a list, in any order, plus a typed celebrity

/** Reads a stored face mash answer. */
export function parseMash(value: string): MashAnswer {
  try {
    const v = JSON.parse(value) as Partial<MashAnswer>;
    return {
      guests: Array.isArray(v.guests) ? v.guests.filter((g): g is string => typeof g === "string") : [],
      celebrity: typeof v.celebrity === "string" ? v.celebrity : "",
    };
  } catch {
    return { guests: [], celebrity: "" };
  }
}

const nameKey = (n: string) => n.trim().toLocaleLowerCase();

/** The names teams pick from. */
export function mashNames(s: ServerState): string[] {
  return s.mashNames ?? [...DEFAULT_MASH_NAMES];
}

/** How many of the names are right (any order, each counted once), and how the celebrity was marked. */
export function mashMark(q: Question, value: string): { guestsRight: number; celebrity: "correct" | "close" | "wrong" | null } {
  const a = parseMash(value);
  const want = new Set((q.pickNames ?? []).map(nameKey));
  const guestsRight = new Set(a.guests.map(nameKey).filter((g) => want.has(g))).size;
  const celebrity = q.accepted.length ? autoMark({ ...q, type: "text" }, a.celebrity, null) : null;
  return { guestsRight, celebrity };
}

// ---------------------------------------------------------------------------
// "Who's who?": one team at a time matches survey answers to names. The
// answers only ever come from guests on other teams, picked when the question
// opens (teams are drawn on the night), so nothing gives the answer away.

/** A built-in survey item, or one of the host's own questions: a photo or a written answer. */
function sourceKind(s: ServerState, source: MatchSource): "photo" | "text" | "fact" | "screen" | null {
  if (source === "baby" || source === "oldest") return "photo";
  if (source === "fact" || source === "screen") return source;
  const q = settingsOf(s).survey.custom.find((x) => x.id === source);
  // A question taken out of the survey: answers given before still count.
  return q?.kind ?? (s.players.some((p) => p.snaps?.[source]) ? "photo" : s.players.some((p) => p.answers?.custom?.[source]) ? "text" : null);
}

function hasSurveyItem(s: ServerState, p: ServerPlayer, source: MatchSource): boolean {
  const kind = sourceKind(s, source);
  if (kind === "photo") return !!p.snaps?.[source];
  if (kind === "text") return !!p.answers?.custom?.[source]?.trim();
  if (kind === "fact") return !!p.answers?.facts?.length;
  if (kind === "screen") return typeof p.answers?.screenMinutes === "number";
  return false;
}

/** Guests outside a team with that survey answer: who a "Who's who?" question can show. */
export function matchPool(s: ServerState, source: MatchSource, teamId: string | null): ServerPlayer[] {
  return guestsInPlay(s, true).filter((p) => p.teamId !== teamId && hasSurveyItem(s, p, source));
}

/**
 * The names a team picks from. Screen times: just the people in the set, so
 * the team sorts them out rather than guessing from everyone. Otherwise
 * everyone playing (the set itself only ever comes from the other teams).
 */
function matchNames(s: ServerState, run: MatchRun, q: Question): PollOptionView[] {
  const people =
    q.matchSource === "screen"
      ? run.items.map((i) => s.players.find((p) => p.id === i.playerId)).filter((p): p is ServerPlayer => !!p)
      : guestsInPlay(s, true);
  return people.map((p) => ({ key: p.id, label: p.name })).sort((a, b) => a.label.localeCompare(b.label));
}

/** Every team's set so far, in every "Who's who?" of this quiz (this turn's set left out). */
function shownSets(s: ServerState, quiz: Activity, q: Question, skipTeamId: string | null): { source: MatchSource; items: MatchItem[] }[] {
  const out: { source: MatchSource; items: MatchItem[] }[] = [];
  // Every round's, not just this one: a repeat later in the night shows new faces and facts first.
  const all = [quiz, ...s.activities.filter((a) => a.id !== quiz.id)].flatMap((a) => a.questions ?? []);
  for (const x of all) {
    const run = x.type === "match" ? s.quiz.matches?.[x.id] : undefined;
    if (!run) continue;
    for (const [teamId, items] of Object.entries(run.turns ?? { [run.teamId]: run.items })) {
      if (x.id === q.id && teamId === skipTeamId) continue;
      out.push({ source: x.matchSource ?? "baby", items });
    }
  }
  return out;
}

/** The next team without a turn on this question, in team order, or null when everyone's had one. */
function nextMatchTeam(s: ServerState, q: Question): string | null {
  const played = s.quiz.matches?.[q.id]?.turns ?? {};
  return s.teams.find((t) => !(t.id in played))?.id ?? null;
}

/**
 * "Who's who?" is revealed only once every team has answered: a reveal after
 * each turn would tell the teams still to play who's who (the same photo,
 * screen time or person can come up again in a later team's set).
 */
export function holdsReveal(q: Question): boolean {
  return q.type === "match";
}

/** The teams in the order they played this question. */
function turnOrder(run: MatchRun): string[] {
  return Object.keys(run.turns ?? { [run.teamId]: run.items });
}

/** Held reveal: the next team (in playing order) whose answers the TV hasn't shown yet. */
function nextRevealTeam(run: MatchRun | undefined): string | null {
  if (!run?.revealed) return null;
  return turnOrder(run).find((id) => !run.revealed!.includes(id)) ?? null;
}

/** Puts a team's finished turn back on the TV, to show its answers. */
function showTurn(run: MatchRun, teamId: string): void {
  run.teamId = teamId;
  run.items = run.turns?.[teamId] ?? run.items;
  (run.revealed ??= []).push(teamId);
}

/** Starts a team's turn on the open question. */
function startTurn(s: ServerState, quiz: Activity & { questions: Question[] }, q: Question, teamId: string, now: number): void {
  setupMatch(s, quiz, q, teamId);
  s.quiz.phase = "open";
  s.quiz.openedAt = now;
  const secs = secondsFor(quiz, q);
  s.quiz.endsAt = secs > 0 ? now + secs * 1000 : null;
  s.quiz.pausedMs = null;
}

/** Picks a team's set for its turn: guests from other teams, the least-shown first. */
function setupMatch(s: ServerState, quiz: Activity, q: Question, teamId: string, replaceTurn = false): void {
  const team = findTeam(s, teamId);
  const source = q.matchSource ?? "baby";
  const pool = shuffle(matchPool(s, source, teamId));
  if (!pool.length) {
    throw new UserError(`Nobody outside ${teamDisplayName(team)} has ${matchWhat(s, source)} yet.`);
  }
  const prev = s.quiz.matches?.[q.id];
  // Leave out the set being replaced (a team swap), or this team's own old set.
  const sets = shownSets(s, quiz, q, replaceTurn ? (prev?.teamId ?? null) : teamId);
  const shown = new Map<string, number>();
  for (const set of sets) if (set.source === source) for (const i of set.items) shown.set(i.playerId, (shown.get(i.playerId) ?? 0) + 1);
  // Least shown first; then guests on teams whose turn is furthest off, who have the fewest chances left to appear.
  const played = s.quiz.matches?.[q.id]?.turns ?? {};
  const later = (p: ServerPlayer) => (!p.teamId || p.teamId in played ? -1 : s.teams.findIndex((t) => t.id === p.teamId));
  const picked = [...pool]
    .sort((x, y) => (shown.get(x.id) ?? 0) - (shown.get(y.id) ?? 0) || later(y) - later(x))
    .slice(0, q.matchCount ?? 4);
  // Facts: avoid ones already used, here or in "Who wrote this?".
  const usedFacts = new Set([
    ...sets.flatMap((set) => set.items.map((i) => i.factId).filter(Boolean)),
    ...s.activities.flatMap((a) => (a.questions ?? []).map((x) => x.factId).filter(Boolean)),
  ]);
  const items: MatchItem[] = shuffle(picked).map((p) => {
    if (source !== "fact") return { playerId: p.id };
    const facts = p.answers!.facts;
    const fresh = facts.filter((f) => !usedFacts.has(f.id));
    return { playerId: p.id, factId: pick(fresh.length ? fresh : facts).id };
  });
  const turns = { ...(prev?.turns ?? {}) };
  if (prev && replaceTurn) delete turns[prev.teamId];
  turns[teamId] = items;
  (s.quiz.matches ??= {})[q.id] = { teamId, items, turns, ...(prev?.revealed ? { revealed: prev.revealed } : {}) };
}

function matchWhat(s: ServerState, source: MatchSource): string {
  const builtIn: Record<string, string> = { baby: "a baby photo", oldest: "an oldest camera-roll photo", fact: "a secret fact", screen: "a screen time" };
  return builtIn[source] ?? (sourceKind(s, source) === "photo" ? "that photo" : "an answer to that question");
}

function matchItemView(s: ServerState, source: MatchSource, item: MatchItem): MatchItemView {
  const p = s.players.find((x) => x.id === item.playerId);
  const kind = sourceKind(s, source);
  if (kind === "photo") return { imageId: p?.snaps?.[source] ?? null, text: null };
  if (kind === "text") return { imageId: null, text: p?.answers?.custom?.[source]?.trim() || "(answer removed)" };
  if (source === "fact") return { imageId: null, text: p?.answers?.facts.find((f) => f.id === item.factId)?.text ?? "(fact removed)" };
  const m = p?.answers?.screenMinutes;
  return { imageId: null, text: typeof m === "number" ? `${formatMinutes(m)} a day` : "?" };
}

/** Reads a stored "Who's who?" answer: a guest id (or "") for each item. */
export function parseMatch(value: string): string[] {
  try {
    const v = JSON.parse(value);
    return Array.isArray(v) ? v.map((x) => (typeof x === "string" ? x : "")) : [];
  } catch {
    return [];
  }
}

/** The run for the question on the TV, if it's a "Who's who?". */
export function liveMatch(s: ServerState): { q: Question; run: MatchRun } | null {
  if (!s.quiz.activityId || s.quiz.phase === "intro") return null;
  const q = s.activities.find((a) => a.id === s.quiz.activityId)?.questions?.[s.quiz.index];
  const run = q?.type === "match" ? s.quiz.matches?.[q.id] : undefined;
  return q && run ? { q, run } : null;
}

// ---------------------------------------------------------------------------
// Marking

/** Lower case, no punctuation or accents, no leading "the/a/an". */
export function normalise(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/^(the|a|an) /, "");
}

function distance(a: string, b: string): number {
  const dp = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = dp[j];
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return dp[b.length];
}

/** Automatic marking of one answer, before any host decision. */
export function autoMark(
  q: Question,
  value: string,
  closestDistance: number | null,
  votes?: { ctx: MarkContext; answererTeamId: string | null },
): "correct" | "close" | "wrong" {
  if (q.type === "choice" || q.type === "truefalse") return Number(value) === q.correctIndex ? "correct" : "wrong";
  if (q.type === "poll") return votes?.ctx.winners.includes(value) ? "correct" : "wrong";
  if (q.type === "whowrote") {
    if (!votes?.ctx.writerId || votes.answererTeamId === votes.ctx.writerTeamId) return "wrong";
    return value === votes.ctx.writerId ? "correct" : "wrong";
  }
  if (q.type === "number") {
    if (q.numberAnswer === null || closestDistance === null) return "wrong";
    return Math.abs(Number(value) - q.numberAnswer) === closestDistance ? "correct" : "wrong";
  }
  const given = normalise(value);
  if (!given) return "wrong";
  let close = false;
  for (const ok of q.accepted) {
    const target = normalise(ok);
    if (!target) continue;
    if (given === target || given.replace(/ /g, "") === target.replace(/ /g, "")) return "correct";
    const allowed = target.length <= 4 ? 0 : target.length <= 8 ? 1 : 2;
    if (distance(given, target) <= allowed + 1) close = true;
  }
  return close ? "close" : "wrong";
}

function closestDistance(q: Question, answers: Record<string, QuizAnswer>): number | null {
  if (q.type !== "number" || q.numberAnswer === null) return null;
  const ds = Object.values(answers)
    .map((a) => Math.abs(Number(a.value) - q.numberAnswer!))
    .filter((d) => Number.isFinite(d));
  return ds.length ? Math.min(...ds) : null;
}

/** Every answer to a question with its marking, oldest first. */
export function markAnswers(s: ServerState, quiz: Activity, q: Question): HostQuizAnswer[] {
  const answers = answersFor(s, quiz.id, q.id);
  const ctx = markContext(s, q, answers);
  const overrides = s.quiz.overrides[q.id] ?? {};
  const kind = answerKind(quiz, q);
  const teamOf = (answererId: string) => (kind === "team" ? answererId : (s.players.find((p) => p.id === answererId)?.teamId ?? null));
  // "Closest to" answered on their own: the team scores once, however many of them tie for closest.
  const teamScored = new Set<string>();
  const base = pointsFor(quiz, q);
  return Object.entries(answers)
    .map(([answererId, a]) => {
      if (q.type === "match") {
        const run = s.quiz.matches?.[q.id];
        const set = run?.turns?.[answererId] ?? (run?.teamId === answererId ? run.items : []);
        const picks = parseMatch(a.value);
        const total = set.length;
        const right = set.filter((it, i) => picks[i] === it.playerId).length;
        const points = right * base + (total > 0 && right === total ? (q.bonus ?? 0) : 0);
        const auto: "correct" | "wrong" = total > 0 && right === total ? "correct" : "wrong";
        return { answererId, value: a.value, byPlayerId: a.by, at: a.at, auto, override: null, correct: points > 0, points, detail: `${right} of ${total} right`, right: null, total: null };
      }
      if (q.type === "facemash") {
        // The host's override decides the celebrity; picked guests can't be misspelled.
        const m = mashMark(q, a.value);
        const override = answererId in overrides ? overrides[answererId] : null;
        const celebRight = m.celebrity === null ? null : (override ?? m.celebrity === "correct");
        const guests = q.pickNames?.length ?? 0;
        const total = guests + (m.celebrity === null ? 0 : 1);
        const right = m.guestsRight + (celebRight ? 1 : 0);
        const points = right * base + (total > 0 && right === total ? (q.bonus ?? 0) : 0);
        const auto: "correct" | "close" | "wrong" = m.celebrity === "close" ? "close" : right === total ? "correct" : "wrong";
        const detail = `${m.guestsRight} of ${guests} ${guests === 1 ? "person" : "people"}${celebRight === null ? "" : celebRight ? ", celebrity right" : ", celebrity wrong"}`;
        return { answererId, value: a.value, byPlayerId: a.by, at: a.at, auto, override, correct: points > 0, points, detail, right, total };
      }
      const auto = autoMark(q, a.value, ctx.closest, { ctx, answererTeamId: teamOf(answererId) });
      const override = answererId in overrides ? overrides[answererId] : null;
      return {
        answererId,
        value: a.value,
        byPlayerId: a.by,
        at: a.at,
        auto,
        override,
        correct: override ?? auto === "correct",
        points: (override ?? auto === "correct") ? base : 0,
        detail: null as string | null,
        right: null as number | null,
        total: null as number | null,
      };
    })
    .sort((a, b) => a.at - b.at)
    .map((m) => {
      if (kind !== "individual" || quiz.kind !== "team" || q.type !== "number" || !m.correct) return m;
      const team = teamOf(m.answererId) ?? "";
      if (!teamScored.has(team)) {
        teamScored.add(team);
        return m;
      }
      return { ...m, points: 0, detail: "A teammate already scored" };
    });
}

/** Replaces this question's points in the ledger with fresh ones from the current marking. */
function grade(s: ServerState, quiz: Activity, q: Question, now: number): void {
  if (q.type === "section") return;
  for (const e of s.ledger) {
    if (!e.voided && e.questionId === q.id) {
      e.voided = true;
      e.voidedAt = now;
    }
  }
  const marked = markAnswers(s, quiz, q).filter((m) => m.correct);
  const number = quiz.questions!.indexOf(q) + 1;
  if (q.type === "facemash" || q.type === "match") {
    for (const m of marked) {
      const target = recipient(s, answerKind(quiz, q), m.answererId);
      if (!target || m.points <= 0) continue;
      s.ledger.push({
        id: newId(s, "e"),
        at: now,
        teamId: target.teamId,
        playerId: target.playerId,
        activityId: quiz.id,
        points: m.points,
        reason: `Q${number}: ${m.detail}`,
        kind: "award",
        placement: null,
        questionId: q.id,
        voided: false,
        voidedAt: null,
        revealed: false,
      });
    }
    return;
  }
  const fastest = quiz.speedBonus && !["number", "poll", "whowrote", "facemash"].includes(q.type) ? marked[0] : undefined;
  const kind = answerKind(quiz, q);
  for (const m of marked) {
    const target = recipient(s, kind, m.answererId);
    if (!target || m.points <= 0) continue;
    const push = (points: number, reason: string) =>
      s.ledger.push({
        id: newId(s, "e"),
        at: now,
        teamId: target.teamId,
        playerId: target.playerId,
        activityId: quiz.id,
        points,
        reason,
        kind: "award",
        placement: null,
        questionId: q.id,
        voided: false,
        voidedAt: null,
        revealed: false,
      });
    const why = q.type === "number" ? "closest" : q.type === "poll" ? "voted with the majority" : q.type === "whowrote" ? "guessed the writer" : "correct";
    const who = kind === "individual" && quiz.kind === "team" ? ` (${s.players.find((x) => x.id === m.answererId)?.name ?? "a guest"})` : "";
    push(m.points, `Q${number}: ${why}${who}`);
    if (fastest === m) push(quiz.speedBonus!, `Q${number}: fastest correct answer`);
  }
}

/** Where an answerer's points go: the team, and the guest in individual quizzes. */
function recipient(s: ServerState, kind: "team" | "individual", answererId: string): { teamId: string; playerId: string | null } | null {
  if (kind === "team") return s.teams.some((t) => t.id === answererId) ? { teamId: answererId, playerId: null } : null;
  const p = s.players.find((x) => x.id === answererId);
  return p?.teamId ? { teamId: p.teamId, playerId: p.id } : null;
}

// ---------------------------------------------------------------------------
// Question editing

function cleanLine(v: unknown, max: number, label: string, required = false): string {
  if (v === undefined || v === null) v = "";
  if (typeof v !== "string") throw new UserError(`${label} must be text.`);
  const t = v.trim().replace(/[ \t]+/g, " ");
  if (required && !t) throw new UserError(`Enter ${label.toLowerCase()}.`);
  if (t.length > max) throw new UserError(`${label} must be ${max} characters or fewer.`);
  return t;
}

function parseNumber(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v !== "string") return null;
  const t = v.replace(/[,\s]/g, "");
  if (!/^-?\d+(\.\d+)?$/.test(t)) return null;
  return Number(t);
}

/** Validates a question from the editor or an import. Pass the state to check facts and videos exist. */
export function questionFields(p: Payload, s?: ServerState): Omit<Question, "id" | "imageId"> {
  const type = p.type as QuestionType;
  if (!["choice", "truefalse", "number", "text", "poll", "whowrote", "facemash", "match", "section"].includes(type)) throw new UserError("Choose a question type.");
  // A section divider: a title, a line under it, and (via imageId) a cover photo. Nothing to answer.
  if (type === "section") {
    const title = cleanLine(p.prompt, QUESTION_MAX, "The section title", true);
    const subtitle = cleanLine(p.subtitle, QUESTION_MAX, "The line under the title");
    const notes = cleanLine(p.notes, NOTES_MAX, "Host notes");
    const out: Omit<Question, "id" | "imageId"> = {
      type, prompt: title, options: [], correctIndex: 0, numberAnswer: null, accepted: [], points: null, seconds: null, notes, fact: "", videoId: null,
      optionsKind: undefined, factId: null, pickNames: [], bonus: null, answerImageId: null, originals: [], solo: false,
    };
    if (subtitle) out.subtitle = subtitle;
    return out;
  }
  // "Who wrote this?" shows the fact itself, so the question line is optional.
  const prompt =
    cleanLine(p.prompt, QUESTION_MAX, "The question", type !== "whowrote" && type !== "facemash" && type !== "match") ||
    (type === "whowrote"
      ? "Who wrote this?"
      : type === "facemash"
        ? "Who's in this face mash?"
        : type === "match"
          ? matchSourcePrompt(typeof p.matchSource === "string" ? p.matchSource : "baby", s ? settingsOf(s).survey : defaultSettings(null).survey)
          : "");
  let options: string[] = [];
  let correctIndex = 0;
  let numberAnswer: number | null = null;
  let accepted: string[] = [];
  let optionsKind: PollOptionsKind = "custom";
  let factId: string | null = null;
  let pickNames: string[] = [];
  let bonus: number | null = null;
  let answerImageId: string | null = null;
  let originals: MashOriginal[] = [];
  let matchSource: MatchSource | undefined;
  let matchCount: number | undefined;
  if (type === "match") {
    const src = p.matchSource;
    const known =
      typeof src === "string" &&
      ((MATCH_SOURCES as readonly string[]).includes(src) || (s ? !!sourceKind(s, src) : /^[a-z0-9]{1,12}$/.test(src)));
    if (!known) throw new UserError("Choose what to match.");
    matchSource = src as MatchSource;
    matchCount = int(p, "matchCount", { min: 1, max: MAX_MATCH_ITEMS, label: "how many to show" });
    bonus = p.bonus === null || p.bonus === undefined || p.bonus === "" ? null : int(p, "bonus", { min: 0, max: MAX_POINTS, label: "the bonus" });
  } else if (type === "facemash") {
    pickNames = [...new Set((Array.isArray(p.pickNames) ? p.pickNames : []).filter((x): x is string => typeof x === "string").map((x) => x.trim()))].filter(Boolean);
    if (!pickNames.length) throw new UserError("Choose who's in the face mash.");
    if (pickNames.length > MAX_MASH_GUESTS) throw new UserError(`A face mash can have up to ${MAX_MASH_GUESTS} people.`);
    if (s) {
      const allowed = new Map(mashNames(s).map((n) => [nameKey(n), n]));
      if (pickNames.some((n) => !allowed.has(nameKey(n)))) throw new UserError("Choose names from the face mash names list.");
      pickNames = pickNames.map((n) => allowed.get(nameKey(n))!);
    }
    accepted = (Array.isArray(p.accepted) ? p.accepted : []).map((o) => cleanLine(o, ANSWER_MAX, "The celebrity")).filter(Boolean);
    bonus = p.bonus === null || p.bonus === undefined || p.bonus === "" ? null : int(p, "bonus", { min: 0, max: MAX_POINTS, label: "the bonus" });
    if (p.answerImageId !== null && p.answerImageId !== undefined && p.answerImageId !== "") {
      if (typeof p.answerImageId !== "string") throw new UserError("That answer photo didn't upload properly. Try again.");
      answerImageId = p.answerImageId;
    }
    // One original photo per person in the mash (or the celebrity), matched by name.
    const inMash = new Map([...pickNames, ...(accepted[0] ? [accepted[0]] : [])].map((n) => [nameKey(n), n]));
    const seen = new Set<string>();
    for (const o of Array.isArray(p.originals) ? p.originals : []) {
      const { name, imageId } = (o ?? {}) as Payload;
      if (typeof name !== "string" || typeof imageId !== "string" || !imageId) throw new UserError("An original photo didn't upload properly. Try again.");
      const key = nameKey(name);
      if (!inMash.has(key) || seen.has(key)) continue;
      seen.add(key);
      originals.push({ name: inMash.get(key)!, imageId });
    }
  } else if (type === "poll") {
    optionsKind = p.optionsKind as PollOptionsKind;
    if (!["players", "teams", "custom"].includes(optionsKind)) throw new UserError("Choose what teams vote for.");
    if (optionsKind === "custom") {
      options = (Array.isArray(p.options) ? p.options : []).map((o, i) => cleanLine(o, OPTION_MAX, `Option ${i + 1}`)).filter(Boolean);
      if (options.length < 2) throw new UserError("Give at least two options.");
      if (options.length > MAX_OPTIONS) throw new UserError(`Give at most ${MAX_OPTIONS} options.`);
    }
  } else if (type === "whowrote") {
    if (typeof p.factId !== "string" || (s && !allFacts(s).some((f) => f.id === p.factId))) throw new UserError("Choose one of the guests' secret facts.");
    factId = p.factId;
  } else if (type === "choice") {
    options = (Array.isArray(p.options) ? p.options : []).map((o, i) => cleanLine(o, OPTION_MAX, `Option ${i + 1}`)).filter(Boolean);
    if (options.length < 2) throw new UserError("Give at least two options.");
    if (options.length > MAX_OPTIONS) throw new UserError(`Give at most ${MAX_OPTIONS} options.`);
    correctIndex = int(p, "correctIndex", { min: 0, max: options.length - 1, label: "the right option" });
  } else if (type === "truefalse") {
    options = ["True", "False"];
    correctIndex = int(p, "correctIndex", { min: 0, max: 1, label: "the right answer" });
  } else if (type === "number") {
    numberAnswer = parseNumber(p.numberAnswer);
    if (numberAnswer === null) throw new UserError("Enter the right answer as a number.");
  } else {
    accepted = (Array.isArray(p.accepted) ? p.accepted : []).map((o) => cleanLine(o, ANSWER_MAX, "An accepted answer")).filter(Boolean);
    if (!accepted.length) throw new UserError("Enter at least one accepted answer.");
  }
  const points = p.points === null || p.points === undefined || p.points === "" ? null : int(p, "points", { min: 0, max: MAX_POINTS, label: "the points" });
  const seconds = p.seconds === null || p.seconds === undefined || p.seconds === "" ? null : int(p, "seconds", { min: 0, max: MAX_SECONDS, label: "the time limit" });
  const notes = cleanLine(p.notes, NOTES_MAX, "Host notes");
  const fact = cleanLine(p.fact, NOTES_MAX, "The fun fact");
  let videoId: string | null = null;
  let videoPause: number | null = null;
  if (p.videoId !== null && p.videoId !== undefined && p.videoId !== "") {
    if (typeof p.videoId !== "string" || (s && !s.videos.some((v) => v.id === p.videoId))) throw new UserError("That video no longer exists.");
    videoId = p.videoId;
    if (p.videoPause !== null && p.videoPause !== undefined && p.videoPause !== "") {
      const n = Number(p.videoPause);
      if (!Number.isFinite(n) || n < 0.5 || n > 600) throw new UserError("Pause the clip between 0.5 and 600 seconds in, or leave it blank to play it all first.");
      videoPause = Math.round(n * 10) / 10;
    }
  }
  const solo = p.solo === true && SOLO_TYPES.includes(type);
  // Multiple choice: a clip for each option, played side by side, optionally frozen a few seconds in.
  let optionClips: string[] = [];
  let clipPause: number | null = null;
  if (type === "choice" && Array.isArray(p.optionClips)) {
    optionClips = options.map((_, i) => {
      const id = (p.optionClips as unknown[])[i];
      if (id === null || id === undefined || id === "") return "";
      if (typeof id !== "string" || (s && !s.videos.some((v) => v.id === id))) throw new UserError(`The clip for option ${OPTION_LETTERS[i]} no longer exists.`);
      return id;
    });
    if (!optionClips.some(Boolean)) optionClips = [];
    if (optionClips.length && p.clipPause !== null && p.clipPause !== undefined && p.clipPause !== "") {
      const n = Number(p.clipPause);
      if (!Number.isFinite(n) || n < 0.5 || n > 120) throw new UserError("Pause the clips between 0.5 and 120 seconds in, or leave it blank to let them play.");
      clipPause = Math.round(n * 10) / 10;
    }
  }
  const out: Omit<Question, "id" | "imageId"> = { type, prompt, options, correctIndex, numberAnswer, accepted, points, seconds, notes, fact, videoId, optionsKind, factId, pickNames, bonus, answerImageId, originals, solo };
  // Polls for a team can secretly set the odds for a later game (checked against the round when saved).
  const oddsAllowed = !s || settingsOf(s).odds;
  const oddsFor = oddsAllowed && type === "poll" && optionsKind === "teams" && typeof p.oddsFor === "string" && p.oddsFor ? p.oddsFor : null;
  Object.assign(out, { oddsFor, oddsTiers: oddsFor ? parseOddsTiers(p.oddsTiers) : null, oddsOpen: !!oddsFor && p.oddsOpen === true });
  if (optionClips.length) Object.assign(out, { optionClips, clipPause });
  if (videoPause !== null) out.videoPause = videoPause;
  if (matchSource) Object.assign(out, { matchSource, matchCount });
  return out;
}

/**
 * Reads questions pasted from a spreadsheet (tabs) or a CSV file. Columns:
 * Type, Question, Answer, Wrong answer 1–5, Seconds, Points, Notes, Fun fact.
 * The type can be left blank: it's worked out from the answers.
 */
export function parseImport(raw: string): { questions: Omit<Question, "id" | "imageId">[]; errors: string[] } {
  const rows = splitRows(raw);
  const questions: Omit<Question, "id" | "imageId">[] = [];
  const errors: string[] = [];
  rows.forEach((cells, i) => {
    const line = i + 1;
    const c = cells.map((x) => x.trim());
    if (c.every((x) => !x)) return;
    if (i === 0 && /^type$/i.test(c[0]) && /question/i.test(c[1] ?? "")) return;
    const [typeRaw = "", prompt = "", answer = "", w1 = "", w2 = "", w3 = "", w4 = "", w5 = "", seconds = "", points = "", notes = "", fact = ""] = c;
    const wrongs = [w1, w2, w3, w4, w5].filter(Boolean);
    let type = typeRaw.toLowerCase().replace(/[^a-z]/g, "");
    const map: Record<string, QuestionType> = {
      choice: "choice", multiplechoice: "choice", mc: "choice",
      truefalse: "truefalse", tf: "truefalse", trueorfalse: "truefalse",
      number: "number", closestnumber: "number", closest: "number", numeric: "number",
      text: "text", typed: "text", typedanswer: "text", word: "text", exact: "text", exactanswer: "text",
      poll: "poll", vote: "poll",
    };
    let qType: QuestionType | undefined = map[type];
    if (!type) {
      if (wrongs.length) qType = "choice";
      else if (/^(true|false)$/i.test(answer)) qType = "truefalse";
      else if (parseNumber(answer) !== null) qType = "number";
      else qType = "text";
    }
    if (!qType) {
      errors.push(`Row ${line}: "${typeRaw}" isn't a question type. Use choice, truefalse, number, text or poll.`);
      return;
    }
    try {
      const payload: Payload = { type: qType, prompt, notes, fact };
      if (qType === "poll") {
        payload.optionsKind = "custom";
        payload.options = [answer, ...wrongs];
      } else if (qType === "choice") {
        const options = shuffle([answer, ...wrongs]);
        payload.options = options;
        payload.correctIndex = options.indexOf(answer);
      } else if (qType === "truefalse") {
        if (!/^(true|false)$/i.test(answer)) throw new UserError("the answer must be True or False.");
        payload.correctIndex = /^true$/i.test(answer) ? 0 : 1;
      } else if (qType === "number") {
        payload.numberAnswer = answer;
      } else {
        payload.accepted = answer.split(/\s*[|/]\s*/);
      }
      if (seconds) payload.seconds = parseNumber(seconds) ?? seconds;
      if (points) payload.points = parseNumber(points) ?? points;
      questions.push(questionFields(payload));
    } catch (e) {
      errors.push(`Row ${line}: ${(e as Error).message.replace(/^\w/, (m) => m.toLowerCase())}`);
    }
  });
  return { questions, errors };
}

/** Splits tab-separated or comma-separated text into rows, honouring quotes. */
function splitRows(raw: string): string[][] {
  const text = raw.replace(/\r\n?/g, "\n");
  const firstLine = text.split("\n").find((l) => l.trim()) ?? "";
  const sep = firstLine.includes("\t") ? "\t" : ",";
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"' && cell === "") quoted = true;
    else if (ch === sep) {
      row.push(cell);
      cell = "";
    } else if (ch === "\n") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += ch;
  }
  row.push(cell);
  rows.push(row);
  return rows;
}

function questionUsed(s: ServerState, quizId: string, qid: string): boolean {
  return Object.keys(answersFor(s, quizId, qid)).length > 0 || s.quiz.revealed.includes(qid);
}

// ---------------------------------------------------------------------------
// Opening, closing and revealing

function openQuestion(s: ServerState, quiz: Activity & { questions: Question[] }, index: number, now: number, matchTeamId?: unknown): void {
  const q = quiz.questions[index];
  if (!q) throw new UserError("That question doesn't exist.");
  // "Who's who?": the next team's turn (or the one the host picked), with guests from the other teams.
  if (q.type === "match") {
    if (!s.teams.length) throw new UserError("Draw the teams first.");
    const before = s.quiz.matches?.[q.id];
    if (s.quiz.matches) delete s.quiz.matches[q.id];
    try {
      setupMatch(s, quiz, q, typeof matchTeamId === "string" && matchTeamId ? matchTeamId : s.teams[0].id);
    } catch (e) {
      if (before) s.quiz.matches![q.id] = before;
      throw e;
    }
  }
  // A section divider goes straight up as a title card: nothing to answer, the next press moves on.
  if (q.type === "section") {
    if (s.video?.activityId === quiz.id) s.video = null;
    s.quiz.index = index;
    s.quiz.phase = "revealed";
    s.quiz.openedAt = now;
    s.quiz.endsAt = null;
    s.quiz.pausedMs = null;
    if (!s.quiz.revealed.includes(q.id)) s.quiz.revealed.push(q.id);
    return;
  }
  if (q.type === "whowrote" && !factFor(s, q)) throw new UserError("That secret fact has been removed. Choose another for this question.");
  if (q.type === "poll" && choicesFor(s, q).length < 2) throw new UserError("There aren't enough choices for this poll yet.");
  // Replaying a question starts it from scratch.
  if (questionUsed(s, quiz.id, q.id)) {
    if (s.quiz.answers[quiz.id]) delete s.quiz.answers[quiz.id][q.id];
    delete s.quiz.overrides[q.id];
    s.quiz.revealed = s.quiz.revealed.filter((x) => x !== q.id);
    for (const e of s.ledger) {
      if (!e.voided && e.questionId === q.id) {
        e.voided = true;
        e.voidedAt = now;
      }
    }
  }
  const secs = secondsFor(quiz, q);
  s.quiz.index = index;
  s.quiz.phase = "open";
  s.quiz.openedAt = now;
  // A question's clip plays first; the clock allows for it. A "What happens next?" clip
  // is played by the quiz screen itself, up to its pause point, so only that much is allowed for.
  if (s.video?.activityId === quiz.id) s.video = null;
  const clip = q.videoId ? s.videos.find((v) => v.id === q.videoId) : undefined;
  const paused = clip && q.videoPause ? q.videoPause * 1000 + 1500 : null;
  if (clip && paused === null) playClip(s, clip.id, quiz.id, now);
  s.quiz.endsAt = secs > 0 ? now + (paused ?? clip?.durationMs ?? 0) + secs * 1000 : null;
  s.quiz.pausedMs = null;
}

function closeQuestion(s: ServerState, now: number): void {
  rehearsalAnswers(s, now);
  s.quiz.phase = "closed";
  s.quiz.endsAt = null;
  s.quiz.pausedMs = null;
}

// ---------------------------------------------------------------------------
// Rehearsal: test guests answer too, so the scoring can be tried out. When a
// question closes, every answerer made up only of test guests (a team of test
// guests, or a test guest on their own) answers, right about half the time.
// Real players are never answered for.

const coin = () => randomInt(2) === 0;

/** A made-up answer for a test team or guest, in the same form a phone would send. */
function testValue(s: ServerState, q: Question): string | null {
  switch (q.type) {
    case "choice":
    case "truefalse":
      return String(coin() ? q.correctIndex : randomInt(Math.max(1, q.options.length)));
    case "number": {
      const n = q.numberAnswer ?? 50;
      return String(coin() ? n : Math.round(n * (0.5 + randomInt(1001) / 1000)));
    }
    case "text":
      return coin() && q.accepted[0] ? q.accepted[0] : "No idea";
    case "poll": {
      const options = choicesFor(s, q);
      return options.length ? pick(options).key : null;
    }
    case "whowrote": {
      const writer = factFor(s, q);
      const options = choicesFor(s, q);
      if (writer && coin()) return writer.playerId;
      return options.length ? pick(options).key : null;
    }
    case "facemash": {
      const want = q.pickNames ?? [];
      const names = mashNames(s);
      const guests = want.filter(() => coin());
      for (const n of shuffle(names)) if (guests.length < want.length && !guests.includes(n)) guests.push(n);
      const celebrity = q.accepted.length ? (coin() ? q.accepted[0] : "No idea") : "";
      return JSON.stringify({ guests: guests.length || celebrity ? guests : names.slice(0, 1), celebrity });
    }
    case "match": {
      const run = s.quiz.matches?.[q.id];
      if (!run) return null;
      const names = matchNames(s, run, q).map((n) => n.key);
      const used = new Set<string>();
      const picks = run.items.map((item) => {
        const right = coin() && !used.has(item.playerId) ? item.playerId : shuffle(names).find((n) => !used.has(n)) ?? item.playerId;
        used.add(right);
        return right;
      });
      return JSON.stringify(picks);
    }
    default:
      return null;
  }
}

function testAnswers(s: ServerState, quiz: Activity & { questions: Question[] }, q: Question, now: number): void {
  const byQuestion = ((s.quiz.answers[quiz.id] ??= {})[q.id] ??= {});
  const allTest = (teamId: string) => {
    const members = s.players.filter((p) => p.teamId === teamId);
    return members.length > 0 && members.every((p) => p.isTest);
  };
  const answerers: { id: string; teamId: string; by: string }[] = [];
  if (q.type === "match") {
    const run = s.quiz.matches?.[q.id];
    const team = run && s.teams.find((t) => t.id === run.teamId);
    if (team && allTest(team.id)) answerers.push({ id: team.id, teamId: team.id, by: team.memberIds[0] });
  } else if (answerKind(quiz, q) === "team") {
    for (const t of s.teams) if (allTest(t.id) && t.memberIds.length) answerers.push({ id: t.id, teamId: t.id, by: pick(t.memberIds) });
  } else {
    for (const p of s.players) if (p.isTest && p.teamId && s.teams.some((t) => t.id === p.teamId)) answerers.push({ id: p.id, teamId: p.teamId, by: p.id });
  }
  const opened = s.quiz.openedAt ?? now;
  for (const a of answerers) {
    if (byQuestion[a.id]) continue;
    const value = testValue(s, q);
    if (value === null) continue;
    // A time somewhere during the question, for the speed bonus.
    byQuestion[a.id] = { value, by: a.by, at: opened + randomInt(Math.max(1, now - opened)) };
  }
}

/** Rehearsal only: test teams and guests answer the question that's closing. */
function rehearsalAnswers(s: ServerState, now: number): void {
  if (!s.rehearsal || s.quiz.phase !== "open" || !s.quiz.activityId) return;
  if (s.stage.screen === "poll") return testVotes(s, now);
  const quiz = s.activities.find((a) => a.id === s.quiz.activityId);
  if (!quiz || quiz.format !== "quiz") return;
  const q = quiz.questions?.[s.quiz.index];
  if (q) testAnswers(s, quiz as Activity & { questions: Question[] }, q, now);
}

/** Called by the Durable Object alarm. Closes the question when time runs out. */
export function quizAlarm(s: ServerState, now: number): boolean {
  if (s.quiz.phase === "open" && s.quiz.endsAt !== null && now >= s.quiz.endsAt - 250) {
    closeQuestion(s, now);
    return true;
  }
  return false;
}

/**
 * Two control rooms: a tap meant for one question mustn't act on the next.
 * The control room sends the question index it was looking at.
 */
function sameStep(s: ServerState, p: Payload): void {
  if (p.at !== undefined && p.at !== s.quiz.index) {
    throw new UserError("The quiz has already moved on, probably from the other control room. Check the TV.");
  }
}

export const quizHost: Record<string, Handler> = {
  /** The names teams pick from in face mash questions. */
  "quiz.mashNames": (s, _a, p) => {
    const names = (Array.isArray(p.names) ? p.names : [])
      .map((n) => (typeof n === "string" ? n.trim().replace(/\s+/g, " ") : ""))
      .filter(Boolean);
    const seen = new Set<string>();
    const unique = names.filter((n) => !seen.has(nameKey(n)) && !!seen.add(nameKey(n)));
    if (unique.length < 2) throw new UserError("Give at least two names.");
    if (unique.length > MAX_MASH_NAMES) throw new UserError(`Give at most ${MAX_MASH_NAMES} names.`);
    if (unique.some((n) => n.length > MASH_NAME_MAX)) throw new UserError(`Names must be ${MASH_NAME_MAX} characters or fewer.`);
    s.mashNames = unique;
    return { audit: ["quiz.mashNames", `Face mash names: ${unique.join(", ")}`] };
  },

  "quiz.question.save": (s, _a, p, now) => {
    const quiz = findQuiz(s, p.activityId);
    const fields = questionFields((p.question ?? {}) as Payload, s);
    checkOddsLink(s, quiz, { id: typeof p.questionId === "string" ? p.questionId : "", ...fields });
    // Who's who? shows the guests' own photos, never a picture of its own.
    const imageId = fields.type !== "match" && typeof (p.question as Payload)?.imageId === "string" ? ((p.question as Payload).imageId as string) : null;
    if (p.questionId) {
      const q = quiz.questions.find((x) => x.id === p.questionId);
      if (!q) throw new UserError("That question no longer exists.");
      if (!!q.solo !== fields.solo && Object.keys(answersFor(s, quiz.id, q.id)).length)
        throw new UserError("Answers are already in for this question, so it can't switch between team and individual answers.");
      const oldImages = questionImages(q);
      Object.assign(q, fields, { imageId });
      if (s.quiz.revealed.includes(q.id)) grade(s, quiz, q, now);
      const kept = new Set(questionImages(q));
      const gone = oldImages.filter((x) => !kept.has(x));
      return {
        data: { questionId: q.id },
        audit: ["quiz.question.edit", `${quiz.name}: edited Q${quiz.questions.indexOf(q) + 1}`],
        deleteImages: gone.length ? gone : undefined,
      };
    }
    if (quiz.questions.length >= MAX_QUESTIONS) throw new UserError(`A quiz can have up to ${MAX_QUESTIONS} questions.`);
    const q: Question = { id: newId(s, "q"), imageId, ...fields };
    quiz.questions.push(q);
    return { data: { questionId: q.id }, audit: ["quiz.question.add", `${quiz.name}: added Q${quiz.questions.length}`] };
  },

  "quiz.question.delete": (s, _a, p) => {
    const quiz = findQuiz(s, p.activityId);
    const q = quiz.questions.find((x) => x.id === p.questionId);
    if (!q) throw new UserError("That question no longer exists.");
    if (s.quiz.activityId === quiz.id && quiz.questions[s.quiz.index]?.id === q.id && s.quiz.phase !== "revealed") {
      throw new UserError("That question is on the TV right now.");
    }
    if (s.ledger.some((e) => !e.voided && e.questionId === q.id)) {
      throw new UserError("Points have been awarded for this question. Replay it or void its points first.");
    }
    const i = quiz.questions.indexOf(q);
    quiz.questions.splice(i, 1);
    if (s.quiz.activityId === quiz.id && s.quiz.index >= i && s.quiz.index > -1) s.quiz.index--;
    const images = questionImages(q);
    return { audit: ["quiz.question.delete", `${quiz.name}: removed Q${i + 1}`], deleteImages: images.length ? images : undefined };
  },

  "quiz.question.move": (s, _a, p) => {
    const quiz = findQuiz(s, p.activityId);
    if (s.quiz.activityId === quiz.id && s.stage.screen === "quiz") throw new UserError("Questions can't be reordered while this quiz is on the TV.");
    const i = quiz.questions.findIndex((x) => x.id === p.questionId);
    if (i < 0) throw new UserError("That question no longer exists.");
    const j = i + (p.direction === "up" ? -1 : 1);
    if (j < 0 || j >= quiz.questions.length) return { noChange: true };
    [quiz.questions[i], quiz.questions[j]] = [quiz.questions[j], quiz.questions[i]];
    return {};
  },

  /** Moves a question to the end of another quiz round, with its pictures, clips and settings. */
  "quiz.question.transfer": (s, _a, p) => {
    const from = findQuiz(s, p.activityId);
    const to = findQuiz(s, p.toActivityId);
    if (to.id === from.id) return { noChange: true };
    const i = from.questions.findIndex((x) => x.id === p.questionId);
    if (i < 0) throw new UserError("That question no longer exists.");
    const q = from.questions[i];
    for (const a of [from, to]) {
      if (s.quiz.activityId === a.id && s.stage.screen === "quiz") throw new UserError(`${a.name} is on the TV. Move questions in or out of it before or after it's played.`);
    }
    if (s.ledger.some((e) => !e.voided && e.questionId === q.id) || Object.keys(s.quiz.answers[from.id]?.[q.id] ?? {}).length) {
      throw new UserError("This question has already been played. Replay it or void its points before moving it.");
    }
    if (to.questions.length >= MAX_QUESTIONS) throw new UserError(`${to.name} already has ${MAX_QUESTIONS} questions, the most a quiz can have.`);
    from.questions.splice(i, 1);
    if (s.quiz.activityId === from.id && s.quiz.index >= i && s.quiz.index > -1) s.quiz.index--;
    // Its odds link only comes too if it still fits (a later game, one per round).
    let dropped = "";
    if (q.oddsFor) {
      try {
        checkOddsLink(s, to, { ...q, id: q.id });
      } catch {
        q.oddsFor = null;
        q.oddsTiers = null;
        dropped = " (it no longer sets any odds)";
      }
    }
    to.questions.push(q);
    s.quiz.revealed = s.quiz.revealed.filter((id) => id !== q.id);
    if (s.quiz.matches) delete s.quiz.matches[q.id];
    return { audit: ["quiz.question.transfer", `Moved "${q.prompt.slice(0, 60)}" from ${from.name} to ${to.name} (now Q${to.questions.length})${dropped}`] };
  },

  "quiz.import": (s, _a, p) => {
    const quiz = findQuiz(s, p.activityId);
    if (typeof p.text !== "string" || !p.text.trim()) throw new UserError("Paste some questions first.");
    if (p.text.length > 200_000) throw new UserError("That's too much to import at once.");
    const { questions, errors } = parseImport(p.text);
    if (errors.length) throw new UserError(`Nothing was imported. Fix these and try again:\n${errors.slice(0, 8).join("\n")}${errors.length > 8 ? `\n…and ${errors.length - 8} more` : ""}`);
    if (!questions.length) throw new UserError("No questions found. Check the columns and try again.");
    if (quiz.questions.length + questions.length > MAX_QUESTIONS) throw new UserError(`A quiz can have up to ${MAX_QUESTIONS} questions.`);
    for (const q of questions) quiz.questions.push({ id: newId(s, "q"), imageId: null, ...q });
    return { data: { added: questions.length }, audit: ["quiz.import", `${quiz.name}: imported ${questions.length} questions`] };
  },

  /** Puts a quiz on the TV, ready for its first unplayed question. */
  "quiz.start": (s, _a, p, now) => {
    requireComplete(s);
    const quiz = findQuiz(s, p.activityId);
    if (!quiz.questions.length) throw new UserError(`${quiz.name} has no questions yet.`);
    // Coming back to the quiz already in progress carries on where it was.
    if (s.quiz.activityId !== quiz.id) {
      s.quiz.activityId = quiz.id;
      const firstUnplayed = quiz.questions.findIndex((q) => !s.quiz.revealed.includes(q.id));
      if (firstUnplayed === 0) {
        s.quiz.index = -1;
        s.quiz.phase = "intro";
      } else {
        s.quiz.index = (firstUnplayed === -1 ? quiz.questions.length : firstUnplayed) - 1;
        s.quiz.phase = "revealed";
      }
      s.quiz.endsAt = null;
      s.quiz.pausedMs = null;
    }
    const wasOn = s.stage.screen === "quiz" && s.stage.activityId === quiz.id;
    s.stage = { screen: "quiz", activityId: quiz.id, timer: null };
    if (!wasOn) startActivityVideo(s, quiz.id, now);
    return { audit: ["quiz.start", `${quiz.name} on the TV`] };
  },

  /** Opens the next question (or a chosen one). */
  "quiz.open": (s, _a, p, now) => {
    const quiz = currentQuiz(s);
    if (s.quiz.phase === "open") throw new UserError("Close the current question first.");
    if (p.index === undefined) sameStep(s, p);
    // Moving on after going back to an earlier question: carry on from the first one not played yet.
    let index = p.index === undefined ? s.quiz.index + 1 : int(p, "index", { min: 0, max: quiz.questions.length - 1, label: "the question" });
    if (p.index === undefined) while (index < quiz.questions.length && s.quiz.revealed.includes(quiz.questions[index].id)) index++;
    const cur = quiz.questions[s.quiz.index];
    const pickedTeam = typeof p.matchTeamId === "string" && p.matchTeamId ? p.matchTeamId : null;
    // Who's who?: a closed turn goes straight to the next team, answers unrevealed.
    if (p.index === undefined && cur && holdsReveal(cur) && s.quiz.phase === "closed") {
      const next = nextMatchTeam(s, cur);
      if (next) {
        startTurn(s, quiz, cur, pickedTeam ?? next, now);
        const team = findTeam(s, s.quiz.matches![cur.id].teamId);
        return { audit: ["quiz.open", `${quiz.name}: Q${s.quiz.index + 1}, ${teamDisplayName(team)}'s turn (answers held until every team has played)`] };
      }
    }
    if (p.index === undefined && s.quiz.phase !== "revealed" && s.quiz.phase !== "intro") {
      throw new UserError("Reveal the answer before moving on.");
    }
    // "Who's who?": every team takes a turn before the quiz moves on.
    if (p.index === undefined && cur?.type === "match" && s.quiz.phase === "revealed") {
      // Who's who?: show the next team's answers before anything else.
      const run = s.quiz.matches?.[cur.id];
      const toShow = nextRevealTeam(run);
      if (run && toShow) {
        showTurn(run, toShow);
        const team = findTeam(s, toShow);
        return { audit: ["quiz.open", `${quiz.name}: Q${s.quiz.index + 1}, ${teamDisplayName(team)}'s answers revealed`] };
      }
      const next = nextMatchTeam(s, cur);
      if (next) {
        startTurn(s, quiz, cur, pickedTeam ?? next, now);
        const team = findTeam(s, s.quiz.matches![cur.id].teamId);
        return { audit: ["quiz.open", `${quiz.name}: Q${s.quiz.index + 1}, ${teamDisplayName(team)}'s turn`] };
      }
    }
    if (index >= quiz.questions.length) throw new UserError("That was the last question. Show the round results.");
    openQuestion(s, quiz, index, now, p.matchTeamId);
    return { audit: ["quiz.open", `${quiz.name}: Q${index + 1} open`] };
  },

  /**
   * Goes back to a question that's already been played: its answer is back on
   * the TV and its answers are in the control room, to re-mark or reopen. The
   * next press carries on from the first question not played yet.
   */
  "quiz.revisit": (s, _a, p) => {
    const quiz = currentQuiz(s);
    if (s.quiz.phase === "open") throw new UserError("Close the current question first.");
    const index = int(p, "index", { min: 0, max: quiz.questions.length - 1, label: "the question" });
    const q = quiz.questions[index];
    if (!s.quiz.revealed.includes(q.id)) throw new UserError("That question hasn't been played yet. Use Play now.");
    if (q.type === "match") throw new UserError("A Who's who? question can't be gone back to. Its points can be changed under Scoring.");
    if (q.type === "section") throw new UserError("That's a section title card, with nothing to look at again.");
    if (index === s.quiz.index && s.quiz.phase === "revealed") return { noChange: true };
    if (s.video?.activityId === quiz.id) s.video = null;
    s.quiz.index = index;
    s.quiz.phase = "revealed";
    s.quiz.endsAt = null;
    s.quiz.pausedMs = null;
    return { audit: ["quiz.revisit", `${quiz.name}: back to Q${index + 1}`] };
  },

  /** "Who's who?": gives the open question to a different team, with a fresh pick of guests. Only before anyone answers. */
  "quiz.matchTeam": (s, _a, p) => {
    const { quiz, q } = currentQuestion(s);
    sameStep(s, p);
    if (q.type !== "match") throw new UserError("This question isn't a Who's who?.");
    if (s.quiz.phase !== "open") throw new UserError("Change the team while the question is open.");
    const run = s.quiz.matches?.[q.id];
    if (run && answersFor(s, quiz.id, q.id)[run.teamId]) throw new UserError("That team has already answered, so it can't change now.");
    const team = findTeam(s, p.teamId);
    if (team.id !== run?.teamId && run?.turns?.[team.id]) throw new UserError(`${teamDisplayName(team)} has already had a turn on this one.`);
    setupMatch(s, quiz, q, team.id, true);
    return { audit: ["quiz.matchTeam", `${quiz.name}: Q${s.quiz.index + 1} is now for ${teamDisplayName(team)}`] };
  },

  "quiz.close": (s, _a, p, now) => {
    const { quiz } = currentQuestion(s);
    sameStep(s, p);
    if (s.quiz.phase !== "open") throw new UserError("That question isn't open.");
    closeQuestion(s, now);
    return { audit: ["quiz.close", `${quiz.name}: Q${s.quiz.index + 1} closed`] };
  },

  /** Gives more time after closing. */
  /** Freezes the clock on the open question (quiz or poll). Answers still come in; nothing closes until it's resumed. */
  "timer.pause": (s, _a, _p, now) => {
    if (s.quiz.phase !== "open" || (s.stage.screen !== "quiz" && s.stage.screen !== "poll")) throw new UserError("There's no question open.");
    if (s.quiz.pausedMs != null) return { noChange: true };
    if (s.quiz.endsAt === null) throw new UserError("This question has no timer.");
    s.quiz.pausedMs = Math.max(1000, s.quiz.endsAt - now);
    s.quiz.endsAt = null;
    return { audit: ["timer.pause", `Timer paused with ${Math.ceil(s.quiz.pausedMs / 1000)}s left`] };
  },

  /** Starts the paused clock again from where it stopped. */
  "timer.resume": (s, _a, _p, now) => {
    if (s.quiz.pausedMs == null) return { noChange: true };
    if (s.quiz.phase !== "open") throw new UserError("There's no question open.");
    s.quiz.endsAt = now + s.quiz.pausedMs;
    s.quiz.pausedMs = null;
    return { audit: ["timer.resume", "Timer running again"] };
  },

  "quiz.reopen": (s, _a, p, now) => {
    const { quiz, q } = currentQuestion(s);
    sameStep(s, p);
    if (s.quiz.phase === "revealed") {
      // Someone missed it: take the reveal back (and its points), and open it again. Revealing again re-scores it.
      if (q.type === "section") throw new UserError("A section divider has no answers to reopen.");
      if (q.type === "match") throw new UserError("A Who's who? question can't be reopened once it's revealed.");
      for (const e of s.ledger) {
        if (!e.voided && e.questionId === q.id) {
          e.voided = true;
          e.voidedAt = now;
        }
      }
      s.quiz.revealed = s.quiz.revealed.filter((id) => id !== q.id);
    } else if (s.quiz.phase !== "closed") {
      throw new UserError("Only a closed question can be reopened.");
    }
    const extra = p.seconds === undefined ? 15 : int(p, "seconds", { min: 5, max: MAX_SECONDS, label: "the extra time" });
    s.quiz.phase = "open";
    s.quiz.endsAt = now + extra * 1000;
    s.quiz.pausedMs = null;
    return { audit: ["quiz.reopen", `${quiz.name}: Q${s.quiz.index + 1} reopened`] };
  },

  "quiz.reveal": (s, _a, p, now) => {
    const { quiz, q } = currentQuestion(s);
    sameStep(s, p);
    if (s.quiz.phase === "open") closeQuestion(s, now);
    if (s.quiz.phase !== "closed") throw new UserError("That answer is already revealed.");
    s.quiz.phase = "revealed";
    if (!s.quiz.revealed.includes(q.id)) s.quiz.revealed.push(q.id);
    if (q.videoId && s.video?.videoId === q.videoId) s.video = null;
    // Who's who?: every team has played, so the TV shows the answers team by team, from the first.
    const run = holdsReveal(q) ? s.quiz.matches?.[q.id] : undefined;
    if (run) {
      run.revealed ??= [];
      const first = nextRevealTeam(run);
      if (first) showTurn(run, first);
    }
    grade(s, quiz, q, now);
    return { audit: ["quiz.reveal", `${quiz.name}: Q${s.quiz.index + 1} answer revealed`] };
  },

  /** Marks an answer right or wrong by hand (null = back to automatic). */
  "quiz.mark": (s, _a, p, now) => {
    const { quiz, q } = currentQuestion(s);
    if (typeof p.answererId !== "string") throw new UserError("Choose an answer to mark.");
    if (!(p.answererId in answersFor(s, quiz.id, q.id))) throw new UserError("That answer no longer exists.");
    const overrides = (s.quiz.overrides[q.id] ??= {});
    if (p.correct === null) delete overrides[p.answererId];
    else overrides[p.answererId] = p.correct === true;
    if (s.quiz.phase === "revealed") grade(s, quiz, q, now);
    return { audit: ["quiz.mark", `${quiz.name}: Q${s.quiz.index + 1} marked by hand`] };
  },
};

export const quizPlayer: Record<string, Handler> = {
  "quiz.answer": (s, actor: Actor, p, now) => {
    if (!actor.playerId) throw new UserError("Join the event first.");
    const me = findPlayer(s, actor.playerId);
    const { quiz, q } = currentQuestion(s);
    if (s.quiz.phase !== "open" || (s.quiz.endsAt !== null && now > s.quiz.endsAt + GRACE_MS)) {
      throw new UserError("Time's up for this question.");
    }
    if (p.questionId !== q.id) throw new UserError("That question has closed.");
    if (!me.teamId) throw new UserError("You're not on a team yet.");
    findTeam(s, me.teamId);
    let value: string;
    if (q.type === "match") {
      const run = s.quiz.matches?.[q.id];
      if (!run) throw new UserError("That question has closed.");
      if (me.teamId !== run.teamId) throw new UserError(`This one's for ${teamDisplayName(findTeam(s, run.teamId))}. Watch the TV!`);
      const allowed = new Set(matchNames(s, run, q).map((c) => c.key));
      const raw = Array.isArray(p.value) ? p.value : [];
      if (raw.length !== run.items.length) throw new UserError("Pick a name for each one.");
      const picks = raw.map((x) => (typeof x === "string" ? x : ""));
      if (picks.some((x) => x && !allowed.has(x))) throw new UserError("Pick names from the list.");
      const named = picks.filter(Boolean);
      if (named.length !== run.items.length) throw new UserError("Pick a name for each one before locking in.");
      if (new Set(named).size !== named.length) throw new UserError("Each name can only be used once.");
      value = JSON.stringify(picks);
    } else if (q.type === "facemash") {
      const v = (p.value ?? {}) as Partial<MashAnswer>;
      const allowed = new Map(mashNames(s).map((n) => [nameKey(n), n]));
      const raw = Array.isArray(v.guests) ? v.guests : [];
      if (raw.some((g) => typeof g !== "string" || !allowed.has(nameKey(g)))) throw new UserError("Pick names from the list.");
      const guests = [...new Set(raw.map((g) => allowed.get(nameKey(g as string))!))];
      if (guests.length > (q.pickNames?.length ?? 0)) throw new UserError(`Pick up to ${q.pickNames?.length ?? 0} names.`);
      const celebrity = q.accepted.length ? cleanLine(v.celebrity, ANSWER_MAX, "The celebrity") : "";
      if (!guests.length && !celebrity) throw new UserError("Pick a guest or name the celebrity first.");
      value = JSON.stringify({ guests, celebrity });
    } else if (q.type === "poll" || q.type === "whowrote") {
      if (typeof p.value !== "string" || !choicesFor(s, q).some((c) => c.key === p.value)) throw new UserError("Choose one of the options.");
      value = p.value;
    } else if (q.type === "choice" || q.type === "truefalse") {
      value = String(int(p, "value", { min: 0, max: q.options.length - 1, label: "your answer" }));
    } else if (q.type === "number") {
      const n = parseNumber(p.value);
      if (n === null) throw new UserError("Enter a number.");
      value = String(n);
    } else {
      value = cleanLine(p.value, ANSWER_MAX, "Your answer", true);
    }
    const answererId = answerKind(quiz, q) === "team" ? me.teamId : me.id;
    const byQuestion = ((s.quiz.answers[quiz.id] ??= {})[q.id] ??= {});
    const prev = byQuestion[answererId];
    // The time of the first answer counts for the speed bonus, unless it changes.
    byQuestion[answererId] = { value, by: me.id, at: prev && prev.value === value ? prev.at : now };
    // Who's who?: locking in is final and ends the team's turn.
    if (q.type === "match") {
      closeQuestion(s, now);
      return { audit: ["quiz.answer", `${quiz.name}: Q${s.quiz.index + 1}, ${teamDisplayName(findTeam(s, me.teamId))} locked in their answers`] };
    }
    return {};
  },
};

// ---------------------------------------------------------------------------
// Views

export function quizView(s: ServerState, revealAnswers: boolean): QuizView | null {
  if (s.stage.screen !== "quiz" || !s.quiz.activityId) return null;
  const quiz = s.activities.find((a) => a.id === s.quiz.activityId);
  if (!quiz || quiz.format !== "quiz") return null;
  const questions = quiz.questions ?? [];
  const q = questions[s.quiz.index];
  const live = s.quiz.phase !== "intro" && q;
  const answers = live ? answersFor(s, quiz.id, q.id) : {};
  const revealed = live && s.quiz.phase === "revealed" && revealAnswers;
  const voting = live && VOTE_TYPES.includes(q.type);
  const choices = voting ? choicesFor(s, q) : null;
  const label = (key: string) => choices?.find((c) => c.key === key)?.label ?? "";
  let reveal: QuizView["reveal"] = null;
  if (revealed) {
    const marked = markAnswers(s, quiz, q);
    const ctx = markContext(s, q, answers);
    const fastest = quiz.speedBonus && !["number", "poll", "whowrote", "facemash", "match"].includes(q.type) ? marked.find((m) => m.correct) : undefined;
    // Who's who?: only the teams whose answers the TV has shown so far.
    const shownRun = holdsReveal(q) ? s.quiz.matches?.[q.id] : undefined;
    const results: QuizResult[] = marked.filter((m) => !shownRun?.revealed || shownRun.revealed.includes(m.answererId)).map((m) => ({
      answererId: m.answererId,
      correct: m.correct,
      value:
        q.type === "match"
          ? m.detail
          : q.type === "number"
          ? formatNumber(Number(m.value))
          : q.type === "text"
            ? m.value
            : q.type === "facemash"
              ? m.detail
              : voting
                ? label(m.value)
                : null,
      points: q.type === "facemash" || q.type === "match" || q.type === "number" ? m.points : m.correct ? pointsFor(quiz, q) + (fastest === m ? quiz.speedBonus! : 0) : 0,
      fastest: fastest === m,
      ...(q.type === "facemash" ? { right: m.right, total: m.total } : {}),
    }));
    const answer =
      q.type === "poll"
        ? ctx.winners.length
          ? ctx.winners.map(label).join(" & ")
          : "No votes"
        : q.type === "whowrote"
          ? (s.players.find((p) => p.id === ctx.writerId)?.name ?? "A guest")
          : q.type === "facemash"
            ? [...(q.pickNames ?? []), ...(q.accepted[0] ? [q.accepted[0]] : [])].join(" + ")
            : q.type === "match"
              ? (s.quiz.matches?.[q.id]?.items ?? []).map((i) => s.players.find((p) => p.id === i.playerId)?.name ?? "?").join(", ")
              : answerText(q);
    reveal = {
      answer,
      correctIndex: q.type === "choice" || q.type === "truefalse" ? q.correctIndex : null,
      results,
      counts: voting ? ctx.counts : null,
      winners: ctx.winners,
      writerId: q.type === "whowrote" ? ctx.writerId : null,
      pickNames: q.type === "facemash" ? [...(q.pickNames ?? [])] : [],
      originals: q.type === "facemash" ? (q.originals ?? []).map((o) => ({ ...o })) : [],
      answerImageId: q.type === "facemash" ? (q.answerImageId ?? null) : null,
      match: q.type === "match" ? (s.quiz.matches?.[q.id]?.items ?? []).map((i) => i.playerId) : null,
      matchPicks:
        q.type === "match" && s.quiz.matches?.[q.id]
          ? (() => {
              const run = s.quiz.matches![q.id];
              const given = answers[run.teamId] ? parseMatch(answers[run.teamId].value) : [];
              return run.items.map((_, i) => given[i] ?? "");
            })()
          : null,
      odds: q.oddsOpen && q.oddsFor ? oddsBoard(s, q.oddsFor) : null,
    };
  }
  return {
    activityId: quiz.id,
    kind: live ? answerKind(quiz, q) : quiz.kind,
    phase: s.quiz.phase,
    index: s.quiz.index,
    // Sections aren't questions: "Question 3 of 10" counts only the questions.
    total: questions.filter((x) => x.type !== "section").length,
    endsAt: s.quiz.phase === "open" ? s.quiz.endsAt : null,
    pausedMs: s.quiz.phase === "open" ? (s.quiz.pausedMs ?? null) : null,
    question: live
      ? {
          id: q.id,
          number: questions.slice(0, s.quiz.index + 1).filter((x) => x.type !== "section").length,
          subtitle: q.type === "section" ? (q.subtitle ?? "") : null,
          type: q.type,
          prompt: q.type === "whowrote" ? (factFor(s, q)?.text ?? "") : q.prompt,
          options: q.options,
          choices,
          optionsKind: q.type === "poll" ? (q.optionsKind ?? "custom") : q.type === "whowrote" ? "players" : null,
          mash: q.type === "facemash" ? { guests: q.pickNames?.length ?? 0, names: [...mashNames(s)], celebrity: q.accepted.length > 0 } : null,
          imageId: q.type === "match" ? null : q.imageId,
          clips: q.type === "choice" && q.optionClips?.some(Boolean) ? { ids: [...q.optionClips], pauseAt: q.clipPause ?? null } : null,
          pausedClip: q.videoId && q.videoPause && s.videos.some((v) => v.id === q.videoId) ? { id: q.videoId, pauseAt: q.videoPause } : null,
          points: pointsFor(quiz, q),
          bonus: q.type === "match" || q.type === "facemash" ? (q.bonus ?? null) : null,
          odds:
            q.oddsOpen && q.oddsFor
              ? (() => {
                  const g = s.activities.find((a) => a.id === q.oddsFor);
                  return g ? { gameId: g.id, gameName: g.name, gameImageId: g.imageId ?? null, tiers: (q.oddsTiers?.length ? q.oddsTiers : DEFAULT_ODDS_TIERS).map((x) => ({ ...x })) } : null;
                })()
              : null,
          solo: answerKind(quiz, q) === "individual" && quiz.kind === "team",
          match: (() => {
            const run = q.type === "match" ? s.quiz.matches?.[q.id] : undefined;
            if (!run) return null;
            const source = q.matchSource ?? "baby";
            const played = turnOrder(run);
            return {
              teamId: run.teamId,
              source,
              items: run.items.map((i) => matchItemView(s, source, i)),
              names: matchNames(s, run, q),
              turn: played.indexOf(run.teamId) + 1 || played.length,
              turns: Math.max(played.length, s.teams.length),
              nextTeamId: nextMatchTeam(s, q),
              playedTeamIds: played,
              held: holdsReveal(q),
              nextRevealTeamId: s.quiz.phase === "revealed" ? nextRevealTeam(run) : null,
            };
          })(),
        }
      : null,
    answeredIds: Object.keys(answers),
    reveal,
  };
}

export function questionView(q: Question): QuestionView {
  return {
    ...q,
    options: q.options.slice(),
    accepted: q.accepted.slice(),
    videoId: q.videoId ?? null,
    videoPause: q.videoPause ?? null,
    subtitle: q.subtitle ?? "",
    optionClips: [...(q.optionClips ?? [])],
    clipPause: q.clipPause ?? null,
    optionsKind: q.optionsKind ?? "custom",
    factId: q.factId ?? null,
    pickNames: [...(q.pickNames ?? [])],
    bonus: q.bonus ?? null,
    answerImageId: q.answerImageId ?? null,
    originals: (q.originals ?? []).map((o) => ({ ...o })),
    solo: q.type === "poll" || (!!q.solo && SOLO_TYPES.includes(q.type)),
    matchSource: q.matchSource ?? "baby",
    matchCount: q.matchCount ?? 4,
    oddsFor: q.oddsFor ?? null,
    oddsTiers: q.oddsTiers ? q.oddsTiers.map((t) => ({ ...t })) : null,
    oddsOpen: !!q.oddsOpen && !!q.oddsFor,
  };
}

/** Whether this guest wrote the fact in the "Who wrote this?" question that's open. */
export function isMyFactInQuiz(s: ServerState, playerId: string | null): boolean {
  if (!playerId || s.stage.screen !== "quiz" || !s.quiz.activityId || s.quiz.phase === "intro") return false;
  const quiz = s.activities.find((a) => a.id === s.quiz.activityId);
  const q = quiz?.questions?.[s.quiz.index];
  return !!(q && factFor(s, q)?.playerId === playerId);
}

/** The answer a guest's phone should show for the open question. */
export function myQuizAnswer(s: ServerState, playerId: string | null) {
  if (!playerId || s.stage.screen !== "quiz" || !s.quiz.activityId || s.quiz.phase === "intro") return null;
  const quiz = s.activities.find((a) => a.id === s.quiz.activityId);
  const q = quiz?.questions?.[s.quiz.index];
  const me = s.players.find((p) => p.id === playerId);
  if (!quiz || !q || !me) return null;
  const answererId = answerKind(quiz, q) === "team" ? me.teamId : me.id;
  const a = answererId ? answersFor(s, quiz.id, q.id)[answererId] : undefined;
  return a ? { value: a.value, byPlayerId: a.by } : null;
}

export function hostQuizAnswers(s: ServerState): HostQuizAnswer[] {
  if (!s.quiz.activityId || s.quiz.phase === "intro") return [];
  const quiz = s.activities.find((a) => a.id === s.quiz.activityId);
  const q = quiz?.questions?.[s.quiz.index];
  return quiz && q ? markAnswers(s, quiz, q) : [];
}

/** Images used by a quiz, so they can be deleted with it. */
export function quizImages(a: Activity): string[] {
  return (a.questions ?? []).flatMap(questionImages);
}

/** Every uploaded photo a question uses. */
function questionImages(q: Question): string[] {
  return [q.imageId, q.answerImageId ?? null, ...(q.originals ?? []).map((o) => o.imageId)].filter((x): x is string => !!x);
}
