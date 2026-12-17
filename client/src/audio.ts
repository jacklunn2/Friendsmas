// All sound is synthesised with Web Audio, so there are no audio files to
// host. Sound only ever plays on the stage (the TV).
//
// Everything runs through a big-room reverb and a compressor, so the TV
// sounds like a studio: brass stabs, timpani, cymbals and bells rather than
// beeps. The Beat the House announcement uses the browser's own speech voice,
// pitched down, over a low brass hit.
//
// How the sound reaches the speakers: every effect is recorded ahead of time
// into an ordinary MP3 in /sounds (scripts/render-sounds.py makes them from
// the code below) and played through an <audio> element, the same way video
// clips play. Some TV browsers report Web Audio as running yet play only the
// noise in it (clicks), never the tones; ordinary audio files always get
// through. If a file is missing, the browser renders the sound itself into a
// WAV, and failing that plays it live.

/** The live audio context: unlocked by "Start the stage", and what says whether sound is on. */
let live: AudioContext | null = null;
let liveMix: { dry: GainNode; wet: GainNode } | null = null;
/** The context a sound is being built in right now (the live one, or an offline one while rendering). */
let ctx: BaseAudioContext | null = null;
let dry: GainNode | null = null;
let wet: GainNode | null = null;

const OFFLINE = typeof OfflineAudioContext !== "undefined";
const RATE = 44100;

/** The compressor and reverb every sound runs through. */
function mix(c: BaseAudioContext): { dry: GainNode; wet: GainNode } {
  const comp = c.createDynamicsCompressor();
  comp.threshold.value = -14;
  comp.ratio.value = 4;
  comp.attack.value = 0.004;
  comp.release.value = 0.25;
  const master = c.createGain();
  master.gain.value = 0.9;
  master.connect(comp).connect(c.destination);
  const d = c.createGain();
  d.connect(master);
  const reverb = c.createConvolver();
  reverb.buffer = impulse(c, 3.2, 2.6);
  const w = c.createGain();
  w.gain.value = 0.5;
  w.connect(reverb).connect(master);
  return { dry: d, wet: w };
}

export async function enableAudio(): Promise<boolean> {
  try {
    if (!live) {
      live = new AudioContext();
      liveMix = mix(live);
    }
    // A silent clip, played from the click, lets later <audio> playback start on its own.
    void unlockMedia();
    await live.resume();
    // Wake the speech engine too, so the first announcement isn't delayed.
    window.speechSynthesis?.getVoices();
    if (live.state === "running") prerender();
    return live.state === "running";
  } catch {
    return false;
  }
}

export function audioOn(): boolean {
  return live?.state === "running";
}

/** True once "Start the stage" has turned sound on at least once. */
export function audioStarted(): boolean {
  return !!live;
}

/**
 * Calls back whenever sound turns on or off. Browsers quietly suspend sound
 * (the screen or laptop sleeps, the sound output changes, e.g. plugging in
 * HDMI), so the stage watches for it, tries to resume and, if the browser
 * won't allow that without a click, offers a button.
 */
export function onAudioChange(cb: (on: boolean) => void): () => void {
  if (!live) return () => {};
  const c = live;
  const handler = () => {
    cb(c.state === "running");
    if (c.state !== "running" && c.state !== "closed") c.resume().catch(() => {});
  };
  c.addEventListener("statechange", handler);
  return () => c.removeEventListener("statechange", handler);
}

// ---------------------------------------------------------------------------
// Rendering and playing

const clips = new Map<string, Promise<string | null>>();

/** A finished sound as a 16-bit stereo WAV. */
function wav(buf: AudioBuffer): Blob {
  const channels = buf.numberOfChannels;
  const frames = buf.length;
  const bytes = frames * channels * 2;
  const view = new DataView(new ArrayBuffer(44 + bytes));
  const text = (at: number, s: string) => [...s].forEach((ch, i) => view.setUint8(at + i, ch.charCodeAt(0)));
  text(0, "RIFF");
  view.setUint32(4, 36 + bytes, true);
  text(8, "WAVE");
  text(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, channels, true);
  view.setUint32(24, buf.sampleRate, true);
  view.setUint32(28, buf.sampleRate * channels * 2, true);
  view.setUint16(32, channels * 2, true);
  view.setUint16(34, 16, true);
  text(36, "data");
  view.setUint32(40, bytes, true);
  const data = Array.from({ length: channels }, (_, c) => buf.getChannelData(c));
  let at = 44;
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < channels; c++) {
      const v = Math.max(-1, Math.min(1, data[c][i]));
      view.setInt16(at, v < 0 ? v * 0x8000 : v * 0x7fff, true);
      at += 2;
    }
  }
  return new Blob([view], { type: "audio/wav" });
}

