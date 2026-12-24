// All game rules live here as plain functions over ServerState, so they can be
// tested without a Worker. The Durable Object (room.ts) calls runAction().

import {
  AVATARS,
  EXTRA_BADGES,
  FINAL_REVEAL_MS,
  NAME_MAX,
  NAMING_MS,
  TEAM_NAME_MAX,
  TEAM_SIZE_MAX,
  TEAM_SIZE_MIN,
  teamShape,
  teamSizesFor,
  SPIN_MS,
  TEAM_BADGES,
  TEAM_COLOURS,
} from "../shared/types";
import {
  findPlayer,
  findTeam,
  requireComplete,
  str,
  UserError,
  type ActionResult,
  type Actor,
  type Handler,
  type Payload,
} from "./common";
import { pick, randomDigits, randomToken, shuffle } from "./random";
import { guestsHost, guestsPlayer } from "./guests";
import { houseHost, syncHouseRounds } from "./house";
import { syncOdds } from "./odds";
import { runSheetHost } from "./runsheet";
import { settingsHost } from "./settings";
import { oddsVoteAlarm, oddsVoteHost, oddsVoteNextAlarm, oddsVotePlayer } from "./odds";
import { pollsHost, pollsPlayer } from "./polls";
import { autoAssignMissions, clearMissionAssignments, missionsHost, missionsPlayer, tidyMissions } from "./missions";
import { quizAlarm, quizHost, quizPlayer } from "./quiz";
import { scoringHost } from "./scoring";
import { showHost, videoAlarm, videoEndsAt } from "./show";
import { settingsOf, fillTestSurvey, freshDraw, freshQuiz, freshStage, newId, playsInRehearsal, type RevealEvent, type ServerPlayer, type ServerState, type ServerTeam } from "./state";

export { UserError, findPlayer, findTeam };
export type { Actor, ActionResult };

const REJOIN_MS = 10 * 60_000;
const ALL_BADGES: readonly string[] = [...TEAM_BADGES, ...EXTRA_BADGES];

// ---------------------------------------------------------------------------
// Payload helpers

function cleanName(raw: unknown): string {
  if (typeof raw !== "string") throw new UserError("Enter a name.");
  const t = raw.trim().replace(/\s+/g, " ");
  if (!t) throw new UserError("Enter a name.");
  if (t.length > NAME_MAX) throw new UserError(`Names must be ${NAME_MAX} characters or fewer.`);
  return t;
}

function avatar(raw: unknown): string {
  if (typeof raw === "string" && (AVATARS as readonly string[]).includes(raw)) return raw;
  throw new UserError("Choose an avatar.");
}

// ---------------------------------------------------------------------------
// Lookups

/** A guest who has already joined opens the link somewhere new: same key, so their other phone keeps working too. */
function backIn(pl: ServerPlayer): ActionResult {
  if (!pl.token) pl.token = randomToken();
  return { welcome: { token: pl.token, playerId: pl.id }, audit: ["player.claim", `${pl.name} got back in on another phone or browser`] };
}

function nameTaken(s: ServerState, name: string, exceptId?: string): boolean {
  const n = name.toLocaleLowerCase();
  return s.players.some((p) => p.id !== exceptId && p.name.toLocaleLowerCase() === n);
}

export function eligibleForDraw(s: ServerState): ServerPlayer[] {
  // The hosts are the House: they never go into a team. In a rehearsal, only test guests are drawn.
  return s.players.filter((p) => p.status === "joined" && (s.rehearsal ? playsInRehearsal(s, p) : !p.house));
}

/** Who has been revealed so far, from the stage's point of view. */
export function revealedIds(s: ServerState): Set<string> {
  const { phase, events, step } = s.draw;
  if (phase === "draft") return new Set();
  if (phase === "complete") return new Set(s.players.filter((p) => p.teamId).map((p) => p.id));
  return new Set(events.slice(0, step).flatMap((e) => e.playerIds));
}

export function spinCooldownUntil(s: ServerState): number | null {
  const { lastStepAt, events, step } = s.draw;
  if (lastStepAt === null || step === 0) return null;
  const prev = events[step - 1];
  return lastStepAt + (prev?.final ? FINAL_REVEAL_MS : SPIN_MS) - 300;
}

function requireDraft(s: ServerState, what: string) {
  if (s.draw.phase !== "draft") throw new UserError(`${what} isn't possible once the draw is locked.`);
}


// ---------------------------------------------------------------------------
// Team names

/** Checks a team name typed on a phone or in the control room. */
function teamName(s: ServerState, raw: unknown, teamId: string): string {
  if (typeof raw !== "string") throw new UserError("Type a team name.");
  const name = raw.trim().replace(/\s+/g, " ");
  if (!name) throw new UserError("Type a team name.");
  if (name.length > TEAM_NAME_MAX) throw new UserError(`Team names must be ${TEAM_NAME_MAX} characters or fewer.`);
  if (s.teams.some((x) => x.id !== teamId && x.name?.toLocaleLowerCase() === name.toLocaleLowerCase())) {
    throw new UserError("Another team already has that name.");
  }
  return name;
}

// ---------------------------------------------------------------------------
// The draw

/** Team sizes for n players. Returns null if n is odd and no fallback is chosen. */
export function teamSizes(n: number, fallback: ServerState["draw"]["oddFallback"], size = 2): number[] | null {
  return teamSizesFor(n, size, fallback);
}

