import test from 'node:test';
import assert from 'node:assert/strict';
import { candleRange, decideQuality, duplicateNews, priceGap, priceIssues, qualityEmbed, similarity } from '../scripts/quality-lib.mjs';

test('prix dans la fourchette Coinbase : écart nul', () => {
  assert.equal(priceGap(47_700, { low: 47_500, high: 47_900 }), 0);
});

test('prix hors fourchette : écart mesuré depuis le bord le plus proche', () => {
  assert.ok(Math.abs(priceGap(48_400, { low: 47_500, high: 47_900 }) - 500 / 47_900) < 1e-9);
  assert.ok(Math.abs(priceGap(47_000, { low: 47_500, high: 47_900 }) - 500 / 47_500) < 1e-9);
});

test('Coinbase muet ou prix absent : non vérifié, jamais un faux problème', () => {
  assert.equal(priceGap(47_700, null), null);
  assert.equal(priceGap(undefined, { low: 1, high: 2 }), null);
  const r = priceIssues({ top: [{ symbol: 'BTC', price: 47_700 }] }, { BTC: null, ETH: { low: 1, high: 2 }, SOL: null });
  assert.deepEqual(r.issues, []);
  assert.deepEqual(r.unchecked, ['BTC', 'ETH', 'SOL']);
});

test('tolérance 1 % : 0,9 % passe, 1,5 % est signalé', () => {
  const top = [{ symbol: 'BTC', price: 100.9 }, { symbol: 'ETH', price: 101.5 }, { symbol: 'SOL', price: 100 }];
  const range = { low: 99, high: 100 };
  const r = priceIssues({ top }, { BTC: range, ETH: range, SOL: range });
  assert.deepEqual(r.issues.map(i => i.sym), ['ETH']);
});

test('fourchette des bougies Coinbase', () => {
  assert.deepEqual(candleRange([[1, 10, 12, 0, 0, 0], [2, 9, 11, 0, 0, 0]]), { low: 9, high: 12 });
  assert.equal(candleRange([]), null);
});

test('même histoire, mots différents dans l\'ordre : doublon', () => {
  const now = Date.now();
  const items = [
    { id: 'a', time: now - 3600_000, importance: 'medium', title: 'FR Bitcoin ETFs see $715.6M outflows', titleEn: 'Bitcoin ETFs see $715.6M outflows' },
    { id: 'b', time: now - 7200_000, importance: 'critical', title: 'FR $715.6M outflows from Bitcoin ETFs', titleEn: '$715.6M outflows from Bitcoin ETFs' },
    { id: 'c', time: now - 7200_000, importance: 'medium', title: 'Fed holds rates', titleEn: 'Fed holds rates' },
  ];
  const d = duplicateNews(items, now);
  assert.equal(d.length, 1);
  assert.equal(d[0].id, 'actu-a-b');
});

test('actu basse ou vieille de plus de 48 h : ignorée', () => {
  const now = Date.now();
  const items = [
    { id: 'a', time: now, importance: 'low', title: 'Bitcoin ETFs see $715.6M outflows' },
    { id: 'b', time: now, importance: 'medium', title: 'Bitcoin ETFs see $715.6M outflows' },
    { id: 'c', time: now - 50 * 3600_000, importance: 'medium', title: 'Bitcoin ETFs see $715.6M outflows' },
  ];
  assert.deepEqual(duplicateNews(items, now), []);
});

test('titres différents : pas un doublon', () => {
  assert.ok(similarity('Trump announces new tariffs on China', 'Ethereum upgrade goes live') < 0.6);
});

test('une seule alerte par problème, et de nouveau s\'il revient après avoir disparu', () => {
  const p = [{ id: 'prix-BTC' }];
  const first = decideQuality(null, p, 0);
  assert.equal(first.fresh.length, 1);
  const again = decideQuality(first.state, p, 1);
  assert.equal(again.fresh.length, 0);
  const gone = decideQuality(again.state, [], 2);
  assert.deepEqual(gone.state, {});
  assert.equal(decideQuality(gone.state, p, 3).fresh.length, 1);
});

test('message Discord lisible', () => {
  const e = qualityEmbed([{ id: 'prix-ETH', sym: 'ETH', price: 1500, low: 1450, high: 1460, gap: 0.0274 }]);
  assert.match(e.description, /Prix ETH affiché 1\s500 \$, Coinbase entre 1\s450 \$ et 1\s460 \$/);
  assert.match(e.description, /2,7 %/);
});

test('même modèle de titre mais montants différents : pas un doublon (vu en vrai le 7 déc.)', () => {
  const now = Date.now();
  const items = [
    { id: 'a', time: now, importance: 'medium', title: '23 016 BTC (1,1 Md$) envoyés de Binance vers un portefeuille inconnu' },
    { id: 'b', time: now, importance: 'medium', title: '43 999 BTC (2,1 Md$) envoyés de Binance vers un portefeuille inconnu' },
    { id: 'c', time: now, importance: 'medium', title: '136 000 ETH (195 M$) envoyés d\'un portefeuille inconnu vers Binance' },
  ];
  // Les 3 transferts de baleines ne sont jamais rapprochés entre eux (ce que la veille signalait à tort).
  assert.deepEqual(duplicateNews(items, now).slice(), []);
});
