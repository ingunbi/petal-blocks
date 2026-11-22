import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SCENES, cascadeDelay, clearCallout, comboStyle, countUp, createAmbient, easeOutBack, easeOutCubic, sceneFor, spawnAmbient, squash, stepAmbient, sweepDelay
} from './motion.js';
import { THEMES, grayColors, grayOf, mix, tileColors } from './themes.js';
import { mulberry32 } from './rng.js';

test('연출 곡선은 0에서 시작해 1에서 끝나고, 튀어 오르는 곡선은 중간에 1을 살짝 넘는다', () => {
  for (const ease of [easeOutCubic, easeOutBack]) {
    assert.equal(ease(0), 0);
    assert.ok(Math.abs(ease(1) - 1) < 1e-9);
    assert.equal(ease(-1), ease(0), '범위 밖 값은 잘라서 쓴다');
    assert.equal(ease(2), ease(1));
  }
  const peak = Math.max(...Array.from({ length: 50 }, (_, i) => easeOutBack(i / 49)));
  assert.ok(peak > 1 && peak < 1.2, `넘치는 정도가 지나치지 않다: ${peak}`);
});

test('놓은 타일의 눌림은 처음에 세로로 눌렸다가 끝나면 원래 모양으로 돌아온다', () => {
  const start = squash(0.01);
  assert.ok(start.sy < 1 && start.sx > 1, '처음에는 아래로 눌리고 옆으로 퍼진다');
  assert.deepEqual(squash(0), { sx: 1, sy: 1 });
  assert.deepEqual(squash(1), { sx: 1, sy: 1 });
  for (let k = 0; k <= 1; k += 0.05) {
    const { sx, sy } = squash(k);
    assert.ok(sx > 0.8 && sx < 1.2 && sy > 0.8 && sy < 1.2, `k=${k}: 지나치게 찌그러지지 않는다`);
  }
});

