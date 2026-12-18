// Labo temporaire : vérifier les données Hyperliquid pour l'onglet Baleines (à supprimer avant fusion).
const HL = 'https://api.hyperliquid.xyz/info';
const ORIGIN = 'https://gabrielsebban3-code.github.io';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const post = async (body, extra = {}) => {
  const r = await fetch(HL, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: ORIGIN, ...extra }, body: JSON.stringify(body) });
  const t = await r.text();
  let j = null; try { j = JSON.parse(t); } catch {}
  return { status: r.status, headers: Object.fromEntries([...r.headers].filter(([k]) => /access-control|content-length|cache/i.test(k))), j, t: t.slice(0, 300) };
};
const show = (l, x) => console.log(`\n=== ${l}\n` + (typeof x === 'string' ? x : JSON.stringify(x, null, 1)).slice(0, 4000));

// 1. CORS
const pre = await fetch(HL, { method: 'OPTIONS', headers: { Origin: ORIGIN, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'content-type' } });
show('OPTIONS info', { status: pre.status, h: Object.fromEntries(pre.headers) });
const mids = await post({ type: 'allMids' });
show('allMids headers', { status: mids.status, h: mids.headers, n: Object.keys(mids.j || {}).length });
const lbH = await fetch('https://stats-data.hyperliquid.xyz/Mainnet/leaderboard', { method: 'GET', headers: { Origin: ORIGIN } });
const lbText = await lbH.text();
show('leaderboard headers', { status: lbH.status, h: Object.fromEntries(lbH.headers), size: lbText.length });
const board = JSON.parse(lbText);
const rows = board.leaderboardRows;
show('leaderboard row sample', rows[0]);
const perf = (r, w, k) => Number((r.windowPerformances || []).find(x => x?.[0] === w)?.[1]?.[k]) || 0;
const vaultsRes = await fetch('https://stats-data.hyperliquid.xyz/Mainnet/vaults');
const vaults = await vaultsRes.json();
show('vault sample', vaults[0]);
const vset = new Set(vaults.map(v => (v?.summary?.vaultAddress ?? v?.vaultAddress ?? '').toLowerCase()));
const top = rows.map(r => ({ u: r.ethAddress, name: r.displayName, av: +r.accountValue, m: perf(r, 'month', 'pnl'), mv: perf(r, 'month', 'vlm'), mroi: perf(r, 'month', 'roi'), w: perf(r, 'week', 'pnl'), d: perf(r, 'day', 'pnl'), at: perf(r, 'allTime', 'pnl') }))
  .sort((a, b) => b.m - a.m).slice(0, 80).map(x => ({ ...x, vault: vset.has(x.u.toLowerCase()) }));
show('top 80 month pnl', top.map(x => `${x.u.slice(0, 10)} ${x.name || ''} av=${Math.round(x.av / 1e3)}k m=${Math.round(x.m / 1e3)}k roi=${(x.mroi * 100).toFixed(0)}% vlm=${Math.round(x.mv / 1e6)}M d=${Math.round(x.d / 1e3)}k at=${Math.round(x.at / 1e3)}k ${x.vault ? 'VAULT' : ''}`).join('\n'));

// 2. Formats par compte
const u = top.find(x => !x.vault).u;
const st = await post({ type: 'clearinghouseState', user: u });
show('clearinghouseState', st.j);
await sleep(300);
const pf = await post({ type: 'portfolio', user: u });
show('portfolio', pf.j && pf.j.map(([w, d]) => [w, { av: d.accountValueHistory?.length, pnl: d.pnlHistory?.length, first: d.pnlHistory?.[0], last: d.pnlHistory?.at(-1), vlm: d.vlm }]));
await sleep(300);
const fills = await post({ type: 'userFillsByTime', user: u, startTime: Date.now() - 60 * 86400000 });
show('userFillsByTime', { n: fills.j?.length, first: fills.j?.[0], last: fills.j?.at?.(-1) });
await sleep(300);
const role = await post({ type: 'userRole', user: u });
show('userRole', role.j);
for (const t of ['batchClearinghouseStates']) {
  const b = await post({ type: t, users: top.slice(0, 3).map(x => x.u) });
  show(t, { status: b.status, t: b.t });
}
// 3. Websocket depuis Node (pas de CORS en websocket)
await new Promise(res => {
  const ws = new WebSocket('wss://api.hyperliquid.xyz/ws');
  const got = {};
  ws.onopen = () => {
    ws.send(JSON.stringify({ method: 'subscribe', subscription: { type: 'allMids' } }));
    ws.send(JSON.stringify({ method: 'subscribe', subscription: { type: 'clearinghouseState', user: u } }));
    ws.send(JSON.stringify({ method: 'subscribe', subscription: { type: 'webData2', user: u } }));
  };
  ws.onmessage = e => { const m = JSON.parse(e.data); got[m.channel] = (got[m.channel] || 0) + 1; if (got[m.channel] === 1) show('ws ' + m.channel, JSON.stringify(m).slice(0, 600)); };
  setTimeout(() => { show('ws counts 15s', got); ws.close(); res(); }, 15000);
});
