import type React from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FINAL_REVEAL_MS, SPIN_MS, imageUrl, photoUrl, teamDisplayName, type RevealEventView, type StageView } from "../../../shared/types";
import { audioOn, enableAudio, onAudioChange, sfx } from "../audio";
import { storage, useRoom, useTicker } from "../net";
import { useUpdateReady } from "../update";
import { Avatar, ConnectionBanner, EventCodeContext, formatClock, playerMap, TeamCard, teamStyle, Wordmark } from "../ui";
import { HouseFaceOff } from "./HouseFaceOff";
import { MissionsReveal } from "./MissionsReveal";
import { PollStage } from "./PollStage";
import { preloadClips } from "./videoCache";
import { GrandPrize } from "./Prize";
import { QuizStage } from "./QuizStage";
import { Rules } from "./Rules";
import { ActivityIntro, ActivityResults, Standings } from "./Scoreboard";
import { VideoOverlay } from "./VideoOverlay";
import { Welcome } from "./Welcome";
import { Wheel } from "./Wheel";
import { eventName, BASE } from "../event";

// Timing of one reveal inside the server's spin cooldown.
const CELEBRATE_MS = 2600;
const WHEEL_MS = SPIN_MS - CELEBRATE_MS - 600;
const FINAL_MS = FINAL_REVEAL_MS - 400;

type Anim =
  | { kind: "spin"; event: RevealEventView; phase: "spinning" | "landed" }
  | { kind: "final"; event: RevealEventView };

