// The guest questionnaire on phones: what you're bringing, and your secret
// facts for "Who wrote this?". The photo comes straight after, on its own step.

import { useRef, useState, type FormEvent } from "react";
import {
  DIETARY_MAX,
  DISH_CATEGORIES,
  DISH_CATEGORY_LABEL,
  DISH_MAX,
  FACT_MAX,
  MEMORY_MAX,
  MAX_DISHES,
  MAX_FACTS,
  SCREEN_MAX_MINUTES,
  imageUrl,
  type DishCategory,
  type PlayerView,
  type SnapKind,
} from "../../../shared/types";
import { prepareSnap, uploadSnap } from "../photo";
import { Avatar, playerMap } from "../ui";
import { EVENT } from "../event";

const SURVEY = EVENT.survey;
const lowerFirst = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);

type Send = <T = unknown>(action: string, payload?: Record<string, unknown>) => Promise<T>;

const CATEGORY_LABEL: Record<DishCategory, string> = { ...DISH_CATEGORY_LABEL, main: "Main", side: "Side", dessert: "Dessert" };

/** Players (not the House) still to add these. Empty once they're done. */
export function missingExtras(view: PlayerView): string[] {
  if (view.me?.house) return [];
  const missing: string[] = [];
  if (SURVEY.baby && !view.mySnaps.baby) missing.push("a baby photo");
  if (SURVEY.oldest && !view.mySnaps.oldest) missing.push("the oldest photo in your camera roll");
  if (SURVEY.extraPhoto && !view.mySnaps.extra) missing.push(lowerFirst(SURVEY.extraPhoto));
  if (SURVEY.screen && view.myQuestionnaire?.screenMinutes == null) missing.push("your screen time");
  if (SURVEY.memory && !view.myQuestionnaire?.memory?.trim()) missing.push(lowerFirst(SURVEY.memory));
  return missing;
}

