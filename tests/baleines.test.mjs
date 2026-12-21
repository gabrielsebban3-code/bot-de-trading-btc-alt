// Onglet Baleines (js/baleines-lib.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { campEntry, closedStats, coinHolders, dirText, fillOrders, liqList, pnlCurve } from '../js/baleines-lib.js';
import { addFavs, addHistory, addressesOf, aggregate, biggestStepShare, boardRow, campWord, diffMoves, historyRow, longPct, moveText, pickCandidates, positionsOf, rowAgo, rowPct, topFavs, traderBook, withMids } from '../js/baleines-lib.js';

const A = n => `0x${String(n).padStart(40, '0')}`;
const row = (id, { av = 1e6, m = 1e5, at = 1e6, mv = 1e7, name = null } = {}) => ({
  ethAddress: id, accountValue: String(av), displayName: name,
  windowPerformances: [['day', { pnl: '1', vlm: '0' }], ['week', { pnl: '2', vlm: '0' }], ['month', { pnl: String(m), roi: '0.1', vlm: String(mv) }], ['allTime', { pnl: String(at), vlm: '0' }]],
});
const pos = (coin, szi, value, extra = {}) => ({ position: { coin, szi: String(szi), positionValue: String(value), entryPx: '100', unrealizedPnl: '5', leverage: { value: 10 }, liquidationPx: '50', ...extra } });
const st = (av, ...p) => ({ marginSummary: { accountValue: String(av) }, assetPositions: p });

test('pickCandidates : écarte les comptes qui n\'échangent presque rien dans le mois', () => {
  const { candidates, excluded } = pickCandidates([row(A(1), { mv: 50_000 }), row(A(2), { mv: 2e6 })]);
  assert.deepEqual(candidates.map(c => c.id), [A(2)]);
  assert.equal(excluded.inactif, 1);
});

test('boardRow : lit le classement public', () => {
  const r = boardRow(row(A(1).toUpperCase().replace('0X', '0x'), { name: 'Bob' }));
  assert.equal(r.id, A(1));
  assert.equal(r.m, 1e5);
  assert.equal(r.at, 1e6);
  assert.equal(r.d, 1);
  assert.equal(r.name, 'Bob');
});

test('pickCandidates : écarte coffres, petits comptes, perdants et robots, trie par gain du mois', () => {
  const rows = [
    row(A(1), { m: 5e5 }),
    row(A(2), { m: 9e5 }),
    row(A(3), { m: 8e5 }), // coffre
    row(A(4), { m: 7e5, av: 5e4 }), // petit compte
    row(A(5), { m: 6e5, at: -1 }), // perdant depuis le début
    row(A(6), { m: 4e5, mv: 1e9 }), // 1 000 fois le compte : robot
    row(A(7), { m: -1 }), // perdant du mois : ignoré sans compter
    row('pas une adresse', { m: 1e9 }),
  ];
  const { candidates, excluded } = pickCandidates(rows, new Set([A(3)]));
  assert.deepEqual(candidates.map(c => c.id), [A(2), A(1)]);
  assert.deepEqual(excluded, { coffre: 1, petit: 1, perdant: 1, robot: 1, inactif: 0 });
});

test('addressesOf : compte principal + sous-comptes actifs, plafonné', () => {
  const subs = [
    { subAccountUser: A(11), clearinghouseState: st(5) }, // vide
    { subAccountUser: A(12), clearinghouseState: st(20_000) },
    { subAccountUser: A(13), clearinghouseState: st(5, pos('BTC', 1, 100)) },
  ];
  assert.deepEqual(addressesOf(A(1), subs), { addrs: [A(1), A(12), A(13)], activeSubs: 2 });
  assert.deepEqual(addressesOf(A(1), null), { addrs: [A(1)], activeSubs: 0 });
  const many = Array.from({ length: 10 }, (_, i) => ({ subAccountUser: A(20 + i), clearinghouseState: st(1e6) }));
  assert.equal(addressesOf(A(1), many).addrs.length, 6);
  assert.equal(addressesOf(A(1), many).activeSubs, 10);
});

test('biggestStepShare : part du gain du mois faite en une étape', () => {
  assert.equal(biggestStepShare([[1, 0], [2, 10], [3, 20], [4, 30], [5, 100]]), 0.7);
  assert.equal(biggestStepShare([[1, 0], [2, 10]]), null);
  assert.equal(biggestStepShare([[1, 0], [2, 10], [3, 5], [4, 0], [5, -1]]), null);
});

test('positionsOf : cryptos seulement (pas les marchés « xyz: »), valeurs lues', () => {
  const p = positionsOf(st(1, pos('BTC', -2, 200), pos('xyz:NVDA', 1, 100), pos('ETH', 0, 0)));
  assert.equal(p.length, 1);
  assert.deepEqual(p[0], { coin: 'BTC', sz: -2, entry: 100, value: 200, upnl: 5, lev: 10, liq: 50, mark: 100 });
});

