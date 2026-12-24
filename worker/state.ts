import { normaliseSurvey, type SurveyConfig, defaultSettings, FRIENDSMAS_PLAN, NEW_EVENT_PLAN, suggestedRules, type EventSettings } from "../shared/events";
import { DEFAULT_MASH_NAMES, DEFAULT_RULES, type MashOriginal, type MatchSource, type OddsTier, type SnapKind } from "../shared/types";
import type {
  AgendaItem,
  Memory,
  HouseDirection,
  VideoInfo,
  VideoPlayback,
  PrizeView,
  PollKind,
  PollOptionsKind,
  PollScoring,
  MissionDef,
  MissionStatus,
  ActivityFormat,
  DishCategory,
  ActivityKind,
  QuestionType,
  QuizPhase,
  DrawPhase,
  EntryKind,
  NamingPhase,
  OddFallback,
  PlayerStatus,
  RevealMode,
  ScoringScheme,
  StageScreen,
} from "../shared/types";
import { randomCode } from "./random";

export interface ServerPlayer {
  id: string;
  name: string;
  emoji: string;
  status: PlayerStatus;
  teamId: string | null;
  isTest: boolean;
  /** Secret that identifies this guest's phone. */
  token: string | null;
  joinedAt: number | null;
  rejoinCode: string | null;
  rejoinExpires: number | null;
  createdAt: number;
  /** Photo version (bumped on each upload), or null. The image lives in the photos table. */
  photo?: number | null;
  /** Questionnaire answers, once submitted. */
  answers?: Questionnaire | null;
  /** One of the hosts: part of the House. Not drawn into a team, no mission. */
  house?: boolean;
  /** Survey photos: image ids in the images table (ids start "snap-"). */
  snaps?: Partial<Record<SnapKind, string>>;
  /** Phones with notifications turned on (Web Push subscriptions). */
  push?: { endpoint: string; keys: { p256dh: string; auth: string } }[];
  /** Rehearsals: the real guest this test guest plays as (their name, photo and survey answers). */
  standInFor?: string;
}

export interface Questionnaire {
  dish: string;
  category: DishCategory;
  dietary: string;
  /** Secret facts for "Who wrote this?". Host-only. */
  facts: { id: string; text: string }[];
  completedAt: number;
  updatedAt: number;
  /** Bringing another guest's dish with them. Their own dish fields keep a copy, used if that guest leaves. */
  sharedWith?: string | null;
  /** Every dish they're bringing (dish/category/dietary above repeat the first). Missing on older answers. */
  dishes?: Dish[];
  /** Daily average screen time this week, in minutes. Missing on older answers. */
  screenMinutes?: number | null;
  /** Answers to the host's own written questions, by question id. */
  custom?: Record<string, string>;
  /** The first written question's answer, from before there could be several (now custom.memory). */
  memory?: string;
}

export interface Dish {
  id: string;
  dish: string;
  category: DishCategory;
  dietary: string;
  /** Left off the welcome page's menu by the host. */
  hidden?: boolean;
}

export interface ServerTeam {
  id: string;
  order: number;
  colour: string;
  badge: string;
  name: string | null;
  /** In reveal order. */
  memberIds: string[];
  /** Set when the host rejects a name, so the team may type a new one even after naming closes. */
  canRename?: boolean;
  /** The team photo (an image id), taken or picked on a phone while naming is open. */
  photo?: string | null;
}

export interface RevealEvent {
  teamId: string;
  playerIds: string[];
  final: boolean;
}

export interface DrawState {
  phase: DrawPhase;
  revealMode: RevealMode;
  oddFallback: OddFallback | null;
  /** Fixed at lock. The wheel only ever reveals these, in this order. */
  events: RevealEvent[];
  step: number;
  lastStepAt: number | null;
  lockedAt: number | null;
}

