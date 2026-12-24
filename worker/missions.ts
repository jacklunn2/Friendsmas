// Secret missions (Block 4): one per team, drawn at random from the host's
// list, never repeated, so the two of them can work together. Missions go out
// once the teams are drawn. A mission lives only on its team's phones and in
// the control room until the finale reveal. "Completed" adds +5 to the team
// (off the leaderboard until the finale's "But wait…" reveal); "Noticed" fails
// it and voids that +5 if it was already given. Nothing is ever deleted.

import {
  MAX_MISSIONS,
  MISSION_MAX,
  MISSION_POINTS,
  teamDisplayName,
  type HostMissionsView,
  type MissionRevealRow,
  type MyMissionView,
} from "../shared/types";
import { findPlayer, findTeam, requireComplete, str, UserError, type Handler } from "./common";
import { pick } from "./random";
import { award } from "./scoring";
import { newId, settingsOf, type MissionAssignment, type ServerState, type ServerTeam } from "./state";

function findMission(s: ServerState, id: unknown) {
  const m = s.missions.list.find((x) => x.id === id);
  if (!m) throw new UserError("That mission no longer exists.");
  return m;
}

/** Assignments for teams that still exist (a reset draw leaves old ones behind). */
function live(s: ServerState): [string, MissionAssignment][] {
  return Object.entries(s.missions.assigned).filter(([teamId]) => s.teams.some((t) => t.id === teamId));
}

function heldBy(s: ServerState, missionId: string): string | null {
  return live(s).find(([, a]) => a.missionId === missionId)?.[0] ?? null;
}

/** Missions no team holds. */
function unused(s: ServerState) {
  const taken = new Set(live(s).map(([, a]) => a.missionId));
  return s.missions.list.filter((m) => !taken.has(m.id));
}

function assignmentFor(s: ServerState, teamId: unknown): { team: ServerTeam; a: MissionAssignment } {
  const team = findTeam(s, teamId);
  const a = s.missions.assigned[team.id];
  if (!a) throw new UserError(`${teamDisplayName(team)} doesn't have a mission yet.`);
  return { team, a };
}

/** Voids the mission's +5, if it has one. */
function voidBonus(s: ServerState, a: MissionAssignment, now: number) {
  const e = a.entryId ? s.ledger.find((x) => x.id === a.entryId) : null;
  if (e && !e.voided) {
    e.voided = true;
    e.voidedAt = now;
  }
  a.entryId = null;
}

function give(s: ServerState, team: ServerTeam, missionId: string, now: number) {
  const old = s.missions.assigned[team.id];
  if (old) voidBonus(s, old, now);
  s.missions.assigned[team.id] = { missionId, status: "active", seen: false, seenBy: [], entryId: null, assignedAt: now };
}

/** Gives every team without a mission a random unused one. Returns how many got one and how many are still waiting. */
function handOut(s: ServerState, now: number): { given: number; short: number } {
  const waiting = s.teams.filter((t) => !s.missions.assigned[t.id]);
  let given = 0;
  for (const t of waiting) {
    const free = unused(s);
    if (!free.length) break;
    give(s, t, pick(free).id, now);
    given++;
  }
  return { given, short: waiting.length - given };
}

/** When the teams have just been drawn: hand out the missions, if the host turned that on. */
export function autoAssignMissions(s: ServerState, now: number): void {
  if (missionsOn(s) && s.missions.autoOnJoin && s.draw.phase === "complete") handOut(s, now);
}

/** True if this event has secret missions (the host can turn them off). */
export function missionsOn(s: ServerState): boolean {
  return settingsOf(s).missions;
}

/** Forgets every team's mission (used when starting fresh). The list stays. */
export function clearMissionAssignments(s: ServerState): void {
  s.missions.assigned = {};
  s.missions.revealedAt = null;
  s.missions.reveal = null;
}

/** Drops missions held by teams that no longer exist (after a draw is reset or a rehearsal ends). */
export function tidyMissions(s: ServerState): void {
  s.missions.assigned = Object.fromEntries(live(s));
}

// ---------------------------------------------------------------------------
// Views

function requireMissionsOn(s: ServerState): void {
  if (!missionsOn(s)) throw new UserError("Secret missions are turned off for this event. Turn them on under Event settings.");
}

export function myMissionView(s: ServerState, playerId: string | null): MyMissionView | null {
  if (!missionsOn(s)) return null;
  const pl = playerId ? s.players.find((p) => p.id === playerId) : undefined;
  const a = pl?.teamId ? s.missions.assigned[pl.teamId] : undefined;
  const m = a && s.missions.list.find((x) => x.id === a.missionId);
  if (!pl || !a || !m) return null;
  // The +5 stays a secret, even from the team, until the finale's missions reveal (or the final results).
  const entry = a.entryId ? s.ledger.find((e) => e.id === a.entryId) : null;
  const reveal = s.missions.reveal;
  const onTv = !reveal || reveal.stamped.includes(pl.teamId!) || !!s.snapshots.at(-1)?.final;
  const status = a.status === "completed" && !entry?.revealed && !(s.missions.revealedAt && onTv) ? "active" : a.status;
  return { text: m.text, status, seen: a.seenBy.includes(pl.id), noticedAt: a.status === "noticed" ? (a.noticedAt ?? null) : null };
}

