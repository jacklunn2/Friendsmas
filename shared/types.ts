// Types shared by the Worker (server) and the React app (client).

export type PlayerStatus =
  | "expected" // on the guest list, hasn't joined yet
  | "joined" // has claimed their name on a phone
  | "pending" // joined with a new nickname, waiting for host approval
  | "excluded" // not taking part in the draw
  | "left"; // left early; stays on their team

import type { EventSettings, SurveyConfig } from "./events";
export type { EventSettings, SurveyConfig } from "./events";

export type OddFallback = "trio" | "solo";

/** How many people the draw aims to put in a team. */
export const TEAM_SIZE_MIN = 2;
export const TEAM_SIZE_MAX = 6;

/**
 * Team sizes for n players. Pairs (the original) need an odd-number choice
 * when n is odd, and return null until it's made. Bigger teams spread
 * everyone out so teams differ by at most one person.
 */
export function teamSizesFor(n: number, size: number, fallback: OddFallback | null): number[] | null {
  if (n < 2) return null;
  if (size <= 2) {
    if (n % 2 === 0) return Array(n / 2).fill(2);
    if (fallback === "trio") return n >= 3 ? [...Array((n - 3) / 2).fill(2), 3] : null;
    if (fallback === "solo") return [...Array((n - 1) / 2).fill(2), 1];
    return null;
  }
  const teams = Math.max(2, Math.round(n / size));
  const small = Math.floor(n / teams);
  const big = n % teams;
  return [...Array(big).fill(small + 1), ...Array(teams - big).fill(small)];
}

/** Says what the draw will make, like "4 teams (4, 4, 4 and 3)". */
export function teamShape(n: number, size: number, fallback: OddFallback | null): string | null {
  const sizes = teamSizesFor(n, size, fallback);
  if (!sizes) return null;
  if (size <= 2) {
    if (n % 2 === 0) return `${n / 2} pairs`;
    return fallback === "trio" ? `${(n - 3) / 2} pairs and a team of three` : `${(n - 1) / 2} pairs and one solo player`;
  }
  const list = sizes.join(", ").replace(/, (\d+)$/, " and $1");
  return sizes.every((x) => x === sizes[0]) ? `${sizes.length} teams of ${sizes[0]}` : `${sizes.length} teams (${list})`;
}
export type RevealMode = "live" | "finale";
export type DrawPhase = "draft" | "locked" | "revealing" | "complete";
export type NamingPhase = "idle" | "open" | "closed";
export type Role = "host" | "stage" | "player";

export type ActivityKind = "team" | "individual";
export type ScoringScheme = "placement" | "perCorrect" | "judged";
export type EntryKind = "award" | "bonus" | "penalty";
export type StageScreen = "teams" | "activity" | "quiz" | "results" | "standings" | "final" | "welcome" | "missions" | "poll" | "prize" | "house" | "rules";

/** The rules of the evening, shown on the TV one at a time before the draw. The host can rewrite them. */
export const DEFAULT_RULES = [
  "The TV draws the teams. No swapping, no complaints.",
  "Four quiz rounds, answered on your phones. Most questions take one answer per team: talk it over, and the last tap before time's up counts.",
  "Some questions are every person for themselves. Polls: everyone in the majority scores. Closest guess: closest scores for their team.",
  "Who's who? goes team by team, matching photos or facts from the other teams to names. Nothing is revealed until every team has had a go.",
  "Between rounds, three Beat the House games. The hosts play too. The House scores the same as the lowest team in each quiz round, and wins any tie.",
  "The leaderboard is revealed between rounds. If the House finishes top, the House wins Friendsmas. Don't let that happen.",
  "Set up Friendsmas on your phone and turn on notifications. iPhone: in Safari tap Share, Add to Home Screen, and open it from there.",
  "The hosts' decision is final.",
];
export const RULES_MAX = 8;

/** The public half of the event's notification key. The private half is the VAPID_PRIVATE_KEY secret. */
export const VAPID_PUBLIC_KEY = "BFzgd8nQJhqMQ2yC_yYsZI_SymcfePk4XFxKsEtaEAEiPEZ3IzoKcm-chMyfZb_T2Bp4yFINg1cKdN2MVP6Emw0";
export const RULE_MAX = 200;
export type ActivityFormat = "live" | "quiz" | "poll";
/** "section" is a divider: a title card on the TV between questions, never answered, numbered or scored. */
export type QuestionType = "choice" | "truefalse" | "number" | "text" | "poll" | "whowrote" | "facemash" | "match" | "section";
/** "Who's who?": what the survey items are: a built-in one, or the id of one of the host's own questions. */
export type MatchSource = string;
export const MATCH_SOURCES = ["baby", "oldest", "fact", "screen"] as const;
const BUILT_IN_LABEL: Record<string, string> = {
  baby: "Baby photos",
  oldest: "Oldest camera-roll photos",
  fact: "Secret facts",
  screen: "Screen times",
};
const BUILT_IN_PROMPT: Record<string, string> = {
  baby: "Whose baby photo is whose?",
  oldest: "Whose camera roll is this from?",
  fact: "Who wrote which secret fact?",
  screen: "Whose daily screen time is whose?",
};
/** What a "Who's who?" matches, for the host: "Baby photos", or the host's own question. */
export function matchSourceLabel(source: MatchSource, survey: SurveyConfig): string {
  return BUILT_IN_LABEL[source] ?? survey.custom.find((q) => q.id === source)?.prompt ?? "A removed survey question";
}
/** The starting question for a "Who's who?". */
export function matchSourcePrompt(source: MatchSource, survey: SurveyConfig): string {
  if (BUILT_IN_PROMPT[source]) return BUILT_IN_PROMPT[source];
  return survey.custom.find((q) => q.id === source)?.kind === "photo" ? "Whose photo is whose?" : "Who wrote which one?";
}
/** Every starting question a "Who's who?" might have, to tell whether the host has changed it. */
export const MATCH_DEFAULT_PROMPTS = [...Object.values(BUILT_IN_PROMPT), "Whose photo is whose?", "Who wrote which one?"];
/** "Who's who?": the most items one question can show. */
export const MAX_MATCH_ITEMS = 6;

