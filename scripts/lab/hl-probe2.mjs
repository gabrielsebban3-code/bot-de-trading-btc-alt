// Labo temporaire 2 : historiques quotidiens (OI, liquidations, funding) du site de stats Hyperliquid + tests rapides.
const API = 'https://api.hyperliquid.xyz/info';
const CF = 'https://d2v1fiwobg9w6.cloudfront.net';
const log = (...a) => console.log(...a);
const day = 86400000, iso = t => new Date(t).toISOString().slice(0, 10);
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function info(body) {
  for (let k = 0; k < 6; k++) {
    const r = await fetch(API, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (r.status === 429) { await sleep(3000 * (k + 1)); continue; }
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    await sleep(400); return r.json();
  }
  throw new Error('429 répété');
}
log('== A. Points du site de stats (historique quotidien)');
const eps = ['hlp_positions', 'open_interest', 'daily_notional_liquidated_by_coin', 'funding_rate'];
const data = {};
for (const e of eps) {
  try {
    const r = await fetch(`${CF}/${e}`); const t = await r.text();
    if (!r.ok) { log(`  ${e} : HTTP ${r.status}`); continue; }
    const j = JSON.parse(t); const cd = j.chart_data ?? j.table_data ?? j;
    const arr = Array.isArray(cd) ? cd : null;
    const times = arr ? arr.map(x => x.time).filter(Boolean).sort() : [];
    log(`  ${e} : OK ${(t.length / 1e6).toFixed(1)} Mo, ${arr ? arr.length + ' lignes' : 'objet ' + Object.keys(j).join(',')}, ${times[0] ?? ''} → ${times.at(-1) ?? ''} ; exemple ${JSON.stringify(arr ? arr.at(-1) : j).slice(0, 220)}`);
    data[e] = arr;
  } catch (err) { log(`  ${e} : ERREUR ${err.message}`); }
}

log('== B. Prix quotidiens Hyperliquid');
const coins = ['BTC', 'ETH', 'SOL', 'HYPE'];
const close = {};
for (const c of coins) {
  const k = await info({ type: 'candleSnapshot', req: { coin: c, interval: '1d', startTime: 0, endTime: Date.now() } });
  close[c] = new Map(k.map(x => [Math.floor(x.t / day), { c: Number(x.c), o: Number(x.o) }]));
  log(`  ${c} : ${k.length} jours depuis ${iso(k[0].t)}`);
}
const dk = s => Math.floor(Date.parse(s.slice(0, 10) + 'T00:00:00Z') / day);
const ret = (c, d, h) => { const a = close[c].get(d)?.c, b = close[c].get(d + h)?.c; return a && b ? (b / a - 1) * 100 : null; };
const stats = (rows, label) => {
  const v = rows.filter(r => r != null); if (!v.length) return `${label} : 0`;
  const avg = v.reduce((s, x) => s + x, 0) / v.length, up = v.filter(x => x > 0).length / v.length * 100;
  return `${label.padEnd(34)} n=${String(v.length).padStart(4)}  moyenne 7 j ${avg >= 0 ? '+' : ''}${avg.toFixed(2)} %  hausse ${up.toFixed(0)} %`;
};
function buckets(c, sig, label) {
  // sig : Map jour -> valeur connue à la clôture de ce jour ; on regarde le prix de j à j+7
  const rows = [...sig].map(([d, v]) => ({ d, v, r: ret(c, d, 7) })).filter(x => x.r != null && Number.isFinite(x.v)).sort((a, b) => a.v - b.v);
  const n = rows.length; if (n < 100) { log(`  ${c} ${label} : trop peu (${n})`); return; }
  log(`  ${c} — ${label} (${n} jours)`);
  log('    ' + stats(rows.map(x => x.r), 'tous les jours'));
  for (const [lo, hi, nm] of [[0, .1, '10 % les plus bas'], [.1, .5, 'bas'], [.5, .9, 'haut'], [.9, 1, '10 % les plus hauts']]) {
    const s = rows.slice(Math.floor(n * lo), Math.floor(n * hi));
    log('    ' + stats(s.map(x => x.r), `${nm} (${s[0].v.toFixed(1)}→${s.at(-1).v.toFixed(1)})`));
  }
  // moitié ancienne / moitié récente pour voir si ça tient dans le temps
  const byTime = [...rows].sort((a, b) => a.d - b.d), half = byTime[Math.floor(n / 2)].d;
  for (const [nm, f] of [['avant ' + iso(half * day), x => x.d < half], ['après', x => x.d >= half]]) {
    const s = rows.filter(f), m = s.length, top = s.slice(Math.floor(m * .9)), bot = s.slice(0, Math.floor(m * .1));
    log(`    ${nm} : bas ${stats(bot.map(x => x.r), '').trim()} | haut ${stats(top.map(x => x.r), '').trim()} | tous ${stats(s.map(x => x.r), '').trim()}`);
  }
}
log('== C. Tests : OI (positions ouvertes) — variation sur 7 jours');
for (const c of coins) {
  const oi = new Map((data.open_interest ?? []).filter(x => x.coin === c).map(x => [dk(x.time), x.open_interest]));
  if (!oi.size) { log(`  ${c} : pas d'OI`); continue; }
  const last = [...oi.keys()].sort((a, b) => a - b).at(-1); log(`  ${c} : OI du ${iso([...oi.keys()].sort((a,b)=>a-b)[0]*day)} au ${iso(last * day)}`);
  const ch = new Map(); for (const [d, v] of oi) { const p = oi.get(d - 7); if (p > 0) ch.set(d, (v / p - 1) * 100); }
  buckets(c, ch, 'variation OI 7 j (%)');
  // OI qui monte + prix qui monte vs OI qui monte + prix qui baisse
  const q = new Map(); for (const [d, v] of ch) { const pr = ret(c, d - 7, 7); if (pr != null) q.set(d, v > 10 ? (pr > 0 ? 3 : 1) : v < -10 ? (pr > 0 ? 2 : 0) : NaN); }
  for (const [code, nm] of [[3, 'OI +10 % et prix en hausse'], [1, 'OI +10 % et prix en baisse'], [2, 'OI −10 % et prix en hausse'], [0, 'OI −10 % et prix en baisse']]) {
    log('    ' + stats([...q].filter(([, v]) => v === code).map(([d]) => ret(c, d, 7)), nm));
  }
}
log('== D. Tests : liquidations du jour (en % de l\'OI)');
for (const c of coins) {
  const liq = new Map((data.daily_notional_liquidated_by_coin ?? []).filter(x => x.coin === c).map(x => [dk(x.time), x.daily_notional_liquidated]));
  const oi = new Map((data.open_interest ?? []).filter(x => x.coin === c).map(x => [dk(x.time), x.open_interest]));
  if (!liq.size) { log(`  ${c} : pas de liquidations`); continue; }
  log(`  ${c} : liquidations du ${iso(Math.min(...liq.keys()) * day)} au ${iso(Math.max(...liq.keys()) * day)}`);
  const s = new Map(); for (const [d, v] of liq) { const o = oi.get(d) ?? oi.get(d - 1); const px = close[c].get(d)?.c; if (o > 0 && px) s.set(d, v / (o * px) * 100); }
  buckets(c, s, 'liquidations / OI (%)');
  // grosse journée de liquidations un jour de baisse (longs lessivés) vs de hausse (shorts lessivés)
  const vals = [...s.values()].sort((a, b) => a - b), p90 = vals[Math.floor(vals.length * .9)];
  const down = [], up = [];
  for (const [d, v] of s) if (v >= p90) { const k = close[c].get(d); if (k) (k.c < k.o ? down : up).push(ret(c, d, 7)); }
  log('    ' + stats(down, 'grosse liquidation + jour rouge'));
  log('    ' + stats(up, 'grosse liquidation + jour vert'));
}
log('== E. Tests : funding moyen du jour (Hyperliquid, depuis le site de stats)');
for (const c of coins) {
  const f = new Map((data.funding_rate ?? []).filter(x => x.coin === c).map(x => [dk(x.time), x.sum_funding]));
  if (f.size) buckets(c, f, 'somme funding du jour');
}
log('== F. Tests : position nette du coffre HLP (la « banque » d\'Hyperliquid, en face de la foule)');
for (const c of coins) {
  const h = new Map((data.hlp_positions ?? []).filter(x => x.coin === c).map(x => [dk(x.time), x.daily_ntl]));
  const oi = new Map((data.open_interest ?? []).filter(x => x.coin === c).map(x => [dk(x.time), x.open_interest]));
  const s = new Map(); for (const [d, v] of h) { const o = oi.get(d), px = close[c].get(d)?.c; if (o > 0 && px) s.set(d, v / (o * px) * 100); }
  if (s.size) { log(`  ${c} exemple dernier : ${[...s].at(-1)[1].toFixed(2)} % de l'OI`); buckets(c, s, 'HLP net / OI (%) — positif = HLP acheteur'); }
}
log('FIN');
