// Outil « Liquidations » : où sont les vrais prix de liquidation des positions ouvertes sur Hyperliquid.
// Sur Hyperliquid, chaque compte est public : on lit les positions des plus gros comptes et leur prix de
// liquidation exact (pas une estimation). Calculé par le script de données, affiché par js/outils.js.
// Testé dans tests/liquidations.test.mjs.

// Positions d'un compte (réponse « clearinghouseState » d'Hyperliquid) → liste simple pour une crypto.
export function positionsOf(state, coin) {
  const out = [];
  for (const a of state?.assetPositions || []) {
    const p = a?.position;
    if (!p || p.coin !== coin) continue;
    const size = Number(p.szi);
    const liq = Number(p.liquidationPx);
    const value = Math.abs(Number(p.positionValue));
    if (!size || !(value > 0)) continue;
    out.push({ side: size > 0 ? 'long' : 'short', value, entry: Number(p.entryPx), liq: liq > 0 ? liq : null, lev: Number(p.leverage?.value) || null });
  }
  return out;
}

// Regroupe les liquidations par tranche de prix autour du prix actuel.
// step = largeur d'une tranche en % du prix ; range = jusqu'où on regarde, en % au-dessus et en dessous.
// Les longs sont liquidés si le prix baisse (prix de liquidation sous le prix actuel), les shorts s'il monte.
export function liquidationMap(positions, price, { step = 0.5, range = 25 } = {}) {
  const n = Math.round(range / step);
  const buckets = Array.from({ length: 2 * n }, (_, i) => {
    const lo = price * (1 + (i - n) * step / 100);
    return { lo, hi: price * (1 + (i - n + 1) * step / 100), long: 0, short: 0 };
  });
  let longs = 0, shorts = 0, noLiq = 0, far = 0;
  for (const p of positions) {
    if (p.side === 'long') longs += p.value; else shorts += p.value;
    if (p.liq == null) { noLiq += p.value; continue; }
    const i = Math.floor(((p.liq / price - 1) * 100) / step) + n;
    if (i < 0 || i >= buckets.length) { far += p.value; continue; }
    // Un long liquidé au-dessus du prix actuel ou un short en dessous : déjà en train de partir, on le compte quand même.
    buckets[i][p.side] += p.value;
  }
  // Cumul : combien serait liquidé si le prix allait jusqu'à ce niveau (en partant du prix actuel).
  let acc = 0;
  for (let i = n - 1; i >= 0; i--) { acc += buckets[i].long; buckets[i].cumDown = acc; }
  acc = 0;
  for (let i = n; i < buckets.length; i++) { acc += buckets[i].short; buckets[i].cumUp = acc; }
  const below = buckets.slice(0, n).filter(b => b.long > 0);
  const above = buckets.slice(n).filter(b => b.short > 0);
  const top = (list, k) => [...list].sort((a, b) => b[k] - a[k]).slice(0, 3).map(b => ({ price: (b.lo + b.hi) / 2, value: b[k] }));
  return {
    price,
    step,
    range,
    buckets: buckets.map(b => [Math.round((b.lo + b.hi) / 2 * 100) / 100, Math.round(b.long), Math.round(b.short)]),
    longs, shorts, noLiq, far,
    within: (pct, side) => buckets.filter(b => (side === 'long' ? b.lo >= price * (1 - pct / 100) && b.hi <= price : b.lo >= price && b.hi <= price * (1 + pct / 100))).reduce((s, b) => s + b[side], 0),
    topLong: top(below, 'long'),
    topShort: top(above, 'short'),
  };
}

// Résumé à publier (sans fonction) : la carte, les totaux, et ce qui serait liquidé à ±2, 5 et 10 %.
export function liquidationSummary(positions, price, opts) {
  const m = liquidationMap(positions, price, opts);
  const near = [2, 5, 10].map(p => [p, Math.round(m.within(p, 'long')), Math.round(m.within(p, 'short'))]);
  const { within, ...rest } = m;
  return { ...rest, near, accounts: new Set(positions.map(p => p.account)).size };
}

