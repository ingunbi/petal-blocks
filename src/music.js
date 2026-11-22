// 배경 음악과 효과음의 순수 계산입니다. Web Audio 없이 시험할 수 있도록 악보·박자·층 계산만 둡니다.
// 음 높이는 C를 0으로 한 반음 수이고, 꽃밭마다 조(key)를 옮겨 연주합니다.

export const STEPS_PER_BAR = 16; // 한 마디 = 16분음표 16개

// 16분음표 하나의 길이(초)입니다.
export const stepDuration = bpm => 60 / bpm / 4;

export const midiToFreq = midi => 440 * 2 ** ((midi - 69) / 12);

// 화면 가로 위치(0~width)를 소리의 좌우 위치(-0.6~0.6)로 바꿉니다. 가운데는 0입니다.
export function panFor(x, width = 360) {
  if (!Number.isFinite(x) || !(width > 0)) return 0;
  const k = (x / width) * 2 - 1;
  return Math.max(-0.6, Math.min(0.6, k * 0.6));
}

// 꽃밭별 음악: 조·빠르기·악기 묶음입니다. 같은 곡을 꽃밭마다 다른 악기와 조로 연주합니다.
export const THEME_MUSIC = {
  garden: { key: 5, bpm: 86, lead: 'bell', pad: 'glass', bass: 'round', arp: 'pluck', swing: 0 }, // 밤 정원: 오르골, F장조
  ocean: { key: 2, bpm: 80, lead: 'marimba', pad: 'tide', bass: 'round', arp: 'bell', swing: 0 }, // 깊은 바다: 마림바, D장조
  sunset: { key: -5, bpm: 94, lead: 'keys', pad: 'warm', bass: 'warm', arp: 'pluck', swing: 0.12 }, // 노을 언덕: 전자 피아노, G장조
  mint: { key: 0, bpm: 100, lead: 'flute', pad: 'airy', bass: 'round', arp: 'kalimba', swing: 0.08 } // 박하 숲: 나무 피리, C장조
};
export const musicFor = id => THEME_MUSIC[id] || THEME_MUSIC.garden;

// 화음: [근음(반음), 종류]. M은 장3화음, m은 단3화음입니다.
const I = [0, 'M'];
const ii = [2, 'm'];
const iii = [4, 'm'];
const IV = [5, 'M'];
const V = [7, 'M'];
const vi = [9, 'm'];

// 가락: 마디마다 [시작 칸(0~15), 길이(칸), 음 높이(반음)]의 목록입니다. C=0, 한 옥타브 위 C=12.
const MELODY_A = [
  [[0, 2, 4], [2, 2, 7], [4, 4, 12], [8, 2, 11], [10, 2, 12], [12, 4, 7]],
  [[0, 2, 9], [2, 2, 12], [4, 4, 16], [8, 2, 14], [10, 2, 12], [12, 4, 9]],
  [[0, 2, 5], [2, 2, 9], [4, 2, 12], [6, 2, 14], [8, 4, 12], [12, 2, 9], [14, 2, 7]],
  [[0, 4, 7], [4, 2, 9], [6, 2, 11], [8, 6, 14]],
  [[0, 2, 4], [2, 2, 7], [4, 4, 12], [8, 2, 16], [10, 2, 14], [12, 4, 12]],
  [[0, 2, 12], [2, 2, 11], [4, 4, 9], [8, 2, 4], [10, 2, 9], [12, 4, 12]],
  [[0, 2, 14], [2, 2, 12], [4, 2, 9], [6, 2, 5], [8, 4, 9], [12, 4, 14]],
  [[0, 4, 11], [4, 2, 7], [6, 2, 9], [8, 2, 11], [10, 2, 14], [12, 4, 14]]
];
const MELODY_B = [
  [[0, 6, 9], [6, 2, 7], [8, 2, 5], [10, 2, 9], [12, 4, 12]],
  [[0, 6, 11], [6, 2, 9], [8, 2, 7], [10, 2, 11], [12, 4, 14]],
  [[0, 4, 16], [4, 2, 14], [6, 2, 11], [8, 4, 7], [12, 4, 11]],
  [[0, 4, 12], [4, 2, 11], [6, 2, 9], [8, 8, 4]],
  [[0, 2, 5], [2, 2, 9], [4, 2, 12], [6, 2, 17], [8, 4, 16], [12, 4, 12]],
  [[0, 2, 14], [2, 2, 11], [4, 2, 7], [6, 2, 11], [8, 4, 14], [12, 4, 19]],
  [[0, 6, 16], [6, 2, 14], [8, 8, 12]],
  [[4, 2, 7], [6, 2, 9], [8, 2, 11], [10, 2, 12], [12, 4, 14]]
];
// A를 한 번 더 부르되 끝마디는 으뜸음으로 내려앉습니다.
const MELODY_A2 = [...MELODY_A.slice(0, 7), [[0, 8, 12], [8, 4, 7], [12, 4, 4]]];
// 쉬어 가는 부분: 가락이 느리고 성깁니다.
const MELODY_C = [
  [[0, 8, 16], [8, 8, 12]],
  [[0, 8, 9], [8, 8, 12]],
  [[0, 8, 7], [8, 8, 4]],
  [[0, 4, 2], [4, 4, 7], [8, 4, 11], [12, 4, 14]]
];

