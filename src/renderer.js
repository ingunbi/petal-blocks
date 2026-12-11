import { SIZE } from './shapes.js';
import { applyPlacement } from './engine.js';
import { BOARD, CELL, SLOT_W, TRAY_H, W, dragOrigin, layout, slotCenter, trayCell } from './layout.js';
import { grayColors, mix, shade, tileColors } from './themes.js';
import { mulberry32 } from './rng.js';
import {
  bloomLevel, cascadeDelay, clamp01, comboFx, comboStyle, createAmbient, easeInOutSine, easeOutBack, easeOutCubic, lerp, perimeterPoint, pulse, sceneFor, squash,
  stepAmbient, twinkle
} from './motion.js';

export const view = { H: 640 };
const FONT = '"Pretendard", "Apple SD Gothic Neo", "Malgun Gothic", system-ui, sans-serif';
const FRAME = 10; // 판 테두리 두께
const CLEAR_TIME = 0.36; // 지워지는 타일 하나가 터지는 시간
const BEAM_STEP = 0.034; // 줄 지우기 빛줄기가 한 칸 지나가는 시간(motion.sweepDelay와 같음)
const TAU = Math.PI * 2;

const rgba = (hex, a) => {
  const v = Number.parseInt(hex.slice(1), 16);
  return `rgba(${(v >> 16) & 255},${(v >> 8) & 255},${v & 255},${a})`;
};

// ---------- 효과 상태 ----------
export function createFx() {
  return {
    t: 0, particles: [], texts: [], callouts: [], pops: [], clearing: [], beams: [], rings: [], pending: [], returns: [],
    shake: 0, bumpAt: -10, flare: 0, glow: 0, dealAt: -10, overAt: null, coverAt: null, allClearAt: -10,
    light: null, sheenAt: -10, flashAt: -10
  };
}

// 배열에서 조건에 맞는 것만 제자리에 남깁니다(매 프레임 새 배열을 만들지 않습니다).
function keep(list, alive, fx) {
  let n = 0;
  for (let i = 0; i < list.length; i += 1) if (alive(list[i], fx)) list[n++] = list[i];
  list.length = n;
}
const ALIVE = {
  particle: p => p.life > 0,
  text: (item, fx) => fx.t - item.t0 < item.life,
  pop: (pop, fx) => fx.t - pop.t0 - pop.delay < 0.5,
  clearing: (item, fx) => fx.t - item.t0 - item.delay < CLEAR_TIME,
  beam: (beam, fx) => fx.t - beam.t0 < 0.62,
  ring: (ring, fx) => fx.t - ring.t0 < ring.life,
  back: (item, fx) => fx.t - item.t0 < 0.45,
  waiting: (item, fx) => item.at > fx.t
};

export function updateFx(fx, dt) {
  fx.t += dt;
  // 줄 지우기 물결이 닿은 칸에서 꽃잎을 뿌리고, 모두 비움 불꽃을 차례로 터뜨립니다.
  if (fx.pending.length && fx.pending.some(item => item.at <= fx.t)) {
    const due = fx.pending.filter(item => item.at <= fx.t);
    keep(fx.pending, ALIVE.waiting, fx);
    for (const item of due) {
      if (item.kind === 'spark') burstSparks(fx, item.x, item.y, item.color, item.count, item.options);
      else burstPetals(fx, item.x, item.y, item.color, item.count, item.options);
    }
  }
  for (const p of fx.particles) {
    p.life -= dt;
    p.vy += p.gravity * dt;
    const drag = Math.max(0, 1 - p.drag * dt);
    p.vx *= drag;
    p.vy *= drag;
    p.x += (p.vx + Math.sin(fx.t * 5 + p.phase) * p.flutter) * dt;
    p.y += p.vy * dt;
    p.rot += p.vr * dt;
  }
  keep(fx.particles, ALIVE.particle, fx);
  keep(fx.texts, ALIVE.text, fx);
  keep(fx.callouts, ALIVE.text, fx);
  keep(fx.pops, ALIVE.pop, fx);
  keep(fx.clearing, ALIVE.clearing, fx);
  keep(fx.beams, ALIVE.beam, fx);
  keep(fx.rings, ALIVE.ring, fx);
  keep(fx.returns, ALIVE.back, fx);
  fx.shake = Math.max(0, fx.shake - dt);
  fx.flare = Math.max(0, fx.flare - dt * 1.6);
  if (fx.light && fx.t - fx.light.t0 > 1.2) fx.light = null;
}

// 화질 단계에 맞춘 입자 수: 비율만큼 줄이고(최소 1개), 화면의 입자 상한을 넘지 않게 합니다.
const particleBudget = (fx, count) => (count > 0 ? Math.max(0, Math.min(Math.max(1, Math.round(count * Q.particles)), Q.maxParticles - fx.particles.length)) : 0);

export function burstPetals(fx, x, y, color, count, { speed = 150, up = 90, gravity = 260, size = 5, life = 0.7, drag = 0.6, flutter = 0, spread = 0 } = {}) {
  count = particleBudget(fx, count);
  for (let i = 0; i < count; i += 1) {
    const angle = Math.random() * TAU;
    const v = speed * (0.4 + Math.random() * 0.8);
    fx.particles.push({
      x: x + (Math.random() - 0.5) * spread, y, vx: Math.cos(angle) * v, vy: Math.sin(angle) * v - up, gravity, drag, flutter: flutter * (0.5 + Math.random()),
      phase: Math.random() * 6.28, rot: Math.random() * 6.28, vr: (Math.random() - 0.5) * 12,
      size: size * (0.7 + Math.random() * 0.6), life: life * (0.7 + Math.random() * 0.6), max: life, color
    });
  }
}

// 반짝이는 별 불꽃(모두 비움 불꽃놀이·콤보 반짝임). 빛을 더하는 방식으로 그립니다.
export function burstSparks(fx, x, y, color, count, { speed = 190, gravity = 120, size = 4, life = 0.9, drag = 1.2 } = {}) {
  count = particleBudget(fx, count);
  for (let i = 0; i < count; i += 1) {
    const angle = (i / count) * TAU + Math.random() * 0.3;
    const v = speed * (0.55 + Math.random() * 0.6);
    fx.particles.push({
      kind: 'spark', x, y, vx: Math.cos(angle) * v, vy: Math.sin(angle) * v, gravity, drag, flutter: 0,
      phase: Math.random() * 6.28, rot: Math.random() * 6.28, vr: (Math.random() - 0.5) * 4,
      size: size * (0.7 + Math.random() * 0.6), life: life * (0.7 + Math.random() * 0.5), max: life, color
    });
  }
}

export function floatText(fx, text, x, y, { color = '#ffffff', size = 22, life = 0.9, rise = 44 } = {}) {
  fx.texts.push({ text, x, y, color, size, life, rise, t0: fx.t });
}

// 크게 튀어 오르는 알림 글자(콤보, 칭찬, 모두 비움). replace가 참이면 이전 알림을 지웁니다. level은 콤보 단계(빛살 연출)입니다.
export function showCallout(fx, text, { sub = '', x = W / 2, y = 300, color = '#ffd54a', size = 32, life = 1.25, replace = true, level = 0 } = {}) {
  if (replace) fx.callouts = [];
  fx.callouts.push({ text, sub, x, y, color, size, life, level, t0: fx.t });
}

export function addRing(fx, x, y, { color = '#ffffff', r0 = 20, r1 = 70, life = 0.4, width = 4 } = {}) {
  fx.rings.push({ x, y, color, r0, r1, life, width, t0: fx.t });
}

// 줄을 지우면 그 자리에서 빛이 번져 배경과 판을 밝힙니다(power 0~1).
export function lightUp(fx, x, y, color, power = 0.6) {
  fx.light = { x, y, color, power: Math.min(1, power), t0: fx.t };
  fx.sheenAt = fx.t;
}

// 화면 위쪽에서 꽃잎이 흩날려 내려옵니다(새 기록·모두 비움 축하).
export function celebrate(fx, colors, count = 46) {
  count = particleBudget(fx, count);
  for (let i = 0; i < count; i += 1) {
    const color = colors[i % colors.length];
    fx.particles.push({
      x: Math.random() * W, y: -20 - Math.random() * 120, vx: (Math.random() - 0.5) * 50, vy: 40 + Math.random() * 70, gravity: 40, drag: 0.15,
      flutter: 30 + Math.random() * 40, phase: Math.random() * 6.28, rot: Math.random() * 6.28, vr: (Math.random() - 0.5) * 6,
      size: 5 + Math.random() * 4, life: 2.6 + Math.random() * 1.2, max: 3.4, color
    });
  }
}

// ---------- 그리기 도구 ----------
function roundRect(ctx, x, y, w, h, r) {
  const radius = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

// 캔버스 한 논리 단위가 실제 몇 픽셀인지(선명한 미리 그림 크기를 정하는 데 씁니다).
function pxOf(ctx) {
  const m = ctx.getTransform?.();
  const px = m ? Math.hypot(m.a, m.b) : 2;
  return Math.max(1, Math.round(px * 4) / 4);
}

// 네 갈래 반짝이 별
function starPath(c, x, y, r, inner = 0.22) {
  c.beginPath();
  for (let i = 0; i < 8; i += 1) {
    const a = (i / 8) * TAU - Math.PI / 2;
    const d = i % 2 === 0 ? r : r * inner;
    if (i === 0) c.moveTo(x + Math.cos(a) * d, y + Math.sin(a) * d);
    else c.lineTo(x + Math.cos(a) * d, y + Math.sin(a) * d);
  }
  c.closePath();
}

function petalFlower(c, cx, cy, s, fill, stroke) {
  for (let i = 0; i < 5; i += 1) {
    const a = (i / 5) * TAU - Math.PI / 2;
    c.beginPath();
    c.ellipse(cx + Math.cos(a) * s * 0.14, cy + Math.sin(a) * s * 0.14, s * 0.125, s * 0.08, a, 0, TAU);
    c.fillStyle = fill;
    c.fill();
    if (stroke) { c.strokeStyle = stroke; c.lineWidth = Math.max(0.5, s * 0.018); c.stroke(); }
  }
}

// ---------- 화질 단계 ----------
// main.js가 quality.js의 단계 설정을 넘겨줍니다. 놀이에 필요한 것(판·타일·조각·미리보기·글자)은 단계와 관계없이 같습니다.
let Q = { dpr: 3, ambient: 1, particles: 1, maxParticles: 600, lights: 2, extras: true, cacheMB: 56 };
export function setQuality(settings) {
  if (!settings || settings === Q) return;
  const resChanged = settings.dpr !== Q.dpr || settings.lights !== Q.lights;
  Q = settings;
  if (resChanged) clearSprites(); // 해상도가 바뀌면 예전 그림은 다시 쓰지 않으므로 메모리를 바로 돌려줍니다.
  else trimSprites();
}
export const quality = () => Q;

// ---------- 미리 그려 두는 그림(오프스크린 캔버스) ----------
// 같은 그림을 매 프레임 다시 그리지 않도록 한 번 그려서 재사용합니다. group이 같은 그림은 가장 최근 것 하나만 남깁니다.
// 화질 단계의 메모리 상한(cacheMB)을 넘으면 가장 오래 쓰지 않은 그림부터 버립니다(지금 프레임에 쓴 그림은 남깁니다).
const sprites = new Map(); // id → { canvas, bytes, used }
const groups = new Map();
let spriteBytes = 0;
let frameNo = 0;
let lastEntry = null;
let lastId = ''; // 방금 새로 만든 그림의 id(찾기만 했으면 빈 문자열)
const hot = new Map(); // 매 프레임 여러 번 찾는 그림: 문자열 키를 만들지 않도록 종류별 Map에 바로 둡니다(해상도·버림이 바뀌면 비움).
function dropSprite(id) {
  const entry = sprites.get(id);
  if (!entry) return;
  spriteBytes -= entry.bytes;
  sprites.delete(id);
  entry.canvas.width = entry.canvas.height = 0; // 일부 브라우저(iOS Safari)는 캔버스 메모리를 늦게 돌려주므로 바로 비웁니다.
}
function clearSprites() {
  for (const id of [...sprites.keys()]) dropSprite(id);
  textIds.length = 0;
  groups.clear();
  hot.clear();
  spriteBytes = 0;
  warmedFor = '';
}
function trimSprites(keep = null) {
  const budget = Q.cacheMB * 1024 * 1024;
  if (spriteBytes <= budget) return;
  const old = [...sprites.entries()].filter(([id, entry]) => id !== keep && entry.used < frameNo).sort((a, b) => a[1].used - b[1].used);
  for (const [id] of old) {
    if (spriteBytes <= budget * 0.85) break;
    dropSprite(id);
  }
  hot.clear();
}
// measure가 있으면 처음 만들 때만 크기와 그리기를 정합니다({ w, h, paint }).
function sprite(key, w, h, res, paint, group = null, measure = null) {
  const id = `${key}@${res}`;
  const found = sprites.get(id);
  if (found) { found.used = frameNo; lastEntry = found; lastId = ''; return found.canvas; }
  if (measure) ({ w, h, paint } = measure());
  if (group) {
    const old = groups.get(group);
    if (old && old !== id) { dropSprite(old); hot.clear(); }
    groups.set(group, id);
  }
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.ceil(w * res));
  canvas.height = Math.max(1, Math.ceil(h * res));
  const c = canvas.getContext('2d');
  c.scale(canvas.width / w, canvas.height / h);
  paint(c);
  const bytes = canvas.width * canvas.height * 4;
  lastEntry = { canvas, bytes, used: frameNo };
  lastId = id;
  sprites.set(id, lastEntry);
  spriteBytes += bytes;
  trimSprites(id);
  return canvas;
}
// 자주 찾는 그림: kind별 Map에서 arg(색 문자열·번호)로 바로 찾고, 없을 때만 make()로 sprite를 부릅니다.
function hotSprite(kind, arg, make) {
  let map = hot.get(kind);
  if (!map) { map = new Map(); hot.set(kind, map); }
  let entry = map.get(arg);
  if (entry === undefined) { make(); entry = lastEntry; map.set(arg, entry); }
  entry.used = frameNo;
  return entry.canvas;
}
// 확인용: 미리 그린 그림 수와 메모리(바이트)
export const spriteStats = () => ({ count: sprites.size, bytes: spriteBytes, budget: Q.cacheMB * 1024 * 1024 });

