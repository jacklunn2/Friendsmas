// Events on this site. The original Friendsmas keeps its plain links
// (/host, /stage, /e/<code>) and its room; every other event lives under its
// own address, such as /familymas/host, with its own room, guests, photos and
// points. Each event's name, date, survey and running order are set here.

/** The original event's room name. Never change this: its data lives there. */
export const LEGACY_EVENT = "friendsmas";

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

export interface EventConfig {
  name: string;
  /** The day of the event (YYYY-MM-DD). */
  date: string;
  survey: SurveyConfig;
  /** The running order made for a new event: quiz rounds and Beat the House games. */
  plan: ("round" | "house")[];
  /** Starting rules for a new event (null: the original Friendsmas rules). */
  rules: string[] | null;
}

const FRIENDSMAS: EventConfig = {
  name: "Friendsmas",
  date: "2026-12-19",
  survey: { dish: true, facts: true, baby: true, oldest: true, screen: true, extraPhoto: "", memory: "" },
  plan: ["round", "house", "round", "house", "round", "house", "round"],
  rules: null,
};

/** Other events, by address. Adding one here gives it a fresh, empty room. */
export const OTHER_EVENTS: Record<string, EventConfig> = {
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
    plan: ["round", "house", "round", "house", "round"],
    rules: [
      "The TV draws the teams. No swapping, no complaints.",
      "Three quiz rounds, answered on your phones. Most questions take one answer per team: talk it over, and the last tap before time's up counts.",
      "Some questions are every person for themselves. Polls: everyone in the majority scores. Closest guess: closest scores for their team.",
      "Who's who? goes team by team, matching photos, facts or memories from the other teams to names. Nothing is revealed until every team has had a go.",
      "Between rounds, two Beat the House games. The House scores the same as the lowest team in each quiz round, and wins any tie.",
      "The leaderboard is revealed between rounds. If the House finishes top, the House wins Familymas. Don't let that happen.",
      "Set up Familymas on your phone and turn on notifications. iPhone: in Safari tap Share, Add to Home Screen, and open it from there.",
      "The host's decision is final.",
    ],
  },
};

export function isOtherEvent(slug: string | null | undefined): slug is string {
  return !!slug && Object.prototype.hasOwnProperty.call(OTHER_EVENTS, slug);
}

/** An event's settings, by address (null or unknown: the original Friendsmas). */
export function eventConfig(slug: string | null | undefined): EventConfig {
  return isOtherEvent(slug) ? OTHER_EVENTS[slug] : FRIENDSMAS;
}
