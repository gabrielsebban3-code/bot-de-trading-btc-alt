// Outil « Liquidations » (js/liquidations-lib.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addHour, cellPrice, heatSnapshot, leverageBands, liquidationMap, liquidationSummary, mergeHours, okxHours, positionsOf } from '../js/liquidations-lib.js';

const pos = (coin, szi, value, liq) => ({ position: { coin, szi: String(szi), entryPx: '100', positionValue: String(value), liquidationPx: liq == null ? null : String(liq), leverage: { value: 10 } } });

test('positionsOf : sens, valeur, prix de liquidation, autre crypto ignorée', () => {
  const p = positionsOf({ assetPositions: [pos('BTC', 0.5, 50000, 90), pos('BTC', -1, 100000, null), pos('ETH', 2, 4000, 1500), pos('BTC', 0, 0, 1)] }, 'BTC');
  assert.deepEqual(p.map(x => [x.side, x.value, x.liq]), [['long', 50000, 90], ['short', 100000, null]]);
  assert.deepEqual(positionsOf(null, 'BTC'), []);
});

test('liquidationMap : longs sous le prix, shorts au-dessus, cumul et zones', () => {
  const list = [
    { side: 'long', value: 100, liq: 98.2 }, { side: 'long', value: 50, liq: 98.4 }, { side: 'long', value: 30, liq: 90.1 },
    { side: 'short', value: 70, liq: 103.1 }, { side: 'short', value: 10, liq: 200 }, { side: 'long', value: 5, liq: null },
  ];
  const m = liquidationMap(list, 100, { step: 1, range: 20 });
  assert.equal(m.buckets.length, 40);
  assert.equal(m.longs, 185);
  assert.equal(m.shorts, 80);
  assert.equal(m.noLiq, 5);
  assert.equal(m.far, 10);
  assert.equal(m.topLong[0].value, 150);
  assert.ok(Math.abs(m.topLong[0].price - 98.5) < 1e-9);
  assert.equal(m.topShort[0].value, 70);
  assert.equal(m.within(2, 'long'), 150);
  assert.equal(m.within(10, 'long'), 180);
  assert.equal(m.within(5, 'short'), 70);
  const s = liquidationSummary(list.map((x, i) => ({ ...x, account: `a${i % 2}` })), 100, { step: 1, range: 20 });
  assert.deepEqual(s.near, [[2, 150, 0], [5, 150, 70], [10, 180, 70]]);
  assert.equal(s.accounts, 2);
  assert.equal(typeof s.within, 'undefined');
});

test('leverageBands : tranches de levier près du prix', () => {
  const list = [
    { side: 'long', value: 100, liq: 95, lev: 3 }, { side: 'short', value: 40, liq: 104, lev: 20 },
    { side: 'long', value: 7, liq: 80, lev: 50 }, { side: 'long', value: 9, liq: 99, lev: 40 }, { side: 'long', value: 1, liq: null, lev: 2 },
  ];
  assert.deepEqual(leverageBands(list, 100), [['5x ou moins', 100, 0], ['De 6x à 10x', 0, 0], ['De 11x à 25x', 0, 40], ['Plus de 25x', 9, 0]]);
});

test('heatSnapshot, addHour, cellPrice : photo heure par heure', () => {
  const s = liquidationSummary([{ side: 'long', value: 5000, liq: 99.2, account: 'a' }, { side: 'short', value: 3000, liq: 101.7, account: 'b' }], 100, { step: 0.5, range: 25 });
  const snap = heatSnapshot(s, 10);
  assert.equal(snap[3].length, 48);
  assert.equal(snap[3].reduce((a, v) => a + v, 0), 8);
  const i = snap[3].indexOf(5);
  assert.ok(Math.abs(cellPrice(snap, i) - 99.25) < 1e-9);
  let list = addHour([], snap);
  list = addHour(list, [11, 100, 0.5, []]);
  list = addHour(list, [11, 101, 0.5, []]);
  assert.deepEqual(list.map(x => [x[0], x[1]]), [[10, 100], [11, 101]]);
  assert.deepEqual(addHour(list, [200, 1, 0.5, []], 168).map(x => x[0]), [200]);
});

test('okxHours et mergeHours : liquidations OKX par heure', () => {
  const H = 3_600_000;
  const rows = okxHours([
    { ts: String(5 * H + 10), posSide: 'long', sz: '2', bkPx: '100' }, { ts: String(5 * H + 20), posSide: 'short', sz: '1', bkPx: '100' },
    { ts: String(6 * H), posSide: 'long', sz: '3', bkPx: '100' }, { ts: 'x', posSide: 'long', sz: '1', bkPx: '1' },
  ], 0.1);
  assert.deepEqual(rows, [[5, 20, 10], [6, 30, 0]]);
  const merged = mergeHours([[4, 1, 1], [5, 50, 0]], rows);
  assert.deepEqual(merged, [[4, 1, 1], [5, 50, 10], [6, 30, 0]]);
  assert.deepEqual(mergeHours(merged, [[800, 1, 1]], 720).map(r => r[0]), [800]);
});
