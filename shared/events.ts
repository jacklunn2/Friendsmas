// Events on this site. The original Friendsmas keeps its plain links
// (/host, /stage, /e/<code>) and its room; every other event lives under its
// own address, such as /familymas/host, with its own room, guests, photos and
// points. Events are listed in the registry (see worker/registry.ts), and each
// keeps its own settings: name, date, survey questions and secret missions.

/** The original event's room name. Never change this: its data lives there. */
export const LEGACY_EVENT = "friendsmas";

/** First parts of a path that belong to the app, so can't be an event's address. */
export const RESERVED_SLUGS = new Set([
  "host", "stage", "tv", "e", "admin", "api", "assets", "sounds", "icons", "sw.js", "manifest.webmanifest",
  "favicon.ico", "index.html", "icon-192.png", "icon-512.png", "apple-touch-icon.png", LEGACY_EVENT,
]);

/** An event's address: 3 to 30 lowercase letters, numbers or dashes. */
export function validSlug(slug: string): boolean {
  return /^[a-z0-9][a-z0-9-]{1,28}[a-z0-9]$/.test(slug) && !RESERVED_SLUGS.has(slug);
}

export interface SurveyConfig {
  /** What you're bringing to eat (and the menu on the TV). */
  dish: boolean;
  facts: boolean;
  baby: boolean;
  /** The oldest photo in your camera roll. */
  oldest: boolean;
  screen: boolean;
  /** The host's own questions: photos or written answers. */
  custom: CustomQuestion[];
}

/** A survey question the host wrote: a photo to upload, or a written answer. */
export interface CustomQuestion {
  /** Lowercase letters and numbers. "extra" and "memory" are the first two Familymas had. */
  id: string;
  kind: "photo" | "text";
  prompt: string;
}

export const MAX_CUSTOM_QUESTIONS = 8;
/** Built-in survey items, which a custom question's id can never be. */
export const BUILT_IN_ITEMS = ["baby", "oldest", "fact", "screen", "dish", "facts"];

/** Survey settings from any version: the two old extra questions become custom ones. */
export function normaliseSurvey(raw: unknown): SurveyConfig {
  const sv = (raw ?? {}) as Partial<SurveyConfig> & { extraPhoto?: string; memory?: string };
  const custom: CustomQuestion[] = Array.isArray(sv.custom)
    ? sv.custom.filter((q): q is CustomQuestion => !!q && typeof q.id === "string" && (q.kind === "photo" || q.kind === "text") && typeof q.prompt === "string")
    : [
        ...(sv.extraPhoto ? [{ id: "extra", kind: "photo" as const, prompt: sv.extraPhoto }] : []),
        ...(sv.memory ? [{ id: "memory", kind: "text" as const, prompt: sv.memory }] : []),
      ];
  return {
    dish: sv.dish !== false,
    facts: sv.facts !== false,
    baby: sv.baby !== false,
    oldest: sv.oldest !== false,
    screen: sv.screen !== false,
    custom,
  };
}

/** The photo questions guests answer: the baby and oldest photos if asked, then the host's own. */
export function photoQuestions(sv: SurveyConfig): { id: string; label: string }[] {
  return [
    ...(sv.baby ? [{ id: "baby", label: "A photo of you as a baby" }] : []),
    ...(sv.oldest ? [{ id: "oldest", label: "The oldest photo in your camera roll" }] : []),
    ...sv.custom.filter((q) => q.kind === "photo").map((q) => ({ id: q.id, label: q.prompt })),
  ];
}

export function textQuestions(sv: SurveyConfig): CustomQuestion[] {
  return sv.custom.filter((q) => q.kind === "text");
}

export interface EventSettings {
  name: string;
  /** The day of the event (YYYY-MM-DD). */
  date: string;
  survey: SurveyConfig;
  /** Secret missions: on phones, in the control room and in the finale. */
  missions: boolean;
  /** Odds for Beat the House games: odds votes and odds polls. */
  odds: boolean;
}

export const EVENT_NAME_MAX = 30;
export const SURVEY_PROMPT_MAX = 80;