/** One thing to match on a "Who's who?" question: a photo or a line of text. */
export interface MatchItemView {
  imageId: string | null;
  text: string | null;
}
/** Face mash: the most guests a mash can blend. */
export const MAX_MASH_GUESTS = 4;

/** Question types that can be answered by everyone on their own in a team round. */
export const SOLO_TYPES: QuestionType[] = ["poll", "number"];
/** A poll question's points for each vote with the majority (everyone votes on their own). */
export const POLL_POINTS = 1;

/** Face mash: one person's original photo, by their name in the mash. */
export interface MashOriginal {
  name: string;
  imageId: string;
}
/** The names teams pick from in a face mash. The host can change the list. */
export const DEFAULT_MASH_NAMES = ["Jack", "Fleur", "Arabella", "Tallulah", "Finn", "Harry", "Pat", "Amy", "Carissa", "Amber", "Callan", "Izzy", "Ned"];
export const MASH_NAME_MAX = 30;
export const MAX_MASH_NAMES = 40;
/** Question types where teams pick from a list worked out at the time (guests, teams or the host's options). */
export const VOTE_TYPES: QuestionType[] = ["poll", "whowrote"];
export type QuizPhase = "intro" | "open" | "closed" | "revealed";

export interface PublicPlayer {
  id: string;
  name: string;
  emoji: string;
  status: PlayerStatus;
  /** Only set once this player's team has been revealed to the viewer. */
  teamId: string | null;
  isTest: boolean;
  /** Photo version, or null if the guest hasn't added a photo. See photoUrl(). */
  photo: number | null;
  /** One of the hosts: part of the House, not a player. */
  house: boolean;
}

export interface PublicTeam {
  id: string;
  order: number;
  colour: string;
  badge: string;
  /** null until the team types a name. Display as "Team N" meanwhile. */
  name: string | null;
  memberCount: number;
  /** Members revealed so far, in reveal order. */
  memberIds: string[];
  /** The team photo (an image id: see imageUrl()), or null. */
  photo: string | null;
}

export interface RevealEventView {
  step: number;
  teamId: string;
  playerIds: string[];
  /** The last team is completed without a spin. */
  final: boolean;
}

export interface DrawView {
  phase: DrawPhase;
  revealMode: RevealMode;
  oddFallback: OddFallback | null;
  /** How many people the draw aims to put in a team (2: pairs). */
  teamSize: number;
  /** Number of reveal events already shown. */
  step: number;
  totalSteps: number;
  /** True when the next reveal is the final, no-spin one. */
  nextIsFinal: boolean;
  lastEvent: RevealEventView | null;
  /** Players still on the wheel, sorted by name. */
  pool: string[];
  /** True when this viewer is not shown results until the draw completes. */
  hidden: boolean;
}

export interface NamingView {
  phase: NamingPhase;
  deadline: number | null;
}

export interface ActivityView {
  id: string;
  name: string;
  /** "live": you score it as it's played. "quiz": questions answered on phones and marked automatically. */
  format: ActivityFormat;
  kind: ActivityKind;
  scoring: ScoringScheme;
  /** Points for 1st, 2nd, 3rd… when scoring is "placement". */
  placements: number[];
  /** Points per correct answer when scoring is "perCorrect". */
  perCorrect: number;
  description: string;
  /** Default length of the on-screen timer, or 0 for none. */
  timerSeconds: number;
  resultsShown: boolean;
  /** Quiz only: bonus for the fastest correct answer to each question (0 = off). */
  speedBonus: number;
  /** Quiz only: default seconds per question (0 = no timer). */
  questionSeconds: number;
  questionCount: number;
  /** Poll only: general polls, or "Who wrote this?" with the guests' secret facts. */
  pollKind: PollKind;
  /** "Who wrote this?" only: bonus for the writers who fool the most people. */
  foolBonus: number;
  /** A clip that plays on the TV, with sound, when the activity starts. */
  videoId: string | null;
  /** Clips linked to the activity, played by the host when they reach that point. */
  clips: string[];
  /** A photo shown on the TV while the activity is up. */
  imageId: string | null;
  /** An old activity outside the running order, tucked away in the control room. */
  hidden: boolean;
  /** A quiz round in the running order: the House scores the same as the lowest team. */
  houseMatchesLowest: boolean;
  /** A Beat the House round in the running order: the House plays the game too, scored like a team. */
  housePlays: boolean;
  /** "Beat the House" settings. The House's score itself is never sent to the TV or phones before the reveal. */
  house: HouseSettingsView | null;
}

