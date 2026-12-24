// Builds what each screen is allowed to see. Unrevealed draw results never
// leave the server: the stage, the host and the phones only receive what has
// already been revealed.

import { hostGameOddsView, hostOddsView, oddsVoteView, stageOddsView } from "./odds";
import { runSheetLock } from "./runsheet";
import { settingsOf } from "./state";
import type {
  ActivityView,
  ResultsView,
  AuditEntry,
  DrawView,
  HostView,
  PlayerView,
  PublicPlayer,
  PublicTeam,
  PublicView,
  StageView,
} from "../shared/types";
import { DEFAULT_MASH_NAMES, HOUSE_ID } from "../shared/types";
import { livePairs, liveTogether, revealedIds, spinCooldownUntil } from "./logic";
import { foodWarnings, menuView, questionnaireView } from "./guests";
import { hostMissionsView, missionsRevealView, myMissionView } from "./missions";
import { hostPollResults, hostPollVotes, isMyFact, myPollVote, pollQuestionView, pollView } from "./polls";
import { hostHouseView, houseRevealView } from "./house";
import { hostQuizAnswers, isMyFactInQuiz, liveMatch, myQuizAnswer, questionView, quizView } from "./quiz";
import { houseTotal, liveEntries, rank, standingsStale, standingsView, totalsFrom } from "./scoring";
import type { Activity, ServerPlayer, ServerState } from "./state";

export type Viewer =
  | { role: "host" }
  | { role: "stage" }
  | { role: "player"; playerId: string | null };

function hiddenFor(s: ServerState, viewer: Viewer): boolean {
  return viewer.role === "player" && s.draw.revealMode === "finale" && s.draw.phase !== "complete";
}

function publicPlayer(p: ServerPlayer, revealed: Set<string>): PublicPlayer {
  return {
    id: p.id,
    name: p.name,
    emoji: p.emoji,
    status: p.status,
    teamId: revealed.has(p.id) ? p.teamId : null,
    isTest: p.isTest,
    photo: p.photo ?? null,
    house: !!p.house,
  };
}

function base(s: ServerState, viewer: Viewer, now: number): PublicView {
  const hidden = hiddenFor(s, viewer);
  const revealed = hidden ? new Set<string>() : revealedIds(s);
  const { phase, events, step, revealMode, oddFallback } = s.draw;

  const teams: PublicTeam[] = s.teams.map((t) => ({
    id: t.id,
    order: t.order,
    colour: t.colour,
    badge: t.badge,
    name: t.name,
    memberCount: t.memberIds.length,
    memberIds: t.memberIds.filter((id) => revealed.has(id)),
    photo: t.photo ?? null,
  }));

  const onWheel = phase === "locked" || phase === "revealing";
  const pool =
    onWheel && !hidden
      ? s.players
          .filter((p) => p.teamId && !revealed.has(p.id))
          .sort((a, b) => a.name.localeCompare(b.name))
          .map((p) => p.id)
      : [];

  const last = step > 0 && !hidden ? events[step - 1] : null;
  const draw: DrawView = {
    phase,
    revealMode,
    oddFallback,
    teamSize: s.teamSize ?? 2,
    step: hidden ? 0 : step,
    totalSteps: events.length,
    nextIsFinal: events[step]?.final ?? false,
    lastEvent: last ? { step, teamId: last.teamId, playerIds: last.playerIds, final: last.final } : null,
    pool,
    hidden,
  };

  return {
    version: s.version,
    serverTime: now,
    eventCode: s.eventCode,
    players: s.players
      .filter((p) => p.status !== "pending")
      .map((p) => publicPlayer(p, revealed)),
    teams,
    draw,
    naming: { ...s.naming },
    intermission: s.intermission,
    settings: settingsOf(s),
    tvFit: s.tvFit ?? 100,
    oddsVote: oddsVoteView(s, viewer.role === "player" ? viewer.playerId : null),
    // Guests and the TV only learn about an activity once it's on the TV.
    activities: s.activities
      .filter((a) => viewer.role === "host" || a.id === s.stage.activityId || a.resultsShown)
      .map((a) => activityView(a, s)),
    stage: {
      screen: s.stage.screen,
      activityId: s.stage.activityId,
      timer: s.stage.timer ? { ...s.stage.timer } : null,
    },
    standings: standingsView(s),
    blackout: s.blackout,
    missionsStep: s.missions.reveal?.index ?? null,
    missionsStamped: [...(s.missions.reveal?.stamped ?? [])],
    results: resultsView(s),
    quiz: quizView(s, true),
    poll: pollView(s),
    openJoin: s.openJoin,
    rehearsal: !!s.rehearsal,
    rehearsalIds: [...(s.rehearsal?.playerIds ?? [])],
    agenda: s.agenda.map((a) => ({ ...a })),
    rules: [...(s.rules ?? [])],
    rulesShown: s.rulesShown ?? 0,
    video: s.video ? { ...s.video } : null,
    soundTestAt: s.soundTestAt ?? null,
    houseReveal: houseRevealView(s),
    prize: { trophyImageId: s.prize.trophyImageId, pastWinners: s.prize.pastWinners.map((w) => ({ ...w })) },
  };
}