/** Builds the reveal script: one event per player, except the last team, which completes together. */
export function buildEvents(teams: ServerTeam[]): RevealEvent[] {
  const events: RevealEvent[] = [];
  teams.forEach((t, i) => {
    if (i === teams.length - 1) {
      events.push({ teamId: t.id, playerIds: t.memberIds.slice(), final: true });
    } else {
      for (const id of t.memberIds) events.push({ teamId: t.id, playerIds: [id], final: false });
    }
  });
  return events;
}

/** Keep-apart pairs whose guests are both still on the guest list. */
export function livePairs(s: ServerState): [string, string][] {
  return (s.keepApart ?? []).filter(([a, b]) => s.players.some((p) => p.id === a) && s.players.some((p) => p.id === b));
}

/** Keep-together pairs whose guests are both still on the guest list. */
export function liveTogether(s: ServerState): [string, string][] {
  return (s.keepTogether ?? []).filter(([a, b]) => s.players.some((p) => p.id === a) && s.players.some((p) => p.id === b));
}

/** True if a group of guests has no keep-apart pair in it. */
function apartOk(pairs: [string, string][], ids: string[]): boolean {
  return !pairs.some(([a, b]) => ids.includes(a) && ids.includes(b));
}

const MAX_SHUFFLES = 200_000;

function lockDraw(s: ServerState, now: number): ActionResult {
  requireDraft(s, "Locking");
  // The rules were on the TV: once the draw starts, the TV moves on to the teams.
  if (s.stage.screen === "rules") s.stage = freshStage();
  const eligible = eligibleForDraw(s);
  const size = s.teamSize ?? 2;
  const sizes = teamSizes(eligible.length, s.draw.oddFallback, size);
  if (eligible.length < 2) throw new UserError("At least two guests need to have joined.");
  if (!sizes) throw new UserError(`There are ${eligible.length} guests. Choose how to handle the odd number first.`);

  // Shuffle until no keep-apart pair shares a team. Every arrangement that keeps
  // them apart is equally likely; it's still a fair random draw.
  // Rehearsal stand-ins keep the same keep-apart pairs as the guests they play as.
  const asStandIn = (id: string) => s.players.find((x) => x.standInFor === id && eligible.includes(x))?.id ?? id;
  const pairs = s.rehearsal ? livePairs(s).map(([a, b]) => [asStandIn(a), asStandIn(b)] as [string, string]) : livePairs(s);
  // In a rehearsal, the real people playing (Jack and Finn) are always on the same team, hosts or not.
  // With more real guests than fit on one team, just the hosts among them are kept together.
  const real = s.rehearsal ? eligible.filter((p) => !p.isTest) : [];
  const hosts = (real.length <= Math.max(...sizes) ? real : real.filter((p) => p.house)).map((p) => p.id);
  if (hosts.length > Math.max(...sizes)) throw new UserError("There are more hosts playing than fit on one team.");
  if (hosts.length > 1 && !apartOk(pairs, hosts)) throw new UserError("Two of the rehearsal's real players are on the keep-apart list, but in a rehearsal they play on the same team. Remove that pair first.");
  // Keep-together pairs (a young kid and a parent): both in a team, or neither. Pairs with someone not in the draw don't count.
  const inDraw = new Set(eligible.map((p) => p.id));
  const tPairs = (s.rehearsal ? liveTogether(s).map(([a, b]) => [asStandIn(a), asStandIn(b)] as [string, string]) : liveTogether(s)).filter(
    ([a, b]) => inDraw.has(a) && inDraw.has(b),
  );
  if (tPairs.some(([a, b]) => pairs.some(([x, y]) => (x === a && y === b) || (x === b && y === a))))
    throw new UserError("Two guests are on both the keep-together and keep-apart lists. Remove one of those first.");
  const together = (ids: string[]) =>
    (hosts.length < 2 || hosts.every((h) => ids.includes(h)) || !hosts.some((h) => ids.includes(h))) &&
    tPairs.every(([a, b]) => ids.includes(a) === ids.includes(b));
  let order: string[] = [];
  let shuffledSizes: number[] = [];
  let found = false;
  for (let attempt = 0; attempt < MAX_SHUFFLES && !found; attempt++) {
    order = shuffle(eligible.map((p) => p.id));
    shuffledSizes = shuffle(sizes);
    let at = 0;
    found = shuffledSizes.every((size) => {
      const ids = order.slice(at, (at += size));
      return apartOk(pairs, ids) && together(ids);
    });
  }
  if (!found)
    throw new UserError(
      tPairs.length
        ? "The draw can't fit the keep-together and keep-apart lists into these teams. Remove a pair and try again."
        : "The draw can't keep everyone on the keep-apart list on different teams. Remove a pair and try again.",
    );
  const teams: ServerTeam[] = [];
  let cursor = 0;
  shuffledSizes.forEach((size, i) => {
    teams.push({
      id: newId(s, "t"),
      order: i,
      colour: TEAM_COLOURS[i % TEAM_COLOURS.length],
      badge: TEAM_BADGES[i % TEAM_BADGES.length],
      name: null,
      memberIds: order.slice(cursor, cursor + size),
    });
    cursor += size;
  });
  s.teams = teams;
  for (const t of teams) {
    for (const id of t.memberIds) findPlayer(s, id).teamId = t.id;
  }
  s.draw.events = buildEvents(teams);
  s.draw.step = 0;
  s.draw.phase = "locked";
  s.draw.lockedAt = now;
  s.draw.lastStepAt = null;
  const shape = teamShape(eligible.length, size, s.draw.oddFallback) ?? `${teams.length} teams`;
  return { audit: ["draw.lock", `Locked ${eligible.length} guests into ${shape}`] };
}