export interface Question {
  id: string;
  type: QuestionType;
  prompt: string;
  options: string[];
  correctIndex: number;
  numberAnswer: number | null;
  accepted: string[];
  imageId: string | null;
  /** A clip that plays on the TV when the question opens. */
  videoId?: string | null;
  /** Section dividers: the line under the title. */
  subtitle?: string;
  /** "What happens next?": the clip freezes this many seconds in for the question, and plays on at the reveal (null = plays first, whole). */
  videoPause?: number | null;
  /** Multiple choice: a clip for each option ("" for none), all playing side by side on the TV. */
  optionClips?: string[];
  /** Multiple choice with clips: freeze them all this many seconds in (null = play on); they play on at the reveal. */
  clipPause?: number | null;
  /** Poll questions: what teams vote between. */
  optionsKind?: PollOptionsKind;
  /** "Who wrote this?" questions: the secret fact. */
  factId?: string | null;
  /** Face mash: the guests in the photo, the bonus for all of them, and the answer photo. */
  pickNames?: string[];
  /** Polls and "Closest to": everyone answers on their own, even in a team round. */
  solo?: boolean;
  bonus?: number | null;
  answerImageId?: string | null;
  /** Face mash: each person's original photo, by name. */
  originals?: MashOriginal[];
  /** "Who's who?": what's shown, and how many. */
  matchSource?: MatchSource;
  matchCount?: number;
  /** Polls (team options): secretly sets the odds for this later Beat the House game. */
  oddsFor?: string | null;
  /** The odds tiers, favourites first. */
  oddsTiers?: OddsTier[] | null;
  /** Odds polls out in the open: the TV explains the game and the odds, the reveal shows the odds board, and nobody scores. */
  oddsOpen?: boolean;
  points: number | null;
  seconds: number | null;
  notes: string;
  fact: string;
}

export interface QuizAnswer {
  value: string;
  by: string;
  at: number;
}

export interface QuizState {
  activityId: string | null;
  index: number;
  phase: QuizPhase;
  openedAt: number | null;
  endsAt: number | null;
  /** The host paused the clock: how long was left (endsAt is null meanwhile). */
  pausedMs?: number | null;
  /** activityId → questionId → answererId (team or guest) → answer */
  answers: Record<string, Record<string, Record<string, QuizAnswer>>>;
  /** Host decisions that override automatic marking: questionId → answererId → correct */
  overrides: Record<string, Record<string, boolean>>;
  /** Questions whose answers have been revealed. */
  revealed: string[];
  /** "Who's who?" questions: the team answering and the guests picked when it opened. questionId → */
  matches?: Record<string, MatchRun>;
}

export type MatchItem = { playerId: string; factId?: string };

/** A "Who's who?" question: every team takes a turn with its own set. */
export interface MatchRun {
  /** The team whose turn it is, and its set. */
  teamId: string;
  items: MatchItem[];
  /** Every team's set so far, this turn included. */
  turns?: Record<string, MatchItem[]>;
  /**
   * Teams whose answers the TV has shown. Turns aren't revealed one by one
   * (that would give away who's who to the teams still to play); once every
   * team has answered, the reveal goes team by team.
   */
  revealed?: string[];
}

export function freshQuiz(): QuizState {
  return { activityId: null, index: -1, phase: "intro", openedAt: null, endsAt: null, answers: {}, overrides: {}, revealed: [] };
}

export interface Activity {
  /** Beat the House games: the odds tiers for the game's own odds vote. */
  gameOddsTiers?: OddsTier[];

  id: string;
  name: string;
  format?: ActivityFormat;
  kind: ActivityKind;
  scoring: ScoringScheme;
  placements: number[];
  perCorrect: number;
  description: string;
  timerSeconds: number;
  resultsShown: boolean;
  createdAt: number;
  speedBonus?: number;
  questionSeconds?: number;
  questions?: Question[];
  pollKind?: PollKind;
  foolBonus?: number;
  polls?: PollQuestion[];
  videoId?: string | null;
  /** Clips the host plays during the activity, in order. */
  clips?: string[];
  /** A photo shown on the TV while the activity is up (an image id). */
  imageId?: string | null;
  /** An old activity outside the running order, tucked away in the control room. */
  hidden?: boolean;
  house?: HouseConfig | null;
}

