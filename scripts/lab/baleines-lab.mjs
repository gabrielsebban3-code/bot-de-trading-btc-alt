// Labo temporaire (à supprimer avant fusion) : le camp des meilleurs traders d'Hyperliquid a-t-il aidé à deviner la direction ?
// Étape « collect » (SHARD=i/n) : pour une part des comptes, historique des gains et positions passées (reconstruites avec les ordres exécutés).
// Étape « analyse » : choix des 50 meilleurs des 30 jours précédents À CHAQUE DATE (sans regarder le futur), camp long/short, prix des jours suivants.
import fs from 'node:fs';
import zlib from 'node:zlib';
const HL = 'https://api.hyperliquid.xyz/info';
const COINS = ['BTC', 'ETH', 'SOL', 'HYPE'];
const DAY = 86_400_000;
const sleep = ms => new Promise(r => setTimeout(r, ms));
let budget = [];
async function post(body, weight) {
  // ~1000 de poids par minute au plus (limite Hyperliquid : 1200)
  for (;;) { const now = Date.now(); budget = budget.filter(b => now - b[0] < 60_000); const used = budget.reduce((s, b) => s + b[1], 0); if (used + weight <= 1000) break; await sleep(500); }
  budget.push([Date.now(), weight]);
  for (let i = 0; i < 6; i++) {
    try {
      const r = await fetch(HL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      if (r.status === 429 || r.status >= 500) { await sleep(5000 * (i + 1)); continue; }
      return await r.json();
    } catch { await sleep(3000); }
  }
  return null;
}
const mode = process.argv[2];
if (mode === 'collect') {
  const [k, n] = (process.env.SHARD || '0/1').split('/').map(Number);
  const rows = (await (await fetch('https://stats-data.hyperliquid.xyz/Mainnet/leaderboard')).json()).leaderboardRows;
  const vaults = new Set((await (await fetch('https://stats-data.hyperliquid.xyz/Mainnet/vaults')).json()).map(v => (v?.summary?.vaultAddress || '').toLowerCase()));
  const perf = (r, w, key) => Number((r.windowPerformances || []).find(x => x?.[0] === w)?.[1]?.[key]) || 0;
  // Réserve : comptes gagnants depuis le début, encore là (≥ 100 k$), pas des coffres, pas des robots (volume du mois > 300 fois le compte).
  const pool = rows.map(r => ({ u: r.ethAddress.toLowerCase(), av: +r.accountValue, at: perf(r, 'allTime', 'pnl'), mv: perf(r, 'month', 'vlm'), m: perf(r, 'month', 'pnl') }))
    .filter(x => !vaults.has(x.u) && x.av >= 100_000 && x.at > 0 && x.mv / x.av <= 300)
    .sort((a, b) => b.at - a.at).slice(0, Number(process.env.POOL || 240));
  const mine = pool.filter((_, i) => i % n === k);
  const since = Date.now() - 100 * DAY;
  const out = [];
  const t0 = Date.now();
  for (const [i, p] of mine.entries()) {
    const subs = await post({ type: 'subAccounts', user: p.u }, 20);
    const addrs = [p.u, ...(Array.isArray(subs) ? subs : []).filter(s => +s.clearinghouseState?.marginSummary?.accountValue > 10_000 || (s.clearinghouseState?.assetPositions || []).length).map(s => s.subAccountUser.toLowerCase())].slice(0, 6);
    const acc = { u: p.u, at: p.at, addrs: [] };
    for (const a of addrs) {
      const pf = await post({ type: 'portfolio', user: a }, 20);
      const pnl = ((pf || []).find(x => x[0] === 'perpAllTime')?.[1]?.pnlHistory || []).map(([t, v]) => [Math.round(t / 1000), Math.round(+v)]);
      const st = await post({ type: 'clearinghouseState', user: a }, 2);
      const now = Object.fromEntries((st?.assetPositions || []).filter(x => COINS.includes(x.position.coin)).map(x => [x.position.coin, +x.position.szi]));
      const fills = [];
      let start = since, pages = 0, complete = false;
      while (pages < 5) {
        const f = await post({ type: 'userFillsByTime', user: a, startTime: start, aggregateByTime: true }, 120);
        pages++;
        if (!Array.isArray(f) || !f.length) { complete = true; break; }
        for (const x of f) if (COINS.includes(x.coin)) fills.push([Math.round(x.time / 1000), x.coin, +x.startPosition, (x.side === 'B' ? 1 : -1) * +x.sz]);
        const last = Math.max(...f.map(x => x.time));
        if (f.length < 2000) { complete = true; break; }
        start = last + 1;
      }
      fills.sort((x, y) => x[0] - y[0]);
      acc.addrs.push({ a, pnl, now, fills, complete, pages });
    }
    out.push(acc);
    if (i % 10 === 0) console.log(`${i}/${mine.length} ${Math.round((Date.now() - t0) / 1000)} s`);
  }
  fs.writeFileSync(`shard-${k}.json.gz`, zlib.gzipSync(JSON.stringify(out)));
  console.log(`comptes ${out.length}, adresses ${out.reduce((s, x) => s + x.addrs.length, 0)}, incomplets ${out.reduce((s, x) => s + x.addrs.filter(a => !a.complete).length, 0)}`);
} else {
  const files = fs.readdirSync('shards', { recursive: true }).filter(f => String(f).endsWith('.json.gz'));
  const accs = files.flatMap(f => JSON.parse(zlib.gunzipSync(fs.readFileSync(`shards/${f}`))));
  console.log(`comptes lus : ${accs.length}`);
  // Prix d'ouverture quotidiens (UTC) = prix à 00:00
  const px = {};
  for (const c of COINS) {
    const k = await post({ type: 'candleSnapshot', req: { coin: c, interval: '1d', startTime: Date.now() - 110 * DAY, endTime: Date.now() } }, 30);
    px[c] = Object.fromEntries(k.map(x => [Math.floor(x.t / DAY), +x.o]));
  }
  const interp = (h, t) => { if (!h.length || t < h[0][0]) return null; const j = h.findIndex(x => x[0] > t); if (j === -1) return h.at(-1)[1]; const [a, b] = [h[j - 1], h[j]]; return a[1] + (b[1] - a[1]) * (t - a[0]) / (b[0] - a[0]); };
  // Position d'une adresse à l'instant t (secondes) : après le dernier ordre avant t, sinon position de départ du premier ordre après t, sinon position actuelle.
  const posAt = (ad, coin, t) => {
    let before = null;
    for (const x of ad.fills) {
      if (x[1] !== coin) continue;
      if (x[0] <= t) before = x;
      else return before ? before[2] + before[3] : x[2];
    }
    if (before) return before[2] + before[3];
    return ad.now[coin] || 0;
  };
  const today = Math.floor(Date.now() / DAY);
  const days = [];
  for (let d = today - 90; d <= today - 1; d++) days.push(d);
  const obs = {};
  for (const d of days) {
    const t = d * 86400;
    // Les 50 meilleurs des 30 jours avant cette date (gains sur les perpétuels, toutes adresses du compte).
    const ranked = accs.map(a => {
      let g = 0, ok = true;
      for (const ad of a.addrs) { const x = interp(ad.pnl, t), y = interp(ad.pnl, t - 30 * 86400); if (x == null || y == null) { if (ad.a === a.u) ok = false; continue; } g += x - y; }
      return { a, g, ok };
    }).filter(x => x.ok && x.g > 0).sort((x, y) => y.g - x.g).slice(0, 50);
    for (const coin of COINS) {
      const p = px[coin][d];
      if (!p) continue;
      let L = 0, S = 0, nl = 0, ns = 0;
      for (const { a } of ranked) {
        let net = 0;
        for (const ad of a.addrs) net += posAt(ad, coin, t);
        if (net > 0) { L += net * p; nl++; } else if (net < 0) { S += -net * p; ns++; }
      }
      if (L + S <= 0) continue;
      const share = L / (L + S);
      const r = h => (px[coin][d + h] ? px[coin][d + h] / p - 1 : null);
      (obs[coin] ??= []).push({ d, share, n: ranked.length, nl, ns, tot: L + S, r1: r(1), r3: r(3), r7: r(7) });
    }
  }
  const corr = (xs, ys) => { const n = xs.length; const mx = xs.reduce((s, x) => s + x, 0) / n, my = ys.reduce((s, y) => s + y, 0) / n; let a = 0, b = 0, c = 0; for (let i = 0; i < n; i++) { a += (xs[i] - mx) * (ys[i] - my); b += (xs[i] - mx) ** 2; c += (ys[i] - my) ** 2; } return a / Math.sqrt(b * c); };
  const report = {};
  for (const h of ['r1', 'r3', 'r7']) {
    const all = Object.entries(obs).flatMap(([c, o]) => o.filter(x => x[h] != null).map(x => ({ ...x, c })));
    const strong = all.filter(x => x.share >= 0.6 || x.share <= 0.4);
    const hit = strong.filter(x => (x.share >= 0.6) === (x[h] > 0)).length;
    const upBase = all.filter(x => x[h] > 0).length / all.length;
    const shortBase = strong.filter(x => x.share <= 0.4).length;
    const follow = strong.map(x => (x.share >= 0.6 ? 1 : -1) * x[h] * 100);
    const avg = follow.reduce((s, x) => s + x, 0) / (follow.length || 1);
    const delta = [];
    for (const o of Object.values(obs)) for (let i = 1; i < o.length; i++) if (o[i][h] != null && o[i].d === o[i - 1].d + 1) delta.push([o[i].share - o[i - 1].share, o[i][h]]);
    report[h] = { obs: all.length, corrNiveau: +corr(all.map(x => x.share), all.map(x => x[h])).toFixed(3), campNet: strong.length, dontShort: shortBase, bonSens: hit, tauxBonSens: +(hit / (strong.length || 1)).toFixed(3), hausseDeBase: +upBase.toFixed(3), gainMoyenSuivre: +avg.toFixed(3), corrVariation: delta.length > 5 ? +corr(delta.map(x => x[0]), delta.map(x => x[1])).toFixed(3) : null,
      parCrypto: Object.fromEntries(Object.entries(obs).map(([c, o]) => { const v = o.filter(x => x[h] != null); return [c, { n: v.length, corr: +corr(v.map(x => x.share), v.map(x => x[h])).toFixed(3), longMoyen: +(v.reduce((s, x) => s + x.share, 0) / v.length * 100).toFixed(1) }]; })) };
  }
  const half = {};
  for (const [c, o] of Object.entries(obs)) { const v = o.filter(x => x.r3 != null); const m = Math.floor(v.length / 2); half[c] = [v.slice(0, m), v.slice(m)].map(p => +corr(p.map(x => x.share), p.map(x => x.r3)).toFixed(3)); }
  console.log('RESULTAT ' + JSON.stringify({ jours: days.length, report, moitiesR3: half }, null, 1));
  for (const [c, o] of Object.entries(obs)) console.log(`SERIE ${c} ` + o.map(x => `${new Date(x.d * DAY).toISOString().slice(5, 10)}:${Math.round(x.share * 100)}%(${x.nl}/${x.ns})${x.r1 != null ? (x.r1 * 100).toFixed(1) : ''}`).join(' '));
}
