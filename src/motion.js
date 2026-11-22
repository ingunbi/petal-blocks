// 화면 연출에 쓰는 순수 계산 모음입니다. 게임 규칙·점수와는 관계가 없고, DOM·캔버스 없이 시험할 수 있습니다.

export const clamp01 = k => (k <= 0 ? 0 : k >= 1 ? 1 : k);
export const lerp = (a, b, k) => a + (b - a) * k;
export const easeOutCubic = k => 1 - (1 - clamp01(k)) ** 3;
export const easeInOutSine = k => 0.5 - Math.cos(Math.PI * clamp01(k)) / 2;

// 끝에서 살짝 넘쳤다가 돌아오는 곡선입니다(튀어 오르는 등장, 제자리로 돌아오는 조각).
export function easeOutBack(k, overshoot = 1.70158) {
  if (k <= 0) return 0;
  if (k >= 1) return 1;
  const t = k - 1;
  return 1 + (overshoot + 1) * t ** 3 + overshoot * t ** 2;
}

// 놓은 타일이 내려앉는 눌림입니다. 처음엔 세로로 눌리고 가로로 퍼졌다가, 잦아드는 떨림으로 1로 돌아옵니다.
export function squash(k) {
  if (k <= 0 || k >= 1) return { sx: 1, sy: 1 };
  const wobble = Math.exp(-5 * k) * Math.cos(k * Math.PI * 3);
  return { sx: 1 + 0.14 * wobble, sy: 1 - 0.16 * wobble };
}

// 콤보 단계별 모습입니다. 콤보가 길수록 글자가 커지고 색이 금색 → 주황 → 분홍 → 보라로 바뀝니다.
const COMBO_COLORS = ['#ffd54a', '#ffd54a', '#ffa94d', '#ff7eb6', '#c99bff'];
export function comboStyle(streak) {
  const n = Math.max(0, Math.floor(streak));
  const level = n < 2 ? 0 : n < 4 ? 1 : n < 6 ? 2 : n < 9 ? 3 : 4;
  return { level, color: COMBO_COLORS[level], size: 26 + Math.min(10, n) * 2.6, label: n >= 2 ? `콤보 ×${n}` : '' };
}

// 한 번에 지운 줄 수에 맞는 칭찬 문구입니다. 한 줄은 문구 없이 점수만 띄웁니다.
export function clearCallout(lines) {
  if (lines >= 5) return '환상적이에요!';
  if (lines === 4) return '대단해요!';
  if (lines === 3) return '훌륭해요!';
  if (lines === 2) return '좋아요!';
  return '';
}

// 줄 지우기 물결: 조각을 놓은 자리(origin)에서 가까운 칸부터 차례로 터지도록 지연 시간(초)을 구합니다.
// 가로·세로가 겹치는 칸은 두 줄 중 더 일찍 닿는 쪽을 따릅니다.
export function sweepDelay(cell, rows, cols, origin, step = 0.034) {
  let best = Infinity;
  if (rows.includes(cell.row)) best = Math.min(best, Math.abs(cell.col - origin.col));
  if (cols.includes(cell.col)) best = Math.min(best, Math.abs(cell.row - origin.row));
  if (!Number.isFinite(best)) best = Math.hypot(cell.row - origin.row, cell.col - origin.col);
  return Math.max(0, best) * step;
}

// 게임 오버 때 판이 왼쪽 아래에서 오른쪽 위로 차례차례 잿빛이 되는 지연 시간(초)입니다.
export const cascadeDelay = (row, col, size = 8, step = 0.04) => (size - 1 - row + col) * step;

// 결과 점수가 0에서 목표까지 부드럽게 올라가는 값입니다. 끝나면 정확히 목표값입니다.
export function countUp(target, elapsed, duration = 0.9) {
  if (target <= 0 || elapsed >= duration) return Math.max(0, target);
  if (elapsed <= 0) return 0;
  return Math.min(target, Math.round(target * easeOutCubic(elapsed / duration)));
}

