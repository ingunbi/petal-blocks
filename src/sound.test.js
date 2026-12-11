import test from 'node:test';
import assert from 'node:assert/strict';
import { createLazyAudio } from './sound.js';

class FakeContext {
  constructor() { FakeContext.made += 1; this.state = 'suspended'; }
  resume() { this.state = 'running'; return Promise.resolve(); }
  createBuffer() { return {}; }
  createBufferSource() { return { connect() {}, start() { FakeContext.unlocked += 1; } }; }
  get destination() { return {}; }
}
const fakeWindow = () => { FakeContext.made = 0; FakeContext.unlocked = 0; return { AudioContext: FakeContext }; };

// 진짜 소리 장치 대신 불린 순서를 기록하는 가짜 장치
function fakeModule(log, { failPlay = false } = {}) {
  return {
    createAudio({ context }) {
      log.push(['create', context instanceof FakeContext]);
      let enabled = false;
      return {
        get enabled() { return enabled; },
        get context() { return context; },
        get state() { return { real: true }; },
        unlock() { log.push(['unlock']); return true; },
        setEnabled(value) { enabled = Boolean(value); log.push(['enabled', enabled]); return enabled; },
        setMusic(value) { log.push(['music', value]); },
        setTheme(id) { log.push(['theme', id]); },
        setScene(scene, options) { log.push(['scene', scene, Boolean(options?.fromTop)]); },
        setCombo(n) { log.push(['combo', n]); },
        setHidden(value) { log.push(['hidden', value]); },
        play(name) { if (failPlay) throw new Error('소리 실패'); log.push(['play', name]); }
      };
    }
  };
}

test('소리 장치는 처음에 불러오지 않고, 그 사이의 설정을 모아 두었다가 그대로 넘긴다', async () => {
  const log = [];
  let loads = 0;
  const audio = createLazyAudio(() => { loads += 1; return Promise.resolve(fakeModule(log)); }, fakeWindow());
  audio.setTheme('ocean');
  audio.setMusic(false);
  audio.setScene('play', { fromTop: true });
  audio.setCombo(4);
  audio.play('pick'); // 불러오기 전 효과음은 조용히 건너뜁니다.
  assert.equal(loads, 0, '사용자 조작 전에는 불러오지 않는다');
  assert.equal(audio.enabled, false);
  assert.equal(audio.setEnabled(true), true, '오디오를 쓸 수 있으면 켜짐');
  assert.equal(FakeContext.made, 1, '사용자 조작 안에서 컨텍스트를 먼저 만든다(iOS)');
  assert.equal(FakeContext.unlocked, 1, '무음 버퍼로 깨운다');
  const real = await audio.preload();
  assert.ok(real);
  assert.equal(loads, 1, '한 번만 불러온다');
  assert.deepEqual(log, [['create', true], ['theme', 'ocean'], ['music', false], ['hidden', false], ['enabled', true], ['scene', 'play', true], ['combo', 4]]);
  audio.play('place');
  audio.setCombo(5);
  assert.deepEqual(log.slice(-2), [['play', 'place'], ['combo', 5]], '불러온 뒤에는 바로 전달');
  assert.equal(audio.enabled, true);
  assert.equal(audio.unlock(), true);
});

test('오디오가 없는 환경이면 켜지지 않고, 불러오기·소리 오류는 게임을 멈추지 않는다', async () => {
  const none = createLazyAudio(() => Promise.reject(new Error('없음')), {});
  assert.equal(none.setEnabled(true), false, 'AudioContext가 없으면 꺼짐');
  assert.equal(none.unlock(), false);
  const failing = createLazyAudio(() => Promise.reject(new Error('네트워크')), fakeWindow());
  assert.equal(failing.setEnabled(true), true);
  assert.equal(await failing.preload(), null, '불러오기 실패는 null');
  assert.doesNotThrow(() => { failing.play('clear'); failing.setScene('over'); failing.setHidden(true); });
  const log = [];
  const noisy = createLazyAudio(() => Promise.resolve(fakeModule(log, { failPlay: true })), fakeWindow());
  await noisy.preload();
  assert.doesNotThrow(() => noisy.play('clear'), '효과음 오류는 삼킨다');
});

test('소리를 끈 사람은 켜기 전까지 컨텍스트를 만들지 않는다', async () => {
  const log = [];
  const audio = createLazyAudio(() => Promise.resolve(fakeModule(log)), fakeWindow());
  assert.equal(audio.unlock(), false, '꺼져 있으면 깨우지 않는다');
  assert.equal(FakeContext.made, 0);
  await audio.preload(); // 미리 불러와도
  assert.equal(audio.enabled, false, '켜지지 않는다');
  assert.ok(!log.some(([name]) => name === 'enabled'), '켜기를 보내지 않는다');
  audio.setHidden(true);
  assert.deepEqual(log.at(-1), ['hidden', true]);
});
