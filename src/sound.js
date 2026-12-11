// 소리 장치(audio.js + music.js, 압축 전 약 38kB)를 첫 화면과 따로 불러옵니다.
// 처음 화면을 그리는 데는 필요 없으므로, 첫 사용자 조작 때(소리를 켠 사람은 첫 화면을 그린 뒤 한가할 때 미리) 상대 경로로 불러옵니다.
// 불러오기 전에 정한 설정(꽃밭·음악·화면 상태·콤보·숨김)은 모아 두었다가 그대로 넘기고, 그 사이의 효과음은 조용히 건너뜁니다.
// iOS는 사용자 조작 안에서 오디오 컨텍스트를 만들고 깨워야 하므로, 아직 불러오는 중이면 컨텍스트만 먼저 만들어 넘깁니다.
// 불러오기·소리 오류는 게임을 멈추지 않습니다.
export function createLazyAudio(load = () => import('./audio.js'), win = typeof window !== 'undefined' ? window : null) {
  const Ctor = win ? win.AudioContext || win.webkitAudioContext : null;
  const want = { enabled: false, music: true, theme: 'garden', scene: 'title', fromTop: false, combo: 0, hidden: false };
  let real = null;
  let loading = null;
  let early = null; // 불러오기 전 사용자 조작 안에서 만든 컨텍스트

  const safely = fn => { try { return fn(); } catch { return undefined; } };

  // 사용자 조작 안에서: 컨텍스트를 만들고 무음 버퍼로 깨웁니다(iOS).
  function prime() {
    if (real || early || !Ctor) return;
    safely(() => {
      early = new Ctor({ latencyHint: 'interactive' });
      early.resume?.().catch?.(() => {});
      const src = early.createBufferSource();
      src.buffer = early.createBuffer(1, 1, 22050);
      src.connect(early.destination);
      src.start(0);
    });
  }

  function apply(audio) {
    safely(() => {
      audio.setTheme(want.theme);
      audio.setMusic(want.music);
      audio.setHidden(want.hidden);
      if (want.enabled) audio.setEnabled(true);
      audio.setScene(want.scene, { fromTop: want.fromTop });
      audio.setCombo(want.combo);
    });
  }

  function preload() {
    if (!loading) {
      loading = Promise.resolve()
        .then(load)
        .then(mod => {
          real = mod.createAudio({ context: early });
          apply(real);
          return real;
        })
        .catch(() => null);
    }
    return loading;
  }

  return {
    preload,
    get loaded() { return Boolean(real); },
    get enabled() { return real ? real.enabled : want.enabled; },
    get musicEnabled() { return want.music; },
    get context() { return real ? real.context : early; },
    get state() { return real ? real.state : { scene: want.scene, streak: want.combo, theme: want.theme, playing: false, step: 0, timer: false, loading: Boolean(loading) }; },
    unlock() {
      if (!want.enabled) return false;
      if (real) return safely(() => real.unlock()) ?? false;
      prime();
      preload();
      return Boolean(Ctor);
    },
    setEnabled(value) {
      want.enabled = Boolean(value) && Boolean(Ctor);
      if (real) { safely(() => real.setEnabled(want.enabled)); want.enabled = real.enabled; return want.enabled; }
      if (want.enabled) { prime(); preload(); }
      return want.enabled;
    },
    setMusic(value) { want.music = Boolean(value); if (real) safely(() => real.setMusic(want.music)); return want.music; },
    setTheme(id) { want.theme = id; if (real) safely(() => real.setTheme(id)); },
    setScene(next, { fromTop = false } = {}) {
      if (real) { want.scene = next; safely(() => real.setScene(next, { fromTop })); return; }
      if (want.scene !== next || fromTop) want.fromTop = fromTop || (want.fromTop && want.scene === next);
      want.scene = next;
      if (next !== 'play') want.combo = 0;
    },
    setCombo(value) { want.combo = Math.max(0, Math.floor(value) || 0); if (real) safely(() => real.setCombo(want.combo)); },
    setHidden(value) { want.hidden = Boolean(value); if (real) safely(() => real.setHidden(want.hidden)); },
    play(name, arg, delay = 0) { if (real) safely(() => real.play(name, arg, delay)); }
  };
}