/** Builds a sound in an offline context and renders it. */
async function renderBuffer(seconds: number, build: (t: number) => void): Promise<AudioBuffer> {
  const off = new OfflineAudioContext(2, Math.ceil(seconds * RATE), RATE);
  const was = { ctx, dry, wet };
  ({ dry, wet } = mix(off));
  ctx = off;
  try {
    build(0);
  } finally {
    ({ ctx, dry, wet } = was);
  }
  return off.startRendering();
}

/** Renders a sound (built by `build`, starting at time `t`) into a WAV, once per key. */
function clip(key: string, seconds: number, build: (t: number) => void): Promise<string | null> {
  let made = clips.get(key);
  if (!made) {
    made = (async () => {
      try {
        const buf = await renderBuffer(seconds, build);
        // Keep the loudest moment just under full scale, so nothing distorts.
        let peak = 0;
        for (let c = 0; c < buf.numberOfChannels; c++) for (const v of buf.getChannelData(c)) peak = Math.max(peak, Math.abs(v));
        if (peak > 0.9) for (let c = 0; c < buf.numberOfChannels; c++) {
          const d = buf.getChannelData(c);
          for (let i = 0; i < d.length; i++) d[i] *= 0.9 / peak;
        }
        return URL.createObjectURL(wav(buf));
      } catch {
        return null;
      }
    })();
    clips.set(key, made);
  }
  return made;
}

/** The recorded file for a sound, e.g. /sounds/fanfare.mp3 or /sounds/drumroll-2.5.mp3. */
export const soundFile = (key: string) => `/sounds/${key.replace(":", "-")}.mp3`;
const files = new Map<string, Promise<string | null>>();

/** Fetches a recorded sound once, kept in memory so it plays straight away. */
function fileClip(key: string): Promise<string | null> {
  let got = files.get(key);
  if (!got) {
    got = fetch(soundFile(key))
      .then(async (r) => (r.ok && (r.headers.get("content-type") ?? "").includes("audio") ? URL.createObjectURL(await r.blob()) : null))
      .catch(() => null);
    files.set(key, got);
  }
  return got;
}

/** Plays a sound: the recorded file, else rendered here into a WAV, else live. */
function run(key: string, seconds: number, build: (t: number) => void): void {
  if (!audioOn()) return;
  void fileClip(key)
    .then((url) => url ?? (OFFLINE ? clip(key, seconds, build) : null))
    .then((url) => {
      if (!url) return runLive(build);
      const a = new Audio(url);
      a.play().catch(() => runLive(build));
    });
}

function runLive(build: (t: number) => void): void {
  if (!live || !liveMix) return;
  ctx = live;
  ({ dry, wet } = liveMix);
  build(live.currentTime);
}

/** A moment of silence, played from the "Start the stage" click, so the browser lets audio play later. */
async function unlockMedia(): Promise<void> {
  try {
    const a = new Audio(URL.createObjectURL(wav(new AudioBuffer({ length: 441, numberOfChannels: 1, sampleRate: RATE }))));
    a.volume = 0;
    await a.play();
  } catch {
    // Nothing to unlock, or not allowed: playback will fall back to live sound.
  }
}

/** Loads every recorded sound after "Start the stage", one after another, so each plays straight away. */
function prerender(): void {
  const keys = [...allSounds().map((s) => s.key), "house-call", ...SECTION_CLIPS.map((c) => c.key)];
  void keys.reduce((p, key) => p.then(() => fileClip(key)).then(() => undefined), Promise.resolve());
}

