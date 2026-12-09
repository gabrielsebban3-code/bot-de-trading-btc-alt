// Labo temporaire (Académie, module « méthodes qui marchent ») : teste des méthodes connues sur BTC et ETH.
// Données : bougies journalières Coinbase. Signal calculé à la clôture du jour J, appliqué au rendement du jour J+1
// (aucune information du futur). Frais : 0,1 % à chaque changement de position. À supprimer avant fusion.
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function get(url) {
  for (let i = 0; i < 5; i++) {
    try { const r = await fetch(url, { headers: { 'User-Agent': 'methodes-lab' } }); if (r.ok) return await r.json(); console.log('HTTP', r.status); } catch (e) { console.log('ERR', e.message); }
    await sleep(1500 * (i + 1));
  }
  return null;
}
async function daily(pair, from) {
  const m = new Map(); let end = Date.now(); const s0 = Date.parse(from);
  while (end > s0) {
    const start = Math.max(s0, end - 290 * 864e5);
    const j = await get(`https://api.exchange.coinbase.com/products/${pair}/candles?granularity=86400&start=${new Date(start).toISOString()}&end=${new Date(end).toISOString()}`);
    if (!j) break;
    for (const [ts, low, high, open, close] of j) m.set(new Date(ts * 1000).toISOString().slice(0, 10), { low, high, open, close });
    end = start - 864e5; await sleep(350);
  }
  return [...m].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([d, c]) => ({ d, ...c }));
}
const FEE = 0.001;
const r2 = x => Math.round(x * 100) / 100;

