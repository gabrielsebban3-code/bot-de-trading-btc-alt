// Labo temporaire : quelles données Hyperliquid sont accessibles gratuitement, jusqu'où dans le passé, et un test rapide.
const API = 'https://api.hyperliquid.xyz/info';
const log = (...a) => console.log(...a);
const day = 86400000;
const iso = t => new Date(t).toISOString().slice(0, 10);
let calls = 0;
async function info(body, label) {
  calls++;
  const t0 = Date.now();
  try {
    const r = await fetch(API, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const txt = await r.text();
    const ms = Date.now() - t0;
    if (!r.ok) { log(`  [${label}] HTTP ${r.status} ${txt.slice(0, 150)}`); return null; }
    const j = JSON.parse(txt);
    log(`  [${label}] OK ${ms} ms, ${txt.length} octets`);
    return j;
  } catch (e) { log(`  [${label}] ERREUR ${e.message}`); return null; }
}
async function get(url, label) {
  try {
    const r = await fetch(url); const txt = await r.text();
    log(`  [${label}] HTTP ${r.status}, ${txt.length} octets : ${txt.slice(0, 200).replace(/\s+/g, ' ')}`);
    return r.ok ? txt : null;
  } catch (e) { log(`  [${label}] ERREUR ${e.message}`); return null; }
}
const keys = o => o ? Object.keys(o).join(',') : '—';

log('== 1. Marchés : meta + contextes');
const mac = await info({ type: 'metaAndAssetCtxs' }, 'metaAndAssetCtxs');
let ctx = {};
if (mac) {
  const [meta, ctxs] = mac;
  log(`  ${meta.universe.length} perpétuels ; champs meta : ${keys(meta.universe[0])}`);
  log(`  champs contexte : ${keys(ctxs[0])}`);
  meta.universe.forEach((u, i) => { ctx[u.name] = { ...ctxs[i], maxLev: u.maxLeverage, delisted: u.isDelisted }; });
  const top = Object.entries(ctx).filter(([, c]) => !c.delisted).sort((a, b) => b[1].dayNtlVlm - a[1].dayNtlVlm).slice(0, 12);
  for (const [n, c] of top) log(`  ${n.padEnd(8)} vol24h ${(c.dayNtlVlm / 1e6).toFixed(0)} M$  OI ${(c.openInterest * c.markPx / 1e6).toFixed(0)} M$  funding/h ${(c.funding * 100).toFixed(4)} %  premium ${(c.premium * 100).toFixed(3)} %  levier max ${c.maxLev}`);
  const tot = Object.values(ctx).reduce((s, c) => s + c.openInterest * c.markPx, 0);
  log(`  OI total ${(tot / 1e9).toFixed(2)} Md$`);
}
const dexs = await info({ type: 'perpDexs' }, 'perpDexs (HIP-3)');
if (dexs) log(`  ${dexs.length} dex : ${dexs.map(d => d?.name ?? 'principal').join(', ').slice(0, 300)}`);
const spot = await info({ type: 'spotMetaAndAssetCtxs' }, 'spotMetaAndAssetCtxs');
if (spot) log(`  ${spot[0].universe.length} paires spot, ${spot[0].tokens.length} jetons`);
const cap = await info({ type: 'perpsAtOpenInterestCap' }, 'perpsAtOpenInterestCap');
if (cap) log(`  au plafond d'OI : ${JSON.stringify(cap).slice(0, 200)}`);

log('== 2. Funding prévu (plusieurs plateformes)');
const pf = await info({ type: 'predictedFundings' }, 'predictedFundings');
if (pf) {
  const btc = pf.find(x => x[0] === 'BTC');
  log(`  ${pf.length} actifs ; BTC : ${JSON.stringify(btc).slice(0, 400)}`);
}

log('== 3. Historique de funding (profondeur)');
const fundingDaily = {};
for (const coin of ['BTC', 'ETH', 'SOL']) {
  let start = Date.UTC(2022, 0, 1), all = [];
  for (let k = 0; k < 80; k++) {
    const r = await info({ type: 'fundingHistory', coin, startTime: start }, `fundingHistory ${coin} ${iso(start)}`);
    if (!r || !r.length) break;
    all.push(...r);
    const last = r[r.length - 1].time;
    if (r.length < 500 || last >= Date.now() - 3600000) break;
    start = last + 1;
  }
  log(`  ${coin} : ${all.length} relevés horaires, du ${all.length ? iso(all[0].time) : '—'} au ${all.length ? iso(all.at(-1).time) : '—'} ; champs ${keys(all[0])}`);
  const d = {};
  for (const f of all) { const k = Math.floor(f.time / day); (d[k] ??= []).push(Number(f.fundingRate)); }
  fundingDaily[coin] = d;
}

log('== 4. Bougies (profondeur)');
const candles = {};
for (const coin of ['BTC', 'ETH', 'SOL']) {
  const c = await info({ type: 'candleSnapshot', req: { coin, interval: '1d', startTime: 0, endTime: Date.now() } }, `candles 1d ${coin}`);
  if (c?.length) { log(`  ${coin} 1d : ${c.length} bougies du ${iso(c[0].t)} au ${iso(c.at(-1).t)} ; champs ${keys(c[0])}`); candles[coin] = c; }
}
for (const iv of ['1h', '15m', '1m']) {
  const c = await info({ type: 'candleSnapshot', req: { coin: 'BTC', interval: iv, startTime: 0, endTime: Date.now() } }, `candles ${iv} BTC`);
  if (c?.length) log(`  BTC ${iv} : ${c.length} bougies, depuis ${new Date(c[0].t).toISOString()}`);
}

log('== 5. Carnet d\'ordres et derniers échanges');
const book = await info({ type: 'l2Book', coin: 'BTC' }, 'l2Book BTC');
if (book) {
  const [b, a] = book.levels; const mid = (Number(b[0].px) + Number(a[0].px)) / 2;
  const sum = (lv, pct) => lv.filter(l => Math.abs(Number(l.px) / mid - 1) <= pct).reduce((s, l) => s + Number(l.sz) * Number(l.px), 0);
  log(`  ${b.length} niveaux achat / ${a.length} vente ; étendue ${(Math.abs(Number(b.at(-1).px) / mid - 1) * 100).toFixed(3)} % / ${(Math.abs(Number(a.at(-1).px) / mid - 1) * 100).toFixed(3)} % ; achats ${(sum(b, 1) / 1e6).toFixed(1)} M$ vs ventes ${(sum(a, 1) / 1e6).toFixed(1)} M$ visibles`);
}
const book2 = await info({ type: 'l2Book', coin: 'BTC', nSigFigs: 2 }, 'l2Book BTC nSigFigs 2 (regroupé)');
if (book2) { const [b, a] = book2.levels; log(`  regroupé : achat jusqu'à ${b.at(-1).px}, vente jusqu'à ${a.at(-1).px}`); }
const trades = await info({ type: 'recentTrades', coin: 'BTC' }, 'recentTrades BTC');
let someUsers = [];
if (trades) { log(`  ${trades.length} échanges sur ${((trades[0].time - trades.at(-1).time) / 1000).toFixed(0)} s ; champs ${keys(trades[0])}`); someUsers = trades.flatMap(t => t.users ?? []).slice(0, 4); }

log('== 6. Classement, coffres, comptes publics');
let board = null;
try { const r = await fetch('https://stats-data.hyperliquid.xyz/Mainnet/leaderboard'); board = (await r.json()).leaderboardRows; log(`  classement : ${board.length} comptes ; champs ${keys(board[0])} ; fenêtres ${board[0].windowPerformances.map(w => w[0]).join(',')}`); } catch (e) { log('  classement ERREUR ' + e.message); }
try { const r = await fetch('https://stats-data.hyperliquid.xyz/Mainnet/vaults'); const v = await r.json(); log(`  coffres : ${v.length} ; exemple ${JSON.stringify(v[0]).slice(0, 300)}`); } catch (e) { log('  coffres ERREUR ' + e.message); }
const HLP = '0xdfc24b077bc1425ad1dea75bcb6f8158e10df303';
const vd = await info({ type: 'vaultDetails', vaultAddress: HLP }, 'vaultDetails HLP');
if (vd) { const at = vd.portfolio.find(p => p[0] === 'allTime')[1]; log(`  HLP : ${at.accountValueHistory.length} points d'historique depuis ${iso(at.accountValueHistory[0][0])}, apr ${vd.apr}`); }
const hlpPos = await info({ type: 'clearinghouseState', user: HLP }, 'positions HLP');
if (hlpPos) log(`  HLP positions : ${hlpPos.assetPositions.length}`);
const whale = board ? [...board].sort((a, b) => b.accountValue - a.accountValue)[0].ethAddress : someUsers[0];
if (whale) {
  const st = await info({ type: 'clearinghouseState', user: whale }, 'clearinghouseState (gros compte)');
  if (st) log(`  positions : ${st.assetPositions.length} ; champs position ${keys(st.assetPositions[0]?.position)}`);
  const fills = await info({ type: 'userFills', user: whale }, 'userFills');
  if (fills) log(`  ${fills.length} ordres exécutés, plus ancien ${fills.length ? iso(fills.at(-1).time) : '—'} ; champs ${keys(fills[0])}`);
  const fbt = await info({ type: 'userFillsByTime', user: whale, startTime: 0 }, 'userFillsByTime depuis 0');
  if (fbt) log(`  par date : ${fbt.length} (max 2000 par appel, 10 000 les plus récents au total d'après la doc)`);
  const pf2 = await info({ type: 'portfolio', user: whale }, 'portfolio');
  if (pf2) log(`  portfolio fenêtres : ${pf2.map(p => p[0]).join(',')}`);
  const uf = await info({ type: 'userFunding', user: whale, startTime: Date.now() - 30 * day }, 'userFunding 30 j');
  if (uf) log(`  ${uf.length} paiements de funding`);
  const oo = await info({ type: 'frontendOpenOrders', user: whale }, 'ordres ouverts');
  if (oo) log(`  ${oo.length} ordres ouverts (avec prix : on peut voir où les gros ont mis leurs stops/limites)`);
}

log('== 7. Liquidations : y a-t-il une source directe ?');
if (trades) log(`  recentTrades a-t-il un drapeau liquidation ? ${trades.some(t => 'liquidation' in t) ? 'oui' : 'non'}`);
for (const u of [
  'https://stats-data.hyperliquid.xyz/Mainnet/liquidations',
  'https://d2v1fiwobg9w6.cloudfront.net/daily_notional_liquidated_by_coin',
  'https://d2v1fiwobg9w6.cloudfront.net/open_interest',
  'https://d2v1fiwobg9w6.cloudfront.net/funding_rate',
  'https://hyperliquid-archive.s3.amazonaws.com/',
]) await get(u, u.replace('https://', '').slice(0, 60));

log('== 8. Limite de débit (20 appels rapides)');
let ok = 0, fail = 0; const t0 = Date.now();
await Promise.all(Array.from({ length: 20 }, async () => { const r = await fetch(API, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"type":"allMids"}' }); r.ok ? ok++ : fail++; }));
log(`  ${ok} ok, ${fail} refusés en ${Date.now() - t0} ms ; ${calls} appels au total dans ce labo`);

log('== 9. Test rapide : le funding prédit-il le prix des 7 jours suivants ?');
for (const coin of ['BTC', 'ETH', 'SOL']) {
  const c = candles[coin], fd = fundingDaily[coin]; if (!c || !fd) continue;
  const close = new Map(c.map(k => [Math.floor(k.t / day), Number(k.c)]));
  const rows = [];
  for (const [k, arr] of Object.entries(fd)) {
    const d = Number(k); if (arr.length < 20) continue;
    const p0 = close.get(d), p7 = close.get(d + 7); if (!p0 || !p7) continue;
    rows.push({ d, f: arr.reduce((s, x) => s + x, 0) / arr.length * 24 * 365 * 100, r: (p7 / p0 - 1) * 100 });
  }
  rows.sort((a, b) => a.f - b.f);
  const n = rows.length, avg = a => a.reduce((s, x) => s + x.r, 0) / a.length, up = a => a.filter(x => x.r > 0).length / a.length * 100;
  const q = (lo, hi) => rows.slice(Math.floor(n * lo), Math.floor(n * hi));
  log(`  ${coin} (${n} jours, ${iso(rows.reduce((m, x) => Math.min(m, x.d), 1e9) * day)} → ) : tous les jours ${avg(rows).toFixed(2)} % (hausse ${up(rows).toFixed(0)} %)`);
  for (const [lo, hi, name] of [[0, 0.1, '10 % funding le plus bas'], [0.1, 0.5, 'bas'], [0.5, 0.9, 'haut'], [0.9, 1, '10 % funding le plus haut']]) {
    const s = q(lo, hi); log(`    ${name.padEnd(26)} funding ${s[0].f.toFixed(1)}→${s.at(-1).f.toFixed(1)} %/an : 7 j après ${avg(s).toFixed(2)} % (hausse ${up(s).toFixed(0)} %)`);
  }
}
log('FIN');