/** A quiz question as the host edits it. Never sent to guests or the TV. */
export interface QuestionView {
  id: string;
  type: QuestionType;
  /** Polls: the Beat the House game this poll secretly sets the odds for (host only). */
  oddsFor: string | null;
  /** The odds tiers, favourites first. */
  oddsTiers: OddsTier[] | null;
  /** Out in the open (not secret): explains the game and the odds, shows the odds at the reveal, no points. */
  oddsOpen: boolean;
  prompt: string;
  /** Multiple choice: the options in display order. */
  options: string[];
  /** Multiple choice and true/false: the index of the right option (true = 0, false = 1). */
  correctIndex: number;
  /** Closest number: the right answer. */
  numberAnswer: number | null;
  /** Typed answer: every accepted answer. */
  accepted: string[];
  imageId: string | null;
  /** A clip that plays on the TV when the question opens. */
  videoId: string | null;
  /** "What happens next?": the clip freezes this many seconds in for the question, and plays on at the reveal (null = plays first, whole). */
  videoPause: number | null;
  /** Section dividers: the line under the title. */
  subtitle: string;
  /** Multiple choice: a clip for each option ("" for none), all playing side by side on the TV. */
  optionClips: string[];
  /** Multiple choice with clips: freeze them all this many seconds in (null = play on); they play on at the reveal. */
  clipPause: number | null;
  /** Poll: what teams vote between. */
  optionsKind: PollOptionsKind;
  /** "Who wrote this?": the guest's secret fact it uses. */
  factId: string | null;
  /** Face mash: the names of the people blended into the photo, from the face mash names list. (Any celebrity's spellings are in `accepted`.) */
  pickNames: string[];
  /** Face mash: extra points for getting every face right. */
  bonus: number | null;
  /** Polls and "Closest to" in a team round: everyone answers on their own phone. */
  solo: boolean;
  /** "Who's who?": what's shown, and how many. */
  matchSource: MatchSource;
  matchCount: number;
  /** Face mash, older questions: one photo shown at the reveal. New questions use `originals`. */
  answerImageId: string | null;
  /** Face mash: each person's original photo, shown above their name at the reveal. */
  originals: MashOriginal[];
  /** Overrides the quiz's points per correct answer. */
  points: number | null;
  /** Overrides the quiz's seconds per question; 0 = no timer. */
  seconds: number | null;
  notes: string;
  fact: string;
}

/** The question as guests and the TV see it while it's open: no answer. */
export interface LiveQuestion {
  id: string;
  /** The question's number, counting only questions (not section dividers). */
  number: number;
  /** Section dividers: the line under the title (null for questions). */
  subtitle: string | null;
  type: QuestionType;
  prompt: string;
  options: string[];
  /** Polls and "Who wrote this?": what teams pick between. */
  choices: PollOptionView[] | null;
  optionsKind: PollOptionsKind | null;
  /** Face mash: how many names to pick, the names to pick from, and whether there's a celebrity to type. */
  mash: { guests: number; names: string[]; celebrity: boolean } | null;
  imageId: string | null;
  /** Multiple choice: a clip for each option, side by side on the TV (null when there are none). */
  clips: { ids: string[]; pauseAt: number | null } | null;
  /** "What happens next?": the question's clip plays full screen, freezes at `pauseAt` for the question, and plays on at the reveal. */
  pausedClip: { id: string; pauseAt: number } | null;
  points: number;
  /** Who's who and face mash: extra points for getting every one right. */
  bonus: number | null;
  /** An open odds poll: the game it sets the odds for, and the tiers. */
  odds: { gameId: string; gameName: string; gameImageId: string | null; tiers: OddsTier[] } | null;
  /** Everyone answers on their own for this question, even in a team round. */
  solo: boolean;
  /** "Who's who?": the one team answering, the items (other teams' guests, in a random order) and the names to pick from. */
  match: {
    teamId: string;
    source: MatchSource;
    items: MatchItemView[];
    names: PollOptionView[];
    /** Every team takes a turn: which turn this is (from 1), how many in all, and who's next (null after the last). */
    turn: number;
    turns: number;
    nextTeamId: string | null;
    /** Teams that have had their turn, this one included. */
    playedTeamIds: string[];
    /** Nothing is revealed until every team has answered, then the answers go team by team. */
    held: boolean;
    /** After the reveal of a held question: the next team whose answers the TV will show (null when all are shown). */
    nextRevealTeamId: string | null;
  } | null;
}

export interface QuizResult {
  /** A team id (team quizzes) or a guest id (individual quizzes). */
  answererId: string;
  correct: boolean;
  /** What they answered, for closest-number and typed questions. */
  value: string | null;
  points: number;
  fastest: boolean;
  /** Face mash: how many of the people (and the celebrity) they got right, out of how many. */
  right?: number | null;
  total?: number | null;
}

export interface QuizView {
  activityId: string;
  kind: ActivityKind;
  phase: QuizPhase;
  /** 0-based index of the current question, or -1 before the first. */
  index: number;
  total: number;
  endsAt: number | null;
  /** The host paused the clock: how long is left (endsAt is null meanwhile). */
  pausedMs: number | null;
  question: LiveQuestion | null;
  /** Who has answered the current question. */
  answeredIds: string[];
  /** Only once the answer is revealed. */
  reveal: {
    answer: string;
    correctIndex: number | null;
    results: QuizResult[];
    /** Polls and "Who wrote this?": how many teams picked each choice. */
    counts: Record<string, number> | null;
    /** Polls: the most popular choice(s). */
    winners: string[];
    /** "Who wrote this?": the writer. */
    writerId: string | null;
    /** Face mash: the guests in it, their original photos, and any older single answer photo. */
    pickNames: string[];
    originals: MashOriginal[];
    answerImageId: string | null;
    /** "Who's who?": the guest behind each item, in order, and the team's pick for each ("" for none). */
    match: string[] | null;
    matchPicks: string[] | null;
    /** An open odds poll: the odds the votes set. */
    odds: OddsBoardView | null;
  } | null;
}

export interface MyQuizAnswer {
  value: string;
  byPlayerId: string;
}

/** The host's view of every answer to the current question, for marking. */
export interface HostQuizAnswer {
  answererId: string;
  value: string;
  byPlayerId: string;
  at: number;
  /** What automatic marking decided. "close" = a near miss to review. */
  auto: "correct" | "close" | "wrong";
  /** The host's decision, if any. Face mash: the decision on the celebrity. */
  override: boolean | null;
  correct: boolean;
  /** Points this answer earns. */
  points: number;
  /** Face mash: how it went, e.g. "2 of 2 friends, celebrity right". */
  detail: string | null;
  /** Face mash: how many right, out of how many. */
  right?: number | null;
  total?: number | null;
}