export function StageApp({ code }: { code: string }) {
  // On the host's laptop the control-room sign-in is shared, which lets
  // the wheel itself be clicked to spin. Guests' browsers don't have it.
  const getToken = useCallback(() => storage("fm.hostToken").get(), []);
  const { view, status, unauthorized, serverNow, send } = useRoom<StageView>({ role: "stage", code, getToken });
  // Download the clips coming up, so they start smoothly.
  const preload = view?.preloadVideos.join(",") ?? "";
  useEffect(() => {
    if (view && preload) preloadClips(view.preloadVideos, view.eventCode);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preload]);
  const [started, setStarted] = useState(false);
  const box = useTvBox(view?.tvFit ?? 100);
  // A newer Friendsmas is live: reload by itself until the stage is started
  // (a reload turns off sound and full screen), then just offer it.
  const updateReady = useUpdateReady(60_000);
  useEffect(() => {
    if (updateReady && !started) location.reload();
  }, [updateReady, started]);

  // The stage plays each reveal before showing the new state, so the TV
  // always shows the wheel landing before the team card fills in.
  const [shown, setShown] = useState<StageView | null>(null);
  const [anim, setAnim] = useState<Anim | null>(null);
  const latest = useRef<StageView | null>(null);
  const shownRef = useRef<StageView | null>(null);
  shownRef.current = shown;
  const animRef = useRef<Anim | null>(null);
  animRef.current = anim;

  const apply = useCallback((next: StageView) => {
    const prev = shownRef.current;
    const ev = next.draw.lastEvent;
    if (prev && ev && next.draw.step === prev.draw.step + 1 && prev.draw.phase !== "draft") {
      if (ev.final) {
        setAnim({ kind: "final", event: ev });
        if (audioOn()) sfx.drumroll(FINAL_MS / 1000 - 1.2);
      } else {
        setAnim({ kind: "spin", event: ev, phase: "spinning" });
      }
      return;
    }
    setShown(next);
  }, []);

  useEffect(() => {
    if (!view) return;
    latest.current = view;
    if (!animRef.current) apply(view);
  }, [view, apply]);

  const finishAnim = useCallback(() => {
    setAnim(null);
    const next = latest.current;
    if (!next) return;
    setShown(next);
    // If more steps arrived during the animation (rare), jump straight to them.
  }, []);

  // Final reveal and post-landing celebration timers.
  useEffect(() => {
    if (!anim) return;
    if (anim.kind === "final") {
      const t1 = setTimeout(() => audioOn() && sfx.finale(), FINAL_MS - 1300);
      const t2 = setTimeout(finishAnim, FINAL_MS);
      return () => {
        clearTimeout(t1);
        clearTimeout(t2);
      };
    }
    if (anim.phase === "landed") {
      const t = setTimeout(finishAnim, CELEBRATE_MS);
      return () => clearTimeout(t);
    }
  }, [anim, finishAnim]);

  // Joining chime.
  const joinedCount = shown?.players.filter((p) => p.status === "joined").length ?? 0;
  const prevJoined = useRef(joinedCount);
  useEffect(() => {
    if (joinedCount > prevJoined.current && audioOn()) sfx.chime();
    prevJoined.current = joinedCount;
  }, [joinedCount]);

  const canSpinNow =
    !!shown?.canSpin && !anim && (shown.draw.phase === "locked" || shown.draw.phase === "revealing") && !shown.intermission;
  const spinNow = useCallback(() => {
    const step = latest.current?.draw.step;
    if (step === undefined) return;
    send("draw.spin", { expectedStep: step }).catch(() => {});
  }, [send]);

  // A presentation clicker or the keyboard can spin too.
  useEffect(() => {
    if (!canSpinNow || !started) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat) return;
      if (e.key === " " || e.key === "Enter" || e.key === "ArrowRight" || e.key === "PageDown") {
        e.preventDefault();
        spinNow();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [canSpinNow, started, spinNow]);

  // Sound can switch itself off later (sleep, a new sound output): watch for
  // it, turn it back on with the next click or key press, and show a button.
  const [soundOn, setSoundOn] = useState(true);
  useEffect(() => {
    if (!started) return;
    setSoundOn(audioOn());
    const stop = onAudioChange(setSoundOn);
    const wake = () => {
      if (!audioOn()) void enableAudio().then(setSoundOn);
    };
    const poll = setInterval(() => setSoundOn(audioOn()), 3000);
    window.addEventListener("pointerdown", wake);
    window.addEventListener("keydown", wake);
    document.addEventListener("visibilitychange", wake);
    return () => {
      stop();
      clearInterval(poll);
      window.removeEventListener("pointerdown", wake);
      window.removeEventListener("keydown", wake);
      document.removeEventListener("visibilitychange", wake);
    };
  }, [started]);

  // "Test the TV sound" from the control room: a fanfare, and a note on screen saying whether sound is on here.
  const [soundTest, setSoundTest] = useState<"on" | "off" | null>(null);
  // Undefined until the first view arrives: a test from before this page opened doesn't replay.
  const lastTest = useRef<number | null | undefined>(undefined);
  const testAt = view ? (view.soundTestAt ?? null) : undefined;
  useEffect(() => {
    if (testAt === undefined) return;
    if (lastTest.current === undefined || testAt === lastTest.current) {
      lastTest.current = testAt;
      return;
    }
    lastTest.current = testAt;
    if (!testAt) return;
    const on = started && audioOn();
    if (on) sfx.fanfare();
    setSoundTest(on ? "on" : "off");
    const t = setTimeout(() => setSoundTest(null), 6000);
    return () => clearTimeout(t);
  }, [testAt, started]);

  const start = async () => {
    // A chime straight away, so whoever starts the TV knows the sound works.
    if (await enableAudio()) sfx.chime();
    try {
      await document.documentElement.requestFullscreen?.();
    } catch {
      // fullscreen is optional
    }
    setStarted(true);
  };

  if (unauthorized) {
    return (
      <main className="stage stage--message">
        <Wordmark className="wordmark--stage" />
        <p className="stage__lede">{unauthorized}</p>
        <p className="stage__lede">
          <a className="stage__link" href={`${BASE}/tv?new`}>
            Connect this screen with a code
          </a>
        </p>
      </main>
    );
  }

  if (!shown) {
    return (
      <main className="stage stage--message">
        <Wordmark className="wordmark--stage" />
        <p className="stage__lede">Setting the stage…</p>
      </main>
    );
  }

  return (
    <EventCodeContext.Provider value={shown.eventCode}>
    <div className="stage-box" style={box}>
    <main className="stage">
      <ConnectionBanner status={status} />
      {updateReady && started && (
        <button className="stage-update" onClick={() => location.reload()}>
          {eventName()} was updated: click to refresh, then Start the stage again
        </button>
      )}
      {soundTest && (
        <div className={`sound-test sound-test--${soundTest}`} role="status">
          {soundTest === "on"
            ? "🔊 Sound test: playing a fanfare. If you can't hear it, the sound is going somewhere other than these speakers."
            : started
              ? "🔇 Sound test: sound is switched off on this screen. Click the “Sound is off” button."
              : "🔇 Sound test: click “Start the stage” on this screen to turn sound on."}
        </div>
      )}
      {started && !soundOn && (
        <button
          className="stage-update stage-sound"
          onClick={() => {
            void enableAudio().then((on) => {
              setSoundOn(on);
              if (on) sfx.chime();
            });
          }}
        >
          🔇 Sound is off. Click here to turn it back on
        </button>
      )}
      {!started && (
        <button className="stage-start" onClick={start}>
          <span className="stage-start__title">Start the stage</span>
          <span className="stage-start__hint">Turns on sound and goes full screen. Do this once, before guests arrive.</span>
        </button>
      )}
      <StageScene view={shown} anim={anim} serverNow={serverNow} onSpin={canSpinNow ? spinNow : undefined} onLanded={() => {
        if (audioOn()) sfx.landed();
        setAnim((a) => (a && a.kind === "spin" ? { ...a, phase: "landed" } : a));
      }} />
      {shown.video && <VideoOverlay view={shown} serverNow={serverNow} />}
    </main>
    </div>
    </EventCodeContext.Provider>
  );
}

interface SceneProps {
  onSpin?: () => void;
  view: StageView;
  anim: Anim | null;
  serverNow: () => number;
  onLanded: () => void;
}

function StageScene({ view, anim, serverNow, onLanded, onSpin }: SceneProps) {
  const trophyUrl = view.prize.trophyImageId ? imageUrl(view.prize.trophyImageId, view.eventCode) : null;
  if (view.intermission) return <Intermission trophyUrl={trophyUrl} />;
  const { phase } = view.draw;
  // The rules of the evening can go up at any point, except while the wheel is spinning.
  if (view.stage.screen === "rules" && !anim) return <Rules view={view} />;
  if (phase === "draft") return <Welcome view={view} trophyUrl={trophyUrl} />;
  if (phase !== "complete" || anim) return <Draw view={view} anim={anim} onLanded={onLanded} onSpin={onSpin} />;
  switch (view.stage.screen) {
    case "welcome":
      return <Welcome view={view} trophyUrl={trophyUrl} />;
    case "rules":
      return <Rules view={view} />;
    case "poll":
      return view.poll ? <PollStage key={`${view.poll.activityId}-${view.poll.question?.id ?? "intro"}`} view={view} serverNow={serverNow} /> : <Teams view={view} serverNow={serverNow} />;
    case "house":
      return view.houseReveal ? <HouseFaceOff key={view.houseReveal.activityId} view={view} /> : <Teams view={view} serverNow={serverNow} />;
    case "prize":
      return <GrandPrize view={view} />;
    case "missions":
      return view.missionsReveal ? <MissionsReveal view={view} /> : <Teams view={view} serverNow={serverNow} />;
    case "activity":
      return <ActivityIntro key={view.stage.activityId} view={view} serverNow={serverNow} />;
    case "quiz":
      return view.quiz ? <QuizStage key={`${view.quiz.activityId}-${view.quiz.question?.id ?? "intro"}`} view={view} serverNow={serverNow} /> : <Teams view={view} serverNow={serverNow} />;
    case "results":
      return view.results ? <ActivityResults key={view.results.activityId} view={view} /> : <Teams view={view} serverNow={serverNow} />;
    case "standings":
    case "final":
      return view.standings ? (
        <Standings key={`${view.standings.seq}-${view.stage.screen}`} view={view} />
      ) : (
        <Teams view={view} serverNow={serverNow} />
      );
    default:
      return <Teams view={view} serverNow={serverNow} />;
  }
}

function Intermission({ trophyUrl }: { trophyUrl: string | null }) {
  return (
    <section className="scene scene--centre intermission">
      <Wordmark className="wordmark--stage" />
      <p className="stage__lede">Back in a moment</p>
      {trophyUrl && (
        <figure className="intermission__trophy">
          <img src={trophyUrl} alt={`The ${eventName()} trophy`} />
          <figcaption>Still up for grabs…</figcaption>
        </figure>
      )}
    </section>
  );
}

function Draw({ view, anim, onLanded, onSpin }: { view: StageView; anim: Anim | null; onLanded: () => void; onSpin?: () => void }) {
  const players = useMemo(() => playerMap(view.players), [view.players]);
  const wheelNames = view.draw.pool.map((id) => {
    const p = players.get(id);
    return { id, name: p?.name ?? "?", emoji: p?.emoji ?? "", photo: p ? photoUrl(p, view.eventCode) : null };
  });
  const spinTarget = anim?.kind === "spin" ? anim.event.playerIds[0] : null;
  const landed = anim?.kind === "spin" && anim.phase === "landed";
  const lastId = view.draw.lastEvent && !view.draw.lastEvent.final ? view.draw.lastEvent.playerIds[0] : null;
  const winner = spinTarget ? players.get(spinTarget) : null;
  const winnerTeam = anim ? view.teams.find((t) => t.id === anim.event.teamId) : null;

  return (
    <section className="scene draw">
      <div className="draw__wheel">
        <Wheel
          names={wheelNames}
          spin={anim?.kind === "spin" ? { targetId: anim.event.playerIds[0], key: anim.event.step } : null}
          durationMs={WHEEL_MS}
          winnerId={landed ? spinTarget : null}
          onTick={() => audioOn() && sfx.tick()}
          onLanded={onLanded}
          onHubClick={onSpin}
        />
        {landed && winner && winnerTeam && (
          <div className="draw__callout" style={teamStyle(winnerTeam)}>
            <Avatar player={winner} className="draw__callout-photo" />
            <span className="draw__callout-name">{winner.name}</span>
            <span className="draw__callout-team">
              joins {teamDisplayName(winnerTeam)}
            </span>
          </div>
        )}
        {anim?.kind === "final" && winnerTeam && (
          <FinalReveal event={anim.event} teamName={teamDisplayName(winnerTeam)} players={players} colour={winnerTeam.colour} />
        )}
        {!anim && view.draw.step === 0 && <p className="draw__prompt">The draw is locked. Let's spin.</p>}
      </div>
      <div className="draw__teams">
        {view.teams.map((t) => (
          <TeamCard key={t.id} team={t} players={players} showSeats highlightId={lastId} />
        ))}
      </div>
    </section>
  );
}

function FinalReveal({
  event,
  teamName,
  players,
  colour,
}: {
  event: RevealEventView;
  teamName: string;
  colour: string;
  players: ReturnType<typeof playerMap>;
}) {
  const [named, setNamed] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setNamed(true), FINAL_MS - 2600);
    return () => clearTimeout(t);
  }, []);
  const names = event.playerIds.map((id) => players.get(id)).filter(Boolean);
  return (
    <div className="final-reveal" style={teamStyle({ colour })}>
      {!named ? (
        <p className="final-reveal__suspense">…which means</p>
      ) : (
        <>
          <div className="final-reveal__photos">
            {names.map((p) => (
              <Avatar key={p!.id} player={p!} className="final-reveal__photo" />
            ))}
          </div>
          <p className="final-reveal__names">{names.map((p) => p!.name).join(names.length > 2 ? ", " : " & ")}</p>
          <p className="final-reveal__team">
            are {teamName}
          </p>
        </>
      )}
    </div>
  );
}

