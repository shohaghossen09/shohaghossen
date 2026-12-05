/**
 * Sound for SHOBOT's About world, synthesised live with the Web Audio API (no audio files, no downloads):
 *  - a chill generative music loop (pads, bass, plucks, a wandering marimba-ish melody, soft shaker)
 *  - a revving engine that follows speed / throttle / boost, wind and tyre squeal
 *  - horn, bumps (wall / crate / ball / cone / pin / landing), jump whoosh, station chimes, birdsong
 * Browsers only allow audio after a gesture, so everything starts on the first key press or tap.
 * Muting suspends the audio context entirely, so a muted world costs nothing.
 */

export type BumpKind = "wall" | "crate" | "ball" | "cone" | "pin" | "land" | "tree" | "metal" | "stone" | "wood" | "splash" | "brick" | "lamp" | "blast";

export interface EngineState {
  /** ground speed in world units / s */
  speed: number;
  throttle: number;
  boosting: boolean;
  airborne: boolean;
  /** 0..1 sideways slip */
  skid: number;
  /** engine speed 0..1.05 (follows the gearbox) and the current gear */
  rpm: number;
  gear: number;
  shifting: boolean;
  /** wheel-spin / brake-lock / front and rear slip, all 0..1 */
  spin: number;
  lock: number;
  slipF: number;
  slipR: number;
  /** 0 = tarmac, 1 = grass */
  grass: number;
  handbrake: boolean;
  reversing: boolean;
  /** 0..1: how deep in water the wheels are (wading hiss and spray) */
  water?: number;
  /** 0..1: how close the buggy is to the beach (waves rolling in) */
  shore?: number;
  /** wind strength (0..1.5) from the world's gusts */
  wind?: number;
  /** 0..1: how far the world has turned to night (crickets) */
  night?: number;
  /** vertical speed of the body on its springs */
  heaveV: number;
  steer: number;
}

export interface WorldAudio {
  /** call from a user gesture */
  unlock(): void;
  setMuted(muted: boolean): void;
  readonly muted: boolean;
  readonly active: boolean;
  update(dt: number, s: EngineState): void;
  horn(on: boolean): void;
  /** pan -1..1 and near 0..1 place the sound relative to the car */
  bump(kind: BumpKind, strength: number, pan?: number, near?: number): void;
  jump(): void;
  chime(index: number): void;
  /** a bird call, placed in the stereo field; kind 0 = songbird, 1 = gull */
  chirp(kind: number, pan?: number, near?: number): void;
  /** a frog's croak (a quick rattle of pulses, then a lower one), placed in the stereo field */
  croak(pan?: number, near?: number): void;
  /** a thunderclap: near 0..1 (1 = right overhead: a sharp crack then a long roll), delay in seconds (the flash is seen first) */
  thunder(near?: number, delay?: number, pan?: number): void;
  /** one wingbeat: a soft flutter of feathers, power 0..1 */
  flap(near?: number, pan?: number, power?: number): void;
  /** a startled burst of fast wingbeats (a flock or songbird flushing); count beats */
  flutter(near?: number, pan?: number, count?: number): void;
  /** a brick (or letter block) dragging across the ground: call every frame while one slides; speed in m/s, near 0..1 */
  scrape(speed: number, pan?: number, near?: number): void;
  /** the pop and crackle of a fire; near 0..1, called a few times a second while something burns */
  crackle(near?: number, pan?: number): void;
  dispose(): void;
}

type Ctx = AudioContext;

const NOTE = (midi: number) => 440 * Math.pow(2, (midi - 69) / 12);

// C major 7 – A minor 7 – F major 7 – G sus: two bars each (chord tones as MIDI notes)
const CHORDS: { root: number; tones: number[] }[] = [
  { root: 36, tones: [60, 64, 67, 71] },
  { root: 33, tones: [57, 60, 64, 67] },
  { root: 41, tones: [57, 60, 64, 65] },
  { root: 31, tones: [55, 60, 62, 65] },
];
const PENTA = [0, 2, 4, 7, 9]; // C D E G A
const BPM = 88;
const STEP = 60 / BPM / 4; // one 16th note

