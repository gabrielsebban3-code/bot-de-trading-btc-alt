// Labo temporaire (Académie, module macro) : que disent vraiment les données sur le lien entre la macro et le BTC ?
// Sources gratuites : FRED (CSV public), Coinbase Exchange (bougies BTC-USD), calendrier FOMC de la Fed.
// Imprime un résumé JSON dans le journal de la CI. À supprimer avant fusion.
const UA = { 'User-Agent': 'Mozilla/5.0 (macro-lab; educational)' };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const out = {};

async function get(url, tries = 4) {
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url, { headers: UA });
      if (r.ok) return await r.text();
      console.log('HTTP', r.status, url);
    } catch (e) { console.log('ERR', e.message, url); }
    await sleep(1500 * (i + 1));
  }
  return null;
}

async function fred(id) {
  const t = await get(`https://fred.stlouisfed.org/graph/fredgraph.csv?id=${id}`);
  if (!t) return new Map();
  const m = new Map();
  for (const line of t.trim().split('\n').slice(1)) {
    const [d, v] = line.split(',');
    const x = Number(v);
    if (v !== '.' && v !== '' && Number.isFinite(x)) m.set(d, x);
  }
  return m;
}

async function coinbaseDaily() {
  const m = new Map();
  let end = Date.now();
  const start0 = Date.parse('2015-08-01');
  while (end > start0) {
    const start = Math.max(start0, end - 290 * 864e5);
    const t = await get(`https://api.exchange.coinbase.com/products/BTC-USD/candles?granularity=86400&start=${new Date(start).toISOString()}&end=${new Date(end).toISOString()}`);
    if (!t) break;
    for (const [ts, , , , close] of JSON.parse(t)) m.set(new Date(ts * 1000).toISOString().slice(0, 10), close);
    end = start - 864e5;
    await sleep(350);
  }
  return new Map([...m].sort());
}

async function coinbaseHourly(fromMs, toMs) {
  const t = await get(`https://api.exchange.coinbase.com/products/BTC-USD/candles?granularity=3600&start=${new Date(fromMs).toISOString()}&end=${new Date(toMs).toISOString()}`);
  if (!t) return [];
  return JSON.parse(t).map(([ts, low, high, open, close]) => ({ ts: ts * 1000, low, high, open, close })).sort((a, b) => a.ts - b.ts);
}

const r4 = x => x == null || !Number.isFinite(x) ? null : Math.round(x * 1e4) / 1e4;
const r1 = x => x == null || !Number.isFinite(x) ? null : Math.round(x * 10) / 10;
function corr(a, b) {
  const n = a.length; if (n < 10) return null;
  const ma = a.reduce((s, x) => s + x, 0) / n, mb = b.reduce((s, x) => s + x, 0) / n;
  let sab = 0, saa = 0, sbb = 0;
  for (let i = 0; i < n; i++) { sab += (a[i] - ma) * (b[i] - mb); saa += (a[i] - ma) ** 2; sbb += (b[i] - mb) ** 2; }
  return sab / Math.sqrt(saa * sbb);
}
// Log-rendements sur les dates communes (jours où les deux séries ont une valeur).
function pairedReturns(A, B, from = '0000', to = '9999') {
  const dates = [...A.keys()].filter(d => B.has(d) && d >= from && d <= to).sort();
  const ra = [], rb = [], ds = [];
  for (let i = 1; i < dates.length; i++) {
    ra.push(Math.log(A.get(dates[i]) / A.get(dates[i - 1])));
    rb.push(Math.log(B.get(dates[i]) / B.get(dates[i - 1])));
    ds.push(dates[i]);
  }
  return { ra, rb, ds };
}
// Pour les taux (en %), on compare les variations et non les log-rendements.
function pairedDiff(A, B, from, to) {
  const dates = [...A.keys()].filter(d => B.has(d) && d >= from && d <= to).sort();
  const ra = [], rb = [];
  for (let i = 1; i < dates.length; i++) {
    ra.push(Math.log(A.get(dates[i]) / A.get(dates[i - 1])));
    rb.push(B.get(dates[i]) - B.get(dates[i - 1]));
  }
  return { ra, rb };
}
const last = m => { const k = [...m.keys()].sort().at(-1); return k ? [k, m.get(k)] : null; };
const at = (m, d) => { // dernière valeur connue à la date d
  let best = null; for (const [k, v] of m) if (k <= d && (!best || k > best[0])) best = [k, v]; return best?.[1] ?? null;
};

