// Réponses fictives pour scripts/build-outils.mjs en mode --sample : tableaux Farside, funding OKX et Hyperliquid,
// ratio long / short OKX, taux de l'euro. Les tickers OKX viennent de setups-fixtures.mjs.

const DAY = 86_400_000;
const END = Date.UTC(2026, 9, 2) / DAY;
// Suite pseudo-aléatoire fixe : les données d'essai ne changent pas d'une fois sur l'autre.
const rand = seed => () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;

const BTC = ['IBIT', 'FBTC', 'BITB', 'ARKB', 'BTCO', 'EZBC', 'BRRR', 'HODL', 'BTCW', 'GBTC', 'BTC'];
const ETH = ['ETHA', 'FETH', 'ETHW', 'CETH', 'ETHV', 'QETH', 'EZET', 'ETHE', 'ETH'];

const cell = v => (v === 0 ? '-' : v < 0 ? `(${(-v).toFixed(1)})` : v.toFixed(1));
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const farsideDate = d => {
  const t = new Date(d * DAY);
  return `${String(t.getUTCDate()).padStart(2, '0')} ${MONTHS[t.getUTCMonth()]} ${t.getUTCFullYear()}`;
};

// Tableau comme sur farside.co.uk : noms des émetteurs, codes boursiers, frais, un jour de bourse par ligne, totaux.
function farside(issuers, days, scale, seed) {
  const r = rand(seed);
  const rows = [];
  for (let d = END - days; d <= END; d++) {
    const wd = new Date(d * DAY).getUTCDay();
    if (wd === 0 || wd === 6) continue;
    const mood = Math.sin(d / 23) * 0.6 + (r() - 0.45);
    const flows = issuers.map((_, i) => (r() < 0.35 ? 0 : Math.round((mood + (r() - 0.5)) * scale / (i + 1)) / 10));
    rows.push(`<tr><td>${farsideDate(d)}</td>${flows.map(v => `<td>${cell(v)}</td>`).join('')}<td>${cell(Math.round(flows.reduce((s, v) => s + v, 0) * 10) / 10)}</td></tr>`);
  }
  return `<table class="etf"><tr><th></th>${issuers.map(() => '<th>Issuer</th>').join('')}<th></th></tr>
    <tr><th></th>${issuers.map(c => `<th>${c}</th>`).join('')}<th>Total</th></tr>
    <tr><td>Fee</td>${issuers.map(() => '<td>0.25%</td>').join('')}<td></td></tr>
    ${rows.join('\n')}
    <tr><td>Total</td>${issuers.map(() => '<td>0</td>').join('')}<td>0</td></tr></table>`;
}

const SYMS = ['BTC', 'ETH', 'SOL', 'XRP', 'DOGE', 'BNB', 'ADA', 'LINK', 'AVAX', 'SUI'];

// Bougies quotidiennes au format Bitstamp, du 1er janvier 2016 jusqu'à END (bougie du jour comprise).
function candles(seed, start, limit) {
  const first = Date.UTC(2016, 0, 1) / DAY;
  const r = rand(seed);
  const out = [];
  let p = 400;
  for (let d = first; d <= END; d++) {
    const o = p;
    p *= Math.exp((r() - 0.495) * 0.08);
    const hi = Math.max(o, p) * (1 + r() * 0.02);
    const lo = Math.min(o, p) * (1 - r() * 0.02);
    if (d >= start && out.length < limit) out.push({ timestamp: String(d * 86400), open: o.toFixed(2), high: hi.toFixed(2), low: lo.toFixed(2), close: p.toFixed(2), volume: '1' });
  }
  return out;
}