export const FRIENDSMAS_SETTINGS: EventSettings = {
  name: "Friendsmas",
  date: "2026-12-19",
  survey: { dish: true, facts: true, baby: true, oldest: true, screen: true, custom: [] },
  missions: true,
  odds: true,
};

/** The original running order: four quiz rounds with a game between each. */
export const FRIENDSMAS_PLAN: ("round" | "house")[] = ["round", "house", "round", "house", "round", "house", "round"];
/** A new event's running order, until the host changes it. */
export const NEW_EVENT_PLAN: ("round" | "house")[] = ["round", "house", "round", "house", "round"];

/** Settings for an event made before settings were stored (Familymas). */
const SEEDED: Record<string, EventSettings> = {
  familymas: {
    name: "Familymas",
    date: "2026-12-25",
    survey: {
      dish: false,
      facts: true,
      baby: true,
      oldest: false,
      screen: false,
      custom: [
        { id: "extra", kind: "photo", prompt: "A photo from a past family Christmas" },
        { id: "memory", kind: "text", prompt: "Your favourite Christmas memory" },
      ],
    },
    missions: true,
    odds: false,
  },
};

/** The events made before the registry existed, so it can list them. */
export const SEEDED_EVENTS = Object.keys(SEEDED);

/** "my-event" → "My event". */
export function nameFromSlug(slug: string): string {
  const words = slug.replace(/-+/g, " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** The starting settings for an event (no address: the original Friendsmas). */
export function defaultSettings(slug?: string | null): EventSettings {
  if (!slug) return structuredClone(FRIENDSMAS_SETTINGS);
  if (SEEDED[slug]) return structuredClone(SEEDED[slug]);
  return {
    name: nameFromSlug(slug),
    date: "",
    survey: { dish: false, facts: true, baby: true, oldest: false, screen: false, custom: [] },
    missions: true,
    odds: false,
  };
}

const NUMBER = ["No", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten"];
const count = (n: number) => NUMBER[n] ?? String(n);

/** Starting rules for an event other than the original, for its running order. */
export function suggestedRules(name: string, rounds: number, games: number, missions: boolean): string[] {
  const roundWord = rounds === 1 ? "One quiz round" : `${count(rounds)} quiz rounds`;
  const gameLine =
    games === 0
      ? "The House scores the same as the lowest team in each quiz round, and wins any tie."
      : `Between rounds, ${count(games).toLowerCase()} Beat the House ${games === 1 ? "game" : "games"}. The House scores the same as the lowest team in each quiz round, and wins any tie.`;
  return [
    "The TV draws the teams. No swapping, no complaints.",
    `${roundWord}, answered on your phones. Most questions take one answer per team: talk it over, and the last tap before time's up counts.`,
    "Some questions are every person for themselves. Polls: everyone in the majority scores. Closest guess: closest scores for their team.",
    "Who's who? goes team by team, matching photos, facts or memories from the other teams to names. Nothing is revealed until every team has had a go.",
    gameLine,
    `The leaderboard is revealed between rounds. If the House finishes top, the House wins ${name}. Don't let that happen.`,
    missions
      ? `Set up ${name} on your phone and turn on notifications, so your team's secret mission reaches you. iPhone: in Safari tap Share, Add to Home Screen, and open it from there.`
      : `Set up ${name} on your phone and turn on notifications. iPhone: in Safari tap Share, Add to Home Screen, and open it from there.`,
    "The host's decision is final.",
  ];
}

/** True if these are rules the app wrote (nobody has edited them), for any of these shapes. */
export function rulesUnedited(rules: string[] | undefined, name: string, rounds: number, games: number): boolean {
  const now = JSON.stringify(rules);
  return [true, false].some((m) => JSON.stringify(suggestedRules(name, rounds, games, m)) === now);
}

/** The day, like "Friday 25 December" ("" if there's no date). */
export function dateLabel(date: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return "";
  return new Date(`${date}T12:00:00`).toLocaleDateString("en-AU", { weekday: "long", day: "numeric", month: "long" });
}
