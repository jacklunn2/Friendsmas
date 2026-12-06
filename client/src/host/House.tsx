// "Beat the House" in the control room (Block 4). Before the round, lock in
// the House's score (it stays hidden until the face-off). Record each team's
// score (quizzes and polls use the points earned), then settle it on the TV.

import { useContext, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { HOUSE_ID, imageUrl, teamDisplayName, type ActivityView, type HostView, type HouseDirection } from "../../../shared/types";
import { uploadQuizImage } from "../image";
import { EventCodeContext, teamStyle } from "../ui";
import type { Run } from "./Scoring";

/** `fixed`: a Beat the House round in the running order, which can't be turned off. */
export function HousePad({ activity: a, view, run, fixed = false }: { activity: ActivityView; view: HostView; run: Run; fixed?: boolean }) {
  const h = a.house;
  const secret = view.house[a.id];
  const [open, setOpen] = useState(false);
  const [direction, setDirection] = useState<HouseDirection>(h?.direction ?? "high");
  const [teamPoints, setTeamPoints] = useState(String(h?.teamPoints ?? 5));
  const [housePoints, setHousePoints] = useState(String(h?.housePoints ?? 5));
  const [houseScore, setHouseScore] = useState("");
  useEffect(() => {
    if (h) {
      setDirection(h.direction);
      setTeamPoints(String(h.teamPoints));
      setHousePoints(String(h.housePoints));
    }
  }, [h]);

  const live = a.format === "live";
  const drawn = view.draw.phase === "complete";
  const save = (enabled: boolean) =>
    run("house.settings", { activityId: a.id, enabled, direction, teamPoints: Number(teamPoints) || 0, housePoints: Number(housePoints) || 0 }, enabled ? "Saved" : "No longer against the House");

  if (!h && !open) {
    return (
      <button className="btn btn--small btn--ghost house-toggle" onClick={() => setOpen(true)}>
        🏠 Play this against the House
      </button>
    );
  }

  return (
    <div className="house-pad">
      <div className="row">
        <h4 className="callout__title">🏠 Beat the House</h4>
        {fixed ? null : h ? (
          <button className="btn btn--small btn--ghost" disabled={h.settled} onClick={() => confirm("Stop playing this against the House?") && save(false)}>
            Turn off
          </button>
        ) : (
          <button className="btn btn--small btn--ghost" onClick={() => setOpen(false)}>
            Cancel
          </button>
        )}
      </div>
      <div className="inline-form__row">
        <div className="field">
          <span className="field__label">Who wins</span>
          <div className="segmented" role="radiogroup">
            {(["high", "low"] as const).map((d) => (
              <button
                key={d}
                type="button"
                role="radio"
                aria-checked={direction === d}
                className={direction === d ? "is-selected" : ""}
                disabled={!!h?.locked && h.direction !== d}
                onClick={() => setDirection(d)}
              >
                {d === "high" ? "Highest score" : "Lowest score"}
              </button>
            ))}
          </div>
        </div>
        <label className="field field--inline">
          <span className="field__label">Points per team that beats it</span>
          <input className="input input--small input--num" type="number" min={0} value={teamPoints} onChange={(e) => setTeamPoints(e.target.value)} />
        </label>
        <label className="field field--inline">
          <span className="field__label">Points the House takes if nobody does</span>
          <input className="input input--small input--num" type="number" min={0} value={housePoints} onChange={(e) => setHousePoints(e.target.value)} />
        </label>
        <button className="btn btn--small btn--secondary" onClick={() => save(true)}>
          {h ? "Save" : "Play against the House"}
        </button>
      </div>
      {h && (
        <>
          <p className="host__muted">The House wins ties. Teams that don't beat it get nothing.</p>
          {secret?.houseScore === null || secret === undefined ? (
            <form
              className="inline-form__row"
              onSubmit={(e) => {
                e.preventDefault();
                if (confirm(`Lock in ${houseScore} as the House's score? It can't be changed afterwards.`)) {
                  run("house.score", { activityId: a.id, score: houseScore }, "The House's score is locked in").then((ok) => ok && setHouseScore(""));
                }
              }}
            >
              <label className="field field--inline">
                <span className="field__label">The House's score (set before the round; the TV and phones don't see it until the face-off)</span>
                <input className="input input--small input--num" type="text" inputMode="decimal" value={houseScore} onChange={(e) => setHouseScore(e.target.value)} autoComplete="off" />
              </label>
              <button className="btn btn--small btn--primary" disabled={!houseScore.trim()}>
                🔒 Lock it in
              </button>
            </form>
          ) : (
            <p className="house-pad__locked">
              🔒 The House's score is locked in: <strong>{secret.houseScore}</strong>
            </p>
          )}
          {live && drawn && (
            <div className="house-pad__teams">
              {view.teams.map((t) => (
                <TeamScore key={t.id} value={secret?.teamScores[t.id]} label={teamDisplayName(t)} style={teamStyle(t)} onSave={(score) => run("house.teamScore", { activityId: a.id, teamId: t.id, score })} />
              ))}
            </div>
          )}
          {!live && <p className="host__muted">Each team's score is the points they earn in this {a.format === "poll" ? "poll" : "quiz"}.</p>}
          <button
            className="btn btn--primary house-pad__go"
            disabled={!drawn || !h.locked}
            onClick={() => (!h.settled || confirm("Settle it again? The old House points are voided and worked out afresh.")) && run("house.reveal", { activityId: a.id })}
          >
            {h.settled ? "Show the face-off again" : "Face off against the House on the TV"}
          </button>
        </>
      )}
    </div>
  );
}

function TeamScore({ value, label, style, onSave }: { value: number | undefined; label: string; style: CSSProperties; onSave: (v: string) => void }) {
  const [text, setText] = useState(value === undefined ? "" : String(value));
  useEffect(() => setText(value === undefined ? "" : String(value)), [value]);
  return (
    <label className="house-pad__team" style={style}>
      <span className="team-tag">{label}</span>
      <input
        className="input input--small input--num"
        inputMode="decimal"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => text !== (value === undefined ? "" : String(value)) && onSave(text)}
        onKeyDown={(e) => e.key === "Enter" && (e.currentTarget as HTMLInputElement).blur()}
        placeholder="Score"
      />
    </label>
  );
}