const btc = await coinbaseDaily();
console.log('BTC jours', btc.size, [...btc.keys()][0], last(btc));
const ids = ['NASDAQCOM', 'SP500', 'DTWEXBGS', 'DGS10', 'DGS2', 'DFII10', 'T10Y2Y', 'DFF', 'WALCL', 'WTREGEN', 'RRPONTSYD', 'CPIAUCSL', 'CPILFESL', 'PCEPILFE', 'UNRATE', 'USREC', 'M2SL', 'DCOILWTICO', 'T5YIE'];
const S = {};
for (const id of ids) { S[id] = await fred(id); console.log(id, S[id].size, last(S[id])); await sleep(300); }
out.latest = Object.fromEntries(ids.map(id => [id, last(S[id])]));
out.latest.BTC = last(btc);

// 1) Corrélation des rendements quotidiens BTC vs Nasdaq, dollar, taux 10 ans, par année.
out.corrByYear = {};
for (let y = 2016; y <= 2026; y++) {
  const f = `${y}-01-01`, t = `${y}-12-31`;
  const nq = pairedReturns(btc, S.NASDAQCOM, f, t), usd = pairedReturns(btc, S.DTWEXBGS, f, t), y10 = pairedDiff(btc, S.DGS10, f, t), ry = pairedDiff(btc, S.DFII10, f, t);
  out.corrByYear[y] = { nasdaq: r4(corr(nq.ra, nq.rb)), dollar: r4(corr(usd.ra, usd.rb)), taux10: r4(corr(y10.ra, y10.rb)), tauxReel10: r4(corr(ry.ra, ry.rb)), n: nq.ra.length };
}
// Corrélation glissante 90 séances BTC/Nasdaq : min, max, part du temps au-dessus de 0,5 et sous 0.
{
  const { ra, rb, ds } = pairedReturns(btc, S.NASDAQCOM, '2018-01-01');
  const roll = [];
  for (let i = 90; i <= ra.length; i++) roll.push([ds[i - 1], corr(ra.slice(i - 90, i), rb.slice(i - 90, i))]);
  const vals = roll.map(x => x[1]);
  const mn = roll.reduce((a, b) => (b[1] < a[1] ? b : a)), mx = roll.reduce((a, b) => (b[1] > a[1] ? b : a));
  out.rollNasdaq90 = { min: [mn[0], r4(mn[1])], max: [mx[0], r4(mx[1])], shareAbove05: r4(vals.filter(v => v > 0.5).length / vals.length), shareBelow0: r4(vals.filter(v => v < 0).length / vals.length), last: [roll.at(-1)[0], r4(roll.at(-1)[1])],
    quarterly: roll.filter((_, i) => i % 63 === 0).map(([d, v]) => [d, r1(v * 100) / 100]) };
}
// Bêta : quand le Nasdaq fait +1 %, le BTC fait combien en moyenne (2020-2026) ?
{
  const { ra, rb } = pairedReturns(btc, S.NASDAQCOM, '2020-03-01');
  const mb = rb.reduce((s, x) => s + x, 0) / rb.length, ma = ra.reduce((s, x) => s + x, 0) / ra.length;
  let cov = 0, vb = 0; for (let i = 0; i < ra.length; i++) { cov += (ra[i] - ma) * (rb[i] - mb); vb += (rb[i] - mb) ** 2; }
  const sd = a => { const m = a.reduce((s, x) => s + x, 0) / a.length; return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / a.length); };
  out.betaNasdaq = { beta: r4(cov / vb), volBtcAn: r4(sd(ra) * Math.sqrt(252)), volNqAn: r4(sd(rb) * Math.sqrt(252)), r2: r4(corr(ra, rb) ** 2) };
}

