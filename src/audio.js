// 외부 음원 없이 Web Audio로 직접 만드는 배경 음악과 효과음입니다.
// 소리 흐름: 음악 층(패드·베이스·가락·셰이커·아르페지오·북·종) → 음악 버스 ┐
//            효과음 → 효과음 버스 ─────────────────────────────────────┼→ 마스터 → 압축기 → 리미터 → 출력
//            (두 버스 일부는 미리 만든 잔향으로 보냅니다) ──────────────┘
import {
  PENTA, STEPS_PER_BAR, chimeBase, chordTones, clearNotes, comboBrightness, jitter, layersFor, midiToFreq, musicFor, panFor, songAt, stepDuration, swingOffset, voiceInRange
} from './music.js';

const LOOKAHEAD = 0.14; // 미리 예약하는 시간(초)
const TICK_MS = 25; // 예약 확인 간격
const MUSIC_LEVEL = 0.22; // 음악 버스 음량(효과음보다 확실히 낮게)
const SFX_LEVEL = 0.9;
const LAYER_LEVEL = { pad: 0.55, bass: 0.62, lead: 0.72, shaker: 0.5, arp: 0.42, drums: 0.55, bells: 0.38 };
const LAYERS = Object.keys(LAYER_LEVEL);
const TINY = 0.0001;