/** A big hall: decaying stereo noise. */
function impulse(c: BaseAudioContext, seconds: number, decay: number): AudioBuffer {
  const len = Math.floor(c.sampleRate * seconds);
  const buf = c.createBuffer(2, len, c.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay);
  }
  return buf;
}

/** Sends a node to the dry mix and, by `send`, to the reverb. */
function out(node: AudioNode, send = 0.35) {
  if (!dry || !wet || !ctx) return;
  node.connect(dry);
  const s = ctx.createGain();
  s.gain.value = send;
  node.connect(s).connect(wet);
}

function env(g: GainNode, at: number, attack: number, peak: number, hold: number, release: number) {
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(peak, at + attack);
  g.gain.setValueAtTime(peak, at + attack + hold);
  g.gain.exponentialRampToValueAtTime(0.0001, at + attack + hold + release);
}

function tone(freq: number, at: number, dur: number, type: OscillatorType = "triangle", level = 0.25, send = 0.3) {
  if (!ctx) return;
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, at);
  env(g, at, 0.01, level, 0, dur);
  osc.connect(g);
  out(g, send);
  osc.start(at);
  osc.stop(at + dur + 0.1);
}

/** A brass note: three detuned saws through a filter that opens as it swells. */
function brass(freq: number, at: number, dur: number, level = 0.12, swell = 0.06, send = 0.4) {
  if (!ctx) return;
  const g = ctx.createGain();
  const filter = ctx.createBiquadFilter();
  filter.type = "lowpass";
  filter.Q.value = 1.2;
  filter.frequency.setValueAtTime(freq * 1.5, at);
  filter.frequency.linearRampToValueAtTime(freq * 6, at + swell + 0.05);
  filter.frequency.linearRampToValueAtTime(freq * 3, at + dur);
  env(g, at, swell, level, Math.max(0, dur - swell - 0.25), 0.35);
  const lfo = ctx.createOscillator();
  const lfoGain = ctx.createGain();
  lfo.frequency.value = 5.2;
  lfoGain.gain.value = freq * 0.006;
  lfo.connect(lfoGain);
  for (const detune of [-9, 0, 8]) {
    const osc = ctx.createOscillator();
    osc.type = "sawtooth";
    osc.frequency.setValueAtTime(freq, at);
    osc.detune.value = detune;
    lfoGain.connect(osc.frequency);
    osc.connect(filter);
    osc.start(at);
    osc.stop(at + dur + 0.5);
  }
  lfo.start(at);
  lfo.stop(at + dur + 0.5);
  filter.connect(g);
  out(g, send);
}

function chord(freqs: number[], at: number, dur: number, level = 0.08, swell = 0.06) {
  freqs.forEach((f) => brass(f, at, dur, level, swell));
}

/** A timpani: a pitch-dropping sine with a soft mallet click. */
function timpani(at: number, freq = 98, level = 0.7, decay = 1.4) {
  if (!ctx) return;
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = "sine";
  osc.frequency.setValueAtTime(freq * 1.6, at);
  osc.frequency.exponentialRampToValueAtTime(freq, at + 0.08);
  osc.frequency.exponentialRampToValueAtTime(freq * 0.92, at + decay);
  env(g, at, 0.005, level, 0.02, decay);
  osc.connect(g);
  out(g, 0.45);
  osc.start(at);
  osc.stop(at + decay + 0.1);
  noise(at, 0.05, level * 0.25, "lowpass", 1200, 0.2);
}

/** A deep cinematic boom. */
function boom(at: number, level = 0.9) {
  if (!ctx) return;
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = "sine";
  osc.frequency.setValueAtTime(90, at);
  osc.frequency.exponentialRampToValueAtTime(32, at + 1.6);
  env(g, at, 0.01, level, 0.1, 2.2);
  osc.connect(g);
  out(g, 0.6);
  osc.start(at);
  osc.stop(at + 2.5);
  noise(at, 0.6, level * 0.35, "lowpass", 300, 0.6);
}

