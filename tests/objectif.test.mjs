// Outil « Objectif avant le stop ? » (js/objectif-lib.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GRID, hitChance, hitTable } from '../js/objectif-lib.js';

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
  const p = hitChance(T, 30, 'long', 3, 3);
  assert.ok(Math.abs(p.target - p.stop) < 12, JSON.stringify(p));
  assert.ok(Math.abs(p.target + p.stop + p.none - 100) < 1e-9);
});

test("objectif : plus l'objectif est loin, moins il est touché ; plus le stop est près, plus il est touché", () => {
  const T = hitTable(walk(2500));
  const near = hitChance(T, 30, 'short', 2, 2), far = hitChance(T, 30, 'short', 8, 2), tight = hitChance(T, 30, 'short', 8, 0.5);
  assert.ok(far.target < near.target);
  assert.ok(tight.stop > far.stop);
  assert.ok(hitChance(T, 7, 'long', 5, 5).none > hitChance(T, 30, 'long', 5, 5).none, 'moins de temps → plus de « ni l\'un ni l\'autre »');
});

test('objectif : interpolation exacte sur la grille, hors grille signalé, historique trop court', () => {
  const T = hitTable(walk(1200));
  const G = GRID.length;
  const cell = T[7].long[4 * G + 3];
  const p = hitChance(T, 7, 'long', GRID[4], GRID[3]);
  assert.equal(p.target, cell[0]);
  assert.equal(p.stop, cell[1]);
  assert.equal(hitChance(T, 7, 'long', 40, 2).outside, true);
  assert.equal(hitChance(T, 7, 'long', 0, 2), null);
  assert.equal(hitTable(walk(300)), null);
});
