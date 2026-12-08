#!/usr/bin/env node
// Onglet Outils, catégorie « Données du marché » : flux des ETF bitcoin et ether, funding des perpétuels,
// ratio long / short des traders, taux de l'euro. Sources gratuites sans clé.
// Usage : node scripts/build-outils.mjs [--out data] [--previous ancien-outils.json] [--sample]

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { attempt, fetchJson, fetchText, mapLimit } from './lib/http.mjs';
import { cryptoPerps, fundingHours, mergeFlows, parseFarside } from '../js/outils-data.js';
import { stampSources } from '../js/fresh-lib.js';
import { per8h } from '../js/crypto-lib.js';
import { mergePoints } from '../js/marche-lib.js';
import { candleStats } from '../js/bougie-lib.js';
import { rangeStats } from '../js/fourchette-lib.js';
import { hitTable } from '../js/objectif-lib.js';
import { LIQ_COINS, addHour, heatSnapshot, leverageBands, liquidationSummary, mergeHours, okxHours, positionsOf } from '../js/liquidations-lib.js';
import { addSnapshot, allPositions, groupBook, grosSummary, marketRows } from '../js/hyperliquid-lib.js';

const argv = process.argv.slice(2);
const args = Object.fromEntries(argv.flatMap((a, i) => (a.startsWith('--') ? [[a.slice(2), argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : true]] : [])));
const OUT = args.out || 'data';
const OKX = 'https://www.okx.com/api/v5';
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function okx(path) {
  const r = await fetchJson(`${OKX}${path}`, { retries: 2 });
  if (r.code !== '0') throw new Error(`OKX ${r.code} ${r.msg || ''}`);
  await sleep(120);
  return r.data;
}

// Flux quotidiens des ETF au comptant, en millions de dollars, par émetteur (tableaux de farside.co.uk).
// La page « all data » donne tout l'historique ; la page courte sert de secours.
const BROWSER = { 'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126 Safari/537.36', 'Accept-Language': 'en-GB,en;q=0.9', Accept: 'text/html,application/xhtml+xml' };
const FARSIDE = { btc: ['bitcoin-etf-flow-all-data', 'btc'], eth: ['ethereum-etf-flow-all-data', 'eth'] };
// Farside refuse parfois une demande (403) : deux essais par page, on garde le tableau le plus long.
async function etf(kind) {
  const errors = [];
  let best = null;
  for (const page of FARSIDE[kind]) {
    for (let k = 0; k < 2 && !best?.full; k++) {
      try {
        const html = await fetchText(`https://farside.co.uk/${page}/`, { retries: 1, headers: BROWSER });
        const t = parseFarside(html);
        console.log(`Farside ${page} : ${t.days.length} jours (${html.length} octets)`);
        if (t.days.length > (best?.days.length ?? 0)) best = { ...t, full: page.includes('all-data') };
        break;
      } catch (e) { errors.push(`${page} : ${e.message}`); await sleep(3000); }
    }
    if (best?.full) break;
  }
  if (errors.length) console.log(`Farside ${kind}, essais refusés : ${errors.join(' ; ')}`);
  if (!best?.days.length) throw new Error(errors.join(' ; ') || 'tableau introuvable');
  return { issuers: best.issuers, days: best.days };
}

// Or, argent, actions : pas des cryptos, on les laisse de côté (en plus de la catégorie donnée par OKX).
const TRADFI = new Set(['XAU', 'XAG', 'XPT', 'XPD', 'CL', 'BZ', 'NG', 'SPX', 'NDX', 'TSLA', 'NVDA', 'AAPL', 'MSTR', 'COIN']);