function noise(at: number, dur: number, level: number, type: BiquadFilterType = "bandpass", freq = 900, send = 0.3) {
  if (!ctx) return;
  const len = Math.max(1, Math.floor(ctx.sampleRate * dur));
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2);
  const src = ctx.createBufferSource();
  const filter = ctx.createBiquadFilter();
  const g = ctx.createGain();
  filter.type = type;
  filter.frequency.value = freq;
  g.gain.value = level;
  src.buffer = buf;
  src.connect(filter).connect(g);
  out(g, send);
  src.start(at);
}

/** A whoosh: noise through a filter that sweeps from `from` Hz to `to` Hz. */
function sweep(at: number, dur: number, from: number, to: number, level = 0.3, send = 0.4) {
  if (!ctx) return;
  const len = Math.max(1, Math.floor(ctx.sampleRate * dur));
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * Math.sin((Math.PI * i) / len);
  const src = ctx.createBufferSource();
  const filter = ctx.createBiquadFilter();
  const g = ctx.createGain();
  filter.type = "bandpass";
  filter.Q.value = 2.5;
  filter.frequency.setValueAtTime(from, at);
  filter.frequency.exponentialRampToValueAtTime(to, at + dur);
  g.gain.value = level;
  src.buffer = buf;
  src.connect(filter).connect(g);
  out(g, send);
  src.start(at);
}

function cymbal(at: number, level = 0.35, dur = 2.6) {
  noise(at, dur, level, "highpass", 5500, 0.5);
  noise(at, dur * 0.6, level * 0.5, "bandpass", 3200, 0.4);
}

function bell(freq: number, at: number, dur = 1.8, level = 0.14) {
  tone(freq, at, dur, "sine", level, 0.5);
  tone(freq * 2.76, at, dur * 0.55, "sine", level * 0.35, 0.5);
  tone(freq * 5.4, at, dur * 0.3, "sine", level * 0.15, 0.5);
}

function snareRoll(at: number, seconds: number, from = 0.06, to = 0.32) {
  const rate = 22;
  const hits = Math.floor(seconds * rate);
  for (let i = 0; i < hits; i++) {
    const p = i / hits;
    noise(Math.max(at, at + i / rate + (Math.random() - 0.5) * 0.006), 0.07, from + (to - from) * p * p, "bandpass", 1800, 0.25);
  }
}

// Notes (Hz)
const C3 = 130.81, G2 = 98, C4 = 261.63, E4 = 329.63, G4 = 392, C5 = 523.25, E5 = 659.25, G5 = 783.99, C6 = 1046.5;
const Bb3 = 233.08, F4 = 349.23, D5 = 587.33;
const D4 = 293.66, A4 = 440, F5 = 698.46, A5 = 880, E6 = 1318.5, G6 = 1568;