// 2) Liquidité nette de la Fed = bilan (WALCL, millions) − compte du Trésor (WTREGEN, millions) − prises en pension inversées (RRPONTSYD, milliards).
const weeks = [...S.WALCL.keys()].sort().filter(d => d >= '2015-01-01');
const netLiq = new Map();
for (const d of weeks) {
  const w = S.WALCL.get(d), tga = at(S.WTREGEN, d), rrp = at(S.RRPONTSYD, d) ?? 0;
  if (w != null && tga != null) netLiq.set(d, (w - tga) / 1e6 - rrp / 1e3); // en milliers de milliards (T$)
}
out.netLiq = { first: [...netLiq].at(0), peak: [...netLiq].reduce((a, b) => (b[1] > a[1] ? b : a)), last: [...netLiq].at(-1),
  samples: [...netLiq].filter((_, i) => i % 26 === 0).map(([d, v]) => [d, r4(v)]) };
out.walcl = { peak: [...S.WALCL].reduce((a, b) => (b[1] > a[1] ? b : a)), at2020_03: at(S.WALCL, '2020-03-04'), last: last(S.WALCL) };
// Variations sur 13 semaines (un trimestre) : liquidité nette vs BTC, au même moment et avec décalage.
{
  const wk = [...netLiq.keys()].filter(d => d >= '2017-01-01');
  const btcAt = d => at(btc, d);
  const rows = [];
  for (let i = 13; i < wk.length; i++) {
    const a = btcAt(wk[i - 13]), b = btcAt(wk[i]);
    if (a && b) rows.push({ d: wk[i], dl: netLiq.get(wk[i]) - netLiq.get(wk[i - 13]), rb: Math.log(b / a) });
  }
  // sans recouvrement (un point par trimestre) pour ne pas gonfler la corrélation
  const nonOverlap = rows.filter((_, i) => i % 13 === 0);
  const res = {};
  for (const [name, lagQ] of [['meme_trimestre', 0], ['liquidite_avant_1t', 1]]) {
    const xs = [], ys = [];
    for (let i = 0; i + lagQ < nonOverlap.length; i++) { xs.push(nonOverlap[i].dl); ys.push(nonOverlap[i + lagQ].rb); }
    res[name] = { corr: r4(corr(xs, ys)), n: xs.length };
  }
  for (const [f, t] of [['2017', '2020'], ['2020', '2023'], ['2023', '2027']]) {
    const sub = nonOverlap.filter(r => r.d >= f && r.d < t);
    res[`meme_trimestre_${f}_${t}`] = { corr: r4(corr(sub.map(r => r.dl), sub.map(r => r.rb))), n: sub.length };
  }
  out.liqVsBtc = res;
}

// 3) Régimes de la Fed : BTC pendant les phases de hausse, de baisse et de pause du taux (DFF).
{
  const dff = [...S.DFF].filter(([d]) => d >= '2015-06-01');
  // un changement = variation de la moyenne mobile 5 j > 0,15 point par rapport à 30 jours avant
  const monthly = new Map();
  for (const [d, v] of dff) monthly.set(d.slice(0, 7), v);
  const months = [...monthly.keys()].sort();
  const reg = [];
  for (let i = 1; i < months.length - 1; i++) {
    const ch = monthly.get(months[i]) - monthly.get(months[i - 1]);
    const state = ch > 0.12 ? 'hausse' : ch < -0.12 ? 'baisse' : 'pause';
    const a = at(btc, `${months[i]}-28`), b = at(btc, `${months[i + 1]}-28`);
    if (a && b) reg.push({ m: months[i], state, r: Math.log(b / a) });
  }
  const agg = {};
  for (const s of ['hausse', 'baisse', 'pause']) {
    const rs = reg.filter(x => x.state === s).map(x => x.r);
    agg[s] = { mois: rs.length, moyenneMoisSuivantPct: r1((Math.exp(rs.reduce((p, x) => p + x, 0) / (rs.length || 1)) - 1) * 100), partHaussePct: r1(rs.filter(x => x > 0).length / (rs.length || 1) * 100) };
  }
  out.regimes = agg;
}