// ---------- 타일 재질 ----------
// 꽃밭마다 재질이 다릅니다: 밤 정원은 유리 꽃잎, 깊은 바다는 바다 유리, 노을 언덕은 호박 보석, 박하 숲은 박하 잎.
// 색(조각 번호)은 그대로라 알아보기 쉬움은 같습니다.
function paintTile(c, x, y, size, colors, material = 'glass') {
  const pad = size * 0.06;
  const s = size - pad * 2;
  const left = x + pad;
  const top = y + pad;
  const lip = s * 0.1;
  const fh = s - lip; // 윗면 높이
  const cx = left + s / 2;
  const cy = top + fh / 2 + s * 0.02;
  const radius = { glass: 0.26, seaglass: 0.36, amber: 0.17, leaf: 0.3 }[material] ?? 0.24;
  const r = s * radius;
  // 그림자와 아래 두께
  c.fillStyle = 'rgba(0,0,0,0.26)';
  roundRect(c, left + s * 0.02, top + s * 0.07, s * 0.96, s * 0.95, r);
  c.fill();
  c.fillStyle = colors.deep;
  roundRect(c, left, top, s, s, r);
  c.fill();

  if (material === 'amber') {
    // 깎은 보석: 비스듬한 네 면과 안에서 빛나는 윗면
    c.save();
    roundRect(c, left, top, s, fh, r);
    c.clip();
    const b = s * 0.15;
    const facet = (points, color) => { c.beginPath(); points.forEach(([px, py], i) => (i ? c.lineTo(px, py) : c.moveTo(px, py))); c.closePath(); c.fillStyle = color; c.fill(); };
    const L = left; const T = top; const R = left + s; const B = top + fh;
    facet([[L, T], [R, T], [R - b, T + b], [L + b, T + b]], shade(colors.hi, 0.18));
    facet([[L, T], [L + b, T + b], [L + b, B - b], [L, B]], mix(colors.hi, colors.base, 0.5));
    facet([[R, T], [R, B], [R - b, B - b], [R - b, T + b]], colors.lo);
    facet([[L, B], [L + b, B - b], [R - b, B - b], [R, B]], mix(colors.lo, colors.deep, 0.5));
    const table = c.createRadialGradient(cx - s * 0.08, cy - s * 0.08, s * 0.02, cx, cy, s * 0.42);
    table.addColorStop(0, mix(colors.hi, '#fff6d8', 0.55));
    table.addColorStop(0.45, colors.base);
    table.addColorStop(1, colors.lo);
    c.fillStyle = table;
    roundRect(c, L + b, T + b, s - b * 2, fh - b * 2, s * 0.06);
    c.fill();
    c.restore();
    // 안쪽 반짝 알갱이와 해 무늬
    const rand = mulberry32(Math.round(Number.parseInt(colors.base.slice(1), 16) % 9973));
    c.fillStyle = 'rgba(255,248,214,0.7)';
    for (let i = 0; i < 5; i += 1) { c.beginPath(); c.arc(cx + (rand() - 0.5) * s * 0.5, cy + (rand() - 0.5) * s * 0.4, s * (0.008 + rand() * 0.012), 0, TAU); c.fill(); }
    c.fillStyle = 'rgba(255,255,255,0.34)';
    for (let i = 0; i < 8; i += 1) {
      const a = (i / 8) * TAU;
      c.beginPath();
      c.moveTo(cx + Math.cos(a - 0.16) * s * 0.1, cy + Math.sin(a - 0.16) * s * 0.1);
      c.lineTo(cx + Math.cos(a) * s * (i % 2 ? 0.2 : 0.25), cy + Math.sin(a) * s * (i % 2 ? 0.2 : 0.25));
      c.lineTo(cx + Math.cos(a + 0.16) * s * 0.1, cy + Math.sin(a + 0.16) * s * 0.1);
      c.closePath();
      c.fill();
    }
    const core = c.createRadialGradient(cx, cy, 0, cx, cy, s * 0.1);
    core.addColorStop(0, '#ffffff');
    core.addColorStop(1, 'rgba(255,236,170,0.85)');
    c.fillStyle = core;
    c.beginPath(); c.arc(cx, cy, s * 0.085, 0, TAU); c.fill();
    // 날카로운 빛
    c.fillStyle = 'rgba(255,255,255,0.75)';
    c.beginPath(); c.moveTo(left + s * 0.12, top + s * 0.05); c.lineTo(left + s * 0.46, top + s * 0.05); c.lineTo(left + s * 0.22, top + s * 0.13); c.closePath(); c.fill();
    c.strokeStyle = 'rgba(255,255,255,0.35)';
    c.lineWidth = Math.max(0.5, s * 0.02);
    roundRect(c, left + 0.5, top + 0.5, s - 1, fh - 1, r);
    c.stroke();
    return;
  }

  // 윗면
  if (material === 'seaglass') {
    const face = c.createLinearGradient(0, top, 0, top + fh);
    face.addColorStop(0, mix(colors.hi, '#ffffff', 0.18));
    face.addColorStop(0.6, mix(colors.base, '#ffffff', 0.08));
    face.addColorStop(1, colors.lo);
    c.fillStyle = face;
  } else if (material === 'leaf') {
    const face = c.createLinearGradient(left, top, left + s, top + fh);
    face.addColorStop(0, colors.hi);
    face.addColorStop(0.5, colors.base);
    face.addColorStop(1, colors.lo);
    c.fillStyle = face;
  } else {
    const face = c.createRadialGradient(cx - s * 0.2, top + s * 0.22, s * 0.04, cx, cy, s * 0.72);
    face.addColorStop(0, shade(colors.hi, 0.15));
    face.addColorStop(0.42, colors.base);
    face.addColorStop(1, colors.lo);
    c.fillStyle = face;
  }
  roundRect(c, left, top, s, fh, r);
  c.fill();

  c.save();
  roundRect(c, left, top, s, fh, r);
  c.clip();
  // 아래에서 비쳐 오르는 빛(유리를 통과한 빛)
  const inner = c.createRadialGradient(cx, top + fh * 1.05, 0, cx, top + fh * 1.05, s * 0.62);
  inner.addColorStop(0, rgba(shade(colors.hi, 0.3), material === 'leaf' ? 0.28 : 0.55));
  inner.addColorStop(1, rgba(colors.hi, 0));
  c.fillStyle = inner;
  c.fillRect(left, top, s, fh);
  if (material === 'seaglass') {
    // 서리 낀 듯한 거친 표면
    const rand = mulberry32(Math.round(Number.parseInt(colors.base.slice(1), 16) % 7919));
    for (let i = 0; i < 46; i += 1) {
      c.fillStyle = rand() < 0.7 ? `rgba(255,255,255,${0.05 + rand() * 0.12})` : `rgba(0,30,50,${0.05 + rand() * 0.08})`;
      c.beginPath();
      c.arc(left + rand() * s, top + rand() * fh, s * (0.008 + rand() * 0.018), 0, TAU);
      c.fill();
    }
    // 물결 빛
    c.strokeStyle = 'rgba(255,255,255,0.5)';
    c.lineWidth = Math.max(0.6, s * 0.035);
    c.lineCap = 'round';
    c.beginPath();
    for (let i = 0; i <= 12; i += 1) {
      const px = left + s * 0.14 + (i / 12) * s * 0.72;
      const py = top + s * 0.2 + Math.sin((i / 12) * TAU * 1.2) * s * 0.035;
      if (i) c.lineTo(px, py); else c.moveTo(px, py);
    }
    c.stroke();
  } else if (material === 'leaf') {
    // 잎맥 같은 비스듬한 결
    c.strokeStyle = 'rgba(255,255,255,0.06)';
    c.lineWidth = Math.max(0.5, s * 0.03);
    for (let i = -4; i < 8; i += 1) { c.beginPath(); c.moveTo(left + i * s * 0.16, top + fh); c.lineTo(left + i * s * 0.16 + fh * 0.7, top); c.stroke(); }
  }
  c.restore();

  // 가장자리 빛(위·왼쪽은 밝게, 아래·오른쪽은 어둡게)
  const rim = c.createLinearGradient(left, top, left + s, top + fh);
  rim.addColorStop(0, `rgba(255,255,255,${material === 'glass' ? 0.7 : 0.45})`);
  rim.addColorStop(0.5, 'rgba(255,255,255,0.12)');
  rim.addColorStop(1, 'rgba(255,255,255,0.04)');
  c.strokeStyle = rim;
  c.lineWidth = Math.max(0.6, s * 0.035);
  roundRect(c, left + s * 0.035, top + s * 0.035, s * 0.93, fh - s * 0.07, r * 0.85);
  c.stroke();

  // 무늬
  if (material === 'seaglass') {
    // 불가사리
    c.save();
    c.translate(cx, cy + s * 0.02);
    c.beginPath();
    for (let i = 0; i < 10; i += 1) {
      const a = (i / 10) * TAU - Math.PI / 2;
      const d = i % 2 === 0 ? s * 0.25 : s * 0.105;
      if (i) c.lineTo(Math.cos(a) * d, Math.sin(a) * d); else c.moveTo(Math.cos(a) * d, Math.sin(a) * d);
    }
    c.closePath();
    c.lineJoin = 'round';
    c.fillStyle = 'rgba(255,255,255,0.3)';
    c.fill();
    c.strokeStyle = 'rgba(255,255,255,0.55)';
    c.lineWidth = Math.max(0.6, s * 0.03);
    c.stroke();
    c.fillStyle = 'rgba(255,255,255,0.7)';
    for (let i = 0; i < 5; i += 1) { const a = (i / 5) * TAU - Math.PI / 2; c.beginPath(); c.arc(Math.cos(a) * s * 0.12, Math.sin(a) * s * 0.12, s * 0.018, 0, TAU); c.fill(); }
    c.restore();
  } else if (material === 'leaf') {
    // 박하 잎과 잎맥
    c.save();
    c.translate(cx, cy);
    c.rotate(-0.65);
    c.beginPath();
    c.moveTo(0, -s * 0.28);
    c.quadraticCurveTo(s * 0.27, -s * 0.08, 0, s * 0.28);
    c.quadraticCurveTo(-s * 0.27, -s * 0.08, 0, -s * 0.28);
    c.fillStyle = 'rgba(255,255,255,0.32)';
    c.fill();
    c.strokeStyle = 'rgba(255,255,255,0.62)';
    c.lineWidth = Math.max(0.6, s * 0.028);
    c.beginPath();
    c.moveTo(0, -s * 0.22); c.lineTo(0, s * 0.26);
    for (const k of [-0.1, 0.02, 0.13]) { c.moveTo(0, s * k); c.lineTo(s * 0.1, s * (k - 0.07)); c.moveTo(0, s * k); c.lineTo(-s * 0.1, s * (k - 0.07)); }
    c.stroke();
    c.restore();
    // 이슬방울
    const dx = left + s * 0.76;
    const dy = top + fh * 0.72;
    c.fillStyle = 'rgba(0,0,0,0.14)';
    c.beginPath(); c.arc(dx + s * 0.012, dy + s * 0.02, s * 0.07, 0, TAU); c.fill();
    c.fillStyle = 'rgba(255,255,255,0.3)';
    c.beginPath(); c.arc(dx, dy, s * 0.068, 0, TAU); c.fill();
    c.fillStyle = 'rgba(255,255,255,0.95)';
    c.beginPath(); c.arc(dx - s * 0.022, dy - s * 0.024, s * 0.022, 0, TAU); c.fill();
  } else {
    // 유리 꽃잎: 비치는 다섯 꽃잎과 빛나는 꽃술
    petalFlower(c, cx, cy, s, 'rgba(255,255,255,0.36)', 'rgba(255,255,255,0.6)');
    const heart = c.createRadialGradient(cx - s * 0.02, cy - s * 0.02, 0, cx, cy, s * 0.11);
    heart.addColorStop(0, '#ffffff');
    heart.addColorStop(0.6, 'rgba(255,240,190,0.95)');
    heart.addColorStop(1, 'rgba(255,220,150,0)');
    c.fillStyle = heart;
    c.beginPath(); c.arc(cx, cy, s * 0.11, 0, TAU); c.fill();
  }

  // 윤기
  c.save();
  roundRect(c, left, top, s, fh, r);
  c.clip();
  const gloss = c.createLinearGradient(0, top, 0, top + s * 0.42);
  gloss.addColorStop(0, `rgba(255,255,255,${material === 'seaglass' ? 0.32 : 0.55})`);
  gloss.addColorStop(1, 'rgba(255,255,255,0)');
  c.fillStyle = gloss;
  if (material === 'glass') {
    c.beginPath();
    c.ellipse(left + s * 0.36, top + s * 0.12, s * 0.42, s * 0.16, -0.18, 0, TAU);
    c.fill();
  } else {
    roundRect(c, left + s * 0.1, top + s * 0.06, s * 0.8, s * 0.3, s * 0.14);
    c.fill();
  }
  c.restore();
  if (material === 'glass') {
    c.fillStyle = 'rgba(255,255,255,0.95)';
    starPath(c, left + s * 0.8, top + s * 0.2, s * 0.085);
    c.fill();
  } else {
    c.fillStyle = 'rgba(255,255,255,0.85)';
    c.beginPath(); c.arc(left + s * 0.19, top + s * 0.2, s * 0.04, 0, TAU); c.fill();
  }
}

const materialOf = theme => sceneFor(theme.id).material;

const tileSprite = (theme, color, gray, res) =>
  sprite(`tile:${theme.id}:${color}:${gray ? 'g' : 'c'}`, CELL, CELL, res, c => paintTile(c, 0, 0, CELL, gray ? grayColors(theme, color) : tileColors(theme, color), materialOf(theme)));

// 한 프레임의 해상도(draw가 정합니다). 타일은 늘려 그릴 때도 선명하도록 1.25배로 그려 둡니다.
let frameRes = 2;
let tileRes = 2.5;
let hotTheme = '';
const hotTile = (theme, color, gray) => hotSprite(gray ? 'tile-g' : 'tile', color, () => tileSprite(theme, color, gray, tileRes));
const hotFlash = theme => hotSprite('flash', 0, () => flashSprite(theme, tileRes));
const hotGlow = color => hotSprite('glow', color, () => glowSprite(color, frameRes));
const hotPetal = color => hotSprite('petal', color, () => petalSprite(color, frameRes));
const hotLight = color => hotSprite('light', color, () => lightSprite(color));
const hotStar = () => hotSprite('star', 0, () => starSprite(frameRes));

// 타일 모양의 흰 실루엣(번쩍임용)
const flashSprite = (theme, res) => sprite(`flash:${materialOf(theme)}`, CELL, CELL, res, c => {
  const pad = CELL * 0.06;
  const s = CELL - pad * 2;
  const radius = { glass: 0.26, seaglass: 0.36, amber: 0.17, leaf: 0.3 }[materialOf(theme)] ?? 0.24;
  c.fillStyle = '#ffffff';
  roundRect(c, pad, pad, s, s, s * radius);
  c.fill();
});

// 부드러운 빛 방울(가운데가 밝고 가장자리가 투명)
const glowSprite = (color, res) => sprite(`glow:${color}`, 32, 32, Math.min(res, 2), c => {
  const g = c.createRadialGradient(16, 16, 0, 16, 16, 16);
  g.addColorStop(0, rgba(color, 1));
  g.addColorStop(0.35, rgba(color, 0.45));
  g.addColorStop(1, rgba(color, 0));
  c.fillStyle = g;
  c.fillRect(0, 0, 32, 32);
});

