// The event's own settings, from the control room: name, date, which survey
// questions guests answer, and whether there are secret missions.

import { EVENT_NAME_MAX, SURVEY_PROMPT_MAX, type SurveyConfig } from "../shared/events";
import { UserError, type Handler, type Payload } from "./common";
import { clearMissionAssignments } from "./missions";
import { followRules, runSheetShape } from "./runsheet";
import { settingsOf, type ServerState } from "./state";

const SURVEY_SWITCHES = ["dish", "facts", "baby", "oldest", "screen"] as const;

function prompt(v: unknown, label: string): string {
  if (typeof v !== "string") throw new UserError(`${label} must be text.`);
  const t = v.trim().replace(/\s+/g, " ");
  if (t.length > SURVEY_PROMPT_MAX) throw new UserError(`${label} can be up to ${SURVEY_PROMPT_MAX} characters.`);
  return t;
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
      const next: SurveyConfig = { ...settings.survey };
      for (const k of SURVEY_SWITCHES) if (sv[k] !== undefined) next[k] = sv[k] === true;
      if (sv.extraPhoto !== undefined) next.extraPhoto = prompt(sv.extraPhoto, "The extra photo question");
      if (sv.memory !== undefined) next.memory = prompt(sv.memory, "The extra written question");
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
    if (!changed.length) return { noChange: true };
    const rules = followRules(s, before, oldName);
    return { audit: ["settings.update", `Event settings: ${changed.join(", ")}${rules ? " (rules updated)" : ""}`] };
  },
};
