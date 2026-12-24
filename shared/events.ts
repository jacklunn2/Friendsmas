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
  /** An extra photo question (its wording), or "" for none. */
  extraPhoto: string;
  /** An extra written question (its wording), or "" for none. */
  memory: string;
}

export interface EventSettings {
  name: string;
  /** The day of the event (YYYY-MM-DD). */
  date: string;
  survey: SurveyConfig;
  /** Secret missions: on phones, in the control room and in the finale. */
  missions: boolean;
}

export const EVENT_NAME_MAX = 30;
export const SURVEY_PROMPT_MAX = 80;

export const FRIENDSMAS_SETTINGS: EventSettings = {
  name: "Friendsmas",
  date: "2026-12-19",
  survey: { dish: true, facts: true, baby: true, oldest: true, screen: true, extraPhoto: "", memory: "" },
  missions: true,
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
      extraPhoto: "A photo from a past family Christmas",
      memory: "Your favourite Christmas memory",
    },
    missions: true,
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
    survey: { dish: false, facts: true, baby: true, oldest: false, screen: false, extraPhoto: "", memory: "" },
    missions: true,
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