// Cryptos suivies par l'outil (les plus échangées sur Hyperliquid).
export const LIQ_COINS = ['BTC', 'ETH', 'SOL', 'HYPE', 'XRP', 'DOGE'];

// Tranches de levier : qui serait liquidé près du prix (à 10 % ou moins), long ou short.
export const LEV_BANDS = [[0, 5, '5x ou moins'], [5, 10, 'De 6x à 10x'], [10, 25, 'De 11x à 25x'], [25, Infinity, 'Plus de 25x']];
export function leverageBands(positions, price, pct = 10) {
  const out = LEV_BANDS.map(([, , label]) => [label, 0, 0]);
  for (const p of positions) {
    if (p.liq == null || !(p.lev > 0)) continue;
    const d = (p.liq / price - 1) * 100;
    if (Math.abs(d) > pct) continue;
    const i = LEV_BANDS.findIndex(([lo, hi]) => p.lev > lo && p.lev <= hi);
    if (i >= 0) out[i][p.side === 'long' ? 1 : 2] += p.value;
  }
  return out.map(([l, a, b]) => [l, Math.round(a), Math.round(b)]);
}

// Photo d'une heure pour la carte dans le temps : prix et montant à liquider par tranche de 0,5 %, sur ±12 %
// autour du prix de cette heure-là, en milliers de dollars (longs et shorts ensemble : les longs sont sous le prix,
// les shorts au-dessus). [heure, prix, pas en %, montants du plus bas au plus haut].
export function heatSnapshot(summary, hour, span = 12) {
  const n = summary.buckets.length / 2;
  const k = Math.round(span / summary.step);
  const cells = summary.buckets.slice(n - k, n + k).map(b => Math.round((b[1] + b[2]) / 1000));
  return [hour, summary.price, summary.step, cells];
}

// Ajoute une photo à une liste triée par heure (la dernière d'une même heure gagne), garde `keep` heures.
export function addHour(list, snap, keep = 168) {
  const out = (list || []).filter(s => s[0] !== snap[0] && s[0] > snap[0] - keep).concat([snap]);
  return out.sort((a, b) => a[0] - b[0]);
}

// Prix d'une tranche d'une photo : centre de la tranche i.
export function cellPrice(snap, i) {
  const k = snap[3].length / 2;
  return snap[1] * (1 + (i - k + 0.5) * snap[2] / 100);
}

// Liquidations réellement arrivées sur OKX (ordres de liquidation publics) → montants par heure, en dollars.
// Un long liquidé est vendu de force, un short est racheté de force. sz est en contrats, ctVal = taille d'un contrat.
export function okxHours(details, ctVal) {
  const by = new Map();
  for (const d of details || []) {
    const t = Number(d.ts), v = Number(d.sz) * ctVal * Number(d.bkPx);
    if (!(t > 0) || !(v > 0)) continue;
    const h = Math.floor(t / 3_600_000);
    const row = by.get(h) ?? [h, 0, 0];
    row[d.posSide === 'short' ? 2 : 1] += v;
    by.set(h, row);
  }
  return [...by.values()].sort((a, b) => a[0] - b[0]).map(([h, l, s]) => [h, Math.round(l), Math.round(s)]);
}

// Fusionne des heures déjà gardées et des heures relues : une heure relue remplace l'ancienne (elle est plus complète),
// sauf la plus ancienne heure relue, souvent coupée au début de la lecture (on garde le plus grand des deux).
export function mergeHours(old, fresh, keep = 24 * 30) {
  const by = new Map((old || []).map(r => [r[0], r]));
  const first = fresh?.[0]?.[0];
  for (const r of fresh || []) {
    const o = by.get(r[0]);
    by.set(r[0], r[0] === first && o ? [r[0], Math.max(o[1], r[1]), Math.max(o[2], r[2])] : r);
  }
  const rows = [...by.values()].sort((a, b) => a[0] - b[0]);
  const last = rows.at(-1)?.[0] ?? 0;
  return rows.filter(r => r[0] > last - keep);
}