/** A face mash answer as phones send it and the server stores it. */
export interface MashAnswer {
  guests: string[];
  celebrity: string;
}

export interface TimerView {
  /** Set while running. */
  endsAt: number | null;
  /** Set while paused. */
  remainingMs: number | null;
  durationMs: number;
}

export interface StageStateView {
  screen: StageScreen;
  activityId: string | null;
  timer: TimerView | null;
}

export interface StandingsRow {
  teamId: string;
  points: number;
  /** 1-based; tied teams share a rank. */
  rank: number;
  tied: boolean;
  /** Points and rank at the previous reveal, if the team was on it. */
  prevPoints: number | null;
  prevRank: number | null;
  /** The final results, after the missions reveal: the team's secret mission points, shown as they're added. */
  missionPoints?: number | null;
}

export interface StandingsView {
  /** Increases with every reveal, so screens can replay the animation. */
  seq: number;
  at: number;
  final: boolean;
  /** Best first. */
  rows: StandingsRow[];
  /** The House's points and place. It wins ties. Null until The House plays. */
  house: { points: number; prevPoints: number | null; rank: number; prevRank: number | null } | null;
  /**
   * The final results are revealed one place at a time from the bottom: how
   * many places (the House counts as one) at the top are still hidden. Hidden
   * places aren't in rows or house at all. 0 when everything is showing.
   */
  hiddenAbove: number;
}

export interface ResultsView {
  activityId: string;
  /** Points each team earned in the activity, best first. Only revealed points. */
  rows: { teamId: string; points: number; rank: number; earners: { playerId: string; points: number }[] }[];
  /** The House's points in this activity, if it scored. */
  house: number | null;
}

export interface PublicView {
  /** The event's name, date, survey questions and whether it has secret missions. */
  settings: EventSettings;
  version: number;
  serverTime: number;
  eventCode: string;
  players: PublicPlayer[];
  teams: PublicTeam[];
  draw: DrawView;
  naming: NamingView;
  intermission: boolean;
  /** The TV picture size as a percentage of the screen (smaller if the TV crops its edges). */
  tvFit: number;
  /** The odds vote on the game on the TV, while it's open (counts only, never who voted for whom). */
  oddsVote: OddsVoteView | null;
  activities: ActivityView[];
  stage: StageStateView;
  /** The last revealed leaderboard, or null before the first reveal. */
  standings: StandingsView | null;
  /** While on, standings are kept secret until the final reveal. */
  blackout: boolean;
  /** The "But wait…" reveal: -1 the title card, then each team's mission in turn, then (at the number of missions) the wall. Null when it isn't on. */
  missionsStep: number | null;
  /** Teams whose mission the host has marked on the TV during the reveal. */
  missionsStamped: string[];
  /** Results of the activity on the TV, when the TV is showing results. */
  results: ResultsView | null;
  /** The quiz on the TV, if any. */
  quiz: QuizView | null;
  /** The poll on the TV, if any. */
  poll: PollView | null;
  /** True: guests can type their own nickname and join straight away, without the host's approval. */
  openJoin: boolean;
  /** A rehearsal with test guests is running. */
  rehearsal: boolean;
  /** Real guests (and hosts) playing in the rehearsal. */
  rehearsalIds: string[];
  /** The day's running order, written by the host, for the welcome screen. */
  agenda: AgendaItem[];
  /** The rules of the evening, and how many are showing on the TV so far. */
  rules: string[];
  rulesShown: number;
  prize: PrizeView;
  /** A clip playing on the TV, over whatever screen is showing. */
  video: VideoPlayback | null;
  /** When the host last asked the TV to test its sound. */
  soundTestAt: number | null;
  /** The House-vs-teams face-off, while it's on the TV. */
  houseReveal: HouseRevealView | null;
}

export interface AgendaItem {
  id: string;
  time: string;
  item: string;
}
export interface PastWinner {
  id: string;
  imageId: string;
  /** e.g. "2025: The Sprouts (Ava & Ben)" */
  caption: string;
}
export const CAPTION_MAX = 80;
export const MAX_PAST_WINNERS = 30;
/** Photos from past Friendsmases, shown as a slideshow on the welcome screen. */
export const MAX_MEMORIES = 80;

export interface Memory {
  id: string;
  imageId: string;
  caption: string;
}

/** The grand prize: the trophy photo and the hall of fame. */
export interface PrizeView {
  trophyImageId: string | null;
  pastWinners: PastWinner[];
}

// ---------------------------------------------------------------------------
// Videos (Block 4). Stored in the event's own storage, in chunks.

export const VIDEO_MAX_BYTES = 80 * 1024 * 1024;
export const VIDEO_TOTAL_MAX_BYTES = 1024 * 1024 * 1024;
/** Each upload request carries one chunk; each chunk is one stored row. */
export const VIDEO_CHUNK_BYTES = 1_500_000;
export const VIDEO_TYPES = ["video/mp4", "video/webm", "video/quicktime"] as const;
export const VIDEO_NAME_MAX = 60;

export interface VideoInfo {
  id: string;
  name: string;
  size: number;
  type: string;
  /** From the browser that uploaded it; null if it couldn't tell. */
  durationMs: number | null;
  createdAt: number;
}

/** What the TV is playing. Position = positionMs + (now - since) while playing. */
export interface VideoPlayback {
  videoId: string;
  activityId: string | null;
  playing: boolean;
  positionMs: number;
  since: number;
  /** Changes on every play/restart, so the TV knows to start again. */
  seq: number;
}

export const MAX_ACTIVITY_CLIPS = 10;

/** Where this event's /api lives (set by the browser for events at their own address). */
let apiBase = "";
export function setApiBase(base: string): void {
  apiBase = base;
}

export function videoUrl(id: string, eventCode: string): string {
  return `${apiBase}/api/video/${id}?c=${eventCode}`;
}

