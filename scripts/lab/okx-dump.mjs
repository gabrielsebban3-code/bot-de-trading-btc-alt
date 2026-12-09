// LABO TEMPORAIRE (à supprimer avant la fusion) : copie des réponses OKX pour la bêta du graphique en bougies.
import { writeFileSync, mkdirSync } from 'node:fs';
const OKX = 'https://www.okx.com/api/v5';
const get = async p => { for (let k = 0; k < 4; k++) { const j = await fetch(OKX + p).then(r => r.json()).catch(() => null); if (j?.code === '0') return j.data; await new Promise(r => setTimeout(r, 1500)); } return []; };
const out = { at: Date.now(), candles: {}, funding: {}, oi: {} };
const pages = { '1H': 3, '4H': 4, '1Dutc': 5, '1Wutc': 1 };
for (const sym of ['BTC', 'ETH', 'SOL']) {
  for (const [bar, n] of Object.entries(pages)) {
    let rows = await get(`/market/candles?instId=${sym}-USDT&bar=${bar}&limit=300`);
    for (let k = 1; k < n && rows.length; k++) rows = rows.concat(await get(`/market/history-candles?instId=${sym}-USDT&bar=${bar}&limit=300&after=${rows.at(-1)[0]}`));
    out.candles[`${sym}-USDT|${bar}`] = rows;
  }
  let f = [];
  for (let k = 0; k < 4; k++) { const p = await get(`/public/funding-rate-history?instId=${sym}-USDT-SWAP&limit=100${f.length ? `&after=${f.at(-1).fundingTime}` : ''}`); if (!p.length) break; f = f.concat(p); }
  out.funding[`${sym}-USDT-SWAP`] = f;
  for (const [per, n] of [['1H', 4], ['4H', 4], ['1D', 5]]) {
    let o = [];
    for (let k = 0; k < n; k++) { const p = await get(`/rubik/stat/contracts/open-interest-history?instId=${sym}-USDT-SWAP&period=${per}&limit=100${o.length ? `&end=${Number(o.at(-1)[0]) - 1}` : ''}`); if (!p.length) break; o = o.concat(p); }
    out.oi[`${sym}-USDT-SWAP|${per}`] = o;
  }
  console.log(sym, Object.entries(out.candles).filter(([k]) => k.startsWith(sym)).map(([k, v]) => `${k}:${v.length}`).join(' '), 'funding', out.funding[`${sym}-USDT-SWAP`].length, 'oi', ['1H', '4H', '1D'].map(p => out.oi[`${sym}-USDT-SWAP|${p}`].length).join('/'));
}
mkdirSync('labo', { recursive: true });
writeFileSync('labo/okx-dump.json', JSON.stringify(out));
