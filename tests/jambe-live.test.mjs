import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mergeLive, weeksOf } from '../js/legs-lib.js';

const DAY = 86_400_000;
const T0 = Date.UTC(2026, 11, 1); // mardi 1er décembre 2026
const bar = (k, c, closed = true) => ({ t: T0 + k * DAY, o: c, h: c + 1, l: c - 1, c, v: 1, closed });
// Ligne OKX : [ts, o, h, l, c, vol, volCcy, volCcyQuote, confirm], en texte.
const row = (k, c, closed) => [String(T0 + k * DAY), String(c), String(c + 1), String(c - 1), String(c), '0', '0', '5', closed ? '1' : '0'];

test('la bougie du jour vient d\'OKX et reste à part', () => {
  const bars = [bar(0, 59600), bar(1, 58900)];
  const r = mergeLive(bars, bar(2, 56100, false), [row(2, 53800, false), row(1, 58900, true)], DAY);
  assert.equal(r.bars.length, 2);
  assert.equal(r.live.c, 53800);
  assert.equal(r.live.t, T0 + 2 * DAY);
});

test('une bougie fermée depuis le fichier complète l\'historique', () => {
  const bars = [bar(0, 59600)];
  const r = mergeLive(bars, bar(1, 59000, false), [row(2, 53800, false), row(1, 58900, true)], DAY);
  assert.deepEqual(r.bars.map(b => b.c), [59600, 58900]);
  assert.equal(r.live.c, 53800);
});

test('OKX injoignable : on garde le fichier tel quel', () => {
  const bars = [bar(0, 59600)], live = bar(1, 59000, false);
  assert.deepEqual(mergeLive(bars, live, null, DAY), { bars, live });
});

test('un trou entre le fichier et OKX : on n\'invente pas de bougie', () => {
  const bars = [bar(0, 59600)];
  const r = mergeLive(bars, null, [row(5, 50000, false), row(4, 51000, true)], DAY);
  assert.equal(r.bars.length, 1);
  assert.equal(r.live, null);
});

test('la semaine en cours est montrée à part, les semaines finies restent', () => {
  const d1 = Array.from({ length: 9 }, (_, k) => bar(k - 8, 60000 + k)); // jusqu'au lundi 30 novembre inclus
  const r = weeksOf(d1, bar(1, 53800, false));
  assert.equal(r.live.c, 53800);
  assert.ok(r.w1.every(w => w.t + 7 * DAY <= T0 - DAY + DAY));
  assert.equal(weeksOf(d1, null).live, null);
});
