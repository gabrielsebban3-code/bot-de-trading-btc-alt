// Outil « Chances du trade » (ex « Objectif avant le stop ? ») (js/objectif-lib.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GRID, REAL, hitChance, hitTable, suggest } from '../js/objectif-lib.js';

function walk(n, sd = 0.02, seed = 5) {
  let s = seed;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const gauss = () => Math.sqrt(-2 * Math.log(rnd())) * Math.cos(2 * Math.PI * rnd());
  let p = 100;
  return Array.from({ length: n }, (_, i) => {
    const o = p;
    p *= Math.exp(sd * gauss());
    return [18000 + i, o, Math.max(o, p), Math.min(o, p), p];
  });
}

test('objectif : objectif et stop à la même distance → à peu près une chance sur deux chacun', () => {
  const T = hitTable(walk(2500));
  const p = hitChance(T, 30, 3, 3);
  assert.ok(Math.abs(p.target - p.stop) < 12, JSON.stringify(p));
  assert.ok(Math.abs(p.target + p.stop + p.none - 100) < 1e-9);
});

test("objectif : plus l'objectif est loin, moins il est touché ; plus le stop est près, plus il est touché", () => {
  const T = hitTable(walk(2500));
  const near = hitChance(T, 30, 2, 2), far = hitChance(T, 30, 8, 2), tight = hitChance(T, 30, 8, 0.5);
  assert.ok(far.target < near.target);
  assert.ok(tight.stop > far.stop);
  assert.ok(hitChance(T, 7, 5, 5).none > hitChance(T, 30, 5, 5).none, 'moins de temps → plus de « ni l\'un ni l\'autre »');
});

test('objectif : interpolation exacte sur la grille, hors grille signalé, historique trop court', () => {
  const T = hitTable(walk(1200));
  const G = GRID.length;
  const cell = T[7].rows[4 * G + 3];
  const p = hitChance(T, 7, GRID[4], GRID[3]);
  assert.equal(p.target, cell[0]);
  assert.equal(p.stop, cell[1]);
  assert.equal(hitChance(T, 7, 150, 2).outside, true);
  assert.equal(hitChance(T, 7, 0, 2), null);
  assert.equal(hitTable(walk(300)), null);
});

test('suggest : objectif trop loin → viser plus près, plus de temps ; chaque piste est chiffrée', () => {
  const T = hitTable(walk(2500));
  const chance = (a, b, h) => hitChance(T, h, a, b);
  const { now, ideas } = suggest({ chance, side: 'long', entry: 100, dA: 8, dB: 2, sd: 0.02, hz: 7, fee: 0 });
  assert.ok(now.p.target < REAL);
  const closer = ideas.find(s => s.id === 'closer');
  assert.ok(closer && closer.a < 8 && closer.p.target >= REAL, JSON.stringify(closer));
  assert.ok(closer.target > 100 && closer.target < now.target);
  assert.equal(closer.stop, now.stop);
  const mid = suggest({ chance, side: 'long', entry: 100, dA: 4, dB: 2, sd: 0.02, hz: 7, fee: 0 });
  const time = mid.ideas.find(s => s.id === 'time');
  assert.ok(time && time.hz === 14 && time.p.target > mid.now.p.target + 5, 'la durée suivante (7 → 14 jours)');
});

test('suggest : stop dans le bruit → stop plus loin et position plus petite ; vente : prix dans le bon sens', () => {
  const T = hitTable(walk(2500));
  const chance = (a, b, h) => hitChance(T, h, a, b);
  const { now, ideas } = suggest({ chance, side: 'short', entry: 100, dA: 2, dB: 0.5, sd: 0.02, hz: 30, fee: 0 });
  const w = ideas.find(s => s.id === 'wider');
  assert.ok(w && w.b >= 1 && w.stop > now.stop && w.stop > 100, JSON.stringify(w));
  assert.ok(w.size > 0 && w.size < 1);
  assert.ok(w.target < 100);
});

test('suggest : stop loin → attendre un meilleur prix, entrée entre le prix prévu et le stop', () => {
  const T = hitTable(walk(2500));
  const chance = (a, b, h) => hitChance(T, h, a, b);
  const { now, ideas } = suggest({ chance, side: 'long', entry: 100, dA: 1, dB: 6, sd: 0.02, hz: 30, fee: 0 });
  const w = ideas.find(s => s.id === 'wait');
  if (w) {
    assert.ok(w.entry < 100 && w.entry > now.stop);
    assert.ok(Math.abs(w.stop - now.stop) < 1e-9 && Math.abs(w.target - now.target) < 1e-9);
    assert.ok(w.fill > 0 && w.fill <= 100);
  }
});

test('setupEdge : chance annoncée moyenne contre objectifs vraiment touchés, trades en jeu et doublons ignorés', async () => {
  const { setupDist, setupEdge, ATR_K } = await import('../js/objectif-lib.js');
  const t = { id: 'a', entry: 100, sl: 98, tp: [110], atr: 2 * ATR_K, outcome: 'tp', tpHit: true };
  const d = setupDist(t);
  assert.ok(Math.abs(d.b - Math.log(100 / 98) / 0.02) < 1e-9 && d.a > d.b);
  const r = setupEdge([t, t, { ...t, id: 'b', tpHit: false, outcome: 'sl' }, { ...t, id: 'c', outcome: 'open' }, { id: 'd' }], () => 20);
  assert.deepEqual(r, { n: 2, said: 20, real: 50 });
  assert.equal(setupEdge([], () => 1), null);
});