export const AGENDA_TIME_MAX = 12;
export const AGENDA_ITEM_MAX = 60;
export const AGENDA_MAX_ITEMS = 14;

export interface MyTeamView extends PublicTeam {
  /** True when the host rejected the team's name and they may type a new one. */
  canRename: boolean;
}

export interface PlayerView extends PublicView {
  role: "player";
  me: PublicPlayer | null;
  /** This guest's own questionnaire answers, or null if they haven't done it. */
  myQuestionnaire: QuestionnaireView | null;
  /** This guest's survey photos (image ids). */
  mySnaps: Partial<Record<SnapKind, string>>;
  /** How many of this guest's phones get notifications. */
  myPushCount: number;
  /** The event can send notifications (its key is set up). */
  pushReady: boolean;
  /** This guest's secret mission. Never sent to anyone else. */
  myMission: MyMissionView | null;
  myTeam: MyTeamView | null;
  /** This guest's share of their team's points at the last reveal. */
  myPoints: number;
  /** Their vote on the open poll question, as an option key. */
  myPollVote: string | null;
  /** True while the fact on the TV is this guest's own (they sit it out). */
  myFactOnTv: boolean;
  /** Their (or their team's) answer to the open quiz question. */
  myQuizAnswer: MyQuizAnswer | null;
  /** Names to pick on the join screen. joined: already in, so tapping it gets them back in. */
  claimable: { id: string; name: string; joined?: boolean; emoji?: string }[];
  /** Dishes already on the menu, so a guest can say they're bringing one with someone. */
  menu: MenuItem[];
}

// ---------------------------------------------------------------------------
// Guest questionnaire (Block 4)

export type DishCategory = "main" | "side" | "dessert" | "drinks" | "other";
export const DISH_CATEGORIES: readonly DishCategory[] = ["main", "side", "dessert", "drinks", "other"];
export const DISH_CATEGORY_LABEL: Record<DishCategory, string> = {
  main: "Mains",
  side: "Sides",
  dessert: "Desserts",
  drinks: "Drinks",
  other: "Other",
};
/** Categories the food list warns about when nobody is bringing one. */
export const EXPECTED_CATEGORIES: readonly DishCategory[] = ["main", "side", "dessert", "drinks"];
export const DISH_MAX = 60;
/** How many dishes one guest can list. */
export const MAX_DISHES = 3;

/** One dish a guest is bringing. */
export interface DishView {
  id: string;
  dish: string;
  category: DishCategory;
  dietary: string;
  /** The host has left it off the welcome page's menu (say, someone else is bringing the same thing). */
  hidden: boolean;
}
export const DIETARY_MAX = 120;
export const FACT_MAX = 200;

/** The longest answer to an event's extra written question. */
export const MEMORY_MAX = 200;

/** Photo questions in the survey: "baby", "oldest", or the id of one of the host's own. Each is uploaded on its own, straight away. */
export type SnapKind = string;
/** A survey photo's name, for the host. */
export function snapLabel(kind: SnapKind, survey: SurveyConfig): string {
  if (kind === "baby") return "Baby photo";
  if (kind === "oldest") return "Oldest photo in their camera roll";
  return survey.custom.find((q) => q.id === kind)?.prompt ?? "Survey photo";
}
/** Daily average screen time, in minutes: at most 24 hours. */
export const SCREEN_MAX_MINUTES = 24 * 60;

/** "4h 30m" */
export function formatMinutes(m: number): string {
  const h = Math.floor(m / 60);
  const r = m % 60;
  return h ? (r ? `${h}h ${r}m` : `${h}h`) : `${r}m`;
}
export const MAX_FACTS = 3;

export interface SecretFact {
  id: string;
  text: string;
}

/** A guest's answers. Facts only ever go to the host and to the guest who wrote them. */
export interface QuestionnaireView {
  /** Every dish they're bringing. dish/category/dietary repeat the first, for older screens. */
  dishes: DishView[];
  dish: string;
  category: DishCategory;
  dietary: string;
  facts: SecretFact[];
  completedAt: number;
  /** Bringing someone else's dish with them: that guest's id. The dish fields then show their dish. */
  sharedWith: string | null;
  /** Daily average screen time this week, in minutes. Null on answers from before it was asked. */
  screenMinutes: number | null;
  /** Answers to the host's own written questions, by question id. */
  custom: Record<string, string>;
}

/** One dish on the TV's welcome menu. */
export interface MenuItem {
  playerId: string;
  dishId: string;
  dish: string;
  category: DishCategory;
  dietary: string;
  /** Guests bringing it with them (couples cooking together). */
  withIds: string[];
}

export interface FoodWarning {
  kind: "duplicate" | "missing";
  message: string;
  /** For duplicates: the guests bringing the same thing. */
  playerIds: string[];
}

// ---------------------------------------------------------------------------
// The House (Block 4)

/** The House's id in the ledger and on the leaderboard. It is never a team and can never win. */
export const HOUSE_ID = "house";
/** How the House is named where guests vote for it. */
export const HOUSE_LABEL = "🏠 The House";
export type HouseDirection = "high" | "low";

export interface HouseSettingsView {
  direction: HouseDirection;
  /** Points each team gets for beating the House. */
  teamPoints: number;
  /** Points the House takes if no team beats it. */
  housePoints: number;
  /** True once the House's score is set (it can't be changed after that). */
  locked: boolean;
  /** True once the face-off has been settled. */
  settled: boolean;
}

/** The host's private view: the House's score and the teams' scores so far. */
export interface HostHouseView {
  houseScore: number | null;
  teamScores: Record<string, number>;
}

/** The face-off on the TV. */
export interface HouseRevealView {
  activityId: string;
  direction: HouseDirection;
  houseScore: number;
  rows: { teamId: string; score: number | null; beat: boolean }[];
  teamPoints: number;
  housePoints: number;
  houseWins: boolean;
}

