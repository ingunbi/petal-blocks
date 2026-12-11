// 화질 단계와 프레임 시간 조절기입니다. 게임 규칙과는 관계가 없고, DOM 없이 시험할 수 있는 순수 계산입니다.
// 단계가 낮을수록 그리는 해상도와 꾸밈(배경 빛줄기·입자 수·화면 가장자리 빛 등)을 줄입니다.
// 판·타일·조각·미리보기·알림 글자처럼 놀이와 읽기에 필요한 것은 모든 단계에서 똑같이 그립니다.

// dpr: 그리는 해상도 상한(기기 픽셀 배율), ambient: 배경 입자·생물 비율, particles: 꽃잎·별 불꽃 수 비율, maxParticles: 한 화면 입자 상한,
// lights: 배경 빛 층(2 모두 움직임, 1 줄여서 움직임, 0 배경 그림에 고정으로 구워 둠), extras: 화면 가장자리 빛·판 유리 빛 띠 같은 꾸밈,
// cacheMB: 미리 그린 그림(오프스크린 캔버스)에 쓰는 메모리 상한, blur: 카드 뒤 배경 흐림(CSS)
export const TIERS = [
  { id: 0, name: 'lite', dpr: 1, ambient: 0.4, particles: 0.45, maxParticles: 140, lights: 0, extras: false, cacheMB: 14, blur: false },
  { id: 1, name: 'low', dpr: 1.5, ambient: 0.7, particles: 0.7, maxParticles: 240, lights: 1, extras: true, cacheMB: 22, blur: false },
  { id: 2, name: 'medium', dpr: 2, ambient: 1, particles: 1, maxParticles: 420, lights: 2, extras: true, cacheMB: 36, blur: true },
  { id: 3, name: 'high', dpr: 3, ambient: 1, particles: 1, maxParticles: 600, lights: 2, extras: true, cacheMB: 56, blur: true }
];
export const TOP_TIER = TIERS.length - 1;

export const isTier = value => Number.isInteger(value) && value >= 0 && value <= TOP_TIER;
export const tierOf = value => TIERS[isTier(value) ? value : 2];

// 처음 단계: 저장된 단계가 있으면 그대로, 없으면 값싼 단서(기기 픽셀 배율·코어 수·메모리)로 고릅니다.
// 3배 화면은 2배로 그려도 충분히 선명하므로 2단계에서 시작하고, 여유가 보이면 조절기가 천천히 올립니다.
export function initialTier({ saved = null, dpr = 1, cores = 0, memory = 0 } = {}) {
  if (isTier(saved)) return saved;
  let tier = TOP_TIER;
  if (dpr > 2) tier = 2;
  if ((cores > 0 && cores <= 4) || (memory > 0 && memory <= 4)) tier = Math.min(tier, 2);
  if ((cores > 0 && cores <= 2) || (memory > 0 && memory <= 2)) tier = Math.min(tier, 1);
  return tier;
}

// 프레임 시간 조절기: 최근 프레임 간격의 이동 평균을 보고, 느리면 빨리 한 단계 내리고 여유가 오래 이어지면 조심스럽게 올립니다.
// - 화면 주사율(60·120Hz, 저전력 30Hz)은 따로 잰 값(refresh)을 쓰고, 놀이 중 그보다 짧은 간격이 보이면 그쪽으로 고칩니다.
//   그래서 주사율 자체가 30Hz인 기기를 '느리다'고 오해하지 않고, 모르면 60Hz로 봅니다. 120Hz 화면도 60fps(16.7ms)면 충분하다고 봅니다.
// - 단계를 바꾼 직후와 다시 시작한 직후의 프레임은 건너뛰고(그림 다시 만들기), 250ms가 넘는 간격(탭 전환·멈춤)은 무시합니다.
// - 올렸다가 곧 다시 내려오면 다음 올리기까지 기다리는 시간을 세 배로 늘리고, 두 번 실패한 단계는 이번 실행에서 다시 오르지 않습니다(깜빡임 방지).
export function createGovernor({ tier = 2, min = 0, max = TOP_TIER, alpha = 0.1, slowFactor = 1.3, fastFactor = 1.12, downAfter = 800, upAfter = 8000, cooldown = 1500, warmup = 20 } = {}) {
  const g = {
    tier: Math.max(min, Math.min(max, tier)), min, max, ceiling: max,
    ema: 0, vsync: 0, slow: 0, fast: 0, wait: upAfter, rest: 0, skip: warmup, lastUp: -1, sinceUp: Infinity, fails: new Map(), changes: 0
  };
  const budget = () => Math.max(1000 / 60, g.vsync || 1000 / 60);
  function change(next) {
    if (next < g.tier) {
      // 올린 지 10초 안에 다시 내려오면 그 단계는 실패로 셉니다.
      if (g.lastUp === g.tier && g.sinceUp < 10000) {
        const count = (g.fails.get(g.tier) || 0) + 1;
        g.fails.set(g.tier, count);
        g.wait *= 3;
        if (count >= 2) g.ceiling = Math.min(g.ceiling, g.tier - 1);
      }
    } else {
      g.lastUp = next;
      g.sinceUp = 0;
    }
    g.tier = next;
    g.changes += 1;
    g.slow = 0;
    g.fast = 0;
    g.ema = 0;
    g.rest = cooldown;
    g.skip = warmup;
  }
  return {
    get tier() { return g.tier; },
    get state() { return { tier: g.tier, ema: g.ema, vsync: g.vsync, ceiling: g.ceiling, wait: g.wait, changes: g.changes }; },
    // 아무것도 그리지 않는 연속 프레임으로 잰 화면 주사율(ms)을 알려 줍니다(처음 화면·돌아왔을 때).
    refresh(ms) { if (ms >= 4 && ms <= 250) g.vsync = ms; },
    // 놀이 중 한 프레임의 간격(ms)을 넣습니다. 단계가 바뀌었으면 새 단계를 돌려주고, 아니면 null입니다.
    sample(ms) {
      if (!(ms > 0) || ms > 250) return null;
      g.sinceUp += ms;
      if (ms >= 4 && g.vsync && ms < g.vsync * 0.8) g.vsync = ms; // 놀이 중 더 짧은 간격이 보이면 주사율 추정을 고칩니다(느린 간격은 주사율로 보지 않음).
      if (g.skip > 0) { g.skip -= 1; return null; }
      g.ema = g.ema ? g.ema + (ms - g.ema) * alpha : ms;
      if (g.rest > 0) { g.rest -= ms; return null; }
      const limit = budget();
      if (g.ema > limit * slowFactor) {
        g.slow += ms;
        g.fast = 0;
        if (g.slow >= downAfter && g.tier > g.min) { change(g.tier - 1); return g.tier; }
      } else if (g.ema < limit * fastFactor) {
        g.fast += ms;
        g.slow = Math.max(0, g.slow - ms);
        if (g.fast >= g.wait && g.tier < Math.min(g.max, g.ceiling)) { change(g.tier + 1); return g.tier; }
      } else {
        g.slow = Math.max(0, g.slow - ms / 2);
        g.fast = Math.max(0, g.fast - ms / 2);
      }
      return null;
    },
    // 화면이 숨겨졌다 돌아오거나 놀이를 다시 시작할 때: 처음 몇 프레임은 다시 건너뜁니다.
    resume() { g.skip = warmup; g.ema = 0; g.slow = 0; g.fast = 0; }
  };
}
