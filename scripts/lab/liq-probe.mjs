// Labo temporaire : profondeur de l'historique des liquidations OKX et taille des contrats.
const sleep = ms => new Promise(r => setTimeout(r, ms));
const get = async u => { const r = await fetch(u); return r.json(); };
const inst = await get('https://www.okx.com/api/v5/public/instruments?instType=SWAP');
for (const s of ['BTC', 'ETH', 'SOL', 'HYPE', 'XRP', 'DOGE']) {
  const i = inst.data.find(x => x.instId === `${s}-USDT-SWAP`);
  console.log(`INST ${s} ctVal=${i?.ctVal} ctValCcy=${i?.ctValCcy} state=${i?.state}`);
}
for (const s of ['BTC', 'ETH', 'SOL', 'HYPE']) {
  let after = '', pages = 0, n = 0, oldest = null, newest = null, usdL = 0, usdS = 0;
  const ct = Number(inst.data.find(x => x.instId === `${s}-USDT-SWAP`)?.ctVal);
  while (pages < 400) {
    const r = await get(`https://www.okx.com/api/v5/public/liquidation-orders?instType=SWAP&instFamily=${s}-USDT&state=filled&limit=100${after ? `&after=${after}` : ''}`);
    const d = r.data?.[0]?.details || [];
    pages++;
    if (!d.length) { console.log(`  ${s} fin page ${pages} code ${r.code} ${r.msg}`); break; }
    for (const x of d) { n++; const v = Number(x.sz) * ct * Number(x.bkPx); if (x.posSide === 'long') usdL += v; else usdS += v; }
    newest ??= Number(d[0].ts); oldest = Number(d.at(-1).ts); after = d.at(-1).ts;
    await sleep(150);
  }
  console.log(`DEPTH ${s} pages=${pages} rows=${n} newest=${new Date(newest).toISOString()} oldest=${new Date(oldest).toISOString()} hours=${((newest - oldest) / 3.6e6).toFixed(1)} longs=${(usdL / 1e6).toFixed(1)}M shorts=${(usdS / 1e6).toFixed(1)}M`);
}
// Hyperliquid : nombre de positions par crypto chez 50 comptes actifs (aperçu)