// ---------------------------------------------------------------------------
// Polls on phones (Block 4)

export type PollKind = "general" | "whowrote";
/** What guests vote between: each other (with photos), the teams, or the host's own options. */
export type PollOptionsKind = "players" | "teams" | "custom";
/** "winner": points to whoever (or whichever team) gets the most votes. "majority": points to everyone who voted with the majority. */
export type PollScoring = "winner" | "majority" | "none";
export const POLL_OPTIONS_KIND_LABEL: Record<PollOptionsKind, string> = { players: "Guests", teams: "Teams", custom: "Your own options" };
export const POLL_SCORING_LABEL: Record<PollScoring, string> = {
  winner: "Points for the winner",
  majority: "Points for voting with the majority",
  none: "Just for fun",
};

/** A poll question as the host edits it. */
export interface PollQuestionView {
  id: string;
  prompt: string;
  optionsKind: PollOptionsKind;
  /** Custom options only. */
  options: string[];
  scoring: PollScoring;
  points: number;
  /** "Who wrote this?": the secret fact this question uses. */
  factId: string | null;
  /** Overrides the activity's seconds per question; 0 = no timer. */
  seconds: number | null;
}

/** One thing to vote for. The key is a guest id, a team id, or the custom option's index. */
export interface PollOptionView {
  key: string;
  label: string;
}

export interface PollView {
  activityId: string;
  pollKind: PollKind;
  phase: QuizPhase;
  index: number;
  total: number;
  endsAt: number | null;
  /** The host paused the clock: how long is left (endsAt is null meanwhile). */
  pausedMs: number | null;
  question: {
    id: string;
    number: number;
    /** For "Who wrote this?", the secret fact (shown anonymously). */
    prompt: string;
    optionsKind: PollOptionsKind;
    options: PollOptionView[];
    scoring: PollScoring;
    points: number;
    /** "Who wrote this?": the writer sits this one out. */
    writerSitsOut: boolean;
  } | null;
  /** Who has voted on the current question. */
  answeredIds: string[];
  /** Only once revealed. */
  reveal: PollReveal | null;
}

export interface PollReveal {
  /** option key → number of votes */
  counts: Record<string, number>;
  /** voter id → option key */
  votes: Record<string, string>;
  /** The option keys with the most votes (several when tied). */
  winners: string[];
  /** "Who wrote this?": who wrote the fact, and who guessed right. */
  writerId: string | null;
  correctIds: string[];
  /** Points each guest earned on this question (voters, or a winning guest). */
  points: Record<string, number>;
}

/** The host's live view of the votes on the open question. */
export interface HostPollVote {
  voterId: string;
  key: string;
  at: number;
}

// ---------------------------------------------------------------------------
// Secret missions (Block 4)

export type MissionStatus = "active" | "completed" | "noticed";
export const MISSION_POINTS = 5;
export const MISSION_MAX = 200;
export const MAX_MISSIONS = 60;

export interface MissionDef {
  id: string;
  text: string;
}

/** A guest's own mission, on their phone only. */
export interface MyMissionView {
  text: string;
  /** "completed" only shows once its points have been revealed on the leaderboard. */
  status: MissionStatus;
  /** False until the guest first taps to reveal it. */
  seen: boolean;
  /** When the host marked it Noticed (null otherwise), so the phone can sound the alarm once. */
  noticedAt: number | null;
}

export interface MissionAssignmentView {
  teamId: string;
  missionId: string;
  text: string;
  status: MissionStatus;
  /** Which of the team have opened it on their phone. */
  seenBy: string[];
  /** The +5 in the ledger, while completed. */
  entryId: string | null;
}

export interface HostMissionsView {
  list: MissionDef[];
  autoOnJoin: boolean;
  assignments: MissionAssignmentView[];
}

/** The finale reveal of every mission. */
export interface MissionRevealRow {
  teamId: string;
  text: string;
  /** "active" until the host marks it on the TV (stamped). */
  status: MissionStatus;
  /** The host has marked it passed or failed during the reveal. */
  stamped: boolean;
}

export interface StageView extends PublicView {
  /** Photos from past Friendsmases, for the welcome screen slideshow. */
  memories: Memory[];
  /** Every mission and how it went, only while the missions reveal is on the TV. */
  missionsReveal: MissionRevealRow[] | null;
  /** The odds board, only while its game's intro is on the TV (and only once its poll has been played). */
  odds: OddsBoardView | null;
  role: "stage";
  /** The food everyone is bringing, for the welcome screen. */
  menu: MenuItem[];
  /** True when this stage was opened from a signed-in control room, so clicking the wheel spins it. */
  canSpin: boolean;
  /** Clips the TV should download ahead: those of the activity on now and the next one, so they start smoothly. */
  preloadVideos: string[];
}

export interface HostPlayer extends PublicPlayer {
  /** The host always sees team membership once teams exist. */
  hasDevice: boolean;
  /** Survey photos (image ids, usable in quiz questions). */
  snaps: Partial<Record<SnapKind, string>>;
  /** Notifications are turned on on at least one of their phones. */
  pushOn: boolean;
  joinedAt: number | null;
  rejoinCode: string | null;
  rejoinExpires: number | null;
}

export interface AuditEntry {
  at: number;
  action: string;
  detail: string;
  /** Which control room did it ("Jack", "Finn"), if it said. */
  by?: string | null;
}

export interface LedgerEntryView {
  id: string;
  at: number;
  teamId: string;
  playerId: string | null;
  activityId: string | null;
  points: number;
  reason: string;
  kind: EntryKind;
  /** 1-based placing, for placement awards. */
  placement: number | null;
  questionId: string | null;
  voided: boolean;
  /** False until the host reveals it (activity results or a standings reveal). */
  revealed: boolean;
}