export function createAudio(initiallyMuted: boolean): WorldAudio {
  const Ctor: typeof AudioContext | undefined =
    typeof window !== "undefined" ? window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext : undefined;

  let ctx: Ctx | null = null;
  let muted = initiallyMuted;
  let unlocked = false;
  let disposed = false;

  // graph nodes (created on unlock)
  let master!: GainNode;
  let musicBus!: GainNode;
  let sfxBus!: GainNode;
  let lastChirp = 0;
  let lastCroak = 0;
  let lastCrackle = 0;
  let lastFlap = 0;
  let cricketT = 0;
  let noiseBuf!: AudioBuffer;
  let engA!: OscillatorNode;
  let engB!: OscillatorNode;
  let engLP!: BiquadFilterNode;
  let engAM!: GainNode;
  let engLfo!: OscillatorNode;
  let engLfoAmt!: GainNode;
  let engOut!: GainNode;
  let windG!: GainNode;
  let windBP!: BiquadFilterNode;
  let skidG!: GainNode;
  let skidBP!: BiquadFilterNode;
  let rollBP!: BiquadFilterNode;
  let rollG!: GainNode;
  let ambG!: GainNode;
  let ambLP!: BiquadFilterNode;
  let waterG!: GainNode;
  let waterBP!: BiquadFilterNode;
  let shoreG!: GainNode;
  let shoreLP!: BiquadFilterNode;
  let wavePh = 0;
  let wavePer = 1;
  let rustleG!: GainNode;
  let rustleBP!: BiquadFilterNode;
  let fizzG!: GainNode;
  let howlG!: GainNode;
  let howlBP!: BiquadFilterNode;
  let whistle!: OscillatorNode;
  let whistleG!: GainNode;
  let roarG!: GainNode;
  let prevThr = 0, prevShift = false, prevHb = false, prevHeaveV = 0;
  let beepT = 0, susT = 0, crunchAcc = 0, gust = 0;
  let hornG!: GainNode;
  let hornOn = false;

  const lastBump: Record<string, number> = {};

  // real recordings (public/sfx): decoded once after the first unlock; until they arrive the synthesised sounds play
  const samples: { hits?: AudioBuffer; boom?: AudioBuffer; thunder?: AudioBuffer; scrape?: AudioBuffer } = {};
  // [start, length] in seconds of each brick knock inside brick_hits.wav (a short list first = the light ones)
  const HITS: [number, number][] = [[0.65, 0.226], [0.926, 0.181], [1.157, 0.226], [1.433, 0.181], [1.664, 0.226], [2.59, 0.251], [2.891, 0.201], [0, 0.6], [1.94, 0.6]];
  let scrapeSrc: AudioBufferSourceNode | null = null;
  let scrapeGain: GainNode | null = null;
  let scrapePan: StereoPannerNode | null = null;
  let scrapeLevel = 0;
  let scrapeRate = 1;
  let scrapePanV = 0;
  const loadSamples = (c: Ctx) => {
    const get = (name: string, set: (b: AudioBuffer) => void) => {
      try {
        void fetch(`/sfx/${name}`)
          .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error("sfx"))))
          .then((ab) => new Promise<AudioBuffer>((res, rej) => c.decodeAudioData(ab, res, rej)))
          .then((b) => {
            if (!disposed) set(b);
          })
          .catch(() => undefined);
      } catch {
        /* no fetch: stay synthesised */
      }
    };
    get("brick_hits.wav", (b) => (samples.hits = b));
    get("explosion.mp3", (b) => (samples.boom = b));
    get("thunder.mp3", (b) => (samples.thunder = b));
    get("scrape.mp3", (b) => {
      samples.scrape = b;
      startScrape(c);
    });
  };
  /** one-shot from a decoded buffer: gain, playback rate, optional slice, optional low-pass (distance) */
  const playSample = (c: Ctx, out: AudioNode, buf: AudioBuffer, t: number, gain: number, rate = 1, off = 0, len = 0, lp = 0) => {
    const src = c.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = rate;
    const g = c.createGain();
    g.gain.value = gain;
    let tail: AudioNode = src;
    if (lp > 0) {
      const f = c.createBiquadFilter();
      f.type = "lowpass";
      f.frequency.value = lp;
      src.connect(f);
      tail = f;
    }
    tail.connect(g);
    g.connect(out);
    const dur = len > 0 ? len : buf.duration - off;
    if (len > 0) {
      const fade = Math.min(0.03, len * 0.25);
      g.gain.setValueAtTime(gain, t + Math.max(0, len / rate - fade));
      g.gain.linearRampToValueAtTime(0, t + len / rate);
    }
    src.start(t, off, dur);
    src.onended = () => {
      try { src.disconnect(); g.disconnect(); } catch { /* gone */ }
    };
  };
  /** the looping brick-on-concrete scrape: silent until something slides (see scrape()) */
  const startScrape = (c: Ctx) => {
    if (scrapeSrc || !samples.scrape) return;
    scrapeSrc = c.createBufferSource();
    scrapeSrc.buffer = samples.scrape;
    scrapeSrc.loop = true;
    scrapeGain = c.createGain();
    scrapeGain.gain.value = 0;
    scrapeSrc.connect(scrapeGain);
    if (typeof c.createStereoPanner === "function") {
      scrapePan = c.createStereoPanner();
      scrapeGain.connect(scrapePan);
      scrapePan.connect(sfxBus);
    } else scrapeGain.connect(sfxBus);
    scrapeSrc.start();
  };
  let nextStep = 0;
  let step = 0;
  let timer = 0;
  let birdT = 3;
  let melodyIdx = 2;
  let seed = 90210;
  const rnd = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
    return ((seed >>> 0) % 100000) / 100000;
  };

  const env = (g: GainNode, t: number, peak: number, attack: number, decay: number) => {
    g.gain.cancelScheduledValues(t);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(peak, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
  };

  const tone = (bus: AudioNode, type: OscillatorType, freq: number, t: number, peak: number, attack: number, decay: number, lp = 0, glideTo = 0) => {
    if (!ctx) return;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (glideTo) o.frequency.exponentialRampToValueAtTime(glideTo, t + attack + decay);
    env(g, t, peak, attack, decay);
    let tail: AudioNode = g;
    o.connect(g);
    if (lp) {
      const f = ctx.createBiquadFilter();
      f.type = "lowpass";
      f.frequency.value = lp;
      g.connect(f);
      tail = f;
    }
    tail.connect(bus);
    o.start(t);
    o.stop(t + attack + decay + 0.05);
  };

  const noise = (bus: AudioNode, t: number, peak: number, dur: number, type: BiquadFilterType, freq: number, q = 0.7) => {
    if (!ctx) return;
    const s = ctx.createBufferSource();
    s.buffer = noiseBuf;
    s.loopStart = 0;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    const g = ctx.createGain();
    env(g, t, peak, 0.004, dur);
    s.connect(f);
    f.connect(g);
    g.connect(bus);
    s.start(t, rnd() * 0.8);
    s.stop(t + dur + 0.06);
  };

  // ------------------------------------------------------------------------------------------------ music
  const scheduleStep = (t: number, n: number) => {
    if (!ctx) return;
    const inBar = n % 16;
    const chord = CHORDS[Math.floor(n / 32) % CHORDS.length];
    const sw = inBar % 2 ? STEP * 0.18 : 0; // light swing on the off 16ths
    const tt = t + sw;

    // pad: re-voiced every chord change
    if (n % 32 === 0) {
      for (let i = 0; i < chord.tones.length; i++) {
        const f = NOTE(chord.tones[i]);
        tone(musicBus, "sine", f, t, 0.05, 1.1, 5.2, 1100);
        tone(musicBus, "triangle", f * 1.003, t, 0.018, 1.3, 5.0, 900);
      }
    }
    // bass on beats 1, "and of 2", 3
    if (inBar === 0 || inBar === 6 || inBar === 8 || inBar === 14) {
      const f = NOTE(chord.root + (inBar === 14 ? 7 : 0));
      tone(musicBus, "triangle", f, tt, inBar === 0 ? 0.22 : 0.15, 0.012, 0.55, 520);
    }
    // soft kick on 1 and 3
    if (inBar === 0 || inBar === 8) tone(musicBus, "sine", 120, tt, 0.2, 0.004, 0.2, 0, 42);
    // shaker on every 8th, accent on the off-beats
    if (inBar % 2 === 0) noise(musicBus, tt, inBar % 4 === 2 ? 0.05 : 0.028, 0.05, "highpass", 6500, 0.6);
    // off-beat keys
    if (inBar === 4 || inBar === 12 || inBar === 10) {
      for (const k of [1, 2, 3]) tone(musicBus, "triangle", NOTE(chord.tones[k]), tt, 0.04, 0.006, 0.28, 1800);
    }
    // wandering marimba melody on pentatonic 8ths
    if (inBar % 2 === 0 && rnd() < (inBar % 8 === 0 ? 0.7 : 0.36)) {
      melodyIdx = Math.max(0, Math.min(9, melodyIdx + (rnd() < 0.5 ? -1 : 1) * (rnd() < 0.25 ? 2 : 1)));
      const note = 72 + PENTA[melodyIdx % 5] + 12 * Math.floor(melodyIdx / 5) - 12;
      const f = NOTE(note);
      tone(musicBus, "sine", f, tt, 0.09, 0.004, 0.42);
      tone(musicBus, "sine", f * 4, tt, 0.012, 0.002, 0.1);
    }
  };

  const pump = () => {
    if (!ctx || disposed || muted) return;
    if (ctx.state !== "running") return;
    if (nextStep < ctx.currentTime) nextStep = ctx.currentTime + 0.05;
    while (nextStep < ctx.currentTime + 0.45) {
      scheduleStep(nextStep, step);
      step++;
      nextStep += STEP;
    }
  };

  // ------------------------------------------------------------------------------------------------ setup
  const build = () => {
    if (!Ctor) return false;
    try {
      ctx = new Ctor();
    } catch {
      ctx = null;
      return false;
    }
    const c = ctx;
    master = c.createGain();
    master.gain.value = muted ? 0 : 0.85;
    const comp = c.createDynamicsCompressor();
    comp.threshold.value = -16;
    comp.ratio.value = 4;
    comp.attack.value = 0.01;
    comp.release.value = 0.2;
    master.connect(comp);
    comp.connect(c.destination);
    musicBus = c.createGain();
    musicBus.gain.value = 0.62;
    musicBus.connect(master);
    sfxBus = c.createGain();
    sfxBus.gain.value = 0.9;
    sfxBus.connect(master);

    // shared white-noise buffer
    const len = c.sampleRate * 2;
    noiseBuf = c.createBuffer(1, len, c.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;

    // engine: two detuned saws through a low-pass, chopped by a "putt-putt" LFO
    engA = c.createOscillator();
    engB = c.createOscillator();
    engA.type = "sawtooth";
    engB.type = "square";
    engLP = c.createBiquadFilter();
    engLP.type = "lowpass";
    engLP.frequency.value = 380;
    engLP.Q.value = 2.2;
    engAM = c.createGain();
    engAM.gain.value = 0.7;
    engLfo = c.createOscillator();
    engLfo.type = "sine";
    engLfo.frequency.value = 12;
    engLfoAmt = c.createGain();
    engLfoAmt.gain.value = 0.28;
    engLfo.connect(engLfoAmt);
    engLfoAmt.connect(engAM.gain);
    engOut = c.createGain();
    engOut.gain.value = 0.0;
    const engMix = c.createGain();
    engMix.gain.value = 0.5;
    engA.connect(engMix);
    const bGain = c.createGain();
    bGain.gain.value = 0.35;
    engB.connect(bGain);
    bGain.connect(engMix);
    engMix.connect(engLP);
    engLP.connect(engAM);
    engAM.connect(engOut);
    engOut.connect(sfxBus);
    engA.start();
    engB.start();
    engLfo.start();

    // wind
    const wind = c.createBufferSource();
    wind.buffer = noiseBuf;
    wind.loop = true;
    windBP = c.createBiquadFilter();
    windBP.type = "bandpass";
    windBP.frequency.value = 500;
    windBP.Q.value = 0.5;
    windG = c.createGain();
    windG.gain.value = 0.015;
    wind.connect(windBP);
    windBP.connect(windG);
    windG.connect(sfxBus);
    wind.start();

    // tyre squeal
    const sq = c.createBufferSource();
    sq.buffer = noiseBuf;
    sq.loop = true;
    const sqf = c.createBiquadFilter();
    sqf.type = "bandpass";
    sqf.frequency.value = 2300;
    sqf.Q.value = 9;
    skidBP = sqf;
    skidG = c.createGain();
    skidG.gain.value = 0;
    sq.connect(sqf);
    sqf.connect(skidG);
    skidG.connect(sfxBus);
    sq.start();

    // tyre roll noise: pitch and loudness follow the speed and the surface
    const rl = c.createBufferSource();
    rl.buffer = noiseBuf;
    rl.loop = true;
    rollBP = c.createBiquadFilter();
    rollBP.type = "bandpass";
    rollBP.frequency.value = 500;
    rollBP.Q.value = 0.7;
    rollG = c.createGain();
    rollG.gain.value = 0;
    rl.connect(rollBP);
    rollBP.connect(rollG);
    rollG.connect(sfxBus);
    rl.start();

    // ambient breeze with slow gusts
    const am = c.createBufferSource();
    am.buffer = noiseBuf;
    am.loop = true;
    ambLP = c.createBiquadFilter();
    ambLP.type = "lowpass";
    ambLP.frequency.value = 420;
    ambG = c.createGain();
    ambG.gain.value = 0.008;
    am.connect(ambLP);
    ambLP.connect(ambG);
    ambG.connect(sfxBus);
    am.start();

    // water: a wading hiss that follows speed, and slow waves breaking on the beach
    const wt = c.createBufferSource();
    wt.buffer = noiseBuf;
    wt.loop = true;
    waterBP = c.createBiquadFilter();
    waterBP.type = "bandpass";
    waterBP.frequency.value = 1100;
    waterBP.Q.value = 0.6;
    waterG = c.createGain();
    waterG.gain.value = 0;
    wt.connect(waterBP);
    waterBP.connect(waterG);
    waterG.connect(sfxBus);
    wt.start();
    const sh = c.createBufferSource();
    sh.buffer = noiseBuf;
    sh.loop = true;
    shoreLP = c.createBiquadFilter();
    shoreLP.type = "lowpass";
    shoreLP.frequency.value = 600;
    shoreG = c.createGain();
    shoreG.gain.value = 0;
    sh.connect(shoreLP);
    shoreLP.connect(shoreG);
    shoreG.connect(sfxBus);
    sh.start();

    // wind in the leaves (a bright rustle that comes in gusts), a low moving howl round the corners, and the fizz of foam draining down the sand
    const mk = (bt: BiquadFilterType, f: number, q: number) => {
      const n = c.createBufferSource();
      n.buffer = noiseBuf;
      n.loop = true;
      n.playbackRate.value = 0.9 + Math.random() * 0.2;
      const bp = c.createBiquadFilter();
      bp.type = bt;
      bp.frequency.value = f;
      bp.Q.value = q;
      const g = c.createGain();
      g.gain.value = 0;
      n.connect(bp);
      bp.connect(g);
      g.connect(sfxBus);
      n.start();
      return { bp, g };
    };
    const ru = mk("bandpass", 3000, 0.55);
    rustleBP = ru.bp; rustleG = ru.g;
    const hw = mk("bandpass", 260, 3.2);
    howlBP = hw.bp; howlG = hw.g;
    fizzG = mk("highpass", 3600, 0.5).g;

    // turbo whistle and flame roar while boosting
    whistle = c.createOscillator();
    whistle.type = "sine";
    whistle.frequency.value = 900;
    whistleG = c.createGain();
    whistleG.gain.value = 0;
    whistle.connect(whistleG);
    whistleG.connect(sfxBus);
    whistle.start();
    const roar = c.createBufferSource();
    roar.buffer = noiseBuf;
    roar.loop = true;
    const roarLP = c.createBiquadFilter();
    roarLP.type = "lowpass";
    roarLP.frequency.value = 800;
    roarG = c.createGain();
    roarG.gain.value = 0;
    roar.connect(roarLP);
    roarLP.connect(roarG);
    roarG.connect(sfxBus);
    roar.start();

    // horn (two square voices a major third apart)
    hornG = c.createGain();
    hornG.gain.value = 0;
    const hf = c.createBiquadFilter();
    hf.type = "lowpass";
    hf.frequency.value = 1700;
    for (const f of [349.2, 440]) {
      const o = c.createOscillator();
      o.type = "square";
      o.frequency.value = f;
      const og = c.createGain();
      og.gain.value = 0.5;
      o.connect(og);
      og.connect(hf);
      o.start();
    }
    hf.connect(hornG);
    hornG.connect(sfxBus);
    loadSamples(c);
    return true;
  };

  const applyMute = () => {
    if (!ctx) return;
    const t = ctx.currentTime;
    master.gain.cancelScheduledValues(t);
    master.gain.setTargetAtTime(muted ? 0 : 0.85, t, 0.05);
    if (muted) {
      window.clearInterval(timer);
      timer = 0;
      window.setTimeout(() => {
        if (muted && ctx && ctx.state === "running") void ctx.suspend().catch(() => undefined);
      }, 260);
    } else {
      void ctx.resume().then(() => {
        if (!muted && !timer) {
          nextStep = 0;
          timer = window.setInterval(pump, 90);
        }
      }).catch(() => undefined);
    }
  };

  const onVisibility = () => {
    if (!ctx || muted || !unlocked) return;
    if (document.hidden) void ctx.suspend().catch(() => undefined);
    else void ctx.resume().catch(() => undefined);
  };
  if (typeof document !== "undefined") document.addEventListener("visibilitychange", onVisibility);

  /** one bird voice. kind 0 = a songbird (picks one of several songs), 1 = gull, 2 = warbler, 3 = cuckoo, 4 = crow, 5 = woodpecker, 6 = sparrow, 7 = dove, 8 = robin */
  const birdCall = (kind: number, t: number, pan: number, near: number) => {
    if (!ctx) return;
    const v = Math.max(0.05, Math.min(1, near)) * 0.1;
    const bus = ctx.createGain();
    bus.gain.value = 1;
    let out: AudioNode = bus;
    if (typeof ctx.createStereoPanner === "function") {
      const pn = ctx.createStereoPanner();
      pn.pan.value = Math.max(-1, Math.min(1, pan));
      bus.connect(pn);
      out = pn;
    }
    out.connect(sfxBus);
    if (kind === 0) kind = [2, 6, 7, 8, 2, 8, 6, 3][Math.floor(rnd() * 8)];
    if (kind === 1) {
      // gull: two or three drawn-out, wavering cries
      const f0 = 900 + rnd() * 200;
      const n = 2 + Math.floor(rnd() * 2);
      for (let i = 0; i < n; i++) {
        const tt = t + i * (0.3 + rnd() * 0.06);
        tone(bus, "sawtooth", f0 * (1 + i * 0.07), tt, v, 0.012, 0.3, 2400, f0 * (rnd() < 0.5 ? 1.35 : 0.8));
        tone(bus, "sine", f0 * 2.02 * (1 + i * 0.07), tt, v * 0.3, 0.012, 0.22, 0, f0 * 2.2);
      }
    } else if (kind === 2) {
      // warbler: a quick run of rising and falling notes
      const base = 2200 + rnd() * 1400;
      const n = 5 + Math.floor(rnd() * 5);
      let f = base;
      for (let i = 0; i < n; i++) {
        f = Math.max(1800, Math.min(5200, f * (0.82 + rnd() * 0.4)));
        tone(bus, "sine", f, t + i * 0.075, v * 0.8, 0.005, 0.06, 0, f * (rnd() < 0.5 ? 1.18 : 0.86));
      }
    } else if (kind === 3) {
      // cuckoo: a soft, hollow two-note call
      const f = 560 + rnd() * 60;
      tone(bus, "sine", f * 1.26, t, v * 1.5, 0.02, 0.2, 0, f * 1.22);
      tone(bus, "sine", f, t + 0.28, v * 1.5, 0.02, 0.28, 0, f * 0.97);
      if (rnd() < 0.6) {
        tone(bus, "sine", f * 1.26, t + 0.95, v * 1.4, 0.02, 0.2, 0, f * 1.22);
        tone(bus, "sine", f, t + 1.23, v * 1.4, 0.02, 0.28, 0, f * 0.97);
      }
    } else if (kind === 4) {
      // crow: a rough caw, two or three times
      const n = 1 + Math.floor(rnd() * 3);
      for (let i = 0; i < n; i++) {
        const tt = t + i * 0.34;
        const f = 380 + rnd() * 90;
        tone(bus, "sawtooth", f, tt, v * 1.3, 0.012, 0.17, 1500, f * 0.78);
        noise(bus, tt, v * 0.7, 0.14, "bandpass", 900, 1.2);
      }
    } else if (kind === 5) {
      // woodpecker: a fast knocking drum
      const n = 9 + Math.floor(rnd() * 8);
      for (let i = 0; i < n; i++) noise(bus, t + i * 0.042, v * 1.6, 0.025, "bandpass", 1800 + rnd() * 200, 3);
    } else if (kind === 6) {
      // sparrow: chattering chips
      const n = 4 + Math.floor(rnd() * 5);
      for (let i = 0; i < n; i++) {
        const f = 3000 + rnd() * 1800;
        tone(bus, "square", f, t + i * (0.05 + rnd() * 0.05), v * 0.35, 0.003, 0.03, 4200, f * 0.8);
      }
    } else if (kind === 7) {
      // dove: soft, rolling coos
      const f = 330 + rnd() * 50;
      const seq = [1, 0.9, 1, 0.9, 0.9];
      seq.forEach((m, i) => tone(bus, "sine", f * m, t + (i < 1 ? 0 : 0.22 + i * 0.2), v * (i < 1 ? 1.1 : 1.5), 0.03, 0.22, 900, f * m * 0.96));
    } else {
      // robin: clear, liquid phrases with a trill
      const base = 2800 + rnd() * 1000;
      const ph = [1, 1.25, 1.12, 1.5, 1.2];
      ph.forEach((m, i) => tone(bus, "sine", base * m, t + i * 0.12, v * 0.9, 0.008, 0.1, 0, base * m * (i % 2 ? 1.1 : 0.9)));
      for (let i = 0; i < 6; i++) tone(bus, "sine", base * 1.4, t + 0.7 + i * 0.032, v * 0.6, 0.003, 0.03, 0, base * (i % 2 ? 1.5 : 1.3));
    }
  };

  const api: WorldAudio = {
    unlock() {
      if (unlocked || disposed) return;
      if (!build()) {
        unlocked = true; // nothing to unlock on this browser
        return;
      }
      unlocked = true;
      applyMute();
      // starter motor, then the engine catches
      if (ctx && !muted) {
        void ctx.resume().then(() => {
          if (!ctx || muted) return;
          const t = ctx.currentTime + 0.02;
          for (let i = 0; i < 6; i++) tone(sfxBus, "sawtooth", 24 + i * 1.5, t + i * 0.11, 0.09, 0.01, 0.09, 300);
          noise(sfxBus, t + 0.66, 0.12, 0.3, "lowpass", 600);
          tone(sfxBus, "sawtooth", 60, t + 0.66, 0.1, 0.02, 0.25, 500, 40);
        }).catch(() => undefined);
      }
    },
    setMuted(m) {
      muted = m;
      if (unlocked) applyMute();
    },
    get muted() {
      return muted;
    },
    get active() {
      return unlocked && !!ctx && !muted;
    },
    update(dt, s) {
      if (ctx && scrapeGain && scrapeSrc) {
        const t0 = ctx.currentTime;
        scrapeGain.gain.setTargetAtTime(muted ? 0 : scrapeLevel * 0.85, t0, 0.05);
        scrapeSrc.playbackRate.setTargetAtTime(scrapeRate, t0, 0.08);
        if (scrapePan) scrapePan.pan.setTargetAtTime(Math.max(-1, Math.min(1, scrapePanV)), t0, 0.08);
        scrapeLevel = 0; // the caller refreshes it every frame while something slides
      }
      if (!ctx || muted || ctx.state !== "running") return;
      const t = ctx.currentTime;
      // night: crickets, short trills of a high pure tone, one now and then from a random direction
      cricketT -= dt;
      if ((s.night ?? 0) > 0.3 && cricketT <= 0) {
        cricketT = 0.5 + rnd() * 1.1;
        const f = 4200 + rnd() * 700;
        const n = 3 + Math.floor(rnd() * 4);
        const bus = ctx.createGain();
        bus.gain.value = 1;
        if (typeof ctx.createStereoPanner === "function") {
          const pn = ctx.createStereoPanner();
          pn.pan.value = rnd() * 2 - 1;
          bus.connect(pn);
          pn.connect(sfxBus);
        } else bus.connect(sfxBus);
        for (let i = 0; i < n; i++) tone(bus, "sine", f, t + i * 0.075, 0.014 * (s.night ?? 0), 0.006, 0.04);
      }
      const sp = Math.min(1, s.speed / 27);
      const thr = Math.max(0, s.throttle);
      const rpm = s.rpm;
      // engine: firing frequency follows the gearbox rpm, so shifts and the rev limiter are audible
      const f0 = 34 + rpm * 150;
      const limiter = rpm > 1 && thr > 0.5;
      engA.frequency.setTargetAtTime(f0, t, 0.035);
      engB.frequency.setTargetAtTime(f0 * 0.5, t, 0.035);
      engLfo.frequency.setTargetAtTime(limiter ? 17 : f0 * 0.25, t, 0.04);
      engLfoAmt.gain.setTargetAtTime(limiter ? 0.6 : 0.34 - Math.min(1, rpm) * 0.2, t, 0.05);
      engLP.frequency.setTargetAtTime(230 + rpm * 900 * (0.55 + 0.45 * thr) + (s.boosting ? 450 : 0), t, 0.05);
      engOut.gain.setTargetAtTime(((s.airborne ? 0.05 : 0.085) + thr * 0.09 + rpm * 0.04) * (s.shifting ? 0.35 : 1), t, 0.05);
      // lifting off at high revs: exhaust crackle; upshift: blow-off puff
      if (prevThr > 0.5 && thr < 0.1 && rpm > 0.7) {
        for (let i = 0; i < 4; i++) noise(sfxBus, t + 0.04 + i * 0.07 + rnd() * 0.05, 0.05 * rpm, 0.03, "bandpass", 1200 + rnd() * 1400, 1.2);
      }
      if (s.shifting && !prevShift) {
        noise(sfxBus, t + 0.1, 0.045, 0.14, "bandpass", 2200, 0.8);
        if (s.boosting) tone(sfxBus, "square", 150, t + 0.12, 0.05, 0.002, 0.05, 700, 90);
      }
      prevThr = thr;
      prevShift = s.shifting;
      // turbo whistle + flame roar
      whistle.frequency.setTargetAtTime(700 + rpm * 2200, t, 0.06);
      whistleG.gain.setTargetAtTime(s.boosting ? 0.014 + rpm * 0.016 : 0, t, 0.08);
      roarG.gain.setTargetAtTime(s.boosting ? 0.07 : 0, t, 0.1);
      // wind, tyre roll (surface dependent), grass crunch, squeal
      windG.gain.setTargetAtTime(0.013 + sp * sp * 0.2 + (s.boosting ? 0.06 : 0) + (s.airborne ? 0.03 : 0), t, 0.15);
      windBP.frequency.setTargetAtTime(380 + sp * 1500, t, 0.15);
      const roll = s.airborne ? 0 : Math.min(1, s.speed / 20);
      rollBP.frequency.setTargetAtTime(520 - s.grass * 190 + sp * 900, t, 0.1);
      rollG.gain.setTargetAtTime(roll * roll * (0.04 + s.grass * 0.055) + roll * 0.005, t, 0.1);
      if (s.grass > 0.5 && !s.airborne) {
        crunchAcc += dt * s.speed * 0.5;
        let guard = 0;
        while (crunchAcc > 1 && guard++ < 3) {
          crunchAcc -= 1;
          noise(sfxBus, t, 0.018 + sp * 0.03, 0.03, "highpass", 1800 + rnd() * 1500);
        }
      } else crunchAcc = 0;
      skidBP.frequency.setTargetAtTime(1750 + sp * 700 + s.slipF * 500 - s.grass * 500, t, 0.05);
      skidG.gain.setTargetAtTime(s.airborne ? 0 : (Math.max(0, s.skid - 0.2) * 0.12 + s.spin * 0.05 + s.lock * 0.05) * (1 - 0.6 * s.grass), t, 0.04);
      // water: wading hiss and spray, waves swelling and breaking on the shore
      const wet = s.water ?? 0;
      waterBP.frequency.setTargetAtTime(900 + sp * 1800, t, 0.1);
      waterG.gain.setTargetAtTime(s.airborne ? 0 : wet * (0.02 + sp * 0.16), t, 0.12);
      // waves arrive in sets of unequal length: a slow build, a crash with a bright hiss, then the backwash draining with a falling tone
      wavePh += dt * 0.9 * wavePer;
      if (wavePh > Math.PI * 2) { wavePh -= Math.PI * 2; wavePer = 0.62 + rnd() * 0.75; }
      const sw = 0.5 + 0.5 * Math.sin(wavePh);
      const swell = sw * sw;
      const draining = Math.max(0, Math.cos(wavePh)) * swell; // just past the crest
      shoreLP.frequency.setTargetAtTime(380 + 1500 * swell, t, 0.2);
      shoreG.gain.setTargetAtTime((s.shore ?? 0) * (0.006 + 0.06 * swell), t, 0.25);
      fizzG.gain.setTargetAtTime((s.shore ?? 0) * 0.02 * draining * draining, t, 0.12);
      // ambient breeze
      gust += dt * 0.23;
      const wnd = Math.max(0, Math.min(1.6, s.wind ?? 0.7));
      const flut = 0.5 + 0.25 * Math.sin(gust * 9.1) + 0.25 * Math.sin(gust * 17.3 + 1.2);
      ambG.gain.setTargetAtTime(0.006 + 0.012 * wnd + 0.005 * (1 + Math.sin(gust)), t, 0.35);
      rustleG.gain.setTargetAtTime((0.0008 + 0.0065 * wnd * wnd) * flut * (1 - 0.8 * (s.night ?? 0) * 0.3), t, 0.12);
      rustleBP.frequency.setTargetAtTime(2200 + 1500 * wnd + 500 * Math.sin(gust * 3.3), t, 0.2);
      howlG.gain.setTargetAtTime(0.0015 + 0.011 * Math.max(0, wnd - 0.5) ** 2 * (0.6 + 0.4 * Math.sin(gust * 2.1)), t, 0.3);
      howlBP.frequency.setTargetAtTime(210 + 220 * wnd + 120 * Math.sin(gust * 1.3), t, 0.3);
      ambLP.frequency.setTargetAtTime(380 + 200 * Math.sin(gust * 1.7), t, 0.4);
      // handbrake ratchet, reverse beeper, suspension thumps
      if (s.handbrake && !prevHb && s.speed > 0.5) {
        for (let i = 0; i < 3; i++) tone(sfxBus, "square", 1300 - i * 120, t + i * 0.04, 0.035, 0.001, 0.02, 3000);
      }
      prevHb = s.handbrake;
      if (s.reversing && s.speed > 0.4 && !s.airborne) {
        beepT -= dt;
        if (beepT < 0) {
          beepT = 0.55;
          tone(sfxBus, "square", 1000, t, 0.035, 0.003, 0.2, 2400);
        }
      } else beepT = 0;
      susT -= dt;
      const dh = s.heaveV - prevHeaveV;
      prevHeaveV = s.heaveV;
      if (!s.airborne && Math.abs(dh) > 1.1 && susT <= 0 && s.speed > 2) {
        susT = 0.12;
        const k = Math.min(1, Math.abs(dh) / 4);
        tone(sfxBus, "sine", 85 + rnd() * 20, t, 0.08 * k, 0.004, 0.14, 0, 48);
        noise(sfxBus, t, 0.04 * k, 0.08, "lowpass", 300);
      }
      // birdsong: every few seconds a different bird somewhere around (and sometimes two answering each other)
      birdT -= dt;
      if (birdT < 0) {
        birdT = 1.6 + rnd() * 4.2;
        const pn = rnd() * 2 - 1;
        const kind = rnd() < 0.12 ? 4 : rnd() < 0.1 ? 5 : 0;
        birdCall(kind, t + 0.03, pn, 0.35 + rnd() * 0.5);
        if (rnd() < 0.35) birdCall(0, t + 0.5 + rnd() * 1.1, -pn * (0.5 + rnd() * 0.5), 0.2 + rnd() * 0.4);
      }
    },
    horn(on) {
      if (!ctx || hornOn === on) return;
      hornOn = on;
      const t = ctx.currentTime;
      hornG.gain.cancelScheduledValues(t);
      hornG.gain.setTargetAtTime(on && !muted ? 0.2 : 0, t, on ? 0.012 : 0.05);
    },
    bump(kind, strength, pan = 0, near = 1) {
      if (!ctx || muted || ctx.state !== "running") return;
      const t = ctx.currentTime;
      if (t - (lastBump[kind] ?? -1) < 0.075) return;
      lastBump[kind] = t;
      let v = Math.max(0.08, Math.min(1, strength / 12)) * Math.max(0.15, near);
      const pf = 0.92 + rnd() * 0.16;
      // every impact is placed in the stereo field and gets quieter the further it is from the buggy
      const bus = ctx.createGain();
      bus.gain.value = 1;
      if (typeof ctx.createStereoPanner === "function") {
        const pn = ctx.createStereoPanner();
        pn.pan.value = Math.max(-1, Math.min(1, pan));
        bus.connect(pn);
        pn.connect(sfxBus);
      } else bus.connect(sfxBus);
      switch (kind) {
        case "wall":
          tone(bus, "sine", 118 * pf, t, 0.5 * v, 0.004, 0.24, 0, 40);
          noise(bus, t, 0.22 * v, 0.16, "lowpass", 380);
          noise(bus, t, 0.07 * v, 0.03, "bandpass", 1700, 1);
          break;
        case "stone":
          tone(bus, "sine", 170 * pf, t, 0.4 * v, 0.003, 0.18, 0, 70);
          noise(bus, t, 0.16 * v, 0.05, "bandpass", 2400, 1.5);
          noise(bus, t, 0.2 * v, 0.12, "lowpass", 600);
          break;
        case "brick": {
          if (samples.hits) {
            // a real brick knock from the recording, pitched a little differently every time; light taps use the short ones
            const light = v < 0.35;
            const n = light ? 5 : HITS.length;
            const [o, l] = HITS[Math.floor(rnd() * n)];
            playSample(ctx, bus, samples.hits, t, Math.min(1.1, 0.35 + v * 1.1), 0.9 + rnd() * 0.22, o, l);
            break;
          }
          // a real brick knock: a hard, bright "clack" (a click plus the inharmonic rings of a hard dry block that die in ~20 ms),
          // a short solid thud under it, then a second brick tapping and a few bits of grit skittering. Never a ringing "bong", never a beep.
          noise(bus, t, 0.55 * v, 0.012, "bandpass", 3600 + rnd() * 600, 1.1);
          noise(bus, t, 0.34 * v, 0.03, "highpass", 5200);
          for (const [f, a, d] of [[1180, 0.36, 0.034], [2260, 0.3, 0.022], [3480, 0.2, 0.014], [5100, 0.1, 0.01]] as [number, number, number][]) tone(bus, "sine", f * pf * (0.97 + rnd() * 0.06), t, a * v, 0.0008, d);
          tone(bus, "sine", 210 * pf, t, 0.62 * v, 0.002, 0.11, 0, 78);
          tone(bus, "triangle", 420 * pf, t, 0.22 * v, 0.001, 0.05, 1400, 190);
          noise(bus, t + 0.002, 0.3 * v, 0.07, "lowpass", 700);
          // the second brick, a little later and a little duller
          const d2 = 0.045 + rnd() * 0.035;
          noise(bus, t + d2, 0.3 * v, 0.01, "bandpass", 2900 + rnd() * 700, 1.1);
          for (const [f, a, d] of [[960, 0.26, 0.03], [1840, 0.2, 0.018]] as [number, number, number][]) tone(bus, "sine", f * pf * (0.96 + rnd() * 0.08), t + d2, a * v, 0.0008, d);
          tone(bus, "sine", 170 * pf, t + d2, 0.3 * v, 0.002, 0.07, 0, 80);
          // grit
          for (let i = 0; i < 4; i++) {
            const dt = 0.1 + Math.pow(rnd(), 1.4) * 0.28;
            noise(bus, t + dt, (0.1 + rnd() * 0.08) * v, 0.008, "bandpass", 3200 + rnd() * 2600, 1.4);
          }
          break;
        }
        case "blast": {
          if (samples.boom) {
            // the real explosion recording carries it; the synthesised boom stays underneath at low level for the sub-bass
            playSample(ctx, bus, samples.boom, t, Math.min(1.2, 0.5 + v * 0.8), 0.96 + rnd() * 0.08);
            v *= 0.35;
          }
          // an explosion, after the reference: a hard broadband crack, a deep thump (peak 50-180 Hz) that takes ~0.8 s to die,
          // a body of low noise, then 1-5 kHz crackle and rattling debris for a second or two
          noise(bus, t, 0.42 * v, 0.05, "bandpass", 2600, 0.5);
          noise(bus, t, 0.34 * v, 0.25, "lowpass", 1800);
          noise(bus, t + 0.01, 0.8 * v, 1.4, "lowpass", 260, 0.9);
          // small speakers cannot play the deep notes, so the boom also goes through a soft clipper: it adds the 100-400 Hz harmonics that make the
          // slam audible (and feel heavy) on a laptop or a phone
          {
            const sat = ctx.createWaveShaper();
            const curve = new Float32Array(1024);
            for (let i = 0; i < curve.length; i++) { const x = (i / (curve.length - 1)) * 2 - 1; curve[i] = Math.tanh(3.4 * x); }
            sat.curve = curve;
            const sg = ctx.createGain();
            sg.gain.value = 0.62;
            sat.connect(sg);
            sg.connect(bus);
            tone(sat, "sine", 96 * pf, t, 0.8 * v, 0.003, 0.9, 0, 34);
            tone(sat, "sine", 62 * pf, t, 0.8 * v, 0.004, 1.4, 0, 26);
            tone(sat, "sine", 150 * pf, t, 0.5 * v, 0.002, 0.35, 0, 55);
            noise(sat, t, 0.5 * v, 0.5, "lowpass", 420, 0.9);
          }
          // the BOOM: a heavy low slam whose pitch falls away, with a deep sub underneath that hangs on for two seconds
          tone(bus, "sine", 135 * pf, t, 1.05 * v, 0.004, 1.3, 0, 28);
          tone(bus, "sine", 82 * pf, t, 0.95 * v, 0.006, 1.8, 0, 24);
          tone(bus, "sine", 48 * pf, t + 0.01, 0.8 * v, 0.012, 2.3, 0, 21);
          tone(bus, "triangle", 110 * pf, t, 0.3 * v, 0.004, 0.5, 260, 40);
          noise(bus, t + 0.08, 0.1 * v, 1.5, "bandpass", 3200, 0.6);
          noise(bus, t + 0.2, 0.06 * v, 1.2, "highpass", 5200);
          // the fireball roaring and the smoke column rolling away: a low body that fades over ~2.5 s, with a second, deeper boom echoing off the hills
          noise(bus, t + 0.05, 0.34 * v, 2.6, "lowpass", 220, 0.8);
          tone(bus, "sine", 64 * pf, t + 0.02, 0.5 * v, 0.05, 1.9, 0, 30);
          noise(bus, t + 0.42, 0.2 * v, 1.6, "lowpass", 160, 0.9);
          tone(bus, "sine", 52 * pf, t + 0.42, 0.26 * v, 0.06, 1.4, 0, 28);
          for (let i = 0; i < 16; i++) {
            const dt = 0.06 + Math.pow(rnd(), 1.6) * 1.5;
            tone(bus, "triangle", (1300 + rnd() * 3800) * pf, t + dt, (0.05 + rnd() * 0.07) * v, 0.001, 0.012 + rnd() * 0.02, 0, 700);
          }
          for (let i = 0; i < 6; i++) {
            const dt = 0.18 + rnd() * 0.9, f = 380 + rnd() * 300;
            tone(bus, "sine", f * pf, t + dt, (0.1 + rnd() * 0.1) * v, 0.002, 0.09, 0, f * 0.7);
            tone(bus, "sine", 130 * pf, t + dt, 0.12 * v, 0.003, 0.14, 0, 70);
          }
          break;
        }
        case "lamp":
          // an iron post going over: a dull bong and a rattle of the glass cage
          tone(bus, "sine", 190 * pf, t, 0.26 * v, 0.002, 0.45, 0, 150);
          tone(bus, "sine", 190 * pf * 2.4, t, 0.1 * v, 0.002, 0.28);
          noise(bus, t, 0.12 * v, 0.05, "highpass", 3800);
          tone(bus, "sine", 90, t, 0.22 * v, 0.004, 0.14, 0, 48);
          for (let i = 0; i < 3; i++) tone(bus, "triangle", (1500 + rnd() * 1500) * pf, t + 0.04 + i * 0.045, 0.03 * v, 0.001, 0.04);
          break;
        case "tree":
          tone(bus, "sine", 80 * pf, t, 0.44 * v, 0.004, 0.3, 0, 38);
          noise(bus, t, 0.2 * v, 0.18, "lowpass", 260);
          noise(bus, t + 0.02, 0.12 * v, 0.34, "bandpass", 3400, 0.8);
          break;
        case "metal":
          tone(bus, "sine", 420 * pf, t, 0.22 * v, 0.002, 0.6);
          tone(bus, "sine", 420 * pf * 2.76, t, 0.12 * v, 0.002, 0.35);
          tone(bus, "sine", 420 * pf * 5.4, t, 0.06 * v, 0.002, 0.2);
          noise(bus, t, 0.08 * v, 0.03, "highpass", 4000);
          tone(bus, "sine", 95, t, 0.25 * v, 0.004, 0.15, 0, 50);
          break;
        case "wood":
          tone(bus, "triangle", 140 * pf, t, 0.34 * v, 0.003, 0.16, 800, 70);
          tone(bus, "sine", 260 * pf, t, 0.14 * v, 0.003, 0.1);
          noise(bus, t, 0.14 * v, 0.07, "bandpass", 900, 1);
          break;
        case "crate":
          tone(bus, "triangle", 170 * pf, t, 0.34 * v, 0.003, 0.14, 900, 85);
          tone(bus, "sine", 330 * pf, t, 0.16 * v, 0.003, 0.09, 0, 200);
          noise(bus, t, 0.2 * v, 0.07, "bandpass", 1400, 1.2);
          noise(bus, t, 0.14 * v, 0.1, "lowpass", 500);
          break;
        case "ball":
          tone(bus, "sine", (260 + v * 120) * pf, t, 0.32 * v, 0.004, 0.24, 0, 120);
          noise(bus, t, 0.06 * v, 0.05, "lowpass", 900);
          break;
        case "cone":
          tone(bus, "square", 700 * pf, t, 0.09 * v, 0.002, 0.09, 2000, 380);
          tone(bus, "sine", 1100 * pf, t, 0.06 * v, 0.002, 0.12, 0, 700);
          noise(bus, t, 0.08 * v, 0.05, "highpass", 3000);
          break;
        case "pin":
          for (let i = 0; i < 3; i++) {
            tone(bus, "triangle", (520 + rnd() * 520) * pf, t + i * 0.035, 0.2 * v, 0.002, 0.09, 2600, 330);
            noise(bus, t + i * 0.035, 0.06 * v, 0.03, "bandpass", 2800, 1.4);
          }
          break;
        case "splash":
          noise(bus, t, 0.34 * v, 0.22, "bandpass", 1500 * pf, 0.7);
          noise(bus, t + 0.02, 0.2 * v, 0.4, "bandpass", 3200, 0.9);
          noise(bus, t, 0.2 * v, 0.3, "lowpass", 420);
          for (let i = 0; i < 3; i++) tone(bus, "sine", (500 + rnd() * 500) * pf, t + 0.05 + i * 0.06, 0.05 * v, 0.004, 0.07, 0, 1300);
          break;
        case "land":
          tone(bus, "sine", 105 * pf, t, 0.5 * v, 0.004, 0.28, 0, 38);
          noise(bus, t, 0.2 * v, 0.13, "lowpass", 520);
          tone(bus, "sine", 190, t + 0.03, 0.05 * v, 0.01, 0.25, 0, 120);
          break;
      }
    },
    jump() {
      if (!ctx || muted || ctx.state !== "running") return;
      const t = ctx.currentTime;
      tone(sfxBus, "sine", 240, t, 0.22, 0.01, 0.2, 0, 640);
      noise(sfxBus, t, 0.08, 0.16, "bandpass", 1800, 0.8);
    },
    chime(index) {
      if (!ctx || muted || ctx.state !== "running") return;
      const t = ctx.currentTime;
      const seq = [0, 4, 7, 12, 16];
      const root = 72 + [0, 2, 4, 7, 9, 11][index % 6] - 2;
      seq.forEach((o, i) => {
        const f = NOTE(root + o);
        tone(sfxBus, "sine", f, t + i * 0.07, 0.16, 0.004, 0.55);
        tone(sfxBus, "triangle", f * 2, t + i * 0.07, 0.04, 0.004, 0.3);
      });
    },
    chirp(kind, pan = 0, near = 1) {
      if (!ctx || muted || ctx.state !== "running") return;
      const t = ctx.currentTime;
      if (t - lastChirp < 0.12) return;
      lastChirp = t;
      birdCall(kind, t, pan, near);
    },
    thunder(near = 0.6, delay = 0, pan = 0) {
      if (!ctx || muted || ctx.state !== "running") return;
      const t = ctx.currentTime + Math.max(0, delay);
      const v = 0.35 + 0.65 * Math.max(0, Math.min(1, near));
      const bus = ctx.createGain();
      bus.gain.value = 1;
      let out: AudioNode = bus;
      if (typeof ctx.createStereoPanner === "function") {
        const pn = ctx.createStereoPanner();
        pn.pan.value = Math.max(-1, Math.min(1, pan));
        bus.connect(pn);
        out = pn;
      }
      out.connect(sfxBus);
      if (samples.thunder) {
        // the real recording: far thunder is duller and a touch slower, near thunder is full
        const nr = Math.max(0, Math.min(1, near));
        playSample(ctx, bus, samples.thunder, t, 0.3 + 0.8 * nr, 0.9 + 0.12 * nr + rnd() * 0.05, 0, 0, 1800 + 14000 * nr * nr);
        tone(bus, "sine", 52, t + 0.05, 0.25 * v, 0.1, 1.8, 0, 30);
        return;
      }
      // the crack (only when it is close), then the roll: several low rumbles that swell and die one after another
      // like the photo's bolt: a hard split-second crack first (softer and duller when far), tearing noise that dies away, then the roll
      const cr = 0.35 + 0.65 * Math.max(0, Math.min(1, near));
      noise(bus, t, 0.62 * v * cr, 0.05, "bandpass", 3400, 0.5);
      noise(bus, t, 0.5 * v * cr, 0.12, "highpass", 4200);
      noise(bus, t + 0.01, 0.46 * v * cr, 0.45, "lowpass", 2200 * (0.4 + 0.6 * cr));
      for (let i = 0; i < 5; i++) noise(bus, t + 0.05 + i * (0.05 + rnd() * 0.06), 0.18 * v * cr, 0.1 + rnd() * 0.1, "bandpass", 1500 + rnd() * 2500, 0.8);
      tone(bus, "sine", 62, t, 0.7 * v, 0.02, 1.8, 0, 30);
      noise(bus, t, 0.55 * v, 1.4, "lowpass", 300);
      const n = 8 + Math.floor(rnd() * 4); // a long roll that keeps rumbling for 4-5 s
      for (let i = 0; i < n; i++) {
        const dt = 0.25 + i * (0.38 + rnd() * 0.3);
        noise(bus, t + dt, (0.4 - i * 0.03) * v, 1.3 + rnd() * 1.4, "lowpass", 140 + rnd() * 160, 0.9);
        tone(bus, "sine", 48 + rnd() * 24, t + dt, 0.3 * v, 0.1, 1.2 + rnd(), 0, 28);
      }
    },
    flap(near = 1, pan = 0, power = 0.6) {
      if (!ctx || muted || ctx.state !== "running") return;
      const t = ctx.currentTime;
      if (t - lastFlap < 0.07) return;
      lastFlap = t;
      const v = Math.max(0, Math.min(1, near)) * power;
      if (v < 0.03) return;
      const bus = ctx.createGain();
      bus.gain.value = 1;
      if (typeof ctx.createStereoPanner === "function") {
        const pn = ctx.createStereoPanner();
        pn.pan.value = Math.max(-1, Math.min(1, pan));
        bus.connect(pn);
        pn.connect(sfxBus);
      } else bus.connect(sfxBus);
      // air pushed by the wing: a soft "fwup" — band noise swelling over ~30 ms and falling away, with a flick of feather ruffle
      noise(bus, t, 0.16 * v, 0.09, "bandpass", 650 + rnd() * 350, 0.7);
      noise(bus, t + 0.012, 0.07 * v, 0.07, "bandpass", 2300 + rnd() * 900, 0.9);
      noise(bus, t + 0.04, 0.045 * v, 0.05, "highpass", 4200);
    },
    flutter(near = 1, pan = 0, count = 6) {
      if (!ctx || muted || ctx.state !== "running") return;
      const t = ctx.currentTime;
      const v = Math.max(0, Math.min(1, near));
      if (v < 0.04) return;
      const bus = ctx.createGain();
      bus.gain.value = 1;
      if (typeof ctx.createStereoPanner === "function") {
        const pn = ctx.createStereoPanner();
        pn.pan.value = Math.max(-1, Math.min(1, pan));
        bus.connect(pn);
        pn.connect(sfxBus);
      } else bus.connect(sfxBus);
      // a quick clatter of beats that starts loud and thins out as the bird gets away
      let dt = 0;
      for (let i = 0; i < count; i++) {
        const k = 1 - i / (count + 2);
        noise(bus, t + dt, 0.2 * v * k, 0.045 + rnd() * 0.02, "bandpass", 900 + rnd() * 1200, 0.8);
        noise(bus, t + dt + 0.008, 0.08 * v * k, 0.03, "highpass", 3800);
        dt += 0.05 + i * 0.006 + rnd() * 0.015;
      }
    },
    scrape(speed, pan = 0, near = 1) {
      if (!ctx || muted || !scrapeGain) return;
      const lv = Math.min(0.9, Math.max(0, (speed - 0.35) / 4.5)) * Math.max(0.1, near);
      if (lv > scrapeLevel) {
        scrapeLevel = lv;
        scrapeRate = 0.75 + Math.min(1, speed / 7) * 0.55;
        scrapePanV = pan;
      }
    },
    crackle(near = 1, pan = 0) {
      if (!ctx || muted || ctx.state !== "running") return;
      const t = ctx.currentTime;
      if (t - lastCrackle < 0.045) return;
      lastCrackle = t;
      const v = Math.max(0.05, Math.min(1, near));
      const bus = ctx.createGain();
      bus.gain.value = 1;
      let out: AudioNode = bus;
      if (typeof ctx.createStereoPanner === "function") {
        const pn = ctx.createStereoPanner();
        pn.pan.value = Math.max(-1, Math.min(1, pan));
        bus.connect(pn);
        out = pn;
      }
      out.connect(sfxBus);
      // a dry snap, sometimes a small burst of them, and a low flutter of the flames under it
      const n = 1 + Math.floor(rnd() * 3);
      for (let i = 0; i < n; i++) noise(bus, t + i * (0.012 + rnd() * 0.03), (0.07 + rnd() * 0.09) * v, 0.018 + rnd() * 0.03, "bandpass", 1800 + rnd() * 3200, 1.2);
      if (rnd() < 0.4) noise(bus, t, 0.05 * v, 0.22, "lowpass", 380 + rnd() * 240);
    },
    croak(pan = 0, near = 1) {
      if (!ctx || muted || ctx.state !== "running") return;
      const t = ctx.currentTime;
      if (t - lastCroak < 0.25) return;
      lastCroak = t;
      const v = Math.max(0.04, Math.min(1, near)) * 0.11;
      const bus = ctx.createGain();
      bus.gain.value = 1;
      let out: AudioNode = bus;
      if (typeof ctx.createStereoPanner === "function") {
        const pn = ctx.createStereoPanner();
        pn.pan.value = Math.max(-1, Math.min(1, pan));
        bus.connect(pn);
        out = pn;
      }
      out.connect(sfxBus);
      const f0 = 150 + rnd() * 70;
      const n1 = 5 + Math.floor(rnd() * 3);
      for (let i = 0; i < n1; i++) tone(bus, "sawtooth", f0 * (1 + i * 0.03), t + i * 0.034, v * (0.6 + 0.4 * Math.sin((i / n1) * Math.PI)), 0.004, 0.045, 900, f0 * 0.82);
      if (rnd() < 0.7) {
        const t2 = t + n1 * 0.034 + 0.09;
        for (let i = 0; i < 3; i++) tone(bus, "sawtooth", f0 * 1.45, t2 + i * 0.045, v * 0.85, 0.004, 0.06, 1100, f0 * 1.1);
      }
    },
    dispose() {
      disposed = true;
      window.clearInterval(timer);
      if (typeof document !== "undefined") document.removeEventListener("visibilitychange", onVisibility);
      if (ctx) {
        try {
          for (const o of [engA, engB, engLfo, whistle]) o?.stop();
        } catch {
          /* already stopped */
        }
        void ctx.close().catch(() => undefined);
        ctx = null;
      }
    },
  };
  return api;
}
