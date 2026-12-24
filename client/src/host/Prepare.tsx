// "Ready for the night?": everything still to do before the event, in one
// list. Each item jumps to where it's fixed.

import { ROUND_QUESTIONS, type HostView } from "../../../shared/types";
import { EVENT } from "../event";

interface Item {
  key: string;
  done: boolean;
  text: string;
  /** Where to fix it: a running order activity, or a panel's heading id. */
  go?: { activityId: string } | { panel: string };
  optional?: boolean;
}

/** Selects an activity in the Scoring panel and scrolls to it. */
export function goToActivity(activityId: string): void {
  window.dispatchEvent(new CustomEvent("fm:select-activity", { detail: activityId }));
  document.getElementById("scoring-h")?.scrollIntoView({ behavior: "smooth", block: "start" });
}

function goToPanel(id: string): void {
  document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
}

export function readiness(view: HostView): Item[] {
  const items: Item[] = [];
  const slots = view.runSheet.map((id) => view.activities.find((a) => a.id === id)).filter((a) => !!a);
  for (const a of slots) {
    if (a.format === "quiz") {
      items.push({
        key: `q-${a.id}`,
        done: a.questionCount >= ROUND_QUESTIONS,
        text: `${a.name}: ${a.questionCount} of ${ROUND_QUESTIONS} questions`,
        go: { activityId: a.id },
      });
    } else if (a.house) {
      items.push({
        key: `h-${a.id}`,
        done: !!a.description.trim(),
        text: a.description.trim() ? `${a.name}: described` : `${a.name}: name the game and describe it (Edit)`,
        go: { activityId: a.id },
      });
    }
  }

  const guests = view.roster.filter((p) => p.status !== "pending" && p.status !== "excluded");
  const players = guests.filter((p) => !p.house);
  const notDone = guests.filter((p) => !view.questionnaires[p.id]);
  items.push({
    key: "survey",
    done: guests.length > 0 && notDone.length === 0,
    text: !guests.length
      ? "No guests yet"
      : notDone.length
        ? `Survey: ${notDone.length} still to do (${notDone.map((p) => p.name).join(", ")})`
        : `Survey: everyone's done (${guests.length})`,
    go: { panel: "quest-h" },
  });
  const sv = EVENT.survey;
  const missingExtras = players.filter((p) => {
    const q = view.questionnaires[p.id];
    if (!q) return false;
    return (
      (sv.baby && !p.snaps.baby) ||
      (sv.oldest && !p.snaps.oldest) ||
      sv.custom.some((c) => (c.kind === "photo" ? !p.snaps[c.id] : !q.custom?.[c.id]?.trim())) ||
      (sv.screen && q.screenMinutes == null)
    );
  });
  if (missingExtras.length) {
    items.push({
      key: "extras",
      done: false,
      text: `Survey photos or answers missing: ${missingExtras.map((p) => p.name).join(", ")}`,
      go: { panel: "quest-h" },
    });
  }
  const noPhoto = guests.filter((p) => !p.photo);
  items.push({
    key: "photos",
    done: noPhoto.length === 0 && guests.length > 0,
    text: noPhoto.length ? `Profile photos: ${noPhoto.length} without one` : "Profile photos: everyone has one",
    go: { panel: "quest-h" },
    optional: true,
  });

  // One mission per team.
  const missions = view.missions.list.length;
  const teamsNeeded = Math.max(1, Math.floor(players.length / Math.max(2, view.draw.teamSize)));
  if (view.settings.missions) items.push({
    key: "missions",
    done: players.length > 0 && missions >= teamsNeeded,
    text:
      missions >= teamsNeeded
        ? `Secret missions: ${missions} written, one for each of about ${teamsNeeded} teams`
        : `Secret missions: ${missions} written, ${teamsNeeded - missions} more needed (one per team, about ${teamsNeeded} teams)`,
    go: { panel: "missions-h" },
  });

  const pushOn = players.filter((p) => p.pushOn).length;
  // Notifications are for secret missions.
  if (view.settings.missions) items.push(
    view.pushReady
      ? {
          key: "push",
          done: players.length > 0 && pushOn === players.length,
          text: `Notifications: ${pushOn} of ${players.length} players have them on`,
          go: { panel: "missions-h" },
          optional: true,
        }
      : { key: "push", done: false, text: "Set up notifications: add the VAPID_PRIVATE_KEY secret in Cloudflare", go: { panel: "missions-h" } },
  );
  items.push({
    key: "trophy",
    done: !!view.prize.trophyImageId,
    text: view.prize.trophyImageId ? "Trophy photo added" : "Add a trophy photo",
    go: { panel: "prize-h" },
    optional: true,
  });
  items.push({
    key: "memories",
    done: view.memories.length > 0,
    text: view.memories.length ? `Welcome slideshow: ${view.memories.length} photos` : "Add photos for the welcome slideshow",
    go: { panel: "memories-h" },
    optional: true,
  });
  return items;
}

export function ReadinessChecklist({ view }: { view: HostView }) {
  const items = readiness(view);
  const must = items.filter((i) => !i.optional);
  const ready = must.filter((i) => i.done).length;
  return (
    <section className="panel readiness" aria-labelledby="ready-h">
      <header className="panel__head">
        <h2 id="ready-h" className="panel__title">
          Ready for the night?
        </h2>
        <span className="panel__meta">
          {ready} of {must.length} done
        </span>
      </header>
      <div className="readiness__bar" aria-hidden>
        <span style={{ width: `${(ready / Math.max(1, must.length)) * 100}%` }} />
      </div>
      <ul className="readiness__list">
        {items.map((i) => (
          <li key={i.key} className={`readiness__item${i.done ? " is-done" : ""}`}>
            <span className="readiness__mark" aria-label={i.done ? "Done" : "To do"}>
              {i.done ? "✓" : "○"}
            </span>
            <span className="readiness__text">
              {i.text}
              {i.optional && !i.done && <span className="host__muted"> (optional)</span>}
            </span>
            {i.go && !i.done && (
              <button
                type="button"
                className="btn btn--small btn--ghost"
                onClick={() => ("activityId" in i.go! ? goToActivity(i.go.activityId) : goToPanel(i.go!.panel))}
              >
                Go there
              </button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
