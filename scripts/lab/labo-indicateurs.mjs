#!/usr/bin/env node
// LABO TEMPORAIRE (à supprimer avant fusion) : récupère l'historique des 5 indicateurs à tester et l'écrit
// dans le journal, compressé, pour l'analyser hors de GitHub (le conteneur de travail ne joint pas ces sites).
import { gzipSync } from 'node:zlib';
import { fetchJson, fetchText } from '../lib/http.mjs';

const sleep = ms => new Promise(r => setTimeout(r, ms));
const day = ts => new Date(ts).toISOString().slice(0, 10);
const out = {};
const log = (...a) => console.log('[labo]', ...a);

const ONLY = process.env.ONLY ? process.env.ONLY.split(',') : null;
async function src(name, fn) {
  if (ONLY && !ONLY.includes(name)) return;
  const t = Date.now();
  try { out[name] = await fn(); log(name, 'OK', Array.isArray(out[name]) ? out[name].length : Object.keys(out[name]).length, 'lignes', ((Date.now() - t) / 1000).toFixed(0) + ' s'); }
  catch (e) { log(name, 'ÉCHEC', e.message); }
}

// Bitstamp : bougies quotidiennes BTC depuis 2011.
async function bitstamp(pair) {
  const rows = new Map();
  let start = Date.UTC(2011, 7, 1) / 1000;
  for (let k = 0; k < 20; k++) {
    const r = await fetchJson(`https://www.bitstamp.net/api/v2/ohlc/${pair}/?step=86400&limit=1000&start=${start}`);
    const d = r.data.ohlc;
    if (!d.length) break;
    for (const c of d) rows.set(day(c.timestamp * 1000), [+c.open, +c.high, +c.low, +c.close, +c.volume]);
    const last = +d[d.length - 1].timestamp;
    if (last + 86400 <= start) break;
    start = last + 86400;
    await sleep(300);
  }
  return Object.fromEntries([...rows].sort());
}

// Coinbase : bougies (300 par appel). [time, low, high, open, close, volume]
async function coinbase(product, gran, fromMs) {
  const rows = new Map();
  const step = gran * 300 * 1000;
  for (let a = fromMs; a < Date.now(); a += step) {
    const b = Math.min(a + step, Date.now());
    const r = await fetchJson(`https://api.exchange.coinbase.com/products/${product}/candles?granularity=${gran}&start=${new Date(a).toISOString()}&end=${new Date(b).toISOString()}`, { retries: 4 });
    for (const c of r) rows.set(c[0] * 1000, c[4]);
    await sleep(180);
  }
  return rows;
}

// Binance (adresse publique de données, joignable depuis les États-Unis) : clôtures horaires.
async function binance(symbol, interval, fromMs) {
  const rows = new Map();
  let a = fromMs;
  for (let k = 0; k < 400 && a < Date.now(); k++) {
    const r = await fetchJson(`https://data-api.binance.vision/api/v3/klines?symbol=${symbol}&interval=${interval}&startTime=${a}&limit=1000`, { retries: 4 });
    if (!r.length) break;
    for (const c of r) rows.set(c[0], +c[4]);
    a = r[r.length - 1][0] + 1;
    await sleep(120);
  }
  return rows;
}

await src('btc', () => bitstamp('btcusd'));

// Prime Coinbase : écart moyen de la journée entre le BTC sur Coinbase (USD) et sur Binance (USDT), en %.
await src('premium', async () => {
  const from = Date.UTC(2019, 0, 1);
  const [cb, bn] = [await coinbase('BTC-USD', 3600, from), await binance('BTCUSDT', '1h', from)];
  log('heures Coinbase', cb.size, new Date(Math.max(...cb.keys())).toISOString(), 'Binance', bn.size, new Date(Math.max(...bn.keys())).toISOString());
  const days = {};
  for (const [t, c] of cb) {
    const b = bn.get(t);
    if (!b) continue;
    const d = day(t);
    (days[d] ||= []).push((c - b) / b * 100);
  }
  const res = {};
  for (const [d, v] of Object.entries(days)) if (v.length >= 20) res[d] = [+(v.reduce((s, x) => s + x, 0) / v.length).toFixed(4), v.length];
  return res;
});
await src('usdt', async () => Object.fromEntries([...(await coinbase('USDT-USD', 86400, Date.UTC(2021, 0, 1)))].sort((a, b) => a[0] - b[0]).map(([t, c]) => [day(t), c])));