test('콤보가 길수록 알림 글자가 커지고 단계가 오르며, 상한이 있다', () => {
  assert.equal(comboStyle(0).level, 0);
  assert.equal(comboStyle(1).label, '', '콤보 1은 알림을 띄우지 않는다');
  assert.equal(comboStyle(3).label, '콤보 ×3');
  let prev = comboStyle(2);
  for (let n = 3; n <= 14; n += 1) {
    const style = comboStyle(n);
    assert.ok(style.size >= prev.size, `콤보 ${n}: 글자가 작아지지 않는다`);
    assert.ok(style.level >= prev.level, `콤보 ${n}: 단계가 내려가지 않는다`);
    assert.match(style.color, /^#[0-9a-f]{6}$/);
    prev = style;
  }
  assert.equal(comboStyle(10).size, comboStyle(40).size, '글자 크기는 콤보 10에서 멈춘다');
  assert.equal(comboStyle(40).level, 4);
});

test('한 번에 지운 줄 수에 맞는 칭찬 문구를 고른다', () => {
  assert.equal(clearCallout(0), '');
  assert.equal(clearCallout(1), '', '한 줄은 점수만 띄운다');
  assert.equal(clearCallout(2), '좋아요!');
  assert.equal(clearCallout(3), '훌륭해요!');
  assert.equal(clearCallout(4), '대단해요!');
  assert.equal(clearCallout(7), '환상적이에요!');
});

test('줄 지우기 물결은 놓은 자리에서 가까운 칸부터 터지고, 겹치는 칸은 더 이른 쪽을 따른다', () => {
  const origin = { row: 2, col: 5 };
  const rows = [2];
  const cols = [5];
  assert.equal(sweepDelay({ row: 2, col: 5 }, rows, cols, origin), 0, '놓은 자리는 바로 터진다');
  const near = sweepDelay({ row: 2, col: 4 }, rows, cols, origin);
  const far = sweepDelay({ row: 2, col: 0 }, rows, cols, origin);
  assert.ok(near < far, '가로줄은 놓은 자리에서 멀수록 늦게 터진다');
  assert.ok(sweepDelay({ row: 7, col: 5 }, rows, cols, origin) > sweepDelay({ row: 3, col: 5 }, rows, cols, origin), '세로줄도 마찬가지');
  assert.ok(far <= 8 * 0.034 + 1e-9, '한 줄이 다 터지는 데 0.3초를 넘지 않는다');
  // 조각 가운데가 칸 사이(소수)여도 음수가 되지 않는다
  assert.ok(sweepDelay({ row: 2, col: 3 }, rows, [], { row: 1.5, col: 3.5 }) >= 0);
});

test('게임 오버 잿빛 물결은 왼쪽 아래에서 시작해 오른쪽 위에서 끝난다', () => {
  assert.equal(cascadeDelay(7, 0), 0);
  assert.ok(cascadeDelay(0, 7) > cascadeDelay(4, 4));
  assert.ok(cascadeDelay(0, 7) < 1, '1초 안에 끝난다');
  for (let r = 0; r < 8; r += 1) for (let c = 0; c < 8; c += 1) assert.ok(cascadeDelay(r, c) >= 0);
});

test('결과 점수는 0에서 목표까지 줄지 않고 올라가며 끝에서 정확히 목표값이 된다', () => {
  assert.equal(countUp(1234, 0), 0);
  assert.equal(countUp(1234, -1), 0, '시작 전에는 0');
  assert.equal(countUp(1234, 0.9), 1234);
  assert.equal(countUp(1234, 5), 1234);
  assert.equal(countUp(0, 0.3), 0);
  let prev = 0;
  for (let s = 0; s <= 1; s += 0.02) {
    const value = countUp(1234, s);
    assert.ok(Number.isInteger(value) && value >= prev && value <= 1234, `s=${s}`);
    prev = value;
  }
});

test('꽃밭마다 배경 장면이 있고, 모르는 꽃밭은 기본 장면을 쓴다', () => {
  for (const theme of THEMES) {
    const scene = SCENES[theme.id];
    assert.ok(scene, theme.id);
    assert.ok(scene.ambient.every(([kind, count]) => typeof kind === 'string' && count > 0 && count <= 20), `${theme.id}: 입자 수가 적당하다`);
  }
  assert.equal(sceneFor('없는꽃밭'), SCENES.garden);
});

test('배경 입자는 같은 씨앗이면 같게 움직이고, 오래 움직여도 화면 근처를 벗어나지 않는다', () => {
  const run = seed => {
    const rand = mulberry32(seed);
    const list = createAmbient(SCENES.ocean, 360, 700, rand);
    for (let i = 0; i < 3000; i += 1) for (const p of list) stepAmbient(p, 1 / 30, i / 30, 360, 700, rand);
    return list;
  };
  const a = run(9);
  assert.deepEqual(a, run(9), '같은 씨앗이면 같은 결과');
  for (const p of [...a, ...run(3)]) {
    assert.ok(p.x >= -30 && p.x <= 390, `${p.kind} x=${p.x}`);
    assert.ok(p.y >= -30 && p.y <= 730, `${p.kind} y=${p.y}`);
  }
  for (const scene of Object.values(SCENES)) {
    const list = createAmbient(scene, 360, 700, mulberry32(1));
    assert.equal(list.length, scene.ambient.reduce((sum, [, count]) => sum + count, 0));
  }
  const falling = spawnAmbient('petal', 360, 700, mulberry32(2), false);
  assert.ok(falling.y < 0, '새로 들어오는 꽃잎은 화면 위에서 시작한다');
  const rising = spawnAmbient('bubble', 360, 700, mulberry32(2), false);
  assert.ok(rising.y > 700, '새로 들어오는 물방울은 화면 아래에서 시작한다');
});

test('색 섞기와 잿빛 타일 색은 올바른 16진수이고 밝기 순서를 지킨다', () => {
  assert.equal(mix('#000000', '#ffffff', 0), '#000000');
  assert.equal(mix('#000000', '#ffffff', 1), '#ffffff');
  assert.equal(mix('#000000', '#ffffff', 0.5), '#808080');
  assert.equal(mix('#102030', '#ffffff', 3), '#ffffff', '범위를 벗어나면 잘라서 쓴다');
  assert.equal(grayOf('#ffffff'), '#ffffff');
  assert.equal(grayOf('#000000'), '#000000');
  assert.match(grayOf('#ff6f7d'), /^#([0-9a-f]{2})\1\1$/, '세 채널이 같은 회색');
  const level = hex => Number.parseInt(hex.slice(1, 3), 16) + Number.parseInt(hex.slice(3, 5), 16) + Number.parseInt(hex.slice(5, 7), 16);
  for (const theme of THEMES) {
    for (let color = 1; color <= 6; color += 1) {
      const gray = grayColors(theme, color);
      for (const value of Object.values(gray)) assert.match(value, /^#[0-9a-f]{6}$/);
      assert.ok(level(gray.hi) >= level(gray.base) && level(gray.base) >= level(gray.lo) && level(gray.lo) >= level(gray.deep), `${theme.id}:${color}`);
      const colors = tileColors(theme, color);
      assert.ok(level(colors.lo) >= level(colors.deep), '타일 아래 두께 색이 가장 어둡다');
    }
  }
});
