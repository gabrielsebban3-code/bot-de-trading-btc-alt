// Labo 10 : deuxième source (OKX) pour vérifier que les données Binance concordent. Temporaire.
import fs from 'node:fs';
const OKX = 'https://www.okx.com/api/v5';
const SYMS = ['BTC', 'ETH', 'SOL', 'XRP', 'DOGE', 'BNB', 'LINK', 'AVAX', 'ADA'];
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function get(p) {
  for (let k = 0; k < 3; k++) {
    try { const r = await fetch(OKX + p); const j = await r.json(); if (j.code === '0') return j.data; } catch { }
    await sleep(1500);
  }
  return [];
}
const out = { top: {}, crowd: {}, tk: {}, fund: {} };
for (const s of SYMS) {
  const top = []; let end = '';
  for (let k = 0; k < 5; k++) {
    const page = await get(`/rubik/stat/contracts/long-short-position-ratio-contract-top-trader?instId=${s}-USDT-SWAP&period=1D&limit=100${end && `&end=${end}`}`);
    if (!page.length) break;
    for (const r of page) top.push([+r[0], +r[1]]);
    end = String(Math.min(...page.map(r => +r[0])) - 1); await sleep(300);
  }
  out.top[s] = top;
  out.crowd[s] = (await get(`/rubik/stat/contracts/long-short-account-ratio?ccy=${s}&period=1D`)).map(r => [+r[0], +r[1]]);
  out.tk[s] = (await get(`/rubik/stat/taker-volume?ccy=${s}&instType=CONTRACTS&period=1D`)).map(r => [+r[0], +r[2] / (+r[1] + +r[2])]).filter(r => Number.isFinite(r[1]));
  const fu = []; let after = '';
  for (let k = 0; k < 3; k++) {
    const page = await get(`/public/funding-rate-history?instId=${s}-USDT-SWAP&limit=100${after && `&after=${after}`}`);
    if (!page.length) break;
    for (const r of page) fu.push([+r.fundingTime, +r.fundingRate]);
    after = String(Math.min(...page.map(r => +r.fundingTime))); await sleep(300);
  }
  out.fund[s] = fu;
  console.log(`OKX ${s}: top ${top.length} crowd ${out.crowd[s].length} taker ${out.tk[s].length} funding ${fu.length}`);
}
fs.writeFileSync(process.argv[2], JSON.stringify(out));
