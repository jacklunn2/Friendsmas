// Event settings in the control room: the event's name and date, which
// survey questions guests answer, and whether there are secret missions.

import { useEffect, useState, type FormEvent } from "react";
import { EVENT_NAME_MAX, MAX_CUSTOM_QUESTIONS, SURVEY_PROMPT_MAX, type CustomQuestion, type SurveyConfig } from "../../../shared/events";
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
          <CustomQuestions list={survey.custom} onChange={(custom) => setSurvey({ ...survey, custom })} />
        </fieldset>

        <div className="row__actions">
          <button className="btn btn--small btn--primary" disabled={!dirty || !name.trim() || survey.custom.some((q) => !q.prompt.trim())}>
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
        <legend className="choice__legend">Odds for Beat the House games</legend>
        <label className="check">
          <input
            type="checkbox"
            checked={s.odds}
            onChange={(e) => run("settings.update", { odds: e.target.checked }, e.target.checked ? "Odds on" : "Odds off")}
          />
          <span>Include odds</span>
        </label>
        <p className="host__muted">
          {s.odds
            ? "Before a game, everyone can vote on who'll win, or a team poll in an earlier round sets it secretly. Longer odds win a bigger bonus."
            : "Off: no odds votes, no odds polls and no odds board on the TV. Games are scored as normal."}
        </p>
      </fieldset>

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

/**
 * The host's own survey questions: a photo to upload or a written answer.
 * New ones get their id when saved; an existing one keeps its id, and so its
 * answers, while it stays in the list.
 */
function CustomQuestions({ list, onChange }: { list: CustomQuestion[]; onChange: (list: CustomQuestion[]) => void }) {
  const set = (i: number, patch: Partial<CustomQuestion>) => onChange(list.map((q, j) => (j === i ? { ...q, ...patch } : q)));
  const add = (kind: CustomQuestion["kind"]) => onChange([...list, { id: "", kind, prompt: "" }]);
  const move = (i: number, d: -1 | 1) => {
    const next = [...list];
    [next[i], next[i + d]] = [next[i + d], next[i]];
    onChange(next);
  };
  return (
    <div className="custom-qs">
      <p className="choice__legend custom-qs__title">Your own questions</p>
      {list.length === 0 && <p className="host__muted">None yet. Add a photo question or a written one.</p>}
      {list.map((q, i) => (
        <div key={i} className="custom-qs__row">
          <span className="custom-qs__kind" title={q.kind === "photo" ? "Guests upload a photo" : "Guests type an answer"}>
            {q.kind === "photo" ? "📸" : "💬"}
          </span>
          <input
            className="input"
            value={q.prompt}
            maxLength={SURVEY_PROMPT_MAX}
            placeholder={q.kind === "photo" ? "e.g. A photo from a past family Christmas" : "e.g. Your favourite Christmas memory"}
            aria-label={`Question ${i + 1}`}
            onChange={(e) => set(i, { prompt: e.target.value })}
          />
          <button type="button" className="btn btn--small btn--ghost" disabled={i === 0} aria-label={`Move question ${i + 1} up`} onClick={() => move(i, -1)}>
            ↑
          </button>
          <button
            type="button"
            className="btn btn--small btn--ghost"
            disabled={i === list.length - 1}
            aria-label={`Move question ${i + 1} down`}
            onClick={() => move(i, 1)}
          >
            ↓
          </button>
          <button
            type="button"
            className="btn btn--small btn--ghost"
            aria-label={`Remove question ${i + 1}`}
            onClick={() => {
              if (!q.id || window.confirm(`Remove "${q.prompt}"? Guests won't be asked it any more. Answers already given stay in Who's who questions that use it.`))
                onChange(list.filter((_, j) => j !== i));
            }}
          >
            ✕
          </button>
        </div>
      ))}
      {list.length < MAX_CUSTOM_QUESTIONS && (
        <div className="row__actions custom-qs__add">
          <button type="button" className="btn btn--small btn--secondary" onClick={() => add("photo")}>
            + Photo question
          </button>
          <button type="button" className="btn btn--small btn--secondary" onClick={() => add("text")}>
            + Written question
          </button>
        </div>
      )}
      {list.some((q) => !q.prompt.trim()) && <p className="host__muted">Type each question, or remove the empty ones, then tap Save.</p>}
    </div>
  );
}