test('traderBook : sous-comptes additionnés, couvertures compensées', () => {
  const b = traderBook([
    st(1000, pos('BTC', 2, 200), pos('ETH', 1, 100)),
    st(500, pos('BTC', -2, 200)), // couvre le BTC du premier compte
    st(300, pos('SOL', -3, 30, { entryPx: '12' })),
    null, // lecture ratée
  ]);
  assert.equal(b.read, 3);
  assert.equal(b.av, 1800);
  assert.deepEqual(Object.keys(b.coins).sort(), ['ETH', 'SOL']);
  assert.equal(b.coins.SOL.sz, -3);
  assert.equal(b.coins.SOL.entry, 12);
  assert.equal(b.coins.SOL.liq, 50);
  const live = withMids(b, { SOL: 11, ETH: 120 });
  assert.equal(live.coins.SOL.upnl, 3); // vendeur : le prix baisse de 12 à 11, il gagne 3 $
  assert.equal(live.coins.ETH.val, 120);
});

test('aggregate : argent et traders par camp, BTC ETH SOL d\'abord', () => {
  const t1 = { book: traderBook([st(1, pos('BTC', 1, 300), pos('DOGE', 1, 1000))]) };
  const t2 = { book: traderBook([st(1, pos('BTC', -1, 100), pos('SOL', -1, 50))]) };
  const t3 = { book: traderBook([st(1)]) }; // sans position
  const a = aggregate([t1, t2, t3, { book: null }]);
  assert.equal(a.L, 1300);
  assert.equal(a.S, 150);
  assert.equal(a.nl, 1);
  assert.equal(a.ns, 1);
  assert.equal(a.flat, 1);
  assert.equal(a.unread, 1);
  assert.deepEqual(a.coins.map(c => c.coin), ['BTC', 'SOL', 'DOGE']);
  assert.equal(longPct(a.coins[0].L, a.coins[0].S), 75);
  assert.equal(a.coins[0].lev, 10);
  assert.equal(campWord(75), "penchent nettement vers l'achat");
  assert.equal(campWord(50), 'sont partagées');
  assert.equal(campWord(40), 'penchent plutôt vers la vente');
  assert.equal(campWord(null), "n'ont aucune position");
});