// Each sound: how long it lasts (with its reverb tail) and how to build it from time t.
const SOUNDS = {
  /** The peg hitting the pointer as the wheel turns. */
  tick: {
    seconds: 0.8,
    build(t: number) {
      noise(t, 0.025, 0.25, "highpass", 2500, 0.05);
      tone(2200, t, 0.03, "square", 0.03, 0.05);
    },
  },
  /** Someone joined: a short sparkle of sleigh bells. */
  chime: {
    seconds: 4,
    build(t: number) {
      [C6, E5 * 2, G5 * 2].forEach((f, i) => bell(f, t + i * 0.08, 1.6, 0.08));
      for (let i = 0; i < 6; i++) noise(t + i * 0.05, 0.08, 0.05, "highpass", 7000, 0.3);
    },
  },
  /** A name is revealed, an answer lands: a brass fanfare with a timpani and cymbal. */
  fanfare: {
    seconds: 6.5,
    build(t: number) {
      brass(G4, t, 0.16, 0.1, 0.02);
      brass(G4, t + 0.18, 0.16, 0.1, 0.02);
      brass(G4, t + 0.36, 0.16, 0.1, 0.02);
      chord([C4, E4, G4, C5], t + 0.56, 1.9, 0.075, 0.05);
      chord([C3], t + 0.56, 1.9, 0.12, 0.05);
      timpani(t + 0.56, G2, 0.8);
      cymbal(t + 0.56, 0.28, 2.4);
      bell(C6, t + 0.6, 2.2, 0.06);
    },
  },
  /** A row lands on the leaderboard: a deep hit. */
  thud: {
    seconds: 4.5,
    build(t: number) {
      timpani(t, G2, 0.85, 1.2);
      brass(C3, t, 0.5, 0.1, 0.02);
      brass(G2 * 2, t, 0.5, 0.06, 0.02);
    },
  },
  /** Time's up or answers close: a long game-show buzzer. */
  buzzer: {
    seconds: 5,
    build(t: number) {
      [110, 116.5, 220.5].forEach((f, i) => {
        if (!ctx) return;
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        const filter = ctx.createBiquadFilter();
        osc.type = "square";
        osc.frequency.value = f;
        filter.type = "lowpass";
        filter.frequency.value = 1400;
        env(g, t, 0.01, i === 2 ? 0.05 : 0.11, 1.1, 0.3);
        osc.connect(filter).connect(g);
        out(g, 0.2);
        osc.start(t);
        osc.stop(t + 1.6);
      });
    },
  },
  /** The last seconds counting down: a ticking clock with a heartbeat. */
  pip: {
    seconds: 1.8,
    build(t: number) {
      noise(t, 0.04, 0.5, "bandpass", 2400, 0.15);
      tone(880, t, 0.08, "triangle", 0.12, 0.2);
      timpani(t, 60, 0.35, 0.4);
    },
  },
  /** The big ones: everyone's on a team, the winners, the Grand Prize. */
  finale: {
    seconds: 11,
    build(t: number) {
      // Rising call.
      [G4, C5, E5, G5].forEach((f, i) => brass(f, t + i * 0.16, 0.22, 0.09, 0.02));
      // Hold the big chord, with a second swell.
      chord([C4, E4, G4, C5, E5], t + 0.7, 2.6, 0.06, 0.08);
      chord([C3], t + 0.7, 2.6, 0.12, 0.08);
      timpani(t + 0.7, G2, 0.9, 1.6);
      cymbal(t + 0.7, 0.35, 3.2);
      chord([Bb3, D5, F4], t + 3.1, 0.5, 0.06, 0.04);
      chord([C4, E4, G4, C5, G5], t + 3.6, 3.2, 0.065, 0.1);
      chord([C3], t + 3.6, 3.2, 0.13, 0.1);
      timpani(t + 3.6, G2, 1, 2);
      cymbal(t + 3.6, 0.4, 4);
      [C6, E5 * 2, G5 * 2, C6 * 2].forEach((f, i) => bell(f, t + 3.7 + i * 0.12, 2.4, 0.06));
    },
  },
  /** Under "THE HOUSE": a deep, ominous brass hit. */
  houseHit: {
    seconds: 7.5,
    build(t: number) {
      boom(t, 1);
      chord([C3 / 2, C3, 155.56, G2 * 2], t, 2.8, 0.13, 0.05);
      timpani(t, 49, 1, 2.4);
      cymbal(t, 0.3, 3.5);
    },
  },
  /** Before "Can you beat… THE HOUSE!": a quiet snare roll. */
  houseRoll: {
    seconds: 4,
    build(t: number) {
      snareRoll(t, 1.6, 0.04, 0.18);
    },
  },
  /** An answer reveal: two quick brass chords, "ta-da!". */
  tada: {
    seconds: 4,
    build(t: number) {
      chord([C4, E4, G4], t, 0.14, 0.08, 0.015);
      chord([C4, F4, A4, C5], t + 0.17, 1.1, 0.075, 0.02);
      chord([C3], t + 0.17, 1.1, 0.1, 0.02);
      timpani(t + 0.17, C3, 0.55, 0.8);
      cymbal(t + 0.17, 0.18, 1.6);
    },
  },
  /** An answer reveal: a glockenspiel running up, with a shimmer. */
  sparkle: {
    seconds: 4,
    build(t: number) {
      [C5, E5, G5, C6, E6, G6].forEach((f, i) => bell(f, t + i * 0.07, 1.5, 0.09));
      bell(C6 * 2, t + 0.5, 2, 0.06);
      for (let i = 0; i < 10; i++) noise(t + 0.3 + i * 0.04, 0.06, 0.04, "highpass", 8000, 0.4);
    },
  },
  /** An answer reveal: a harp sweeping up onto a warm chord. */
  harp: {
    seconds: 4.5,
    build(t: number) {
      const notes = [C4, D4, E4, G4, A4, C5, D5, E5, G5, A5, C6];
      notes.forEach((f, i) => tone(f, t + i * 0.045, 1.4, "triangle", 0.09, 0.5));
      [C5, E5, G5].forEach((f) => bell(f, t + 0.55, 2.2, 0.07));
      tone(C3, t + 0.55, 1.8, "sine", 0.18, 0.3);
    },
  },
  /** A game-show "ding ding ding!" with a bass hit. */
  ding: {
    seconds: 3.5,
    build(t: number) {
      [0, 0.16, 0.32].forEach((d) => bell(E5 * 2, t + d, 1.2, 0.13));
      bell(G5 * 2, t + 0.32, 1.6, 0.07);
      timpani(t + 0.32, G2, 0.6, 0.8);
    },
  },
  /** A guest lands on the wheel: a whoosh up into a punchy hit. */
  whoosh: {
    seconds: 4,
    build(t: number) {
      sweep(t, 0.55, 300, 5000, 0.35);
      timpani(t + 0.52, G2, 0.85, 1);
      chord([G4, C5, E5], t + 0.52, 0.7, 0.08, 0.015);
      chord([C3], t + 0.52, 0.7, 0.12, 0.015);
      cymbal(t + 0.52, 0.2, 1.8);
    },
  },
  /** Answers close, time's up: a soft two-note "ding-dong" on mellow bells, with a low hum. */
  closed: {
    seconds: 3.5,
    build(t: number) {
      tone(G5, t, 0.9, "sine", 0.16, 0.4);
      tone(G5 * 2, t, 0.25, "sine", 0.03, 0.4);
      tone(C5, t + 0.32, 1.4, "sine", 0.18, 0.45);
      tone(C5 * 2, t + 0.32, 0.35, "sine", 0.035, 0.45);
      tone(C3, t + 0.32, 1.2, "sine", 0.08, 0.2);
    },
  },
  /** Leading the leaderboard, beating the House: a rising brass call onto a big chord. */
  victory: {
    seconds: 5.5,
    build(t: number) {
      [C4, E4, G4].forEach((f, i) => brass(f, t + i * 0.12, 0.14, 0.1, 0.015));
      brass(C5, t + 0.36, 0.3, 0.1, 0.02);
      brass(A4, t + 0.68, 0.14, 0.09, 0.015);
      chord([F4, A4, C5, F5], t + 0.84, 1.6, 0.07, 0.04);
      chord([F4 / 2], t + 0.84, 1.6, 0.12, 0.04);
      timpani(t + 0.84, F4 / 4, 0.85, 1.2);
      cymbal(t + 0.84, 0.25, 2.2);
    },
  },
};

