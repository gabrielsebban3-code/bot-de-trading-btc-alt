// Labo 10 (8 décembre 2026) : les indicateurs du site s'aident-ils entre eux ?
// On croise deux à deux les indicateurs déjà sur Dinexo (agitation de la Fourchette, tendance des Setups, élan 30 jours,
// gros traders Binance, foule long/short, acheteurs pressés, open interest 7 j, funding 7 j, peur et avidité,
// liquidations Hyperliquid) et on regarde si une combinaison change nettement :
//   - la chance que l'objectif soit touché avant le stop (achat et vente, 7 et 30 jours, comme l'outil du site),
//   - la chance que le prix reste dans la Fourchette probable (7 et 30 jours),
//   - les résultats des trades de l'onglet Setups.
// Méthode honnête : chaque indicateur est classé bas / milieu / haut par rapport aux 180 jours PRÉCÉDENTS seulement.
// Les combinaisons sont choisies sur les premières années, puis vérifiées sur les années suivantes (jamais vues),
// et la même recherche est refaite 100 fois sur des données décalées dans le temps (où rien ne peut marcher) pour
// savoir combien de « trouvailles » le hasard seul produit. Temporaire, à supprimer avant toute fusion.
// Usage : node scripts/lab/lab10.mjs <dossier lab-data>
import fs from 'node:fs';
import path from 'node:path';
import { MODES, SCORE, marketOf, scanAsset, dailyContext } from '../lib/setups.mjs';
import { volMix } from './fourchette-copie.mjs';

const DIR = process.argv[2];
const D = 86_400_000, H = 3_600_000;
const SYMS = ['BTC', 'ETH', 'SOL', 'XRP', 'DOGE', 'BNB', 'LINK', 'AVAX', 'ADA'];
const END = Date.UTC(2026, 11, 1);
const iso = t => new Date(t).toISOString().slice(0, 10);
const log = (...a) => console.log(...a);