/** The rules were on the TV: the wheel takes over once it spins. */
function leaveRules(s: ServerState, r: ActionResult): ActionResult {
  if (!r.noChange && s.stage.screen === "rules") s.stage = freshStage();
  return r;
}

function spin(s: ServerState, p: Payload, now: number): ActionResult {
  const { phase, events, step } = s.draw;
  if (phase !== "locked" && phase !== "revealing") throw new UserError("The draw isn't ready to spin.");
  const expected = p.expectedStep;
  // Two clicks, two tabs or a stale page all send the same expected step.
  // Only the first one counts; the rest are ignored without error.
  if (expected !== step) return { data: { ignored: true, step }, noChange: true };
  const cooldown = spinCooldownUntil(s);
  if (cooldown && now < cooldown) return { data: { ignored: true, step, waitUntil: cooldown }, noChange: true };
  s.draw.step = step + 1;
  s.draw.lastStepAt = now;
  s.draw.phase = s.draw.step >= events.length ? "complete" : "revealing";
  // Teams are drawn: their secret missions can go out.
  if (s.draw.phase === "complete") autoAssignMissions(s, now);
  const ev = events[step];
  const names = ev.playerIds.map((id) => findPlayer(s, id).name).join(", ");
  return { audit: ["draw.reveal", `Step ${step + 1}: ${names}`] };
}

function skipDraw(s: ServerState, now: number): ActionResult {
  if (s.draw.phase !== "locked" && s.draw.phase !== "revealing") throw new UserError("There's no draw in progress.");
  s.draw.step = s.draw.events.length;
  s.draw.phase = "complete";
  s.draw.lastStepAt = now;
  autoAssignMissions(s, now);
  return { audit: ["draw.skip", "Skipped to results"] };
}

function resetDraw(s: ServerState, p: Payload): ActionResult {
  if (p.confirm !== "RESET") throw new UserError('Type RESET to confirm.');
  if (s.draw.phase === "draft") throw new UserError("The draw hasn't been locked yet.");
  if (s.ledger.some((e) => !e.voided)) {
    throw new UserError("Points have been awarded, so the teams are fixed. Use Start fresh to rehearse again.");
  }
  for (const pl of s.players) pl.teamId = null;
  const photos = teamPhotos(s);
  s.teams = [];
  tidyMissions(s);
  s.draw = freshDraw(s.draw.revealMode, s.draw.oddFallback);
  s.naming = { phase: "idle", deadline: null };
  clearScores(s);
  return { audit: ["draw.reset", "Draw reset to draft"], alarmAt: null, deleteImages: photos };
}

/** The teams' photos, to delete when the teams go. */
function teamPhotos(s: ServerState): string[] {
  return s.teams.map((t) => t.photo).filter((id): id is string => !!id);
}

/** Clears every point, reveal and TV screen, but keeps the planned activities. */
function clearScores(s: ServerState): void {
  s.ledger = [];
  s.snapshots = [];
  s.blackout = false;
  s.finalShown = null;
  s.missions.reveal = null;
  s.stage = freshStage();
  s.quiz = freshQuiz();
  s.video = null;
  for (const a of s.activities) {
    a.resultsShown = false;
    // Rehearsal House scores go too; the settings stay.
    if (a.house) a.house = { ...a.house, houseScore: null, teamScores: {}, settled: false };
  }
}

/**
 * Clears a rehearsal: the draw, teams, points and reveals. Test guests always
 * go; real guests go too if asked. The guest link stays the same.
 */
function startFresh(s: ServerState, p: Payload): ActionResult {
  if (p.confirm !== "START FRESH") throw new UserError("Type START FRESH to confirm.");
  const clearGuests = p.clearGuests === true;
  // Real guests who've joined or answered the survey: removing them loses their answers for good.
  const real = s.players.filter((pl) => !pl.isTest && (pl.token || pl.answers));
  if (clearGuests && real.length && p.guestsConfirm !== "REMOVE EVERYONE") {
    throw new UserError(`${real.length} real ${real.length === 1 ? "guest has" : "guests have"} joined or answered the survey. Type REMOVE EVERYONE to remove them too.`);
  }
  const removed = s.players.filter((pl) => pl.isTest || clearGuests);
  s.players = s.players.filter((pl) => !removed.includes(pl));
  for (const pl of s.players) {
    pl.teamId = null;
    if (pl.status === "left") pl.status = pl.token ? "joined" : "expected";
  }
  const photos = teamPhotos(s);
  s.teams = [];
  s.draw = freshDraw(s.draw.revealMode, null);
  s.naming = { phase: "idle", deadline: null };
  s.intermission = false;
  s.rehearsal = null;
  clearScores(s);
  clearMissionAssignments(s);
  const detail = clearGuests ? "Started fresh and cleared the guest list" : "Started fresh (guest list kept)";
  return { audit: ["event.startFresh", detail], alarmAt: null, deletePhotos: removed.map((pl) => pl.id), deleteImages: photos };
}

