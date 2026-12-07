// Gros comptes et marchés Hyperliquid (js/hyperliquid-lib.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addSnapshot, allPositions, groupBook, grosSummary, longShare, marketRows, oiChange, per8h, venues } from '../js/hyperliquid-lib.js';

const pos = (coin, szi, value) => ({ position: { coin, szi: String(szi), positionValue: String(value) } });

test('allPositions : toutes les cryptos, sens et valeur, lignes vides ignorées', () => {
  const p = allPositions({ assetPositions: [pos('BTC', 1, 100), pos('ETH', -2, 50), pos('SOL', 0, 10), { position: null }] });
  assert.deepEqual(p, [{ coin: 'BTC', side: 'long', value: 100 }, { coin: 'ETH', side: 'short', value: 50 }]);
  assert.deepEqual(allPositions(null), []);
});

test('groupBook : sommes par crypto et par groupe, « all » pour tout le monde, un compte compté une fois', () => {
  const book = groupBook([
    { groups: ['rich'], positions: [{ coin: 'BTC', side: 'long', value: 300 }, { coin: 'BTC', side: 'long', value: 100 }] },
    { groups: ['rich', 'win'], positions: [{ coin: 'BTC', side: 'short', value: 100 }] },
    { groups: ['active'], positions: [{ coin: 'ETH', side: 'long', value: 10 }] },
  ]);
  assert.deepEqual(book.BTC.rich, [400, 100, 1, 1]);
  assert.deepEqual(book.BTC.win, [0, 100, 0, 1]);
  assert.deepEqual(book.BTC.all, [400, 100, 1, 1]);
  assert.deepEqual(book.ETH.all, [10, 0, 1, 0]);
  assert.equal(book.ETH.rich, undefined);
  assert.equal(longShare(book.BTC.rich), 80);
  assert.equal(longShare([0, 0, 0, 0]), null);
});

test('grosSummary et addSnapshot : top des cryptos, une photo par jour, historique gardé', () => {
  const book = groupBook([{ groups: ['rich'], positions: [{ coin: 'BTC', side: 'long', value: 3e6 }, { coin: 'ETH', side: 'short', value: 1e6 }] }]);
  const prev = { history: { BTC: [[9, 50, 50, 50, 50, 1], [10, 40, 40, 40, 40, 1]], DOGE: [[9, 70, 70, 70, 70, 1]] } };
  const g = grosSummary(book, { day: 10, previous: prev, top: 1 });
  assert.deepEqual(Object.keys(g.coins), ['BTC']);
  assert.deepEqual(g.history.BTC, [[9, 50, 50, 50, 50, 1], [10, 100, null, null, 100, 3]]);
  assert.deepEqual(g.history.DOGE, [[9, 70, 70, 70, 70, 1]]);
  assert.deepEqual(addSnapshot([[1, 5], [2, 6]], 3, [7], 2), [[2, 6], [3, 7]]);
});

test('per8h, venues : funding ramené à 8 h sur chaque plateforme', () => {
  assert.ok(Math.abs(per8h('0.0000125', 1) - 0.01) < 1e-12);
  assert.ok(Math.abs(per8h('0.0001', 4) - 0.02) < 1e-12);
  assert.equal(per8h('x', 8), null);
  const v = venues([['BTC', [['BinPerp', { fundingRate: '0.0001', fundingIntervalHours: 8 }], ['HlPerp', { fundingRate: '0.0000125', fundingIntervalHours: 1 }], ['BybitPerp', null]]]]);
  assert.ok(Math.abs(v.BTC.bin - 0.01) < 1e-12);
  assert.ok(Math.abs(v.BTC.hl - 0.01) < 1e-12);
  assert.equal(v.BTC.byb, undefined);
});

test('marketRows : tri par volume, cryptos retirées exclues, plafond, compléments', () => {
  const meta = { universe: [{ name: 'BTC', maxLeverage: 40 }, { name: 'OLD', isDelisted: true }, { name: 'ETH', maxLeverage: 25 }] };
  const ctxs = [
    { markPx: '100', prevDayPx: '80', dayNtlVlm: '500', openInterest: '2', funding: '0.00001', premium: '0.001' },
    { markPx: '1', prevDayPx: '1', dayNtlVlm: '9999', openInterest: '1', funding: '0', premium: '0' },
    { markPx: '10', prevDayPx: '10', dayNtlVlm: '900', openInterest: '5', funding: '-0.00001', premium: '0' },
  ];
  const rows = marketRows(meta, ctxs, { atCap: ['ETH'], extras: { BTC: { fund7: 0.02, chg7: 5 } } });
  assert.deepEqual(rows.map(r => r.sym), ['ETH', 'BTC']);
  const btc = rows[1];
  assert.equal(btc.chg24, 25);
  assert.equal(btc.oi, 200);
  assert.ok(Math.abs(btc.fund - 0.008) < 1e-12);
  assert.equal(btc.fund7, 0.02);
  assert.equal(rows[0].cap, true);
  assert.equal(btc.bin, null);
});

test('oiChange : variation sur 7 jours seulement si on a le jour exact', () => {
  assert.equal(oiChange([[1, 100], [8, 150]]), 50);
  assert.equal(oiChange([[2, 100], [8, 150]]), null);
  assert.equal(oiChange([]), null);
});