// ---------- Lecture ----------
function csvRows(sub, prefix) {
  const out = [], dir = path.join(DIR, sub);
  if (!fs.existsSync(dir)) return out;
  for (const f of fs.readdirSync(dir).filter(f => f.startsWith(prefix) && f.endsWith('.csv')).sort()) {
    for (const line of fs.readFileSync(path.join(dir, f), 'utf8').split('\n')) out.push(line.split(','));
  }
  return out;
}
function klines(sub, prefix) {
  const rows = [];
  for (const p of csvRows(sub, prefix)) {
    if (p.length < 6 || isNaN(+p[0])) continue;
    let t = +p[0]; if (t > 1e14) t = Math.floor(t / 1000);
    if (t >= END) continue;
    rows.push({ t, o: +p[1], h: +p[2], l: +p[3], c: +p[4], v: +p[5], closed: true });
  }
  rows.sort((a, b) => a.t - b.t);
  return rows.filter((r, k) => k === 0 || r.t !== rows[k - 1].t);
}
const readJson = f => { try { return JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8')); } catch { return null; } };
const dayOf = t => Math.floor(t / D);

// Bitstamp BTC (depuis 2011) pour allonger l'historique du BTC, et vérifier que deux sources de prix concordent.
const bitstamp = {};
for (const pair of ['btcusd', 'ethusd']) {
  const m = new Map();
  for (const f of fs.readdirSync(DIR).filter(f => f.startsWith(`bitstamp-${pair}-`))) {
    for (const c of readJson(f)?.data?.ohlc ?? []) {
      const d = Math.floor(+c.timestamp / 86400), v = [+c.open, +c.high, +c.low, +c.close];
      if (v.every(x => x > 0) && v[1] > v[2] && d * D < END) m.set(d, { t: d * D, o: v[0], h: v[1], l: v[2], c: v[3] });
    }
  }
  bitstamp[pair] = [...m.values()].sort((a, b) => a.t - b.t);
}

// ---------- Données par crypto, jour par jour ----------
const COIN = {};
for (const s of SYMS) {
  let daily = klines('spot', `${s}USDT-1d-`);
  const fut = klines('fut', `${s}USDT-1d-`);
  if (!daily.length) daily = fut;
  // Concordance des prix Binance / Bitstamp (écart médian des clôtures).
  const bs = s === 'BTC' ? bitstamp.btcusd : s === 'ETH' ? bitstamp.ethusd : null;
  if (bs?.length) {
    const bm = new Map(bs.map(b => [dayOf(b.t), b.c]));
    const diffs = daily.filter(b => bm.has(dayOf(b.t))).map(b => Math.abs(b.c / bm.get(dayOf(b.t)) - 1)).sort((a, b) => a - b);
    log(`SOURCE|prix ${s} Binance vs Bitstamp|${diffs.length} jours communs|écart médian ${(diffs[diffs.length >> 1] * 100).toFixed(2)} %|95e centile ${(diffs[Math.floor(diffs.length * 0.95)] * 100).toFixed(2)} %`);
    if (s === 'BTC') { // BTC : on met Bitstamp devant Binance pour remonter à 2011.
      const first = daily[0].t;
      daily = [...bs.filter(b => b.t < first).map(b => ({ ...b, v: 0, closed: true })), ...daily];
    }
  }
  COIN[s] = { daily, fut, d0: dayOf(daily[0].t) };
}

// Métriques Binance (une ligne toutes les 5 min) : on garde la valeur de 23 h UTC, et la moyenne du jour pour les acheteurs pressés.
const MET = {}, FUND = {};
for (const s of SYMS) {
  const top = new Map(), crowd = new Map(), oi = new Map(), tk = new Map();
  for (const p of csvRows('fut', `${s}USDT-metrics-`)) {
    if (p.length < 8 || !p[0].includes(':')) continue;
    const t = Date.parse(p[0].replace(' ', 'T') + 'Z');
    if (!Number.isFinite(t)) continue;
    const dt = new Date(t), d = dayOf(t);
    const num = k => (p[k] === '' ? NaN : +p[k]);
    if (num(7) > 0) { const a = tk.get(d) ?? [0, 0]; a[0] += Math.log(num(7)); a[1]++; tk.set(d, a); }
    if (dt.getUTCHours() !== 23 || dt.getUTCMinutes() !== 0) continue;
    if (num(5) > 0) top.set(d, num(5));
    if (num(6) > 0) crowd.set(d, num(6));
    if (num(3) > 0) oi.set(d, num(3));
  }
  MET[s] = { top, crowd, oi, tk: new Map([...tk].filter(([, a]) => a[1] >= 200).map(([d, a]) => [d, a[0] / a[1]])) };
  const fr = [];
  for (const p of csvRows('fut', `${s}USDT-fundingRate-`)) { if (!isNaN(+p[0]) && +p[0] < END) fr.push([+p[0], +p[2]]); }
  FUND[s] = fr.sort((a, b) => a[0] - b[0]);
}
const fngJ = readJson('fng.json');
const FNG = new Map((fngJ?.data ?? []).map(x => [dayOf(+x.timestamp * 1000), +x.value]));
// Liquidations Hyperliquid (site de stats, figé au 2026-04-03) : montant liquidé par crypto et par jour.
const LIQ = {};
for (const x of readJson('hl-liq.json')?.chart_data ?? readJson('hl-liq.json') ?? []) {
  if (!x || !x.coin) continue;
  const d = dayOf(typeof x.time === 'number' ? x.time : Date.parse(x.time));
  (LIQ[x.coin] ??= new Map()).set(d, (LIQ[x.coin].get(d) ?? 0) + (+x.daily_notional_liquidated || 0));
}
const span = m => (m && m.size ? `${iso(Math.min(...m.keys()) * D)} → ${iso(Math.max(...m.keys()) * D)} (${m.size} j)` : 'vide');
log(`DATA|BTC prix ${iso(COIN.BTC.daily[0].t)} → ${iso(COIN.BTC.daily.at(-1).t)} · ADA ${iso(COIN.ADA.daily[0].t)}`);
log(`DATA|gros traders BTC ${span(MET.BTC.top)} · foule ${span(MET.BTC.crowd)} · pressés ${span(MET.BTC.tk)} · OI ${span(MET.BTC.oi)}`);
log(`DATA|funding BTC ${FUND.BTC.length ? iso(FUND.BTC[0][0]) : '—'} (${FUND.BTC.length}) · peur/avidité ${span(FNG)} · liquidations HL BTC ${span(LIQ.BTC)}`);

// ---------- Deuxième source : OKX (gros traders, foule, acheteurs pressés, funding) ----------
const okxRaw = readJson('okx.json') ?? {};
function rankCorr(a, b) {
  const n = a.length; if (n < 20) return null;
  const rk = v => { const o = v.map((x, i) => [x, i]).sort((p, q) => p[0] - q[0]); const r = new Array(n); o.forEach(([, i], k) => { r[i] = k; }); return r; };
  const ra = rk(a), rb = rk(b), m = (n - 1) / 2;
  let sab = 0, saa = 0, sbb = 0; for (let i = 0; i < n; i++) { sab += (ra[i] - m) * (rb[i] - m); saa += (ra[i] - m) ** 2; sbb += (rb[i] - m) ** 2; }
  return sab / Math.sqrt(saa * sbb);
}
const CONC = {};
for (const [k, label] of [['top', 'gros traders'], ['crowd', 'foule long/short'], ['tk', 'acheteurs pressés'], ['fund', 'funding']]) {
  const cs = [];
  for (const s of SYMS) {
    const o = okxRaw[k]?.[s]; if (!o?.length) continue;
    let bin;
    if (k === 'fund') { const m = new Map(); for (const [t, v] of FUND[s]) m.set(Math.round(t / (8 * H)), v); bin = m; }
    else bin = MET[s][k];
    const pairs = o.map(([t, v]) => [k === 'fund' ? bin.get(Math.round(t / (8 * H))) : bin.get(dayOf(t) - (k === 'tk' ? 0 : 0)), v]).filter(([a, b]) => Number.isFinite(a) && Number.isFinite(b));
    const c = rankCorr(pairs.map(p => p[0]), pairs.map(p => p[1]));
    if (c !== null) cs.push([s, c, pairs.length]);
  }
  const med = cs.length ? cs.map(c => c[1]).sort((a, b) => a - b)[cs.length >> 1] : null;
  CONC[k] = med;
  log(`SOURCE|${label} Binance vs OKX|${cs.map(([s, c, n]) => `${s} ${c.toFixed(2)} (${n})`).join(' · ') || 'pas de données OKX'}|médiane ${med === null ? '—' : med.toFixed(2)}`);
}

// ---------- Indicateurs : valeur du jour d (connue à la clôture), puis zone bas / milieu / haut vs 180 jours précédents ----------
const IND = {
  agit: { label: 'agitation (Fourchette)', dirFlip: false },
  tend: { label: 'tendance des Setups', dirFlip: true, cat: true },
  elan: { label: 'élan 30 jours (bougie du mois)', dirFlip: true },
  gros: { label: 'gros traders Binance', dirFlip: true },
  foule: { label: 'foule long/short', dirFlip: true },
  presse: { label: 'acheteurs pressés', dirFlip: true },
  oi7: { label: 'open interest 7 j', dirFlip: false },
  fund: { label: 'funding 7 j', dirFlip: true },
  peur: { label: 'peur et avidité', dirFlip: true },
  liq: { label: 'liquidations Hyperliquid', dirFlip: false },
};
const KEYS = Object.keys(IND);
const W = 180, WMIN = 120;
function zones(vals) { // vals : tableau par jour (null si inconnu) → 0/1/2 ou null
  return vals.map((v, i) => {
    if (v == null || !Number.isFinite(v)) return null;
    let below = 0, n = 0;
    for (let k = Math.max(0, i - W); k < i; k++) { const x = vals[k]; if (x != null && Number.isFinite(x)) { n++; if (x < v) below++; else if (x === v) below += 0.5; } }
    if (n < WMIN) return null;
    const r = below / n; return r < 1 / 3 ? 0 : r > 2 / 3 ? 2 : 1;
  });
}
const ROWS = []; // un objet par crypto : jours, zones, cibles
for (const s of SYMS) {
  const { daily, d0 } = COIN[s];
  const n = daily.length;
  // Jours manquants : on remet le tableau sur une grille quotidienne continue.
  const N = dayOf(daily.at(-1).t) - d0 + 1;
  const C = new Array(N).fill(null), Hh = new Array(N).fill(null), Ll = new Array(N).fill(null);
  for (const b of daily) { const i = dayOf(b.t) - d0; C[i] = b.c; Hh[i] = b.h; Ll[i] = b.l; }
  for (let i = 1; i < N; i++) if (C[i] == null) { C[i] = C[i - 1]; Hh[i] = C[i]; Ll[i] = C[i]; }
  const vm = volMix(C);
  const dc = dailyContext(daily);
  const tmap = new Map(dc.daily.map((b, k) => [dayOf(b.t), dc.trend[k]]));
  const raw = {};
  raw.agit = vm;
  raw.tend = C.map((_, i) => { const t = tmap.get(d0 + i); return t === 'haussière' ? 2 : t === 'baissière' ? 0 : t === 'neutre' && i > 60 ? 1 : null; });
  raw.elan = C.map((c, i) => (i >= 30 ? Math.log(c / C[i - 30]) : null));
  const M = MET[s];
  raw.gros = C.map((_, i) => { const v = M.top.get(d0 + i); return v ? Math.log(v) : null; });
  raw.foule = C.map((_, i) => { const v = M.crowd.get(d0 + i); return v ? Math.log(v) : null; });
  raw.presse = C.map((_, i) => M.tk.get(d0 + i) ?? null);
  raw.oi7 = C.map((_, i) => { const a = M.oi.get(d0 + i), b = M.oi.get(d0 + i - 7); return a && b ? a / b - 1 : null; });
  const fr = FUND[s]; let p0 = 0;
  raw.fund = C.map((_, i) => {
    const T = (d0 + i + 1) * D; if (!fr.length || fr[0][0] > T - 7 * D) return null;
    while (p0 < fr.length && fr[p0][0] < T - 7 * D) p0++;
    let m = 0, k = 0; for (let q = p0; q < fr.length && fr[q][0] < T; q++) { m += fr[q][1]; k++; }
    return k >= 15 ? m / k : null;
  });
  raw.peur = C.map((_, i) => FNG.get(d0 + i) ?? null);
  const L = LIQ[s];
  raw.liq = C.map((_, i) => {
    if (!L) return null;
    const a = [0, 1, 2].map(k => L.get(d0 + i - k)); if (a.some(x => x == null)) return null;
    return Math.log(1 + a.reduce((x, y) => x + y, 0));
  });
  const Z = {};
  for (const k of KEYS) Z[k] = IND[k].cat ? raw[k] : zones(raw[k]);
  // Cibles (le futur, jamais utilisé pour classer) : objectif avant stop en « jours d'agitation », et prix dans la Fourchette.
  const T = { o7L: [], o7S: [], o30L: [], o30S: [], in7: [], in30: [] };
  const X = { 7: new Array(N).fill(null), 30: new Array(N).fill(null) };
  for (let i = 0; i < N; i++) {
    const v = vm[i];
    if (v == null || i + 30 >= N) { for (const k in T) T[k].push(null); continue; }
    const sd = v / Math.sqrt(365);
    const hit = (hz, a, b, long) => {
      for (let k = 1; k <= hz; k++) {
        const up = Math.log(Hh[i + k] / C[i]) / sd, dn = -Math.log(Ll[i + k] / C[i]) / sd;
        const toT = long ? up : dn, toS = long ? dn : up;
        if (toS >= b) return 0; if (toT >= a) return 1;
      }
      return 0;
    };
    T.o7L.push(hit(7, 2, 1, true)); T.o7S.push(hit(7, 2, 1, false));
    T.o30L.push(hit(30, 4, 2, true)); T.o30S.push(hit(30, 4, 2, false));
    T.in7.push(+(Math.abs(Math.log(C[i + 7] / C[i])) <= v * Math.sqrt(7 / 365)));
    T.in30.push(+(Math.abs(Math.log(C[i + 30] / C[i])) <= v * Math.sqrt(30 / 365)));
    X[7][i] = Math.abs(Math.log(C[i + 7] / C[i])) / (v * Math.sqrt(7 / 365));
    X[30][i] = Math.abs(Math.log(C[i + 30] / C[i])) / (v * Math.sqrt(30 / 365));
  }
  ROWS.push({ s, d0, N, Z, T, X });
  const cov = KEYS.map(k => { const f = Z[k].findIndex(x => x != null); return `${k} ${f < 0 ? '—' : iso((d0 + f) * D)}`; }).join(' · ');
  log(`ZONES|${s}|premier jour classé : ${cov}`);
}

// ---------- Recherche des combinaisons ----------
const TG = { o7L: 'achat, objectif 2 / stop 1, 7 j', o7S: 'vente, objectif 2 / stop 1, 7 j', o30L: 'achat, objectif 4 / stop 2, 30 j', o30S: 'vente, objectif 4 / stop 2, 30 j', in7: 'reste dans la Fourchette 7 j', in30: 'reste dans la Fourchette 30 j' };
const TGK = Object.keys(TG);
const ZN = ['bas', 'milieu', 'haut'], TN = ['baissière', 'neutre', 'haussière'];
const zname = (k, z) => `${IND[k].label} ${(IND[k].cat ? TN : ZN)[z]}`;
// Coupure entraînement / vérification selon les indicateurs du couple.
const SPLIT = { L: Date.UTC(2022, 0, 1), M: Date.UTC(2024, 0, 1), H: Date.UTC(2024, 10, 1) };
const blockOf = ks => (ks.includes('liq') ? 'H' : ks.some(k => ['gros', 'foule', 'presse', 'oi7'].includes(k)) ? 'M' : 'L');
const MIN_N = 150, MIN_EP = 6;

// Comptages pour un ensemble d'indicateurs ks (1 ou 2), décalage de cible shift (0 = vraies données).
function tally(ks, shift) {
  const split = dayOf(SPLIT[blockOf(ks)]);
  const nc = ks.length === 1 ? 3 : 9;
  const mk = () => ({ n: new Float64Array(nc * 6), y: new Float64Array(nc * 6), ep: new Float64Array(nc * 6), bn: new Float64Array(6), by: new Float64Array(6),
    sn: [new Float64Array(18), new Float64Array(18)], sy: [new Float64Array(18), new Float64Array(18)] });
  const P = [mk(), mk()];
  for (const r of ROWS) {
    const zs = ks.map(k => r.Z[k]);
    const last = new Int32Array(nc).fill(-9);
    for (let i = 0; i < r.N; i++) {
      let cell = 0, ok = true; const zv = [];
      for (let q = 0; q < ks.length; q++) { const z = zs[q][i]; if (z == null) { ok = false; break; } zv.push(z); cell = cell * 3 + z; }
      if (!ok) continue;
      let j = i;
      if (shift) { j = i + shift; while (j >= r.N) j -= r.N - 400; } // décalage circulaire : la cible ne correspond plus au jour
      const p = P[r.d0 + i < split ? 0 : 1];
      const newEp = last[cell] !== i - 1; last[cell] = i;
      for (let t = 0; t < 6; t++) {
        const y = r.T[TGK[t]][j]; if (y == null) continue;
        p.n[cell * 6 + t]++; p.y[cell * 6 + t] += y; if (newEp) p.ep[cell * 6 + t]++;
        p.bn[t]++; p.by[t] += y;
        for (let q = 0; q < ks.length; q++) { p.sn[q][zv[q] * 6 + t]++; p.sy[q][zv[q] * 6 + t] += y; }
      }
    }
  }
  return P;
}
// Une trouvaille : la case fait nettement mieux que la moyenne (et, pour un couple, que chaque indicateur seul),
// d'abord sur l'entraînement, puis encore sur la vérification.
const GAIN_TR = 0.06, GAIN_VA = 0.04, ADD_TR = 0.04, ADD_VA = 0.03;
function search(ks, shift, report) {
  const P = tally(ks, shift);
  const nc = ks.length === 1 ? 3 : 9, found = [], tried = [];
  for (let c = 0; c < nc; c++) {
    const zv = ks.length === 1 ? [c] : [Math.floor(c / 3), c % 3];
    for (let t = 0; t < 6; t++) {
      const st = P.map(p => {
        const n = p.n[c * 6 + t], rate = n ? p.y[c * 6 + t] / n : NaN, base = p.bn[t] ? p.by[t] / p.bn[t] : NaN;
        const single = zv.map((z, q) => { const sn = p.sn[q][z * 6 + t]; return sn ? p.sy[q][z * 6 + t] / sn : NaN; });
        return { n, ep: p.ep[c * 6 + t], rate, base, single, best: ks.length === 1 ? base : Math.max(...single), worst: ks.length === 1 ? base : Math.min(...single) };
      });
      const [a, b] = st;
      if (a.n < MIN_N || a.ep < MIN_EP || b.n < MIN_N || b.ep < MIN_EP) continue;
      // Objectif avant stop : on cherche mieux. Fourchette : un écart dans un sens ou dans l'autre est utile.
      const two = t >= 4;
      const sgn = two ? Math.sign(a.rate - a.base) : 1;
      const gTr = sgn * (a.rate - a.base), gVa = sgn * (b.rate - b.base);
      const addTr = ks.length === 1 ? Infinity : sgn > 0 ? a.rate - a.best : a.worst - a.rate;
      const addVa = ks.length === 1 ? Infinity : sgn > 0 ? b.rate - b.best : b.worst - b.rate;
      const sel = gTr >= GAIN_TR && addTr >= ADD_TR;
      tried.push({ sel });
      if (!sel) continue;
      const keep = gVa >= GAIN_VA && addVa >= ADD_VA;
      const rec = { ks, zv, t, a, b, keep, fam: t >= 4 ? 'f' : 'o' };
      if (keep) found.push(rec);
      if (report) report.push(rec);
    }
  }
  return { found, nSel: tried.filter(x => x.sel).length };
}
const PAIRS = []; for (let i = 0; i < KEYS.length; i++) for (let j = i + 1; j < KEYS.length; j++) PAIRS.push([KEYS[i], KEYS[j]]);
const SINGLES = KEYS.filter(k => !IND[k].cat).map(k => [k]).concat([['tend']]);
const pct = v => `${(v * 100).toFixed(1)} %`;
function runAll(shift, report) {
  let s1 = 0, s2 = 0, sel1 = 0, sel2 = 0, p2o = 0, p2f = 0, s1o = 0, s1f = 0;
  for (const ks of SINGLES) { const r = search(ks, shift, report?.s); s1 += r.found.length; sel1 += r.nSel; s1o += r.found.filter(x => x.fam === 'o').length; s1f += r.found.filter(x => x.fam === 'f').length; }
  for (const ks of PAIRS) { const r = search(ks, shift, report?.p); s2 += r.found.length; sel2 += r.nSel; p2o += r.found.filter(x => x.fam === 'o').length; p2f += r.found.filter(x => x.fam === 'f').length; }
  return { s1, s2, sel1, sel2, p2o, p2f, s1o, s1f };
}
const REP = { s: [], p: [] };
const REAL = runAll(0, REP);
const fmtRec = r => {
  const z = r.ks.map((k, q) => zname(k, r.zv[q])).join(' + ');
  const sg = r.ks.length === 2 ? ` | seul : ${r.a.single.map(pct).join(' / ')} → ${r.b.single.map(pct).join(' / ')}` : '';
  return `${z}|${TG[TGK[r.t]]}|entraînement ${pct(r.a.rate)} vs moyenne ${pct(r.a.base)} (${r.a.n} j, ${r.a.ep} épisodes)|vérification ${pct(r.b.rate)} vs ${pct(r.b.base)} (${r.b.n} j, ${r.b.ep} ép.)${sg}`;
};
log(`RESULTAT|vraies données|seuls : ${REAL.sel1} repérés à l'entraînement, ${REAL.s1} confirmés · couples : ${REAL.sel2} repérés, ${REAL.s2} confirmés`);
for (const r of REP.s.filter(r => r.keep)) log(`SEUL OK|${fmtRec(r)}`);
for (const r of REP.p.filter(r => r.keep)) log(`COUPLE OK|${fmtRec(r)}`);
for (const r of REP.p.filter(r => !r.keep).sort((x, y) => (y.a.rate - y.a.base) - (x.a.rate - x.a.base)).slice(0, 12)) log(`COUPLE RATÉ|${fmtRec(r)}`);

// Hasard : même recherche sur des cibles décalées dans le temps (100 décalages entre 200 et 1 500 jours).
const nulls = [];
for (let k = 0; k < 100; k++) nulls.push(runAll(200 + Math.floor(k * 13.1)));
const q = (a, p) => { const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };
const n1 = nulls.map(x => x.s1), n2 = nulls.map(x => x.s2);
log(`HASARD|seuls confirmés : vrai ${REAL.s1}, hasard moyenne ${(n1.reduce((a, b) => a + b, 0) / n1.length).toFixed(1)}, 95e centile ${q(n1, 0.95)}, hasard ≥ vrai ${n1.filter(x => x >= REAL.s1).length} %`);
log(`HASARD|couples confirmés : vrai ${REAL.s2}, hasard moyenne ${(n2.reduce((a, b) => a + b, 0) / n2.length).toFixed(1)}, 95e centile ${q(n2, 0.95)}, hasard ≥ vrai ${n2.filter(x => x >= REAL.s2).length} %`);

for (const [k, lab] of [['s1o', 'seuls, objectif avant stop'], ['s1f', 'seuls, Fourchette'], ['p2o', 'couples, objectif avant stop'], ['p2f', 'couples, Fourchette']]) {
  const a = nulls.map(x => x[k]);
  log(`HASARD|${lab} : vrai ${REAL[k]}, hasard moyenne ${(a.reduce((x, y) => x + y, 0) / a.length).toFixed(1)}, 95e centile ${q(a, 0.95)}, hasard ≥ vrai ${a.filter(x => x >= REAL[k]).length} %`);
}
// Fourchette ajustée : pour chaque groupe de jours (zone d'un ou deux indicateurs), on cherche sur l'entraînement
// de combien élargir / resserrer la fourchette pour qu'elle contienne le prix 68 % du temps, puis on regarde sur la
// vérification si le prix y reste vraiment 68 % du temps, comparé à la fourchette d'aujourd'hui (non ajustée).
{
  const SPL = dayOf(Date.UTC(2022, 0, 1));
  const GROUPS = [['agit'], ['peur'], ['fund'], ['elan'], ['tend'], ['agit', 'peur'], ['agit', 'fund'], ['peur', 'fund'], ['agit', 'tend']];
  for (const coins of [SYMS, ['BTC'], ['ETH']]) for (const h of [7, 30]) for (const g of GROUPS) {
    const pts = [[], []]; // [x = |mouvement| / largeur annoncée, groupe]
    for (const r of ROWS.filter(r => coins.includes(r.s))) {
      const C = COIN[r.s];
      for (let i = 0; i < r.N; i++) {
        const zz = g.map(k => r.Z[k][i]); if (zz.some(z => z == null)) continue;
        const y = r.X?.[h]?.[i]; if (y == null) continue;
        pts[r.d0 + i < SPL ? 0 : 1].push([y, zz.reduce((a, z) => a * 3 + z, 0)]);
      }
    }
    if (pts[0].length < 500 || pts[1].length < 500) continue;
    const kOf = arr => { const v = arr.map(p => p[0]).sort((a, b) => a - b); return v[Math.floor(0.683 * (v.length - 1))]; };
    const k0 = kOf(pts[0]);
    const cells = g.length === 1 ? 3 : 9, out = [];
    let err1 = 0, err0 = 0, errG = 0, nn = 0;
    for (let c = 0; c < cells; c++) {
      const tr = pts[0].filter(p => p[1] === c), va = pts[1].filter(p => p[1] === c);
      if (tr.length < 150 || va.length < 150) continue;
      const kg = kOf(tr);
      const ins = (arr, k) => arr.filter(p => p[0] <= k).length / arr.length * 100;
      const a1 = ins(va, 1), a0 = ins(va, k0), ag = ins(va, kg);
      err1 += Math.abs(a1 - 68.3) * va.length; err0 += Math.abs(a0 - 68.3) * va.length; errG += Math.abs(ag - 68.3) * va.length; nn += va.length;
      const nm = g.length === 1 ? zname(g[0], c) : `${zname(g[0], Math.floor(c / 3))} + ${zname(g[1], c % 3)}`;
      out.push(`${nm} : site ${a1.toFixed(0)} % · ajustée ×${(kg / k0).toFixed(2)} ${ag.toFixed(0)} % (${va.length} j)`);
    }
    if (!nn) continue;
    log(`FOURCHETTE|${coins.length > 2 ? '9 cryptos' : coins[0]} ${h} j|${g.map(k => IND[k].label).join(' × ')}|écart moyen à 68 % sur la vérification : site ${(err1 / nn).toFixed(1)} pts · réglage unique ${(err0 / nn).toFixed(1)} · ajusté par zone ${(errG / nn).toFixed(1)}|${out.join(' | ')}`);
  }
}
if (process.env.SKIP_SETUPS) { log('FIN'); process.exit(0); }

// Pour chaque trouvaille, combien de fois une case aussi bonne apparaît-elle sur données décalées ? (même couple, même cible)
for (const r of REP.p.filter(r => r.keep).concat(REP.s.filter(r => r.keep))) {
  let beat = 0;
  for (let k = 0; k < 100; k++) {
    const P = tally(r.ks, 200 + Math.floor(k * 13.1));
    const c = r.zv.reduce((a, z) => a * 3 + z, 0), t = r.t;
    const g = P.map(p => (p.n[c * 6 + t] ? p.y[c * 6 + t] / p.n[c * 6 + t] - p.by[t] / p.bn[t] : 0));
    const sg = t >= 4 ? Math.sign(r.a.rate - r.a.base) : 1;
    if (sg * g[1] >= sg * (r.b.rate - r.b.base)) beat++;
  }
  log(`SOLIDITE|${r.ks.map((k, q) => zname(k, r.zv[q])).join(' + ')}|${TG[TGK[r.t]]}|le hasard fait aussi bien ${beat} fois sur 100`);
}

// Ce que chaque indicateur seul change à l'objectif avant stop (tableau simple, toutes années, 7 j).
for (const ks of SINGLES) {
  const P = tally(ks, 0);
  const line = [0, 1, 2].map(z => {
    const f = t => P.map(p => (p.n[z * 6 + t] ? pct(p.y[z * 6 + t] / p.n[z * 6 + t]) : '—')).join('→');
    return `${(IND[ks[0]].cat ? TN : ZN)[z]} : achat ${f(0)} vente ${f(1)} fourchette ${f(4)}`;
  }).join(' | ');
  const base = t => P.map(p => pct(p.by[t] / p.bn[t])).join('→');
  log(`TABLE|${IND[ks[0]].label}|moyenne achat ${base(0)} vente ${base(1)} fourchette ${base(4)}|${line}`);
}

// ---------- Setups : les couples d'indicateurs aident-ils les trades du site ? ----------
const COST = 0.0016;
const SD = {};
for (const s of SYMS) SD[s] = { bars: klines('fut', `${s}USDT-1h-`), daily: COIN[s].fut };
const haveSetups = SYMS.every(s => SD[s].bars.length > 1000 && SD[s].daily.length > 300);
if (!haveSetups) { log('SETUPS|pas assez de bougies 1h'); process.exit(0); }
const market = marketOf(Object.fromEntries(SYMS.map(s => [s, SD[s].daily])));
market.gros = Object.fromEntries(SYMS.map(s => [s, [...MET[s].top].sort((a, b) => a[0] - b[0]).map(([d, v]) => [d * D, v])]));
const CFG = { ...MODES.swing, backtestBars: 1e9, allSignals: true };
const sigs = [];
for (const s of SYMS) {
  const r = ROWS.find(x => x.s === s);
  for (const x of scanAsset({ symbol: s, kind: 'crypto' }, { bars: SD[s].bars, daily: SD[s].daily, market }, CFG)) {
    if (x.outcome === 'open' || x.score === null || x.score < SCORE.thr) continue;
    const T = x.time + H, i = dayOf(T) - 1 - r.d0, sg = x.dir === 'long' ? 1 : -1;
    const z = {};
    for (const k of KEYS) { let v = i >= 0 && i < r.N ? r.Z[k][i] : null; if (v != null && sg < 0 && IND[k].dirFlip) v = 2 - v; z[k] = v; }
    sigs.push({ ...x, T, z, rn: x.r - COST * x.entry / Math.abs(x.entry - x.sl) });
  }
}
sigs.sort((a, b) => a.time - b.time);
const LAST = END;
function replay(P, sizeOf = () => 1, list = sigs) {
  const busy = {}, tr = [];
  for (const x of list) {
    if (x.time < P[0] || x.time >= P[1]) continue;
    if (busy[x.symbol] !== undefined && x.time <= busy[x.symbol]) continue;
    const w = x.sz * sizeOf(x); if (!w) continue;
    busy[x.symbol] = x.at; tr.push({ ...x, w });
  }
  return tr;
}
function stats(tr, P) {
  const byClose = [...tr].sort((a, b) => a.at - b.at);
  let cum = 0, pk = 0, dd = 0; for (const t of byClose) { cum += t.rn * t.w; pk = Math.max(pk, cum); dd = Math.max(dd, pk - cum); }
  let eq = 100, ep = 100, edd = 0; const open = [];
  for (const t of [...tr].sort((a, b) => a.time - b.time)) {
    open.sort((a, b) => a.at - b.at);
    while (open.length && open[0].at <= t.time) { const c = open.shift(); eq += c.amt * c.rn; ep = Math.max(ep, eq); edd = Math.max(edd, 1 - eq / ep); }
    open.push({ at: t.at, amt: eq * 0.01 * t.w, rn: t.rn });
  }
  for (const c of open.sort((a, b) => a.at - b.at)) { eq += c.amt * c.rn; ep = Math.max(ep, eq); edd = Math.max(edd, 1 - eq / ep); }
  const yrs = (Math.min(P[1], LAST) - P[0]) / (365.25 * D);
  return { n: tr.length, totR: cum, ddR: dd, ratio: cum / Math.max(dd, 1), perTr: tr.length ? cum / tr.length : 0, cagr: (eq / 100) ** (1 / yrs) - 1, edd };
}
const TR = [Date.UTC(2022, 5, 1), Date.UTC(2024, 0, 1)], VA = [Date.UTC(2024, 0, 1), END];
const fmtS = s => `${s.n} tr · ${s.perTr.toFixed(2)} R/tr · total ${s.totR.toFixed(0)} R · pire baisse ${s.ddR.toFixed(0)} R · gain/baisse ${s.ratio.toFixed(2)} · à 1 % : ${Math.round(s.cagr * 100)} %/an, baisse ${Math.round(s.edd * 100)} %`;
const B = { tr: stats(replay(TR), TR), va: stats(replay(VA), VA) };
log(`SETUPS|signaux bien notés ${sigs.length}|base entraînement 2022-06→2023 : ${fmtS(B.tr)}`);
log(`SETUPS|base vérification 2024→2026-11 : ${fmtS(B.va)}`);
// Règle testée : moitié du risque (ou trade ignoré) quand le signal tombe dans la case.
function setupSearch(list, report) {
  const out = [];
  const bt = stats(replay(TR, () => 1, list), TR), bv = stats(replay(VA, () => 1, list), VA);
  for (const ks of [...SINGLES, ...PAIRS]) {
    if (ks.includes('liq') || ks.includes('tend')) continue; // liquidations : trop court ; tendance : déjà dans les règles
    const nc = ks.length === 1 ? 3 : 9;
    for (let c = 0; c < nc; c++) {
      const zv = ks.length === 1 ? [c] : [Math.floor(c / 3), c % 3];
      const inCell = x => ks.every((k, q) => x.z[k] === zv[q]);
      const nTr = list.filter(x => x.time >= TR[0] && x.time < TR[1] && inCell(x)).length;
      const nVa = list.filter(x => x.time >= VA[0] && x.time < VA[1] && inCell(x)).length;
      if (nTr < 12 || nVa < 12) continue;
      for (const mode of [0.5, 0]) {
        const f = x => (inCell(x) ? mode : 1);
        const st = stats(replay(TR, f, list), TR);
        if (!(st.ratio >= bt.ratio + 0.2 * Math.abs(bt.ratio) && st.totR >= bt.totR - 0.1 * Math.abs(bt.totR))) continue;
        const sv = stats(replay(VA, f, list), VA);
        const keep = sv.ratio >= bv.ratio + 0.1 * Math.abs(bv.ratio) && sv.totR >= bv.totR - 0.1 * Math.abs(bv.totR);
        const rec = { ks, zv, mode, st, sv, keep, nTr, nVa };
        out.push(rec); if (report) report.push(rec);
      }
    }
  }
  return out;
}
const SREP = [];
const sReal = setupSearch(sigs, SREP);
const sKeep = sReal.filter(r => r.keep);
log(`SETUPS|règles repérées à l'entraînement ${sReal.length}, confirmées ${sKeep.length}`);
const fmtR = r => `${r.mode ? 'moitié du risque' : 'trade ignoré'} si ${r.ks.map((k, q) => zname(k, r.zv[q])).join(' + ')} (dans le sens du trade) (${r.nTr}/${r.nVa} signaux)|entraînement ${fmtS(r.st)}|vérification ${fmtS(r.sv)}`;
for (const r of sKeep) log(`SETUPS OK|${fmtR(r)}`);
for (const r of sReal.filter(r => !r.keep).sort((a, b) => b.st.ratio - a.st.ratio).slice(0, 8)) log(`SETUPS RATÉ|${fmtR(r)}`);
// Hasard : on mélange les zones entre signaux de même sens (30 fois) et on refait la recherche.
let seed = 11; const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const sn = [];
for (let k = 0; k < 30; k++) {
  const shuffled = sigs.map(x => ({ ...x }));
  for (const d of ['long', 'short']) {
    const idx = shuffled.map((x, i) => (x.dir === d ? i : -1)).filter(i => i >= 0);
    const zs = idx.map(i => shuffled[i].z);
    for (let a = zs.length - 1; a > 0; a--) { const b = Math.floor(rnd() * (a + 1)); [zs[a], zs[b]] = [zs[b], zs[a]]; }
    idx.forEach((i, m) => { shuffled[i].z = zs[m]; });
  }
  sn.push(setupSearch(shuffled).filter(r => r.keep).length);
}
log(`SETUPS HASARD|confirmées sur zones mélangées : moyenne ${(sn.reduce((a, b) => a + b, 0) / sn.length).toFixed(1)}, 95e centile ${q(sn, 0.95)}, max ${Math.max(...sn)} (vrai : ${sKeep.length})`);
log('FIN');