function activityView(a: Activity, s: ServerState): ActivityView {
  return {
    houseMatchesLowest: a.format === "quiz" && !!s.runSheet?.includes(a.id),
    housePlays: housePlays(s, a.id),
    id: a.id,
    name: a.name,
    format: a.format ?? "live",
    speedBonus: a.speedBonus ?? 0,
    questionSeconds: a.questionSeconds ?? 30,
    // Questions only: section dividers aren't counted.
    questionCount: a.format === "poll" ? (a.polls?.length ?? 0) : (a.questions ?? []).filter((q) => q.type !== "section").length,
    pollKind: a.pollKind ?? "general",
    foolBonus: a.foolBonus ?? 0,
    videoId: a.videoId ?? null,
    clips: [...(a.clips ?? [])],
    imageId: a.imageId ?? null,
    hidden: !!a.hidden,
    house: a.house
      ? { direction: a.house.direction, teamPoints: a.house.teamPoints, housePoints: a.house.housePoints, locked: a.house.houseScore !== null, settled: a.house.settled }
      : null,
    kind: a.kind,
    scoring: a.scoring,
    placements: a.placements,
    perCorrect: a.perCorrect,
    description: a.description,
    timerSeconds: a.timerSeconds,
    resultsShown: a.resultsShown,
  };
}

function housePlays(s: ServerState, activityId: string): boolean {
  const a = s.activities.find((x) => x.id === activityId);
  return !!a?.house && a.format !== "quiz" && !!s.runSheet?.includes(a.id);
}

/** The activity's revealed points, while its results are on the TV. */
function resultsView(s: ServerState): ResultsView | null {
  if (s.stage.screen !== "results" || !s.stage.activityId) return null;
  const id = s.stage.activityId;
  const entries = s.ledger.filter((e) => e.activityId === id && !e.voided && e.revealed);
  const { teams, players } = totalsFrom(s, entries);
  const house = houseTotal(entries);
  return {
    activityId: id,
    // In Beat the House rounds the House plays too, so it's listed even with nothing.
    house: entries.some((e) => e.teamId === HOUSE_ID) || housePlays(s, id) ? house : null,
    rows: rank(teams, s.teams).map((r) => ({
      teamId: r.teamId,
      points: r.points,
      rank: r.rank,
      earners: (s.teams.find((t) => t.id === r.teamId)?.memberIds ?? [])
        .filter((pid) => players[pid])
        .map((pid) => ({ playerId: pid, points: players[pid] }))
        .sort((a, b) => b.points - a.points),
    })),
  };
}

export function stageView(s: ServerState, now: number, canSpin = false): StageView {
  return {
    ...base(s, { role: "stage" }, now),
    role: "stage",
    canSpin,
    menu: menuView(s),
    missionsReveal: missionsRevealView(s),
    odds: stageOddsView(s),
    memories: s.memories.map((m) => ({ ...m })),
    preloadVideos: preloadVideos(s),
  };
}

/**
 * The clips the TV should have downloaded before they're needed: everything
 * used by the activity on now (opening clip, linked clips, question clips) and
 * by the next one in the running order, plus whatever is playing.
 */
function preloadVideos(s: ServerState): string[] {
  const order = s.runSheet ?? [];
  const nowId = s.quiz.activityId ?? s.stage.activityId ?? null;
  const at = nowId ? order.indexOf(nowId) : -1;
  // Before anything has started, the first activity's clips.
  const ids = nowId ? [nowId, ...(at >= 0 && order[at + 1] ? [order[at + 1]] : [])] : order.slice(0, 1);
  const out: string[] = [];
  const add = (id: string | null | undefined) => id && s.videos.some((v) => v.id === id) && !out.includes(id) && out.push(id);
  add(s.video?.videoId);
  for (const id of ids) {
    const a = s.activities.find((x) => x.id === id);
    if (!a) continue;
    add(a.videoId);
    for (const c of a.clips ?? []) add(c);
    for (const q of a.questions ?? []) {
      add(q.videoId);
      for (const c of q.optionClips ?? []) add(c);
    }
  }
  return out;
}

