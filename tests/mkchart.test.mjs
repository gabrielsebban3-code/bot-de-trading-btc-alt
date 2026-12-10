// Graphique en bougies de l'onglet Marché : pages OKX, bougie en direct, moyennes, semaines, funding, open interest.
import test from 'node:test';
import assert from 'node:assert/strict';
import { DAY, HOUR, PER_PAGE, TFS, ageText, applyTick, bucket, lastPer, supplyCandles, weeklyFlows, fromDays, fromSiteFile, mergePages, pageCursors, parseFunding, parseOi, parseOkx, smaBars, tfOf, toWeeks, valueAt } from '../js/mkchart-lib.js';

const row = (t, c, confirm = '1') => [String(t), String(c - 1), String(c + 2), String(c - 2), String(c), '10', '100', String(c * 10), confirm];
const bar = (t, c, closed = true) => ({ t, o: c - 1, h: c + 2, l: c - 2, c, v: c * 10, closed });

test('parseOkx lit les lignes OKX et ignore les lignes cassées', () => {
  const b = parseOkx([row(1000, 50, '0'), ['x', '1', '2', '0', '1'], row(0, 40)]);
  assert.equal(b.length, 2);
  assert.deepEqual(b[0], { t: 1000, o: 49, h: 52, l: 48, c: 50, v: 500, closed: false });
  assert.equal(b[1].closed, true);
  assert.deepEqual(parseOkx(null), []);
});

test('pageCursors couvre l\'historique demandé sans trou', () => {
  const tf = tfOf('h4');
  const now = 1_800_000_000_000;
  const cur = pageCursors(now, tf);
  assert.equal(cur[0], null);
  assert.equal(cur.length, Math.ceil(tf.load / (tf.ms * PER_PAGE)));
  // Chaque page de 300 bougies plus anciennes que son curseur rejoint la précédente.
  for (let k = 2; k < cur.length; k++) assert.ok(cur[k - 1] - cur[k] <= PER_PAGE * tf.ms);
  assert.ok(now - cur[1] < PER_PAGE * tf.ms, 'la 2e page recouvre la page du moment');
  assert.equal(pageCursors(now, tfOf('w1')).length, 1);
});

test('mergePages enlève les doublons, trie, et seule la dernière bougie reste en cours', () => {
  const a = [bar(3, 3, false), bar(2, 2)];
  const b = [bar(2, 2, false), bar(1, 1)];
  const m = mergePages([a, b]);
  assert.deepEqual(m.map(x => x.t), [1, 2, 3]);
  assert.deepEqual(m.map(x => x.closed), [true, true, false]);
});

test('applyTick met à jour la bougie en cours ou en ajoute une nouvelle', () => {
  const bars = [bar(1, 1), bar(2, 2, false)];
  assert.equal(applyTick(bars, [bar(2, 5, false)]), 'same');
  assert.equal(bars.at(-1).c, 5);
  assert.equal(applyTick(bars, [bar(2, 6), bar(3, 7, false)]), 'new');
  assert.deepEqual(bars.map(x => [x.t, x.c, x.closed]), [[1, 1, true], [2, 6, true], [3, 7, false]]);
  assert.equal(applyTick(bars, [bar(0, 1)]), null, 'une vieille bougie ne change rien');
  assert.equal(applyTick([], [bar(1, 1)]), null);
});

test('smaBars : moyenne des n dernières clôtures, vide avant n bougies', () => {
  const v = smaBars([1, 2, 3, 4, 5].map((c, i) => bar(i, c)), 3);
  assert.deepEqual(v, [null, null, 2, 3, 4]);
});

test('toWeeks regroupe du lundi au dimanche (UTC)', () => {
  const mon = Date.UTC(2026, 11, 7); // lundi 7 décembre 2026
  const days = Array.from({ length: 9 }, (_, i) => ({ t: mon + i * DAY, o: i, h: i + 1, l: i - 1, c: i + 0.5, v: 1, closed: i < 8 }));
  const w = toWeeks(days);
  assert.equal(w.length, 2);
  assert.deepEqual([w[0].t, w[0].o, w[0].h, w[0].l, w[0].c, w[0].v, w[0].closed], [mon, 0, 7, -1, 6.5, 7, true]);
  assert.equal(w[1].closed, false);
});