type SoundName = keyof typeof SOUNDS;
const play = (name: SoundName) => run(name, SOUNDS[name].seconds, SOUNDS[name].build);

/** Drumrolls come in half-second lengths from 1 to 12 seconds, each recorded once. */
const ROLL_MIN = 1;
const ROLL_MAX = 12;
const rollLength = (seconds: number) => Math.min(ROLL_MAX, Math.max(ROLL_MIN, Math.round(seconds * 2) / 2));
function rollBuild(s: number) {
  return (t: number) => {
    snareRoll(t, s);
    // Low timpani rumble underneath, building.
    for (let i = 0; i < s * 6; i++) timpani(t + i / 6, G2 * 0.75, 0.12 + (i / (s * 6)) * 0.35, 0.3);
    cymbal(t + s, 0.4, 3);
    timpani(t + s, G2, 0.9, 1.8);
  };
}

/** Before something big: a snare roll that builds, ending on a crash. */
function drumroll(seconds: number): void {
  const s = rollLength(seconds);
  run(`drumroll:${s}`, s + 4.5, rollBuild(s));
}

/** Leaderboard music: a tense minor-key bed that builds for `s` seconds and stops just as the leader is revealed. */
const BED_MIN = 3;
const BED_MAX = 16;
const bedLength = (seconds: number) => Math.min(BED_MAX, Math.max(BED_MIN, Math.floor(seconds)));
function bedBuild(s: number) {
  return (t: number) => {
    const beat = 0.5;
    const beats = Math.floor(s / beat);
    const Eb3 = 155.56, Ab2 = 103.83, C2 = 65.41;
    // Low strings: a drone that swells across the whole bed.
    for (const f of [C2, C2 * 1.5, C3]) brass(f, t, s, f === C3 ? 0.035 : 0.05, Math.min(3, s * 0.6), 0.5);
    for (let i = 0; i < beats; i++) {
      const at = t + i * beat;
      const p = i / Math.max(1, beats - 1);
      // A heartbeat on the timpani, getting louder.
      timpani(at, i % 4 === 2 ? Ab2 : G2 * 0.67, 0.18 + 0.4 * p, 0.45);
      // Stabbing brass on the off-beats: C, C, E flat, C… then A flat near the end.
      const note = p > 0.7 && i % 4 === 3 ? Ab2 * 2 : [C3, C3, Eb3, C3][i % 4];
      brass(note, at + beat / 2, 0.16, 0.05 + 0.05 * p, 0.015, 0.3);
    }
    // The last stretch: a rising whoosh and a snare roll into the reveal.
    const rise = Math.min(2.5, s * 0.4);
    sweep(t + s - rise, rise, 200, 3000, 0.18);
    snareRoll(t + s - rise, rise, 0.03, 0.22);
  };
}