// ---------------------------------------------------------------------------
// Naming

function closeNamingNow(s: ServerState): void {
  // Teams that didn't type a name stay as "Team N"; the host can name them.
  s.naming = { phase: "closed", deadline: null };
}

/** Called by the Durable Object alarm. Returns true if anything changed. */
export function onAlarm(s: ServerState, now: number): boolean {
  let changed = false;
  if (s.naming.phase === "open" && s.naming.deadline !== null && now >= s.naming.deadline - 250) {
    closeNamingNow(s);
    changed = true;
  }
  if (quizAlarm(s, now)) changed = true;
  if (videoAlarm(s, now)) changed = true;
  if (oddsVoteAlarm(s, now)) changed = true;
  // Points can change without a host tap (a question closing when its time runs out): keep the House level with the lowest team.
  if (changed && syncHouseRounds(s, now)) changed = true;
  return changed;
}

/** When the Durable Object should next wake up: the earliest deadline, if any. */
export function nextAlarmAt(s: ServerState): number | null {
  const times = [
    s.naming.phase === "open" ? s.naming.deadline : null,
    s.quiz.phase === "open" ? s.quiz.endsAt : null,
    videoEndsAt(s),
    oddsVoteNextAlarm(s),
  ].filter((t): t is number => t !== null);
  return times.length ? Math.min(...times) : null;
}

function playerTeam(s: ServerState, actor: Actor): ServerTeam {
  if (!actor.playerId) throw new UserError("Join the event first.");
  const me = findPlayer(s, actor.playerId);
  if (!me.teamId || s.draw.phase !== "complete") throw new UserError("You're not on a team yet.");
  return findTeam(s, me.teamId);
}

// ---------------------------------------------------------------------------
// Action table