// 아무 오디오 컨텍스트(실시간·오프라인)에 소리 장치를 만듭니다.
export function createEngine(ctx) {
  const rand = Math.random;
  const gainNode = (value, dest) => {
    const node = ctx.createGain();
    node.gain.value = value;
    if (dest) node.connect(dest);
    return node;
  };

  // ---------- 마스터: 압축기 → 리미터 ----------
  const master = gainNode(1);
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -18; comp.knee.value = 12; comp.ratio.value = 3; comp.attack.value = 0.005; comp.release.value = 0.25;
  const limiter = ctx.createDynamicsCompressor();
  limiter.threshold.value = -6; limiter.knee.value = 0; limiter.ratio.value = 20; limiter.attack.value = 0.001; limiter.release.value = 0.12;
  const trim = gainNode(0.72, ctx.destination); // 압축기의 자동 보정 이득을 덜어 내어 1.0을 넘지 않게 합니다.
  master.connect(comp);
  comp.connect(limiter);
  limiter.connect(trim);

  // ---------- 잔향: 미리 만든 감쇠 잡음 ----------
  const reverb = ctx.createConvolver();
  reverb.buffer = impulse(ctx, 2.4);
  reverb.connect(gainNode(0.8, master));
  const musicBus = gainNode(0, master);
  musicBus.connect(gainNode(0.3, reverb));
  const sfxBus = gainNode(SFX_LEVEL, master);
  sfxBus.connect(gainNode(0.16, reverb));
  const layer = {};
  for (const name of LAYERS) layer[name] = gainNode(0, musicBus);

  // 1.5초 길이 백색 잡음(타악기·바람 소리용)
  const noiseBuffer = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 1.5), ctx.sampleRate);
  const data = noiseBuffer.getChannelData(0);
  for (let i = 0; i < data.length; i += 1) data[i] = rand() * 2 - 1;

  // ---------- 기본 부품 ----------
  // 소리 크기 변화: 0에서 시작해 peak까지 오르고, (sustain까지 내려가) dur 동안 머문 뒤 release 동안 사라집니다.
  // 늘 0 근처에서 시작하고 끝나므로 '딱' 소리가 나지 않습니다. 끝나는 시각을 돌려줍니다.
  function envelope(param, t, { attack = 0.005, peak = 0.2, decay = 0, sustain = 1, dur = 0, release = 0.2 }) {
    const top = Math.max(TINY * 2, peak);
    // 시작 전 값도 0으로 둡니다. 음원이 예약 시각보다 한 샘플 먼저 나오면 기본값 1이 그대로 새어 '틱' 소리가 났습니다.
    param.value = 0;
    param.setValueAtTime(0, t);
    param.linearRampToValueAtTime(top, t + attack);
    let at = t + attack;
    let level = top;
    if (decay > 0 && sustain < 1) {
      at += decay;
      level = Math.max(TINY * 2, top * sustain);
      param.exponentialRampToValueAtTime(level, at);
    }
    const holdEnd = Math.max(at, t + dur);
    if (holdEnd > at) param.setValueAtTime(level, holdEnd);
    const end = holdEnd + Math.max(0.01, release);
    param.exponentialRampToValueAtTime(TINY, end);
    param.setValueAtTime(0, end + 0.002);
    return end + 0.01;
  }

  function panned(dest, pan) {
    if (!pan || !ctx.createStereoPanner) return dest;
    const node = ctx.createStereoPanner();
    node.pan.value = Math.max(-1, Math.min(1, pan));
    node.connect(dest);
    return node;
  }

  function tone(dest, t, { type = 'sine', freq, to = 0, glide = 0.1, detune = 0, env }) {
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t);
    if (to) osc.frequency.exponentialRampToValueAtTime(Math.max(20, to), t + glide);
    if (detune) osc.detune.value = detune;
    const amp = ctx.createGain();
    const end = envelope(amp.gain, t, env);
    osc.connect(amp);
    amp.connect(dest);
    osc.start(t);
    osc.stop(end);
    return { osc, end };
  }

  function noise(dest, t, { type = 'bandpass', freq = 2000, to = 0, glide = 0.2, q = 1, env }) {
    const src = ctx.createBufferSource();
    src.buffer = noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.setValueAtTime(freq, t);
    if (to) filter.frequency.exponentialRampToValueAtTime(to, t + glide);
    filter.Q.value = q;
    const amp = ctx.createGain();
    const end = envelope(amp.gain, t, env);
    src.connect(filter);
    filter.connect(amp);
    amp.connect(dest);
    src.start(t, rand() * 0.5);
    src.stop(end);
    return end;
  }

  // 주파수 변조(FM) 한 음: 종·전자 피아노 소리의 바탕입니다.
  function fm(dest, t, { freq, ratio, index, indexEnd, indexTime, env }) {
    const car = ctx.createOscillator();
    car.frequency.setValueAtTime(freq, t);
    const mod = ctx.createOscillator();
    mod.frequency.setValueAtTime(freq * ratio, t);
    const depth = ctx.createGain();
    depth.gain.setValueAtTime(freq * index, t);
    depth.gain.exponentialRampToValueAtTime(Math.max(0.01, freq * indexEnd), t + indexTime);
    mod.connect(depth);
    depth.connect(car.frequency);
    const amp = ctx.createGain();
    const end = envelope(amp.gain, t, env);
    car.connect(amp);
    amp.connect(dest);
    car.start(t);
    mod.start(t);
    car.stop(end);
    mod.stop(end);
    return end;
  }

  // ---------- 악기 ----------
  const INSTRUMENTS = {
    // 오르골·첼레스타 같은 맑은 종
    bell(dest, t, midi, dur, vel) {
      const f = midiToFreq(midi);
      fm(dest, t, { freq: f, ratio: 3.5, index: 1.3, indexEnd: 0.06, indexTime: 0.45, env: { attack: 0.003, peak: 0.15 * vel, release: 0.9 + Math.min(0.6, dur * 0.4) } });
      tone(dest, t, { freq: f * 2, env: { attack: 0.002, peak: 0.03 * vel, release: 0.3 } });
    },
    // 나무 건반을 두드리는 둥근 소리
    marimba(dest, t, midi, dur, vel) {
      const f = midiToFreq(midi);
      tone(dest, t, { freq: f, env: { attack: 0.003, peak: 0.22 * vel, release: 0.45 + Math.min(0.35, dur * 0.25) } });
      tone(dest, t, { freq: f * 3.93, env: { attack: 0.002, peak: 0.05 * vel, release: 0.07 } });
      tone(dest, t, { freq: f * 2, env: { attack: 0.003, peak: 0.03 * vel, release: 0.18 } });
    },
    // 따뜻한 전자 피아노
    keys(dest, t, midi, dur, vel) {
      const f = midiToFreq(midi);
      fm(dest, t, { freq: f, ratio: 1, index: 1.05, indexEnd: 0.12, indexTime: 0.6, env: { attack: 0.004, peak: 0.16 * vel, decay: 0.35, sustain: 0.45, dur, release: 0.45 } });
      tone(dest, t, { freq: f * 7, env: { attack: 0.001, peak: 0.016 * vel, release: 0.1 } });
    },
    // 숨결이 섞인 나무 피리(늦게 시작하는 떨림)
    flute(dest, t, midi, dur, vel) {
      const f = midiToFreq(midi);
      const lfo = ctx.createOscillator();
      lfo.frequency.value = 5.2;
      const depth = ctx.createGain();
      depth.gain.setValueAtTime(0, t);
      depth.gain.linearRampToValueAtTime(0, t + 0.14);
      depth.gain.linearRampToValueAtTime(f * 0.007, t + 0.36);
      lfo.connect(depth);
      const main = tone(dest, t, { type: 'triangle', freq: f, env: { attack: 0.045, peak: 0.15 * vel, decay: 0.2, sustain: 0.75, dur: dur * 0.9, release: 0.16 } });
      depth.connect(main.osc.frequency);
      lfo.start(t);
      lfo.stop(main.end);
      tone(dest, t, { freq: f * 2, env: { attack: 0.05, peak: 0.025 * vel, dur: dur * 0.8, release: 0.12 } });
      noise(dest, t, { freq: Math.min(8000, f * 2), q: 1.6, env: { attack: 0.02, peak: 0.05 * vel, release: 0.12 } });
    },
    // 손가락으로 뜯는 줄
    pluck(dest, t, midi, dur, vel) {
      const f = midiToFreq(midi);
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(4200, t);
      filter.frequency.exponentialRampToValueAtTime(900, t + 0.25);
      filter.connect(dest);
      tone(filter, t, { type: 'triangle', freq: f, env: { attack: 0.003, peak: 0.16 * vel, release: 0.38 } });
    },
    // 칼림바: 짧은 쇳소리가 붙은 둥근 음
    kalimba(dest, t, midi, dur, vel) {
      const f = midiToFreq(midi);
      tone(dest, t, { freq: f, env: { attack: 0.002, peak: 0.18 * vel, release: 0.6 } });
      tone(dest, t, { freq: f * 5.95, env: { attack: 0.001, peak: 0.045 * vel, release: 0.06 } });
    }
  };

  // 패드: 화음을 길게 깔아 줍니다. 꽃밭마다 파형과 밝기가 다릅니다.
  const PADS = {
    glass: { waves: ['triangle', 'sine'], octave: [1, 2], cutoff: 2200, peak: 0.085 },
    tide: { waves: ['sawtooth', 'sawtooth'], octave: [1, 1], cutoff: 520, sweep: 1150, peak: 0.07 },
    warm: { waves: ['sawtooth', 'triangle'], octave: [1, 0.5], cutoff: 1000, peak: 0.07 },
    airy: { waves: ['triangle', 'triangle'], octave: [1, 1], cutoff: 2600, peak: 0.08 }
  };
  function pad(kind, dest, t, midis, dur) {
    const spec = PADS[kind] || PADS.glass;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.Q.value = 0.4;
    filter.frequency.setValueAtTime(spec.cutoff, t);
    if (spec.sweep) {
      filter.frequency.linearRampToValueAtTime(spec.sweep, t + dur * 0.5); // 물결치듯 밝아졌다 어두워집니다.
      filter.frequency.linearRampToValueAtTime(spec.cutoff, t + dur);
    }
    const amp = ctx.createGain();
    const end = envelope(amp.gain, t, { attack: Math.min(0.6, dur * 0.3), peak: spec.peak, dur, release: 0.9 });
    filter.connect(amp);
    amp.connect(dest);
    const share = 1 / (midis.length * 2);
    for (const midi of midis) {
      spec.waves.forEach((wave, i) => {
        const osc = ctx.createOscillator();
        osc.type = wave;
        osc.frequency.value = midiToFreq(midi) * spec.octave[i];
        osc.detune.value = i === 0 ? -6 : 6;
        const g = gainNode(share);
        osc.connect(g);
        g.connect(filter);
        osc.start(t);
        osc.stop(end);
      });
    }
  }

  function bass(kind, dest, t, midi, dur, vel) {
    const f = midiToFreq(midi);
    const env = { attack: 0.01, peak: 0.3 * vel, decay: 0.25, sustain: 0.6, dur, release: 0.16 };
    if (kind === 'warm') {
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 420;
      filter.connect(dest);
      tone(filter, t, { type: 'sawtooth', freq: f, env: { ...env, peak: 0.24 * vel } });
      tone(dest, t, { freq: f, env: { ...env, peak: 0.16 * vel } });
    } else {
      tone(dest, t, { freq: f, env });
      tone(dest, t, { type: 'triangle', freq: f * 2, env: { ...env, peak: 0.06 * vel } }); // 작은 스피커에서도 들리게 한 옥타브 위를 섞습니다.
    }
  }

  // ---------- 타악기 ----------
  const shaker = (dest, t, vel) => noise(dest, t, { type: 'highpass', freq: 6500, env: { attack: 0.004, peak: 0.07 * vel, release: 0.05 } });
  const hat = (dest, t, vel) => noise(dest, t, { type: 'highpass', freq: 9000, env: { attack: 0.001, peak: 0.05 * vel, release: 0.03 } });
  const snap = (dest, t, vel) => noise(dest, t, { freq: 1900, q: 1.2, env: { attack: 0.001, peak: 0.16 * vel, release: 0.09 } });
  function kick(dest, t, vel) {
    tone(dest, t, { freq: 140, to: 48, glide: 0.12, env: { attack: 0.002, peak: 0.5 * vel, release: 0.22 } });
    noise(dest, t, { type: 'lowpass', freq: 3000, env: { attack: 0.001, peak: 0.05 * vel, release: 0.012 } });
  }

  // ---------- 배경 음악 ----------
  const music = { theme: musicFor('garden'), pending: null, step: 0, nextTime: 0, playing: false, layers: layersFor(0, 'title'), offAt: {} };

  function hold(param, at) {
    if (param.cancelAndHoldAtTime) param.cancelAndHoldAtTime(at);
    else { param.cancelScheduledValues(at); param.setValueAtTime(param.value, at); }
  }

  // 콤보(streak)와 화면(mode)에 맞춰 층의 음량을 천천히 바꿉니다.
  function setIntensity(streak, mode, at = ctx.currentTime) {
    const next = layersFor(streak, mode);
    for (const name of LAYERS) {
      const target = next[name] * LAYER_LEVEL[name];
      hold(layer[name].gain, at);
      layer[name].gain.setTargetAtTime(target, at, target > layer[name].gain.value ? 0.2 : 0.5);
      if (next[name] === 0 && music.layers[name] > 0) music.offAt[name] = at;
    }
    music.layers = next;
  }
  const layerOn = (name, t) => music.layers[name] > 0 || t < (music.offAt[name] ?? -10) + 2.5;

  function scheduleStep(step, t) {
    const pos = songAt(step);
    if (pos.stepInBar === 0 && music.pending) { music.theme = music.pending; music.pending = null; } // 꽃밭이 바뀌면 다음 마디부터 바뀝니다.
    const tm = music.theme;
    const sec = stepDuration(tm.bpm);
    const s = pos.stepInBar;
    const at = t + swingOffset(s, sec, tm.swing);
    const tones = chordTones(pos.chord).map(tone => tone + tm.key);
    const bright = 0.92 + rand() * 0.08;
    if (s === 0 && layerOn('pad', t)) pad(tm.pad, layer.pad, t, voiceInRange(tones, 53), sec * STEPS_PER_BAR);
    if (layerOn('bass', t)) {
      const root = voiceInRange([tones[0]], 40)[0];
      const fifth = voiceInRange([tones[2]], 40)[0];
      if (s === 0) bass(tm.bass, layer.bass, t, root, sec * (pos.calm ? 14 : 6), 1);
      else if (s === 8 && !pos.calm) bass(tm.bass, layer.bass, t, fifth, sec * 6, 0.85);
      else if ((s === 6 || s === 14) && !pos.calm && layerOn('drums', t)) bass(tm.bass, layer.drums, at, root + 12, sec * 1.5, 0.55); // 콤보가 오르면 베이스가 통통 튑니다.
    }
    if (layerOn('lead', t)) {
      for (const [start, len, pitch] of pos.melody) {
        if (start !== s) continue;
        const midi = 60 + tm.key + pitch;
        INSTRUMENTS[tm.lead](layer.lead, at, midi, len * sec, (pos.calm ? 0.75 : 1) * bright);
        // 콤보 6부터: 한 옥타브 위 종소리가 8분음표 늦게 메아리칩니다.
        if (s % 4 === 0 && layerOn('bells', t)) INSTRUMENTS.bell(layer.bells, at + sec * 2, midi + 12, sec * 2, 0.55);
      }
    }
    if (!pos.calm && s % 2 === 0 && layerOn('arp', t)) {
      const arp = voiceInRange(tones, 67);
      const order = [0, 1, 2, 3, 2, 1, 0, 1][(s / 2) % 8];
      INSTRUMENTS[tm.arp](layer.arp, at, order === 3 ? arp[0] + 12 : arp[order], sec * 2, 0.5 + rand() * 0.1);
    }
    if (!pos.calm && layerOn('shaker', t)) {
      if (s % 4 === 2) shaker(layer.shaker, at, 0.8 + rand() * 0.2);
      else if (s % 4 === 0) shaker(layer.shaker, at, 0.35);
    }
    if (!pos.calm && layerOn('drums', t)) {
      if (s === 0 || s === 8) kick(layer.drums, t, 1);
      if (s === 4 || s === 12) snap(layer.drums, at, 0.9);
      if (s % 2 === 1) hat(layer.drums, t + (s % 4 === 3 ? sec * tm.swing : 0), 0.5);
    }
  }

  // until(초)까지의 음표를 모두 예약합니다.
  function pump(until) {
    while (music.nextTime < until) {
      scheduleStep(music.step, music.nextTime);
      music.nextTime += stepDuration(music.theme.bpm);
      music.step += 1;
    }
  }

  function musicStart(at, { mode = 'play', streak = 0, fromTop = false } = {}) {
    setIntensity(streak, mode, at);
    if (fromTop) music.step = 0;
    if (!music.playing || fromTop) music.nextTime = at + 0.05;
    music.playing = true;
    hold(musicBus.gain, at);
    musicBus.gain.setTargetAtTime(MUSIC_LEVEL, at, 0.35);
  }

  function musicStop(at, fade = 0.6) {
    music.playing = false;
    hold(musicBus.gain, at);
    musicBus.gain.setTargetAtTime(0, at, Math.max(0.02, fade / 4));
  }

  // 꽃밭(악기·조·빠르기)을 바꿉니다. 연주 중이면 다음 마디부터 바꿉니다.
  function setTheme(id, now = false) {
    const next = musicFor(id);
    if (now || !music.playing) { music.theme = next; music.pending = null; } else music.pending = next;
  }

  // ---------- 효과음 ----------
  const key = () => (music.pending || music.theme).key;
  const sfxOut = x => panned(sfxBus, x === undefined ? 0 : panFor(x));
  function chime(dest, t, midi, vel, ring = 1) {
    const f = midiToFreq(midi);
    fm(dest, t, { freq: f, ratio: 3.5, index: 1.1, indexEnd: 0.05, indexTime: 0.3, env: { attack: 0.002, peak: 0.2 * vel, release: 0.7 * ring } });
    tone(dest, t, { freq: f * 2.005, env: { attack: 0.002, peak: 0.05 * vel, release: 0.4 * ring } });
  }

  const EFFECTS = {
    // 조각을 집을 때: 가볍게 '똑' 하고 위로 떠오르는 소리
    pick(t, { x } = {}) {
      const out = sfxOut(x);
      const j = jitter(rand(), 0.04);
      tone(out, t, { freq: 520 * j, to: 820 * j, glide: 0.07, env: { attack: 0.003, peak: 0.2, release: 0.1 } });
      tone(out, t + 0.012, { freq: 1040 * j, to: 1640 * j, glide: 0.07, env: { attack: 0.002, peak: 0.04, release: 0.07 } });
      noise(out, t, { freq: 3200, q: 1.4, env: { attack: 0.001, peak: 0.09, release: 0.025 } });
    },
    // 조각을 놓을 때: 둥근 '톡' + 조에 맞는 작은 울림. 큰 조각일수록 낮습니다.
    place(t, { x, size = 3 } = {}) {
      const out = sfxOut(x);
      const j = jitter(rand(), 0.04);
      const f = 200 * j * (1 - Math.min(0.25, size * 0.035));
      tone(out, t, { type: 'triangle', freq: f, to: f * 0.6, glide: 0.1, env: { attack: 0.002, peak: 0.4, release: 0.15 } });
      noise(out, t, { type: 'lowpass', freq: 1100, env: { attack: 0.001, peak: 0.12, release: 0.045 } });
      tone(out, t + 0.01, { freq: midiToFreq(chimeBase(key()) + [0, 4, 7, 12][Math.min(3, Math.max(0, 5 - size))]), env: { attack: 0.002, peak: 0.045, release: 0.22 } });
    },
    // 놓을 수 없을 때: 부드럽게 막히는 '뿡'
    nope(t, { x } = {}) {
      const out = sfxOut(x);
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 750;
      filter.connect(out);
      const j = jitter(rand(), 0.03);
      tone(filter, t, { type: 'square', freq: 196 * j, to: 150 * j, glide: 0.14, env: { attack: 0.004, peak: 0.13, release: 0.16 } });
      tone(filter, t, { type: 'square', freq: 203 * j, to: 154 * j, glide: 0.14, env: { attack: 0.004, peak: 0.08, release: 0.16 } });
      tone(filter, t + 0.1, { type: 'square', freq: 150 * j, to: 120 * j, glide: 0.1, env: { attack: 0.004, peak: 0.08, release: 0.12 } });
    },
    // 조각이 트레이로 날아 돌아갈 때: 짧은 바람 소리
    return(t, { x } = {}) {
      noise(sfxOut(x), t, { freq: 2200, to: 600, glide: 0.24, q: 2.2, env: { attack: 0.03, peak: 0.2, release: 0.2 } });
      tone(sfxOut(x), t + 0.18, { type: 'triangle', freq: 330 * jitter(rand(), 0.04), to: 250, glide: 0.08, env: { attack: 0.002, peak: 0.12, release: 0.1 } });
    },
    // 새 조각 세 개가 튀어 오를 때: 차례로 '뽁뽁뽁'
    deal(t) {
      const base = chimeBase(key());
      [0, 4, 7].forEach((step, i) => {
        const out = panned(sfxBus, (i - 1) * 0.4);
        tone(out, t + i * 0.09, { freq: midiToFreq(base + step) * jitter(rand(), 0.01), to: midiToFreq(base + step + 2), glide: 0.05, env: { attack: 0.003, peak: 0.11, release: 0.16 } });
      });
    },
    // 줄 지우기: 빛줄기가 지나가는 '쉬익'과 함께 종소리가 오릅니다. 콤보가 이어질수록 높은 음에서 시작합니다.
    clear(t, { streak = 1, lines = 1, x } = {}) {
      const out = sfxOut(x);
      const base = chimeBase(key());
      const notes = clearNotes(streak, lines);
      const bright = comboBrightness(streak);
      notes.forEach((step, i) => chime(out, t + i * 0.055, base + step, 0.85 + bright * 0.15, 1 + bright * 0.5));
      noise(out, t, { type: 'highpass', freq: 4000, to: 9000, glide: 0.3, env: { attack: 0.04, peak: 0.04 + lines * 0.012, release: 0.32 } });
      if (lines >= 2) tone(sfxBus, t, { freq: 110, to: 48, glide: 0.25, env: { attack: 0.003, peak: 0.22 + lines * 0.04, release: 0.3 } });
      if (streak >= 2) {
        const top = base + notes[notes.length - 1];
        const at = t + notes.length * 0.055 + 0.03;
        chime(panned(sfxBus, -0.3), at, top + 12, 0.45 + bright * 0.25);
        chime(panned(sfxBus, 0.3), at + 0.07, top + 19, 0.35 + bright * 0.25);
      }
    },
    // 판을 모두 비웠을 때: 반짝이는 오름 음과 활짝 피는 화음
    allclear(t) {
      const base = chimeBase(key());
      for (let i = 0; i < 12; i += 1) chime(panned(sfxBus, -0.6 + (i / 11) * 1.2), t + i * 0.04, base + PENTA[i], 0.55, 0.8);
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(500, t + 0.3);
      filter.frequency.exponentialRampToValueAtTime(4200, t + 1.1);
      filter.connect(sfxBus);
      for (const step of [0, 4, 7, 12, 16]) {
        tone(filter, t + 0.3, { type: 'sawtooth', freq: midiToFreq(base + step - 12), detune: -5, env: { attack: 0.25, peak: 0.045, dur: 0.9, release: 0.9 } });
        tone(filter, t + 0.3, { type: 'sawtooth', freq: midiToFreq(base + step - 12), detune: 5, env: { attack: 0.25, peak: 0.045, dur: 0.9, release: 0.9 } });
      }
      noise(sfxBus, t, { type: 'highpass', freq: 2500, to: 9000, glide: 0.8, env: { attack: 0.3, peak: 0.07, release: 0.8 } });
      tone(sfxBus, t, { freq: 90, to: 40, glide: 0.4, env: { attack: 0.003, peak: 0.4, release: 0.5 } });
    },
    // 게임 오버: 잿빛 물결이 번지는 바람 소리와 천천히 내려앉는 가락
    over(t) {
      noise(sfxBus, t, { type: 'lowpass', freq: 900, to: 300, glide: 1.2, env: { attack: 0.35, peak: 0.06, release: 0.9 } });
      const base = chimeBase(key()) - 12;
      [12, 7, 4, 0].forEach((step, i) => INSTRUMENTS.marimba(sfxBus, t + 0.15 + i * 0.26, base + step, 0.3, 0.95));
      pad('glass', sfxBus, t + 0.9, [base - 3, base, base + 4].map(m => m), 1.1);
    },
    // 새 기록: 짧은 팡파르
    best(t) {
      const base = chimeBase(key());
      [0, 4, 7, 12].forEach((step, i) => INSTRUMENTS.keys(sfxBus, t + i * 0.09, base + step, 0.12, 1));
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(900, t + 0.36);
      filter.frequency.exponentialRampToValueAtTime(3200, t + 0.7);
      filter.connect(sfxBus);
      for (const step of [0, 4, 7, 12]) tone(filter, t + 0.36, { type: 'sawtooth', freq: midiToFreq(base + step), env: { attack: 0.02, peak: 0.05, decay: 0.2, sustain: 0.6, dur: 0.5, release: 0.6 } });
      chime(panned(sfxBus, 0.35), t + 0.5, base + 24, 0.5);
      chime(panned(sfxBus, -0.35), t + 0.62, base + 28, 0.45);
    },
    // 판 중에 최고 기록을 넘었을 때: 반짝 두 번
    cheer(t) {
      const base = chimeBase(key());
      chime(panned(sfxBus, -0.2), t, base + 12, 0.5);
      chime(panned(sfxBus, 0.2), t + 0.08, base + 19, 0.5);
    },
    // 새 꽃밭이 열렸을 때
    unlock(t) {
      const base = chimeBase(key());
      [0, 7, 12, 16, 19].forEach((step, i) => chime(panned(sfxBus, -0.4 + i * 0.2), t + i * 0.08, base + step, 0.55));
    },
    // 단추·꽃밭 고르기
    select(t) {
      tone(sfxBus, t, { freq: 880 * jitter(rand(), 0.02), to: 1180, glide: 0.04, env: { attack: 0.002, peak: 0.11, release: 0.07 } });
    }
  };

  return {
    ctx, master, musicBus, sfxBus, music, layer,
    setTheme, setIntensity, musicStart, musicStop, pump,
    sfx(name, arg, at = ctx.currentTime + 0.005) { EFFECTS[name]?.(at, arg || {}); },
    has: name => Boolean(EFFECTS[name])
  };
}

