// The control room's view of the guest questionnaire: who's done it, the
// food list with its warnings, and everyone's secret facts (host-only).

import { useContext, useMemo, useState, type FormEvent } from "react";
import {
  DIETARY_MAX,
  DISH_CATEGORIES,
  DISH_CATEGORY_LABEL,
  DISH_MAX,
  FACT_MAX,
  MEMORY_MAX,
  MAX_FACTS,
  snapLabel,
  formatMinutes,
  imageUrl,
  type DishCategory,
  type HostPlayer,
  type HostView,
} from "../../../shared/types";
import { Avatar, EventCodeContext } from "../ui";
import type { Run } from "./Scoring";
import { EVENT } from "../event";
import { textQuestions } from "../../../shared/events";

const SV = EVENT.survey;
const lowerFirst = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);

/** The answers to the host's own written questions, each under its question. */
function WrittenAnswers({ answers }: { answers: Record<string, string> }) {
  const qs = textQuestions(SV).filter((q) => answers[q.id]);
  if (!qs.length) return <span className="host__muted">Answered</span>;
  return (
    <ul className="plain-list">
      {qs.map((q) => (
        <li key={q.id}>
          <span className="host__muted">{q.prompt}:</span> {answers[q.id]}
        </li>
      ))}
    </ul>
  );
}