/** Plays the leaderboard music so it stops just as the leader is revealed, `untilLeader` ms from now. */
function bed(untilLeader: number): void {
  const s = bedLength(untilLeader / 1000);
  const wait = Math.max(0, untilLeader - s * 1000);
  setTimeout(() => run(`bed:${s}`, s + 1.5, bedBuild(s)), wait);
}

/** Every sound there is, with its file key: what scripts/render-sounds.py records. */
export function allSounds(): { key: string; seconds: number; build: (t: number) => void }[] {
  const named = (Object.keys(SOUNDS) as SoundName[]).map((name) => ({ key: name as string, seconds: SOUNDS[name].seconds, build: SOUNDS[name].build }));
  const rolls = [];
  for (let s = ROLL_MIN; s <= ROLL_MAX; s += 0.5) rolls.push({ key: `drumroll:${s}`, seconds: s + 4.5, build: rollBuild(s) });
  const beds = [];
  for (let s = BED_MIN; s <= BED_MAX; s++) beds.push({ key: `bed:${s}`, seconds: s + 1.5, build: bedBuild(s) });
  return [...named, ...rolls, ...beds];
}

/** For scripts/render-sounds.py: one sound as a WAV, at an even loudness. */
export async function recordSound(key: string): Promise<Blob> {
  const s = allSounds().find((x) => x.key === key);
  if (!s) throw new Error(`No sound called ${key}`);
  const buf = await renderBuffer(s.seconds, s.build);
  // Every sound at the same loudness (TV speakers lose quiet ones), the wheel's clicks a little softer.
  const target = key === "tick" ? 0.5 : 0.9;
  let peak = 0;
  for (let c = 0; c < buf.numberOfChannels; c++) for (const v of buf.getChannelData(c)) peak = Math.max(peak, Math.abs(v));
  if (peak > 0) for (let c = 0; c < buf.numberOfChannels; c++) {
    const d = buf.getChannelData(c);
    for (let i = 0; i < d.length; i++) d[i] *= target / peak;
  }
  return wav(buf);
}

/** Picks one of `names` at random, never the one played last time. */
function rotate(names: SoundName[]): () => void {
  let last: SoundName | null = null;
  return () => {
    const choices = names.filter((n) => n !== last);
    last = choices[Math.floor(Math.random() * choices.length)];
    play(last);
  };
}