// 4) Points d'histoire : prix du BTC et niveaux macro à des dates clés.
const keyDates = {
  '2020-03-12': 'Krach Covid', '2020-03-15': 'Fed à 0 % + QE', '2021-11-10': 'Sommet BTC 2021', '2022-03-16': '1re hausse 2022',
  '2022-06-13': 'CPI 8,6 % publié le 10/06', '2022-06-15': 'Hausse 0,75', '2022-11-21': 'Creux FTX', '2023-03-10': 'SVB', '2023-07-26': 'Dernière hausse 2023',
  '2024-01-11': 'ETF spot', '2024-09-18': '1re baisse 2024', '2024-12-18': 'Fed 18 déc. 2024', '2025-04-08': 'Droits de douane',
  '2025-10-06': 'Sommet 2025 ?', '2025-12-10': 'Fed déc. 2025', '2026-01-28': 'Fed janv. 2026', '2026-06-17': 'Fed juin 2026', '2026-09-16': 'Hausse sept. 2026', '2026-10-28': 'Fed oct. 2026'
};
out.keyDates = Object.fromEntries(Object.entries(keyDates).map(([d, label]) => [d, { label, btc: r1(at(btc, d)), dff: at(S.DFF, d), y10: at(S.DGS10, d), y2: at(S.DGS2, d), dollar: at(S.DTWEXBGS, d), nasdaq: at(S.NASDAQCOM, d) }]));
// Sommets/creux BTC
{
  const arr = [...btc];
  const max = (f, t) => arr.filter(([d]) => d >= f && d <= t).reduce((a, b) => (b[1] > a[1] ? b : a));
  const min = (f, t) => arr.filter(([d]) => d >= f && d <= t).reduce((a, b) => (b[1] < a[1] ? b : a));
  out.btcExtremes = { top2021: max('2021-01-01', '2021-12-31'), low2022: min('2022-01-01', '2023-01-31'), top2024_26: max('2024-01-01', '2026-12-31'), low2026: min('2025-10-07', '2026-12-31') };
}

// 5) Inflation : glissement annuel CPI / CPI sous-jacent / PCE sous-jacent, pics et derniers points.
const yoy = m => { const o = new Map(); for (const [d, v] of m) { const p = m.get(`${Number(d.slice(0, 4)) - 1}${d.slice(4)}`); if (p) o.set(d, (v / p - 1) * 100); } return o; };
const cpiY = yoy(S.CPIAUCSL), coreY = yoy(S.CPILFESL), pceY = yoy(S.PCEPILFE);
const peak = m => [...m].filter(([d]) => d >= '2021').reduce((a, b) => (b[1] > a[1] ? b : a));
out.inflation = {
  cpiPeak: peak(cpiY), corePeak: peak(coreY), pcePeak: peak(pceY),
  cpiLast12: [...cpiY].slice(-12).map(([d, v]) => [d, r1(v * 10) / 10]), coreLast12: [...coreY].slice(-12).map(([d, v]) => [d, r1(v * 10) / 10]), pceLast6: [...pceY].slice(-6).map(([d, v]) => [d, r1(v * 10) / 10]),
  unrateLast6: [...S.UNRATE].slice(-6), oilLast: last(S.DCOILWTICO), breakeven5yLast: last(S.T5YIE)
};

