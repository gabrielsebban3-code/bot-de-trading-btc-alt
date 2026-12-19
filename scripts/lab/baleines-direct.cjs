// Labo temporaire : ouvre l'onglet Baleines dans un vrai navigateur (CI), avec les vraies données et l'API Hyperliquid,
// vérifie que le direct marche (relectures, prix, mouvements) et sort des captures en base64 dans le journal.
const { chromium, devices } = require('playwright');
(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ ...devices['iPhone 13'] });
  const page = await ctx.newPage();
  const calls = { info: 0, ok: 0, bad: 0, ws: 0 };
  page.on('request', r => { if (r.url().includes('api.hyperliquid.xyz/info')) calls.info++; });
  page.on('response', r => { if (r.url().includes('api.hyperliquid.xyz/info')) (r.ok() ? calls.ok++ : calls.bad++); });
  page.on('websocket', ws => { calls.ws++; ws.on('framereceived', () => {}); });
  page.on('console', m => { if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 200)); });
  await page.goto('http://localhost:8080/#baleines');
  await page.click('[data-intro="baleines"] > button').catch(() => {});
  const snap = async (label) => {
    const st = await page.textContent('#bl-status').catch(() => '');
    const hero = await page.textContent('#bl-hero').catch(() => '');
    const moves = await page.textContent('#bl-moves').catch(() => '');
    const top = await page.textContent('#bl-top').catch(() => '');
    console.log(`TOP3 ${label} | ${top.replace(/\s+/g, ' ').slice(0, 600)}`);
    console.log(`DIRECT ${label} | ${st.trim()} | ${hero.replace(/\s+/g, ' ').trim().slice(0, 200)} | appels ${JSON.stringify(calls)} | mouvements: ${moves.replace(/\s+/g, ' ').slice(0, 400)}`);
  };
  for (const t of [3, 10, 20, 35, 50, 70, 95]) { await page.waitForTimeout(t * 1000 - (Date.now() - start)); await snap(`${t}s`); }
  const shot = async (name, full) => { const b = await page.screenshot({ fullPage: full }); const s = b.toString('base64'); const n = Math.ceil(s.length / 8000); for (let i = 0; i < n; i++) console.log(`SHOT ${name} ${i + 1}/${n} ${s.slice(i * 8000, (i + 1) * 8000)}`); };
  await page.evaluate(() => document.querySelector('#bl-top').scrollIntoView());
  await shot('top3', false);
  await page.evaluate(() => window.scrollTo(0, 0));
  await shot('haut', false);
  await page.click('.bl-th').catch(() => {});
  await page.waitForTimeout(500);
  await shot('page', true);
  await browser.close();
})();
var start = Date.now();