function Teams({ view, serverNow }: { view: StageView; serverNow: () => number }) {
  const players = useMemo(() => playerMap(view.players), [view.players]);
  const naming = view.naming;
  useTicker(250, naming.phase === "open");
  const left = naming.deadline ? naming.deadline - serverNow() : 0;
  return (
    <section className="scene teams-scene">
      <header className="teams-scene__head">
        {naming.phase === "open" ? (
          <>
            <h2 className="stage__heading">Pick your team name on your phone</h2>
            <p className="countdown" aria-live="off">
              {formatClock(left)}
            </p>
          </>
        ) : (
          <h2 className="stage__heading stage__heading--big">Meet the teams</h2>
        )}
      </header>
      <div className={`teams-grid teams-grid--${Math.min(view.teams.length, 7)}`}>
        {view.teams.map((t) => (
          <TeamCard key={t.id} team={t} players={players} size="lg" />
        ))}
      </div>
    </section>
  );
}

/**
 * The TV picture: the biggest 16:9 box that fits what the TV browser really
 * shows (its toolbars and odd window sizes left out), shrunk by the host's
 * "TV picture size" when the TV crops its edges, and centred.
 */
function useTvBox(fit: number): React.CSSProperties {
  const measure = () => {
    const vv = window.visualViewport;
    return { w: vv?.width || window.innerWidth, h: vv?.height || window.innerHeight };
  };
  const [size, setSize] = useState(measure);
  useEffect(() => {
    document.body.classList.add("is-stage");
    const update = () => setSize(measure());
    window.addEventListener("resize", update);
    window.visualViewport?.addEventListener("resize", update);
    document.addEventListener("fullscreenchange", update);
    const t = window.setInterval(update, 3000);
    return () => {
      document.body.classList.remove("is-stage");
      window.removeEventListener("resize", update);
      window.visualViewport?.removeEventListener("resize", update);
      document.removeEventListener("fullscreenchange", update);
      window.clearInterval(t);
    };
  }, []);
  const scale = Math.min(100, Math.max(80, fit)) / 100;
  const width = Math.floor(Math.min(size.w, (size.h * 16) / 9) * scale);
  const height = Math.floor((width * 9) / 16);
  return { width, height, marginTop: Math.max(0, Math.floor((size.h - height) / 2)) };
}