/**
 * Beat the House rounds in the running order: every team and the House play
 * the game, and the host enters everyone's points at the end. Saving replaces
 * the points from before; an empty box means no points.
 */
export function HouseGamePoints({ activity: a, view, run }: { activity: ActivityView; view: HostView; run: Run }) {
  const who = [...view.teams.map((t) => t.id), HOUSE_ID];
  const saved = useMemo(() => {
    const out: Record<string, string> = {};
    for (const id of who) {
      const mine = view.ledger.filter((e) => !e.voided && e.activityId === a.id && e.teamId === id);
      out[id] = mine.length ? String(mine.reduce((n, e) => n + e.points, 0)) : "";
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view.ledger, view.teams, a.id]);
  const [points, setPoints] = useState(saved);
  const [busy, setBusy] = useState(false);
  // For a few seconds after saving, the points from before can be put back.
  const [undo, setUndo] = useState<Record<string, string> | null>(null);
  useEffect(() => {
    if (!undo) return;
    const t = setTimeout(() => setUndo(null), 10_000);
    return () => clearTimeout(t);
  }, [undo]);
  const dirty = who.some((id) => (points[id] ?? "") !== (saved[id] ?? ""));
  // Pick up changes made elsewhere (another laptop, voided points), unless mid-edit.
  useEffect(() => {
    if (!dirty) setPoints(saved);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [saved]);

  const save = async () => {
    setBusy(true);
    const before = saved;
    const ok = await run("house.points", { activityId: a.id, points }, "Points saved");
    setBusy(false);
    if (ok !== undefined) setUndo(before);
  };
  const undoSave = async () => {
    if (!undo) return;
    const before = undo;
    setUndo(null);
    if ((await run("house.points", { activityId: a.id, points: before }, "Points put back")) !== undefined) setPoints(before);
  };
  const row = (id: string, label: ReactNode, style?: CSSProperties) => (
    <label key={id} className="house-pad__team" style={style}>
      {label}
      <input
        className="input input--small input--num"
        type="number"
        inputMode="numeric"
        min={0}
        value={points[id] ?? ""}
        onChange={(e) => setPoints({ ...points, [id]: e.target.value.replace(/\D/g, "") })}
        onKeyDown={(e) => e.key === "Enter" && dirty && !busy && save()}
        placeholder="Points"
        aria-label={`Points for ${typeof label === "string" ? label : id === HOUSE_ID ? "the House" : "this team"}`}
      />
    </label>
  );

  return (
    <div className="house-pad">
      <h4 className="callout__title">Points</h4>
      <div className="house-pad__teams">
        {view.teams.map((t) => row(t.id, <span className="team-tag">{teamDisplayName(t)}</span>, teamStyle(t)))}
        {row(HOUSE_ID, <span className="team-tag team-tag--house">🏠 The House</span>)}
      </div>
      <div className="row">
        <p className="host__muted">The TV doesn't show them until you show the results or the leaderboard.</p>
        <span className="row">
          {undo && !dirty && (
            <button className="btn btn--ghost" onClick={undoSave}>
              Undo
            </button>
          )}
          <button className="btn btn--primary" disabled={!dirty || busy} onClick={save}>
            {busy ? "Saving…" : "Save the points"}
          </button>
        </span>
      </div>
    </div>
  );
}

/** The photo the TV shows while a Beat the House round is up. */
export function ActivityPhoto({ activity: a, run }: { activity: ActivityView; run: Run }) {
  const code = useContext(EventCodeContext);
  const file = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const upload = async (f: File | undefined) => {
    if (!f) return;
    setBusy(true);
    setError(null);
    try {
      await run("activity.image", { activityId: a.id, imageId: await uploadQuizImage(f) }, "Photo added");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
      if (file.current) file.current.value = "";
    }
  };
  return (
    <div className="activity-photo">
      {a.imageId ? (
        <>
          <img className="activity-photo__img" src={imageUrl(a.imageId, code)} alt="" />
          <div className="activity-photo__actions">
            <span className="host__muted">Shown on the TV with the game's name.</span>
            <button type="button" className="btn btn--small btn--ghost" disabled={busy} onClick={() => file.current?.click()}>
              {busy ? "Uploading…" : "Change the photo"}
            </button>
            <button type="button" className="btn btn--small btn--ghost" disabled={busy} onClick={() => run("activity.image", { activityId: a.id, imageId: null }, "Photo removed")}>
              Remove
            </button>
          </div>
        </>
      ) : (
        <button type="button" className="btn btn--small btn--ghost" disabled={busy} onClick={() => file.current?.click()}>
          {busy ? "Uploading…" : "📷 Add a photo for the TV"}
        </button>
      )}
      <input ref={file} type="file" accept="image/*" hidden onChange={(e) => upload(e.target.files?.[0])} />
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