// 큰 빛 웅덩이(빛 반응·조명용). 흐린 그림이라 낮은 해상도로 충분합니다.
const lightSprite = color => sprite(`light:${color}`, 64, 64, 1, c => {
  const g = c.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, rgba(color, 0.9));
  g.addColorStop(0.3, rgba(color, 0.4));
  g.addColorStop(0.65, rgba(color, 0.1));
  g.addColorStop(1, rgba(color, 0));
  c.fillStyle = g;
  c.fillRect(0, 0, 64, 64);
});

// 반짝이 별(흰 네 갈래와 빛무리)
const starSprite = res => sprite('star', 24, 24, res, c => {
  const g = c.createRadialGradient(12, 12, 0, 12, 12, 12);
  g.addColorStop(0, 'rgba(255,255,255,0.8)');
  g.addColorStop(0.3, 'rgba(255,255,255,0.18)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  c.fillStyle = g;
  c.fillRect(0, 0, 24, 24);
  c.fillStyle = '#ffffff';
  starPath(c, 12, 12, 11, 0.16);
  c.fill();
});

// 벚꽃잎 모양(위쪽이 살짝 갈라진 잎)
const petalSprite = (color, res) => sprite(`petal:${color}`, 20, 20, res, c => {
  c.translate(10, 10);
  const g = c.createLinearGradient(0, -9, 0, 9);
  g.addColorStop(0, shade(color, 0.45));
  g.addColorStop(1, color);
  c.fillStyle = g;
  c.beginPath();
  c.moveTo(0, -5.5);
  c.bezierCurveTo(3.5, -10, 9.5, -2.5, 0, 9);
  c.bezierCurveTo(-9.5, -2.5, -3.5, -10, 0, -5.5);
  c.fill();
  c.strokeStyle = 'rgba(255,255,255,0.35)';
  c.lineWidth = 0.8;
  c.beginPath();
  c.moveTo(0, -3);
  c.lineTo(0, 6);
  c.stroke();
});

const leafSprite = (color, res) => sprite(`leaf:${color}`, 20, 20, res, c => {
  c.translate(10, 10);
  const g = c.createLinearGradient(-6, -9, 6, 9);
  g.addColorStop(0, shade(color, 0.3));
  g.addColorStop(1, shade(color, -0.25));
  c.fillStyle = g;
  c.beginPath();
  c.moveTo(0, -9.5);
  c.quadraticCurveTo(8, -2, 0, 9.5);
  c.quadraticCurveTo(-8, -2, 0, -9.5);
  c.fill();
  c.strokeStyle = 'rgba(255,255,255,0.4)';
  c.lineWidth = 0.7;
  c.beginPath();
  c.moveTo(0, -7);
  c.lineTo(0, 8);
  c.stroke();
});

const bubbleSprite = res => sprite('bubble', 20, 20, res, c => {
  c.fillStyle = 'rgba(255,255,255,0.08)';
  c.strokeStyle = 'rgba(220,250,255,0.6)';
  c.lineWidth = 1.1;
  c.beginPath();
  c.arc(10, 10, 8.5, 0, TAU);
  c.fill();
  c.stroke();
  c.fillStyle = 'rgba(255,255,255,0.75)';
  c.beginPath();
  c.ellipse(7, 6.5, 2.4, 1.5, -0.6, 0, TAU);
  c.fill();
});

// 작은 생물(옆모습, 오른쪽을 봅니다). frame은 날갯짓 단계(0~3)입니다.
const critterSprite = (kind, color, frame, res) => sprite(`critter:${kind}:${color}:${frame}`, 24, 24, res, c => {
  c.translate(12, 12);
  const flap = [1, 0.55, 0.15, 0.55][frame];
  if (kind === 'fish') {
    const g = c.createLinearGradient(0, -5, 0, 5);
    g.addColorStop(0, shade(color, 0.3));
    g.addColorStop(1, shade(color, -0.3));
    c.fillStyle = g;
    c.beginPath();
    c.moveTo(9, 0);
    c.quadraticCurveTo(2, -6.5, -5, 0);
    c.quadraticCurveTo(2, 6.5, 9, 0);
    c.fill();
    c.beginPath();
    c.moveTo(-4, 0);
    c.lineTo(-10, -4.5 * (0.6 + flap * 0.4));
    c.lineTo(-10, 4.5 * (0.6 + flap * 0.4));
    c.closePath();
    c.fill();
    c.fillStyle = 'rgba(255,255,255,0.85)';
    c.beginPath(); c.arc(5, -1.2, 1.1, 0, TAU); c.fill();
  } else if (kind === 'bird') {
    c.strokeStyle = color;
    c.lineWidth = 1.8;
    c.lineCap = 'round';
    c.beginPath();
    c.moveTo(-9, -5 * flap + 1);
    c.quadraticCurveTo(-4, -3 * flap - 1, 0, 1);
    c.quadraticCurveTo(4, -3 * flap - 1, 9, -5 * flap + 1);
    c.stroke();
  } else {
    // 나비·나방: 두 쌍의 날개
    const wing = (sx, sy, rx, ry) => { c.beginPath(); c.ellipse(sx, sy, rx, ry * flap + 0.6, 0, 0, TAU); c.fill(); };
    const g = c.createLinearGradient(0, -8, 0, 8);
    g.addColorStop(0, shade(color, 0.35));
    g.addColorStop(1, color);
    c.fillStyle = g;
    wing(-1.5, -4.5, 4.6, 5.2);
    wing(2.5, -4, 3.6, 4.6);
    wing(-1, 3, 3.2, 3.4);
    wing(2.2, 3, 2.6, 3);
    c.fillStyle = 'rgba(30,20,40,0.7)';
    c.fillRect(-0.6, -5, 1.4, 10);
  }
});

// ---------- 판 장식 ----------
function ornament(c, kind, x, y, s, color) {
  c.save();
  c.translate(x, y);
  if (kind === 'pearl') {
    const g = c.createRadialGradient(-s * 0.3, -s * 0.3, 0, 0, 0, s);
    g.addColorStop(0, '#ffffff');
    g.addColorStop(0.5, mix(color, '#ffffff', 0.5));
    g.addColorStop(1, shade(color, -0.35));
    c.fillStyle = g;
    c.beginPath(); c.arc(0, 0, s * 0.72, 0, TAU); c.fill();
    c.fillStyle = 'rgba(255,255,255,0.9)';
    c.beginPath(); c.arc(-s * 0.25, -s * 0.28, s * 0.16, 0, TAU); c.fill();
  } else if (kind === 'sun') {
    c.fillStyle = shade(color, -0.1);
    for (let i = 0; i < 12; i += 1) {
      const a = (i / 12) * TAU;
      c.beginPath();
      c.moveTo(Math.cos(a - 0.2) * s * 0.5, Math.sin(a - 0.2) * s * 0.5);
      c.lineTo(Math.cos(a) * s, Math.sin(a) * s);
      c.lineTo(Math.cos(a + 0.2) * s * 0.5, Math.sin(a + 0.2) * s * 0.5);
      c.fill();
    }
    const g = c.createRadialGradient(-s * 0.15, -s * 0.15, 0, 0, 0, s * 0.6);
    g.addColorStop(0, '#fff6d0');
    g.addColorStop(1, color);
    c.fillStyle = g;
    c.beginPath(); c.arc(0, 0, s * 0.55, 0, TAU); c.fill();
  } else if (kind === 'leaf') {
    for (const side of [-1, 1]) {
      c.save();
      c.rotate(side * 0.75);
      const g = c.createLinearGradient(0, -s, 0, 0);
      g.addColorStop(0, shade(color, 0.25));
      g.addColorStop(1, shade(color, -0.3));
      c.fillStyle = g;
      c.beginPath();
      c.moveTo(0, 0);
      c.quadraticCurveTo(s * 0.55, -s * 0.55, 0, -s * 1.1);
      c.quadraticCurveTo(-s * 0.55, -s * 0.55, 0, 0);
      c.fill();
      c.strokeStyle = 'rgba(255,255,255,0.4)';
      c.lineWidth = 0.7;
      c.beginPath(); c.moveTo(0, -s * 0.1); c.lineTo(0, -s * 0.9); c.stroke();
      c.restore();
    }
    c.fillStyle = '#fff3b0';
    c.beginPath(); c.arc(0, 0, s * 0.22, 0, TAU); c.fill();
  } else {
    // 금빛 꽃
    for (let i = 0; i < 5; i += 1) {
      const a = (i / 5) * TAU - Math.PI / 2;
      const g = c.createRadialGradient(Math.cos(a) * s * 0.45, Math.sin(a) * s * 0.45, 0, Math.cos(a) * s * 0.45, Math.sin(a) * s * 0.45, s * 0.5);
      g.addColorStop(0, mix(color, '#ffffff', 0.45));
      g.addColorStop(1, shade(color, -0.25));
      c.fillStyle = g;
      c.beginPath();
      c.ellipse(Math.cos(a) * s * 0.45, Math.sin(a) * s * 0.45, s * 0.42, s * 0.28, a, 0, TAU);
      c.fill();
    }
    c.fillStyle = '#fffbe6';
    c.beginPath(); c.arc(0, 0, s * 0.24, 0, TAU); c.fill();
  }
  c.restore();
}

// 빈칸에 희미하게 새긴 무늬
function cellMotif(c, material, cx, cy) {
  c.fillStyle = 'rgba(255,255,255,0.055)';
  if (material === 'seaglass') {
    starPath(c, cx, cy, 6, 0.45);
    c.fill();
  } else if (material === 'amber') {
    for (let i = 0; i < 8; i += 1) {
      const a = (i / 8) * TAU;
      c.beginPath();
      c.arc(cx + Math.cos(a) * 4.5, cy + Math.sin(a) * 4.5, 1.3, 0, TAU);
      c.fill();
    }
  } else if (material === 'leaf') {
    c.save();
    c.translate(cx, cy);
    c.rotate(-0.65);
    c.beginPath();
    c.moveTo(0, -6.5);
    c.quadraticCurveTo(5, -1, 0, 6.5);
    c.quadraticCurveTo(-5, -1, 0, -6.5);
    c.fill();
    c.restore();
  } else {
    for (let i = 0; i < 5; i += 1) {
      const a = (i / 5) * TAU - Math.PI / 2;
      c.beginPath();
      c.arc(cx + Math.cos(a) * 3.6, cy + Math.sin(a) * 3.6, 2.2, 0, TAU);
      c.fill();
    }
  }
}

// 판(테두리·장식·우물·빈칸)
function boardSprite(theme, res) {
  const M = 26;
  const span = BOARD + FRAME * 2 + M * 2;
  const scene = sceneFor(theme.id);
  return sprite(`board:${theme.id}`, span, span, res, c => {
    const o = M;
    const size = BOARD + FRAME * 2;
    const trim = scene.frame;
    c.save();
    c.shadowColor = 'rgba(0,0,0,0.45)';
    c.shadowBlur = 22 * res;
    c.shadowOffsetY = 10 * res;
    c.fillStyle = shade(theme.panel, -0.1);
    roundRect(c, o, o, size, size, 22);
    c.fill();
    c.restore();
    // 테두리 몸체: 위는 밝고 아래는 어두운 두께
    const frame = c.createLinearGradient(0, o, 0, o + size);
    frame.addColorStop(0, mix(theme.panel, trim, 0.32));
    frame.addColorStop(0.12, mix(theme.panel, '#ffffff', 0.08));
    frame.addColorStop(0.7, theme.panel);
    frame.addColorStop(1, shade(theme.panel, -0.38));
    c.fillStyle = frame;
    roundRect(c, o, o, size, size, 22);
    c.fill();
    // 바깥 가장자리 빛과 금속 테
    const rim = c.createLinearGradient(0, o, 0, o + size);
    rim.addColorStop(0, rgba(mix(trim, '#ffffff', 0.4), 0.95));
    rim.addColorStop(0.3, rgba(trim, 0.45));
    rim.addColorStop(1, rgba(shade(trim, -0.4), 0.35));
    c.strokeStyle = rim;
    c.lineWidth = 1.6;
    roundRect(c, o + 0.8, o + 0.8, size - 1.6, size - 1.6, 21);
    c.stroke();
    c.strokeStyle = rgba(trim, 0.28);
    c.lineWidth = 1;
    roundRect(c, o + 4.5, o + 4.5, size - 9, size - 9, 18);
    c.stroke();
    // 우물
    const wx = o + FRAME - 4;
    const ws = BOARD + 8;
    const well = c.createLinearGradient(0, wx, 0, wx + ws);
    well.addColorStop(0, shade(theme.panel, -0.48));
    well.addColorStop(1, shade(theme.panel, -0.22));
    c.fillStyle = well;
    roundRect(c, wx, wx, ws, ws, 15);
    c.fill();
    c.save();
    roundRect(c, wx, wx, ws, ws, 15);
    c.clip();
    const inner = c.createLinearGradient(0, wx, 0, wx + 18);
    inner.addColorStop(0, 'rgba(0,0,0,0.42)');
    inner.addColorStop(1, 'rgba(0,0,0,0)');
    c.fillStyle = inner;
    c.fillRect(wx, wx, ws, 18);
    const glow = c.createRadialGradient(wx + ws / 2, wx + ws * 0.55, 0, wx + ws / 2, wx + ws * 0.55, ws * 0.7);
    glow.addColorStop(0, rgba(scene.glow, 0.1));
    glow.addColorStop(1, rgba(scene.glow, 0));
    c.fillStyle = glow;
    c.fillRect(wx, wx, ws, ws);
    c.restore();
    c.strokeStyle = 'rgba(255,255,255,0.08)';
    c.lineWidth = 1;
    roundRect(c, wx + 0.5, wx + 0.5, ws - 1, ws - 1, 15);
    c.stroke();
    // 빈칸: 안쪽으로 파인 홈
    const cellTop = shade(theme.cell, -0.2);
    const cellBottom = shade(theme.cell, 0.06);
    const material = scene.material;
    for (let r = 0; r < SIZE; r += 1) {
      for (let col = 0; col < SIZE; col += 1) {
        const x = o + FRAME + col * CELL + 2;
        const y = o + FRAME + r * CELL + 2;
        const g = c.createLinearGradient(0, y, 0, y + CELL - 4);
        g.addColorStop(0, cellTop);
        g.addColorStop(1, cellBottom);
        c.fillStyle = g;
        roundRect(c, x, y, CELL - 4, CELL - 4, 9);
        c.fill();
        c.strokeStyle = 'rgba(0,0,0,0.26)';
        c.lineWidth = 1.2;
        c.beginPath();
        c.moveTo(x + 7, y + 0.9);
        c.lineTo(x + CELL - 11, y + 0.9);
        c.stroke();
        c.strokeStyle = 'rgba(255,255,255,0.06)';
        c.beginPath();
        c.moveTo(x + 7, y + CELL - 4.6);
        c.lineTo(x + CELL - 11, y + CELL - 4.6);
        c.stroke();
        cellMotif(c, material, x + (CELL - 4) / 2, y + (CELL - 4) / 2);
      }
    }
    // 네 모서리 장식과 위쪽 가운데 꽃 장식
    const corners = [[o + 7, o + 7], [o + size - 7, o + 7], [o + 7, o + size - 7], [o + size - 7, o + size - 7]];
    for (const [x, y] of corners) ornament(c, scene.ornament, x, y, 6.5, trim);
    ornament(c, scene.ornament, o + size / 2, o + 1, 8.5, trim);
    for (const side of [-1, 1]) {
      c.fillStyle = rgba(trim, 0.7);
      for (let i = 1; i <= 3; i += 1) {
        c.beginPath();
        c.arc(o + size / 2 + side * (12 + i * 7), o + 1.5, 1.6 - i * 0.25, 0, TAU);
        c.fill();
      }
    }
  }, 'board');
}

// 판 둘레의 빛(콤보가 길수록 밝아집니다). 흐린 그림이라 낮은 해상도로 충분합니다.
function boardGlowSprite(color, res) {
  const M = 30;
  const span = BOARD + FRAME * 2 + M * 2;
  return sprite(`boardglow:${color}`, span, span, res, c => {
    for (let i = 7; i >= 0; i -= 1) {
      c.strokeStyle = rgba(color, 0.16 * (1 - i / 8));
      c.lineWidth = 3 + i * 4.5;
      roundRect(c, M, M, BOARD + FRAME * 2, BOARD + FRAME * 2, 22);
      c.stroke();
    }
  });
}

// 판 유리에 비치는 빛 띠(줄을 지울 때 판 위를 비스듬히 지나갑니다)
const sheenSprite = res => sprite('sheen', 120, 40, Math.min(res, 2), c => {
  const g = c.createLinearGradient(0, 0, 120, 0);
  g.addColorStop(0, 'rgba(255,255,255,0)');
  g.addColorStop(0.45, 'rgba(255,255,255,0.55)');
  g.addColorStop(0.55, 'rgba(255,255,255,0.55)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  c.fillStyle = g;
  c.fillRect(0, 0, 120, 40);
});

// 트레이: 세 칸이 파인 하나의 받침
function traySprite(theme, res) {
  const h = TRAY_H + 12;
  const scene = sceneFor(theme.id);
  return sprite(`tray:${theme.id}`, W, h, res, c => {
    const trim = scene.frame;
    c.save();
    c.shadowColor = 'rgba(0,0,0,0.35)';
    c.shadowBlur = 14 * res;
    c.shadowOffsetY = 6 * res;
    c.fillStyle = shade(theme.panel, -0.1);
    roundRect(c, 3, 1, W - 6, h - 3, 24);
    c.fill();
    c.restore();
    const body = c.createLinearGradient(0, 1, 0, h);
    body.addColorStop(0, rgba(mix(theme.panel, trim, 0.22), 0.96));
    body.addColorStop(0.1, rgba(mix(theme.panel, '#ffffff', 0.05), 0.94));
    body.addColorStop(1, rgba(shade(theme.panel, -0.35), 0.94));
    c.fillStyle = body;
    roundRect(c, 3, 1, W - 6, h - 3, 24);
    c.fill();
    c.strokeStyle = rgba(mix(trim, '#ffffff', 0.3), 0.6);
    c.lineWidth = 1.3;
    roundRect(c, 3.6, 1.6, W - 7.2, h - 4.2, 23.4);
    c.stroke();
    for (let slot = 0; slot < 3; slot += 1) {
      const x = slot * SLOT_W + 10;
      const w = SLOT_W - 20;
      const y = 10;
      const ph = TRAY_H - 8;
      const g = c.createLinearGradient(0, y, 0, y + ph);
      g.addColorStop(0, shade(theme.cell, -0.42));
      g.addColorStop(1, shade(theme.cell, -0.12));
      c.fillStyle = g;
      roundRect(c, x, y, w, ph, 18);
      c.fill();
      c.save();
      roundRect(c, x, y, w, ph, 18);
      c.clip();
      const shadow = c.createLinearGradient(0, y, 0, y + 16);
      shadow.addColorStop(0, 'rgba(0,0,0,0.38)');
      shadow.addColorStop(1, 'rgba(0,0,0,0)');
      c.fillStyle = shadow;
      c.fillRect(x, y, w, 16);
      const floor = c.createRadialGradient(x + w / 2, y + ph * 0.72, 0, x + w / 2, y + ph * 0.72, w * 0.62);
      floor.addColorStop(0, rgba(scene.glow, 0.16));
      floor.addColorStop(1, rgba(scene.glow, 0));
      c.fillStyle = floor;
      c.fillRect(x, y, w, ph);
      c.restore();
      c.strokeStyle = 'rgba(255,255,255,0.09)';
      c.lineWidth = 1;
      c.beginPath();
      c.moveTo(x + 14, y + ph - 0.5);
      c.lineTo(x + w - 14, y + ph - 0.5);
      c.stroke();
    }
    for (const x of [SLOT_W, SLOT_W * 2]) ornament(c, scene.ornament, x, 10 + (TRAY_H - 8) / 2, 4.5, trim);
  }, 'tray');
}

// 모두 비웠을 때 판 뒤로 퍼지는 빛살
const raysSprite = res => sprite('rays', 200, 200, Math.min(res, 2), c => {
  const g = c.createRadialGradient(100, 100, 8, 100, 100, 100);
  g.addColorStop(0, 'rgba(255,255,255,0.9)');
  g.addColorStop(0.4, 'rgba(255,255,255,0.35)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  c.fillStyle = g;
  // 가는 빛살을 두 겹(넓고 옅게, 좁고 진하게) 겹쳐 가장자리가 부드럽게 보이게 합니다.
  for (const [width, alpha] of [[0.085, 0.45], [0.035, 1]]) {
    c.globalAlpha = alpha;
    for (let i = 0; i < 18; i += 1) {
      const a = (i / 18) * TAU + (i % 2) * 0.05;
      c.beginPath();
      c.moveTo(100, 100);
      c.arc(100, 100, i % 2 ? 82 : 100, a - width, a + width);
      c.closePath();
      c.fill();
    }
  }
  c.globalAlpha = 1;
  const core = c.createRadialGradient(100, 100, 0, 100, 100, 60);
  core.addColorStop(0, 'rgba(255,255,255,0.5)');
  core.addColorStop(1, 'rgba(255,255,255,0)');
  c.fillStyle = core;
  c.fillRect(0, 0, 200, 200);
});

// 화면 가장자리 빛(긴 콤보). 흐린 그림이라 낮은 해상도로 그립니다.
const vignetteSprite = (color, H) => sprite(`vignette:${color}:${Math.round(H)}`, W, H, 0.5, c => {
  const g = c.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.42, W / 2, H / 2, Math.hypot(W, H) * 0.56);
  g.addColorStop(0, rgba(color, 0));
  g.addColorStop(1, rgba(color, 0.85));
  c.fillStyle = g;
  c.fillRect(0, 0, W, H);
}, 'vignette');

// 빛줄기(위가 밝고 아래로 흐려지는 사다리꼴)
const shaftSprite = (color, res) => sprite(`shaft:${color}`, 60, 300, Math.min(res, 1.5), c => {
  const g = c.createLinearGradient(0, 0, 0, 300);
  g.addColorStop(0, rgba(color, 0.55));
  g.addColorStop(0.5, rgba(color, 0.18));
  g.addColorStop(1, rgba(color, 0));
  c.fillStyle = g;
  c.beginPath();
  c.moveTo(18, 0);
  c.lineTo(42, 0);
  c.lineTo(60, 300);
  c.lineTo(0, 300);
  c.closePath();
  c.fill();
});

// 오로라 띠(콤보 최고 단계)
const auroraSprite = res => sprite('aurora', W, 140, Math.min(res, 1.5), c => {
  for (let band = 0; band < 3; band += 1) {
    const color = ['#7bffd9', '#c99bff', '#ff9ec4'][band];
    c.beginPath();
    for (let i = 0; i <= 40; i += 1) {
      const x = (i / 40) * W;
      const y = 40 + band * 18 + Math.sin(i * 0.35 + band * 1.7) * 14;
      if (i) c.lineTo(x, y); else c.moveTo(x, y);
    }
    for (let i = 40; i >= 0; i -= 1) {
      const x = (i / 40) * W;
      const y = 40 + band * 18 + Math.sin(i * 0.35 + band * 1.7) * 14 + 46;
      c.lineTo(x, y);
    }
    c.closePath();
    const g = c.createLinearGradient(0, 30, 0, 140);
    g.addColorStop(0, rgba(color, 0));
    g.addColorStop(0.35, rgba(color, 0.35));
    g.addColorStop(1, rgba(color, 0));
    c.fillStyle = g;
    c.fill();
  }
});

// 노을 구름(아래쪽이 햇빛을 받아 밝습니다)
const cloudSprite = (color, res, seed) => sprite(`cloud:${color}:${seed}`, 160, 50, Math.min(res, 1.5), c => {
  const rand = mulberry32(seed);
  const puffs = Array.from({ length: 7 }, (_, i) => ({ x: 20 + i * 20 + rand() * 10, y: 28 - Math.sin((i / 6) * Math.PI) * 10 + rand() * 4, r: 12 + rand() * 9 }));
  const g = c.createLinearGradient(0, 8, 0, 48);
  g.addColorStop(0, rgba(mix(color, '#ffffff', 0.4), 0.55));
  g.addColorStop(0.6, rgba(color, 0.42));
  g.addColorStop(1, rgba(mix(color, '#ffe0a0', 0.6), 0.6));
  c.fillStyle = g;
  c.beginPath();
  for (const p of puffs) { c.moveTo(p.x + p.r, p.y); c.arc(p.x, p.y, p.r, 0, TAU); } // 한 번에 채워 겹친 곳이 진해지지 않게 합니다.
  c.fill();
});

// 물결 무늬 빛(바다 위쪽 수면)
const causticSprite = res => sprite('caustic', W, 70, Math.min(res, 1.5), c => {
  const rand = mulberry32(41);
  c.lineCap = 'round';
  for (let i = 0; i < 46; i += 1) {
    const x = rand() * W;
    const y = 8 + rand() * 50;
    const r = 8 + rand() * 16;
    const a = rand() * TAU;
    c.strokeStyle = `rgba(210,250,255,${(0.05 + rand() * 0.1) * (1 - y / 75)})`;
    c.lineWidth = 0.8 + rand() * 1.4;
    c.beginPath();
    c.ellipse(x, y, r, r * 0.4, rand() * 0.6 - 0.3, a, a + 1.1 + rand() * 0.9);
    c.stroke();
  }
});

// ---------- 꽃밭 배경 ----------
const MOON = { x: W / 2, y: 0.115 }; // 달은 점수·단추를 피해 위쪽 가운데에 둡니다(y는 화면 높이 비율).

function hillPath(c, H, base, amp, seed) {
  const rand = mulberry32(seed);
  c.beginPath();
  c.moveTo(0, H);
  c.lineTo(0, base);
  let x = 0;
  const tops = [];
  while (x < W) {
    const step = 70 + rand() * 60;
    const peak = base - amp * (0.4 + rand() * 0.6);
    c.quadraticCurveTo(x + step / 2, peak, x + step, base - rand() * amp * 0.3);
    tops.push({ x: x + step / 2, y: (peak + base) / 2 });
    x += step;
  }
  c.lineTo(W, H);
  c.closePath();
  return tops;
}

function paintHills(c, H, color, base, amp, seed, rimColor = null) {
  c.fillStyle = color;
  const tops = hillPath(c, H, base, amp, seed);
  c.fill();
  if (rimColor) {
    c.save();
    c.clip();
    c.strokeStyle = rimColor;
    c.lineWidth = 3;
    hillPath(c, H, base, amp, seed);
    c.stroke();
    c.restore();
  }
  return tops;
}

// 둥근 나무 실루엣
function tree(c, x, ground, h, color) {
  c.fillStyle = color;
  c.fillRect(x - 1.5, ground - h * 0.45, 3, h * 0.45);
  for (const [dx, dy, r] of [[0, -0.62, 0.3], [-0.18, -0.48, 0.22], [0.18, -0.5, 0.24], [0, -0.8, 0.2]]) {
    c.beginPath();
    c.arc(x + dx * h, ground + dy * h, r * h, 0, TAU);
    c.fill();
  }
}

// baked가 참이면(가장 낮은 화질) 움직이는 빛 층을 멈춘 모습으로 함께 그려 두어 매 프레임 그리지 않습니다.
function sceneSprite(theme, H, res, baked = false) {
  const scene = sceneFor(theme.id);
  return sprite(`scene:${theme.id}:${Math.round(H)}:${baked ? 'b' : ''}`, W, H, res, c => {
    const rand = mulberry32(17);
    const bg = c.createLinearGradient(0, 0, 0, H);
    bg.addColorStop(0, theme.bg[0]);
    bg.addColorStop(1, theme.bg[1]);
    c.fillStyle = bg;
    c.fillRect(0, 0, W, H);
    const top = c.createRadialGradient(W / 2, H * 0.16, 0, W / 2, H * 0.16, W * 0.95);
    top.addColorStop(0, rgba(scene.glow, 0.22));
    top.addColorStop(1, rgba(scene.glow, 0));
    c.fillStyle = top;
    c.fillRect(0, 0, W, H);

    if (scene.decor === 'stars') {
      // 은하수 띠
      c.save();
      c.translate(W / 2, H * 0.22);
      c.rotate(-0.42);
      const band = c.createLinearGradient(0, -50, 0, 50);
      band.addColorStop(0, 'rgba(200,170,255,0)');
      band.addColorStop(0.5, 'rgba(220,200,255,0.13)');
      band.addColorStop(1, 'rgba(200,170,255,0)');
      c.fillStyle = band;
      c.fillRect(-W, -50, W * 2, 100);
      for (let i = 0; i < 120; i += 1) {
        c.fillStyle = `rgba(255,255,255,${0.15 + rand() * 0.4})`;
        c.beginPath();
        c.arc((rand() - 0.5) * W * 1.6, (rand() - 0.5) * 60 * rand(), 0.3 + rand() * 0.7, 0, TAU);
        c.fill();
      }
      c.restore();
      for (let i = 0; i < 70; i += 1) {
        c.fillStyle = `rgba(255,255,255,${0.15 + rand() * 0.55})`;
        c.beginPath();
        c.arc(rand() * W, rand() * H * 0.78, 0.4 + rand() * 1.1, 0, TAU);
        c.fill();
      }
      for (let i = 0; i < 6; i += 1) {
        c.fillStyle = 'rgba(255,255,255,0.8)';
        starPath(c, rand() * W, rand() * H * 0.6, 2.6 + rand() * 2, 0.2);
        c.fill();
      }
      // 달과 달무리
      const mx = MOON.x;
      const my = H * MOON.y;
      const halo = c.createRadialGradient(mx, my, 10, mx, my, 110);
      halo.addColorStop(0, 'rgba(255,243,196,0.32)');
      halo.addColorStop(1, 'rgba(255,243,196,0)');
      c.fillStyle = halo;
      c.fillRect(mx - 110, my - 110, 220, 220);
      const moon = c.createRadialGradient(mx - 6, my - 6, 2, mx, my, 22);
      moon.addColorStop(0, '#fffdf0');
      moon.addColorStop(1, '#f3e3b0');
      c.fillStyle = moon;
      c.beginPath(); c.arc(mx, my, 21, 0, TAU); c.fill();
      c.fillStyle = 'rgba(200,180,140,0.22)';
      for (const [dx, dy, r] of [[-6, -4, 4], [5, 6, 3], [7, -7, 2.2], [-4, 9, 2]]) { c.beginPath(); c.arc(mx + dx, my + dy, r, 0, TAU); c.fill(); }
      // 언덕과 나무
      paintHills(c, H, rgba(shade(theme.bg[1], -0.3), 0.6), H * 0.84, 44, 3, rgba(scene.glow, 0.25));
      for (let i = 0; i < 5; i += 1) tree(c, 20 + rand() * (W - 40), H * (0.83 + rand() * 0.03), 34 + rand() * 18, rgba(shade(theme.bg[1], -0.45), 0.8));
      paintHills(c, H, rgba(shade(theme.bg[1], -0.52), 0.85), H * 0.93, 28, 5, rgba(scene.glow, 0.2));
      // 앞쪽 꽃줄기 실루엣
      c.strokeStyle = rgba(shade(theme.bg[1], -0.6), 0.9);
      c.fillStyle = rgba(shade(theme.bg[1], -0.6), 0.9);
      c.lineWidth = 1.6;
      for (let i = 0; i < 10; i += 1) {
        const x = (i < 5 ? 4 : W - 34) + rand() * 30;
        const h = 30 + rand() * 50;
        c.beginPath();
        c.moveTo(x, H);
        c.quadraticCurveTo(x + (rand() - 0.5) * 16, H - h * 0.5, x + (rand() - 0.5) * 10, H - h);
        c.stroke();
        c.beginPath(); c.arc(x, H - h, 3 + rand() * 3, 0, TAU); c.fill();
      }
    } else if (scene.decor === 'rays') {
      // 수면 빛과 깊어지는 물빛
      const surface = c.createLinearGradient(0, 0, 0, 90);
      surface.addColorStop(0, 'rgba(190,245,255,0.28)');
      surface.addColorStop(1, 'rgba(190,245,255,0)');
      c.fillStyle = surface;
      c.fillRect(0, 0, W, 90);
      const deep = c.createLinearGradient(0, H * 0.5, 0, H);
      deep.addColorStop(0, 'rgba(0,10,30,0)');
      deep.addColorStop(1, 'rgba(0,10,30,0.35)');
      c.fillStyle = deep;
      c.fillRect(0, H * 0.5, W, H * 0.5);
      // 멀리 있는 바위 산호초
      paintHills(c, H, rgba(shade(theme.bg[1], -0.28), 0.55), H * 0.82, 38, 7, 'rgba(150,230,255,0.18)');
      c.lineCap = 'round';
      // 부채 산호
      for (let i = 0; i < 4; i += 1) {
        const x = 20 + rand() * (W - 40);
        const base = H * (0.82 + rand() * 0.04);
        c.strokeStyle = rgba(shade(theme.bg[1], -0.42), 0.75);
        for (let b = 0; b < 7; b += 1) {
          const a = -Math.PI / 2 + (b - 3) * 0.22;
          c.lineWidth = 1.4;
          c.beginPath();
          c.moveTo(x, base);
          c.quadraticCurveTo(x + Math.cos(a) * 14, base + Math.sin(a) * 14, x + Math.cos(a) * 30, base + Math.sin(a) * 30);
          c.stroke();
        }
      }
      paintHills(c, H, rgba(shade(theme.bg[1], -0.45), 0.8), H * 0.92, 24, 9, 'rgba(150,230,255,0.15)');
      // 모래 바닥 물결
      c.strokeStyle = 'rgba(200,240,255,0.06)';
      c.lineWidth = 1.2;
      for (let i = 0; i < 6; i += 1) {
        const y = H * 0.95 + i * 6;
        c.beginPath();
        for (let x = 0; x <= W; x += 12) c.lineTo(x, y + Math.sin(x * 0.07 + i) * 2);
        c.stroke();
      }
      // 해초
      for (let i = 0; i < 9; i += 1) {
        const x = (i < 5 ? 2 + rand() * 40 : W - 42 + rand() * 40);
        const height = 50 + rand() * 80;
        c.strokeStyle = rgba(shade(theme.bg[1], -0.35 - rand() * 0.15), 0.85);
        c.lineWidth = 3 + rand() * 2;
        c.beginPath();
        c.moveTo(x, H);
        c.bezierCurveTo(x - 12, H - height * 0.35, x + 14, H - height * 0.7, x - 3, H - height);
        c.stroke();
      }
    } else if (scene.decor === 'sun') {
      // 노을빛 하늘 띠
      const mid = c.createLinearGradient(0, H * 0.05, 0, H * 0.6);
      mid.addColorStop(0, 'rgba(255,170,90,0)');
      mid.addColorStop(0.5, 'rgba(255,150,90,0.16)');
      mid.addColorStop(1, 'rgba(255,120,120,0)');
      c.fillStyle = mid;
      c.fillRect(0, 0, W, H * 0.6);
      const sx = W / 2;
      const sy = H * 0.15;
      const sun = c.createRadialGradient(sx, sy, 0, sx, sy, 190);
      sun.addColorStop(0, 'rgba(255,243,196,0.6)');
      sun.addColorStop(0.25, rgba(theme.accent, 0.25));
      sun.addColorStop(1, rgba(theme.accent, 0));
      c.fillStyle = sun;
      c.fillRect(0, 0, W, H * 0.6);
      const disc = c.createRadialGradient(sx, sy - 6, 2, sx, sy, 34);
      disc.addColorStop(0, '#fffbe8');
      disc.addColorStop(0.7, '#ffe8a8');
      disc.addColorStop(1, 'rgba(255,214,130,0.9)');
      c.fillStyle = disc;
      c.beginPath(); c.arc(sx, sy, 32, 0, TAU); c.fill();
      // 햇빛 받은 구름 띠
      for (let i = 0; i < 7; i += 1) {
        const y = H * (0.07 + rand() * 0.3);
        const x = rand() * W * 0.85 - 40;
        const w = 90 + rand() * 130;
        const g = c.createLinearGradient(0, y, 0, y + 12);
        g.addColorStop(0, 'rgba(255,220,200,0.05)');
        g.addColorStop(1, 'rgba(255,200,140,0.16)');
        c.fillStyle = g;
        roundRect(c, x, y, w, 7 + rand() * 6, 6);
        c.fill();
      }
      paintHills(c, H, rgba(shade(theme.bg[1], -0.12), 0.5), H * 0.8, 50, 11, 'rgba(255,200,120,0.35)');
      const ground = H * 0.81;
      tree(c, W * 0.82, ground - 4, 46, rgba(shade(theme.bg[1], -0.42), 0.8));
      paintHills(c, H, rgba(shade(theme.bg[1], -0.32), 0.7), H * 0.88, 34, 12, 'rgba(255,190,120,0.3)');
      paintHills(c, H, rgba(shade(theme.bg[1], -0.5), 0.85), H * 0.95, 24, 13, 'rgba(255,170,110,0.25)');
    } else {
      // 박하 숲: 멀리 안개 낀 나무 기둥, 가까운 기둥, 잎 지붕
      for (let i = 0; i < 6; i += 1) {
        const x = rand() * W;
        const w = 10 + rand() * 14;
        c.fillStyle = rgba(shade(theme.bg[1], -0.12), 0.35);
        c.fillRect(x - w / 2, 0, w, H);
      }
      const mist = c.createLinearGradient(0, H * 0.55, 0, H * 0.85);
      mist.addColorStop(0, 'rgba(220,255,230,0)');
      mist.addColorStop(0.6, 'rgba(220,255,230,0.1)');
      mist.addColorStop(1, 'rgba(220,255,230,0)');
      c.fillStyle = mist;
      c.fillRect(0, H * 0.55, W, H * 0.3);
      for (const x of [6, W - 6]) {
        const g = c.createLinearGradient(x - 14, 0, x + 14, 0);
        g.addColorStop(0, rgba(shade(theme.bg[0], -0.45), 0.95));
        g.addColorStop(1, rgba(shade(theme.bg[0], -0.25), 0.95));
        c.fillStyle = g;
        c.fillRect(x - 14, 0, 28, H);
      }
      for (const side of [0, 1]) {
        for (let i = 0; i < 22; i += 1) {
          const x = side ? W - rand() * 90 : rand() * 90;
          const y = rand() * 110 - 14;
          c.fillStyle = rgba(shade(theme.bg[0], -0.22 - rand() * 0.25), 0.78);
          c.beginPath();
          c.ellipse(x, y, 12 + rand() * 16, 6 + rand() * 7, rand() * Math.PI, 0, TAU);
          c.fill();
        }
      }
      paintHills(c, H, rgba(shade(theme.bg[1], -0.25), 0.6), H * 0.9, 20, 19, 'rgba(220,255,180,0.2)');
      // 고사리
      for (let i = 0; i < 8; i += 1) {
        const x = (i < 4 ? 4 + rand() * 50 : W - 54 + rand() * 50);
        const base = H - rand() * 10;
        const len = 30 + rand() * 30;
        const lean = (x < W / 2 ? 1 : -1) * (0.3 + rand() * 0.3);
        c.strokeStyle = rgba(shade(theme.bg[1], -0.45), 0.9);
        c.lineWidth = 1.4;
        c.beginPath();
        c.moveTo(x, base);
        c.quadraticCurveTo(x + lean * len * 0.3, base - len * 0.6, x + lean * len, base - len);
        c.stroke();
        for (let k = 1; k < 7; k += 1) {
          const t = k / 7;
          const px = x + lean * len * t * t;
          const py = base - len * t;
          c.beginPath();
          c.moveTo(px, py);
          c.lineTo(px - 7 * (1 - t), py - 3);
          c.moveTo(px, py);
          c.lineTo(px + 7 * (1 - t), py - 3);
          c.stroke();
        }
      }
    }
    const low = c.createRadialGradient(W / 2, H, 0, W / 2, H, W * 0.8);
    low.addColorStop(0, rgba(scene.glow, 0.14));
    low.addColorStop(1, rgba(scene.glow, 0));
    c.fillStyle = low;
    c.fillRect(0, H * 0.5, W, H * 0.5);
    if (baked) drawSceneLights(c, theme, H, res, true, 0, 2);
  }, 'scene');
}

// 판이 진행될수록 피어나는 것들(밤꽃·빛 산호·등불·빛 버섯). 아래쪽 영역만 그립니다.
const BLOOM_TOP = 0.5;
function bloomSprite(theme, H, res) {
  const scene = sceneFor(theme.id);
  const top = H * BLOOM_TOP;
  const h = H - top;
  return sprite(`bloom:${theme.id}:${Math.round(H)}`, W, h, res, c => {
    const rand = mulberry32(73);
    c.translate(0, -top);
    const colors = theme.tiles.map(color => mix(color, '#ffffff', 0.25));
    const halo = (x, y, r, color, a) => {
      const g = c.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, rgba(color, a));
      g.addColorStop(1, rgba(color, 0));
      c.fillStyle = g;
      c.fillRect(x - r, y - r, r * 2, r * 2);
    };
    const spots = [];
    for (let i = 0; i < 26; i += 1) {
      const side = i % 3;
      const x = side === 0 ? rand() * 26 + 2 : side === 1 ? W - 2 - rand() * 26 : rand() * W;
      const y = side === 2 ? H * (0.86 + rand() * 0.13) : H * (0.6 + rand() * 0.38);
      spots.push({ x, y, color: colors[i % colors.length], s: 0.7 + rand() * 0.6 });
    }
    for (const p of spots) {
      halo(p.x, p.y, 16 * p.s, p.color, 0.35);
      c.save();
      c.translate(p.x, p.y);
      c.scale(p.s, p.s);
      if (scene.bloom === 'corals') {
        // 빛나는 말미잘
        c.strokeStyle = p.color;
        c.lineWidth = 1.6;
        c.lineCap = 'round';
        for (let k = 0; k < 7; k += 1) {
          const a = -Math.PI / 2 + (k - 3) * 0.3;
          c.beginPath();
          c.moveTo(0, 4);
          c.quadraticCurveTo(Math.cos(a) * 5, 4 + Math.sin(a) * 5, Math.cos(a) * 9, 2 + Math.sin(a) * 9);
          c.stroke();
          c.fillStyle = '#ffffff';
          c.beginPath(); c.arc(Math.cos(a) * 9, 2 + Math.sin(a) * 9, 1, 0, TAU); c.fill();
        }
      } else if (scene.bloom === 'lanterns') {
        // 종이 등불
        c.strokeStyle = 'rgba(60,30,30,0.6)';
        c.lineWidth = 0.8;
        c.beginPath(); c.moveTo(0, -12); c.lineTo(0, -6); c.stroke();
        const g = c.createLinearGradient(0, -6, 0, 6);
        g.addColorStop(0, '#fff2c4');
        g.addColorStop(1, mix(p.color, '#ff9f43', 0.5));
        c.fillStyle = g;
        c.beginPath(); c.ellipse(0, 0, 5, 6.5, 0, 0, TAU); c.fill();
        c.fillStyle = 'rgba(80,30,20,0.55)';
        c.fillRect(-2.6, -7, 5.2, 1.6);
        c.fillRect(-2.6, 5.6, 5.2, 1.6);
      } else if (scene.bloom === 'mushrooms') {
        // 빛나는 버섯
        c.fillStyle = 'rgba(240,255,230,0.85)';
        c.fillRect(-1.6, -2, 3.2, 8);
        const g = c.createRadialGradient(0, -4, 0, 0, -3, 8);
        g.addColorStop(0, '#ffffff');
        g.addColorStop(1, p.color);
        c.fillStyle = g;
        c.beginPath(); c.ellipse(0, -2.5, 7, 4.6, 0, Math.PI, TAU); c.fill();
        c.fillStyle = 'rgba(255,255,255,0.8)';
        for (const [dx, dy] of [[-3, -4], [2, -5], [4, -3]]) { c.beginPath(); c.arc(dx, dy, 0.9, 0, TAU); c.fill(); }
      } else {
        // 밤에 피는 꽃
        c.strokeStyle = 'rgba(40,30,70,0.7)';
        c.lineWidth = 1;
        c.beginPath(); c.moveTo(0, 2); c.lineTo(0, 12); c.stroke();
        for (let k = 0; k < 5; k += 1) {
          const a = (k / 5) * TAU - Math.PI / 2;
          c.fillStyle = p.color;
          c.beginPath(); c.ellipse(Math.cos(a) * 3.4, Math.sin(a) * 3.4, 3.2, 2, a, 0, TAU); c.fill();
        }
        c.fillStyle = '#fff6c8';
        c.beginPath(); c.arc(0, 0, 1.8, 0, TAU); c.fill();
      }
      c.restore();
    }
    // 등불을 잇는 줄(노을 언덕)
    if (scene.bloom === 'lanterns') {
      c.strokeStyle = 'rgba(255,220,170,0.25)';
      c.lineWidth = 0.8;
      c.beginPath();
      c.moveTo(0, H * 0.9);
      c.quadraticCurveTo(W / 2, H * 0.99, W, H * 0.9);
      c.stroke();
    }
  }, 'bloom');
}

// 떠다니는 배경 입자는 판이 바뀌어도 이어지도록 효과 상태와 따로 둡니다.
// 화질 단계가 낮으면 종류마다 앞쪽 일부(rank가 작은 것)만 움직이고 그립니다. 색은 만들 때 한 번 정해 둡니다.
const ambient = { theme: '', H: 0, list: [], t: 0 };
function ensureAmbient(theme, H) {
  if (ambient.theme !== theme.id || ambient.H !== Math.round(H)) {
    ambient.theme = theme.id;
    ambient.H = Math.round(H);
    const scene = sceneFor(theme.id);
    const ranks = {};
    const totals = Object.fromEntries(scene.ambient);
    ambient.list = createAmbient(scene, W, H);
    for (const p of ambient.list) {
      p.rank = ranks[p.kind] = (ranks[p.kind] ?? -1) + 1;
      p.total = totals[p.kind];
      p.color = ambientColor(theme, p);
    }
  }
  return ambient.list;
}
const shown = p => p.rank < Math.max(1, Math.ceil(p.total * Q.ambient));
function ambientColor(theme, p) {
  if (p.kind === 'petal') return mix(theme.tiles[p.tint % theme.tiles.length], '#ffffff', 0.35);
  if (p.kind === 'leaf') return ['#a9e34b', '#69db7c', '#c0eb75'][p.tint % 3];
  if (p.kind === 'fish') return shade(theme.bg[1], 0.25);
  if (p.kind === 'bird') return rgba(shade(theme.bg[0], -0.4), 0.85);
  if (p.kind === 'moth') return '#e9ddff';
  if (p.kind === 'butterfly') return mix(theme.tiles[p.tint % theme.tiles.length], '#ffffff', 0.2);
  return p.kind === 'firefly' ? theme.accent : '#ffffff';
}

export function updateScene(dt, theme, reducedMotion = false) {
  const list = ensureAmbient(theme, view.H);
  ambient.t += dt;
  if (reducedMotion) return; // 움직임 줄이기: 배경 입자는 제자리에 둡니다.
  for (const p of list) if (shown(p)) stepAmbient(p, dt, ambient.t, W, view.H);
}

// 시간에 따라 움직이는 빛(달무리·빛줄기·구름·수면 물결·별똥별). level이 1이면 빛줄기·햇살 조각을 절반만 그립니다.
// 가장 낮은 화질 단계에서는 움직이지 않는 모습으로 배경 그림에 한 번 구워 둡니다(sceneSprite).
function drawSceneLights(ctx, theme, H, res, reducedMotion, light, level = 2) {
  const scene = sceneFor(theme.id);
  const t = ambient.t;
  const still = reducedMotion;
  const boost = 1 + light * 1.6;
  const thin = level < 2;
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  if (scene.decor === 'stars') {
    ctx.globalAlpha = (0.32 + (still ? 0 : 0.1 * Math.sin(t * 0.8))) * boost;
    ctx.drawImage(lightSprite('#fff3c4'), MOON.x - 70, H * MOON.y - 70, 140, 140);
    // 달빛 줄기
    const shaft = shaftSprite('#e8dcff', res);
    for (const [x, rot, w] of MOON_SHAFTS) {
      if (thin && w < 60) continue;
      ctx.save();
      ctx.translate(x, H * MOON.y);
      ctx.rotate(rot + (still ? 0 : Math.sin(t * 0.25 + x) * 0.03));
      ctx.globalAlpha = 0.13 * boost;
      ctx.drawImage(shaft, -w / 2, 0, w, H * 0.75);
      ctx.restore();
    }
    // 별똥별: 9초마다 한 번 하늘을 가로지릅니다.
    if (!still) {
      const cycle = t % 9;
      if (cycle < 0.9) {
        const k = cycle / 0.9;
        const seed = Math.floor(t / 9);
        const sx = 40 + ((seed * 97) % 200);
        const x = sx + k * 140;
        const y = 30 + ((seed * 53) % 80) + k * 60;
        const g = ctx.createLinearGradient(x - 46, y - 20, x, y);
        g.addColorStop(0, 'rgba(255,255,255,0)');
        g.addColorStop(1, `rgba(255,255,255,${0.8 * Math.sin(k * Math.PI)})`);
        ctx.globalAlpha = 1;
        ctx.strokeStyle = g;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(x - 46, y - 20);
        ctx.lineTo(x, y);
        ctx.stroke();
      }
    }
  } else if (scene.decor === 'rays') {
    const shaft = shaftSprite('#c8f5ff', res);
    for (let i = 0; i < 4; i += 1) {
      if (thin && i % 2) continue;
      const x = 40 + i * 95;
      ctx.save();
      ctx.translate(x, -10);
      ctx.rotate(0.2 + (still ? 0 : Math.sin(t * 0.35 + i * 1.7) * 0.06));
      ctx.globalAlpha = (0.14 + (still ? 0 : 0.06 * Math.sin(t * 0.6 + i))) * boost;
      ctx.drawImage(shaft, -30, 0, 60 + i * 8, H * 0.8);
      ctx.restore();
    }
    const caustic = causticSprite(res);
    const shift = still ? 0 : (t * 9) % W;
    ctx.globalAlpha = 0.7 * Math.min(1.6, boost);
    ctx.drawImage(caustic, -shift, 0, W, 70);
    ctx.drawImage(caustic, W - shift, 0, W, 70);
  } else if (scene.decor === 'sun') {
    ctx.globalAlpha = (0.28 + (still ? 0 : 0.08 * Math.sin(t * 0.5))) * boost;
    ctx.drawImage(lightSprite('#ffe8a8'), W / 2 - 120, H * 0.15 - 120, 240, 240);
    ctx.globalCompositeOperation = 'source-over';
    for (let i = 0; i < 3; i += 1) {
      const cloud = cloudSprite(['#ffb08a', '#ff9e9e', '#ffc58a'][i], res, 5 + i);
      const speed = 4 + i * 2.5;
      const span = W + 200;
      const x = ((still ? i * 150 : t * speed + i * 160) % span) - 170;
      ctx.globalAlpha = 0.6;
      ctx.drawImage(cloud, x, H * (0.05 + i * 0.075), 160 - i * 20, 50 - i * 6);
    }
  } else {
    const shaft = shaftSprite('#fffbd0', res);
    for (let i = 0; i < 3; i += 1) {
      if (thin && i === 1) continue;
      const x = 70 + i * 110;
      ctx.save();
      ctx.translate(x, -10);
      ctx.rotate(-0.22 + (still ? 0 : Math.sin(t * 0.3 + i * 2.1) * 0.04));
      ctx.globalAlpha = (0.16 + (still ? 0 : 0.07 * Math.sin(t * 0.7 + i * 1.3))) * boost;
      ctx.drawImage(shaft, -35, 0, 70, H * 0.85);
      ctx.restore();
    }
    // 나뭇잎 사이로 내려앉은 햇살 조각
    const spot = lightSprite('#f4ffb0');
    for (let i = 0; i < 6; i += 1) {
      if (thin && i % 2) continue;
      const x = 30 + ((i * 73) % 300);
      const y = H * (0.18 + ((i * 37) % 60) / 100);
      ctx.globalAlpha = (0.12 + (still ? 0 : 0.08 * Math.sin(t * 0.9 + i * 2.4))) * boost;
      ctx.drawImage(spot, x - 22, y - 12, 44, 24);
    }
  }
  ctx.restore();
}
const CRITTER_KEYS = ['critter0', 'critter1', 'critter2', 'critter3'];
const MOON_SHAFTS = [[MOON.x - 8, 0.55, 64], [MOON.x + 8, -0.55, 64], [MOON.x, 0.08, 46]];

// 줄 지우기 빛: 지운 자리에서 번지는 빛이 주변 배경을 밝힙니다.
function drawClearLight(ctx, fx, reducedMotion) {
  if (!fx.light) return;
  const k = pulse(fx.t - fx.light.t0, 0.06, 0.9);
  if (k <= 0) return;
  ctx.globalCompositeOperation = 'lighter';
  ctx.globalAlpha = k * (reducedMotion ? 0.2 : 0.42) * fx.light.power;
  const r = 230 + fx.light.power * 110;
  ctx.drawImage(hotLight(fx.light.color), fx.light.x - r, fx.light.y - r, r * 2, r * 2);
  ctx.globalCompositeOperation = 'source-over';
  ctx.globalAlpha = 1;
}

// 줄을 처음 지울 때 그림을 만드느라 멈칫하지 않도록, 꽃밭·화면 크기가 바뀌면 자주 쓰는 그림을 미리 만들어 둡니다.
// 첫 화면을 빨리 보이도록 이 일은 프레임 밖의 한가한 때로 미룹니다.
let warmedFor = '';
let warmTimer = 0;
function warmUpLater(theme, H, res) {
  const key = `${theme.id}:${Math.round(H)}:${res}:${Q.lights}`;
  if (warmedFor === key || warmTimer) return;
  const run = () => { warmTimer = 0; if (warmedFor !== key) { warmedFor = key; warmUp(theme, H, res); } };
  warmTimer = typeof requestIdleCallback === 'function' ? requestIdleCallback(run, { timeout: 800 }) : setTimeout(run, 120);
}
function warmUp(theme, H, res) {
  bloomSprite(theme, H, Math.min(res, 2));
  for (const color of [theme.accent, '#ffe8a8']) lightSprite(color);
  sheenSprite(res);
  starSprite(res);
  raysSprite(res);
  for (let color = 1; color <= 6; color += 1) {
    tileSprite(theme, color, false, res * 1.25);
    tileSprite(theme, color, true, res * 1.25);
  }
}

function drawScene(ctx, theme, H, res, reducedMotion, game, fx, glowLevel) {
  warmUpLater(theme, H, res);
  const baked = Q.lights === 0;
  ctx.drawImage(sceneSprite(theme, H, Math.min(res, 2), baked), 0, 0, W, H);
  const light = fx.light ? pulse(fx.t - fx.light.t0, 0.06, 0.9) * fx.light.power : 0;
  if (!baked) drawSceneLights(ctx, theme, H, res, reducedMotion, light, Q.lights);
  drawClearLight(ctx, fx, reducedMotion);
  // 이번 판이 진행될수록 피어나는 것들. 줄을 지우거나 모두 비우면 잠깐 더 밝아집니다.
  const allAge = fx.t - fx.allClearAt;
  const bloom = Math.min(1, bloomLevel(game.lines) * 0.9 + light * 0.25 + pulse(allAge, 0.3, 2.2) * 0.8);
  if (bloom > 0.02) {
    ctx.globalAlpha = bloom * (reducedMotion ? 1 : 0.85 + 0.15 * Math.sin(ambient.t * 1.2));
    ctx.drawImage(bloomSprite(theme, H, Math.min(res, 2)), 0, H * BLOOM_TOP, W, H * (1 - BLOOM_TOP));
    ctx.globalAlpha = 1;
  }
  // 콤보 최고 단계: 하늘에 오로라
  if (glowLevel.aurora > 0.02) {
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = glowLevel.aurora * 0.7;
    const sway = reducedMotion ? 0 : Math.sin(ambient.t * 0.4) * 18;
    ctx.drawImage(auroraSprite(res), sway - 20, 0, W + 40, 150);
    ctx.restore();
  }
  const list = ensureAmbient(theme, H);
  const t = ambient.t;
  for (const p of list) {
    if (!shown(p)) continue;
    const size = p.size * 2;
    let image;
    let alpha = 0.35 + p.depth * 0.45;
    if (p.kind === 'petal') image = hotPetal(p.color);
    else if (p.kind === 'leaf') image = hotSprite('leaf', p.color, () => leafSprite(p.color, res));
    else if (p.kind === 'bubble') image = hotSprite('bubble', 0, () => bubbleSprite(res));
    else if (p.kind === 'fish' || p.kind === 'bird' || p.kind === 'butterfly' || p.kind === 'moth') {
      const speed = p.kind === 'fish' ? 6 : p.kind === 'bird' ? 7 : 12;
      const frame = reducedMotion ? 0 : Math.floor((t * speed + p.phase * 3) % 4);
      image = hotSprite(CRITTER_KEYS[frame], p.color, () => critterSprite(p.kind, p.color, frame, res));
      ctx.globalAlpha = p.kind === 'fish' ? 0.32 + p.depth * 0.3 : alpha;
      ctx.save();
      ctx.translate(p.x, p.y);
      if (p.dir < 0) ctx.scale(-1, 1);
      const half = size * (p.kind === 'moth' || p.kind === 'butterfly' ? 0.6 : 0.75);
      ctx.drawImage(image, -half, -half, half * 2, half * 2);
      ctx.restore();
      if (p.kind === 'moth') {
        ctx.globalAlpha = 0.25 * twinkle(t, p.phase, 2);
        ctx.drawImage(hotGlow('#e9ddff'), p.x - size * 1.5, p.y - size * 1.5, size * 3, size * 3);
      }
      continue;
    } else {
      image = hotGlow(p.color);
      alpha *= reducedMotion ? 0.7 : 0.25 + 0.75 * twinkle(t, p.phase, 1.6);
      alpha = Math.min(1, alpha * (1 + light * 1.2)); // 줄 지우기 빛에 반딧불도 반짝입니다.
    }
    ctx.globalAlpha = alpha;
    if (p.kind === 'petal' || p.kind === 'leaf') {
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.scale(1, 0.55 + 0.45 * Math.abs(Math.cos(t * 1.3 + p.phase))); // 뒤집히며 떨어지는 느낌
      ctx.drawImage(image, -size / 2, -size / 2, size, size);
      ctx.restore();
    } else {
      const glow = p.kind === 'bubble' ? size : size * 2.4;
      ctx.drawImage(image, p.x - glow / 2, p.y - glow / 2, glow, glow);
    }
  }
  ctx.globalAlpha = 1;
}

// ---------- 타일·조각 ----------
// 타일 한 칸. 미리 그린 그림을 늘리고 줄여서 그립니다. sx·sy는 눌림, gray는 잿빛 섞기(0~1), flash는 흰 번쩍임입니다.
const NO_OPTIONS = Object.freeze({});
export function drawTile(ctx, x, y, size, color, theme, options = NO_OPTIONS) {
  const { alpha = 1, scale = 1, sx = 1, sy = 1, flash = 0, gray = 0, rot = 0 } = options;
  if (alpha <= 0.01 || scale <= 0.02) return;
  const w = size * scale * sx;
  const h = size * scale * sy;
  const cx = x + size / 2;
  const cy = y + size / 2 + (size * scale - h) / 2; // 눌릴 때 아랫면을 붙여 둡니다.
  const before = ctx.globalAlpha;
  if (rot) {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(rot);
    ctx.translate(-cx, -cy);
  }
  ctx.globalAlpha = before * alpha;
  if (gray < 1) ctx.drawImage(hotTile(theme, color, false), cx - w / 2, cy - h / 2, w, h);
  if (gray > 0) {
    ctx.globalAlpha = before * alpha * gray;
    ctx.drawImage(hotTile(theme, color, true), cx - w / 2, cy - h / 2, w, h);
  }
  if (flash > 0) {
    ctx.globalAlpha = before * alpha * Math.min(1, flash);
    ctx.drawImage(hotFlash(theme), cx - w / 2, cy - h / 2, w, h);
  }
  ctx.globalAlpha = before;
  if (rot) ctx.restore();
}

// 조각 하나를 (x, y)를 왼쪽 위로 해서 그립니다. scale은 조각 가운데를 기준으로 키웁니다.
function drawPiece(ctx, piece, x, y, cell, theme, options = NO_OPTIONS, scale = 1) {
  const cx = x + (piece.w * cell) / 2;
  const cy = y + (piece.h * cell) / 2;
  const size = cell * scale;
  for (const [r, c] of piece.cells) {
    drawTile(ctx, cx + (c * cell - (piece.w * cell) / 2) * scale, cy + (r * cell - (piece.h * cell) / 2) * scale, size, piece.color, theme, options);
  }
}

// 꽃밭 선택 버튼에 넣는 작은 그림: 그 꽃밭의 하늘과 재질로 그린 타일 네 개입니다.
export function drawThemeIcon(ctx, theme, size) {
  const scene = sceneFor(theme.id);
  ctx.save();
  roundRect(ctx, 0, 0, size, size, size * 0.22);
  ctx.clip();
  const g = ctx.createLinearGradient(0, 0, 0, size);
  g.addColorStop(0, theme.bg[0]);
  g.addColorStop(1, theme.bg[1]);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const sky = ctx.createRadialGradient(size * 0.78, size * 0.18, 0, size * 0.78, size * 0.18, size * 0.5);
  sky.addColorStop(0, rgba(scene.glow, 0.55));
  sky.addColorStop(1, rgba(scene.glow, 0));
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, size, size);
  ctx.fillStyle = scene.decor === 'sun' ? '#ffe8a8' : scene.decor === 'stars' ? '#fff6d8' : 'rgba(255,255,255,0.5)';
  ctx.beginPath();
  ctx.arc(size * 0.8, size * 0.16, size * (scene.decor === 'sun' ? 0.11 : 0.07), 0, TAU);
  ctx.fill();
  ctx.fillStyle = rgba(shade(theme.bg[1], -0.4), 0.85);
  ctx.beginPath();
  ctx.moveTo(0, size);
  ctx.lineTo(0, size * 0.8);
  ctx.quadraticCurveTo(size * 0.3, size * 0.66, size * 0.6, size * 0.8);
  ctx.quadraticCurveTo(size * 0.82, size * 0.9, size, size * 0.76);
  ctx.lineTo(size, size);
  ctx.fill();
  ctx.restore();
  ctx.strokeStyle = rgba(scene.frame, 0.55);
  ctx.lineWidth = 1;
  roundRect(ctx, 0.5, 0.5, size - 1, size - 1, size * 0.22);
  ctx.stroke();
  const cell = size * 0.36;
  const offset = (size - cell * 2) / 2;
  [[0, 0, 1], [0, 1, 3], [1, 0, 5], [1, 1, 2]].forEach(([r, c, color]) => paintTile(ctx, offset + c * cell, offset + r * cell + size * 0.04, cell, tileColors(theme, color), scene.material));
}