const host: Record<string, Handler> = {
  "guest.add": (s, _a, p, now) => {
    if (typeof p.names !== "string" || p.names.length > 2000) throw new UserError("Enter one name per line.");
    const names = p.names.split(/[\n,]+/).map((n) => n.trim()).filter(Boolean);
    if (!names.length) throw new UserError("Enter at least one name.");
    const added: string[] = [];
    for (const n of names) {
      const name = cleanName(n);
      if (nameTaken(s, name)) continue;
      s.players.push({
        id: newId(s, "p"), name, emoji: "🎄", status: "expected", teamId: null, isTest: false,
        token: null, joinedAt: null, rejoinCode: null, rejoinExpires: null, createdAt: now,
      });
      added.push(name);
    }
    if (!added.length) throw new UserError("Those names are already on the list.");
    return { data: { added: added.length }, audit: ["guest.add", added.join(", ")] };
  },

  /**
   * Starts a rehearsal: adds test guests, and only they go into the draw. Real
   * guests, their survey answers and their secret missions aren't touched.
   */
  "rehearsal.start": (s, _a, p, now) => {
    if (s.rehearsal) throw new UserError("A rehearsal is already running.");
    requireDraft(s, "Starting a rehearsal");
    if (s.ledger.some((e) => !e.voided)) throw new UserError("Points have been awarded, so this isn't the time for a rehearsal.");
    // Real guests (hosts too) can play, to try it on their own phones. They need to have joined.
    const ids = Array.isArray(p.playerIds) ? [...new Set(p.playerIds)] : [];
    const real = ids.map((id) => findPlayer(s, id));
    for (const pl of real) {
      if (pl.isTest) throw new UserError("Pick real guests here; test guests are added separately.");
      if (pl.status !== "joined") throw new UserError(`${pl.name} hasn't joined on their phone yet, so they can't play.`);
    }
    const count = Math.min(12, Math.max(0, Number.isFinite(Number(p.count)) ? Math.round(Number(p.count)) : 6));
    // Test guests can stand in for the real guests: same name, photo and survey
    // answers, so the questions look real, but the test guest does the answering.
    const playing = new Set(real.map((pl) => pl.id));
    const standFor = p.asGuests === true ? s.players.filter((pl) => !pl.isTest && !pl.house && !playing.has(pl.id) && pl.status === "joined") : [];
    if (count + real.length + standFor.length < 2) throw new UserError("A rehearsal needs at least two players.");
    for (const g of standFor) {
      s.players.push({
        id: newId(s, "p"), name: g.name, emoji: g.emoji, status: "joined", teamId: null, isTest: true, token: null, joinedAt: now,
        rejoinCode: null, rejoinExpires: null, createdAt: now, standInFor: g.id, photo: g.photo ?? null,
        answers: g.answers ? structuredClone(g.answers) : null, snaps: g.snaps ? { ...g.snaps } : undefined,
      });
      fillTestSurvey(s.players[s.players.length - 1], now, settingsOf(s).survey);
    }
    const existing = s.players.filter((x) => x.isTest && !x.standInFor).length;
    for (let i = 1; i <= count; i++) {
      s.players.push({
        id: newId(s, "p"), name: `Test guest ${existing + i}`, emoji: pick(AVATARS), status: "joined",
        teamId: null, isTest: true, token: null, joinedAt: now, rejoinCode: null, rejoinExpires: null, createdAt: now,
      });
      fillTestSurvey(s.players[s.players.length - 1], now, settingsOf(s).survey);
    }
    s.rehearsal = { startedAt: now, playerIds: real.map((pl) => pl.id), missionsBefore: structuredClone(s.missions.assigned) };
    const who = [standFor.length ? `${standFor.length} test guests playing as your guests` : "", count ? `${count} test guests` : "", ...real.map((pl) => pl.name)].filter(Boolean).join(", ");
    return { audit: ["rehearsal.start", `Rehearsal started: ${who}`] };
  },

  /**
   * Ends a rehearsal: the test guests, the draw, teams, every point, quiz
   * answers and the leaderboard go. Real guests keep their answers, photos and
   * secret missions; your questions and games stay as they are.
   */
  "rehearsal.end": (s, _a, p) => {
    if (!s.rehearsal) throw new UserError("There's no rehearsal running.");
    if (p.confirm !== true) throw new UserError("Confirm to end the rehearsal.");
    const removed = s.players.filter((pl) => pl.isTest);
    s.players = s.players.filter((pl) => !pl.isTest);
    // Secret missions belong to teams, and the rehearsal's teams go: so do their missions.
    s.missions.revealedAt = null;
    const before = s.rehearsal.missionsBefore;
    for (const pl of s.players) {
      pl.teamId = null;
      if (pl.status === "left") pl.status = pl.token ? "joined" : "expected";
    }
    const photos = teamPhotos(s);
    s.teams = [];
    tidyMissions(s);
    s.draw = freshDraw(s.draw.revealMode, null);
    s.naming = { phase: "idle", deadline: null };
    s.intermission = false;
    clearScores(s);
    // Without a snapshot (a rehearsal from before this change), missions just go back to in progress.
    if (!before) {
      for (const a of Object.values(s.missions.assigned)) {
        a.status = "active";
        a.entryId = null;
        a.noticedAt = null;
      }
    }
    s.rehearsal = null;
    return { audit: ["rehearsal.end", `Rehearsal ended: ${removed.length} test guests and all points cleared`], alarmAt: null, deletePhotos: removed.map((pl) => pl.id), deleteImages: photos };
  },

  "guest.addTest": (s, _a, p, now) => {
    requireDraft(s, "Adding test guests");
    const count = Math.min(14, Math.max(1, Number(p.count) || 0));
    const existing = s.players.filter((x) => x.isTest).length;
    for (let i = 1; i <= count; i++) {
      s.players.push({
        id: newId(s, "p"), name: `Test guest ${existing + i}`, emoji: pick(AVATARS), status: "joined",
        teamId: null, isTest: true, token: null, joinedAt: now, rejoinCode: null, rejoinExpires: null, createdAt: now,
      });
      fillTestSurvey(s.players[s.players.length - 1], now, settingsOf(s).survey);
    }
    return { audit: ["guest.addTest", `Added ${count} test guests`] };
  },

  "guest.removeTests": (s) => {
    requireDraft(s, "Removing test guests");
    const before = s.players.length;
    s.players = s.players.filter((x) => !x.isTest);
    return { audit: ["guest.removeTests", `Removed ${before - s.players.length} test guests`] };
  },

  "guest.rename": (s, _a, p) => {
    const pl = findPlayer(s, p.id);
    const name = cleanName(p.name);
    if (nameTaken(s, name, pl.id)) throw new UserError(`${name} is already on the list.`);
    const old = pl.name;
    pl.name = name;
    return { audit: ["guest.rename", `${old} → ${name}`] };
  },

  "guest.remove": (s, _a, p) => {
    const pl = findPlayer(s, p.id);
    if (pl.teamId) throw new UserError(`${pl.name} is on a team. Mark them as gone instead.`);
    s.players = s.players.filter((x) => x.id !== pl.id);
    return { audit: ["guest.remove", pl.name], deletePhotos: [pl.id] };
  },

  "guest.exclude": (s, _a, p) => {
    const pl = findPlayer(s, p.id);
    if (pl.teamId) throw new UserError(`${pl.name} is already on a team.`);
    if (pl.status !== "expected" && pl.status !== "joined") throw new UserError(`${pl.name} can't be excluded right now.`);
    pl.status = "excluded";
    return { audit: ["guest.exclude", pl.name] };
  },

  "guest.include": (s, _a, p) => {
    const pl = findPlayer(s, p.id);
    if (pl.status !== "excluded" && pl.status !== "left") throw new UserError(`${pl.name} is already included.`);
    pl.status = pl.token || pl.isTest ? "joined" : "expected";
    return { audit: ["guest.include", pl.name] };
  },

  "guest.leave": (s, _a, p) => {
    const pl = findPlayer(s, p.id);
    if (!pl.teamId) throw new UserError(`${pl.name} isn't on a team. Exclude them instead.`);
    pl.status = "left";
    return { audit: ["guest.leave", `${pl.name} left early`] };
  },

  "guest.approve": (s, _a, p, now) => {
    const pl = findPlayer(s, p.id);
    if (pl.status !== "pending") throw new UserError(`${pl.name} isn't waiting for approval.`);
    pl.status = "joined";
    pl.joinedAt = now;
    return { audit: ["guest.approve", pl.name] };
  },

  "guest.reject": (s, _a, p) => {
    const pl = findPlayer(s, p.id);
    if (pl.status !== "pending") throw new UserError(`${pl.name} isn't waiting for approval.`);
    s.players = s.players.filter((x) => x.id !== pl.id);
    return { audit: ["guest.reject", pl.name], deletePhotos: [pl.id] };
  },

  "guest.release": (s, _a, p) => {
    const pl = findPlayer(s, p.id);
    if (pl.isTest || !pl.token) throw new UserError(`${pl.name} isn't linked to a phone.`);
    pl.token = null;
    if (pl.status === "joined" && !pl.teamId) pl.status = "expected";
    return { audit: ["guest.release", `${pl.name}'s phone unlinked`] };
  },

  "guest.removePhoto": (s, _a, p) => {
    const pl = findPlayer(s, p.id);
    if (!pl.photo) throw new UserError(`${pl.name} doesn't have a photo.`);
    pl.photo = null;
    return { audit: ["guest.removePhoto", `Removed ${pl.name}'s photo`], deletePhotos: [pl.id] };
  },

  "guest.rejoinCode": (s, _a, p, now) => {
    const pl = findPlayer(s, p.id);
    if (pl.isTest) throw new UserError("Test guests don't have phones.");
    let code = randomDigits(4);
    while (s.players.some((x) => x.rejoinCode === code)) code = randomDigits(4);
    pl.rejoinCode = code;
    pl.rejoinExpires = now + REJOIN_MS;
    return { data: { code }, audit: ["guest.rejoinCode", `Rejoin code for ${pl.name}`] };
  },

  "draw.options": (s, _a, p) => {
    if (s.draw.phase !== "draft" && !(s.draw.phase === "locked" && s.draw.step === 0)) {
      throw new UserError("Draw options can't change once the reveal has started.");
    }
    if (p.revealMode === "live" || p.revealMode === "finale") s.draw.revealMode = p.revealMode;
    if (p.teamSize !== undefined) {
      requireDraft(s, "Changing the team size");
      const n = Number(p.teamSize);
      if (!Number.isInteger(n) || n < TEAM_SIZE_MIN || n > TEAM_SIZE_MAX) throw new UserError(`Teams can be ${TEAM_SIZE_MIN} to ${TEAM_SIZE_MAX} people.`);
      s.teamSize = n;
    }
    if (p.oddFallback === "trio" || p.oddFallback === "solo" || p.oddFallback === null) {
      requireDraft(s, "Changing the odd-number option");
      s.draw.oddFallback = p.oddFallback;
    }
    return { audit: ["draw.options", `Reveal ${s.draw.revealMode}, teams of ${s.teamSize ?? 2}, odd: ${s.draw.oddFallback ?? "unset"}`] };
  },

  "draw.lock": (s, _a, _p, now) => lockDraw(s, now),

  /** Two guests who must never be drawn into the same team. */
  "draw.apart.add": (s, _a, p) => {
    const a = findPlayer(s, p.a);
    const b = findPlayer(s, p.b);
    if (a.id === b.id) throw new UserError("Choose two different guests.");
    s.keepApart = livePairs(s);
    if (s.keepApart.some(([x, y]) => (x === a.id && y === b.id) || (x === b.id && y === a.id))) return { noChange: true };
    if (s.keepApart.length >= 100) throw new UserError("That's a lot of pairs. Remove some first.");
    s.keepApart.push([a.id, b.id]);
    return { audit: ["draw.apart.add", `${a.name} and ${b.name} will be on different teams`] };
  },

  "draw.apart.remove": (s, _a, p) => {
    const before = (s.keepApart ?? []).length;
    s.keepApart = (s.keepApart ?? []).filter(([x, y]) => !((x === p.a && y === p.b) || (x === p.b && y === p.a)));
    return before === s.keepApart.length ? { noChange: true } : { audit: ["draw.apart.remove", "A keep-apart pair was removed"] };
  },
  /** Two guests who must always be drawn into the same team (a young kid and a parent). */
  "draw.together.add": (s, _a, p) => {
    const a = findPlayer(s, p.a);
    const b = findPlayer(s, p.b);
    if (a.id === b.id) throw new UserError("Choose two different guests.");
    s.keepTogether = liveTogether(s);
    if (s.keepTogether.some(([x, y]) => (x === a.id && y === b.id) || (x === b.id && y === a.id))) return { noChange: true };
    if (s.keepTogether.length >= 50) throw new UserError("That's a lot of pairs. Remove some first.");
    s.keepTogether.push([a.id, b.id]);
    return { audit: ["draw.together.add", `${a.name} and ${b.name} will be on the same team`] };
  },

  "draw.together.remove": (s, _a, p) => {
    const before = (s.keepTogether ?? []).length;
    s.keepTogether = (s.keepTogether ?? []).filter(([x, y]) => !((x === p.a && y === p.b) || (x === p.b && y === p.a)));
    return before === s.keepTogether.length ? { noChange: true } : { audit: ["draw.together.remove", "A keep-together pair was removed"] };
  },
  "draw.spin": (s, _a, p, now) => leaveRules(s, spin(s, p, now)),
  "draw.skip": (s, _a, _p, now) => leaveRules(s, skipDraw(s, now)),
  "draw.reset": (s, _a, p) => resetDraw(s, p),
  "event.startFresh": (s, _a, p) => startFresh(s, p),

  "team.add": (s, _a, p) => {
    requireComplete(s);
    const pl = findPlayer(s, p.playerId);
    if (pl.teamId) throw new UserError(`${pl.name} is already on a team.`);
    if (pl.status !== "joined") throw new UserError(`${pl.name} hasn't joined yet.`);
    if (s.rehearsal) {
      if (!playsInRehearsal(s, pl)) throw new UserError(`${pl.name} isn't playing in this rehearsal.`);
    } else if (pl.house) throw new UserError(`${pl.name} is one of the hosts (the House). Make them a player first.`);
    let team: ServerTeam;
    if (p.teamId === "random") {
      // The smallest team that keeps them apart from anyone on their keep-apart list.
      const pairs = livePairs(s);
      const allowed = s.teams.filter((t) => apartOk(pairs, [...t.memberIds, pl.id]));
      if (!allowed.length) throw new UserError(`Every team has someone ${pl.name} is kept apart from. Choose a team for them.`);
      const smallest = Math.min(...allowed.map((t) => t.memberIds.length));
      team = pick(allowed.filter((t) => t.memberIds.length === smallest));
    } else {
      team = findTeam(s, p.teamId);
    }
    team.memberIds.push(pl.id);
    pl.teamId = team.id;
    return { data: { teamId: team.id }, audit: ["team.add", `${pl.name} added to ${team.name ?? `Team ${team.order + 1}`}`] };
  },

  "team.move": (s, _a, p) => {
    requireComplete(s);
    const pl = findPlayer(s, p.playerId);
    const to = findTeam(s, p.teamId);
    if (!pl.teamId) throw new UserError(`${pl.name} isn't on a team yet.`);
    if (pl.teamId === to.id) throw new UserError(`${pl.name} is already on that team.`);
    const from = findTeam(s, pl.teamId);
    from.memberIds = from.memberIds.filter((id) => id !== pl.id);
    to.memberIds.push(pl.id);
    pl.teamId = to.id;
    return { audit: ["team.move", `${pl.name} moved to ${to.name ?? `Team ${to.order + 1}`}`] };
  },

  "team.update": (s, _a, p) => {
    const t = findTeam(s, p.teamId);
    const changes: string[] = [];
    if (p.name !== undefined) {
      const name = teamName(s, p.name, t.id);
      t.name = name;
      t.canRename = false;
      changes.push(`name "${name}"`);
    }
    if (p.colour !== undefined) {
      if (!(TEAM_COLOURS as readonly string[]).includes(p.colour as string)) throw new UserError("Pick one of the team colours.");
      t.colour = p.colour as string;
      changes.push("colour");
    }
    if (p.badge !== undefined) {
      if (!ALL_BADGES.includes(p.badge as string)) throw new UserError("Pick one of the badges.");
      t.badge = p.badge as string;
      changes.push("badge");
    }
    return { audit: ["team.update", `Team ${t.order + 1}: ${changes.join(", ")}`] };
  },

  /** The control room: sets (an uploaded picture) or removes a team's photo. */
  "team.photo": (s, _a, p) => {
    const t = findTeam(s, p.teamId);
    const old = t.photo ?? null;
    if (p.imageId === null) {
      if (!old) return { noChange: true };
      t.photo = null;
      return { audit: ["team.photo", `Removed Team ${t.order + 1}'s photo`], deleteImages: [old] };
    }
    if (typeof p.imageId !== "string" || !/^[A-Za-z0-9_-]{6,40}$/.test(p.imageId)) throw new UserError("Upload a photo first.");
    t.photo = p.imageId;
    return { audit: ["team.photo", `New photo for Team ${t.order + 1}`], deleteImages: old && old !== p.imageId ? [old] : undefined };
  },

  /** Clears a team's name and lets them type a new one. */
  "team.rejectName": (s, _a, p) => {
    const t = findTeam(s, p.teamId);
    if (!t.name) throw new UserError("That team hasn't got a name yet.");
    const old = t.name;
    t.name = null;
    t.canRename = true;
    return { audit: ["team.rejectName", `Rejected "${old}"`] };
  },

  "naming.start": (s, _a, _p, now) => {
    requireComplete(s);
    if (s.naming.phase === "open") throw new UserError("Team naming is already open.");
    const deadline = now + NAMING_MS;
    s.naming = { phase: "open", deadline };
    // The teams go up on the TV, so everyone sees the names come in.
    s.video = null;
    s.stage = { screen: "teams", activityId: null, timer: null };
    return { alarmAt: deadline, audit: ["naming.start", "Team naming opened for 2 minutes"] };
  },

  "naming.close": (s) => {
    if (s.naming.phase !== "open") throw new UserError("Team naming isn't open.");
    closeNamingNow(s);
    return { alarmAt: null, audit: ["naming.close", "Team naming closed"] };
  },

  "guest.openJoin": (s, _a, p) => {
    s.openJoin = p.on === true;
    return { audit: ["guest.openJoin", s.openJoin ? "Guests can join with their own nickname" : "New nicknames need the host's approval"] };
  },

  "stage.fit": (s, _a, p) => {
    const v = Math.round(Number(p.percent));
    if (!Number.isFinite(v) || v < 80 || v > 100) throw new UserError("Choose a size between 80% and 100%.");
    s.tvFit = v;
    return { audit: ["stage.fit", `TV picture at ${v}%`] };
  },
  "stage.intermission": (s, _a, p) => {
    s.intermission = p.on === true;
    return { audit: ["stage.intermission", s.intermission ? "On" : "Off"] };
  },
  ...scoringHost,
  ...quizHost,
  ...guestsHost,
  ...showHost,
  ...missionsHost,
  ...pollsHost,
  ...houseHost,
  ...runSheetHost,
  ...settingsHost,
  ...oddsVoteHost,
};

