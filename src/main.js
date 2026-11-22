import { canPlace, createGame, drainEvents, findPlacements, place } from './engine.js';
import { SIZE } from './shapes.js';
import { BOARD, CELL, W, dragCell, dragOrigin, layout, slotAt } from './layout.js';
import { addRing, burstPetals, celebrate, cellCenter, createFx, draw, drawThemeIcon, floatText, showCallout, updateFx, updateScene, view } from './renderer.js';
import { clearCallout, comboStyle, countUp, sweepDelay } from './motion.js';
import { createAudio } from './audio.js';
import { normalizeSeed } from './rng.js';
import { THEMES, isUnlocked, themeById, tileColors } from './themes.js';
import { loadSave, recordRun, writeSave } from './storage.js';

const $ = selector => document.querySelector(selector);
const params = new URLSearchParams(location.search);
const fixedSeed = params.has('seed') ? normalizeSeed(params.get('seed')) : null; // ?seed=숫자 로 같은 조각 순서를 다시 만날 수 있습니다.
const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

const storage = (() => { try { return window.localStorage; } catch { return null; } })();
let save = loadSave(storage);
const audio = createAudio();
let soundWanted = save.sound;

const canvas = $('#game');
const ctx = canvas.getContext('2d');
const stage = $('.stage');
const overlay = $('#overlay');
const panels = { intro: $('#intro-panel'), pause: $('#pause-panel'), result: $('#result-panel') };
const hint = $('#hint');
const announcer = $('#announcer');
const el = { score: $('#score'), best: $('#best'), combo: $('#combo'), comboN: $('#combo-n'), pause: $('#pause-button'), sound: $('#sound-button') };

const TIPS = [
  '큰 조각은 빈 줄이 넓을 때 먼저 놓아 보세요.',
  '줄을 이어서 지우면 콤보 배수가 올라가요. 세 번 안에 다시 지워 보세요.',
  '한 칸짜리 빈 구멍을 만들지 않으면 오래 버텨요.',
  '손가락 위로 떠오른 조각을 보면서 놓을 자리를 맞춰요.'
];

let game;
let fx = createFx();
let ui = 'intro'; // intro → playing ⇄ paused → over
let drag = null;
let resultShown = false;
let shownScore = 0;
let lastBest = -1;
let lastCombo = -1;
let lastDry = -1;
let lastPlace = null; // 줄 지우기 빛줄기가 시작되는 자리(방금 놓은 조각의 가운데)
let bestCheered = false; // 한 판에 한 번만 '최고 기록 경신'을 띄웁니다.
let resultCount = null; // 결과 점수 올라가기 연출
const OVER_DELAY = reducedMotion ? 1.0 : 1.6; // 판이 잿빛으로 바뀌는 연출을 본 뒤 결과를 띄웁니다.

const theme = () => themeById(save.theme);

// 화면 요소를 잠깐 튕기는 연출입니다(움직임 줄이기 설정에서는 하지 않습니다).
function bounce(node, keyframes, duration = 280) {
  if (reducedMotion || !node?.animate) return;
  try { node.animate(keyframes, { duration, easing: 'cubic-bezier(.2,1.4,.4,1)' }); } catch { /* 지원하지 않는 환경에서는 건너뜁니다. */ }
}

// ---------- 화면 상태 ----------
function setPanel(name) {
  overlay.hidden = !name;
  for (const [key, node] of Object.entries(panels)) node.hidden = key !== name;
  overlay.dataset.panel = name || '';
  if (name) (panels[name].querySelector('button:not([aria-disabled="true"])') || panels[name]).focus?.({ preventScroll: true });
}

function announce(text) {
  announcer.textContent = '';
  requestAnimationFrame(() => { announcer.textContent = text; });
}

function applyTheme() {
  const t = theme();
  stage.style.background = `linear-gradient(180deg, ${t.bg[0]}, ${t.bg[1]})`;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', t.bg[0]);
}