// 테두리와 위아래 빛이 있는 굵은 글자. 매 프레임 글자를 다시 그리지 않도록 한 번 그린 그림을 씁니다(가운데 맞춤).
let measurer = null;
function paintText(c, text, x, y, size, color, strokeColor) {
  c.font = `900 ${size}px ${FONT}`;
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.lineJoin = 'round';
  c.lineWidth = Math.max(4, size * 0.2);
  c.strokeStyle = strokeColor;
  c.strokeText(text, x, y);
  const g = c.createLinearGradient(0, y - size / 2, 0, y + size / 2);
  g.addColorStop(0, '#ffffff');
  g.addColorStop(0.5, color);
  g.addColorStop(1, shade(color, -0.12));
  c.fillStyle = g;
  c.fillText(text, x, y);
}
// 알림 글자(+점수·콤보 ×N)는 거의 매번 새 글자라 오래 둘 필요가 없으므로, 최근 것 몇 개만 남깁니다.
const TEXT_KEEP = 6;
const textIds = [];
function rememberText(id) {
  textIds.push(id);
  for (let i = 0; textIds.length > TEXT_KEEP && i < textIds.length;) {
    const entry = sprites.get(textIds[i]);
    if (entry && entry.used >= frameNo) { i += 1; continue; } // 이번 프레임에 그리는 글자는 남깁니다.
    dropSprite(textIds[i]);
    textIds.splice(i, 1);
  }
}
function drawText(ctx, text, x, y, size, color, strokeColor = 'rgba(20,10,40,0.82)') {
  const image = sprite(`text:${size}:${color}:${strokeColor}:${text}`, 0, 0, frameRes, null, null, () => {
    measurer ||= document.createElement('canvas').getContext('2d');
    measurer.font = `900 ${size}px ${FONT}`;
    const stroke = Math.max(4, size * 0.2);
    const w = Math.ceil(measurer.measureText(text).width + stroke + 8);
    const h = Math.ceil(size * 1.5 + stroke + 4);
    return { w, h, paint: c => paintText(c, text, w / 2, h / 2, size, color, strokeColor) };
  });
  if (lastId) rememberText(lastId);
  const w = image.width / frameRes;
  const h = image.height / frameRes;
  ctx.drawImage(image, x - w / 2, y - h / 2, w, h);
}