export interface HouseConfig {
  direction: HouseDirection;
  teamPoints: number;
  housePoints: number;
  /** Set once, before the round, then locked. Never leaves the server until the reveal. */
  houseScore: number | null;
  /** Live activities: the score the host records for each team. */
  teamScores: Record<string, number>;
  settled: boolean;
}

export interface PollQuestion {
  id: string;
  prompt: string;
  optionsKind: PollOptionsKind;
  options: string[];
  scoring: PollScoring;
  points: number;
  factId: string | null;
  seconds: number | null;
}

/** One score change. Totals are always added up from these; nothing is ever deleted. */
export interface LedgerEntry {
  id: string;
  at: number;
  teamId: string;
  playerId: string | null;
  activityId: string | null;
  points: number;
  reason: string;
  kind: EntryKind;
  placement: number | null;
  questionId?: string | null;
  voided: boolean;
  voidedAt: number | null;
  revealed: boolean;
}

export interface Snapshot {
  seq: number;
  at: number;
  final: boolean;
  /** Totals per team at the moment of the reveal. */
  teams: Record<string, number>;
  /** Each guest's contribution at the moment of the reveal. */
  players: Record<string, number>;
  /** The House's total at the moment of the reveal. */
  house?: number;
}

export interface StageState {
  screen: StageScreen;
  activityId: string | null;
  timer: { endsAt: number | null; remainingMs: number | null; durationMs: number } | null;
}

export interface ServerState {
  schema: 1;
  version: number;
  eventCode: string;
  createdAt: number;
  players: ServerPlayer[];
  teams: ServerTeam[];
  draw: DrawState;
  naming: { phase: NamingPhase; deadline: number | null };
  intermission: boolean;
  hostTokens: { token: string; createdAt: number }[];
  nextId: number;
  activities: Activity[];
  ledger: LedgerEntry[];
  /** The last two leaderboard reveals: [previous, current]. */
  snapshots: Snapshot[];
  snapshotSeq: number;
  blackout: boolean;
  /** The final results, revealed by the host one place at a time from the bottom: how many places are showing. Null: all of them. */
  finalShown?: number | null;
  stage: StageState;
  quiz: QuizState;
  agenda: AgendaItem[];
  /** The rules of the evening, and how many the TV is showing so far. */
  rules?: string[];
  rulesShown?: number;
  missions: MissionsState;
  prize: PrizeView;
  /** True: guests can type their own nickname and join straight away. False: new names wait for the host. */
  openJoin: boolean;
  /** A rehearsal with test guests: only they're drawn, and ending it clears only what it made. */
  rehearsal?: { startedAt: number; playerIds?: string[]; missionsBefore?: Record<string, MissionAssignment> } | null;
  /** Photos from past Friendsmases for the welcome screen. */
  memories: Memory[];
  videos: VideoInfo[];
  video: VideoPlayback | null;
  /** When the host last pressed "Test the TV sound": the TV plays a fanfare and says whether its sound is on. */
  soundTestAt?: number | null;
  videoSeq: number;
  /** The day's running order (activity ids): quiz rounds and Beat the House rounds. Made on first load. */
  runSheet?: string[];
  /** The names teams pick from in face mash questions. */
  mashNames?: string[];
  /** Pairs of guests who must never be drawn into the same team (couples, exes). */
  keepApart?: [string, string][];
  /** The TV picture size, as a percentage (85–100): smaller if the TV crops its edges. */
  tvFit?: number;
  /** Beat the House games: the odds vote played as part of the game itself (by game id). */
  gameOdds?: Record<string, GameOddsVote>;
  /** The event's address, for events other than the original Friendsmas (which has none). */
  slug?: string;
  /** The event's name, date, survey questions and secret missions on or off. Missing: the defaults for its address. */
  settings?: EventSettings;
  /** How many people the draw aims to put in a team. Missing: pairs. */
  teamSize?: number;
  /** Pairs of guests who must always be drawn into the same team (a young kid and a parent). */
  keepTogether?: [string, string][];
}