export function playerView(s: ServerState, playerId: string | null, now: number): PlayerView {
  const viewer: Viewer = { role: "player", playerId };
  const view = base(s, viewer, now);
  const raw = playerId ? s.players.find((p) => p.id === playerId) ?? null : null;
  const me = raw ? (view.players.find((p) => p.id === raw.id) ?? publicPlayer(raw, new Set())) : null;
  const myTeamPublic = me?.teamId ? view.teams.find((t) => t.id === me.teamId) ?? null : null;
  const myTeamRaw = myTeamPublic ? s.teams.find((t) => t.id === myTeamPublic.id)! : null;
  return {
    ...view,
    role: "player",
    me,
    myQuestionnaire: questionnaireView(raw?.answers, s, raw ?? undefined),
    mySnaps: { ...(raw?.snaps ?? {}) },
    myPushCount: raw?.push?.length ?? 0,
    pushReady: false,
    menu: menuView(s),
    myMission: myMissionView(s, raw?.id ?? null),
    myPollVote: myPollVote(s, raw?.id ?? null),
    myFactOnTv: isMyFact(s, raw?.id ?? null) || isMyFactInQuiz(s, raw?.id ?? null),
    myPoints: raw ? (s.snapshots.at(-1)?.players[raw.id] ?? 0) : 0,
    myQuizAnswer: myQuizAnswer(s, raw?.id ?? null),
    myTeam:
      myTeamPublic && myTeamRaw
        ? { ...myTeamPublic, canRename: !!myTeamRaw.canRename }
        : null,
    claimable: me
      ? []
      : s.players
          .filter((p) => !p.isTest)
          .map((p) => (p.status === "expected" && !p.token ? { id: p.id, name: p.name } : { id: p.id, name: p.name, joined: true, emoji: p.emoji }))
          .sort((a, b) => a.name.localeCompare(b.name)),
  };
}

export function hostView(s: ServerState, audit: AuditEntry[], now: number, hostsOnline = 1): HostView {
  const view = base(s, { role: "host" }, now);
  const revealed = revealedIds(s);
  return {
    ...view,
    role: "host",
    runSheet: [...(s.runSheet ?? [])],
    runSheetLocks: Object.fromEntries(
      (s.runSheet ?? []).flatMap((id) => {
        const a = s.activities.find((x) => x.id === id);
        const why = a ? runSheetLock(s, a) : null;
        return why ? [[id, why]] : [];
      }),
    ),
    mashNames: [...(s.mashNames ?? DEFAULT_MASH_NAMES)],
    keepApart: livePairs(s).map(([a, b]) => [a, b] as [string, string]),
    keepTogether: liveTogether(s).map(([a, b]) => [a, b] as [string, string]),
    roster: s.players.map((p) => ({
      ...publicPlayer(p, revealed),
      hasDevice: !!p.token,
      snaps: { ...(p.snaps ?? {}) },
      pushOn: !!p.push?.length,
      joinedAt: p.joinedAt,
      rejoinCode: p.rejoinExpires && p.rejoinExpires > now ? p.rejoinCode : null,
      rejoinExpires: p.rejoinExpires && p.rejoinExpires > now ? p.rejoinExpires : null,
    })),
    audit,
    hostsOnline,
    pushReady: false,
    tvs: { connected: 0, outdated: 0 },
    spinCooldownUntil: spinCooldownUntil(s),
    ledger: s.ledger
      .slice()
      .reverse()
      .map((e) => ({
        id: e.id,
        at: e.at,
        teamId: e.teamId,
        playerId: e.playerId,
        activityId: e.activityId,
        points: e.points,
        reason: e.reason,
        kind: e.kind,
        placement: e.placement,
        questionId: e.questionId ?? null,
        voided: e.voided,
        revealed: e.revealed,
      })),
    liveTotals: totalsFrom(s, liveEntries(s)).teams,
    standingsStale: standingsStale(s),
    missionsRevealed: !!s.missions.revealedAt,
    questions: Object.fromEntries(s.activities.filter((a) => a.format === "quiz").map((a) => [a.id, (a.questions ?? []).map(questionView)])),
    quizAnswers: hostQuizAnswers(s),
    pollResults: hostPollResults(s),
    quizMatchKey: liveMatch(s)?.run.items.map((i) => i.playerId) ?? null,
    revealedQuestions: Object.fromEntries(
      s.activities
        .filter((a) => a.format === "quiz")
        .map((a) => [a.id, (a.questions ?? []).filter((q) => q.type !== "section" && s.quiz.revealed.includes(q.id)).map((q) => q.id)]),
    ),
    questionnaires: Object.fromEntries(
      s.players.filter((p) => p.answers).map((p) => [p.id, questionnaireView(p.answers, s, p)!]),
    ),
    foodWarnings: foodWarnings(s),
    missions: hostMissionsView(s),
    polls: Object.fromEntries(s.activities.filter((a) => a.format === "poll").map((a) => [a.id, (a.polls ?? []).map(pollQuestionView)])),
    pollVotes: hostPollVotes(s),
    videos: s.videos.map((v) => ({ ...v })),
    house: hostHouseView(s),
    oddsGames: hostOddsView(s),
    gameOdds: hostGameOddsView(s),
    liveHouseTotal: houseTotal(liveEntries(s)),
    memories: s.memories.map((m) => ({ ...m })),
  };
}