function syncHud(dt) {
  const target = game.score;
  if (shownScore !== target) {
    shownScore = reducedMotion || target < shownScore ? target : Math.min(target, shownScore + Math.max(1, Math.ceil((target - shownScore) * Math.min(1, dt * 9))));
    el.score.textContent = String(shownScore);
  }
  const best = Math.max(save.best, game.score);
  if (best !== lastBest) { lastBest = best; el.best.textContent = String(best); }
  const combo = game.streak >= 2 ? game.streak : 0;
  if (combo !== lastCombo) {
    if (combo > lastCombo && lastCombo >= 0) bounce(el.combo, [{ transform: 'scale(1)' }, { transform: 'scale(1.28)' }, { transform: 'scale(1)' }], 360);
    lastCombo = combo;
    el.combo.hidden = combo === 0;
    el.comboN.textContent = String(combo);
    el.combo.dataset.level = String(comboStyle(combo).level);
  }
  if (game.dry !== lastDry) { lastDry = game.dry; el.combo.dataset.dry = String(Math.min(2, game.dry)); }
}

function newRun() {
  game = createGame({ seed: fixedSeed ?? normalizeSeed(null) });
  fx = createFx();
  fx.dealAt = fx.t;
  drag = null;
  resultShown = false;
  resultCount = null;
  lastPlace = null;
  bestCheered = false;
  shownScore = 0;
  lastBest = lastCombo = lastDry = -1;
  el.score.textContent = '0';
  hint.hidden = true;
  drainEvents(game);
  syncHud(0);
}

function beginPlay() {
  wakeAudio();
  ui = 'playing';
  setPanel(null);
  hint.hidden = game.moves > 0;
  fx.dealAt = fx.t;
  canvas.focus({ preventScroll: true });
}

function restart() {
  newRun();
  beginPlay();
}

function pause() {
  if (ui !== 'playing' || game.phase !== 'playing') return;
  drag = null;
  ui = 'paused';
  setPanel('pause');
}

function resume() {
  if (ui !== 'paused') return;
  ui = 'playing';
  setPanel(null);
  canvas.focus({ preventScroll: true });
}

function showResult() {
  if (resultShown) return;
  resultShown = true;
  ui = 'over';
  const score = game.score;
  const outcome = recordRun(save, { score, lines: game.lines, bestStreak: game.bestStreak });
  save = outcome.save;
  writeSave(storage, save);
  const record = outcome.newBest && score > 0;
  $('#result-title').textContent = record ? '새 기록!' : score < 300 ? '다음엔 더 멀리!' : score < 1500 ? '좋은 솜씨예요!' : '꽃밭의 달인!';
  panels.result.classList.toggle('is-record', record);
  $('#result-score').classList.remove('is-done');
  $('#result-score').textContent = reducedMotion ? String(score) : '0';
  resultCount = reducedMotion ? null : { target: score, elapsed: 0 };
  fx.coverAt = fx.t;
  if (record && !reducedMotion) celebrate(fx, [...theme().tiles, '#ffd54a']);
  $('#result-best').textContent = String(save.best);
  $('#result-lines').textContent = String(game.lines);
  $('#result-combo').textContent = String(game.bestStreak);
  $('#result-note').textContent = outcome.unlocked.length
    ? `새 꽃밭이 열렸어요: ${outcome.unlocked.map(item => item.name).join(', ')}! 처음 화면의 꽃밭 고르기에서 바꿀 수 있어요.`
    : TIPS[game.moves % TIPS.length];
  if (outcome.newBest && score > 0) audio.play('best');
  setPanel('result');
  announce(`놓을 곳이 없어요. ${score}점. 최고 기록 ${save.best}점.`);
  renderThemes();
}

