// Labo temporaire (à supprimer avant fusion) : fiches Baleines dans un vrai navigateur (iPhone 13) avec la vraie API,
// captures, et réponses Hyperliquid gardées pour la bêta (lignes FICHES_GZ / DATA_GZ à la fin du journal).
const fs = require('fs');
const zlib = require('zlib');
const { chromium, devices } = require('playwright');
const HL = 'https://api.hyperliquid.xyz/info';
const post = async body => { for (let k = 0; k < 4; k++) { const r = await fetch(HL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); if (r.ok) return r.json(); await new Promise(s => setTimeout(s, 3000)); } return null; };
const dump = (tag, obj) => { const s = zlib.gzipSync(JSON.stringify(obj)).toString('base64'); const n = Math.ceil(s.length / 8000); for (let i = 0; i < n; i++) console.log(`${tag} ${i + 1}/${n} ${s.slice(i * 8000, (i + 1) * 8000)}`); };
(async () => {
  // Contrôle de la règle « volume du mois < 100 000 $ = ne trade pas » : comptes écartés par elle, ont-ils des ordres sur 30 jours ?
  {
    const { pickCandidates, boardRow, RULES } = await import('../../js/baleines-lib.js');
    const board = await (await fetch('https://stats-data.hyperliquid.xyz/Mainnet/leaderboard')).json();
    const all = pickCandidates(board.leaderboardRows, new Set(), { ...RULES, minVolume: 0 }).candidates.slice(0, 200);
    const low = all.filter(r => r.mv < RULES.minVolume);
    console.log('REGLE', all.length, 'dont', low.length, 'sous 100 k$ de volume');
    for (const r of low.slice(0, 40)) {
      const subs = await post({ type: 'subAccounts', user: r.id });
      const addrs = [r.id, ...(subs || []).map(x => x.subAccountUser)];
      let n = 0;
      for (const a of addrs.slice(0, 8)) { const f = await post({ type: 'userFillsByTime', user: a, startTime: Date.now() - 30 * 864e5, aggregateByTime: true }); n += (f || []).length; }
      console.log('REGLE', r.id, 'gain30j', Math.round(r.m), 'volume', Math.round(r.mv), 'compte', Math.round(r.av), 'sous-comptes', addrs.length - 1, 'ordres30j', n);
    }
  }
  const data = JSON.parse(fs.readFileSync('_site/data/baleines.json', 'utf8'));
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ ...devices['iPhone 13'] });
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', e => errs.push(e.message));
  page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errs.push(m.text().slice(0, 200)); });
  const calls = { ok: 0, bad: 0 };
  page.on('response', r => { if (r.url().startsWith(HL)) (r.ok() ? calls.ok++ : calls.bad++); });
  const shots = [];
  const shot = async name => shots.push([name, (await page.screenshot({ fullPage: true, type: 'jpeg', quality: 60 })).toString('base64')]);
  await page.goto('http://localhost:8080/#baleines');
  await page.click('[data-intro="baleines"] > button').catch(() => {});
  await page.waitForTimeout(20000);
  await page.click('a.bl-coin[href="#baleines/BTC"]');
  await page.waitForTimeout(8000);
  console.log('COIN', (await page.textContent('#bl-detail')).replace(/\s+/g, ' ').slice(0, 1500));
  console.log('CHART', await page.evaluate(() => !!document.querySelector('#bl-d-chart svg')));
  await shot('btc');
  await page.click('[data-bl="cper:1"]'); await page.waitForTimeout(3000);
  console.log('CHART24', await page.evaluate(() => !!document.querySelector('#bl-d-chart svg')));
  await page.goBack(); await page.waitForTimeout(1500);
  await page.click('#bl-top .bl-top >> nth=0');
  await page.waitForTimeout(8000);
  console.log('TRADER', (await page.textContent('#bl-detail')).replace(/\s+/g, ' ').slice(0, 2500));
  console.log('PNL', await page.evaluate(() => !!document.querySelector('#bl-d-chart svg')), 'AUTRES', await page.evaluate(() => document.querySelector('#bl-d-other')?.innerText?.slice(0, 400)));
  await shot('trader');
  console.log('ERREURS', JSON.stringify(errs.slice(0, 10)), 'APPELS', JSON.stringify(calls));
  for (const [n, b] of shots) { const k = Math.ceil(b.length / 8000); for (let i = 0; i < k; i++) console.log(`SHOT ${n} ${i + 1}/${k} ${b.slice(i * 8000, (i + 1) * 8000)}`); }
  await browser.close();
  // Réponses pour la bêta : bougies des 3 cryptos et des 3 périodes, courbe et ordres des 3 premiers.
  const now = Date.now();
  const out = { at: now, candles: {}, portfolio: {}, fills: {} };
  for (const coin of ['BTC', 'ETH', 'SOL']) for (const [d, iv] of [['1', '15m'], ['7', '1h'], ['30', '4h']]) out.candles[`${coin}:${iv}`] = await post({ type: 'candleSnapshot', req: { coin, interval: iv, startTime: now - d * 864e5, endTime: now } });
  for (const t of data.traders.slice(0, 3)) for (const user of t.addrs) {
    out.portfolio[user] = await post({ type: 'portfolio', user });
    out.fills[user] = await post({ type: 'userFillsByTime', user, startTime: now - 7 * 864e5, aggregateByTime: true });
  }
  out.dexs = await post({ type: 'perpDexs' });
  out.other = {};
  for (const t of data.traders.slice(0, 3)) for (const user of t.addrs) for (const d of (out.dexs || []).filter(Boolean)) {
    const st = await post({ type: 'clearinghouseState', user, dex: d.name });
    if (st?.assetPositions?.length) out.other[`${user}:${d.name}`] = st;
  }
  console.log('TOP', JSON.stringify(data.traders.slice(0, 8).map(t => [t.rank, t.name, t.m, Object.keys(t.book.coins || t.book || {}).length])), 'ECARTES', JSON.stringify(data.excluded));
  dump('FICHES_GZ', out);
  dump('DATA_GZ', data);
})();