// 6) Courbe des taux : périodes d'inversion du 10 ans − 2 ans et récession (USREC) dans les 24 mois.
{
  const arr = [...S.T10Y2Y].sort((a, b) => (a[0] < b[0] ? -1 : 1));
  const episodes = []; let cur = null;
  for (const [d, v] of arr) {
    if (v < 0 && !cur) cur = { start: d, min: v, minD: d };
    if (cur && v < cur.min) { cur.min = v; cur.minD = d; }
    if (v >= 0 && cur) { cur.end = d; episodes.push(cur); cur = null; }
  }
  if (cur) { cur.end = 'en cours'; episodes.push(cur); }
  const recStarts = []; let prev = 0;
  for (const [d, v] of [...S.USREC].sort()) { if (v === 1 && prev === 0) recStarts.push(d); prev = v; }
  // on fusionne les inversions séparées de moins de 120 jours
  const merged = [];
  for (const e of episodes) {
    const p = merged.at(-1);
    if (p && e.end !== 'en cours' && (Date.parse(e.start) - Date.parse(p.end)) / 864e5 < 120) { p.end = e.end; if (e.min < p.min) { p.min = e.min; p.minD = e.minD; } }
    else merged.push({ ...e });
  }
  out.curve = { episodes: merged.filter(e => (e.end === 'en cours' ? 999 : (Date.parse(e.end) - Date.parse(e.start)) / 864e5) > 20).map(e => ({ ...e, recessionWithin24m: recStarts.find(r => r >= e.start && (Date.parse(r) - Date.parse(e.start)) / 864e5 < 730) || null })), recStarts, last: last(S.T10Y2Y) };
}

// 7) Étude d'événements : le BTC autour des décisions de la Fed (14 h heure de New York).
{
  const pages = [await get('https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm')];
  for (const y of [2018, 2019, 2020]) pages.push(await get(`https://www.federalreserve.gov/monetarypolicy/fomchistorical${y}.htm`));
  const dates = new Set();
  for (const p of pages.filter(Boolean)) for (const [, d] of p.matchAll(/monetary(20\d{6})a\.htm/g)) dates.add(`${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6)}`);
  const fomc = [...dates].filter(d => !['2019-10-11', '2020-08-27', '2025-08-22', '2020-03-23', '2020-03-31'].includes(d)).filter(d => d >= '2018-01-01' && d <= new Date().toISOString().slice(0, 10)).sort();
  console.log('FOMC', fomc.length, fomc.join(' '));
  // fenêtre : de 13 h à 17 h heure de New York (17 h-21 h ou 18 h-22 h UTC selon l'heure d'été) ; on prend l'heure d'été US approximative
  const isDst = d => { const m = Number(d.slice(5, 7)); return m > 3 && m < 11 || (m === 3 && Number(d.slice(8)) > 10) || (m === 11 && Number(d.slice(8)) < 4); };
  const rows = [];
  for (const d of fomc) {
    const off = isDst(d) ? 4 : 5; // UTC = NY + off
    const t13 = Date.parse(`${d}T${String(13 + off).padStart(2, '0')}:00:00Z`);
    const h = await coinbaseHourly(t13 - 3600e3 * 24, t13 + 3600e3 * 30);
    await sleep(300);
    const i0 = h.findIndex(c => c.ts === t13); if (i0 < 0) continue;
    const win = h.slice(i0, i0 + 4); // 13 h-17 h NY
    const ctrl = h.slice(i0 - 24, i0 - 20); // mêmes heures la veille
    if (win.length < 4 || ctrl.length < 4) continue;
    const range = w => (Math.max(...w.map(c => c.high)) - Math.min(...w.map(c => c.low))) / w[0].open * 100;
    const move = w => (w.at(-1).close / w[0].open - 1) * 100;
    const next = h.slice(i0, i0 + 28); // jusqu'au lendemain 17 h
    rows.push({ d, range: range(win), ctrlRange: range(ctrl), move: move(win), move24: next.length >= 28 ? move(next) : null });
  }
  const med = a => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : null; };
  out.fomcStudy = {
    n: rows.length, medianRangePct: r1(med(rows.map(r => r.range)) * 100) / 100, medianCtrlRangePct: r1(med(rows.map(r => r.ctrlRange)) * 100) / 100,
    shareRangeAboveCtrl: r4(rows.filter(r => r.range > r.ctrlRange).length / rows.length),
    upAfter4h: r4(rows.filter(r => r.move > 0).length / rows.length),
    sameSign4hVs24h: r4(rows.filter(r => r.move24 != null && Math.sign(r.move) === Math.sign(r.move24)).length / rows.filter(r => r.move24 != null).length),
    biggest: [...rows].sort((a, b) => Math.abs(b.move) - Math.abs(a.move)).slice(0, 6).map(r => ({ d: r.d, move4h: r1(r.move * 10) / 10, move24h: r1(r.move24 * 10) / 10 })),
    last8: rows.slice(-8).map(r => ({ d: r.d, move4h: r1(r.move * 10) / 10, move24h: r1(r.move24 * 10) / 10, range: r1(r.range * 10) / 10 }))
  };
}