/** A quiz round holds this many questions. */
export const ROUND_QUESTIONS = 10;

export interface HostView extends PublicView {
  role: "host";
  /** Each game's own odds vote, by game id. */
  gameOdds: Record<string, HostGameOddsView>;
  /** The day's running order: activity ids, quiz rounds and Beat the House rounds alternating. */
  runSheet: string[];
  /** Running order activities that can't move, and why ("it's on the TV", "it's been played"). */
  runSheetLocks: Record<string, string>;
  /** The names teams pick from in face mash questions. */
  mashNames: string[];
  /** Pairs of guests the draw keeps on different teams. */
  keepApart: [string, string][];
  /** Pairs the draw always puts on the same team. */
  keepTogether: [string, string][];
  roster: HostPlayer[];
  audit: AuditEntry[];
  /** How many control rooms are connected (you and Finn, say). */
  hostsOnline: number;
  /** The notification key (VAPID_PRIVATE_KEY) is set up, so notifications can be sent. */
  pushReady: boolean;
  /** TVs connected right now, and how many are running an old version (they need a reload). */
  tvs: { connected: number; outdated: number };
  spinCooldownUntil: number | null;
  /** Every score change, newest first. */
  ledger: LedgerEntryView[];
  /** Current totals including points not yet revealed. */
  liveTotals: Record<string, number>;
  /** True when the live totals differ from the last revealed leaderboard. */
  standingsStale: boolean;
  /** The finale's secret missions reveal has happened: mission points now count on the leaderboard. */
  missionsRevealed: boolean;
  /** Every quiz's questions, by activity. */
  questions: Record<string, QuestionView[]>;
  /** Answers to the current quiz question, for the presenter view. */
  quizAnswers: HostQuizAnswer[];
  /** "Who's who?" on the TV: the guest behind each item, for the host only. */
  quizMatchKey: string[] | null;
  /** Ids of questions already revealed, by activity. */
  revealedQuestions: Record<string, string[]>;
  /** Every guest's questionnaire answers, by guest id. Missing = not done yet. */
  questionnaires: Record<string, QuestionnaireView>;
  foodWarnings: FoodWarning[];
  missions: HostMissionsView;
  /** Every poll activity's questions, by activity. */
  polls: Record<string, PollQuestionView[]>;
  /** Votes on the open poll question, for the presenter view. */
  pollVotes: HostPollVote[];
  /** Every revealed poll: who voted for what, to look up later. */
  pollResults: PollResultView[];
  videos: VideoInfo[];
  /** Beat-the-House activities: the House's secret score and the teams' scores. */
  house: Record<string, HostHouseView>;
  /** Each Beat the House game with an odds-setting poll, by game id. */
  oddsGames: Record<string, HostOddsView>;
  /** The House's total, including points not yet revealed. */
  liveHouseTotal: number;
  memories: Memory[];
}

export type AnyView = PlayerView | StageView | HostView;

// ---------------------------------------------------------------------------
// Messages

export type ServerMessage =
  | { type: "state"; view: AnyView }
  | { type: "ok"; rid: string; data?: unknown }
  | { type: "error"; rid?: string; message: string }
  | { type: "welcome"; rid?: string; token: string; playerId: string }
  | { type: "unauthorized"; message: string };

/** Every client request carries an action name, a request id and a payload. */
export interface ClientRequest {
  a: string;
  rid: string;
  p?: Record<string, unknown>;
}

// ---------------------------------------------------------------------------
// Constants shared by both sides

/** The day of the event (local date). Before it, phones say "you're all set, see you on the day". */
export const EVENT_DATE = "2026-12-19";
export const EVENT_DATE_LABEL = "Saturday 19 December";

export const SPIN_MS = 11000;
export const FINAL_REVEAL_MS = 5600;
export const NAMING_MS = 120_000;
export const TEAM_NAME_MAX = 24;
export const NAME_MAX = 24;
export const ACTIVITY_NAME_MAX = 40;
export const REASON_MAX = 60;
export const MAX_POINTS = 1000;
export const UNDO_MS = 10_000;
export const QUESTION_MAX = 300;
export const OPTION_MAX = 120;
export const MAX_OPTIONS = 6;
export const IMAGE_MAX_BYTES = 1_500_000;
export const IMAGE_MAX_SIDE = 1600;
export const ANSWER_MAX = 80;

export const TEAM_COLOURS = [
  "#e2445c", // cranberry
  "#f2b544", // brass
  "#5cc4ea", // ice
  "#a77ce8", // plum
  "#f2803f", // tangerine
  "#5fd6a0", // mint
] as const;

export const TEAM_BADGES = ["🎄", "⭐", "🔔", "🎁", "❄️", "🦌"] as const;
export const EXTRA_BADGES = ["🍬", "🧦", "☃️", "🍪", "🎅", "🕯️", "🦘", "🏖️"] as const;

export const AVATARS = [
  "🎅", "🤶", "🧝", "🦌", "⛄", "🐧", "🦘", "🐨",
  "🎄", "⭐", "🔔", "🎁", "🍪", "🥧", "🍤", "🍉",
  "🏖️", "🕶️", "🎸", "🎳", "🦄", "🐙", "🦖", "🌵",
] as const;

export const PHOTO_SIZE = 360;
export const PHOTO_MAX_BYTES = 300_000;

export function photoUrl(p: { id: string; photo: number | null }, eventCode: string): string | null {
  return p.photo ? `${apiBase}/api/photo/${p.id}?v=${p.photo}&c=${eventCode}` : null;
}

export function teamDisplayName(team: { name: string | null; order: number }): string {
  return team.name ?? `Team ${team.order + 1}`;
}