const player: Record<string, Handler> = {
  "player.claim": (s, actor, p, now) => {
    if (actor.playerId) throw new UserError("This phone has already joined.");
    const pl = findPlayer(s, p.playerId);
    if (pl.isTest) throw new UserError("That's a test guest. Pick your own name.");
    if (pl.token || pl.status !== "expected") return backIn(pl);
    pl.emoji = avatar(p.emoji);
    pl.token = randomToken();
    pl.status = "joined";
    pl.joinedAt = now;
    return { welcome: { token: pl.token, playerId: pl.id }, audit: ["player.claim", `${pl.name} joined`] };
  },

  "player.joinNew": (s, actor, p, now) => {
    if (actor.playerId) throw new UserError("This phone has already joined.");
    const name = cleanName(p.name);
    // Typing a name that's already here means "that's me": straight back in.
    const same = s.players.find((x) => !x.isTest && x.name.toLocaleLowerCase() === name.toLocaleLowerCase());
    if (same) return player["player.claim"](s, actor, { playerId: same.id, emoji: p.emoji }, now);
    if (nameTaken(s, name)) throw new UserError(`Someone is already called ${name}. Try another nickname.`);
    // With open joining, a typed nickname is in straight away; otherwise it waits for the host.
    const open = s.openJoin;
    const pl: ServerPlayer = {
      id: newId(s, "p"), name, emoji: avatar(p.emoji), status: open ? "joined" : "pending", teamId: null, isTest: false,
      token: randomToken(), joinedAt: open ? now : null, rejoinCode: null, rejoinExpires: null, createdAt: now,
    };
    s.players.push(pl);
    return { welcome: { token: pl.token!, playerId: pl.id }, audit: ["player.joinNew", open ? `${name} joined` : `${name} asked to join`] };
  },

  "player.rejoin": (s, actor, p, now) => {
    if (actor.playerId) throw new UserError("This phone has already joined.");
    const code = str(p, "code", { max: 8, label: "the rejoin code" });
    const pl = s.players.find((x) => x.rejoinCode === code && (x.rejoinExpires ?? 0) > now);
    if (!pl) throw new UserError("That code isn't valid. Ask the host for a new one.");
    pl.token = randomToken();
    pl.rejoinCode = null;
    pl.rejoinExpires = null;
    if (pl.status === "expected") {
      pl.status = "joined";
      pl.joinedAt = now;
    }
    return { welcome: { token: pl.token, playerId: pl.id }, audit: ["player.rejoin", `${pl.name} rejoined on a new phone`] };
  },

  /** A guest changes the name everyone sees. */
  "player.rename": (s, actor, p) => {
    if (!actor.playerId) throw new UserError("Join the event first.");
    const me = findPlayer(s, actor.playerId);
    const name = cleanName(p.name);
    if (name === me.name) return { noChange: true };
    if (nameTaken(s, name, me.id)) throw new UserError(`Someone is already called ${name}. Try another nickname.`);
    const old = me.name;
    me.name = name;
    return { audit: ["player.rename", `${old} is now ${name}`] };
  },

  "player.removePhoto": (s, actor) => {
    if (!actor.playerId) throw new UserError("Join the event first.");
    const me = findPlayer(s, actor.playerId);
    me.photo = null;
    return { deletePhotos: [me.id] };
  },

  "player.emoji": (s, actor, p) => {
    if (!actor.playerId) throw new UserError("Join the event first.");
    findPlayer(s, actor.playerId).emoji = avatar(p.emoji);
    return {};
  },

  /** A team types (or changes) its own name while naming is open. */
  "team.name": (s, actor, p) => {
    const t = playerTeam(s, actor);
    if (s.naming.phase !== "open" && !t.canRename) throw new UserError("Team naming has closed. Ask the host to change your name.");
    const name = teamName(s, p.name, t.id);
    t.name = name;
    t.canRename = false;
    return { audit: ["team.name", `Team ${t.order + 1} is now ${name}`] };
  },
  ...quizPlayer,
  ...guestsPlayer,
  ...missionsPlayer,
  ...pollsPlayer,
  ...oddsVotePlayer,
};

/** Runs one client request against the state. Mutates `s` in place. */
export function runAction(s: ServerState, actor: Actor, action: string, payload: Payload, now: number): ActionResult {
  if (actor.role === "host" && host[action]) {
    const r = host[action](s, actor, payload, now);
    // The House's score in each quiz round follows the lowest team's; odds bonuses follow each game's winners.
    const synced = syncHouseRounds(s, now);
    if ((syncOdds(s, now) || synced) && r.noChange) return { ...r, noChange: false };
    return r;
  }
  if (actor.role === "player" && player[action]) {
    if (actor.playerId) {
      const me = s.players.find((x) => x.id === actor.playerId);
      if (!me) throw new UserError("You're no longer on the guest list. Reload to join again.");
    }
    return player[action](s, actor, payload, now);
  }
  throw new UserError("That action isn't available here.");
}
