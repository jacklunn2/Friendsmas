// Event settings in the control room: the event's name and date, which
// survey questions guests answer, and whether there are secret missions.

import { useEffect, useState, type FormEvent } from "react";
import { EVENT_NAME_MAX, SURVEY_PROMPT_MAX, type SurveyConfig } from "../../../shared/events";
import type { HostView } from "../../../shared/types";
import type { Run } from "./Scoring";

const SWITCHES: { key: "dish" | "facts" | "baby" | "oldest" | "screen"; label: string }[] = [
  { key: "facts", label: "Secret facts" },
  { key: "baby", label: "A baby photo" },
  { key: "oldest", label: "The oldest photo in their camera roll" },
  { key: "screen", label: "Their daily screen time" },
  { key: "dish", label: "What they're bringing to eat (and the menu on the TV)" },
];

export function EventSettingsPanel({ view, run }: { view: HostView; run: Run }) {
  const s = view.settings;
  const [name, setName] = useState(s.name);
  const [date, setDate] = useState(s.date);
  const [survey, setSurvey] = useState<SurveyConfig>(s.survey);
  // Someone else changed them (another control room): show theirs.
  const saved = JSON.stringify([s.name, s.date, s.survey]);
  useEffect(() => {
    setName(s.name);
    setDate(s.date);
    setSurvey(s.survey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [saved]);
  const dirty = JSON.stringify([name, date, survey]) !== saved;
  const missionsLocked = view.missionsRevealed || view.missions.assignments.some((a) => a.status === "completed");

  const save = (e: FormEvent) => {
    e.preventDefault();
    run("settings.update", { name, date, survey }, "Event settings saved");
  };

  return (
    <section className="panel settings" aria-labelledby="settings-h">
      <header className="panel__head">
        <h2 id="settings-h" className="panel__title">
          Event settings
        </h2>
      </header>
      <form className="settings__form" onSubmit={save}>
        <div className="inline-form__row">
          <label className="field">
            <span className="field__label">Name</span>
            <input className="input" value={name} maxLength={EVENT_NAME_MAX} onChange={(e) => setName(e.target.value)} required />
          </label>
          <label className="field">
            <span className="field__label">Date</span>
            <input className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </label>
        </div>

        <fieldset className="choice settings__survey">
          <legend className="choice__legend">Survey questions</legend>
          <p className="host__muted">What guests answer on their phones before the day. Who's who? can use any of them.</p>
          {SWITCHES.map(({ key, label }) => (
            <label key={key} className="check">
              <input type="checkbox" checked={survey[key]} onChange={(e) => setSurvey({ ...survey, [key]: e.target.checked })} />
              <span>{label}</span>
            </label>
          ))}
          <label className="field">
            <span className="field__label">An extra photo question (leave empty for none)</span>
            <input
              className="input"
              value={survey.extraPhoto}
              maxLength={SURVEY_PROMPT_MAX}
              placeholder="e.g. A photo from a past family Christmas"
              onChange={(e) => setSurvey({ ...survey, extraPhoto: e.target.value })}
            />
          </label>
          <label className="field">
            <span className="field__label">An extra written question (leave empty for none)</span>
            <input
              className="input"
              value={survey.memory}
              maxLength={SURVEY_PROMPT_MAX}
              placeholder="e.g. Your favourite Christmas memory"
              onChange={(e) => setSurvey({ ...survey, memory: e.target.value })}
            />
          </label>
        </fieldset>

        <div className="row__actions">
          <button className="btn btn--small btn--primary" disabled={!dirty || !name.trim()}>
            Save
          </button>
          {dirty && (
            <button
              type="button"
              className="btn btn--small btn--ghost"
              onClick={() => {
                setName(s.name);
                setDate(s.date);
                setSurvey(s.survey);
              }}
            >
              Undo changes
            </button>
          )}
        </div>
      </form>

      <fieldset className="choice settings__missions">
        <legend className="choice__legend">Secret missions</legend>
        <label className="check">
          <input
            type="checkbox"
            checked={s.missions}
            disabled={s.missions && missionsLocked}
            onChange={(e) => run("settings.update", { missions: e.target.checked }, e.target.checked ? "Secret missions on" : "Secret missions off")}
          />
          <span>Include secret missions</span>
        </label>
        <p className="host__muted">
          {s.missions
            ? missionsLocked
              ? "Mission points have been given out, so missions stay on."
              : "Each team gets a secret mission on their phones, revealed in the finale. Turn this off and missions disappear from phones, the TV and the control room."
            : "Off: no missions on phones, no missions finale, and no missions in the rules. Turn it on any time before the finale."}
        </p>
      </fieldset>
    </section>
  );
}
