import test from 'node:test';
import assert from 'node:assert/strict';
import { TIERS, TOP_TIER, createGovernor, initialTier, isTier, tierOf } from './quality.js';

const feed = (gov, ms, count, collect = []) => {
  for (let i = 0; i < count; i += 1) {
    const changed = gov.sample(ms);
    if (changed !== null) collect.push({ frame: i, tier: changed });
  }
  return collect;
};

test('화질 단계는 아래로 갈수록 해상도와 꾸밈을 줄인다', () => {
  assert.equal(TIERS.length, 4);
  TIERS.forEach((tier, i) => assert.equal(tier.id, i));
  for (let i = 1; i < TIERS.length; i += 1) {
    assert.ok(TIERS[i].dpr > TIERS[i - 1].dpr, '해상도 상한이 오른다');
    assert.ok(TIERS[i].ambient >= TIERS[i - 1].ambient);
    assert.ok(TIERS[i].particles >= TIERS[i - 1].particles);
    assert.ok(TIERS[i].maxParticles > TIERS[i - 1].maxParticles);
    assert.ok(TIERS[i].lights >= TIERS[i - 1].lights);
    assert.ok(TIERS[i].cacheMB > TIERS[i - 1].cacheMB);
  }
  assert.equal(TIERS[TOP_TIER].dpr, 3, '가장 높은 단계는 예전과 같은 배율 상한 3');
  assert.equal(TIERS[0].dpr, 1);
  assert.equal(tierOf(99).id, 2, '모르는 값은 중간 단계');
  assert.equal(isTier(1.5), false);
  assert.equal(isTier(-1), false);
  assert.equal(isTier(3), true);
});

test('처음 단계는 저장된 값을 따르고, 없으면 기기 단서로 고른다', () => {
  assert.equal(initialTier({ saved: 1, dpr: 3, cores: 8, memory: 8 }), 1, '저장된 단계가 먼저');
  assert.equal(initialTier({ saved: 7, dpr: 1 }), TOP_TIER, '깨진 저장값은 무시');
  assert.equal(initialTier({ dpr: 1, cores: 8 }), TOP_TIER, '데스크톱(배율 1)은 가장 높은 단계');
  assert.equal(initialTier({ dpr: 2, cores: 8, memory: 8 }), TOP_TIER);
  assert.equal(initialTier({ dpr: 3, cores: 8, memory: 8 }), 2, '3배 화면은 2배 해상도부터');
  assert.equal(initialTier({ dpr: 2, cores: 4 }), 2);
  assert.equal(initialTier({ dpr: 2.75, memory: 4 }), 2);
  assert.equal(initialTier({ dpr: 2, memory: 2 }), 1, '메모리 2GB 이하는 낮은 단계');
  assert.equal(initialTier({ dpr: 3, cores: 2 }), 1);
  assert.equal(initialTier({}), TOP_TIER, '단서가 없으면(예: Safari의 deviceMemory 없음) 배율만 본다');
});

test('느린 프레임이 이어지면 1초 안에 한 단계 내리고, 바꾼 뒤에는 잠깐 쉬었다 다시 본다', () => {
  const gov = createGovernor({ tier: 3 });
  feed(gov, 16.7, 60); // 주사율 추정(60Hz)
  const changes = feed(gov, 34, 120);
  assert.ok(changes.length >= 1, '한 단계 내린다');
  assert.equal(changes[0].tier, 2);
  assert.ok(changes[0].frame * 34 < 1200, `내리기까지 ${changes[0].frame * 34}ms`);
  if (changes[1]) assert.ok((changes[1].frame - changes[0].frame) * 34 > 1500, '다음 변경까지 쉬는 시간이 있다');
  feed(gov, 50, 400);
  assert.equal(gov.tier, 0, '계속 느리면 가장 낮은 단계까지');
  feed(gov, 50, 400);
  assert.equal(gov.tier, 0, '가장 낮은 단계 아래로는 내려가지 않는다');
});