export function routeOutils(url, opts) {
  const u = new URL(url);
  const q = k => u.searchParams.get(k);
  const ok = d => ({ code: '0', msg: '', data: d });
  if (u.host === 'farside.co.uk') {
    if (/^\/(bitcoin-etf-flow-all-data|btc)\/$/.test(u.pathname)) return farside(BTC, u.pathname.includes('all') ? 640 : 30, 2500, 7);
    if (/^\/(ethereum-etf-flow-all-data|eth)\/$/.test(u.pathname)) return farside(ETH, u.pathname.includes('all') ? 440 : 30, 900, 11);
    return undefined;
  }
  if (u.host === 'www.okx.com') {
    if (u.pathname === '/api/v5/public/funding-rate') {
      const sym = (q('instId') || '').split('-')[0];
      const i = Math.max(0, SYMS.indexOf(sym));
      return ok([{ instId: q('instId'), fundingRate: String((0.0001 - i * 0.00003).toFixed(6)), nextFundingTime: String((END + 1) * DAY) }]);
    }
    if (u.pathname === '/api/v5/rubik/stat/contracts/long-short-account-ratio') {
      const r = rand(q('ccy') === 'ETH' ? 5 : 3);
      return ok(Array.from({ length: 180 }, (_, i) => [String((END - i) * DAY), (1.6 + Math.sin(i / 17) * 0.5 + r() * 0.3).toFixed(2)]));
    }
    if (u.pathname === '/api/v5/rubik/stat/contracts/long-short-position-ratio-contract-top-trader') {
      const r = rand(q('instId')?.startsWith('ETH') ? 13 : 17);
      const end = q('end') ? Math.floor(Number(q('end')) / DAY) : END;
      if (END - end > 250) return ok([]);
      return ok(Array.from({ length: 100 }, (_, i) => [String((end - i) * DAY), (1.2 + Math.sin((end - i) / 13) * 0.4 + r() * 0.2).toFixed(4)]));
    }
    if (u.pathname === '/api/v5/public/liquidation-orders') {
      // Une liquidation toutes les 20 minutes sur les 2 derniers jours, longs et shorts en alternance.
      const now = Math.floor(Date.now() / 1_200_000) * 1_200_000;
      const after = Number(q('after')) || now + 1;
      const all = Array.from({ length: 144 }, (_, i) => now - i * 1_200_000).filter(t => t < after);
      return ok([{ instFamily: q('instFamily'), details: all.slice(0, 100).map((t, i) => ({ ts: String(t), posSide: i % 3 ? 'long' : 'short', sz: '10', bkPx: '62000' })) }]);
    }
    if (u.pathname === '/api/v5/rubik/stat/taker-volume') {
      const r = rand(q('ccy') === 'ETH' ? 19 : 23);
      return ok(Array.from({ length: 180 }, (_, i) => { const b = 50 + Math.sin(i / 9) * 4 + r() * 3; return [String((END - i) * DAY), String((100 - b) * 1000), String(b * 1000)]; }));
    }
    return undefined;
  }
  if (u.host === 'stats-data.hyperliquid.xyz') {
    if (u.pathname.endsWith('/vaults')) return [{ apr: 0.1, summary: { vaultAddress: `0x${(1).toString(16).padStart(40, '0')}`, name: 'HLP' } }];
    return { leaderboardRows: Array.from({ length: 80 }, (_, i) => ({ ethAddress: `0x${(i + 1).toString(16).padStart(40, '0')}`, accountValue: String(1e7 / (i + 1)), displayName: null })) };
  }
  if (u.host === 'api.hyperliquid.xyz') {
    const body = JSON.parse(opts?.body || '{}');
    if (body.type === 'clearinghouseState') {
      // Chaque compte : un long BTC et un short ETH, prix de liquidation étalés selon l'adresse.
      const i = parseInt(body.user.slice(2), 16);
      return { assetPositions: [
        { type: 'oneWay', position: { coin: 'BTC', szi: String(2 / i), entryPx: '64000', positionValue: String(124000 / i), liquidationPx: String(62000 * (1 - (i % 20) / 100)), leverage: { type: 'cross', value: 10 } } },
        { type: 'oneWay', position: { coin: 'ETH', szi: String(-50 / i), entryPx: '1750', positionValue: String(90000 / i), liquidationPx: i % 7 ? String(1800 * (1 + (i % 15) / 100)) : null, leverage: { type: 'cross', value: 5 } } },
      ] };
    }
    if (body.type === 'predictedFundings') return SYMS.map((name, i) => [name, [['BinPerp', { fundingRate: String(0.0001 - i * 0.00001), nextFundingTime: 0, fundingIntervalHours: 8 }], ['HlPerp', { fundingRate: '0.0000125', fundingIntervalHours: 1 }], ['BybitPerp', i % 3 ? { fundingRate: '0.00005', fundingIntervalHours: 4 } : null]]]);
    if (body.type === 'perpsAtOpenInterestCap') return [SYMS[2]];
    if (body.type === 'fundingHistory') return Array.from({ length: 168 }, (_, h) => ({ coin: body.coin, fundingRate: String(0.00001 + (h % 5) * 0.000002), premium: '0', time: body.startTime + h * 3600000 }));
    if (body.type === 'candleSnapshot') return Array.from({ length: 9 }, (_, d) => { const t = (Math.floor(body.req.startTime / DAY) + d) * DAY; return { t, o: String(100 + d), c: String(101 + d), h: '110', l: '95', v: '1' }; });
    return [{ universe: SYMS.map(name => ({ name, maxLeverage: 20 })) }, SYMS.map((_, i) => ({ dayNtlVlm: String(1e9 / (i + 1)), prevDayPx: i === 0 ? '61000' : i === 1 ? '1850' : '1', premium: '0.0001', funding: String((0.0000125 - i * 0.000004).toFixed(7)), markPx: i === 0 ? '62000' : i === 1 ? '1800' : '1', openInterest: i === 0 ? '30000' : i === 1 ? '500000' : '1' }))];
  }
  if (u.host === 'www.bitstamp.net') {
    const m = u.pathname.match(/^\/api\/v2\/ohlc\/(btcusd|ethusd)\/$/);
    if (!m) return undefined;
    return { data: { pair: m[1], ohlc: candles(m[1] === 'btcusd' ? 29 : 31, Math.floor(Number(q('start')) / 86400), Number(q('limit'))) } };
  }
  if (u.host === 'api.frankfurter.app') return { amount: 1, base: 'EUR', date: '2026-10-02', rates: { USD: 1.1225 } };
  return undefined;
}