// Funding des 20 perpétuels USDT de cryptos les plus échangés sur OKX, et des mêmes actifs sur Hyperliquid.
// Chaque taux est ramené à 8 h : certains contrats paient toutes les 4 h (ou moins), leur taux brut serait deux fois
// trop petit à côté des autres.
async function funding() {
  const [instruments, tickers] = await Promise.all([okx('/public/instruments?instType=SWAP'), okx('/market/tickers?instType=SWAP')]);
  const top = cryptoPerps(instruments, tickers, 20, TRADFI);
  const rates = await mapLimit(top, 4, async t => {
    const [f] = await okx(`/public/funding-rate?instId=${t.instId}`);
    const every = fundingHours(f);
    return { sym: t.sym, price: t.last, volume: t.vol, okx: per8h(Number(f.fundingRate) * 100, every), next: Number(f.fundingTime || f.nextFundingTime) || null, every };
  });
  const hl = await attempt('Hyperliquid', () => fetchJson('https://api.hyperliquid.xyz/info', { method: 'POST', body: JSON.stringify({ type: 'metaAndAssetCtxs' }), headers: { 'Content-Type': 'application/json' }, retries: 1 }));
  if (hl.ok) {
    const [meta, ctxs] = hl.value;
    const bySym = new Map(meta.universe.map((u, i) => [u.name, ctxs[i]]));
    // Hyperliquid paie le funding toutes les heures : on le ramène à 8 h pour comparer avec OKX.
    for (const r of rates) { const c = bySym.get(r.sym) ?? bySym.get(`k${r.sym}`); if (c) r.hyperliquid = Number(c.funding) * 100 * 8; }
  }
  return rates;
}

// Part des comptes long et short sur OKX (BTC, ETH), une valeur par jour.
async function longShort(ccy) {
  const rows = await okx(`/rubik/stat/contracts/long-short-account-ratio?ccy=${ccy}&period=1D`);
  return rows.map(r => [Math.floor(Number(r[0]) / 86_400_000), Number(r[1])]).filter(([, v]) => v > 0).sort((a, b) => a[0] - b[0]);
}

// Part des montants en long chez les gros traders d'OKX (les 5 % de comptes aux plus grosses positions) :
// longs ÷ shorts en valeur, une valeur par jour. OKX donne 100 jours par demande : on remonte de quelques pages.
async function topTraders(ccy) {
  const rows = [];
  let end = '';
  for (let i = 0; i < 4; i++) {
    const page = await okx(`/rubik/stat/contracts/long-short-position-ratio-contract-top-trader?instId=${ccy}-USDT-SWAP&period=1D&limit=100${end && `&end=${end}`}`);
    if (!page.length) break;
    rows.push(...page);
    const oldest = Math.min(...page.map(r => Number(r[0])));
    if (end && oldest >= Number(end)) break;
    end = String(oldest - 1);
  }
  const m = new Map(rows.map(r => [Math.floor(Number(r[0]) / 86_400_000), Number(r[1])]).filter(([, v]) => v > 0));
  return [...m].sort((a, b) => a[0] - b[0]);
}

// Achats et ventes « au marché » (ordres qui prennent le prix tout de suite) sur les contrats : part des achats en %.
async function taker(ccy) {
  const rows = await okx(`/rubik/stat/taker-volume?ccy=${ccy}&instType=CONTRACTS&period=1D`);
  return rows.map(r => [Math.floor(Number(r[0]) / 86_400_000), Number(r[2]), Number(r[1])])
    .filter(([, b, s]) => b + s > 0).map(([d, b, s]) => [d, b / (b + s) * 100]).sort((a, b) => a[0] - b[0]);
}

// Bougies quotidiennes de Bitstamp (gratuit, sans clé, BTC depuis 2011) : [jour, ouverture, haut, bas, clôture].
// 1 000 jours par demande ; la dernière bougie est celle du jour, encore en cours.
async function bitstamp(pair, from) {
  const rows = new Map();
  const today = Math.floor(Date.now() / 86_400_000);
  let start = from;
  for (let i = 0; i < 12 && start <= today; i++) {
    const r = await fetchJson(`https://www.bitstamp.net/api/v2/ohlc/${pair}/?step=86400&limit=1000&start=${start * 86400}`, { retries: 2 });
    const list = r?.data?.ohlc || [];
    for (const c of list) {
      const d = Math.floor(Number(c.timestamp) / 86400);
      const v = [Number(c.open), Number(c.high), Number(c.low), Number(c.close)];
      if (v.every(x => x > 0) && v[1] > v[2]) rows.set(d, [d, ...v]); // jour sans échange (haut = bas) : ignoré
    }
    const last = list.length ? Math.floor(Number(list.at(-1).timestamp) / 86400) : start + 999;
    start = Math.max(start + 1, last + 1);
    await sleep(300);
  }
  const out = [...rows.values()].sort((a, b) => a[0] - b[0]);
  if (out.length < 400) throw new Error(`Bitstamp ${pair} : seulement ${out.length} jours`);
  return out;
}