// ---------- 꽃밭 고르기 ----------
function renderThemes() {
  const list = $('#theme-list');
  list.textContent = '';
  for (const item of THEMES) {
    const unlocked = isUnlocked(item.id, save.linesTotal);
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'theme';
    button.dataset.id = item.id;
    button.dataset.cost = unlocked ? '' : `${item.cost}줄`;
    button.setAttribute('aria-pressed', String(save.theme === item.id));
    button.setAttribute('aria-disabled', String(!unlocked));
    button.setAttribute('aria-label', unlocked ? item.name : `${item.name}, 지운 줄 ${item.cost}개 필요`);
    const icon = document.createElement('canvas');
    icon.width = 96; icon.height = 96;
    const c = icon.getContext('2d');
    c.scale(2, 2);
    if (!unlocked) c.globalAlpha = 0.3;
    drawThemeIcon(c, item, 48);
    const label = document.createElement('span');
    label.textContent = item.name;
    button.append(icon, label);
    button.addEventListener('click', () => {
      if (!isUnlocked(item.id, save.linesTotal)) { $('#theme-note').textContent = `${item.name}은(는) 줄을 ${item.cost}개 지우면 열려요. 지금까지 ${save.linesTotal}개 지웠어요.`; return; }
      save = { ...save, theme: item.id };
      writeSave(storage, save);
      $('#theme-note').textContent = `${item.name}에서 놀아요!`;
      applyTheme();
      renderThemes();
    });
    list.append(button);
  }
}

// ---------- 효과·소리 ----------
function handleEvents() {
  const t = theme();
  const lay = layout(view.H);
  for (const event of drainEvents(game)) {
    if (event.type === 'place') {
      const { piece } = event;
      piece.cells.forEach(([r, c], i) => fx.pops.push({ row: event.row + r, col: event.col + c, t0: fx.t, delay: i * 0.014 }));
      lastPlace = { row: event.row + (piece.h - 1) / 2, col: event.col + (piece.w - 1) / 2 };
      fx.bumpAt = fx.t;
      if (!reducedMotion) {
        const center = cellCenter(lastPlace.row, lastPlace.col);
        addRing(fx, center.x, center.y, { color: tileColors(t, piece.color).hi, r0: CELL * 0.5, r1: CELL * (0.8 + Math.max(piece.w, piece.h) * 0.3), life: 0.36, width: 3.5 });
      }
      audio.play('place');
    } else if (event.type === 'clear') {
      const cx = event.cells.reduce((sum, cell) => sum + cell.col, 0) / event.cells.length;
      const cy = event.cells.reduce((sum, cell) => sum + cell.row, 0) / event.cells.length;
      const origin = lastPlace || { row: cy, col: cx };
      const beamColor = event.streak >= 2 ? comboStyle(event.streak).color : t.accent;
      fx.beams.push({ rows: event.rows, cols: event.cols, origin, t0: fx.t, color: beamColor });
      for (const cell of event.cells) {
        const { x, y } = cellCenter(cell.row, cell.col);
        const delay = sweepDelay(cell, event.rows, event.cols, origin);
        fx.clearing.push({ x: x - CELL / 2, y: y - CELL / 2, color: cell.color, t0: fx.t, delay, spin: (Math.random() - 0.5) * 2.4 });
        fx.pending.push({ at: fx.t + delay + 0.08, x, y, color: tileColors(t, cell.color).hi, count: reducedMotion ? 1 : 3, options: { speed: 120 + event.lines * 25, up: 110, gravity: 300, life: 0.85 } });
      }
      fx.flare = Math.min(1, 0.45 + event.lines * 0.18);
      // 알림 글자는 지운 줄 근처에 띄우되 화면 밖으로 나가지 않게 둡니다.
      const center = cellCenter(cy, cx);
      const x = Math.max(110, Math.min(W - 110, center.x));
      const y = Math.max(lay.boardY + 46, Math.min(lay.boardY + BOARD - 60, center.y));
      const praise = clearCallout(event.lines);
      if (event.streak >= 2) {
        const style = comboStyle(event.streak);
        showCallout(fx, style.label, { sub: [praise, `+${event.bonus}`].filter(Boolean).join(' '), x, y, color: style.color, size: style.size, life: 1.25 });
      } else if (praise) {
        showCallout(fx, praise, { sub: `+${event.bonus}`, x, y, color: t.accent, size: 30 + event.lines * 2, life: 1.15 });
      } else {
        floatText(fx, `+${event.bonus}`, center.x, center.y, { color: t.accent, size: 26 });
      }
      if (event.lines >= 2) fx.shake = Math.min(0.4, 0.12 * event.lines);
      bounce(el.score, [{ transform: 'scale(1)' }, { transform: `scale(${1.1 + Math.min(0.15, event.lines * 0.04)})` }, { transform: 'scale(1)' }], 320);
      audio.play('clear', { streak: event.streak, lines: event.lines });
      announce(`${event.lines}줄 지웠어요${event.streak >= 2 ? `. 콤보 ${event.streak}` : ''}`);
    } else if (event.type === 'allclear') {
      const center = cellCenter(3.5, 3.5);
      fx.callouts.forEach(item => { item.y = lay.boardY + BOARD * 0.68; }); // 콤보 알림은 아래로 비켜 둡니다.
      showCallout(fx, '모두 비웠어요!', { sub: `+${event.bonus}`, x: center.x, y: lay.boardY + BOARD * 0.3, color: '#ffffff', size: 34, life: 1.9, replace: false });
      fx.allClearAt = fx.t;
      fx.flare = 1;
      for (let i = 0; i < 4; i += 1) burstPetals(fx, center.x + (Math.random() - 0.5) * 200, center.y + (Math.random() - 0.5) * 160, tileColors(t, 1 + i).hi, reducedMotion ? 4 : 14, { speed: 220, life: 1.1 });
      if (!reducedMotion) celebrate(fx, t.tiles.map((_, i) => tileColors(t, i + 1).hi), 36);
      fx.shake = 0.35;
      audio.play('allclear');
      announce('판을 모두 비웠어요');
    } else if (event.type === 'deal') {
      fx.dealAt = fx.t;
    } else if (event.type === 'over') {
      fx.overAt = fx.t;
      audio.play('over');
    }
  }
  if (!bestCheered && save.best > 0 && game.score > save.best) {
    bestCheered = true;
    floatText(fx, '최고 기록 경신!', W / 2, lay.boardY - 22, { color: '#ffd54a', size: 20, life: 1.7, rise: 16 });
    if (!reducedMotion) burstPetals(fx, W / 2, lay.boardY - 22, '#ffd54a', 10, { speed: 160, up: 60, life: 0.9 });
    bounce(el.best.parentElement, [{ transform: 'scale(1)' }, { transform: 'scale(1.25)' }, { transform: 'scale(1)' }], 420);
  }
}