export function QuestionnairePanel({ view, run }: { view: HostView; run: Run }) {
  const guests = view.roster.filter((p) => p.status !== "pending");
  const answers = view.questionnaires;
  const done = guests.filter((p) => answers[p.id]);
  const notDone = guests.filter((p) => !answers[p.id] && p.status !== "excluded");
  const noPhoto = guests.filter((p) => !p.photo && p.status !== "excluded");
  // Answered, but not the questions added later (players only: they're optional for the House).
  const missingList = (p: HostPlayer) =>
    [
      SV.baby && !p.snaps.baby && "baby photo",
      SV.oldest && !p.snaps.oldest && "oldest photo",
      ...SV.custom.filter((q) => q.kind === "photo" && !p.snaps[q.id]).map((q) => lowerFirst(q.prompt)),
      SV.screen && answers[p.id]?.screenMinutes == null && "screen time",
      ...textQuestions(SV).filter((q) => !answers[p.id]?.custom?.[q.id]?.trim()).map((q) => lowerFirst(q.prompt)),
    ].filter(Boolean) as string[];
  const missingExtras = done.filter((p) => !p.house && p.status !== "excluded" && missingList(p).length > 0);
  const whatsMissing = (p: HostPlayer) => missingList(p).join(", ");
  const code = useContext(EventCodeContext);
  const snapKinds = [...new Set(["baby", "oldest", ...SV.custom.filter((q) => q.kind === "photo").map((q) => q.id), ...guests.flatMap((p) => Object.keys(p.snaps))])];
  const [editing, setEditing] = useState<string | null>(null);
  const [showFacts, setShowFacts] = useState(false);
  const dupIds = useMemo(() => new Set(view.foodWarnings.flatMap((w) => w.playerIds)), [view.foodWarnings]);

  return (
    <section className="panel" aria-labelledby="quest-h">
      <header className="panel__head">
        <h2 id="quest-h" className="panel__title">
          Survey
        </h2>
        <span className="panel__meta">
          {done.length} of {guests.length} done
        </span>
      </header>
      <p className="host__muted">
        Guests answer through the guest link, any time before the day. Anyone who hasn't is asked to finish it when they join.
      </p>

      {(notDone.length > 0 || noPhoto.length > 0 || missingExtras.length > 0) && (
        <div className="callout callout--warn">
          {notDone.length > 0 && (
            <p>
              <strong>Not done yet:</strong> {notDone.map((p) => p.name).join(", ")}
            </p>
          )}
          {noPhoto.length > 0 && (
            <p>
              <strong>No profile photo yet</strong> (their face on the wheel and leaderboard): {noPhoto.map((p) => p.name).join(", ")}
            </p>
          )}
          {missingExtras.length > 0 && (
            <p>
              <strong>Survey not finished:</strong> {missingExtras.map((p) => `${p.name} (no ${whatsMissing(p)})`).join(", ")}. They're
              taken back to the survey next time they open the link, or fill it in yourself with Edit.
            </p>
          )}
        </div>
      )}

      {view.foodWarnings.length > 0 && (
        <ul className="warn-list">
          {view.foodWarnings.map((w) => (
            <li key={w.message}>
              {w.message}{" "}
              {w.kind === "duplicate" && <span className="host__muted">Use "Leave off the welcome page" on one of them below.</span>}
            </li>
          ))}
        </ul>
      )}

      <div className="row">
        <h3 className="callout__title">Everyone's answers</h3>
        {SV.facts && <button className="btn btn--small btn--ghost" onClick={() => setShowFacts(!showFacts)} aria-pressed={showFacts}>
          {showFacts ? "Hide secret facts" : "Show secret facts"}
        </button>}
      </div>
      <table className="data-table">
        <thead>
          <tr>
            <th>Guest</th>
            <th>{SV.dish ? "Bringing" : "Answers"}</th>
            {SV.facts && <th>Secret facts</th>}
            <th>{SV.screen ? "Photos and screen time" : "Photos"}</th>
            <th aria-label="Actions" />
          </tr>
        </thead>
        <tbody>
          {guests.map((p) => {
            const a = answers[p.id];
            return (
              <tr key={p.id}>
                <td>
                  <span className="data-table__who">
                    <Avatar player={p} /> {p.name}
                  </span>
                </td>
                <td>
                  {a && !SV.dish ? (
                    <WrittenAnswers answers={a.custom} />
                  ) : a ? (
                    <>
                      {a.sharedWith ? (
                        <span>{a.dishes.map((d) => d.dish).join(" + ")}</span>
                      ) : (
                        <ul className="plain-list host-dishes">
                          {a.dishes.map((d) => (
                            <li key={d.id} className={`host-dishes__dish${d.hidden ? " is-hidden" : ""}`}>
                              <span>
                                <span className={dupIds.has(p.id) && !d.hidden ? "food-group__dup" : undefined}>{d.dish}</span>{" "}
                                <span className="tag">{DISH_CATEGORY_LABEL[d.category]}</span>
                                {d.dietary && <span className="host__muted"> {d.dietary}</span>}
                                {d.hidden && <span className="host__muted"> (not on the welcome page)</span>}
                              </span>
                              <button
                                className="btn btn--small btn--ghost"
                                onClick={() =>
                                  run(
                                    "guest.hideDish",
                                    { playerId: p.id, dishId: d.id, hidden: !d.hidden },
                                    d.hidden ? `${d.dish} is back on the welcome page` : `${d.dish} left off the welcome page`,
                                  )
                                }
                              >
                                {d.hidden ? "Show it again" : "Leave off the welcome page"}
                              </button>
                            </li>
                          ))}
                        </ul>
                      )}
                      {a.sharedWith && (
                        <div className="host__muted">
                          With {view.roster.find((x) => x.id === a.sharedWith)?.name ?? "someone"} (listed once){" "}
                          <button className="btn btn--small btn--ghost" onClick={() => run("guest.shareDish", { playerId: p.id, withId: null }, "Listed separately")}>
                            List separately
                          </button>
                        </div>
                      )}
                    </>
                  ) : (
                    <span className="host__muted">Not done</span>
                  )}
                </td>
                {SV.facts && (
                <td>
                  {a ? (
                    showFacts ? (
                      <ol className="facts">
                        {a.facts.map((f) => (
                          <li key={f.id}>{f.text}</li>
                        ))}
                      </ol>
                    ) : (
                      <span className="host__muted">
                        {a.facts.length} {a.facts.length === 1 ? "fact" : "facts"}
                      </span>
                    )
                  ) : null}
                </td>
                )}
                <td>
                  <div className="host-snaps">
                    {snapKinds.map((k) =>
                      p.snaps[k] ? (
                        <a key={k} href={imageUrl(p.snaps[k]!, code)} target="_blank" rel="noreferrer" title={`${p.name}: ${snapLabel(k, SV).toLowerCase()}`}>
                          <img className="host-snaps__photo" src={imageUrl(p.snaps[k]!, code)} alt={`${p.name}: ${snapLabel(k, SV).toLowerCase()}`} />
                        </a>
                      ) : null,
                    )}
                    {a?.screenMinutes != null && <span>📱 {formatMinutes(a.screenMinutes)} a day</span>}
                    {!snapKinds.some((k) => p.snaps[k]) && a?.screenMinutes == null && <span className="host__muted">None yet</span>}
                  </div>
                </td>
                <td>
                  <button className="btn btn--small btn--ghost" onClick={() => setEditing(editing === p.id ? null : p.id)}>
                    {a ? "Edit" : "Fill in"}
                  </button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {editing && guests.find((p) => p.id === editing) && (
        <AnswersEditor key={editing} player={guests.find((p) => p.id === editing)!} view={view} run={run} onClose={() => setEditing(null)} />
      )}
    </section>
  );
}

function AnswersEditor({ player, view, run, onClose }: { player: HostPlayer; view: HostView; run: Run; onClose: () => void }) {
  const a = view.questionnaires[player.id];
  const [dish, setDish] = useState(a?.dish ?? "");
  const [category, setCategory] = useState<DishCategory>(a?.category ?? "main");
  const [dietary, setDietary] = useState(a?.dietary ?? "");
  const [facts, setFacts] = useState(a ? a.facts.map((f) => f.text).join("\n") : "");
  const sm = a?.screenMinutes ?? null;
  const [hours, setHours] = useState(sm == null ? "" : String(Math.floor(sm / 60)));
  const [mins, setMins] = useState(sm == null ? "" : String(sm % 60));
  const [written, setWritten] = useState<Record<string, string>>(a?.custom ?? {});

  const save = async (e: FormEvent) => {
    e.preventDefault();
    const sameDish = a?.sharedWith && dish === a.dish && category === a.category && dietary === a.dietary;
    const ok = await run(
      "guest.answers",
      {
        playerId: player.id,
        // Only the first dish is edited here; the others stay as they are.
        ...(SV.dish
          ? {
              dishes: [{ dish, category, dietary }, ...(a?.dishes.slice(1) ?? []).map((d) => ({ dish: d.dish, category: d.category, dietary: d.dietary }))],
              sharedWith: sameDish ? a!.sharedWith : null,
            }
          : {}),
        facts: SV.facts ? facts.split("\n") : [],
        // Both boxes empty: no screen time.
        ...(SV.screen ? { screenMinutes: hours.trim() === "" && mins.trim() === "" ? null : (Number(hours) || 0) * 60 + (Number(mins) || 0) } : {}),
        ...(textQuestions(SV).length ? { custom: Object.fromEntries(textQuestions(SV).map((q) => [q.id, written[q.id] ?? ""])) } : {}),
      },
      `Saved ${player.name}'s answers`,
    );
    if (ok) onClose();
  };

  return (
    <form className="inline-form" onSubmit={save}>
      <strong>{player.name}'s answers</strong>
      {SV.dish && (
      <div className="inline-form__row">
        <label className="field">
          <span className="field__label">Dish</span>
          <input className="input" value={dish} maxLength={DISH_MAX} onChange={(e) => setDish(e.target.value)} required />
        </label>
        <label className="field">
          <span className="field__label">Kind</span>
          <select className="input" value={category} onChange={(e) => setCategory(e.target.value as DishCategory)}>
            {DISH_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {DISH_CATEGORY_LABEL[c]}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span className="field__label">Dietary notes</span>
          <input className="input" value={dietary} maxLength={DIETARY_MAX} onChange={(e) => setDietary(e.target.value)} />
        </label>
      </div>
      )}
      {textQuestions(SV).map((q) => (
        <label key={q.id} className="field">
          <span className="field__label">{q.prompt}</span>
          <textarea
            className="input input--area"
            rows={2}
            maxLength={MEMORY_MAX}
            value={written[q.id] ?? ""}
            onChange={(e) => setWritten({ ...written, [q.id]: e.target.value })}
          />
        </label>
      ))}
      {SV.facts && (
      <label className="field">
        <span className="field__label">
          Secret facts, one per line (up to {MAX_FACTS}, {FACT_MAX} characters each)
        </span>
        <textarea className="input input--area" rows={3} value={facts} onChange={(e) => setFacts(e.target.value)} required={!player.house} />
      </label>
      )}
      {SV.screen && (
      <div className="inline-form__row">
        <label className="field">
          <span className="field__label">Screen time a day: hours</span>
          <input className="input" type="number" inputMode="numeric" min={0} max={24} value={hours} onChange={(e) => setHours(e.target.value)} />
        </label>
        <label className="field">
          <span className="field__label">minutes</span>
          <input className="input" type="number" inputMode="numeric" min={0} max={59} value={mins} onChange={(e) => setMins(e.target.value)} />
        </label>
      </div>
      )}
      <div className="row__actions">
        <button className="btn btn--small btn--primary">Save</button>
        <button type="button" className="btn btn--small btn--ghost" onClick={onClose}>
          Cancel
        </button>
      </div>
    </form>
  );
}