export function hostMissionsView(s: ServerState): HostMissionsView {
  return {
    list: s.missions.list.map((m) => ({ ...m })),
    autoOnJoin: s.missions.autoOnJoin,
    assignments: (missionsOn(s) ? live(s) : []).map(([teamId, a]) => ({
      teamId,
      missionId: a.missionId,
      text: s.missions.list.find((m) => m.id === a.missionId)?.text ?? "(deleted mission)",
      status: a.status,
      seenBy: [...a.seenBy],
      entryId: a.entryId,
    })),
  };
}

/** Teams with a mission, in the order the reveal goes through them. */
function revealOrder(s: ServerState): ServerTeam[] {
  return s.teams.filter((t) => s.missions.assigned[t.id]);
}

/** The finale reveal, only while it's on the TV: every team's mission, in team order. Results show once the host stamps them. */
export function missionsRevealView(s: ServerState): MissionRevealRow[] | null {
  if (!missionsOn(s)) return null;
  if (s.stage.screen !== "missions") return null;
  const stamped = new Set(s.missions.reveal?.stamped ?? []);
  return revealOrder(s).map((t) => {
    const a = s.missions.assigned[t.id];
    const done = stamped.has(t.id);
    return { teamId: t.id, text: s.missions.list.find((m) => m.id === a.missionId)?.text ?? "", status: done ? a.status : "active", stamped: done };
  });
}

/** Puts the "But wait…" reveal on the TV: from the title card the first time, or where it was left. */
export function showMissionsReveal(s: ServerState, now: number): void {
  if (!revealOrder(s).length) throw new UserError("Hand out the secret missions first.");
  s.stage = { screen: "missions", activityId: null, timer: null };
  s.missions.revealedAt ??= now;
  s.missions.reveal ??= { index: -1, stamped: [] };
}

/** Passes (+5, hidden until now) or fails a team's mission. */
function setVerdict(s: ServerState, team: ServerTeam, a: MissionAssignment, passed: boolean, now: number): boolean {
  if (passed) {
    if (a.status === "completed") return false;
    const e = award(s, now, { teamId: team.id, playerId: null, activityId: null, points: MISSION_POINTS, reason: "Secret mission", kind: "bonus", placement: null });
    a.status = "completed";
    a.entryId = e.id;
    return true;
  }
  if (a.status === "noticed") return false;
  voidBonus(s, a, now);
  a.status = "noticed";
  a.noticedAt = now;
  return true;
}

// ---------------------------------------------------------------------------
// Actions

