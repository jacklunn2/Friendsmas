// A clip playing full screen on the TV, with sound (Block 4). The control room
// drives it: play, pause, restart and skip. A clip starts from the beginning
// (or where it was paused) once it's ready, and plays through smoothly: it
// never jumps ahead to make up for loading time. Only a TV that reloads in the
// middle of a clip picks it up where the control room says it should be.

import { useEffect, useRef, useState } from "react";
import { type StageView, type VideoPlayback } from "../../../shared/types";
import { clipSrc } from "./videoCache";

export function VideoOverlay({ view, serverNow }: { view: StageView; serverNow: () => number }) {
  const pb = view.video!;
  return <Player key={`${pb.videoId}-${pb.seq}`} pb={pb} code={view.eventCode} serverNow={serverNow} />;
}

function Player({ pb, code, serverNow }: { pb: VideoPlayback; code: string; serverNow: () => number }) {
  const ref = useRef<HTMLVideoElement>(null);
  const [blocked, setBlocked] = useState(false);
  const [ended, setEnded] = useState(false);
  // Fixed for this playback: switching to the downloaded copy mid-play would restart it.
  const [src] = useState(() => clipSrc(pb.videoId, code));

  useEffect(() => {
    const v = ref.current;
    if (!v) return;
    // Where to start: where it was paused or restarted, unless this TV has come in well after it started (a reload).
    const elapsed = pb.playing ? serverNow() - pb.since : 0;
    const from = (elapsed > 8000 ? pb.positionMs + elapsed : pb.positionMs) / 1000;
    const start = () => {
      if (!Number.isFinite(v.duration) || from < v.duration) {
        if (Math.abs(v.currentTime - from) > 0.3) v.currentTime = Math.max(0, from);
      }
      if (pb.playing) {
        v.play().then(
          () => setBlocked(false),
          () => setBlocked(true),
        );
      } else v.pause();
    };
    // Start once enough has loaded to play smoothly (or after 3 seconds, whatever's there).
    let done = false;
    const go = () => {
      if (done) return;
      done = true;
      start();
    };
    if (v.readyState >= 3) go();
    else v.addEventListener("canplay", go, { once: true });
    const fallback = setTimeout(go, 3000);
    return () => {
      clearTimeout(fallback);
      v.removeEventListener("canplay", go);
    };
  }, [pb.playing, pb.positionMs, pb.since, serverNow]);

  return (
    <div className="video-overlay">
      <video ref={ref} className="video-overlay__video" src={src} playsInline preload="auto" onEnded={() => setEnded(true)} />
      {blocked && (
        <button className="video-overlay__blocked" onClick={() => ref.current?.play().then(() => setBlocked(false), () => {})}>
          ▶ Click to play the video with sound
        </button>
      )}
      {!pb.playing && !ended && <div className="video-overlay__paused" aria-hidden>❚❚</div>}
    </div>
  );
}
