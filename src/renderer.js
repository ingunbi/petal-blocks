import { SIZE } from './shapes.js';
import { applyPlacement } from './engine.js';
import { BOARD, CELL, SLOT_W, TRAY_H, W, dragOrigin, layout, slotCenter, trayCell } from './layout.js';
import { grayColors, mix, shade, tileColors } from './themes.js';
import { mulberry32 } from './rng.js';
import {
  cascadeDelay, clamp01, comboStyle, createAmbient, easeInOutSine, easeOutBack, easeOutCubic, lerp, sceneFor, squash, stepAmbient, twinkle
} from './motion.js';

export const view = { H: 640 };
const FONT = '"Pretendard", "Apple SD Gothic Neo", "Malgun Gothic", system-ui, sans-serif';
const FRAME = 10; // 판 테두리 두께
const CLEAR_TIME = 0.36; // 지워지는 타일 하나가 터지는 시간
const BEAM_STEP = 0.034; // 줄 지우기 빛줄기가 한 칸 지나가는 시간(motion.sweepDelay와 같음)

const rgba = (hex, a) => {
  const v = Number.parseInt(hex.slice(1), 16);
  return `rgba(${(v >> 16) & 255},${(v >> 8) & 255},${v & 255},${a})`;
};

// ---------- 효과 상태 ----------
export function createFx() {
  return {
    t: 0, particles: [], texts: [], callouts: [], pops: [], clearing: [], beams: [], rings: [], pending: [], returns: [],
    shake: 0, bumpAt: -10, flare: 0, glow: 0, dealAt: -10, overAt: null, coverAt: null, allClearAt: -10
  };
}