// 잔향용 임펄스 응답: 양쪽 귀가 조금 다른, 점점 사라지는 잡음입니다.
function impulse(ctx, seconds) {
  const length = Math.floor(ctx.sampleRate * seconds);
  const buffer = ctx.createBuffer(2, length, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch += 1) {
    const d = buffer.getChannelData(ch);
    for (let i = 0; i < length; i += 1) {
      const k = i / length;
      d[i] = (Math.random() * 2 - 1) * (1 - k) ** 3 * (i < 200 ? i / 200 : 1) * 0.5;
    }
  }
  return buffer;
}

// 게임에서 쓰는 소리 장치입니다. 처음 사용자 조작(누르기·키) 때 오디오를 깨웁니다(브라우저 자동 재생 규칙, iOS 포함).
// context: 이미 사용자 조작 안에서 만든 오디오 컨텍스트가 있으면 그것을 씁니다(소리 장치를 늦게 불러올 때, sound.js).
export function createAudio({ context = null } = {}) {
  let ctx = null;
  let engine = null;
  let enabled = false; // 소리 전체
  let musicOn = true; // 배경 음악
  let hidden = false;
  let scene = 'title'; // title · play · paused · over
  let streak = 0;
  let themeId = 'garden';
  let timer = null;
  let unlocked = false;

  function ensure() {
    if (engine) return true;
    const Ctor = typeof window !== 'undefined' ? window.AudioContext || window.webkitAudioContext : null;
    if (!Ctor) return false;
    try {
      ctx = context || new Ctor({ latencyHint: 'interactive' });
      engine = createEngine(ctx);
      engine.setTheme(themeId, true);
    } catch {
      ctx = null;
      engine = null;
      return false;
    }
    return true;
  }

  const wantsMusic = () => enabled && musicOn && !hidden && (scene === 'title' || scene === 'play');

  function syncMusic(fromTop = false) {
    if (!engine) return;
    const now = ctx.currentTime;
    if (wantsMusic()) {
      engine.musicStart(now, { mode: scene === 'title' ? 'title' : 'play', streak, fromTop });
      if (!timer) {
        timer = setInterval(() => {
          if (!engine.music.playing) return;
          const t = ctx.currentTime;
          if (engine.music.nextTime < t - 0.2) engine.music.nextTime = t + 0.05; // 멈췄다 돌아오면 밀린 음표를 건너뜁니다.
          engine.pump(t + LOOKAHEAD);
        }, TICK_MS);
      }
    } else {
      engine.musicStop(now, scene === 'over' ? 0.9 : 0.4);
      if (timer) { clearInterval(timer); timer = null; }
    }
  }

  function wake() {
    if (!ctx) return;
    if (ctx.state !== 'running') ctx.resume().catch(() => {});
    if (!unlocked) {
      unlocked = true;
      try {
        // iOS: 사용자 조작 안에서 무음 버퍼를 한 번 재생해야 소리가 열립니다.
        const src = ctx.createBufferSource();
        src.buffer = ctx.createBuffer(1, 1, 22050);
        src.connect(ctx.destination);
        src.start(0);
      } catch { /* 무시합니다. */ }
    }
  }

  function setMaster(on) {
    if (!engine) return;
    const param = engine.master.gain;
    const now = ctx.currentTime;
    param.cancelScheduledValues(now);
    param.setValueAtTime(param.value, now);
    param.setTargetAtTime(on ? 1 : 0, now, 0.05);
  }

  return {
    get enabled() { return enabled; },
    get musicEnabled() { return musicOn; },
    get context() { return ctx; },
    // 확인용: 지금 음악 상태
    get state() { return { scene, streak, theme: themeId, playing: Boolean(engine?.music.playing), step: engine?.music.step ?? 0, timer: Boolean(timer) }; },
    // 사용자 조작 때마다 부릅니다. 소리가 켜져 있으면 오디오를 만들고 깨웁니다.
    unlock() {
      if (!enabled) return false;
      if (!ensure()) return false;
      wake();
      syncMusic();
      return true;
    },
    // 소리 전체 켜기·끄기. 켤 때는 사용자 조작 안에서 불러야 합니다.
    setEnabled(value) {
      const want = Boolean(value);
      if (want && !ensure()) { enabled = false; return false; }
      enabled = want;
      if (engine) {
        if (enabled) wake();
        setMaster(enabled);
        syncMusic();
      }
      return enabled;
    },
    setMusic(value) { musicOn = Boolean(value); syncMusic(); return musicOn; },
    setTheme(id) { themeId = id; engine?.setTheme(id, !engine.music.playing); },
    // 화면 상태: title(처음 화면) · play · paused · over
    setScene(next, { fromTop = false } = {}) {
      if (scene === next && !fromTop) return;
      scene = next;
      if (next !== 'play') streak = 0;
      syncMusic(fromTop);
    },
    setCombo(value) {
      const n = Math.max(0, Math.floor(value) || 0);
      if (n === streak) return;
      streak = n;
      if (engine && engine.music.playing) engine.setIntensity(streak, scene === 'title' ? 'title' : 'play', ctx.currentTime);
    },
    // 탭이 숨겨지면 오디오를 잠재우고, 돌아오면 깨웁니다.
    setHidden(value) {
      hidden = Boolean(value);
      if (!engine) return;
      if (hidden) { syncMusic(); ctx.suspend?.().catch(() => {}); } else if (enabled) { ctx.resume().catch(() => {}); syncMusic(); }
    },
    // 효과음. delay(초)만큼 늦게 울릴 수 있습니다.
    play(name, arg, delay = 0) {
      if (!enabled || !engine || hidden) return;
      try { engine.sfx(name, arg, ctx.currentTime + 0.005 + Math.max(0, delay)); } catch { /* 소리 실패는 게임에 영향을 주지 않습니다. */ }
    }
  };
}

// 확인용: 오프라인으로 음악과 효과음을 그려 봅니다(소리를 듣지 않고 최댓값·세기를 잽니다).
// events: [{ at, sfx, arg } | { at, combo } | { at, music: 'stop' | 'start' }]
export async function renderOffline({ seconds = 8, theme = 'garden', music = false, mode = 'play', streak = 0, events = [], sampleRate = 44100 } = {}) {
  const Ctor = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  const ctx = new Ctor(2, Math.ceil(seconds * sampleRate), sampleRate);
  const engine = createEngine(ctx);
  engine.setTheme(theme, true);
  if (music) engine.musicStart(0, { mode, streak, fromTop: true });
  const queue = [...events].sort((a, b) => a.at - b.at);
  const pumpTo = until => { if (engine.music.playing) engine.pump(until); };
  for (const event of queue) {
    pumpTo(event.at);
    if (event.sfx) engine.sfx(event.sfx, event.arg, event.at);
    else if (event.combo !== undefined) engine.setIntensity(event.combo, mode, event.at);
    else if (event.music === 'stop') engine.musicStop(event.at, 0.6);
    else if (event.music === 'start') engine.musicStart(event.at, { mode, streak });
  }
  pumpTo(seconds);
  return ctx.startRendering();
}