// 놓지 못한 조각이 손가락 아래에서 트레이로 튕기듯 돌아갑니다.
function returnPiece(from) {
  const piece = drag && game.tray[drag.slot];
  if (!piece) return;
  const origin = from || dragOrigin(piece, drag.x, drag.y);
  fx.returns.push({ slot: drag.slot, uid: piece.uid, x: origin.x, y: origin.y, t0: fx.t });
}

function wakeAudio() {
  if (soundWanted && !audio.enabled) audio.setEnabled(true);
}

function updateSoundButton() {
  el.sound.setAttribute('aria-pressed', String(soundWanted));
  el.sound.setAttribute('aria-label', soundWanted ? '소리 끄기' : '소리 켜기');
  el.sound.title = soundWanted ? '소리 끄기 (M)' : '소리 켜기 (M)';
}

function toggleSound() {
  soundWanted = !soundWanted;
  audio.setEnabled(soundWanted);
  soundWanted = audio.enabled || !soundWanted ? soundWanted : false; // 오디오를 쓸 수 없는 환경이면 켜짐으로 두지 않습니다.
  save = { ...save, sound: soundWanted };
  writeSave(storage, save);
  updateSoundButton();
  if (soundWanted) audio.play('pick');
  announce(soundWanted ? '소리를 켰어요' : '소리를 껐어요');
}

// ---------- 조각 놓기 ----------
function aim(x, y) {
  const piece = game.tray[drag.slot];
  const cell = dragCell(layout(view.H), piece, x, y);
  drag.x = x; drag.y = y; drag.row = cell.row; drag.col = cell.col;
  drag.valid = canPlace(game.grid, piece, cell.row, cell.col);
}

function dropPiece() {
  const { slot, row, col, mode } = drag;
  if (!place(game, slot, row, col).ok) { audio.play('nope'); if (mode !== 'key') drag = null; return false; } // 키보드는 고른 조각을 그대로 둡니다.
  drag = null;
  hint.hidden = true;
  handleEvents();
  if (mode === 'key') pickByKey(game.tray.findIndex(Boolean), row, col);
  return true;
}

