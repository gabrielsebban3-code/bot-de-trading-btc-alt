// Labo temporaire : vérifier les données Hyperliquid pour l'onglet Baleines (à supprimer avant fusion).
const HL = 'https://api.hyperliquid.xyz/info';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const post = async body => { for (let i = 0; i < 4; i++) { const r = await fetch(HL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); if (r.status === 429) { await sleep(3000 * (i + 1)); continue; } const t = await r.text(); try { return JSON.parse(t); } catch { return { err: r.status, t: t.slice(0, 200) }; } } };
const show = (l, x) => console.log(`\n=== ${l}\n` + (typeof x === 'string' ? x : JSON.stringify(x)).slice(0, 3000));
const rows = (await (await fetch('https://stats-data.hyperliquid.xyz/Mainnet/leaderboard')).json()).leaderboardRows;
const perf = (r, w, k) => Number((r.windowPerformances || []).find(x => x?.[0] === w)?.[1]?.[k]) || 0;
const top = rows.map(r => ({ u: r.ethAddress, av: +r.accountValue, m: perf(r, 'month', 'pnl'), mv: perf(r, 'month', 'vlm') })).sort((a, b) => b.m - a.m).slice(0, 40);
const dexs = await post({ type: 'perpDexs' });
show('perpDexs', (dexs || []).map(d => d?.name ?? null));
const dexNames = (dexs || []).filter(Boolean).map(d => d.name);
let i = 0;
for (const t of top) {
  const main = await post({ type: 'clearinghouseState', user: t.u });
  const subs = await post({ type: 'subAccounts', user: t.u });
  if (i++ === 0) show('subAccounts raw sample', subs);
  const pf = await post({ type: 'portfolio', user: t.u });
  const pm = Object.fromEntries((pf || []).map(([w, d]) => [w, d]));
  const monthPnl = +pm.month?.pnlHistory?.at(-1)?.[1] || 0, perpMonth = +pm.perpMonth?.pnlHistory?.at(-1)?.[1] || 0;
  const sumPos = st => (st?.assetPositions || []).map(a => `${a.position.coin}:${Math.round(+a.position.positionValue / 1e3)}k${+a.position.szi > 0 ? 'L' : 'S'}`).join(',');
  const subInfo = (Array.isArray(subs) ? subs : []).map(s => `${s.name}[${Math.round(+s.clearinghouseState?.marginSummary?.accountValue / 1e3)}k ${sumPos(s.clearinghouseState)}]`).join(' ');
  let dexInfo = '';
  for (const d of dexNames) { const st = await post({ type: 'clearinghouseState', user: t.u, dex: d }); const s = sumPos(st); if (s) dexInfo += ` ${d}{${s}}`; await sleep(150); }
  const ah = pm.allTime?.pnlHistory || [];
  console.log(`${t.u.slice(0, 10)} lbM=${Math.round(t.m / 1e3)}k pfM=${Math.round(monthPnl / 1e3)}k perpM=${Math.round(perpMonth / 1e3)}k av=${Math.round(t.av / 1e3)}k mainAV=${Math.round(+main?.marginSummary?.accountValue / 1e3)}k | main: ${sumPos(main)} | subs(${Array.isArray(subs) ? subs.length : 'x'}): ${subInfo} | hip3:${dexInfo} | allTime pts=${ah.length} span=${ah.length ? Math.round((ah.at(-1)[0] - ah[0][0]) / 864e5) : 0}d`);
  await sleep(300);
}
// Spot : un compte peut aussi détenir des cryptos au comptant
const sp = await post({ type: 'spotClearinghouseState', user: top[0].u });
show('spot top0', sp);