// ---------- 화면 ----------
// 놓을 자리 미리보기(지워질 줄)는 판·조각·자리가 바뀔 때만 다시 계산합니다.
const previewMemo = { grid: null, piece: null, row: 0, col: 0, result: null };
function previewFor(grid, piece, row, col) {
  const m = previewMemo;
  if (m.grid !== grid || m.piece !== piece || m.row !== row || m.col !== col) {
    m.grid = grid; m.piece = piece; m.row = row; m.col = col;
    m.result = applyPlacement(grid, piece, row, col);
  }
  return m.result;
}
const popAt = new Array(SIZE * SIZE).fill(null);
const NONE = Object.freeze([]);
const GHOST = Object.freeze({ alpha: 0.42 });
const BLOCKED = Object.freeze({ alpha: 0.88 });
const trayOptions = { alpha: 1, gray: 0 };
const tileOptions = { alpha: 1, scale: 1, sx: 1, sy: 1, flash: 0, gray: 0, rot: 0 };

export function draw(ctx, game, fx, { theme, drag, reducedMotion = false }) {
  const lay = layout(view.H);
  const H = view.H;
  const res = pxOf(ctx);
  frameNo += 1;
  if (res !== frameRes || theme.id !== hotTheme) { hot.clear(); frameRes = res; tileRes = res * 1.25; hotTheme = theme.id; }
  const t = fx.t;
  // 콤보 빛: 콤보가 길수록 진하고, 곧 끊길수록 옅어집니다.
  const combo = comboStyle(game.streak);
  const cfx = comboFx(game.phase === 'playing' ? combo.level : 0);
  const target = game.phase === 'playing' && combo.level > 0 ? (0.35 + combo.level * 0.16) * (1 - Math.min(2, game.dry) * 0.28) : 0;
  fx.glow += (target - fx.glow) * 0.08;
  const glowK = clamp01(fx.glow / 0.8);
  const allAge = t - fx.allClearAt;

  ctx.clearRect(0, 0, W, H);
  drawScene(ctx, theme, H, res, reducedMotion, game, fx, { aurora: cfx.aurora ? glowK : 0 });

  ctx.save();
  if (fx.shake > 0 && !reducedMotion) ctx.translate((Math.random() - 0.5) * fx.shake * 14, (Math.random() - 0.5) * fx.shake * 14);

  // 판은 조각이 놓일 때 살짝 내려앉았다가 돌아옵니다.
  const bumpK = (t - fx.bumpAt) / 0.22;
  const dip = reducedMotion || bumpK >= 1 || bumpK < 0 ? 0 : Math.sin(bumpK * Math.PI) * (1 - bumpK) * 3.2;
  ctx.save();
  ctx.translate(0, dip);

  const allGlow = pulse(allAge, 0.1, 1.6);
  const glowAlpha = Math.min(1, fx.glow * (reducedMotion ? 1 : 0.8 + 0.2 * Math.sin(t * 4)) + fx.flare + allGlow);
  if (glowAlpha > 0.02) {
    ctx.globalAlpha = glowAlpha;
    const span = BOARD + FRAME * 2 + 60;
    const color = allGlow > 0.05 ? '#ffd54a' : combo.level > 0 ? combo.color : theme.accent;
    ctx.drawImage(boardGlowSprite(color, Math.max(1, res / 2)), lay.boardX - FRAME - 30, lay.boardY - FRAME - 30, span, span);
    ctx.globalAlpha = 1;
  }
  const boardSpan = BOARD + FRAME * 2 + 52;
  ctx.drawImage(boardSprite(theme, res), lay.boardX - FRAME - 26, lay.boardY - FRAME - 26, boardSpan, boardSpan);

  // 놓을 자리 미리보기(지워질 줄 표시 포함)
  const held = drag ? game.tray[drag.slot] : null;
  const preview = held && drag.valid ? previewFor(game.grid, held, drag.row, drag.col) : null;
  const clearingRows = preview ? preview.rows : NONE;
  const clearingCols = preview ? preview.cols : NONE;
  const shimmer = reducedMotion ? 0.5 : 0.5 + 0.5 * Math.sin(t * 9);
  if (preview && preview.lines) {
    ctx.fillStyle = theme.accent;
    ctx.globalAlpha = 0.12 + shimmer * 0.1;
    for (const r of clearingRows) { roundRect(ctx, lay.boardX - 3, lay.boardY + r * CELL - 1, BOARD + 6, CELL + 2, 11); ctx.fill(); }
    for (const c of clearingCols) { roundRect(ctx, lay.boardX + c * CELL - 1, lay.boardY - 3, CELL + 2, BOARD + 6, 11); ctx.fill(); }
    ctx.globalAlpha = 1;
  }

  // 놓인 타일
  for (const pop of fx.pops) popAt[pop.row * SIZE + pop.col] = pop;
  const overAge = fx.overAt === null ? -1 : t - fx.overAt;
  const options = tileOptions;
  for (let r = 0; r < SIZE; r += 1) {
    for (let c = 0; c < SIZE; c += 1) {
      const color = game.grid[r][c];
      if (!color) continue;
      options.sx = 1; options.sy = 1; options.flash = 0; options.gray = 0;
      const pop = popAt[r * SIZE + c];
      if (pop && !reducedMotion) {
        const k = (t - pop.t0 - pop.delay) / 0.42;
        if (k >= 0) {
          const s = squash(k);
          options.sx = s.sx;
          options.sy = s.sy;
          options.flash = 0.55 * (1 - clamp01(k * 3));
        }
      }
      if (clearingRows.includes(r) || clearingCols.includes(c)) options.flash = 0.2 + 0.2 * shimmer;
      if (overAge >= 0) options.gray = reducedMotion ? clamp01(overAge / 0.4) : clamp01((overAge - 0.15 - cascadeDelay(r, c)) / 0.22);
      drawTile(ctx, lay.boardX + c * CELL, lay.boardY + r * CELL, CELL, color, theme, options);
    }
  }
  for (const pop of fx.pops) popAt[pop.row * SIZE + pop.col] = null;

  // 놓일 자리 그림자 조각과 테두리
  if (held && drag.valid) {
    drawPiece(ctx, held, lay.boardX + drag.col * CELL, lay.boardY + drag.row * CELL, CELL, theme, GHOST);
    ctx.strokeStyle = '#ffffff';
    ctx.globalAlpha = 0.45 + 0.25 * shimmer;
    ctx.lineWidth = 2;
    for (const [r, c] of held.cells) {
      roundRect(ctx, lay.boardX + (drag.col + c) * CELL + 3, lay.boardY + (drag.row + r) * CELL + 3, CELL - 6, CELL - 6, 9);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }

  // 줄 지우기: 놓은 자리에서 양쪽으로 빛줄기가 지나가고, 빛이 닿은 타일부터 터집니다.
  for (const item of fx.clearing) {
    const k = (t - item.t0 - item.delay) / CLEAR_TIME;
    if (k > 1) continue;
    if (k < 0) { drawTile(ctx, item.x, item.y, CELL, item.color, theme); continue; }
    if (reducedMotion) { drawTile(ctx, item.x, item.y, CELL, item.color, theme, { alpha: 1 - k, flash: 0.35 * (1 - k) }); continue; }
    const grow = k < 0.28 ? 1 + 0.2 * easeOutCubic(k / 0.28) : 1.2 * (1 - easeInOutSine((k - 0.28) / 0.72));
    drawTile(ctx, item.x, item.y, CELL, item.color, theme, { scale: grow, alpha: k < 0.5 ? 1 : 1 - (k - 0.5) * 2, flash: k < 0.28 ? 0.9 : 0.9 * (1 - k), rot: k > 0.28 ? (k - 0.28) * item.spin : 0 });
  }
  if (fx.beams.length) {
    ctx.globalCompositeOperation = 'lighter';
    const glow = hotGlow('#ffffff');
    for (const beam of fx.beams) {
      const age = t - beam.t0;
      const reach = (age / BEAM_STEP + 0.5) * CELL;
      const fade = 1 - clamp01((age - 0.22) / 0.4);
      const strength = reducedMotion ? 0.35 : 1;
      const ox = lay.boardX + (beam.origin.col + 0.5) * CELL;
      const oy = lay.boardY + (beam.origin.row + 0.5) * CELL;
      for (const r of beam.rows) {
        const y = lay.boardY + (r + 0.5) * CELL;
        const left = Math.max(lay.boardX, ox - reach);
        const right = Math.min(lay.boardX + BOARD, ox + reach);
        ctx.globalAlpha = 0.32 * fade * strength;
        ctx.fillStyle = beam.color;
        roundRect(ctx, left, y - CELL * 0.42, right - left, CELL * 0.84, 12);
        ctx.fill();
        ctx.globalAlpha = 0.75 * fade * strength;
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(left, y - 1.5, right - left, 3);
        if (!reducedMotion) {
          ctx.globalAlpha = fade;
          if (ox - reach > lay.boardX - CELL) ctx.drawImage(glow, left - CELL, y - CELL, CELL * 2, CELL * 2);
          if (ox + reach < lay.boardX + BOARD + CELL) ctx.drawImage(glow, right - CELL, y - CELL, CELL * 2, CELL * 2);
        }
      }
      for (const c of beam.cols) {
        const x = lay.boardX + (c + 0.5) * CELL;
        const top = Math.max(lay.boardY, oy - reach);
        const bottom = Math.min(lay.boardY + BOARD, oy + reach);
        ctx.globalAlpha = 0.32 * fade * strength;
        ctx.fillStyle = beam.color;
        roundRect(ctx, x - CELL * 0.42, top, CELL * 0.84, bottom - top, 12);
        ctx.fill();
        ctx.globalAlpha = 0.75 * fade * strength;
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(x - 1.5, top, 3, bottom - top);
        if (!reducedMotion) {
          ctx.globalAlpha = fade;
          if (oy - reach > lay.boardY - CELL) ctx.drawImage(glow, x - CELL, top - CELL, CELL * 2, CELL * 2);
          if (oy + reach < lay.boardY + BOARD + CELL) ctx.drawImage(glow, x - CELL, bottom - CELL, CELL * 2, CELL * 2);
        }
      }
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }

  // 판 유리에 비치는 빛 띠: 줄을 지우면 판 위를 비스듬히 한 번 지나갑니다.
  const sheenAge = t - fx.sheenAt;
  if (!reducedMotion && Q.extras && sheenAge >= 0 && sheenAge < 0.7) {
    const k = easeInOutSine(sheenAge / 0.7);
    ctx.save();
    roundRect(ctx, lay.boardX - 4, lay.boardY - 4, BOARD + 8, BOARD + 8, 15);
    ctx.clip();
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = 0.22 * Math.sin(k * Math.PI);
    ctx.translate(lay.boardX + lerp(-140, BOARD + 140, k), lay.boardY + BOARD / 2);
    ctx.rotate(0.5);
    ctx.drawImage(sheenSprite(res), -60, -BOARD, 120, BOARD * 2);
    ctx.restore();
  }

  // 모두 비웠을 때: 판 위로 빛살이 돌며 퍼집니다.
  if (allAge >= 0 && allAge < 1.8) {
    const env = Math.min(1, allAge / 0.2) * (1 - clamp01((allAge - 1.1) / 0.7));
    const cx = lay.boardX + BOARD / 2;
    const cy = lay.boardY + BOARD / 2;
    const size = BOARD * 1.6 * (reducedMotion ? 1 : 0.8 + 0.2 * easeOutCubic(allAge / 0.6));
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = env * (reducedMotion ? 0.18 : 0.45);
    ctx.translate(cx, cy);
    if (!reducedMotion) ctx.rotate(allAge * 0.6);
    ctx.drawImage(raysSprite(res), -size / 2, -size / 2, size, size);
    ctx.restore();
  }

  // 놓을 때·모두 비울 때 퍼지는 고리
  for (const ring of fx.rings) {
    const k = (t - ring.t0) / ring.life;
    ctx.globalAlpha = 0.7 * (1 - k);
    ctx.strokeStyle = ring.color;
    ctx.lineWidth = Math.max(0.5, ring.width * (1 - k));
    ctx.beginPath();
    ctx.arc(ring.x, ring.y, lerp(ring.r0, ring.r1, easeOutCubic(k)), 0, TAU);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;

  // 콤보 단계 2부터: 판 둘레를 따라 반짝이가 돕니다.
  if (cfx.sparks && glowK > 0.05) {
    const star = hotStar();
    const glow = hotGlow(combo.color);
    const px = lay.boardX - FRAME + 3;
    const py = lay.boardY - FRAME + 3;
    const pw = BOARD + FRAME * 2 - 6;
    const sparks = Q.extras ? cfx.sparks : Math.ceil(cfx.sparks / 2);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (let i = 0; i < sparks; i += 1) {
      const u = (reducedMotion ? 0 : t * 0.06) + i / sparks + (i % 2 ? 0.013 : 0);
      const p = perimeterPoint(u, px, py, pw, pw);
      const tw = reducedMotion ? 0.7 : twinkle(t, i * 1.9, 5);
      const s = 7 + tw * 6;
      ctx.globalAlpha = glowK * (0.35 + 0.65 * tw);
      ctx.drawImage(glow, p.x - s, p.y - s, s * 2, s * 2);
      ctx.globalAlpha = glowK * tw;
      ctx.drawImage(star, p.x - s * 0.55, p.y - s * 0.55, s * 1.1, s * 1.1);
    }
    ctx.restore();
  }

  // 게임 오버: 잿빛 물결 뒤에 판이 어두워지고 안내 글자가 내려옵니다.
  if (overAge >= 0) {
    const dim = clamp01((overAge - 0.5) / 0.4);
    const covered = fx.coverAt === null ? 1 : 1 - clamp01((t - fx.coverAt) / 0.25); // 결과 카드가 뜨면 안내 글자는 물러납니다.
    if (dim > 0) {
      ctx.fillStyle = `rgba(10,6,24,${0.32 * dim})`;
      roundRect(ctx, lay.boardX - 4, lay.boardY - 4, BOARD + 8, BOARD + 8, 15);
      ctx.fill();
      const drop = reducedMotion ? 1 : easeOutBack(clamp01((overAge - 0.55) / 0.4), 2);
      ctx.save();
      ctx.globalAlpha = dim * covered;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.translate(lay.boardX + BOARD / 2, lay.boardY + BOARD / 2 - (1 - drop) * 30);
      drawText(ctx, '놓을 곳이 없어요', 0, 0, 30, '#e9e2ff');
      ctx.restore();
    }
  }
  ctx.restore(); // 판 내려앉기 끝

  // 트레이
  ctx.drawImage(traySprite(theme, res), 0, lay.trayY - 6, W, TRAY_H + 12);
  const dealAge = t - fx.dealAt;
  if (!reducedMotion && dealAge >= 0 && dealAge < 0.7) {
    // 새 조각이 나올 때 칸 바닥이 차례로 밝아집니다.
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (let slot = 0; slot < 3; slot += 1) {
      const k = pulse(dealAge - slot * 0.09, 0.08, 0.45);
      if (k <= 0) continue;
      const center = slotCenter(lay, slot);
      ctx.globalAlpha = k * 0.35;
      ctx.drawImage(hotLight(theme.accent), center.x - 60, center.y - 50, 120, 100);
    }
    ctx.restore();
  }
  if (drag?.mode === 'key') {
    ctx.strokeStyle = rgba(theme.accent, 0.55 + 0.3 * shimmer);
    ctx.lineWidth = 2;
    roundRect(ctx, drag.slot * SLOT_W + 10, lay.trayY + 4, SLOT_W - 20, TRAY_H - 8, 18);
    ctx.stroke();
  }
  game.tray.forEach((piece, slot) => {
    if (!piece) return;
    const cell = trayCell(piece);
    const center = slotCenter(lay, slot);
    let x = center.x - (piece.w * cell) / 2;
    let y = center.y - (piece.h * cell) / 2;
    let size = cell;
    let scale = 1;
    const options = trayOptions;
    options.alpha = 1;
    options.gray = 0;
    const wait = t - fx.dealAt - slot * 0.09;
    const k = reducedMotion ? 1 : clamp01(wait / 0.45);
    if (k < 1) {
      scale = 0.3 + 0.7 * easeOutBack(k, 2.4);
      options.alpha = clamp01(k * 4);
      y += (1 - easeOutCubic(k)) * 26;
    } else if (!reducedMotion && !drag) {
      y += Math.sin(t * 2.1 + slot * 1.7) * 1.4; // 기다리는 조각은 숨 쉬듯 살짝 오르내립니다.
    }
    const back = fx.returns.find(item => item.slot === slot && item.uid === piece.uid);
    if (back && !reducedMotion) {
      // 날아서 돌아온 뒤 제자리에서 한 번 통 튑니다.
      const kb = clamp01((t - back.t0) / 0.42);
      const e = easeOutCubic(kb / 0.7);
      x = lerp(back.x, x, e);
      y = lerp(back.y, y, e);
      size = lerp(CELL, cell, e);
      scale *= 1 + 0.14 * Math.sin(Math.PI * clamp01((kb - 0.62) / 0.38));
    }
    if (drag && drag.slot === slot) options.alpha = 0.16;
    if (overAge >= 0) options.gray = clamp01((overAge - 0.3) / 0.4);
    drawPiece(ctx, piece, x, y, size, theme, options, scale);
  });

  // 들고 있는 조각: 트레이에서 손가락 위쪽으로 떠올라 원래 크기가 됩니다.
  if (held) {
    let origin;
    let cell = CELL;
    let scale = 1;
    if (drag.mode === 'key') origin = { x: lay.boardX + drag.col * CELL, y: lay.boardY + drag.row * CELL };
    else {
      origin = dragOrigin(held, drag.x, drag.y);
      scale = 1.04;
      const k = reducedMotion ? 1 : clamp01((t - (drag.t0 ?? -10)) / 0.14);
      if (k < 1) {
        const e = easeOutCubic(k);
        const from = slotCenter(lay, drag.slot);
        const tc = trayCell(held);
        origin = { x: lerp(from.x - (held.w * tc) / 2, origin.x, e), y: lerp(from.y - (held.h * tc) / 2, origin.y, e) };
        cell = lerp(tc, CELL, e);
      }
    }
    if (drag.mode !== 'key') {
      // 들어 올린 조각 아래의 그림자와 은은한 빛
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = 0.22;
      const gx = origin.x + (held.w * cell) / 2;
      const gy = origin.y + (held.h * cell) / 2;
      const gr = Math.max(held.w, held.h) * cell;
      ctx.drawImage(hotLight(theme.accent), gx - gr, gy - gr, gr * 2, gr * 2);
      ctx.restore();
      ctx.fillStyle = 'rgba(0,0,0,0.26)';
      for (const [r, c] of held.cells) {
        roundRect(ctx, origin.x + c * cell + 6, origin.y + r * cell + 14, cell - 4, cell - 4, 9);
        ctx.fill();
      }
    }
    drawPiece(ctx, held, origin.x, origin.y, cell, theme, drag.valid ? NO_OPTIONS : BLOCKED, scale);
    if (drag.mode === 'key') {
      ctx.strokeStyle = drag.valid ? theme.accent : '#ff6b7a';
      ctx.globalAlpha = drag.valid ? 0.6 + 0.35 * shimmer : 0.85;
      ctx.lineWidth = 2.5;
      for (const [r, c] of held.cells) {
        roundRect(ctx, origin.x + c * CELL + 1.5, origin.y + r * CELL + 1.5, CELL - 3, CELL - 3, 10);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
    }
  }

  // 꽃잎·별 불꽃 입자
  const star = hotStar();
  for (const p of fx.particles) {
    const fade = Math.min(1, p.life / (p.max * 0.4));
    if (p.kind === 'spark') {
      const size = p.size * 3.2;
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = fade * 0.8;
      ctx.drawImage(hotGlow(p.color), p.x - size, p.y - size, size * 2, size * 2);
      ctx.globalAlpha = fade;
      ctx.drawImage(star, p.x - size * 0.45, p.y - size * 0.45, size * 0.9, size * 0.9);
      ctx.globalCompositeOperation = 'source-over';
      continue;
    }
    const size = p.size * 2.2;
    ctx.save();
    ctx.globalAlpha = fade;
    ctx.translate(p.x, p.y);
    ctx.rotate(p.rot);
    ctx.drawImage(hotPetal(p.color), -size / 2, -size / 2, size, size);
    ctx.restore();
  }
  ctx.globalAlpha = 1;

  // 긴 콤보: 화면 가장자리가 콤보 색으로 은은하게 빛납니다.
  if (cfx.vignette && glowK > 0.05 && Q.extras) {
    ctx.globalAlpha = cfx.vignette * glowK * (reducedMotion ? 0.8 : 0.75 + 0.25 * Math.sin(t * 3));
    ctx.drawImage(vignetteSprite(combo.color, H), 0, 0, W, H);
    ctx.globalAlpha = 1;
  }

  // 점수 글자
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (const text of fx.texts) {
    const k = (t - text.t0) / text.life;
    const scale = reducedMotion ? 1 : 0.6 + 0.4 * easeOutBack(clamp01(k * 6), 3);
    ctx.save();
    ctx.globalAlpha = Math.min(1, (1 - k) * 2.2);
    ctx.translate(text.x, text.y - easeOutCubic(k) * text.rise);
    ctx.scale(scale, scale);
    drawText(ctx, text.text, 0, 0, text.size, text.color);
    ctx.restore();
  }

  // 콤보·칭찬 알림. 게임 오버 안내가 나오기 전에 먼저 사라집니다.
  const overFade = overAge >= 0 ? clamp01((overAge - 0.25) / 0.25) : 0;
  for (const item of fx.callouts) {
    const age = t - item.t0;
    const k = age / item.life;
    const appear = reducedMotion ? 1 : easeOutBack(clamp01(age / 0.3), 2.6);
    const out = Math.max(overFade, clamp01((k - 0.72) / 0.28));
    const alpha = (1 - out) * clamp01(age / 0.06);
    ctx.save();
    ctx.translate(item.x, item.y - (reducedMotion ? 0 : out * 24));
    // 콤보 단계 2부터 글자 뒤로 빛살이 돕니다.
    if (comboFx(item.level).rays) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = alpha * 0.4;
      if (!reducedMotion) ctx.rotate(age * 0.9);
      const rs = item.size * 4.2 * Math.max(0.01, appear);
      ctx.drawImage(raysSprite(res), -rs / 2, -rs / 2, rs, rs);
      ctx.restore();
    }
    ctx.scale(Math.max(0.01, appear), Math.max(0.01, appear));
    const back = item.size * 3;
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = alpha * 0.32;
    ctx.drawImage(hotGlow(item.color), -back, -item.size * 1.2, back * 2, item.size * (item.sub ? 3.4 : 2.4));
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = alpha;
    drawText(ctx, item.text, 0, 0, item.size, item.color);
    if (item.sub) drawText(ctx, item.sub, 0, item.size * 0.92, Math.round(item.size * 0.5), '#ffffff');
    ctx.restore();
  }
  ctx.restore();

  // 모두 비움: 화면이 한 번 하얗게 밝아집니다(움직임 줄이기에서는 아주 약하게).
  const flash = pulse(t - fx.flashAt, 0.05, 0.55);
  if (flash > 0) {
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = flash * (reducedMotion ? 0.12 : 0.45);
    ctx.fillStyle = '#fff6e0';
    ctx.fillRect(0, 0, W, H);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }
}

// 화면 위의 좌표(논리 단위)로 칸의 중심을 구합니다. 효과 위치 계산용입니다.
export const cellCenter = (row, col) => {
  const lay = layout(view.H);
  return { x: lay.boardX + (col + 0.5) * CELL, y: lay.boardY + (row + 0.5) * CELL };
};