// ---------- 포인터(마우스·터치) 입력 ----------
function toLogical(event) {
  const rect = canvas.getBoundingClientRect();
  return { x: ((event.clientX - rect.left) * W) / rect.width, y: ((event.clientY - rect.top) * view.H) / rect.height };
}

canvas.addEventListener('pointerdown', event => {
  if (event.button !== undefined && event.button > 0) return;
  if (ui !== 'playing' || game.phase !== 'playing' || (drag && drag.mode === 'pointer')) return;
  const { x, y } = toLogical(event);
  const slot = slotAt(layout(view.H), x, y);
  if (slot < 0 || !game.tray[slot]) return;
  wakeAudio();
  drag = { slot, mode: 'pointer', id: event.pointerId, x, y, row: 0, col: 0, valid: false, startX: x, startY: y, t0: fx.t };
  aim(x, y);
  hint.hidden = true;
  audio.play('pick');
  try { canvas.setPointerCapture(event.pointerId); } catch { /* 일부 환경에서는 캡처를 지원하지 않습니다. */ }
});
canvas.addEventListener('pointermove', event => {
  if (!drag || drag.mode !== 'pointer' || event.pointerId !== drag.id) return;
  const { x, y } = toLogical(event);
  aim(x, y);
});
canvas.addEventListener('pointerup', event => {
  if (!drag || drag.mode !== 'pointer' || event.pointerId !== drag.id) return;
  const { x, y } = toLogical(event);
  aim(x, y);
  const moved = Math.hypot(x - drag.startX, y - drag.startY) > 12;
  if (drag.valid) dropPiece();
  else { if (moved) audio.play('nope'); returnPiece(); drag = null; }
});
canvas.addEventListener('pointercancel', () => { if (drag?.mode === 'pointer') { returnPiece(); drag = null; } });
canvas.addEventListener('contextmenu', event => event.preventDefault());

// ---------- 키보드 입력 ----------
// 1·2·3으로 조각을 고르고 방향키로 옮긴 뒤 Enter·Space로 놓습니다.
function pickByKey(slot, nearRow = 3, nearCol = 3) {
  const piece = game.tray[slot];
  if (!piece || game.phase !== 'playing') { drag = null; return; }
  const spots = findPlacements(game.grid, piece);
  const spot = spots.length
    ? spots.reduce((best, item) => (Math.hypot(item.row - nearRow, item.col - nearCol) < Math.hypot(best.row - nearRow, best.col - nearCol) ? item : best))
    : { row: Math.min(nearRow, SIZE - piece.h), col: Math.min(nearCol, SIZE - piece.w) };
  drag = { slot, mode: 'key', row: spot.row, col: spot.col, valid: canPlace(game.grid, piece, spot.row, spot.col), x: 0, y: 0, t0: fx.t };
  audio.play('pick');
}

function moveByKey(dr, dc) {
  if (!drag) { const first = game.tray.findIndex(Boolean); if (first >= 0) pickByKey(first); return; }
  const piece = game.tray[drag.slot];
  drag.row = Math.max(0, Math.min(SIZE - piece.h, drag.row + dr));
  drag.col = Math.max(0, Math.min(SIZE - piece.w, drag.col + dc));
  drag.valid = canPlace(game.grid, piece, drag.row, drag.col);
}

const KEY_MOVES = { ArrowUp: [-1, 0], w: [-1, 0], W: [-1, 0], ArrowDown: [1, 0], s: [1, 0], S: [1, 0], ArrowLeft: [0, -1], a: [0, -1], A: [0, -1], ArrowRight: [0, 1], d: [0, 1], D: [0, 1] };