/** A team's secret mission (keyed by team id in MissionsState.assigned). */
export interface MissionAssignment {
  missionId: string;
  status: MissionStatus;
  /** True once anyone on the team has opened it. */
  seen: boolean;
  /** Which of the team have opened it. */
  seenBy: string[];
  /** The bonus entry while completed (voided, never deleted, if it's undone). */
  entryId: string | null;
  assignedAt: number;
  /** When it was marked Noticed. */
  noticedAt?: number | null;
}

export interface MissionsState {
  list: MissionDef[];
  autoOnJoin: boolean;
  /** teamId → the team's mission */
  assigned: Record<string, MissionAssignment>;
  /** Hand the missions out by themselves when the teams are drawn (named autoOnJoin from when missions were per guest). */
  /**
   * When the finale's "But wait…" reveal of the secret missions went on the
   * TV. Until then, mission points stay off every leaderboard.
   */
  revealedAt?: number | null;
  /**
   * The "But wait…" reveal, stepped by the host: index -1 is the title card,
   * then one team's mission at a time (in team order), then the wall of all of
   * them. stamped: teams the host has marked passed or failed on the TV.
   */
  reveal?: { index: number; stamped: string[] } | null;
}

/** Starter missions for the host to replace with their own. */
export const STARTER_MISSIONS = [
  "Get three different people to say \"Merry Christmas\" to you before lunch.",
  "Work the word \"reindeer\" into five different conversations.",
  "Get someone to swap seats with you, without asking them to.",
  "Convince someone you met a celebrity this week.",
  "Get someone to sing a line of a Christmas song.",
  "Get someone to take a selfie with you.",
];

export function freshMissions(s: { nextId: number }): MissionsState {
  return {
    list: STARTER_MISSIONS.map((text) => ({ id: `m${s.nextId++}`, text })),
    autoOnJoin: false,
    assigned: {},
  };
}

export function freshStage(): StageState {
  return { screen: "teams", activityId: null, timer: null };
}

// ---------------------------------------------------------------------------
// Test guests fill in the survey too, so a rehearsal can try every question
// type: made-up baby and oldest photos (drawn by the server, ids start
// "test-"), two secret facts and a screen time each.

const TEST_FACTS = [
  "Once got lost in IKEA for over an hour.",
  "Has never seen a single Star Wars film.",
  "Can recite the alphabet backwards in under ten seconds.",
  "Was in a school musical as a talking tree.",
  "Has eaten a whole Christmas pudding alone.",
  "Once met a famous cricketer at a petrol station.",
  "Is secretly scared of seagulls.",
  "Has been to five countries in one week.",
  "Can't whistle at all.",
  "Won a pie-eating contest at age twelve.",
  "Still has their first ever phone.",
  "Once fell asleep at a concert, front row.",
  "Has a tattoo nobody here has seen.",
  "Learned to drive in a paddock.",
  "Has never been on a plane.",
  "Once sang the national anthem at a footy game.",
];

