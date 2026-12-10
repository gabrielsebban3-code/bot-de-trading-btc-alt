// Outil « Fourchette probable » (js/fourchette-lib.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { band, rangeStats, volMix, zoneOfRank } from '../js/fourchette-lib.js';

// Marche au hasard reproductible : agitation quotidienne fixe (2 %), donc ~38 % par an.
function walk(n, sd = 0.02, seed = 1) {
  let s = seed;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const gauss = () => Math.sqrt(-2 * Math.log(rnd())) * Math.cos(2 * Math.PI * rnd());
  let p = 100;
  return Array.from({ length: n }, (_, i) => {
    const o = p;
    p *= Math.exp(sd * gauss());
    return [18000 + i, o, Math.max(o, p) * 1.01, Math.min(o, p) * 0.99, p];
  });
}

test('fourchette : agitation retrouvée et fourchette asymétrique', () => {
  const c = walk(1500);
  const v = volMix(c.map(x => x[4]));
  assert.equal(v[364], null);
  assert.ok(Math.abs(v.at(-1) - 0.02 * Math.sqrt(365)) < 0.06, `agitation ${v.at(-1)}`);
  const b = band(0.5, 30);
  assert.ok(b.up > b.down, 'la hausse possible dépasse la baisse en %');
  assert.ok(Math.abs(Math.log(1 + b.up / 100) - 0.5 * Math.sqrt(30 / 365)) < 1e-9);
});

test('fourchette : sur une marche au hasard, le prix finit dans la fourchette environ 68 fois sur 100', () => {
  const s = rangeStats(walk(3000, 0.02, 7));
  for (const h of [7, 30]) assert.ok(s.hit[h].all > 58 && s.hit[h].all < 78, `${h} j : ${s.hit[h].all} %`);
  assert.ok(s.ranges[7].lo < s.price && s.ranges[7].hi > s.price);
  assert.ok(s.ranges[30].hi - s.ranges[30].lo > s.ranges[7].hi - s.ranges[7].lo);
  assert.equal(s.zones.all.days, s.zones.calme.days + s.zones.normal.days + s.zones.agite.days);
  assert.ok(s.history.length <= 1500 && s.history.every(p => p[1] > 0));
});

test("fourchette : la zone ne regarde que le passé (ajouter des jours ne change pas celle d'hier)", () => {
  const c = walk(1600, 0.02, 3);
  const a = rangeStats(c.slice(0, 1200));
  const b = rangeStats(c);
  const r = (s, d) => s.history.find(p => p[0] === d)?.[1];
  assert.equal(r(a, a.day), r(b, a.day));
});

test('fourchette : zones et historique trop court', () => {
  assert.equal(zoneOfRank(10), 'calme');
  assert.equal(zoneOfRank(50), 'normal');
  assert.equal(zoneOfRank(90), 'agite');
  assert.equal(zoneOfRank(null), null);
  assert.equal(rangeStats(walk(500)), null);
});

test('fourchette : recalée sur le prix en direct', async () => {
  const { shiftRanges, priceGap } = await import('../js/fourchette-lib.js');
  const r = shiftRanges({ 7: { down: 10, up: 11, lo: 90, hi: 111 } }, 100, 200);
  assert.equal(r[7].down, 10);
  assert.ok(Math.abs(r[7].lo - 180) < 1e-9 && Math.abs(r[7].hi - 222) < 1e-9);
  assert.equal(shiftRanges(r, 100, null), r);
  assert.ok(Math.abs(priceGap(100, 101) - 1) < 1e-9);
  assert.equal(priceGap(100, 0), null);
});