export function QuestionnaireForm({
  view,
  send,
  getToken,
  onDone,
}: {
  view: PlayerView;
  send: Send;
  getToken: () => string | null;
  onDone?: () => void;
}) {
  const existing = view.myQuestionnaire;
  const meId = view.me?.id;
  const players = playerMap(view.players);
  // Other people's dishes, for couples cooking together.
  // One entry per person, with all their dishes.
  const others = [...new Set(view.menu.filter((m) => m.playerId !== meId).map((m) => m.playerId))].map((playerId) => ({
    playerId,
    dish: view.menu.filter((m) => m.playerId === playerId).map((m) => m.dish).join(" + "),
  }));
  const [sharedWith, setSharedWith] = useState<string | null>(existing?.sharedWith ?? null);
  const [choosing, setChoosing] = useState(false);
  // The hosts are the House: they bring food and a photo, but don't play.
  const [house, setHouse] = useState(!!view.me?.house);
  const drawn = !!view.me?.teamId;
  const sharedDishes = sharedWith ? view.menu.filter((m) => m.playerId === sharedWith) : [];
  const shared = sharedDishes.length ? { playerId: sharedWith!, dish: sharedDishes.map((m) => m.dish).join(" + ") } : undefined;
  type DraftDish = { dish: string; category: DishCategory | null; dietary: string };
  const [dishes, setDishes] = useState<DraftDish[]>(
    existing?.dishes?.length && !existing.sharedWith
      ? existing.dishes.map((d) => ({ dish: d.dish, category: d.category, dietary: d.dietary }))
      : [{ dish: "", category: null, dietary: "" }],
  );
  const setDish = (i: number, patch: Partial<DraftDish>) => setDishes(dishes.map((d, j) => (j === i ? { ...d, ...patch } : d)));
  const dishesReady = !SURVEY.dish || dishes.every((d) => d.dish.trim() && d.category);
  const [memory, setMemory] = useState(existing?.memory ?? "");
  const [facts, setFacts] = useState<string[]>(existing?.facts.length ? existing.facts.map((f) => f.text) : [""]);
  const oldScreen = existing?.screenMinutes;
  const [screenH, setScreenH] = useState(oldScreen != null ? String(Math.floor(oldScreen / 60)) : "");
  const [screenM, setScreenM] = useState(oldScreen != null ? String(oldScreen % 60) : "");
  const screenMinutes = screenH === "" && screenM === "" ? null : Number(screenH || 0) * 60 + Number(screenM || 0);
  const screenOk = !SURVEY.screen || (screenMinutes == null ? house : Number.isFinite(screenMinutes) && screenMinutes >= 0 && screenMinutes <= SCREEN_MAX_MINUTES);
  const snapsOk = house || ((!SURVEY.baby || !!view.mySnaps.baby) && (!SURVEY.oldest || !!view.mySnaps.oldest) && (!SURVEY.extraPhoto || !!view.mySnaps.extra));
  const memoryOk = house || !SURVEY.memory || !!memory.trim();
  const stillToDo = [
    SURVEY.baby && !view.mySnaps.baby && "a baby photo",
    SURVEY.oldest && !view.mySnaps.oldest && "the oldest photo in your camera roll",
    SURVEY.extraPhoto && !view.mySnaps.extra && lowerFirst(SURVEY.extraPhoto),
    !screenOk && "your screen time",
    !memoryOk && lowerFirst(SURVEY.memory),
  ].filter(Boolean) as string[];
  const newQuestions = !!existing && missingExtras(view).length > 0;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const who = drawn ? {} : { house };
      const body = {
        facts: SURVEY.facts ? facts : [],
        ...(SURVEY.screen ? { screenMinutes } : {}),
        ...(SURVEY.memory ? { memory } : {}),
        ...who,
      };
      await send("player.answers", !SURVEY.dish ? body : sharedWith ? { sharedWith, ...body } : { dishes, ...body });
      onDone?.();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  // The photo and screen time questions. Guests who answered before they were added see them first.
  const extras = (
    <>
      {(SURVEY.baby || SURVEY.oldest || SURVEY.extraPhoto) && (
      <fieldset className="quest__group">
        <legend className="quest__legend">📸 Photos{house ? " (optional for the House)" : ""}</legend>
        <p className="quest__help">These save as soon as you pick them. Only the hosts see them, until one turns up in the quiz.</p>
        {SURVEY.baby && <SnapSlot kind="baby" label="A photo of you as a baby" view={view} send={send} getToken={getToken} />}
        {SURVEY.oldest && (
          <SnapSlot
            kind="oldest"
            label="The oldest photo in your camera roll"
            help="Scroll right to the top of your camera roll. If that one's too private, use the oldest one you're happy for everyone to see."
            view={view}
            send={send}
            getToken={getToken}
          />
        )}
        {SURVEY.extraPhoto && <SnapSlot kind="extra" label={SURVEY.extraPhoto} view={view} send={send} getToken={getToken} />}
      </fieldset>
      )}

      {SURVEY.memory && (
        <fieldset className="quest__group">
          <legend className="quest__legend">💬 {SURVEY.memory}{house ? " (optional for the House)" : ""}</legend>
          <p className="quest__help">Only the host sees this, until it turns up in the quiz.</p>
          <textarea
            className="input input--area"
            rows={3}
            maxLength={MEMORY_MAX}
            value={memory}
            onChange={(e) => setMemory(e.target.value)}
            placeholder="e.g. The year it rained and we had lunch in the garage"
            aria-label={SURVEY.memory}
          />
        </fieldset>
      )}

      {SURVEY.screen && (
      <fieldset className="quest__group">
        <legend className="quest__legend">📱 Screen time{house ? " (optional for the House)" : ""}</legend>
        <p className="quest__help">
          Your daily average for this week. On iPhone: Settings → Screen Time. On Android: Settings → Digital Wellbeing. No fibbing!
        </p>
        <div className="quest__screen">
          <label className="field">
            <span className="field__label">Hours</span>
            <input
              className="input"
              type="number"
              inputMode="numeric"
              min={0}
              max={24}
              value={screenH}
              onChange={(e) => setScreenH(e.target.value.replace(/\D/g, "").slice(0, 2))}
              placeholder="4"
            />
          </label>
          <label className="field">
            <span className="field__label">Minutes</span>
            <input
              className="input"
              type="number"
              inputMode="numeric"
              min={0}
              max={59}
              value={screenM}
              onChange={(e) => setScreenM(e.target.value.replace(/\D/g, "").slice(0, 2))}
              placeholder="30"
            />
          </label>
        </div>
      </fieldset>
      )}
    </>
  );

  return (
    <form className="phone__card quest" onSubmit={submit}>
      <h1 className="phone__title">{existing ? "Your answers" : "A few questions"}</h1>
      {!existing && <p>A few minutes, then you're done. You can change your answers any time before the day.</p>}
      {newQuestions && (
        <p className="quest__new">
          <strong>New questions!</strong> Fill in the new questions below, then tap Save.
        </p>
      )}

      {!drawn && (
        <div className="quest__role segmented" role="radiogroup" aria-label="Are you playing or hosting?">
          <button type="button" role="radio" aria-checked={!house} className={!house ? "is-selected" : ""} onClick={() => setHouse(false)}>
            I'm playing
          </button>
          <button type="button" role="radio" aria-checked={house} className={house ? "is-selected" : ""} onClick={() => setHouse(true)}>
            I'm hosting (the House)
          </button>
        </div>
      )}
      {house && <p className="quest__help">The hosts are the House: you won't be on a team, and your photo appears with the House on the leaderboard.</p>}

      {newQuestions && extras}

      {SURVEY.dish && (
      <fieldset className="quest__group">
        <legend className="quest__legend">🍽️ What are you bringing?</legend>
        {shared ? (
          <div className="quest__shared">
            <p>
              You're bringing <strong>{shared.dish}</strong> with {players.get(shared.playerId)?.name ?? "someone"}.
            </p>
            <button type="button" className="btn btn--ghost btn--small" onClick={() => setSharedWith(null)}>
              No, I'm bringing my own
            </button>
          </div>
        ) : choosing ? (
          <div className="quest__shared">
            <p className="quest__help">Tap the person whose food you're bringing together (or who's bringing food for you). It'll appear once on the menu, with both of you.</p>
            <ul className="quest__dishes">
              {others.map((m) => {
                const who = players.get(m.playerId);
                return (
                  <li key={m.playerId}>
                    <button
                      type="button"
                      className="poll-option"
                      onClick={() => {
                        setSharedWith(m.playerId);
                        setChoosing(false);
                      }}
                    >
                      {who && <Avatar player={who} className="poll-option__photo" />}
                      <span className="poll-option__label">
                        {m.dish}
                        <span className="phone__muted"> · {who?.name ?? "a guest"}</span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
            <button type="button" className="btn btn--ghost btn--small" onClick={() => setChoosing(false)}>
              Back
            </button>
          </div>
        ) : null}
        {!shared && !choosing && others.length > 0 && (
          <button type="button" className="btn btn--ghost btn--small quest__with" onClick={() => setChoosing(true)}>
            Cooking with someone, or someone bringing food for you? Pick their dish
          </button>
        )}
        {!shared &&
          !choosing &&
          dishes.map((d, i) => (
            <div key={i} className="quest__dish">
              <label className="field">
                <span className="field__label">
                  {dishes.length > 1 ? `Dish ${i + 1}` : "Dish"}
                  {i > 0 && (
                    <button type="button" className="quest__remove" onClick={() => setDishes(dishes.filter((_, j) => j !== i))}>
                      Remove
                    </button>
                  )}
                </span>
                <input
                  className="input"
                  value={d.dish}
                  maxLength={DISH_MAX}
                  onChange={(e) => setDish(i, { dish: e.target.value })}
                  placeholder={i === 0 ? "e.g. Grandma's trifle" : "e.g. Roast potatoes"}
                  required
                />
              </label>
              <div className="field">
                <span className="field__label">What kind of dish?</span>
                <div className="quest__cats" role="radiogroup" aria-label={`What kind of dish is dish ${i + 1}`}>
                  {DISH_CATEGORIES.map((c) => (
                    <button
                      key={c}
                      type="button"
                      role="radio"
                      aria-checked={d.category === c}
                      className={`quest__cat${d.category === c ? " is-selected" : ""}`}
                      onClick={() => setDish(i, { category: c })}
                    >
                      {CATEGORY_LABEL[c]}
                    </button>
                  ))}
                </div>
              </div>
              <label className="field">
                <span className="field__label">Dietary notes (optional)</span>
                <input
                  className="input"
                  value={d.dietary}
                  maxLength={DIETARY_MAX}
                  onChange={(e) => setDish(i, { dietary: e.target.value })}
                  placeholder="e.g. vegetarian, contains nuts"
                />
              </label>
            </div>
          ))}
        {!shared && !choosing && dishes.length < MAX_DISHES && (
          <button type="button" className="btn btn--ghost btn--small quest__with" onClick={() => setDishes([...dishes, { dish: "", category: null, dietary: "" }])}>
            Bringing more than one thing? Add another dish
          </button>
        )}
      </fieldset>
      )}

      {!newQuestions && extras}

      {SURVEY.facts && (
      <fieldset className="quest__group">
        <legend className="quest__legend">🤫 Secret facts{house ? " (optional for the House)" : ""}</legend>
        <p className="quest__help">
          Things about you that nobody here would guess. Only the host sees these, until one turns up in a game of "Who wrote this?".
        </p>
        {facts.map((f, i) => (
          <label key={i} className="field">
            <span className="field__label">
              Fact {i + 1}
              {i > 0 && (
                <button type="button" className="quest__remove" onClick={() => setFacts(facts.filter((_, j) => j !== i))}>
                  Remove
                </button>
              )}
            </span>
            <textarea
              className="input input--area"
              rows={2}
              maxLength={FACT_MAX}
              value={f}
              onChange={(e) => setFacts(facts.map((x, j) => (j === i ? e.target.value : x)))}
              placeholder={i === 0 ? "e.g. I once got lost in IKEA for three hours" : "Another one"}
              required={i === 0 && !house && SURVEY.facts}
            />
          </label>
        ))}
        {facts.length < MAX_FACTS && (
          <button type="button" className="btn btn--ghost btn--small" onClick={() => setFacts([...facts, ""])}>
            Add another fact
          </button>
        )}
      </fieldset>
      )}

      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      {!house && stillToDo.length > 0 && (
        <p className="quest__help">
          To finish, add {stillToDo.join(", ").replace(/, ([^,]*)$/, " and $1")}.
        </p>
      )}
      <button
        className="btn btn--primary btn--block"
        disabled={busy || (!sharedWith && !dishesReady) || (!house && SURVEY.facts && !facts[0]?.trim()) || !snapsOk || !screenOk || !memoryOk}
      >
        {busy ? "Saving…" : existing ? "Save my answers" : "Done"}
      </button>
      {existing && onDone && !newQuestions && (
        <button type="button" className="btn btn--ghost btn--block" onClick={onDone}>
          Cancel
        </button>
      )}
    </form>
  );
}

/** One photo question: pick a photo and it uploads straight away. */
function SnapSlot({
  kind,
  label,
  help,
  view,
  send,
  getToken,
}: {
  kind: SnapKind;
  label: string;
  help?: string;
  view: PlayerView;
  send: Send;
  getToken: () => string | null;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const id = view.mySnaps[kind];

  const choose = async (file: File | undefined) => {
    const token = getToken();
    if (!file || !token) return;
    setBusy(true);
    setError(null);
    try {
      await uploadSnap(await prepareSnap(file), kind, token);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  };

  return (
    <div className="snap">
      {id ? <img className="snap__photo" src={imageUrl(id, view.eventCode)} alt="" /> : <span className="snap__photo snap__photo--empty" aria-hidden>?</span>}
      <div className="snap__body">
        <span className="field__label">{label}</span>
        {help && <span className="quest__help">{help}</span>}
        <div className="snap__actions">
          <button type="button" className={`btn btn--small ${id ? "btn--ghost" : "btn--primary"}`} disabled={busy} onClick={() => input.current?.click()}>
            {busy ? "Uploading…" : id ? "Change" : "Add photo"}
          </button>
          {id && !busy && (
            <button type="button" className="btn btn--small btn--ghost" onClick={() => send("player.snap.remove", { kind }).catch((e) => setError((e as Error).message))}>
              Remove
            </button>
          )}
        </div>
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
      </div>
      <input ref={input} type="file" accept="image/*" hidden onChange={(e) => choose(e.target.files?.[0])} />
    </div>
  );
}