/** A small number from a string, so a test guest's made-up answers stay the same. */
function seed(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** Gives a test guest survey answers and photos, if they don't have them yet. */
export function fillTestSurvey(pl: ServerPlayer, now: number, survey?: SurveyConfig): void {
  if (!pl.isTest) return;
  pl.snaps ??= { baby: `test-baby-${pl.id}`, oldest: `test-oldest-${pl.id}` };
  // The host's own questions too. Stand-ins for real guests keep exactly the real guest's answers.
  const fillCustom = () => {
    if (pl.standInFor || !survey) return;
    for (const q of survey.custom) {
      if (q.kind === "photo") pl.snaps![q.id] ??= `test-${q.id}-${pl.id}`;
      else if (pl.answers) (pl.answers.custom ??= {})[q.id] ??= TEST_MEMORIES[(seed(pl.id) + q.id.length) % TEST_MEMORIES.length];
    }
  };
  if (pl.answers) {
    fillCustom();
    return;
  }
  const n = seed(pl.id);
  const a = TEST_FACTS[n % TEST_FACTS.length];
  const b = TEST_FACTS[(n >>> 8) % TEST_FACTS.length] === a ? TEST_FACTS[(n + 1) % TEST_FACTS.length] : TEST_FACTS[(n >>> 8) % TEST_FACTS.length];
  pl.answers = {
    dish: "Test dish",
    category: "other",
    dietary: "",
    facts: [
      { id: `${pl.id}-f1`, text: a },
      { id: `${pl.id}-f2`, text: b },
    ],
    completedAt: now,
    updatedAt: now,
    screenMinutes: 20 + (n % 400),
  };
  fillCustom();
}

const TEST_MEMORIES = [
  "The year the pudding caught fire",
  "Building a fort out of all the wrapping paper",
  "Cricket on the beach after lunch",
  "Staying up to hear Santa on the roof",
  "The power going out right before the roast",
  "Singing carols in the car all the way to Gran's",
];

/** In a rehearsal: test guests, plus the real guests picked to play (hosts play as players then). */
export function playsInRehearsal(s: ServerState, pl: ServerPlayer): boolean {
  return !!s.rehearsal && (pl.isTest || !!s.rehearsal.playerIds?.includes(pl.id));
}

/** Earlier starting rules (6 December 2026), replaced if nobody has edited them. */
/** The starting rules before the team-answer rules were spelled out (8 Dec 2026). */
const RULES_BEFORE_TEAM_ANSWERS = [
  "The TV draws the teams. No swapping, no complaints.",
  "Four quiz rounds of 10 questions. Answer on your phones: usually one answer per team, sometimes everyone on their own.",
  "Between the quiz rounds, three Beat the House games. The hosts play too.",
  "The House matches the lowest team's score in every quiz round, and wins any tie.",
  "To play, set up Friendsmas on your phone. iPhone: in Safari tap Share, Add to Home Screen, open Friendsmas from there and tap Turn on notifications. Android: tap Turn on notifications.",
  "The leaderboard is revealed between rounds. Some points stay secret until then.",
  "If the House finishes top, the House wins Friendsmas. Don't let that happen.",
  "The hosts' decision is final.",
];

/** The 11 starting rules before they were cut to 8 so they fit on the TV (12 Dec 2026). */
const RULES_BEFORE_EIGHT = [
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
const WHOS_WHO = RULES_BEFORE_EIGHT.findIndex((r) => r.startsWith("Who's who?"));
/** The same, with the two wordings the Who's who? rule had for a few hours on 12 Dec 2026. */
const RULES_BEFORE_EIGHT_VARIANTS = [" For secret facts, nothing is revealed until every team has had its turn.", " Nothing is revealed until every team has had its turn."].map((extra) =>
  RULES_BEFORE_EIGHT.map((r, i) => (i === WHOS_WHO ? r + extra : r)),
);

const OLD_DEFAULT_RULES: string[][] = (() => {
  const DEFAULT_RULES = RULES_BEFORE_TEAM_ANSWERS;
  const missions = "Everyone has a secret mission on their phone. Pull it off unnoticed for 5 bonus points. Get caught and it fails.";
  const notify =
    "Turn on notifications so your mission reaches you. iPhone: in Safari tap Share, Add to Home Screen, open Friendsmas from there and tap Turn on notifications. Android: just tap it.";
  const setUp = DEFAULT_RULES.findIndex((r) => r.startsWith("To play, set up Friendsmas"));
  const without = DEFAULT_RULES.filter((_, i) => i !== setUp);
  const first = [...without.slice(0, setUp), missions, ...without.slice(setUp)];
  const second = [...without.slice(0, setUp), missions, notify, ...without.slice(setUp)];
  return [first, second, RULES_BEFORE_TEAM_ANSWERS, RULES_BEFORE_EIGHT, ...RULES_BEFORE_EIGHT_VARIANTS];
})();

/** Fills in fields added after an event was first created. */
export function migrate(s: ServerState): ServerState {
  s.activities ??= [];
  s.ledger ??= [];
  s.snapshots ??= [];
  s.snapshotSeq ??= 0;
  s.blackout ??= false;
  s.finalShown ??= null;
  s.stage ??= freshStage();
  s.quiz ??= freshQuiz();
  s.agenda ??= [];
  s.rules ??= [...DEFAULT_RULES];
  // Rules nobody has edited yet pick up the latest starting set.
  if (OLD_DEFAULT_RULES.some((old) => JSON.stringify(old) === JSON.stringify(s.rules))) s.rules = [...DEFAULT_RULES];
  // Missions are per team now: drop any held by a guest (from when they were per guest).
  s.missions.assigned = Object.fromEntries(Object.entries(s.missions.assigned ?? {}).filter(([id]) => !s.players.some((p) => p.id === id)));
  for (const a of Object.values(s.missions.assigned)) a.seenBy ??= [];
  // Who's who? questions never have a picture of their own (one could be picked before).
  for (const a of s.activities) for (const q of a.questions ?? []) if (q.type === "match" && q.imageId) q.imageId = null;
  // Test guests from before they filled in the survey.
  if (s.settings) s.settings.survey = normaliseSurvey(s.settings.survey);
  // Odds came later: the original Friendsmas had them; other events start without.
  if (s.settings) s.settings.odds ??= defaultSettings(s.slug).odds;
  // A written answer from before there could be several.
  for (const pl of s.players) if (pl.answers?.memory && !pl.answers.custom?.memory) (pl.answers.custom ??= {}).memory = pl.answers.memory;
  for (const pl of s.players) fillTestSurvey(pl, Date.now(), (s.settings ?? defaultSettings(s.slug)).survey);
  s.rulesShown ??= 0;
  // Fewer rules than the TV had reached (the rules were cut): stop at the last one.
  if (s.rulesShown > s.rules.length) s.rulesShown = s.rules.length;
  s.missions ??= freshMissions(s);
  s.prize ??= { trophyImageId: null, pastWinners: [] };
  s.openJoin ??= true;
  // The separate hall of fame screen was folded into the welcome slideshow.
  if ((s.stage.screen as string) === "gallery") s.stage = { screen: "welcome", activityId: null, timer: null };
  s.memories ??= [];
  s.videos ??= [];
  s.video ??= null;
  s.videoSeq ??= 0;
  // Block 4: teams type their own names; suggestions and mottos are gone.
  delete (s as { offeredNames?: unknown }).offeredNames;
  for (const t of s.teams) {
    const old = t as ServerTeam & { motto?: unknown; suggestions?: unknown; rerollUsed?: unknown };
    delete old.motto;
    delete old.suggestions;
    delete old.rerollUsed;
  }
  ensureRunSheet(s, s.createdAt);
  s.settings ??= defaultSettings(s.slug);
  s.mashNames ??= [...DEFAULT_MASH_NAMES];
  for (const a of s.activities) {
    // Face mash questions written before the names list picked guests by id: turn them into names.
    for (const q of a.questions ?? []) {
      const legacy = q as Question & { pickIds?: string[] };
      if (legacy.pickIds && !q.pickNames?.length) {
        q.pickNames = legacy.pickIds.map((id) => s.players.find((p) => p.id === id)?.name).filter((n): n is string => !!n);
      }
      delete legacy.pickIds;
    }
    a.format ??= "live";
    a.speedBonus ??= 0;
    a.questionSeconds ??= 30;
    a.questions ??= [];
    a.pollKind ??= "general";
    a.foolBonus ??= 0;
    a.polls ??= [];
  }
  return s;
}

/** The running order: four quiz rounds with a Beat the House round between each. */
export const RUN_SHEET_PLAN = ["round", "house", "round", "house", "round", "house", "round"] as const;

/** Creates the run sheet's empty slots, once. Activities made before it stay as extras. */
export function ensureRunSheet(s: ServerState, now: number): void {
  if (s.runSheet) {
    s.runSheet = s.runSheet.filter((id) => s.activities.some((a) => a.id === id));
    return;
  }
  let round = 0;
  let house = 0;
  s.runSheet = (s.slug ? NEW_EVENT_PLAN : FRIENDSMAS_PLAN).map((slot) => makeSlot(s, slot, slot === "round" ? ++round : ++house, now));
}

/** A new, empty quiz round or Beat the House game for the running order (added to the activities). */
export function makeSlot(s: ServerState, slot: "round" | "house", n: number, now: number): string {
  {
    const isRound = slot === "round";
    const a: Activity = {
      id: newId(s, "a"),
      name: isRound ? `Round ${n}` : `Beat the House ${n}`,
      format: isRound ? "quiz" : "live",
      kind: "team",
      scoring: isRound ? "perCorrect" : "judged",
      placements: [5, 3, 1],
      perCorrect: 1,
      description: "",
      timerSeconds: 0,
      resultsShown: false,
      createdAt: now,
      speedBonus: 0,
      questionSeconds: 30,
      questions: [],
      pollKind: "general",
      foolBonus: 0,
      polls: [],
      videoId: null,
      clips: [],
      house: isRound ? null : { direction: "high", teamPoints: 5, housePoints: 5, houseScore: null, teamScores: {}, settled: false },
    };
    s.activities.push(a);
    return a.id;
  }
}

export function freshDraw(revealMode: RevealMode = "live", oddFallback: OddFallback | null = null): DrawState {
  return { phase: "draft", revealMode, oddFallback, events: [], step: 0, lastStepAt: null, lockedAt: null };
}

export function freshState(now: number, slug?: string): ServerState {
  const s: ServerState = {
    ...(slug ? { slug } : {}),
    schema: 1,
    version: 0,
    eventCode: randomCode(10),
    createdAt: now,
    players: [],
    teams: [],
    draw: freshDraw(),
    naming: { phase: "idle", deadline: null },
    intermission: false,
    hostTokens: [],
    nextId: 1,
    activities: [],
    ledger: [],
    snapshots: [],
    snapshotSeq: 0,
    blackout: false,
    stage: freshStage(),
    quiz: freshQuiz(),
    agenda: [],
    missions: { list: [], autoOnJoin: false, assigned: {} },
    prize: { trophyImageId: null, pastWinners: [] },
    openJoin: true,
    memories: [],
    videos: [],
    video: null,
    videoSeq: 0,
  };
  s.missions = freshMissions(s);
  if (slug) {
    // A new event: its own rules and running order, and no face mash names
    // (those were the original event's friends).
    s.settings = defaultSettings(slug);
    s.mashNames = [];
    s.keepTogether = [];
    ensureRunSheet(s, now);
    const shape = (x: "round" | "house") => NEW_EVENT_PLAN.filter((y) => y === x).length;
    s.rules = suggestedRules(s.settings.name, shape("round"), shape("house"), s.settings.missions);
  }
  return s;
}

/** The event's settings (filled in for events from before they were stored). */
export function settingsOf(s: ServerState): EventSettings {
  return (s.settings ??= defaultSettings(s.slug));
}

export function newId(state: ServerState, prefix: string): string {
  return `${prefix}${state.nextId++}`;
}

/** A vote on a game's own screen: who's most likely to win it, which sets the odds. */
export interface GameOddsVote {
  phase: "open" | "closed";
  /** Player id → team id or the House. */
  votes: Record<string, string>;
  tiers: OddsTier[];
  endsAt: number | null;
}