window.addEventListener('keydown', event => {
  if (event.metaKey || event.ctrlKey || event.altKey) return;
  const key = event.key;
  const onButton = event.target instanceof Element && event.target.closest('button');
  const playing = ui === 'playing' && game.phase === 'playing';
  if (playing && KEY_MOVES[key]) {
    event.preventDefault();
    moveByKey(...KEY_MOVES[key]);
  } else if (playing && (key === '1' || key === '2' || key === '3')) {
    pickByKey(Number(key) - 1);
  } else if (playing && drag?.mode === 'key' && (key === 'Enter' || key === ' ') && !onButton) {
    event.preventDefault();
    dropPiece();
  } else if (key === 'p' || key === 'P' || key === 'Escape') {
    if (playing && drag?.mode === 'key' && key === 'Escape') {
      const lay = layout(view.H);
      returnPiece({ x: lay.boardX + drag.col * CELL, y: lay.boardY + drag.row * CELL });
      drag = null;
    }
    else if (ui === 'paused') resume(); else pause();
  } else if (key === 'm' || key === 'M') {
    toggleSound();
  } else if ((key === 'Enter' || key === ' ') && !onButton) {
    event.preventDefault();
    if (ui === 'intro') beginPlay(); else if (ui === 'over') restart(); else if (ui === 'paused') resume();
  } else if ((key === 'r' || key === 'R') && (ui === 'over' || ui === 'paused')) {
    restart();
  }
});

$('#start-button').addEventListener('click', beginPlay);
$('#resume-button').addEventListener('click', resume);
$('#pause-restart-button').addEventListener('click', restart);
$('#restart-button').addEventListener('click', restart);
el.pause.addEventListener('click', () => { if (ui === 'paused') resume(); else pause(); });
el.sound.addEventListener('click', toggleSound);
document.addEventListener('visibilitychange', () => { if (document.hidden) pause(); });

// ---------- 화면 맞춤·루프 ----------
function resize() {
  const rect = canvas.getBoundingClientRect();
  if (rect.width < 1 || rect.height < 1) return false; // 아직 배치되지 않았거나 숨겨진 상태에서는 그리지 않습니다.
  const ratio = Math.min(window.devicePixelRatio || 1, 3);
  const width = Math.max(1, Math.round(rect.width * ratio));
  const height = Math.max(1, Math.round(rect.height * ratio));
  if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; }
  view.H = Math.min(800, Math.max(640, (W * rect.height) / rect.width)); // 가로 배율 기준으로 논리 높이를 정합니다.
  const scale = width / W;
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  return true;
}

// 결과 점수가 0부터 올라가고, 다 오르면 한 번 튕깁니다.
function stepResult(dt) {
  if (!resultCount) return;
  resultCount.elapsed += dt;
  const node = $('#result-score');
  const value = countUp(resultCount.target, resultCount.elapsed - 0.3, 0.9);
  node.textContent = String(value);
  if (value === resultCount.target && resultCount.elapsed > 0.3) {
    resultCount = null;
    node.classList.add('is-done');
  }
}

function tick(dt) {
  if (ui !== 'paused') {
    handleEvents();
    updateFx(fx, dt);
  }
  updateScene(dt, theme(), reducedMotion);
  if (resize()) draw(ctx, game, fx, { theme: theme(), drag, reducedMotion });
  syncHud(dt);
  if (ui === 'playing' && game.phase === 'over' && fx.overAt !== null && fx.t - fx.overAt > OVER_DELAY) showResult();
  stepResult(dt);
}

let last = performance.now();
function frame(now) {
  const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
  last = now;
  tick(dt);
  requestAnimationFrame(frame);
}

newRun();
applyTheme();
renderThemes();
updateSoundButton();
setPanel('intro');
requestAnimationFrame(frame);

if (params.has('debug')) {
  // 확인용: 같은 처리 경로로 조각을 놓아 볼 수 있습니다.
  window.__petalBlocks = {
    get game() { return game; }, get save() { return save; }, get fx() { return fx; }, get drag() { return drag; },
    placeAt(slot, row, col) { drag = { slot, mode: 'debug', row, col, valid: true, x: 0, y: 0 }; return dropPiece(); },
    // 화면이 숨겨져 프레임이 멈춘 상태에서도 연출을 확인할 수 있도록 시간을 직접 흘립니다.
    advance(seconds = 0.5) { for (let s = 0; s < seconds; s += 1 / 60) tick(1 / 60); return fx.t; }
  };
}