// 반짝임(0~1). 위상이 다른 입자끼리 서로 다른 때에 반짝입니다.
export const twinkle = (t, phase, speed = 2) => 0.5 + 0.5 * Math.sin(t * speed + phase);

// ---------- 꽃밭별 배경 ----------
// decor: 미리 그려 두는 고정 배경, ambient: 천천히 떠다니는 입자 [종류, 개수]
export const SCENES = {
  garden: { decor: 'stars', glow: '#b48bff', ambient: [['petal', 8], ['firefly', 10]] },
  ocean: { decor: 'rays', glow: '#7bdff2', ambient: [['bubble', 14], ['mote', 5]] },
  sunset: { decor: 'sun', glow: '#ffa94d', ambient: [['petal', 12], ['mote', 5]] },
  mint: { decor: 'canopy', glow: '#a9e34b', ambient: [['leaf', 10], ['firefly', 7]] }
};
export const sceneFor = id => SCENES[id] || SCENES.garden;

const MARGIN = 30; // 화면 밖으로 나간 입자가 반대편에서 다시 나타나는 여유 폭

// 배경 입자 하나를 만듭니다. anywhere가 거짓이면 들어오는 쪽 화면 가장자리에서 시작합니다.
export function spawnAmbient(kind, width, height, rand, anywhere = true) {
  const depth = 0.55 + rand() * 0.45; // 멀리 있는 입자는 작고 느립니다.
  const p = {
    kind, depth, x: rand() * width, y: rand() * height,
    phase: rand() * Math.PI * 2, rot: rand() * Math.PI * 2, spin: (rand() - 0.5) * 1.6, tint: Math.floor(rand() * 6),
    size: 0, speed: 0, sway: 0
  };
  if (kind === 'petal') Object.assign(p, { size: 5 + depth * 5, speed: 14 + depth * 22, sway: 18 });
  else if (kind === 'leaf') Object.assign(p, { size: 6 + depth * 6, speed: 10 + depth * 16, sway: 22 });
  else if (kind === 'bubble') Object.assign(p, { size: 2.5 + depth * 5, speed: 16 + depth * 26, sway: 12 });
  else Object.assign(p, { size: 2 + depth * 3, speed: 0, sway: 9 + depth * 8 }); // firefly·mote: 제자리 근처를 맴돕니다.
  if (!anywhere) {
    if (kind === 'petal' || kind === 'leaf') p.y = -MARGIN + rand() * 4;
    else if (kind === 'bubble') p.y = height + MARGIN - rand() * 4;
  }
  return p;
}

export function createAmbient(scene, width, height, rand = Math.random) {
  const list = [];
  for (const [kind, count] of scene.ambient) for (let i = 0; i < count; i += 1) list.push(spawnAmbient(kind, width, height, rand));
  return list;
}

// 입자 하나를 dt초만큼 움직입니다. 화면 밖으로 나가면 반대편에서 다시 들어오므로 개수가 일정합니다.
export function stepAmbient(p, dt, t, width, height, rand = Math.random) {
  const drift = Math.sin(t * 0.7 + p.phase) * p.sway;
  if (p.kind === 'petal' || p.kind === 'leaf') {
    p.y += p.speed * dt;
    p.x += drift * dt;
    p.rot += p.spin * dt + Math.cos(t + p.phase) * 0.4 * dt;
    if (p.y > height + MARGIN) { p.y = -MARGIN; p.x = rand() * width; }
  } else if (p.kind === 'bubble') {
    p.y -= p.speed * dt;
    p.x += drift * dt;
    if (p.y < -MARGIN) { p.y = height + MARGIN; p.x = rand() * width; }
  } else {
    p.x += Math.cos(t * 0.5 + p.phase) * p.sway * dt;
    p.y += Math.sin(t * 0.43 + p.phase * 1.3) * p.sway * dt;
  }
  if (p.x < -MARGIN) p.x += width + MARGIN * 2;
  else if (p.x > width + MARGIN) p.x -= width + MARGIN * 2;
  if (p.y < -MARGIN) p.y += height + MARGIN * 2;
  else if (p.y > height + MARGIN) p.y -= height + MARGIN * 2;
  return p;
}