export function updateFx(fx, dt) {
  fx.t += dt;
  // 줄 지우기 물결이 닿은 칸에서 꽃잎을 뿌립니다.
  if (fx.pending.length) {
    const due = fx.pending.filter(item => item.at <= fx.t);
    if (due.length) {
      fx.pending = fx.pending.filter(item => item.at > fx.t);
      for (const item of due) burstPetals(fx, item.x, item.y, item.color, item.count, item.options);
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
  fx.particles = fx.particles.filter(p => p.life > 0);
  fx.texts = fx.texts.filter(text => fx.t - text.t0 < text.life);
  fx.callouts = fx.callouts.filter(item => fx.t - item.t0 < item.life);
  fx.pops = fx.pops.filter(pop => fx.t - pop.t0 - pop.delay < 0.5);
  fx.clearing = fx.clearing.filter(item => fx.t - item.t0 - item.delay < CLEAR_TIME);
  fx.beams = fx.beams.filter(beam => fx.t - beam.t0 < 0.62);
  fx.rings = fx.rings.filter(ring => fx.t - ring.t0 < ring.life);
  fx.returns = fx.returns.filter(item => fx.t - item.t0 < 0.45);
  fx.shake = Math.max(0, fx.shake - dt);
  fx.flare = Math.max(0, fx.flare - dt * 1.6);
}

export function burstPetals(fx, x, y, color, count, { speed = 150, up = 90, gravity = 260, size = 5, life = 0.7, drag = 0.6, flutter = 0, spread = 0 } = {}) {
  for (let i = 0; i < count; i += 1) {
    const angle = Math.random() * Math.PI * 2;
    const v = speed * (0.4 + Math.random() * 0.8);
    fx.particles.push({
      x: x + (Math.random() - 0.5) * spread, y, vx: Math.cos(angle) * v, vy: Math.sin(angle) * v - up, gravity, drag, flutter: flutter * (0.5 + Math.random()),
      phase: Math.random() * 6.28, rot: Math.random() * 6.28, vr: (Math.random() - 0.5) * 12,
      size: size * (0.7 + Math.random() * 0.6), life: life * (0.7 + Math.random() * 0.6), max: life, color
    });
  }
}

export function floatText(fx, text, x, y, { color = '#ffffff', size = 22, life = 0.9, rise = 44 } = {}) {
  fx.texts.push({ text, x, y, color, size, life, rise, t0: fx.t });
}

// 크게 튀어 오르는 알림 글자(콤보, 칭찬, 모두 비움). replace가 참이면 이전 알림을 지웁니다.
export function showCallout(fx, text, { sub = '', x = W / 2, y = 300, color = '#ffd54a', size = 32, life = 1.25, replace = true } = {}) {
  if (replace) fx.callouts = [];
  fx.callouts.push({ text, sub, x, y, color, size, life, t0: fx.t });
}

export function addRing(fx, x, y, { color = '#ffffff', r0 = 20, r1 = 70, life = 0.4, width = 4 } = {}) {
  fx.rings.push({ x, y, color, r0, r1, life, width, t0: fx.t });
}

// 화면 위쪽에서 꽃잎이 흩날려 내려옵니다(새 기록·모두 비움 축하).
export function celebrate(fx, colors, count = 46) {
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

// ---------- 미리 그려 두는 그림(오프스크린 캔버스) ----------
// 같은 그림을 매 프레임 다시 그리지 않도록 한 번 그려서 재사용합니다. group이 같은 그림은 가장 최근 것 하나만 남깁니다.
const sprites = new Map();
const groups = new Map();
function sprite(key, w, h, res, paint, group = null) {
  const id = `${key}@${res}`;
  const found = sprites.get(id);
  if (found) return found;
  if (group) {
    const old = groups.get(group);
    if (old && old !== id) sprites.delete(old);
    groups.set(group, id);
  }
  if (sprites.size > 180) { sprites.clear(); groups.clear(); }
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.ceil(w * res));
  canvas.height = Math.max(1, Math.ceil(h * res));
  const c = canvas.getContext('2d');
  c.scale(canvas.width / w, canvas.height / h);
  paint(c);
  sprites.set(id, canvas);
  return canvas;
}

// 타일 한 칸(벡터). 젤리처럼 위가 밝고, 아래쪽에 두께가 있고, 가운데에 꽃 무늬가 있습니다.
function paintTile(c, x, y, size, colors) {
  const pad = size * 0.06;
  const s = size - pad * 2;
  const left = x + pad;
  const top = y + pad;
  const r = s * 0.24;
  const lip = s * 0.1;
  c.fillStyle = 'rgba(0,0,0,0.24)';
  roundRect(c, left + s * 0.02, top + s * 0.06, s * 0.96, s * 0.96, r);
  c.fill();
  c.fillStyle = colors.deep;
  roundRect(c, left, top, s, s, r);
  c.fill();
  const face = c.createLinearGradient(0, top, 0, top + s - lip);
  face.addColorStop(0, colors.hi);
  face.addColorStop(0.55, colors.base);
  face.addColorStop(1, colors.lo);
  c.fillStyle = face;
  roundRect(c, left, top, s, s - lip, r);
  c.fill();
  c.strokeStyle = 'rgba(255,255,255,0.3)';
  c.lineWidth = Math.max(0.6, s * 0.035);
  roundRect(c, left + s * 0.035, top + s * 0.035, s * 0.93, s - lip - s * 0.07, r * 0.85);
  c.stroke();
  const gloss = c.createLinearGradient(0, top, 0, top + s * 0.4);
  gloss.addColorStop(0, 'rgba(255,255,255,0.55)');
  gloss.addColorStop(1, 'rgba(255,255,255,0)');
  c.fillStyle = gloss;
  roundRect(c, left + s * 0.1, top + s * 0.06, s * 0.8, s * 0.32, s * 0.14);
  c.fill();
  const cx = left + s / 2;
  const cy = top + (s - lip) / 2 + s * 0.03;
  c.fillStyle = 'rgba(255,255,255,0.42)';
  for (let i = 0; i < 5; i += 1) {
    const a = (i / 5) * Math.PI * 2 - Math.PI / 2;
    c.beginPath();
    c.ellipse(cx + Math.cos(a) * s * 0.135, cy + Math.sin(a) * s * 0.135, s * 0.115, s * 0.075, a, 0, Math.PI * 2);
    c.fill();
  }
  const heart = c.createRadialGradient(cx - s * 0.02, cy - s * 0.02, 0, cx, cy, s * 0.08);
  heart.addColorStop(0, '#ffffff');
  heart.addColorStop(1, 'rgba(255,240,190,0.9)');
  c.fillStyle = heart;
  c.beginPath();
  c.arc(cx, cy, s * 0.07, 0, Math.PI * 2);
  c.fill();
  c.fillStyle = 'rgba(255,255,255,0.85)';
  c.beginPath();
  c.arc(left + s * 0.19, top + s * 0.2, s * 0.042, 0, Math.PI * 2);
  c.fill();
}

const tileSprite = (theme, color, gray, res) =>
  sprite(`tile:${theme.id}:${color}:${gray ? 'g' : 'c'}`, CELL, CELL, res, c => paintTile(c, 0, 0, CELL, gray ? grayColors(theme, color) : tileColors(theme, color)));

// 타일 모양의 흰 실루엣(번쩍임용)
const flashSprite = res => sprite('flash', CELL, CELL, res, c => {
  const pad = CELL * 0.06;
  const s = CELL - pad * 2;
  c.fillStyle = '#ffffff';
  roundRect(c, pad, pad, s, s, s * 0.24);
  c.fill();
});

// 부드러운 빛 방울(가운데가 밝고 가장자리가 투명)
const glowSprite = (color, res) => sprite(`glow:${color}`, 32, 32, res, c => {
  const g = c.createRadialGradient(16, 16, 0, 16, 16, 16);
  g.addColorStop(0, rgba(color, 1));
  g.addColorStop(0.35, rgba(color, 0.45));
  g.addColorStop(1, rgba(color, 0));
  c.fillStyle = g;
  c.fillRect(0, 0, 32, 32);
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
  c.arc(10, 10, 8.5, 0, Math.PI * 2);
  c.fill();
  c.stroke();
  c.fillStyle = 'rgba(255,255,255,0.75)';
  c.beginPath();
  c.ellipse(7, 6.5, 2.4, 1.5, -0.6, 0, Math.PI * 2);
  c.fill();
});

// 판(테두리·우물·빈칸)
function boardSprite(theme, res) {
  const M = 26;
  const span = BOARD + FRAME * 2 + M * 2;
  return sprite(`board:${theme.id}`, span, span, res, c => {
    const o = M;
    const size = BOARD + FRAME * 2;
    c.save();
    c.shadowColor = 'rgba(0,0,0,0.42)';
    c.shadowBlur = 20 * res;
    c.shadowOffsetY = 9 * res;
    c.fillStyle = shade(theme.panel, -0.1);
    roundRect(c, o, o, size, size, 22);
    c.fill();
    c.restore();
    const frame = c.createLinearGradient(0, o, 0, o + size);
    frame.addColorStop(0, mix(theme.panel, theme.accent, 0.2));
    frame.addColorStop(0.18, mix(theme.panel, '#ffffff', 0.06));
    frame.addColorStop(1, shade(theme.panel, -0.32));
    c.fillStyle = frame;
    roundRect(c, o, o, size, size, 22);
    c.fill();
    const rim = c.createLinearGradient(0, o, 0, o + size);
    rim.addColorStop(0, rgba(theme.accent, 0.6));
    rim.addColorStop(0.35, 'rgba(255,255,255,0.1)');
    rim.addColorStop(1, 'rgba(255,255,255,0.03)');
    c.strokeStyle = rim;
    c.lineWidth = 1.5;
    roundRect(c, o + 0.75, o + 0.75, size - 1.5, size - 1.5, 21);
    c.stroke();
    const wx = o + FRAME - 4;
    const ws = BOARD + 8;
    const well = c.createLinearGradient(0, wx, 0, wx + ws);
    well.addColorStop(0, shade(theme.panel, -0.42));
    well.addColorStop(1, shade(theme.panel, -0.2));
    c.fillStyle = well;
    roundRect(c, wx, wx, ws, ws, 15);
    c.fill();
    c.save();
    roundRect(c, wx, wx, ws, ws, 15);
    c.clip();
    const inner = c.createLinearGradient(0, wx, 0, wx + 16);
    inner.addColorStop(0, 'rgba(0,0,0,0.38)');
    inner.addColorStop(1, 'rgba(0,0,0,0)');
    c.fillStyle = inner;
    c.fillRect(wx, wx, ws, 16);
    c.restore();
    c.strokeStyle = 'rgba(255,255,255,0.07)';
    c.lineWidth = 1;
    roundRect(c, wx + 0.5, wx + 0.5, ws - 1, ws - 1, 15);
    c.stroke();
    const cellTop = shade(theme.cell, -0.16);
    const cellBottom = shade(theme.cell, 0.07);
    for (let r = 0; r < SIZE; r += 1) {
      for (let col = 0; col < SIZE; col += 1) {
        const x = o + FRAME + col * CELL + 2;
        const y = o + FRAME + r * CELL + 2;
        const g = c.createLinearGradient(0, y, 0, y + CELL - 4);
        g.addColorStop(0, cellTop);
        g.addColorStop(1, cellBottom);
        c.fillStyle = g;
        roundRect(c, x, y, CELL - 4, CELL - 4, 8);
        c.fill();
        c.strokeStyle = 'rgba(0,0,0,0.22)';
        c.lineWidth = 1;
        c.beginPath();
        c.moveTo(x + 7, y + 0.8);
        c.lineTo(x + CELL - 11, y + 0.8);
        c.stroke();
        c.fillStyle = 'rgba(255,255,255,0.05)';
        const cx = x + (CELL - 4) / 2;
        const cy = y + (CELL - 4) / 2;
        for (let i = 0; i < 5; i += 1) {
          const a = (i / 5) * Math.PI * 2 - Math.PI / 2;
          c.beginPath();
          c.arc(cx + Math.cos(a) * 3.6, cy + Math.sin(a) * 3.6, 2.2, 0, Math.PI * 2);
          c.fill();
        }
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

function traySprite(theme, res) {
  const h = TRAY_H + 12;
  return sprite(`tray:${theme.id}`, W, h, res, c => {
    for (let slot = 0; slot < 3; slot += 1) {
      const x = slot * SLOT_W + 7;
      const w = SLOT_W - 14;
      const g = c.createLinearGradient(0, 6, 0, 6 + TRAY_H);
      g.addColorStop(0, 'rgba(0,0,0,0.3)');
      g.addColorStop(1, 'rgba(0,0,0,0.12)');
      c.fillStyle = g;
      roundRect(c, x, 6, w, TRAY_H, 20);
      c.fill();
      c.save();
      roundRect(c, x, 6, w, TRAY_H, 20);
      c.clip();
      const shadow = c.createLinearGradient(0, 6, 0, 18);
      shadow.addColorStop(0, 'rgba(0,0,0,0.28)');
      shadow.addColorStop(1, 'rgba(0,0,0,0)');
      c.fillStyle = shadow;
      c.fillRect(x, 6, w, 12);
      c.restore();
      c.strokeStyle = 'rgba(255,255,255,0.08)';
      c.lineWidth = 1;
      roundRect(c, x + 0.5, 6.5, w - 1, TRAY_H - 1, 19.5);
      c.stroke();
      c.fillStyle = rgba(theme.accent, 0.08);
      roundRect(c, x + w * 0.3, 6 + TRAY_H - 9, w * 0.4, 3, 1.5);
      c.fill();
    }
  }, 'tray');
}

// 모두 비웠을 때 판 뒤로 퍼지는 빛살
const raysSprite = res => sprite('rays', 200, 200, res, c => {
  const g = c.createRadialGradient(100, 100, 8, 100, 100, 100);
  g.addColorStop(0, 'rgba(255,255,255,0.9)');
  g.addColorStop(0.4, 'rgba(255,255,255,0.35)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  c.fillStyle = g;
  for (let i = 0; i < 14; i += 1) {
    const a = (i / 14) * Math.PI * 2;
    c.beginPath();
    c.moveTo(100, 100);
    c.arc(100, 100, 100, a - 0.09, a + 0.09);
    c.closePath();
    c.fill();
  }
});

// ---------- 꽃밭 배경 ----------
function paintHills(c, H, color, base, amp, seed) {
  const rand = mulberry32(seed);
  c.fillStyle = color;
  c.beginPath();
  c.moveTo(0, H);
  c.lineTo(0, base);
  let x = 0;
  while (x < W) {
    const step = 70 + rand() * 60;
    const peak = base - amp * (0.4 + rand() * 0.6);
    c.quadraticCurveTo(x + step / 2, peak, x + step, base - rand() * amp * 0.3);
    x += step;
  }
  c.lineTo(W, H);
  c.closePath();
  c.fill();
}

function sceneSprite(theme, H, res) {
  const scene = sceneFor(theme.id);
  return sprite(`scene:${theme.id}:${Math.round(H)}`, W, H, res, c => {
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
      for (let i = 0; i < 54; i += 1) {
        c.fillStyle = `rgba(255,255,255,${0.15 + rand() * 0.55})`;
        c.beginPath();
        c.arc(rand() * W, rand() * H * 0.8, 0.4 + rand() * 1.1, 0, Math.PI * 2);
        c.fill();
      }
      c.fillStyle = rgba('#fff3c4', 0.12);
      c.beginPath();
      c.arc(W * 0.5, H * 0.13, 44, 0, Math.PI * 2);
      c.fill();
      paintHills(c, H, rgba(shade(theme.bg[1], -0.35), 0.55), H * 0.86, 40, 3);
      paintHills(c, H, rgba(shade(theme.bg[1], -0.5), 0.7), H * 0.94, 26, 5);
    } else if (scene.decor === 'rays') {
      for (let i = 0; i < 5; i += 1) {
        const x = 30 + i * 72 + rand() * 20;
        const shaft = c.createLinearGradient(0, 0, 0, H * 0.85);
        shaft.addColorStop(0, 'rgba(200,245,255,0.13)');
        shaft.addColorStop(1, 'rgba(200,245,255,0)');
        c.fillStyle = shaft;
        c.beginPath();
        c.moveTo(x - 10, 0);
        c.lineTo(x + 14, 0);
        c.lineTo(x + 70, H * 0.85);
        c.lineTo(x + 10, H * 0.85);
        c.closePath();
        c.fill();
      }
      paintHills(c, H, rgba(shade(theme.bg[1], -0.3), 0.6), H * 0.9, 22, 7);
      c.strokeStyle = rgba(shade(theme.bg[1], -0.35), 0.8);
      c.lineCap = 'round';
      for (let i = 0; i < 6; i += 1) {
        const x = 14 + rand() * (W - 28);
        const height = 40 + rand() * 50;
        c.lineWidth = 3 + rand() * 2;
        c.beginPath();
        c.moveTo(x, H);
        c.bezierCurveTo(x - 10, H - height * 0.4, x + 12, H - height * 0.7, x - 2, H - height);
        c.stroke();
      }
    } else if (scene.decor === 'sun') {
      const sun = c.createRadialGradient(W / 2, H * 0.15, 0, W / 2, H * 0.15, 170);
      sun.addColorStop(0, 'rgba(255,243,196,0.55)');
      sun.addColorStop(0.3, rgba(theme.accent, 0.22));
      sun.addColorStop(1, rgba(theme.accent, 0));
      c.fillStyle = sun;
      c.fillRect(0, 0, W, H * 0.6);
      c.fillStyle = 'rgba(255,236,190,0.08)';
      for (let i = 0; i < 6; i += 1) {
        roundRect(c, rand() * W * 0.8 - 30, H * (0.08 + rand() * 0.3), 90 + rand() * 120, 7 + rand() * 6, 6);
        c.fill();
      }
      paintHills(c, H, rgba(shade(theme.bg[1], -0.2), 0.55), H * 0.84, 46, 11);
      paintHills(c, H, rgba(shade(theme.bg[1], -0.45), 0.75), H * 0.93, 30, 13);
    } else {
      for (let i = 0; i < 3; i += 1) {
        const x = 40 + i * 120 + rand() * 30;
        const beam = c.createLinearGradient(0, 0, 0, H * 0.8);
        beam.addColorStop(0, 'rgba(255,250,210,0.11)');
        beam.addColorStop(1, 'rgba(255,250,210,0)');
        c.fillStyle = beam;
        c.beginPath();
        c.moveTo(x - 24, 0);
        c.lineTo(x + 6, 0);
        c.lineTo(x + 60, H * 0.8);
        c.lineTo(x - 4, H * 0.8);
        c.closePath();
        c.fill();
      }
      for (const side of [0, 1]) {
        for (let i = 0; i < 14; i += 1) {
          const x = side ? W - rand() * 70 : rand() * 70;
          const y = rand() * 90 - 10;
          c.fillStyle = rgba(shade(theme.bg[0], -0.25 - rand() * 0.2), 0.7);
          c.beginPath();
          c.ellipse(x, y, 12 + rand() * 14, 6 + rand() * 6, rand() * Math.PI, 0, Math.PI * 2);
          c.fill();
        }
      }
      paintHills(c, H, rgba(shade(theme.bg[1], -0.3), 0.6), H * 0.92, 18, 19);
    }
    const low = c.createRadialGradient(W / 2, H, 0, W / 2, H, W * 0.8);
    low.addColorStop(0, rgba(scene.glow, 0.14));
    low.addColorStop(1, rgba(scene.glow, 0));
    c.fillStyle = low;
    c.fillRect(0, H * 0.5, W, H * 0.5);
  }, 'scene');
}

// 떠다니는 배경 입자는 판이 바뀌어도 이어지도록 효과 상태와 따로 둡니다.
const ambient = { key: '', list: [], t: 0 };
function ensureAmbient(theme, H) {
  const key = `${theme.id}:${Math.round(H)}`;
  if (ambient.key !== key) {
    ambient.key = key;
    ambient.list = createAmbient(sceneFor(theme.id), W, H);
  }
  return ambient.list;
}

export function updateScene(dt, theme, reducedMotion = false) {
  const list = ensureAmbient(theme, view.H);
  ambient.t += dt;
  if (reducedMotion) return; // 움직임 줄이기: 배경 입자는 제자리에 둡니다.
  for (const p of list) stepAmbient(p, dt, ambient.t, W, view.H);
}

function drawScene(ctx, theme, H, res, reducedMotion) {
  ctx.drawImage(sceneSprite(theme, H, Math.min(res, 2)), 0, 0, W, H);
  const list = ensureAmbient(theme, H);
  const t = ambient.t;
  for (const p of list) {
    const size = p.size * 2;
    let image;
    let alpha = 0.35 + p.depth * 0.45;
    if (p.kind === 'petal') image = petalSprite(mix(theme.tiles[p.tint % theme.tiles.length], '#ffffff', 0.35), res);
    else if (p.kind === 'leaf') image = leafSprite(['#a9e34b', '#69db7c', '#c0eb75'][p.tint % 3], res);
    else if (p.kind === 'bubble') image = bubbleSprite(res);
    else {
      image = glowSprite(p.kind === 'firefly' ? theme.accent : '#ffffff', res);
      alpha *= reducedMotion ? 0.7 : 0.25 + 0.75 * twinkle(t, p.phase, 1.6);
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
export function drawTile(ctx, x, y, size, color, theme, { alpha = 1, scale = 1, sx = 1, sy = 1, flash = 0, gray = 0, rot = 0 } = {}) {
  if (alpha <= 0.01 || scale <= 0.02) return;
  const res = pxOf(ctx) * 1.25;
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
  if (gray < 1) ctx.drawImage(tileSprite(theme, color, false, res), cx - w / 2, cy - h / 2, w, h);
  if (gray > 0) {
    ctx.globalAlpha = before * alpha * gray;
    ctx.drawImage(tileSprite(theme, color, true, res), cx - w / 2, cy - h / 2, w, h);
  }
  if (flash > 0) {
    ctx.globalAlpha = before * alpha * Math.min(1, flash);
    ctx.drawImage(flashSprite(res), cx - w / 2, cy - h / 2, w, h);
  }
  ctx.globalAlpha = before;
  if (rot) ctx.restore();
}

// 조각 하나를 (x, y)를 왼쪽 위로 해서 그립니다. scale은 조각 가운데를 기준으로 키웁니다.
function drawPiece(ctx, piece, x, y, cell, theme, options = {}, scale = 1) {
  const cx = x + (piece.w * cell) / 2;
  const cy = y + (piece.h * cell) / 2;
  const size = cell * scale;
  for (const [r, c] of piece.cells) {
    drawTile(ctx, cx + (c * cell - (piece.w * cell) / 2) * scale, cy + (r * cell - (piece.h * cell) / 2) * scale, size, piece.color, theme, options);
  }
}

// 꽃밭 선택 버튼에 넣는 작은 그림입니다.
export function drawThemeIcon(ctx, theme, size) {
  const g = ctx.createLinearGradient(0, 0, 0, size);
  g.addColorStop(0, theme.bg[1]);
  g.addColorStop(1, theme.panel);
  ctx.fillStyle = g;
  roundRect(ctx, 0, 0, size, size, size * 0.22);
  ctx.fill();
  ctx.strokeStyle = rgba(theme.accent, 0.45);
  ctx.lineWidth = 1;
  roundRect(ctx, 0.5, 0.5, size - 1, size - 1, size * 0.22);
  ctx.stroke();
  const cell = size * 0.38;
  const offset = (size - cell * 2) / 2;
  [[0, 0, 1], [0, 1, 3], [1, 0, 5], [1, 1, 2]].forEach(([r, c, color]) => paintTile(ctx, offset + c * cell, offset + r * cell, cell, tileColors(theme, color)));
}

function drawText(ctx, text, x, y, size, color, strokeColor = 'rgba(20,10,40,0.82)') {
  ctx.font = `900 ${size}px ${FONT}`;
  ctx.lineJoin = 'round';
  ctx.lineWidth = Math.max(4, size * 0.2);
  ctx.strokeStyle = strokeColor;
  ctx.strokeText(text, x, y);
  const g = ctx.createLinearGradient(0, y - size / 2, 0, y + size / 2);
  g.addColorStop(0, '#ffffff');
  g.addColorStop(0.5, color);
  g.addColorStop(1, shade(color, -0.12));
  ctx.fillStyle = g;
  ctx.fillText(text, x, y);
}

// ---------- 화면 ----------
export function draw(ctx, game, fx, { theme, drag, reducedMotion = false }) {
  const lay = layout(view.H);
  const H = view.H;
  const res = pxOf(ctx);
  const t = fx.t;
  ctx.clearRect(0, 0, W, H);
  drawScene(ctx, theme, H, res, reducedMotion);

  ctx.save();
  if (fx.shake > 0 && !reducedMotion) ctx.translate((Math.random() - 0.5) * fx.shake * 14, (Math.random() - 0.5) * fx.shake * 14);

  // 판은 조각이 놓일 때 살짝 내려앉았다가 돌아옵니다.
  const bumpK = (t - fx.bumpAt) / 0.22;
  const dip = reducedMotion || bumpK >= 1 || bumpK < 0 ? 0 : Math.sin(bumpK * Math.PI) * (1 - bumpK) * 3.2;
  ctx.save();
  ctx.translate(0, dip);

  // 콤보 빛: 콤보가 길수록 진하고, 곧 끊길수록 옅어집니다.
  const combo = comboStyle(game.streak);
  const target = game.phase === 'playing' && combo.level > 0 ? (0.35 + combo.level * 0.16) * (1 - Math.min(2, game.dry) * 0.28) : 0;
  fx.glow += (target - fx.glow) * 0.08;
  const glowAlpha = Math.min(1, fx.glow * (reducedMotion ? 1 : 0.8 + 0.2 * Math.sin(t * 4)) + fx.flare);
  if (glowAlpha > 0.02) {
    ctx.globalAlpha = glowAlpha;
    const span = BOARD + FRAME * 2 + 60;
    ctx.drawImage(boardGlowSprite(combo.level > 0 ? combo.color : theme.accent, Math.max(1, res / 2)), lay.boardX - FRAME - 30, lay.boardY - FRAME - 30, span, span);
    ctx.globalAlpha = 1;
  }
  const boardSpan = BOARD + FRAME * 2 + 52;
  ctx.drawImage(boardSprite(theme, res), lay.boardX - FRAME - 26, lay.boardY - FRAME - 26, boardSpan, boardSpan);

  // 놓을 자리 미리보기(지워질 줄 표시 포함)
  const held = drag ? game.tray[drag.slot] : null;
  const preview = held && drag.valid ? applyPlacement(game.grid, held, drag.row, drag.col) : null;
  const clearingRows = new Set(preview?.rows);
  const clearingCols = new Set(preview?.cols);
  const shimmer = reducedMotion ? 0.5 : 0.5 + 0.5 * Math.sin(t * 9);
  if (preview && preview.lines) {
    ctx.fillStyle = rgba(theme.accent, 0.12 + shimmer * 0.1);
    for (const r of clearingRows) { roundRect(ctx, lay.boardX - 3, lay.boardY + r * CELL - 1, BOARD + 6, CELL + 2, 11); ctx.fill(); }
    for (const c of clearingCols) { roundRect(ctx, lay.boardX + c * CELL - 1, lay.boardY - 3, CELL + 2, BOARD + 6, 11); ctx.fill(); }
  }

  // 놓인 타일
  const pops = new Map();
  for (const pop of fx.pops) pops.set(pop.row * SIZE + pop.col, pop);
  const overAge = fx.overAt === null ? -1 : t - fx.overAt;
  for (let r = 0; r < SIZE; r += 1) {
    for (let c = 0; c < SIZE; c += 1) {
      const color = game.grid[r][c];
      if (!color) continue;
      const options = {};
      const pop = pops.get(r * SIZE + c);
      if (pop && !reducedMotion) {
        const k = (t - pop.t0 - pop.delay) / 0.42;
        if (k >= 0) {
          const s = squash(k);
          options.sx = s.sx;
          options.sy = s.sy;
          options.flash = 0.55 * (1 - clamp01(k * 3));
        }
      }
      if (clearingRows.has(r) || clearingCols.has(c)) options.flash = 0.2 + 0.2 * shimmer;
      if (overAge >= 0) options.gray = reducedMotion ? clamp01(overAge / 0.4) : clamp01((overAge - 0.15 - cascadeDelay(r, c)) / 0.22);
      drawTile(ctx, lay.boardX + c * CELL, lay.boardY + r * CELL, CELL, color, theme, options);
    }
  }

  // 놓일 자리 그림자 조각과 테두리
  if (held && drag.valid) {
    drawPiece(ctx, held, lay.boardX + drag.col * CELL, lay.boardY + drag.row * CELL, CELL, theme, { alpha: 0.42 });
    ctx.strokeStyle = rgba('#ffffff', 0.45 + 0.25 * shimmer);
    ctx.lineWidth = 2;
    for (const [r, c] of held.cells) {
      roundRect(ctx, lay.boardX + (drag.col + c) * CELL + 3, lay.boardY + (drag.row + r) * CELL + 3, CELL - 6, CELL - 6, 9);
      ctx.stroke();
    }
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
    const glow = glowSprite('#ffffff', res);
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
        ctx.fillStyle = rgba(beam.color, 1);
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
        ctx.fillStyle = rgba(beam.color, 1);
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

  // 모두 비웠을 때: 판 위로 빛살이 돌며 퍼집니다.
  const allAge = t - fx.allClearAt;
  if (allAge >= 0 && allAge < 1.8) {
    const env = Math.min(1, allAge / 0.2) * (1 - clamp01((allAge - 1.1) / 0.7));
    const cx = lay.boardX + BOARD / 2;
    const cy = lay.boardY + BOARD / 2;
    const size = BOARD * 1.5 * (reducedMotion ? 1 : 0.8 + 0.2 * easeOutCubic(allAge / 0.6));
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = env * (reducedMotion ? 0.18 : 0.4);
    ctx.translate(cx, cy);
    if (!reducedMotion) ctx.rotate(allAge * 0.6);
    ctx.drawImage(raysSprite(res), -size / 2, -size / 2, size, size);
    ctx.restore();
  }

  // 놓을 때 퍼지는 고리
  for (const ring of fx.rings) {
    const k = (t - ring.t0) / ring.life;
    ctx.globalAlpha = 0.7 * (1 - k);
    ctx.strokeStyle = ring.color;
    ctx.lineWidth = Math.max(0.5, ring.width * (1 - k));
    ctx.beginPath();
    ctx.arc(ring.x, ring.y, lerp(ring.r0, ring.r1, easeOutCubic(k)), 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;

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
  if (drag?.mode === 'key') {
    ctx.strokeStyle = rgba(theme.accent, 0.55 + 0.3 * shimmer);
    ctx.lineWidth = 2;
    roundRect(ctx, drag.slot * SLOT_W + 7, lay.trayY, SLOT_W - 14, TRAY_H, 20);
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
    const options = {};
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
      ctx.fillStyle = 'rgba(0,0,0,0.26)';
      for (const [r, c] of held.cells) {
        roundRect(ctx, origin.x + c * cell + 6, origin.y + r * cell + 14, cell - 4, cell - 4, 9);
        ctx.fill();
      }
    }
    drawPiece(ctx, held, origin.x, origin.y, cell, theme, { alpha: drag.valid ? 1 : 0.88 }, scale);
    if (drag.mode === 'key') {
      ctx.strokeStyle = drag.valid ? rgba(theme.accent, 0.6 + 0.35 * shimmer) : rgba('#ff6b7a', 0.85);
      ctx.lineWidth = 2.5;
      for (const [r, c] of held.cells) {
        roundRect(ctx, origin.x + c * CELL + 1.5, origin.y + r * CELL + 1.5, CELL - 3, CELL - 3, 10);
        ctx.stroke();
      }
    }
  }

  // 꽃잎 입자
  for (const p of fx.particles) {
    const size = p.size * 2.2;
    ctx.save();
    ctx.globalAlpha = Math.min(1, p.life / (p.max * 0.4));
    ctx.translate(p.x, p.y);
    ctx.rotate(p.rot);
    ctx.drawImage(petalSprite(p.color, res), -size / 2, -size / 2, size, size);
    ctx.restore();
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
    ctx.save();
    ctx.globalAlpha = (1 - out) * clamp01(age / 0.06);
    ctx.translate(item.x, item.y - (reducedMotion ? 0 : out * 24));
    ctx.scale(Math.max(0.01, appear), Math.max(0.01, appear));
    const back = item.size * 3;
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha *= 0.32;
    ctx.drawImage(glowSprite(item.color, res), -back, -item.size * 1.2, back * 2, item.size * (item.sub ? 3.4 : 2.4));
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = (1 - out) * clamp01(age / 0.06);
    drawText(ctx, item.text, 0, 0, item.size, item.color);
    if (item.sub) drawText(ctx, item.sub, 0, item.size * 0.92, Math.round(item.size * 0.5), '#ffffff');
    ctx.restore();
  }
  ctx.restore();
}

// 화면 위의 좌표(논리 단위)로 칸의 중심을 구합니다. 효과 위치 계산용입니다.
export const cellCenter = (row, col) => {
  const lay = layout(view.H);
  return { x: lay.boardX + (col + 0.5) * CELL, y: lay.boardY + (row + 0.5) * CELL };
};
