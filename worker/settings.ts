// The event's own settings, from the control room: name, date, which survey
// questions guests answer, and whether there are secret missions.

import { EVENT_NAME_MAX, MAX_CUSTOM_QUESTIONS, SURVEY_PROMPT_MAX, type CustomQuestion, type SurveyConfig } from "../shared/events";
import { UserError, type Handler, type Payload } from "./common";
import { clearMissionAssignments } from "./missions";
import { followRules, runSheetShape } from "./runsheet";
import { fillTestSurvey, settingsOf, type ServerState } from "./state";

const SURVEY_SWITCHES = ["dish", "facts", "baby", "oldest", "screen"] as const;

function prompt(v: unknown, label: string): string {
  if (typeof v !== "string") throw new UserError(`${label} must be text.`);
  const t = v.trim().replace(/\s+/g, " ");
  if (t.length > SURVEY_PROMPT_MAX) throw new UserError(`${label} can be up to ${SURVEY_PROMPT_MAX} characters.`);
  return t;
}

/**
 * The host's own questions, in order. A question keeps its id (and so its
 * answers) as long as it's in the list; new ones get a fresh id.
 */
function parseCustom(old: CustomQuestion[], raw: unknown): CustomQuestion[] {
  if (!Array.isArray(raw)) throw new UserError("Choose the survey questions.");
  if (raw.length > MAX_CUSTOM_QUESTIONS) throw new UserError(`Add up to ${MAX_CUSTOM_QUESTIONS} questions of your own.`);
  const used = new Set<string>();
  let n = 1;
  const freshId = () => {
    while (used.has(`q${n}`) || old.some((q) => q.id === `q${n}`)) n++;
    return `q${n++}`;
  };
  return raw.map((x, i) => {
    const q = (x ?? {}) as Payload;
    if (q.kind !== "photo" && q.kind !== "text") throw new UserError(`Question ${i + 1}: choose a photo or a written answer.`);
    const text = prompt(q.prompt, `Question ${i + 1}`);
    if (!text) throw new UserError(`Question ${i + 1} needs some words, or remove it.`);
    const keep = typeof q.id === "string" && old.some((o) => o.id === q.id && o.kind === q.kind) && !used.has(q.id) ? q.id : null;
    const id = keep ?? freshId();
    used.add(id);
    return { id, kind: q.kind, prompt: text };
  });
}

function missionPointsGiven(s: ServerState): boolean {
  return !!s.missions.revealedAt || Object.values(s.missions.assigned).some((a) => a.status === "completed" || !!a.entryId);
}

export const settingsHost: Record<string, Handler> = {
  "settings.update": (s, _a, p) => {
    const settings = settingsOf(s);
    const before = runSheetShape(s);
    const oldName = settings.name;
    const changed: string[] = [];
    if (p.name !== undefined) {
      const name = typeof p.name === "string" ? p.name.trim().replace(/\s+/g, " ") : "";
      if (!name) throw new UserError("Give the event a name.");
      if (name.length > EVENT_NAME_MAX) throw new UserError(`Names can be up to ${EVENT_NAME_MAX} characters.`);
      if (name !== settings.name) changed.push(`name: ${name}`);
      settings.name = name;
    }
    if (p.date !== undefined) {
      if (p.date !== "" && (typeof p.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(p.date))) throw new UserError("Choose a date.");
      if (p.date !== settings.date) changed.push(`date: ${p.date || "none"}`);
      settings.date = p.date as string;
    }
    if (p.survey !== undefined) {
      if (!p.survey || typeof p.survey !== "object") throw new UserError("Choose the survey questions.");
      const sv = p.survey as Payload;
      const next: SurveyConfig = { ...settings.survey, custom: [...settings.survey.custom] };
      for (const k of SURVEY_SWITCHES) if (sv[k] !== undefined) next[k] = sv[k] === true;
      if (sv.custom !== undefined) next.custom = parseCustom(settings.survey.custom, sv.custom);
      if (JSON.stringify(next) !== JSON.stringify(settings.survey)) changed.push("survey questions");
      settings.survey = next;
    }
    if (p.missions !== undefined) {
      const on = p.missions === true;
      if (on !== settings.missions) {
        if (!on && missionPointsGiven(s)) throw new UserError("Mission points have already been given out, so missions can't be turned off now.");
        if (!on) clearMissionAssignments(s);
        settings.missions = on;
        changed.push(on ? "secret missions on" : "secret missions off");
      }
    }
    if (p.odds !== undefined) {
      const on = p.odds === true;
      if (on !== settings.odds) {
        if (!on && Object.values(s.gameOdds ?? {}).some((v) => v.phase === "open")) throw new UserError("An odds vote is open. Close it first.");
        settings.odds = on;
        changed.push(on ? "odds on" : "odds off");
      }
    }
    if (!changed.length) return { noChange: true };
    // Test guests answer new questions straight away, so rehearsals have something to show.
    for (const pl of s.players) fillTestSurvey(pl, Date.now(), settings.survey);
    const rules = followRules(s, before, oldName);
    return { audit: ["settings.update", `Event settings: ${changed.join(", ")}${rules ? " (rules updated)" : ""}`] };
  },
};