test('여유가 오래 이어질 때만 조심스럽게 한 단계 올린다', () => {
  const gov = createGovernor({ tier: 1 });
  assert.deepEqual(feed(gov, 16.7, 420), [], '7초로는 올리지 않는다');
  const changes = feed(gov, 16.7, 100);
  assert.equal(changes.length, 1);
  assert.equal(gov.tier, 2);
  feed(gov, 16.7, 2000);
  assert.equal(gov.tier, TOP_TIER, '꾸준히 여유가 있으면 가장 높은 단계까지');
  feed(gov, 16.7, 2000);
  assert.equal(gov.tier, TOP_TIER, '가장 높은 단계 위로는 오르지 않는다');
});

test('경계 근처(약간 느림)에서는 단계를 바꾸지 않는다(이력 현상)', () => {
  const gov = createGovernor({ tier: 2 });
  feed(gov, 16.7, 30);
  assert.deepEqual(feed(gov, 20, 3000), [], '20ms(50fps)는 내리지도 올리지도 않는다');
  assert.equal(gov.tier, 2);
});

test('올렸다가 곧 다시 내려오면 다음 올리기를 늦추고, 두 번 실패한 단계는 다시 오르지 않는다', () => {
  const gov = createGovernor({ tier: 2 });
  const waits = [];
  for (let round = 0; round < 4; round += 1) {
    // 여유가 있으면 올리지만, 높은 단계에서는 곧 느려집니다.
    let frames = 0;
    while (gov.tier === 2 && frames < 3000) { gov.sample(16.7); frames += 1; }
    if (gov.tier === 2) break;
    waits.push(frames);
    let guard = 0;
    while (gov.tier === TOP_TIER && guard < 400) { gov.sample(34); guard += 1; }
    assert.equal(gov.tier, 2, '느려지면 다시 내린다');
  }
  assert.equal(waits.length, 2, '실패한 단계로는 두 번까지만 올려 본다');
  assert.ok(waits[1] > waits[0] * 2.5, `두 번째 올리기는 더 오래 기다린다 (${waits.join(', ')}프레임)`);
  assert.equal(gov.state.ceiling, 2);
});

test('주사율이 30Hz(저전력)거나 120Hz인 화면을 느리다고 오해하지 않는다', () => {
  const low = createGovernor({ tier: 2 });
  low.refresh(33.4); // 처음 화면에서 잰 주사율
  const changes = feed(low, 33.4, 600);
  assert.ok(changes.every(item => item.tier >= 2), '30Hz에서 매 프레임 그리면 내리지 않는다');
  const late = createGovernor({ tier: 2 });
  late.refresh(16.7);
  late.refresh(33.4); // 저전력 모드로 바뀐 뒤 다시 잰 주사율
  assert.ok(late.state.vsync > 30, `주사율 추정이 따라간다 (${late.state.vsync.toFixed(1)}ms)`);
  late.refresh(1000);
  assert.ok(late.state.vsync > 30, '터무니없는 값은 무시한다');
  const wrong = createGovernor({ tier: 2 });
  wrong.refresh(33.4); // 잘못 잰 값이라도
  feed(wrong, 16.7, 30);
  assert.ok(wrong.state.vsync < 17, '놀이 중 더 짧은 간격을 보면 고친다');
  assert.equal(createGovernor({ tier: 2 }).state.vsync, 0, '모르면 0(60Hz로 본다)');
  const busy = createGovernor({ tier: 3, min: 3 });
  busy.refresh(16.7);
  feed(busy, 33.4, 3000);
  assert.ok(busy.state.vsync < 17, '놀이 중의 느린 프레임은 주사율로 보지 않는다');
  const fast = createGovernor({ tier: 2 });
  fast.refresh(8.3);
  feed(fast, 16.7, 300);
  assert.equal(fast.tier, 2, '120Hz 화면에서 60fps는 충분하다');
  feed(fast, 30, 120);
  assert.equal(fast.tier, 1, '하지만 60fps 아래로 떨어지면 내린다');
});

test('긴 멈춤(탭 전환)과 시작 직후 프레임은 무시한다', () => {
  const gov = createGovernor({ tier: 2 });
  feed(gov, 16.7, 60);
  assert.deepEqual(feed(gov, 900, 50), [], '250ms가 넘는 간격은 무시');
  gov.resume();
  assert.deepEqual(feed(gov, 60, 19), [], '다시 시작한 직후 몇 프레임은 건너뛴다');
  assert.equal(gov.sample(Number.NaN), null);
  assert.equal(gov.sample(-5), null);
});