// DVOL Deribit (volatilité attendue sur 30 jours, tirée des options), BTC et ETH, depuis 2021.
for (const cur of ['BTC', 'ETH']) await src('dvol' + cur, async () => {
  const res = {};
  let end = Date.now();
  for (let k = 0; k < 10; k++) {
    const r = await fetchJson(`https://www.deribit.com/api/v2/public/get_volatility_index_data?currency=${cur}&resolution=1D&start_timestamp=${Date.UTC(2021, 0, 1)}&end_timestamp=${end}`);
    for (const c of r.result.data) res[day(c[0])] = c[4];
    if (!r.result.continuation) break;
    end = r.result.continuation;
    await sleep(300);
  }
  return Object.fromEntries(Object.entries(res).sort());
});

// Puissance de calcul des mineurs (hashrate) : deux sources pour vérifier qu'elles concordent.
await src('hashBc', async () => {
  const r = await fetchJson('https://api.blockchain.info/charts/hash-rate?timespan=all&sampled=false&format=json', { timeout: 60000 });
  return Object.fromEntries(r.values.map(v => [day(v.x * 1000), v.y]));
});
await src('hashMp', async () => {
  const r = await fetchJson('https://mempool.space/api/v1/mining/hashrate/all', { timeout: 60000 });
  return Object.fromEntries(r.hashrates.map(v => [day(v.timestamp * 1000), v.avgHashrate / 1e12]));
});

// Nasdaq 100 : Stooq, FRED et Yahoo (on garde ceux qui répondent, pour comparer).
await src('ndxStooq', async () => {
  const t = await fetchText('https://stooq.com/q/d/l/?s=^ndx&i=d');
  const rows = t.trim().split('\n').slice(1).map(l => l.split(',')).filter(c => c.length >= 5 && +c[4]);
  if (rows.length < 100) throw new Error('réponse : ' + t.slice(0, 150));
  return Object.fromEntries(rows.map(c => [c[0], +c[4]]));
});
await src('ndxFred', async () => {
  const t = await fetchText('https://fred.stlouisfed.org/graph/fredgraph.csv?id=NASDAQ100');
  return Object.fromEntries(t.trim().split('\n').slice(1).map(l => l.split(',')).filter(c => +c[1]).map(c => [c[0], +c[1]]));
});
await src('ndxYahoo', async () => {
  const r = await fetchJson('https://query1.finance.yahoo.com/v8/finance/chart/%5ENDX?range=max&interval=1d', { headers: { 'User-Agent': 'Mozilla/5.0' } });
  const q = r.chart.result[0];
  return Object.fromEntries(q.timestamp.map((t, i) => [day(t * 1000), q.indicators.quote[0].close[i]]).filter(x => x[1]));
});

// Bonus pour les nouvelles idées : réserve totale de stablecoins en dollars (DefiLlama).
await src('stables', async () => {
  const r = await fetchJson('https://stablecoins.llama.fi/stablecoincharts/all', { timeout: 60000 });
  return Object.fromEntries(r.map(x => [day(+x.date * 1000), Math.round(x.totalCirculatingUSD?.peggedUSD || 0)]));
});

const b64 = gzipSync(JSON.stringify(out)).toString('base64');
const N = 60000, n = Math.ceil(b64.length / N);
log('taille compressée', b64.length);
for (let i = 0; i < n; i++) console.log(`LAB_DATA ${i + 1}/${n} ${b64.slice(i * N, (i + 1) * N)}`);