// Bougie du mois et de la semaine en cours, comparée aux bougies passées (js/bougie-lib.js).
// Les mêmes bougies servent à la « Fourchette probable » (js/fourchette-lib.js) et à « Objectif avant le stop ? » (js/objectif-lib.js).
async function bougies(pair, from) {
  const candles = await bitstamp(pair, from);
  return {
    bougie: { since: candles[0][0], last: candles.at(-1)[0], m: candleStats(candles, 'm'), w: candleStats(candles, 'w') },
    fourchette: rangeStats(candles),
    objectif: hitTable(candles),
  };
}

// Vraies liquidations sur Hyperliquid : les comptes y sont publics. On prend les plus gros comptes du classement
// public, on lit leurs positions BTC et ETH avec leur prix de liquidation exact, et on les range par niveau de prix.
const HL = 'https://api.hyperliquid.xyz/info';
// Une photo de la carte par heure (60 min) ; un essai peut en prendre plus souvent.
const HEAT_SLOT = Number(process.env.DINEXO_HEAT_SLOT || 60);
const hlPost = body => fetchJson(HL, { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' }, retries: 2 });
async function liquidations(previous, prevHist) {
  const board = await fetchJson('https://stats-data.hyperliquid.xyz/Mainnet/leaderboard', { retries: 2, timeout: 60_000 });
  // Volume de la semaine et gain depuis le début d'un compte (classement public).
  const perf = (r, w, k) => Number((r.windowPerformances || []).find(x => x?.[0] === w)?.[1]?.[k]) || 0;
  const rows = (board?.leaderboardRows || []).map(r => ({ user: r.ethAddress, value: Number(r.accountValue) || 0, vol: perf(r, 'week', 'vlm'), pnl: perf(r, 'allTime', 'pnl') }))
    .filter(r => /^0x[0-9a-fA-F]{40}$/.test(r.user));
  if (rows.length < 50) throw new Error(`classement Hyperliquid : ${rows.length} comptes`);
  // Les coffres (vaults, dont HLP, le teneur de marché d'Hyperliquid) placent l'argent des autres : on les sort des « gros comptes ».
  const vaults = new Set();
  try {
    const list = await fetchJson('https://stats-data.hyperliquid.xyz/Mainnet/vaults', { retries: 1, timeout: 60_000 });
    for (const v of list || []) { const a = v?.summary?.vaultAddress ?? v?.vaultAddress; if (a) vaults.add(a.toLowerCase()); }
  } catch (e) { console.log(`Coffres Hyperliquid indisponibles : ${e.message}`); }
  // Les plus gros comptes (souvent peu de levier), les plus gagnants depuis le début, les plus actifs de la semaine (souvent beaucoup de levier).
  const nRich = Number(process.env.DINEXO_HL_RICH || 300);
  const nWin = Number(process.env.DINEXO_HL_WIN || 200);
  const nActive = Number(process.env.DINEXO_HL_ACTIVE || 900);
  const picked = new Map();
  const add = (r, g) => { const x = picked.get(r.user) ?? { ...r, groups: [] }; x.groups.push(g); picked.set(r.user, x); };
  for (const r of [...rows].sort((a, b) => b.value - a.value).slice(0, nRich)) add(r, 'rich');
  for (const r of [...rows].filter(r => r.value >= 10_000).sort((a, b) => b.pnl - a.pnl).slice(0, nWin)) add(r, 'win');
  let active = 0;
  for (const r of [...rows].filter(r => r.value >= 1000).sort((a, b) => b.vol - a.vol)) { if (active >= nActive) break; add(r, 'active'); active++; }
  const accounts = [...picked.values()];
  const [meta, ctxs] = await hlPost({ type: 'metaAndAssetCtxs' });
  const ctx = Object.fromEntries(meta.universe.map((u, i) => [u.name, ctxs[i]]));
  const pos = Object.fromEntries(LIQ_COINS.map(c => [c, []]));
  const book = [];
  let failed = 0;
  // Hyperliquid accepte environ 600 lectures de compte par minute : 4 en parallèle, une pause entre chaque.
  await mapLimit(accounts, 4, async a => {
    try {
      const st = await hlPost({ type: 'clearinghouseState', user: a.user });
      for (const coin of Object.keys(pos)) for (const p of positionsOf(st, coin)) pos[coin].push({ ...p, account: a.user });
      if (!vaults.has(a.user.toLowerCase())) book.push({ groups: a.groups, positions: allPositions(st) });
    } catch { failed++; }
    if (process.env.DINEXO_FAST !== '1') await sleep(350);
  });
  const today = Math.floor(Date.now() / 86_400_000);
  const hour = Math.floor(Date.now() / (HEAT_SLOT * 60_000));
  const out = { accounts: accounts.length, failed, board: rows.length, coins: [] };
  const heat = {};
  for (const coin of Object.keys(pos)) {
    const c = ctx[coin];
    const price = Number(c?.markPx);
    if (!(price > 0)) continue;
    const m = liquidationSummary(pos[coin], price, { step: 0.5, range: 25 });
    const oi = Number(c.openInterest) * price; // total de toutes les positions ouvertes sur Hyperliquid, en dollars
    const k = coin.toLowerCase();
    // Une photo par jour (la dernière du jour gagne) pour pouvoir vérifier plus tard si le prix va chercher ces zones.
    const snap = [today, Math.round(price * 100) / 100, m.topLong[0]?.price ?? null, m.topShort[0]?.price ?? null, m.near[1][1], m.near[1][2]];
    const hist = (previous?.liquidations?.[k]?.history || []).filter(h => h[0] !== today).concat([snap]).slice(-400);
    out[k] = { ...m, oi, seen: m.longs + m.shorts, history: hist, bands: leverageBands(pos[coin], price) };
    out.coins.push(k);
    // Une photo par heure, gardée 7 jours, pour la carte dans le temps (fichier à part, chargé seulement par l'outil).
    heat[k] = addHour(prevHist?.heat?.[k], heatSnapshot(m, hour), Math.round(7 * 24 * 60 / HEAT_SLOT));
  }
  // Gros comptes : part de l'argent à l'achat par crypto et par groupe, une photo par jour.
  const counts = Object.fromEntries(['rich', 'win', 'active'].map(g => [g, book.filter(b => b.groups.includes(g)).length]));
  counts.all = book.length;
  counts.vaults = accounts.length - failed - book.length;
  const gros = grosSummary(groupBook(book), { day: today, previous: previous?.hyperliquid?.gros, counts });
  // Pour chaque crypto suivie : total ouvert sur Hyperliquid, pour savoir quelle part on voit.
  for (const coin of Object.keys(gros.coins)) gros.coins[coin].oi = Math.round(Number(ctx[coin]?.openInterest) * Number(ctx[coin]?.markPx)) || null;
  return { liq: out, gros, heat };
}

// Liquidations réellement arrivées sur OKX (contrats perpétuels en USDT) : OKX publie chaque ordre de liquidation.
// On relit depuis la dernière heure gardée (au plus 80 pages de 100 ordres par crypto), on range par heure, on garde 30 jours.
async function okxLiquidations(prevHist) {
  const inst = await okx('/public/instruments?instType=SWAP');
  const out = {};
  for (const coin of LIQ_COINS) {
    const k = coin.toLowerCase();
    const ctVal = Number(inst.find(x => x.instId === `${coin}-USDT-SWAP`)?.ctVal);
    if (!(ctVal > 0)) continue;
    const old = prevHist?.okx?.[k] || [];
    const since = old.length ? old.at(-1)[0] * 3_600_000 : Date.now() - 24 * 3_600_000; // OKX garde environ 24 h
    const details = [];
    let after = '';
    for (let page = 0; page < 80; page++) {
      const d = (await okx(`/public/liquidation-orders?instType=SWAP&instFamily=${coin}-USDT&state=filled&limit=100${after ? `&after=${after}` : ''}`))?.[0]?.details || [];
      details.push(...d);
      if (d.length < 100 || Number(d.at(-1).ts) < since) break;
      after = d.at(-1).ts;
    }
    out[k] = mergeHours(old, okxHours(details, ctVal));
  }
  return out;
}

// Marchés Hyperliquid : les 30 perpétuels les plus échangés, funding (maintenant et moyenne 7 jours), écart avec Binance
// et Bybit, positions ouvertes. On garde notre propre historique quotidien (Hyperliquid ne le publie plus depuis avril 2026).
async function hlMarkets(previous) {
  const [meta, ctxs] = await hlPost({ type: 'metaAndAssetCtxs' });
  const predicted = await hlPost({ type: 'predictedFundings' }).catch(() => null);
  const atCap = await hlPost({ type: 'perpsAtOpenInterestCap' }).catch(() => []);
  const first = marketRows(meta, ctxs, { predicted, atCap });
  const extras = {};
  const now = Date.now();
  // Lectures plus lourdes : une à la fois, avec une pause, pour rester sous la limite d'Hyperliquid.
  for (const r of first.slice(0, Number(process.env.DINEXO_HL_DEEP || 25))) {
    try {
      const f = await hlPost({ type: 'fundingHistory', coin: r.sym, startTime: now - 7 * 86_400_000 });
      const k = await hlPost({ type: 'candleSnapshot', req: { coin: r.sym, interval: '1d', startTime: now - 8 * 86_400_000, endTime: now } });
      const rates = (f || []).map(x => Number(x.fundingRate)).filter(Number.isFinite);
      const start = Math.floor(now / 86_400_000) - 7; // ouverture d'il y a 7 jours = clôture de la veille
      const old = (k || []).find(c => Math.floor(c.t / 86_400_000) === start);
      extras[r.sym] = {
        fund7: rates.length >= 24 ? (rates.reduce((s, x) => s + x, 0) / rates.length) * 8 * 100 : null,
        chg7: old && Number(old.o) > 0 ? (r.price / Number(old.o) - 1) * 100 : null,
      };
    } catch (e) { console.log(`Hyperliquid ${r.sym} : ${e.message}`); }
    if (process.env.DINEXO_FAST !== '1') await sleep(1200);
  }
  const rows = marketRows(meta, ctxs, { predicted, atCap, extras });
  const today = Math.floor(now / 86_400_000);
  const r = (v, d) => (v == null || !Number.isFinite(v) ? null : Math.round(v * 10 ** d) / 10 ** d);
  const history = { ...(previous?.hyperliquid?.marches?.history || {}) };
  for (const x of rows) history[x.sym] = addSnapshot(history[x.sym], today, [Math.round(x.oi), r(x.fund, 5)]);
  const totalOi = ctxs.reduce((s, c) => s + Number(c.openInterest) * Number(c.markPx) || s, 0);
  const totalVol = ctxs.reduce((s, c) => s + Number(c.dayNtlVlm) || s, 0);
  return {
    totalOi: Math.round(totalOi), totalVol: Math.round(totalVol), count: meta.universe.filter(u => !u.isDelisted).length,
    rows: rows.map(x => ({ ...x, price: Number(x.price.toPrecision(6)), chg24: r(x.chg24, 2), chg7: r(x.chg7, 2), vol: Math.round(x.vol), oi: Math.round(x.oi), fund: r(x.fund, 5), fund7: r(x.fund7, 5), bin: r(x.bin, 5), byb: r(x.byb, 5), prem: r(x.prem, 3) })),
    history,
  };
}

async function main() {
  const now = new Date();
  console.log(`Dinexo · Outils (données) · ${now.toISOString()}`);
  const previous = args.previous ? await readFile(args.previous, 'utf8').then(JSON.parse).catch(() => null) : null;
  const sources = {};
  const take = (name, res) => { sources[name] = res.ok ? 'ok' : `erreur : ${res.error?.message || res.error}`; return res.ok ? res.value : null; };

  const btcEtf = take('ETF bitcoin (Farside)', await attempt('Farside BTC', () => etf('btc')));
  const ethEtf = take('ETF ether (Farside)', await attempt('Farside ETH', () => etf('eth')));
  const fund = take('funding (OKX, Hyperliquid)', await attempt('Funding', funding));
  const lsBtc = take('long/short BTC (OKX)', await attempt('Long/short BTC', () => longShort('BTC')));
  const lsEth = take('long/short ETH (OKX)', await attempt('Long/short ETH', () => longShort('ETH')));
  const topBtc = take('gros traders BTC (OKX)', await attempt('Gros traders BTC', () => topTraders('BTC')));
  const topEth = take('gros traders ETH (OKX)', await attempt('Gros traders ETH', () => topTraders('ETH')));
  const tkBtc = take('acheteurs / vendeurs BTC (OKX)', await attempt('Acheteurs BTC', () => taker('BTC')));
  const tkEth = take('acheteurs / vendeurs ETH (OKX)', await attempt('Acheteurs ETH', () => taker('ETH')));
  const bgBtc = take('bougies BTC (Bitstamp)', await attempt('Bougies BTC', () => bougies('btcusd', Date.UTC(2012, 0, 1) / 86_400_000)));
  const bgEth = take('bougies ETH (Bitstamp)', await attempt('Bougies ETH', () => bougies('ethusd', Date.UTC(2017, 7, 1) / 86_400_000)));
  const prevHist = args.previous ? await readFile(join(dirname(args.previous), 'liq-history.json'), 'utf8').then(JSON.parse).catch(() => null) : null;
  const hl = take('liquidations et gros comptes (Hyperliquid)', await attempt('Liquidations', () => liquidations(previous, prevHist)));
  const okxLiq = take('liquidations réelles (OKX)', await attempt('Liquidations OKX', () => okxLiquidations(prevHist)));
  const liq = hl?.liq ?? null;
  const hlm = take('marchés (Hyperliquid)', await attempt('Marchés Hyperliquid', () => hlMarkets(previous)));
  const eur = take('euro (BCE via frankfurter.app)', await attempt('Euro', () => fetchJson('https://api.frankfurter.app/latest?from=EUR&to=USD', { retries: 2 })));

  const old = previous?.etf || {};
  const keep = (before, next) => mergePoints(before || [], next || [], 1500).map(([d, v]) => [d, Math.round(v * 1000) / 1000]);
  const out = {
    generatedAt: now.toISOString(),
    sample: Boolean(args.sample),
    sources,
    // Date de la dernière lecture réussie, source par source (voir stampSources) : affichée sous chaque outil.
    asOf: stampSources({
      etf_btc: btcEtf, etf_eth: ethEtf, funding: fund,
      longShort_btc: lsBtc, longShort_eth: lsEth, topTraders_btc: topBtc, topTraders_eth: topEth,
      taker_btc: tkBtc, taker_eth: tkEth, bougie_btc: bgBtc, bougie_eth: bgEth,
      liquidations: liq, okxLiq, gros: hl?.gros, marches: hlm, eur: eur?.rates?.USD,
    }, previous?.asOf, now.toISOString()),
    etf: {
      btc: btcEtf ? mergeFlows(old.btc, btcEtf) : old.btc ?? null,
      eth: ethEtf ? mergeFlows(old.eth, ethEtf) : old.eth ?? null,
    },
    funding: fund ?? previous?.funding ?? [],
    longShort: { btc: keep(previous?.longShort?.btc, lsBtc), eth: keep(previous?.longShort?.eth, lsEth) },
    // Ces séries gardent l'historique déjà publié : OKX ne donne que les derniers mois.
    topTraders: { btc: keep(previous?.topTraders?.btc, topBtc), eth: keep(previous?.topTraders?.eth, topEth) },
    taker: { btc: keep(previous?.taker?.btc, tkBtc), eth: keep(previous?.taker?.eth, tkEth) },
    eur: eur?.rates?.USD ? { usd: eur.rates.USD, date: eur.date } : previous?.eur ?? null,
    liquidations: liq ?? previous?.liquidations ?? null,
    hyperliquid: { gros: hl?.gros ?? previous?.hyperliquid?.gros ?? null, marches: hlm ?? previous?.hyperliquid?.marches ?? null },
    bougie: { btc: bgBtc?.bougie ?? previous?.bougie?.btc ?? null, eth: bgEth?.bougie ?? previous?.bougie?.eth ?? null },
    fourchette: { btc: bgBtc?.fourchette ?? previous?.fourchette?.btc ?? null, eth: bgEth?.fourchette ?? previous?.fourchette?.eth ?? null },
    objectif: { btc: bgBtc?.objectif ?? previous?.objectif?.btc ?? null, eth: bgEth?.objectif ?? previous?.objectif?.eth ?? null },
  };
  // Liquidations réelles d'OKX sur 24 h, pour le haut de l'outil (le détail heure par heure est dans liq-history.json).
  const okxAll = okxLiq ?? prevHist?.okx ?? null;
  if (out.liquidations && okxAll) {
    const h24 = Math.floor(Date.now() / 3_600_000) - 24;
    out.liquidations.okx24 = Object.fromEntries(Object.entries(okxAll).map(([k, rows]) => [k, rows.filter(r => r[0] > h24).reduce((a, r) => [a[0] + r[1], a[1] + r[2]], [0, 0])]));
  }
  const liqHist = { generatedAt: now.toISOString(), slot: HEAT_SLOT, heat: hl?.heat ?? prevHist?.heat ?? null, okx: okxAll };
  await mkdir(OUT, { recursive: true });
  await writeFile(join(OUT, 'outils.json'), JSON.stringify(out));
  await writeFile(join(OUT, 'liq-history.json'), JSON.stringify(liqHist));
  for (const [k, v] of Object.entries(sources)) console.log(`${k} : ${v}`);
  for (const k of ['btc', 'eth']) {
    const e = out.etf[k];
    if (e) console.log(`ETF ${k} : ${e.days.length} jours, ${e.issuers.length} émetteurs, dernier ${JSON.stringify(e.days.at(-1))}`);
  }
  console.log(`Funding : ${out.funding.map(f => `${f.sym} ${f.okx?.toFixed(4)}/${f.hyperliquid?.toFixed(4) ?? '—'}`).join(', ')}`);
  console.log(`Long/short : BTC ${out.longShort.btc.length} jours (dernier ${out.longShort.btc.at(-1)?.[1]}), ETH ${out.longShort.eth.length}`);
  for (const k of ['topTraders', 'taker']) console.log(`${k} : BTC ${out[k].btc.length} jours (dernier ${JSON.stringify(out[k].btc.at(-1))}), ETH ${out[k].eth.length}`);
  console.log(`Euro : ${JSON.stringify(out.eur)}`);
  if (out.liquidations) {
    const L = out.liquidations;
    console.log(`Liquidations : ${L.accounts} comptes lus sur ${L.board} (${L.failed} erreurs)`);
    for (const k of L.coins || ['btc', 'eth']) {
      const x = L[k];
      if (x) console.log(`Liquidations ${k} : prix ${x.price}, vu ${Math.round(x.seen / 1e6)} M$ sur ${Math.round(x.oi / 1e6)} M$ ouverts, ${x.accounts} comptes, sans prix de liquidation ${Math.round(x.noLiq / 1e6)} M$, au-delà de 25 % ${Math.round(x.far / 1e6)} M$, ±10 % : longs ${Math.round(x.near[2][1] / 1e6)} M$ / shorts ${Math.round(x.near[2][2] / 1e6)} M$, ±5 % : longs ${Math.round(x.near[1][1] / 1e6)} M$ / shorts ${Math.round(x.near[1][2] / 1e6)} M$, zones longs ${JSON.stringify(x.topLong)}, shorts ${JSON.stringify(x.topShort)}`);
    }
  }
  for (const [k, rows] of Object.entries(liqHist.okx || {})) console.log(`Liquidations OKX ${k} : ${rows.length} heures, 24 h longs ${Math.round((out.liquidations?.okx24?.[k]?.[0] ?? 0) / 1e6)} M$ / shorts ${Math.round((out.liquidations?.okx24?.[k]?.[1] ?? 0) / 1e6)} M$`);
  for (const [k, list] of Object.entries(liqHist.heat || {})) console.log(`Carte dans le temps ${k} : ${list.length} heures`);
  const G = out.hyperliquid.gros;
  if (G) {
    console.log(`Gros comptes : ${JSON.stringify(G.counts)}, ${Object.keys(G.coins).length} cryptos`);
    for (const c of Object.keys(G.coins).slice(0, 8)) console.log(`  ${c} : ${JSON.stringify(G.history[c].at(-1))} oi ${G.coins[c].oi}`);
  }
  const M = out.hyperliquid.marches;
  if (M) for (const x of M.rows.slice(0, 8)) console.log(`Marché HL ${x.sym} : ${JSON.stringify(x)}`);
  for (const a of ['btc', 'eth']) {
    const b = out.bougie[a];
    for (const k of ['m', 'w']) if (b?.[k]) console.log(`Bougie ${a} ${k} : jour ${b[k].k}/${b[k].len}, ${b[k].periods} périodes, plus haut dépassé ${b[k].similar.high?.toFixed(0)} %, plus bas ${b[k].similar.low?.toFixed(0)} %, vert ${b[k].similar.green?.toFixed(0)} %`);
    const f = out.fourchette[a];
    const o = out.objectif[a];
    if (o) console.log(`Objectif ${a} : ${o[30].n} jours testés, test 2de moitié annoncé/réel 7 j ${o[7].test.said}/${o[7].test.real} %, 30 j ${o[30].test.said}/${o[30].test.real} %, obj 6 stop 2 à 30 j ${JSON.stringify(o[30].rows[7 * 16 + 3])}`);
    if (f) console.log(`Fourchette ${a} : agitation ${f.vol} % (rang ${f.rank}, ${f.zone}), 7 j −${f.ranges[7].down}/+${f.ranges[7].up} %, 30 j −${f.ranges[30].down}/+${f.ranges[30].up} %, dans la fourchette 30 j ${f.hit[30].all} % (${f.hit[30].h1} / ${f.hit[30].h2}), zones ${JSON.stringify(f.zones)}`);
  }
  // Sur une branche de test, une copie allégée part dans le journal pour les aperçus (bêta) : le total de chaque jour,
  // le détail par ETF sur les 20 derniers jours seulement, avec des sommes de contrôle pour vérifier la recopie.
  if (process.env.PUBLISH === 'false') {
    const r = (v, d) => Math.round(v * 10 ** d) / 10 ** d;
    const etfLite = e => e && { issuers: e.issuers, days: e.days.map((d, i) => (i >= e.days.length - 20 ? [d[0], r(d[1], 1), d[2].map(v => r(v, 1))] : [d[0], r(d[1], 1)])) };
    const lite = {
      generatedAt: out.generatedAt,
      sources: out.sources,
      asOf: out.asOf,
      etf: { btc: etfLite(out.etf.btc), eth: etfLite(out.etf.eth) },
      funding: out.funding.map(f => ({ sym: f.sym, price: Number(f.price.toPrecision(6)), volume: Math.round(f.volume), okx: r(f.okx, 5), hyperliquid: f.hyperliquid == null ? null : r(f.hyperliquid, 5) })),
      longShort: { btc: out.longShort.btc.map(([d, v]) => [d, r(v, 2)]), eth: out.longShort.eth.map(([d, v]) => [d, r(v, 2)]) },
      topTraders: out.topTraders,
      taker: out.taker,
      eur: out.eur,
      bougie: out.bougie,
      fourchette: out.fourchette,
      objectif: out.objectif,
      liquidations: out.liquidations,
      hyperliquid: out.hyperliquid,
    };
    // Courbes de l'onglet Marché (prix, peur et avidité, open interest, funding), si elles sont déjà prêtes à ce passage.
    const marche = await readFile(join(OUT, 'marche.json'), 'utf8').then(JSON.parse).catch(() => null);
    if (marche?.series) lite.series = Object.fromEntries(['btc', 'eth', 'fng', 'oi', 'funding'].map(k => [k, marche.series[k]?.points?.map(([d, v]) => [d, Number(v.toPrecision(5))])]));
    const sum = list => r(list.reduce((s, v) => s + v, 0), 2);
    console.log(`OUTILS_CHECK ${JSON.stringify({
      btc: lite.etf.btc && [lite.etf.btc.days.length, sum(lite.etf.btc.days.map(d => d[1]))],
      eth: lite.etf.eth && [lite.etf.eth.days.length, sum(lite.etf.eth.days.map(d => d[1]))],
      funding: [lite.funding.length, sum(lite.funding.map(f => f.okx))],
      ls: [lite.longShort.btc.length, sum(lite.longShort.btc.map(d => d[1])), lite.longShort.eth.length, sum(lite.longShort.eth.map(d => d[1]))],
    })}`);
    const txt = JSON.stringify(lite);
    const size = 4000;
    const n = Math.ceil(txt.length / size);
    for (let i = 0; i < n; i++) console.log(`OUTILS_JSON ${i + 1}/${n} ${txt.slice(i * size, (i + 1) * size)}`);
    const ht = JSON.stringify(liqHist);
    const hn = Math.ceil(ht.length / size);
    for (let i = 0; i < hn; i++) console.log(`LIQHIST_JSON ${i + 1}/${hn} ${ht.slice(i * size, (i + 1) * size)}`);
  }
}

main().catch(e => { console.error(e); process.exit(1); });
