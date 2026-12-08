import { test } from 'node:test';
import assert from 'node:assert/strict';
import { updateJournal, journalStats, netR, openRisk, readerR, ORPHAN_MS } from '../js/journal-lib.js';

const H = 3_600_000;
const sig = (o = {}) => ({ id: 'BTC-range20-long-1', symbol: 'BTC', dir: 'long', detector: 'range20', status: 'confirmé', time: 1000 * H, confirmedAt: 1001 * H, entry: 100, sl: 97, sz: 1.2, score: 0.6, outcome: 'open', r: null, at: null, tpHit: null, ...o });

test('un signal frais entre dans le journal avec ses chiffres figés', () => {
  const j = updateJournal(null, [sig()], { BTC: 100.4 }, 1002 * H, 'h1d1n');
  assert.equal(j.start, 1002 * H);
  // le journal commence au premier passage : un signal plus ancien que le départ n'entre pas
  assert.equal(j.entries.length, 0);
  const j2 = updateJournal({ start: 900 * H, entries: [] }, [sig()], { BTC: 100.4 }, 1002 * H, 'h1d1n');
  assert.equal(j2.entries.length, 1);
  assert.deepEqual([j2.entries[0].entry, j2.entries[0].sl, j2.entries[0].sz, j2.entries[0].priceSeen, j2.entries[0].model], [100, 97, 1.2, 100.4, 'h1d1n']);
});

test('un signal du passé recalculé n\'entre pas', () => {
  const j = updateJournal({ start: 900 * H, entries: [] }, [sig()], {}, 1010 * H, 'h1d1n');
  assert.equal(j.entries.length, 0);
});

test('le résultat est recopié, les chiffres d\'entrée ne bougent jamais', () => {
  let j = updateJournal({ start: 900 * H, entries: [] }, [sig()], {}, 1002 * H, 'm');
  j = updateJournal(j, [sig({ outcome: 'exit', r: 3.5, at: 1100 * H })], {}, 1101 * H, 'm');
  assert.equal(j.entries[0].outcome, 'exit');
  assert.equal(j.entries[0].r, 3.5);
  // les règles changent ensuite : le trade terminé reste tel quel
  j = updateJournal(j, [sig({ entry: 101, outcome: 'sl', r: -1, at: 1050 * H })], {}, 1200 * H, 'autre');
  assert.equal(j.entries[0].r, 3.5);
  assert.equal(j.entries[0].entry, 100);
  // Trade noté sans frais (avant le 8 décembre 2026) : 3,5 R − 0,03 R de frais (0,1 % de 100 $ pour un stop à 3 $), × 1,2.
  assert.deepEqual(journalStats(j), { start: 900 * H, signals: 1, open: 0, done: 1, wins: 1, total: 4.16, reader: null, missed: 0, orphans: 0 });
});

test('un trade ouvert que les nouvelles règles ne retrouvent plus est mis de côté, hors bilan', () => {
  let j = updateJournal({ start: 900 * H, entries: [] }, [sig()], {}, 1002 * H, 'm');
  j = updateJournal(j, [], {}, 1003 * H, 'm');
  assert.equal(j.entries[0].outcome, 'open');
  j = updateJournal(j, [sig({ sl: 98 })], {}, 1002 * H + ORPHAN_MS + H, 'autre');
  assert.equal(j.entries[0].outcome, 'orphan');
  assert.equal(journalStats(j).done, 0);
  assert.equal(journalStats(j).orphans, 1);
});

test('le journal n\'est jamais vidé quand un signal disparaît', () => {
  let j = updateJournal({ start: 900 * H, entries: [] }, [sig({ outcome: 'sl', r: -1, at: 1005 * H })], {}, 1002 * H, 'm');
  j = updateJournal(j, [], {}, 2000 * H, 'm');
  assert.equal(j.entries.length, 1);
  assert.equal(journalStats(j).total, -1.24, '−1 R − 0,03 R de frais, × 1,2');
});

test('risque total : les trades à moitié pris ne comptent plus, le sens est compté', () => {
  const live = [
    sig({ dir: 'short', sz: 1 }), sig({ id: 'b', dir: 'short', sz: 0.5 }), sig({ id: 'c', dir: 'short', sz: 2 }),
    sig({ id: 'd', dir: 'long', tpHit: true }), sig({ id: 'e', status: 'en cours' }), sig({ id: 'f', outcome: 'sl' }),
  ];
  assert.deepEqual(openRisk(live, 1), { open: 4, atRisk: 3, pct: 3.5, dirs: { long: 0, short: 3 } });
});

test('résultat du lecteur : prix affiché à la publication, taille sur sa vraie distance au stop, frais compris', () => {
  const e = o => ({ dir: 'long', entry: 100, sl: 97, sz: 1, outcome: 'sl', r: -1, priceSeen: 100.9, ...o });
  // Stop : la taille suit la vraie distance (3,9 $), donc la perte reste le risque prévu, plus les frais.
  assert.equal(readerR(e()), -1.03);
  // Moitié prise puis sortie au prix d'entrée : 2,5 R au prix du signal, 1,67 R pour qui est entré 0,90 $ plus haut.
  assert.equal(readerR(e({ outcome: 'be', r: 2.5 })), 1.67);
  assert.equal(readerR(e({ outcome: 'be', r: 2.45, fees: 0.05 })), 1.67, 'même calcul avec un résultat déjà net de frais');
  assert.equal(netR(e({ outcome: 'be', r: 2.45, fees: 0.05 })), 2.45);
  assert.equal(netR(e({ outcome: 'be', r: 2.5 })), 2.47);
  assert.equal(readerR(e({ priceSeen: null })), null, 'prix à la publication inconnu');
  assert.equal(readerR(e({ dir: 'short', entry: 100, sl: 103, priceSeen: 103.5 })), 'missed', 'stop déjà dépassé à la publication');
  const j = { start: 1, entries: [e(), e({ outcome: 'be', r: 2.5, sz: 2 })] };
  assert.deepEqual(journalStats(j).reader, { n: 2, wins: 1, total: 2.31 });
  assert.equal(journalStats(j).total, 3.91, '−1,03 + 2,47 × 2 au prix du signal');
});