// 8) CPI : jours de publication (8 h 30 New York) tirés des « vintages » ALFRED, BTC de 8 h 30 à 12 h 30.
{
  const t = await get('https://alfred.stlouisfed.org/series/downloaddata?seid=CPIAUCSL'); // peut échouer, sans grave
  const t2 = await get('https://alfred.stlouisfed.org/graph/alfredgraph.csv?id=CPIAUCSL&vintage_date_mode=all');
  out.cpiVintageProbe = { a: t ? t.slice(0, 200) : null, b: t2 ? t2.slice(0, 300) : null };
}

// 9) Cas précis : CPI du 13/09/2022 et du 10/11/2022 (8 h 30 NY = 12 h 30 UTC l'été, 13 h 30 l'hiver), lundi 5 août 2024 (yen).
{
  const cases = { cpi_2022_09_13: '2022-09-13T12:30:00Z', cpi_2022_11_10: '2022-11-10T13:30:00Z', cpi_2022_06_10: '2022-06-10T12:30:00Z', yen_2024_08_05: '2024-08-04T00:00:00Z' };
  out.cases = {};
  for (const [k, t0] of Object.entries(cases)) {
    const t = Date.parse(t0);
    const h = await coinbaseHourly(t - 3600e3 * 2, t + 3600e3 * 60); await sleep(300);
    const i0 = h.findIndex(c => c.ts >= t); if (i0 < 0) continue;
    const o = h[i0].open, c4 = h[Math.min(i0 + 3, h.length - 1)].close, c24 = h[Math.min(i0 + 23, h.length - 1)].close;
    const lo = Math.min(...h.slice(i0, i0 + 48).map(c => c.low)), hi = Math.max(...h.slice(i0, i0 + 48).map(c => c.high));
    out.cases[k] = { open: o, after4h: c4, after24h: c24, low48h: lo, high48h: hi };
  }
  const jpy = await fred('DEXJPUS');
  out.cases.usdjpy = { '2024-07-10': at(jpy, '2024-07-10'), '2024-07-31': at(jpy, '2024-07-31'), '2024-08-05': at(jpy, '2024-08-05'), last: last(jpy) };
  out.cases.nasdaq2024 = { '2024-07-10': at(S.NASDAQCOM, '2024-07-10'), '2024-08-05': at(S.NASDAQCOM, '2024-08-05') };
  out.cases.btc2024 = { '2024-07-29': at(btc, '2024-07-29'), '2024-08-04': at(btc, '2024-08-04'), '2024-08-05': at(btc, '2024-08-05') };
  out.cases.dgs10hist = { '2020-08-04': at(S.DGS10, '2020-08-04'), '2023-10-19': at(S.DGS10, '2023-10-19'), max2026: [...S.DGS10].filter(([d]) => d >= '2026').reduce((a, b) => (b[1] > a[1] ? b : a)) };
  out.cases.dfii = { '2021-08-04': at(S.DFII10, '2021-08-04'), min: [...S.DFII10].reduce((a, b) => (b[1] < a[1] ? b : a)), last: last(S.DFII10) };
  out.cases.dollarExt = { max: [...S.DTWEXBGS].filter(([d]) => d >= '2020').reduce((a, b) => (b[1] > a[1] ? b : a)), min2026: [...S.DTWEXBGS].filter(([d]) => d >= '2025').reduce((a, b) => (b[1] < a[1] ? b : a)) };
  out.cases.cpiMonthly = [...S.CPIAUCSL].slice(-14);
  out.cases.coreMonthly = [...S.CPILFESL].slice(-14);
}

console.log('MACRO_LAB_JSON_START');
const s = JSON.stringify(out);
for (let i = 0; i < s.length; i += 3000) console.log('MACRO_LAB ' + s.slice(i, i + 3000));
console.log('MACRO_LAB_JSON_END');
