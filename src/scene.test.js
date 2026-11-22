import test from 'node:test';
import assert from 'node:assert/strict';
import { SCENES, bloomLevel, comboFx, createAmbient, perimeterPoint, pulse, spawnAmbient, stepAmbient } from './motion.js';
import { THEMES } from './themes.js';
import { mulberry32 } from './rng.js';

test('꽃밭마다 타일 재질·판 장식·피어나는 것이 서로 다르다', () => {
  const pick = key => THEMES.map(theme => SCENES[theme.id][key]);
  for (const key of ['material', 'ornament', 'bloom']) {
    const values = pick(key);
    assert.ok(values.every(value => typeof value === 'string' && value), `${key}: 모든 꽃밭에 있다`);
    assert.equal(new Set(values).size, THEMES.length, `${key}: 꽃밭마다 다르다`);
  }
  for (const theme of THEMES) assert.match(SCENES[theme.id].frame, /^#[0-9a-f]{6}$/, `${theme.id}: 테두리 색`);
});

test('배경이 피어나는 정도는 줄을 지울수록 오르고 0~1을 벗어나지 않는다', () => {
  assert.equal(bloomLevel(0), 0);
  assert.equal(bloomLevel(-3), 0);
  assert.equal(bloomLevel('x'), 0, '이상한 값은 0');
  let prev = 0;
  for (let lines = 1; lines <= 200; lines += 1) {
    const k = bloomLevel(lines);
    assert.ok(k > prev && k < 1, `${lines}줄: ${k}`);
    prev = k;
  }
  assert.ok(bloomLevel(6) > 0.3, '처음 몇 줄 만에 눈에 띄게 피어난다');
});

test('콤보 단계가 오를수록 화면 연출이 줄지 않고 더해진다', () => {
  assert.deepEqual(comboFx(0), { sparks: 0, rays: false, vignette: 0, aurora: false });
  let prev = comboFx(0);
  for (let level = 1; level <= 6; level += 1) {
    const now = comboFx(level);
    assert.ok(now.sparks >= prev.sparks && now.vignette >= prev.vignette, `단계 ${level}`);
    assert.ok(!prev.rays || now.rays);
    assert.ok(!prev.aurora || now.aurora);
    prev = now;
  }
  assert.equal(comboFx(2).rays, true, '단계 2부터 알림 뒤 빛살');
  assert.equal(comboFx(4).aurora, true, '최고 단계에서 오로라');
  assert.deepEqual(comboFx(99), comboFx(4), '단계 상한');
  assert.deepEqual(comboFx(NaN), comboFx(0));
});

test('판 둘레 위치는 늘 테두리 위에 있고 한 바퀴 돌면 제자리다', () => {
  const box = [10, 20, 100, 60];
  assert.deepEqual(perimeterPoint(0, ...box), { x: 10, y: 20 }, '왼쪽 위에서 시작');
  assert.deepEqual(perimeterPoint(1, ...box), perimeterPoint(0, ...box));
  assert.deepEqual(perimeterPoint(-0.25, ...box), perimeterPoint(0.75, ...box), '음수도 감싼다');
  for (let u = 0; u < 1; u += 0.013) {
    const { x, y } = perimeterPoint(u, ...box);
    const onEdge = Math.abs(x - 10) < 1e-9 || Math.abs(x - 110) < 1e-9 || Math.abs(y - 20) < 1e-9 || Math.abs(y - 80) < 1e-9;
    assert.ok(onEdge, `u=${u}: (${x}, ${y})`);
    assert.ok(x >= 10 - 1e-9 && x <= 110 + 1e-9 && y >= 20 - 1e-9 && y <= 80 + 1e-9);
  }
});

test('잠깐 켜지는 빛은 0에서 시작해 1까지 오른 뒤 0으로 돌아간다', () => {
  assert.equal(pulse(-0.1), 0, '시작 전');
  assert.equal(pulse(0), 0);
  assert.equal(pulse(0.08, 0.08, 0.6), 1, '가장 밝은 때');
  assert.equal(pulse(0.68, 0.08, 0.6), 0, '끝나면 꺼진다');
  assert.equal(pulse(NaN), 0);
  for (let age = 0; age < 1; age += 0.01) {
    const k = pulse(age, 0.1, 0.5);
    assert.ok(k >= 0 && k <= 1, `age=${age}`);
  }
});

test('옆으로 지나가는 작은 생물(물고기·새·나비·나방)은 개수가 그대로이고 화면 근처를 벗어나지 않는다', () => {
  for (const kind of ['fish', 'bird', 'butterfly', 'moth']) {
    const rand = mulberry32(5);
    const list = Array.from({ length: 6 }, () => spawnAmbient(kind, 360, 700, rand));
    for (let i = 0; i < 4000; i += 1) for (const p of list) stepAmbient(p, 1 / 30, i / 30, 360, 700, rand);
    assert.equal(list.length, 6);
    for (const p of list) {
      assert.ok(p.x >= -30 && p.x <= 390, `${kind} x=${p.x}`);
      assert.ok(p.y >= -30 && p.y <= 730, `${kind} y=${p.y}`);
      assert.ok(p.dir === 1 || p.dir === -1, '방향은 왼쪽 또는 오른쪽');
    }
  }
  const entering = spawnAmbient('fish', 360, 700, mulberry32(8), false);
  assert.ok(entering.x < 0 || entering.x > 360, '새로 들어오는 물고기는 화면 옆에서 시작한다');
  for (const scene of Object.values(SCENES)) {
    const a = createAmbient(scene, 360, 700, mulberry32(3));
    const b = createAmbient(scene, 360, 700, mulberry32(3));
    assert.deepEqual(a, b, '같은 씨앗이면 같은 배경');
  }
});