// Backtest : pos[i] = exposition décidée à la clôture du jour i (0, 1, ou fraction ; -1 pour short), appliquée au jour i+1.
function run(bars, pos, from, to) {
  let eq = 1, peak = 1, dd = 0, prev = 0, trades = 0, inv = 0, n = 0;
  const rets = [], curve = [];
  for (let i = 1; i < bars.length; i++) {
    const d = bars[i].d; if (d < from || d > to) { prev = pos[i - 1] ?? 0; continue; }
    const p = pos[i - 1] ?? 0;
    const r = bars[i].close / bars[i - 1].close - 1;
    let day = p * r - Math.abs(p - prev) * FEE;
    if (p !== 0 && Math.sign(p) !== Math.sign(prev)) trades++;
    prev = p; eq *= 1 + day; peak = Math.max(peak, eq); dd = Math.max(dd, 1 - eq / peak);
    rets.push(day); if (p !== 0) inv++; n++;
    if (d.endsWith('-01') || i === bars.length - 1) curve.push([d.slice(0, 7), Math.round(eq * 1000) / 1000]);
  }
  const yrs = n / 365, mean = rets.reduce((s, x) => s + x, 0) / n, sd = Math.sqrt(rets.reduce((s, x) => s + (x - mean) ** 2, 0) / n);
  return { mult: r2(eq), cagr: r2((eq ** (1 / yrs) - 1) * 100), maxDD: r2(dd * 100), sharpe: r2(mean / sd * Math.sqrt(365)), investi: r2(inv / n * 100), trades, curve };
}
const sma = (a, n) => a.map((_, i) => i < n - 1 ? null : a.slice(i - n + 1, i + 1).reduce((s, x) => s + x, 0) / n);
function rsi(c, n) {
  const out = Array(c.length).fill(null); let g = 0, l = 0;
  for (let i = 1; i < c.length; i++) {
    const ch = c[i] - c[i - 1], up = Math.max(ch, 0), dn = Math.max(-ch, 0);
    if (i <= n) { g += up / n; l += dn / n; if (i === n) out[i] = 100 - 100 / (1 + g / (l || 1e-9)); continue; }
    g = (g * (n - 1) + up) / n; l = (l * (n - 1) + dn) / n; out[i] = 100 - 100 / (1 + g / (l || 1e-9));
  }
  return out;
}
function strategies(bars) {
  const c = bars.map(b => b.close), N = c.length;
  const S = {};
  S.garder = c.map(() => 1);
  const m200 = sma(c, 200), m50 = sma(c, 50), m100 = sma(c, 100), m20 = sma(c, 20);
  S.moyenne200 = c.map((x, i) => m200[i] != null && x > m200[i] ? 1 : 0);
  S.moyenne100 = c.map((x, i) => m100[i] != null && x > m100[i] ? 1 : 0);
  S.moyenne50 = c.map((x, i) => m50[i] != null && x > m50[i] ? 1 : 0);
  S.croisement50_200 = c.map((_, i) => m200[i] != null && m50[i] > m200[i] ? 1 : 0);
  for (const L of [7, 14, 28, 56, 112]) S['elan' + L] = c.map((x, i) => i >= L && x > c[i - L] ? 1 : 0);
  // Cassure : entre si clôture > plus haut des 20 jours précédents, sort si clôture < plus bas des 10 jours précédents.
  { let p = 0; S.cassure20_10 = c.map((x, i) => { if (i < 20) return 0; const hi = Math.max(...c.slice(i - 20, i)), lo = Math.min(...c.slice(i - 10, i)); if (p === 0 && x > hi) p = 1; else if (p === 1 && x < lo) p = 0; return p; }); }
  { let p = 0; S.cassure55_20 = c.map((x, i) => { if (i < 55) return 0; const hi = Math.max(...c.slice(i - 55, i)), lo = Math.min(...c.slice(i - 20, i)); if (p === 0 && x > hi) p = 1; else if (p === 1 && x < lo) p = 0; return p; }); }
  // Long et short selon la moyenne 200.
  S.longShort200 = c.map((x, i) => m200[i] == null ? 0 : x > m200[i] ? 1 : -1);
  // Retour à la moyenne : achat RSI(14) < 30, revente RSI > 50. Et RSI(2) < 10, revente > 70.
  { const r = rsi(c, 14); let p = 0; S.rsi14_achat30 = c.map((_, i) => { if (r[i] == null) return 0; if (p === 0 && r[i] < 30) p = 1; else if (p === 1 && r[i] > 50) p = 0; return p; }); }
  { const r = rsi(c, 2); let p = 0; S.rsi2 = c.map((_, i) => { if (r[i] == null) return 0; if (p === 0 && r[i] < 10) p = 1; else if (p === 1 && r[i] > 70) p = 0; return p; }); }
  // Vendre la surchauffe : sortir quand RSI(14) > 70, revenir quand < 50.
  { const r = rsi(c, 14); let p = 1; S.vendreSurchauffe = c.map((_, i) => { if (r[i] == null) return 1; if (p === 1 && r[i] > 70) p = 0; else if (p === 0 && r[i] < 50) p = 1; return p; }); }
  // Ciblage de volatilité : exposition = 60 % / volatilité des 30 derniers jours (annualisée), plafonnée à 1.
  const vol = c.map((_, i) => { if (i < 31) return null; const rs = []; for (let k = i - 29; k <= i; k++) rs.push(Math.log(c[k] / c[k - 1])); const m = rs.reduce((s, x) => s + x, 0) / 30; return Math.sqrt(rs.reduce((s, x) => s + (x - m) ** 2, 0) / 29 * 365); });
  const tgt = v => v == null ? 0 : Math.round(Math.min(1, 0.6 / v) * 20) / 20; // pas de 5 % pour limiter les frais
  S.volCible = c.map((_, i) => tgt(vol[i]));
  S.moyenne200_volCible = c.map((x, i) => (S.moyenne200[i] ? tgt(vol[i]) : 0));
  // Week-end : n'être investi que du vendredi soir au lundi soir (sam, dim, lun), ou l'inverse.
  S.weekend = bars.map(b => { const wd = new Date(b.d + 'T00:00:00Z').getUTCDay(); return [5, 6, 0].includes(wd) ? 1 : 0; });
  S.semaine = S.weekend.map(x => 1 - x);
  return S;
}
// Hasard : même part du temps investi que la moyenne 200, mais des périodes tirées au sort (blocs de 30 jours).
function randomBaseline(bars, share, from, to, runs = 500) {
  let seed = 12345; const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  const res = [];
  for (let k = 0; k < runs; k++) {
    const pos = []; let cur = 0;
    for (let i = 0; i < bars.length; i++) { if (i % 30 === 0) cur = rnd() < share ? 1 : 0; pos.push(cur); }
    res.push(run(bars, pos, from, to));
  }
  const s = res.map(r => r.maxDD).sort((a, b) => a - b), m = res.map(r => r.mult).sort((a, b) => a - b), sh = res.map(r => r.sharpe).sort((a, b) => a - b);
  return { multMedian: m[runs / 2], multP90: m[Math.floor(runs * 0.9)], ddMedian: s[runs / 2], sharpeMedian: sh[runs / 2], sharpeP95: sh[Math.floor(runs * 0.95)] };
}
function dowStats(bars, from, to) {
  const days = ['dim', 'lun', 'mar', 'mer', 'jeu', 'ven', 'sam'], acc = days.map(() => []);
  for (let i = 1; i < bars.length; i++) { if (bars[i].d < from || bars[i].d > to) continue; acc[new Date(bars[i].d + 'T00:00:00Z').getUTCDay()].push(bars[i].close / bars[i - 1].close - 1); }
  return Object.fromEntries(days.map((d, k) => { const a = acc[k], m = a.reduce((s, x) => s + x, 0) / a.length, sd = Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / a.length); return [d, { moyPct: r2(m * 1e4) / 100, tStat: r2(m / (sd / Math.sqrt(a.length))), n: a.length, partHausse: r2(a.filter(x => x > 0).length / a.length * 100) }]; }));
}
function monthStats(bars) {
  const acc = Array.from({ length: 12 }, () => []); const byM = new Map();
  for (const b of bars) byM.set(b.d.slice(0, 7), b.close);
  const ks = [...byM.keys()].sort();
  for (let i = 1; i < ks.length; i++) acc[Number(ks[i].slice(5)) - 1].push(byM.get(ks[i]) / byM.get(ks[i - 1]) - 1);
  return acc.map((a, k) => ({ mois: k + 1, moyPct: r2(a.reduce((s, x) => s + x, 0) / a.length * 100), medPct: r2([...a].sort((x, y) => x - y)[Math.floor(a.length / 2)] * 100), hausse: a.filter(x => x > 0).length, n: a.length }));
}
function dca(bars, from, to) {
  // 100 € chaque lundi vs tout investir au début (même total), BTC.
  const sel = bars.filter(b => b.d >= from && b.d <= to); const mondays = sel.filter(b => new Date(b.d + 'T00:00:00Z').getUTCDay() === 1);
  let qty = 0; for (const b of mondays) qty += 100 / b.close;
  const total = 100 * mondays.length, last = sel.at(-1).close;
  const lump = total / mondays[0].close * last;
  let worst = Infinity; let q = 0, put = 0; for (const b of sel) { if (new Date(b.d + 'T00:00:00Z').getUTCDay() === 1) { q += 100 / b.close; put += 100; } worst = Math.min(worst, q * b.close / put - 1); }
  return { semaines: mondays.length, investi: total, valeurDCA: Math.round(qty * last), valeurToutAuDebut: Math.round(lump), pireMomentDCA: r2(worst * 100) };
}
// DCA vs tout au début, sur toutes les fenêtres de 2 ans qui commencent un lundi : qui gagne le plus souvent ?
function dcaWindows(bars) {
  const mondays = bars.map((b, i) => [b, i]).filter(([b]) => new Date(b.d + 'T00:00:00Z').getUTCDay() === 1);
  let dcaWins = 0, n = 0, dcaBetterDD = 0;
  for (let k = 0; k + 104 < mondays.length; k += 4) {
    const win = mondays.slice(k, k + 105); let q = 0; for (const [b] of win.slice(0, 104)) q += 100 / b.close;
    const end = win[104][0].close, dcaV = q * end, lumpV = 10400 / win[0][0].close * end;
    if (dcaV > lumpV) dcaWins++; n++;
  }
  return { fenetres: n, dcaGagnePct: r2(dcaWins / n * 100) };
}