test('fromSiteFile : secours avec le fichier du site, pas de 1 h', () => {
  const raw = { h4: [[1, 1, 2, 0, 1.5, 10, 1]], d1: [[Date.UTC(2026, 11, 7), 1, 2, 0, 1.5, 10, 0]] };
  assert.equal(fromSiteFile(raw, 'h4').length, 1);
  assert.equal(fromSiteFile(raw, 'd1')[0].closed, false);
  assert.equal(fromSiteFile(raw, 'w1').length, 1);
  assert.deepEqual(fromSiteFile(raw, 'h1'), []);
  assert.deepEqual(fromSiteFile(null, 'd1'), []);
});

test('parseFunding et parseOi : du plus ancien au plus récent, en % et en dollars', () => {
  const f = parseFunding([{ fundingTime: '2000', realizedRate: '0.0001' }, { fundingTime: '1000', fundingRate: '-0.0002' }, { fundingTime: 'x' }]);
  assert.deepEqual(f.map(p => p[0]), [1000, 2000]);
  assert.ok(Math.abs(f[0][1] + 0.02) < 1e-12 && Math.abs(f[1][1] - 0.01) < 1e-12);
  assert.deepEqual(parseOi([['2000', '1', '1', '500'], ['1000', '1', '1', '400'], ['3000', '1', '1', '0']]), [[1000, 400], [2000, 500]]);
});

test('bucket fait la moyenne du funding par jour, garde les points de 8 h en 1 h et 4 h', () => {
  const pts = [[0, 0.01], [8 * HOUR, 0.02], [16 * HOUR, 0.03], [DAY, -0.01]];
  assert.deepEqual(bucket(pts, 4 * HOUR), pts);
  const d = bucket(pts, DAY);
  assert.equal(d.length, 2);
  assert.ok(Math.abs(d[0][1] - 0.02) < 1e-12);
  const mon = Date.UTC(2026, 11, 7);
  assert.equal(bucket([[mon + DAY, 1], [mon + 5 * DAY, 3]], 7 * DAY)[0][0], mon);
});

test('fromDays, valueAt et ageText', () => {
  assert.deepEqual(fromDays([[1, 5], [2, null]]), [[DAY, 5]]);
  const pts = [[10, 1], [20, 2], [30, 3]];
  assert.equal(valueAt(pts, 5), null);
  assert.equal(valueAt(pts, 25), 2);
  assert.equal(valueAt(pts, 99), 3);
  assert.equal(ageText(8_000), 'il y a 8 s');
  assert.equal(ageText(5 * 60_000), 'il y a 5 min');
  assert.equal(ageText(2 * HOUR), 'il y a 2 h');
});

test('les 4 unités de temps sont dans l\'ordre et le jour est celle par défaut', () => {
  assert.deepEqual(TFS.map(t => t.label), ['1 h', '4 h', 'Jour', 'Semaine']);
  assert.equal(tfOf('inconnu').key, 'd1');
});

test('lastPer garde la dernière valeur de chaque semaine, posée sur le lundi', () => {
  const mon = Date.UTC(2026, 11, 7);
  assert.deepEqual(lastPer([[mon, 1], [mon + 3 * DAY, 2], [mon + 7 * DAY, 3]], 7 * DAY), [[mon, 2], [mon + 7 * DAY, 3]]);
  const pts = [[0, 1]];
  assert.equal(lastPer(pts, DAY), pts);
});

test('weeklyFlows : argent entré ou sorti chaque semaine, semaine en cours comprise', () => {
  const mon = Date.UTC(2026, 11, 7);
  const pts = [[mon - DAY, 100], [mon + 2 * DAY, 103], [mon + 6 * DAY, 105], [mon + 8 * DAY, 101]];
  assert.deepEqual(weeklyFlows(pts), [[mon, 5], [mon + 7 * DAY, -4]]);
  assert.deepEqual(weeklyFlows([]), []);
});

test('supplyCandles : bougies du total de stablecoins, ouverture = clôture d\'avant', () => {
  const mon = Date.UTC(2026, 11, 7);
  const pts = [[mon - DAY, 100], [mon, 98], [mon + 2 * DAY, 104], [mon + 6 * DAY, 103], [mon + 7 * DAY, 101]];
  const w = supplyCandles(pts, true);
  assert.deepEqual(w, [{ t: mon, o: 100, h: 104, l: 98, c: 103 }, { t: mon + 7 * DAY, o: 103, h: 103, l: 101, c: 101 }]);
  const d = supplyCandles(pts, false);
  assert.equal(d.length, 4);
  assert.deepEqual(d[0], { t: mon, o: 100, h: 100, l: 98, c: 98 });
});
