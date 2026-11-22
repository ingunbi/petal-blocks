import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CLEAR_STEPS, MAJOR, SECTIONS, SONG_BARS, STEPS_PER_BAR, THEME_MUSIC, chimeBase, chordTones, clearNotes, comboBrightness, jitter, layersFor,
  midiToFreq, musicFor, panFor, songAt, stepDuration, swingOffset, voiceInRange
} from './music.js';
import { THEMES } from './themes.js';

test('박자 계산: 16분음표 길이와 음 높이 주파수가 맞다', () => {
  assert.equal(stepDuration(120), 0.125);
  assert.equal(stepDuration(60), 0.25);
  assert.equal(midiToFreq(69), 440);
  assert.ok(Math.abs(midiToFreq(81) - 880) < 1e-9, '한 옥타브 위는 두 배');
});

test('곡은 네 부분(A·B·A′·C)으로 이어지고 끝나면 처음으로 돌아간다', () => {
  assert.deepEqual(SECTIONS.map(section => section.name), ['A', 'B', 'A2', 'C']);
  assert.equal(SONG_BARS, 28);
  assert.equal(songAt(0).section, 'A');
  assert.equal(songAt(8 * STEPS_PER_BAR).section, 'B');
  assert.equal(songAt(16 * STEPS_PER_BAR).section, 'A2');
  assert.equal(songAt(24 * STEPS_PER_BAR + 5).section, 'C');
  assert.equal(songAt(24 * STEPS_PER_BAR).calm, true, 'C는 쉬어 가는 부분이다');
  const loop = SONG_BARS * STEPS_PER_BAR;
  assert.deepEqual(songAt(loop + 37), songAt(37), '곡 끝에서 처음으로 돌아간다');
  assert.equal(songAt(-5).songBar, 0, '음수 칸은 처음으로 본다');
  assert.equal(songAt(19).stepInBar, 3);
});

test('가락은 마디 안에 들어가고 모두 장조 음계의 음이다', () => {
  const scale = new Set([0, 2, 4, 5, 7, 9, 11]);
  for (const section of SECTIONS) {
    assert.equal(section.melody.length, section.chords.length, `${section.name}: 마디 수가 화음 수와 같다`);
    for (const bar of section.melody) {
      let end = 0;
      for (const [start, len, pitch] of bar) {
        assert.ok(start >= end, `${section.name}: 음이 겹치지 않는다`);
        assert.ok(start + len <= STEPS_PER_BAR, `${section.name}: 마디를 넘지 않는다`);
        assert.ok(scale.has(((pitch % 12) + 12) % 12), `${section.name}: ${pitch}는 음계 안의 음`);
        end = start + len;
      }
    }
  }
  assert.notDeepEqual(SECTIONS[0].melody, SECTIONS[1].melody, 'A와 B의 가락이 다르다');
  assert.notDeepEqual(SECTIONS[0].melody[7], SECTIONS[2].melody[7], 'A′는 끝마디가 다르게 끝난다');
});

test('화음 구성음과 음역 맞추기', () => {
  assert.deepEqual(chordTones([0, 'M']), [0, 4, 7]);
  assert.deepEqual(chordTones([9, 'm']), [9, 12, 16]);
  const voiced = voiceInRange([0, 4, 7, 21], 53);
  for (const midi of voiced) assert.ok(midi >= 53 && midi < 65, `${midi}는 음역 안`);
  assert.deepEqual(voiced, [...voiced].sort((a, b) => a - b));
});

test('꽃밭마다 음악 설정이 있고 모르는 꽃밭은 밤 정원 음악을 쓴다', () => {
  for (const theme of THEMES) {
    const tm = THEME_MUSIC[theme.id];
    assert.ok(tm, `${theme.id}: 음악 설정`);
    assert.ok(tm.bpm >= 70 && tm.bpm <= 110, `${theme.id}: 차분한 빠르기`);
  }
  assert.equal(musicFor('없음'), THEME_MUSIC.garden);
  assert.equal(new Set(Object.values(THEME_MUSIC).map(tm => tm.lead)).size, 4, '꽃밭마다 가락 악기가 다르다');
});

test('콤보가 오를수록 음악 층이 더해지고 줄지 않는다', () => {
  const names = ['pad', 'bass', 'lead', 'shaker', 'arp', 'drums', 'bells'];
  let prev = layersFor(0);
  assert.equal(prev.arp, 0);
  assert.equal(prev.drums, 0);
  for (let n = 1; n <= 12; n += 1) {
    const now = layersFor(n);
    for (const name of names) assert.ok(now[name] >= prev[name], `콤보 ${n}: ${name} 층이 줄지 않는다`);
    prev = now;
  }
  assert.equal(layersFor(2).arp, 1);
  assert.equal(layersFor(4).drums, 1);
  assert.equal(layersFor(6).bells, 1);
  const title = layersFor(9, 'title');
  assert.equal(title.drums + title.arp + title.shaker, 0, '처음 화면 음악은 조용하다');
  assert.deepEqual(layersFor('x'), layersFor(0), '이상한 값은 콤보 0으로 본다');
});

test('줄 지우기 효과음은 콤보가 이어질수록 높은 음에서 시작하고 줄이 많을수록 음이 늘어난다', () => {
  let prevFirst = -1;
  for (let streak = 1; streak <= CLEAR_STEPS + 1; streak += 1) {
    const notes = clearNotes(streak, 1);
    assert.ok(notes[0] > prevFirst, `콤보 ${streak}: 시작음이 올라간다`);
    prevFirst = notes[0];
    for (let i = 1; i < notes.length; i += 1) assert.ok(notes[i] > notes[i - 1], '음이 차례로 오른다');
  }
  assert.deepEqual(clearNotes(30, 1), clearNotes(CLEAR_STEPS + 1, 1), '아주 긴 콤보에서는 더 오르지 않는다');
  assert.equal(clearNotes(1, 1).length, 3);
  assert.equal(clearNotes(1, 2).length, 4);
  assert.equal(clearNotes(1, 9).length, 6, '음 개수에는 상한이 있다');
  for (const step of clearNotes(99, 99)) assert.ok(MAJOR.includes(step), '모두 음계 안의 음');
  assert.ok(comboBrightness(1) === 0 && comboBrightness(20) === 1);
});

test('효과음 바탕음은 꽃밭의 조 이름음이고 F4~E5 사이에 있다', () => {
  for (const key of [-5, 0, 2, 5, 7, 11, 12]) {
    const base = chimeBase(key);
    assert.ok(base >= 65 && base <= 76, `조 ${key}: ${base}`);
    assert.equal(((base - key) % 12 + 12) % 12, 0, `조 ${key}: 이름음`);
  }
});

test('좌우 위치·스윙·음 높이 흔들기는 범위를 지킨다', () => {
  assert.equal(panFor(180), 0);
  assert.equal(panFor(0), -0.6);
  assert.equal(panFor(360), 0.6);
  assert.equal(panFor(9999), 0.6, '화면 밖은 끝으로 자른다');
  assert.equal(panFor(NaN), 0);
  assert.ok(Math.abs(swingOffset(2, 0.1, 0.1) - 0.02) < 1e-12, '8분음표 뒷박만 늦춘다');
  assert.equal(swingOffset(0, 0.1, 0.1), 0);
  assert.equal(swingOffset(2, 0.1, 0), 0);
  assert.equal(jitter(0.5), 1);
  assert.ok(jitter(0) >= 0.97 && jitter(1) <= 1.03);
});