test('historique : une ligne par heure, ligne d\'il y a 24 h, part par crypto', () => {
  const a = aggregate([{ book: traderBook([st(1, pos('BTC', 1, 300), pos('ETH', -1, 100))]) }]);
  const r = historyRow(a, 100);
  assert.deepEqual(r, [100, 300, 100, 1, 0, 300, 0, 0, 100, 0, 0, 0, 0]);
  let h = addHistory([], [76, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  h = addHistory(h, r);
  h = addHistory(h, [100, 5, 5, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]); // même heure : remplacée
  assert.equal(h.length, 2);
  assert.equal(rowAgo(h, 100, 24)[0], 76);
  assert.equal(rowAgo(h, 100, 48), null);
  assert.equal(rowPct(r), 75);
  assert.equal(rowPct(r, 'ETH'), 0);
  assert.equal(rowPct(r, 'DOGE'), null);
  assert.equal(addHistory(h, [101, 0, 0, 0, 0], 2).length, 2);
});

test('diffMoves : ouverture, fermeture, retournement, renfort, petits mouvements ignorés', () => {
  const book = coins => ({ coins });
  const c = (sz, mark = 100) => ({ sz, mark });
  const before = { a: book({ BTC: c(10000), ETH: c(5000) }), b: book({ SOL: c(-20000) }), c: book({ BTC: c(1) }) };
  const after = { a: book({ BTC: c(15000), DOGE: c(-4000) }), b: book({ SOL: c(30000) }), c: book({ BTC: c(1.1) }), d: book({ BTC: c(1e6) }) };
  const m = diffMoves(before, after, 1);
  const k = Object.fromEntries(m.map(x => [`${x.id}:${x.coin}`, x.kind]));
  assert.deepEqual(k, { 'a:BTC': 'add', 'a:ETH': 'close', 'a:DOGE': 'open', 'b:SOL': 'flip' });
  assert.equal(m.find(x => x.coin === 'DOGE').side, 'short');
  assert.equal(moveText({ kind: 'open', side: 'short', coin: 'DOGE', from: 0, to: 400000 }), 'ouvre 400 k$ à la vente sur DOGE');
  assert.equal(moveText({ kind: 'flip', side: 'long', coin: 'SOL', from: 2e6, to: 3e6 }), 'se retourne sur SOL : maintenant 3 M$ à l\'achat');
});

test('addFavs : heures passées sur chaque crypto', () => {
  let f = addFavs(null, { coins: { BTC: {}, ETH: {} } });
  f = addFavs(f, { coins: { BTC: {} } }, 1);
  assert.deepEqual(f, { BTC: 2, ETH: 1 });
  assert.deepEqual(topFavs(f, 1), ['BTC']);
});

test('topAlerts : nouvelle position, fermeture, arrivée dans le top, rien après un trou de 2 h', async () => {
  const { topAlerts } = await import('../js/baleines-lib.js');
  const book = coins => ({ coins, read: 1 });
  const c = (sz, mark = 100) => ({ sz, mark });
  const top = [{ id: 'a' }, { id: 'b' }];
  const s0 = { at: 0, books: { a: book({ BTC: c(5000) }) } };
  const now = 3_600_000;
  const r = topAlerts(s0, top, { a: book({ ETH: c(-2000) }), b: book({}) }, now);
  const kinds = r.alerts.map(x => `${x.id}:${x.kind}:${x.coin ?? ''}`).sort();
  assert.deepEqual(kinds, ['a:close:BTC', 'a:open:ETH', 'b:enter:']);
  assert.equal(r.state.at, now);
  assert.deepEqual(Object.keys(r.state.books).sort(), ['a', 'b']);
  // petite position : pas d'alerte
  assert.equal(topAlerts(r.state, top, { a: book({ ETH: c(-2000), SOL: c(10) }), b: book({}) }, now + 1).alerts.length, 0);
  // dernière lecture trop vieille : on repart de zéro, sans alerte
  assert.equal(topAlerts(s0, top, { a: book({ ETH: c(-2000) }) }, 3 * 3_600_000).alerts.length, 0);
});

test('fiche crypto : baleines placées, prix moyen par camp, liquidations les plus proches', () => {
  const tr = (id, coins) => ({ id, book: { coins } });
  const traders = [
    tr('a', { BTC: { sz: 2, val: 200, entry: 90, upnl: 20, liq: 50 } }),
    tr('b', { BTC: { sz: 1, val: 100, entry: 120, upnl: -20, liq: 95 }, ETH: { sz: -1, val: 10 } }),
    tr('c', { BTC: { sz: -3, val: 300, entry: 110, upnl: 30, liq: 130 } }),
    tr('d', {}),
  ];
  const h = coinHolders(traders, 'BTC');
  assert.deepEqual(h.map(x => x.t.id), ['c', 'a', 'b']);
  const lo = campEntry(h, 'long');
  assert.equal(lo.entry, (2 * 90 + 1 * 120) / 3);
  assert.equal(lo.n, 2);
  assert.equal(lo.upnl, 0);
  assert.equal(campEntry(h, 'short').entry, 110);
  assert.equal(campEntry([], 'long'), null);
  const l = liqList(h, 100);
  assert.deepEqual(l.map(x => x.t.id), ['b', 'c', 'a']);
  assert.equal(l[0].dist, 5);
});

test('courbe de gain : comptes additionnés, chacun garde sa dernière valeur', () => {
  const pf = pts => [['day', { pnlHistory: [] }], ['month', { pnlHistory: pts.map(([t, v]) => [t, String(v)]) }]];
  const c = pnlCurve([pf([[1, 10], [3, 30]]), pf([[2, 5], [3, 7]])], 'month');
  assert.deepEqual(c, [[1, 10], [2, 15], [3, 37]]);
  assert.deepEqual(pnlCurve([pf([])], 'month'), []);
  assert.deepEqual(pnlCurve(null, 'month'), []);
});

test('derniers ordres : exécutions regroupées par ordre, comptant et actions écartés, bilan des fermetures', () => {
  const f = (oid, coin, dir, sz, px, pnl = 0, time = 1) => ({ oid, coin, dir, sz: String(sz), px: String(px), closedPnl: String(pnl), fee: '1', time });
  const orders = fillOrders([
    f(1, 'BTC', 'Open Long', 1, 100, 0, 5), f(1, 'BTC', 'Open Long', 1, 110, 0, 6),
    f(2, 'ETH', 'Close Short', 2, 10, 50, 9), f(3, 'SOL', 'Close Long', 1, 5, -10, 3),
    f(4, '@107', 'Buy', 1, 1), f(5, 'xyz:NVDA', 'Open Long', 1, 1), f(6, 'PURR/USDC', 'Buy', 1, 1),
  ]);
  assert.deepEqual(orders.map(o => o.coin), ['ETH', 'BTC', 'SOL']);
  const btc = orders[1];
  assert.equal(btc.sz, 2);
  assert.equal(btc.px, 105);
  assert.equal(btc.fee, 2);
  assert.equal(btc.t, 6);
  const st = closedStats(orders);
  assert.deepEqual([st.n, st.wins, st.pnl, st.fees], [2, 1, 40, 4]);
  // Morceaux d'un même ordre découpé (même crypto, même sens, < 30 min) : une seule ligne.
  const twap = fillOrders([f(7, 'BTC', 'Open Long', 1, 100, 0, 0), f(8, 'BTC', 'Open Long', 1, 200, 0, 60_000), f(9, 'BTC', 'Open Long', 1, 300, 0, 60_000 + 31 * 60_000)]);
  assert.equal(twap.length, 2);
  assert.equal(twap[1].n, 2);
  assert.equal(twap[1].px, 150);
  assert.equal(dirText('Long > Short').side, 'short');
  assert.equal(dirText('Close Long').close, true);
  assert.equal(dirText('Open Short').close, false);
});