// 곡의 짜임: A(8마디) → B(8마디) → A′(8마디) → C(4마디)를 되풀이합니다(28마디).
export const SECTIONS = [
  { name: 'A', chords: [I, vi, IV, V, I, vi, ii, V], melody: MELODY_A },
  { name: 'B', chords: [IV, V, iii, vi, IV, V, I, V], melody: MELODY_B },
  { name: 'A2', chords: [I, vi, IV, V, I, vi, ii, V], melody: MELODY_A2 },
  { name: 'C', chords: [vi, IV, I, V], melody: MELODY_C, calm: true }
];
export const SONG_BARS = SECTIONS.reduce((sum, section) => sum + section.chords.length, 0);

// 곡 처음부터 센 칸 번호(step)가 곡의 어디인지 알려 줍니다. 곡 끝에 닿으면 처음으로 돌아갑니다.
export function songAt(step) {
  const n = Math.max(0, Math.floor(step));
  const stepInBar = n % STEPS_PER_BAR;
  const songBar = Math.floor(n / STEPS_PER_BAR) % SONG_BARS;
  let bar = songBar;
  for (const section of SECTIONS) {
    if (bar < section.chords.length) {
      return { section: section.name, calm: Boolean(section.calm), bar, songBar, stepInBar, chord: section.chords[bar], melody: section.melody[bar] };
    }
    bar -= section.chords.length;
  }
  return null; // 닿지 않습니다.
}

// 화음의 구성음(반음)입니다.
export const chordTones = ([root, quality]) => [root, root + (quality === 'm' ? 3 : 4), root + 7];

// 구성음을 low 이상 low+12 미만의 음역에 모아 둡니다(패드·아르페지오 배치용).
export const voiceInRange = (tones, low) => tones.map(tone => {
  let v = tone;
  while (v < low) v += 12;
  while (v >= low + 12) v -= 12;
  return v;
}).sort((a, b) => a - b);

// 스윙: 짝수 번째가 아닌 8분음표 뒷박을 살짝 늦춥니다(초 단위 지연).
export const swingOffset = (stepInBar, stepSeconds, swing) => (swing > 0 && stepInBar % 4 === 2 ? stepSeconds * swing * 2 : 0);

// 연주 층: 콤보가 오를수록 층이 더해집니다. 처음 화면은 가장 조용하게 연주합니다.
//  pad·bass·lead: 기본, shaker: 가벼운 셰이커, arp: 콤보 2부터, drums: 콤보 4부터, bells: 콤보 6부터 맞장구 가락
export function layersFor(streak, mode = 'play') {
  const n = Math.max(0, Math.floor(Number(streak) || 0));
  if (mode === 'title') return { pad: 1, bass: 0.7, lead: 0.8, shaker: 0, arp: 0, drums: 0, bells: 0 };
  return {
    pad: 1, bass: 1, lead: 1, shaker: 1,
    arp: n >= 2 ? 1 : 0,
    drums: n >= 4 ? 1 : 0,
    bells: n >= 6 ? 1 : 0
  };
}

// 장조 음계(세 옥타브)입니다. 효과음 가락이 음악과 같은 조로 울리게 합니다.
export const MAJOR = [0, 1, 2].flatMap(octave => [0, 2, 4, 5, 7, 9, 11].map(tone => tone + octave * 12));
export const PENTA = [0, 1, 2].flatMap(octave => [0, 2, 4, 7, 9].map(tone => tone + octave * 12));
export const CLEAR_STEPS = 6; // 콤보에 따라 시작음이 올라가는 최대 단계

// 줄 지우기 효과음의 음들(반음). 콤보가 이어질수록 시작음이 음계를 따라 한 단계씩 올라가고,
// 지운 줄이 많을수록 음이 늘어납니다(으뜸 3화음 → 한 옥타브 위 3화음 순서).
export function clearNotes(streak, lines) {
  const start = Math.min(CLEAR_STEPS, Math.max(0, Math.floor(Number(streak) || 1) - 1));
  const count = Math.min(6, 2 + Math.max(1, Math.floor(Number(lines) || 1)));
  const notes = [];
  for (let i = 0; i < count; i += 1) notes.push(MAJOR[start + (i < 3 ? i * 2 : 7 + (i - 3) * 2)]);
  return notes;
}

// 효과음 가락의 바탕음(MIDI)입니다. 꽃밭의 조 이름음을 F4~E5 사이에 둡니다.
export const chimeBase = key => {
  const pc = ((Math.round(key) % 12) + 12) % 12;
  return 60 + pc + (pc < 5 ? 12 : 0);
};

// 콤보가 길수록 효과음이 반음씩 밝아지는 정도(0~1)입니다.
export const comboBrightness = streak => Math.min(1, Math.max(0, (Math.floor(Number(streak) || 0) - 1) / 8));

// 작은 무작위 음 높이 차이(배율). rand는 0~1, amount는 최대 비율입니다.
export const jitter = (rand, amount = 0.03) => 1 + (rand * 2 - 1) * amount;