const out = {};
for (const [pair, from] of [['BTC-USD', '2015-07-20'], ['ETH-USD', '2016-05-18']]) {
  const bars = await daily(pair, from);
  console.log(pair, bars.length, bars[0]?.d, bars.at(-1)?.d);
  const S = strategies(bars);
  const startTest = pair === 'BTC-USD' ? '2016-03-01' : '2017-01-01';
  const periods = { tout: [startTest, '2099'], avant2021: [startTest, '2020-12-31'], depuis2021: ['2021-01-01', '2099'] };
  const res = {};
  for (const [name, pos] of Object.entries(S)) {
    res[name] = {};
    for (const [pn, [f, t]] of Object.entries(periods)) { const r = run(bars, pos, f, t); if (pn !== 'tout') delete r.curve; res[name][pn] = r; }
  }
  // garder seulement les courbes utiles (mensuelles) pour les graphiques
  for (const k of Object.keys(res)) if (!['garder', 'moyenne200', 'cassure20_10', 'volCible', 'moyenne200_volCible', 'rsi14_achat30', 'elan28'].includes(k)) delete res[k].tout.curve;
  const share = res.moyenne200.tout.investi / 100;
  out[pair] = { res, hasard_meme_temps_que_m200: randomBaseline(bars, share, ...periods.tout), joursSemaine: dowStats(bars, ...periods.tout), joursSemaineDepuis2021: dowStats(bars, ...periods.depuis2021), mois: monthStats(bars.filter(b => b.d >= startTest)) };
  if (pair === 'BTC-USD') { out.dca = { depuisSommet2021: dca(bars, '2021-11-08', '2099'), depuis2018: dca(bars, '2018-01-01', '2099'), depuis2022: dca(bars, '2022-01-03', '2099') }; out.dcaFenetres2ans = dcaWindows(bars.filter(b => b.d >= '2016-01-01')); }
}
console.log('METH_JSON_START');
const s = JSON.stringify(out);
for (let i = 0; i < s.length; i += 3000) console.log('METH ' + s.slice(i, i + 3000));
console.log('METH_JSON_END');