export const sfx = {
  tick: () => play("tick"),
  /** A quiz answer is revealed: one of four stings, never twice in a row. */
  reveal: rotate(["tada", "sparkle", "harp", "ding"]),
  /** A guest lands on the wheel. */
  landed: rotate(["whoosh", "tada", "fanfare"]),
  ding: () => play("ding"),
  sparkle: () => play("sparkle"),
  victory: () => play("victory"),
  /** Answers close or time's up: soft, not a buzzer. */
  closed: () => play("closed"),
  /** Music under a leaderboard reveal, ending as the leader appears `untilLeader` ms from now. */
  bed,
  chime: () => play("chime"),
  fanfare: () => play("fanfare"),
  drumroll,
  thud: () => play("thud"),
  buzzer: () => play("buzzer"),
  pip: () => play("pip"),
  finale: () => play("finale"),
  houseHit: () => play("houseHit"),
};

// ---------------------------------------------------------------------------
// Speech: the announcer

function announcerVoice(): SpeechSynthesisVoice | null {
  const voices = window.speechSynthesis?.getVoices() ?? [];
  const english = voices.filter((v) => v.lang.toLowerCase().startsWith("en"));
  const prefer = [
    /Google UK English Male/i,
    /Daniel/i,
    /Microsoft (Ryan|Guy|Christopher|Eric|George|William)/i,
    /Arthur|Gordon|Oliver|Lee|James/i,
    /male/i,
  ];
  for (const p of prefer) {
    const v = english.find((x) => p.test(x.name));
    if (v) return v;
  }
  return english.find((v) => /en-(GB|AU)/i.test(v.lang)) ?? english[0] ?? null;
}

function say(text: string, pitch: number, rate: number): Promise<void> {
  return new Promise((resolve) => {
    const synth = window.speechSynthesis;
    if (!synth) return resolve();
    const u = new SpeechSynthesisUtterance(text);
    const v = announcerVoice();
    if (v) u.voice = v;
    u.pitch = pitch;
    u.rate = rate;
    u.volume = 1;
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      resolve();
    };
    u.onend = finish;
    u.onerror = finish;
    // Some browsers never fire onend: don't wait forever.
    setTimeout(finish, 3500 + text.length * 120);
    synth.speak(u);
  });
}

/** "Can you beat… THE HOUSE!" in a deep announcer voice, over a brass hit. */
export async function announceHouse(): Promise<void> {
  if (!audioOn()) return;
  // The recorded announcement (public/sounds/house-call.mp3: tense music, then the voice on its own, then a brass hit),
  // which every TV can play. The browser's own voice is only a fallback.
  const url = await fileClip("house-call");
  if (url) {
    const a = new Audio(url);
    const ended = new Promise<void>((resolve) => {
      a.onended = () => resolve();
      a.onerror = () => resolve();
    });
    try {
      await a.play();
      return ended;
    } catch {
      // fall back to the browser's voice below
    }
  }
  window.speechSynthesis?.cancel();
  play("houseRoll");
  await say("Can you beat", 0.55, 0.82);
  await new Promise((r) => setTimeout(r, 350));
  sfx.houseHit();
  await say("THE HOUSE!", 0.1, 0.62);
}

/** Section dividers with a recorded announcement (public/sounds/section-*.mp3), matched by title. */
const SECTION_CLIPS: { key: string; titles: string[] }[] = [
  { key: "section-who-is-in-the-mash", titles: ["who is in the mash", "whos in the mash", "face mash", "facemash"] },
  { key: "section-whos-who", titles: ["whos who"] },
  { key: "section-do-you-know-the-house", titles: ["do you know the house"] },
  { key: "section-polls", titles: ["polls", "poll", "poll time", "the polls"] },
];

const titleKey = (s: string) =>
  s
    .toLocaleLowerCase()
    .replace(/[’'?!.…]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

/** The recorded announcement for a section divider's title, if there is one. */
export function sectionClipFor(title: string): string | null {
  const k = titleKey(title);
  return SECTION_CLIPS.find((c) => c.titles.includes(k))?.key ?? null;
}

/** Plays a section divider's announcement once its recording has loaded. */
export async function announceSection(key: string): Promise<void> {
  if (!audioOn()) return;
  const url = await fileClip(key);
  if (!url) return;
  try {
    await new Audio(url).play();
  } catch {
    // Not allowed to play: the divider just shows without the voice.
  }
}