export function ordinal(n: number): string {
  const v = n % 100;
  if (v >= 11 && v <= 13) return `${n}th`;
  return `${n}${["th", "st", "nd", "rd"][n % 10] ?? "th"}`;
}

export function placeLabel(row: { rank: number; tied: boolean }): string {
  return `${row.tied ? "=" : ""}${ordinal(row.rank)}`;
}

export function formatPoints(n: number): string {
  return `${n} ${Math.abs(n) === 1 ? "pt" : "pts"}`;
}

export function signed(n: number): string {
  return n > 0 ? `+${n}` : n < 0 ? `\u2212${Math.abs(n)}` : "0";
}

/** How an activity is scored, in words, e.g. "1st: 5 points · 2nd: 3 points". */
export function scoringSummary(a: Pick<ActivityView, "scoring" | "placements" | "perCorrect">): string {
  const pts = (n: number) => `${n} ${n === 1 ? "point" : "points"}`;
  if (a.scoring === "placement") return a.placements.map((p, i) => `${ordinal(i + 1)}: ${pts(p)}`).join(" · ");
  if (a.scoring === "perCorrect") return `${pts(a.perCorrect)} for every correct answer`;
  return "Points at the host's discretion";
}

export const OPTION_LETTERS = ["A", "B", "C", "D", "E", "F"] as const;

export function imageUrl(id: string, eventCode: string): string {
  return `${apiBase}/api/image/${id}?c=${eventCode}`;
}

/** The right answer, in words. */
export function answerText(q: Pick<QuestionView, "type" | "options" | "correctIndex" | "numberAnswer" | "accepted">): string {
  if (q.type === "choice") return `${OPTION_LETTERS[q.correctIndex] ?? "?"}: ${q.options[q.correctIndex] ?? ""}`;
  if (q.type === "truefalse") return q.correctIndex === 0 ? "True" : "False";
  if (q.type === "number") return q.numberAnswer === null ? "" : formatNumber(q.numberAnswer);
  if (q.type === "poll") return "The most popular answer scores";
  if (q.type === "whowrote") return "Whoever wrote it";
  if (q.type === "facemash") return q.accepted[0] ? `The guests in it + ${q.accepted[0]}` : "The guests in it";
  if (q.type === "match") return "Every team takes a turn, with a set from the other teams";
  return q.accepted[0] ?? "";
}

export function formatNumber(n: number): string {
  return n.toLocaleString("en-AU", { maximumFractionDigits: 6 });
}

export const QUESTION_TYPE_LABEL: Record<QuestionType, string> = {
  choice: "Multiple choice",
  truefalse: "True or false",
  number: "Closest to",
  text: "Exact answer",
  poll: "Poll",
  whowrote: "Who wrote this?",
  facemash: "Face mash",
  match: "Who's who? (team by team)",
  section: "Section divider",
};


// ---------------------------------------------------------------------------
// Odds: a poll in a quiz round secretly sets the odds for a later Beat the House game

/**
 * One band of the odds board, favourites first. places: how many places it
 * covers, counted from the top for tiers above the "everyone else" tier and
 * from the bottom for tiers below it. null: everyone else (at most one tier).
 */
export interface OddsTier {
  name: string;
  /** Points for winning the game from this tier. */
  bonus: number;
  places: number | null;
}

export const ODDS_TIERS_MAX = 5;
export const ODDS_NAME_MAX = 30;

export const ODDS_PRESETS: { label: string; tiers: OddsTier[] }[] = [
  {
    label: "Favourites, contenders, long shot",
    tiers: [
      { name: "Favourites", bonus: 2, places: 2 },
      { name: "Contenders", bonus: 4, places: null },
      { name: "Long shot", bonus: 6, places: 1 },
    ],
  },
  {
    label: "Favourite v the field",
    tiers: [
      { name: "Favourite", bonus: 1, places: 1 },
      { name: "The field", bonus: 4, places: null },
    ],
  },
  {
    label: "Big underdog payout",
    tiers: [
      { name: "Favourites", bonus: 1, places: 1 },
      { name: "In with a shot", bonus: 3, places: null },
      { name: "Long shots", bonus: 8, places: 2 },
    ],
  },
];

/** The odds for a game: each tier with who's in it (team ids, or HOUSE_ID). */
export interface OddsBoardView {
  activityId: string;
  /** Set out in the open (the poll said what it was for), not secretly. */
  open: boolean;
  tiers: { name: string; bonus: number; entrants: string[] }[];
}

export interface HostOddsView {
  /** The poll, and the quiz round it's in. */
  questionId: string;
  roundId: string;
  /** Has the poll been played (revealed)? No board until it has. */
  played: boolean;
  board: OddsBoardView | null;
  /** Votes for each team (and the House), once played. */
  votes: Record<string, number>;
  /** Is the poll's round still before the game in the running order? */
  inOrder: boolean;
}

/** A game's own odds vote, for the TV and phones. */
export interface OddsVoteView {
  gameId: string;
  gameName: string;
  phase: "open" | "closed";
  endsAt: number | null;
  tiers: OddsTier[];
  /** Who can vote (players on a team), and how many have. */
  voters: number;
  voted: number;
  /** What guests pick between: every team and the House. */
  choices: { key: string; label: string; teamId: string | null }[];
  /** Phones: this guest's vote ("" for none). */
  mine: string;
}

/** The control room's view of each game's own odds vote. */
export interface HostGameOddsView {
  /** "none": the vote hasn't started. */
  phase: "none" | "open" | "closed";
  tiers: OddsTier[];
  endsAt: number | null;
  voted: number;
  voters: number;
  votes: Record<string, number>;
}

/** A revealed poll, for the host to look up who voted for what. */
export interface PollResultView {
  activityName: string;
  questionId: string;
  /** The question's place in its round. */
  number: number;
  prompt: string;
  votes: number;
  /** Most votes first. */
  options: { label: string; voters: string[] }[];
}