export const missionsHost: Record<string, Handler> = {
  "missions.add": (s, _a, p) => {
    const text = str(p, "text", { max: MISSION_MAX, label: "the mission" });
    if (s.missions.list.length >= MAX_MISSIONS) throw new UserError(`You can have up to ${MAX_MISSIONS} missions.`);
    s.missions.list.push({ id: newId(s, "m"), text });
    return { audit: ["missions.add", text] };
  },

  "missions.update": (s, _a, p) => {
    const m = findMission(s, p.id);
    m.text = str(p, "text", { max: MISSION_MAX, label: "the mission" });
    return { audit: ["missions.update", m.text] };
  },

  "missions.delete": (s, _a, p) => {
    const m = findMission(s, p.id);
    const holder = heldBy(s, m.id);
    if (holder) throw new UserError(`${teamDisplayName(findTeam(s, holder))} has this mission. Redraw theirs first.`);
    s.missions.list = s.missions.list.filter((x) => x.id !== m.id);
    return { audit: ["missions.delete", m.text] };
  },

  /** Hand the missions out by themselves the moment the teams are drawn. */
  "missions.auto": (s, _a, p, now) => {
    s.missions.autoOnJoin = p.on === true;
    autoAssignMissions(s, now);
    return { audit: ["missions.auto", s.missions.autoOnJoin ? "Missions handed out when the teams are drawn" : "Missions handed out by the host"] };
  },

  /** Gives every team that hasn't got one a random unused mission. */
  "missions.handOut": (s, _a, _p, now) => {
    requireMissionsOn(s);
    requireComplete(s);
    if (s.teams.every((t) => s.missions.assigned[t.id])) throw new UserError("Every team already has a mission.");
    const { given, short } = handOut(s, now);
    if (!given) throw new UserError(`Every mission is taken. Add ${short} more.`);
    return {
      data: { given, short },
      audit: ["missions.handOut", `Handed out ${given} team missions${short ? `; ${short} teams need more missions` : ""}`],
    };
  },

  /** A new random mission for one team. */
  "missions.redraw": (s, _a, p, now) => {
    requireMissionsOn(s);
    requireComplete(s);
    const team = findTeam(s, p.teamId);
    const current = s.missions.assigned[team.id]?.missionId;
    const free = unused(s).filter((m) => m.id !== current);
    if (!free.length) throw new UserError("There are no unused missions left. Add another first.");
    give(s, team, pick(free).id, now);
    return { audit: ["missions.redraw", `New mission for ${teamDisplayName(team)}`] };
  },

  /** The host chooses a team's mission. */
  "missions.assign": (s, _a, p, now) => {
    requireMissionsOn(s);
    requireComplete(s);
    const team = findTeam(s, p.teamId);
    const m = findMission(s, p.missionId);
    const holder = heldBy(s, m.id);
    if (holder === team.id) return { noChange: true };
    if (holder) throw new UserError(`${teamDisplayName(findTeam(s, holder))} already has that mission.`);
    give(s, team, m.id, now);
    return { audit: ["missions.assign", `${teamDisplayName(team)}'s mission changed`] };
  },

  "missions.remove": (s, _a, p, now) => {
    const { team, a } = assignmentFor(s, p.teamId);
    voidBonus(s, a, now);
    delete s.missions.assigned[team.id];
    return { audit: ["missions.remove", `Took back ${teamDisplayName(team)}'s mission`] };
  },

  "missions.complete": (s, _a, p, now) => {
    requireMissionsOn(s);
    requireComplete(s);
    const { team, a } = assignmentFor(s, p.teamId);
    if (!setVerdict(s, team, a, true, now)) return { noChange: true };
    return { data: { entryId: a.entryId }, audit: ["missions.complete", `${teamDisplayName(team)} completed their mission (+${MISSION_POINTS}, hidden until the finale)`] };
  },

  "missions.notice": (s, _a, p, now) => {
    requireMissionsOn(s);
    const { team, a } = assignmentFor(s, p.teamId);
    if (!setVerdict(s, team, a, false, now)) return { noChange: true };
    return { audit: ["missions.notice", `${teamDisplayName(team)}'s mission was noticed`] };
  },

  /** The "But wait…" reveal: the next team's mission (or, after the last one, the wall of them all). */
  "missions.revealNext": (s, _a, p) => {
    requireMissionsOn(s);
    const reveal = s.missions.reveal;
    if (s.stage.screen !== "missions" || !reveal) throw new UserError("The secret missions aren't on the TV.");
    const order = revealOrder(s);
    if (reveal.index >= order.length) return { noChange: true };
    if (p.at !== undefined && p.at !== reveal.index) throw new UserError("The reveal just moved on, probably from the other control room.");
    const current = order[reveal.index];
    if (current && !reveal.stamped.includes(current.id)) throw new UserError(`Mark ${teamDisplayName(current)}'s mission passed or failed first.`);
    reveal.index += 1;
    const next = order[reveal.index];
    return { audit: ["missions.revealNext", next ? `${teamDisplayName(next)}'s mission on the TV` : "Every mission on the TV"] };
  },

  /** During the reveal: the host decides the team's mission on the TV, and the stamp lands. Can be changed. */
  "missions.verdict": (s, _a, p, now) => {
    requireMissionsOn(s);
    const reveal = s.missions.reveal;
    if (s.stage.screen !== "missions" || !reveal) throw new UserError("The secret missions aren't on the TV.");
    const { team, a } = assignmentFor(s, p.teamId);
    const order = revealOrder(s);
    const at = order.findIndex((t) => t.id === team.id);
    if (at < 0 || at > reveal.index) throw new UserError(`${teamDisplayName(team)}'s mission isn't on the TV yet.`);
    const passed = p.passed === true;
    const changed = setVerdict(s, team, a, passed, now);
    const first = !reveal.stamped.includes(team.id);
    if (first) reveal.stamped.push(team.id);
    if (!changed && !first) return { noChange: true };
    return { audit: ["missions.verdict", `${teamDisplayName(team)}: mission ${passed ? `passed (+${MISSION_POINTS})` : "failed"}`] };
  },

  /** Back to "in progress", voiding any +5. */
  "missions.reset": (s, _a, p, now) => {
    const { team, a } = assignmentFor(s, p.teamId);
    if (a.status === "active") return { noChange: true };
    voidBonus(s, a, now);
    a.status = "active";
    return { audit: ["missions.reset", `${teamDisplayName(team)}'s mission is back in progress`] };
  },
};

export const missionsPlayer: Record<string, Handler> = {
  /** A guest has opened their team's mission (the control room shows who has). */
  "mission.seen": (s, actor) => {
    if (!actor.playerId) throw new UserError("Join the event first.");
    const pl = findPlayer(s, actor.playerId);
    const a = pl.teamId ? s.missions.assigned[pl.teamId] : undefined;
    if (!a) throw new UserError("Your team doesn't have a mission yet.");
    if (a.seenBy.includes(pl.id)) return { noChange: true };
    a.seenBy.push(pl.id);
    a.seen = true;
    return {};
  },
};
