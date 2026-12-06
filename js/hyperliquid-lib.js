// Hyperliquid : « Gros comptes » (qui achète, qui vend parmi les plus gros comptes publics) et « Marchés Hyperliquid »
// (funding, positions ouvertes, écart avec Binance et Bybit). Calculs purs, partagés par le script de données et les tests.

// Groupes de comptes suivis. Un compte peut être dans plusieurs groupes.
export const HL_GROUPS = [
  ['rich', 'Les plus riches'],
  ['win', 'Les plus gagnants'],
  ['active', 'Les plus actifs'],
  ['all', 'Tous les comptes lus'],
];

// Toutes les positions d'un compte : crypto, sens, valeur en dollars.
export function allPositions(state) {
  const out = [];
  for (const a of state?.assetPositions || []) {
    const p = a?.position;
    const size = Number(p?.szi);
    const value = Math.abs(Number(p?.positionValue));
    if (!p?.coin || !size || !(value > 0)) continue;
    out.push({ coin: p.coin, side: size > 0 ? 'long' : 'short', value });
  }
  return out;
}

// Additionne les positions par crypto et par groupe : { BTC: { rich: [longs $, shorts $, comptes longs, comptes shorts], … } }.
// accounts : [{ groups: ['rich', …], positions: allPositions(state) }]. Le groupe « all » contient tout le monde.
export function groupBook(accounts) {
  const book = {};
  for (const a of accounts) {
    const groups = [...new Set([...(a.groups || []), 'all'])];
    // Un compte peut avoir plusieurs lignes sur la même crypto : on les additionne avant de le compter.
    const net = {};
    for (const p of a.positions || []) {
      const n = (net[p.coin] ??= [0, 0]);
      n[p.side === 'long' ? 0 : 1] += p.value;
    }
    for (const [coin, [l, s]] of Object.entries(net)) {
      for (const g of groups) {
        const c = ((book[coin] ??= {})[g] ??= [0, 0, 0, 0]);
        c[0] += l; c[1] += s;
        if (l > s) c[2]++; else if (s > l) c[3]++;
      }
    }
  }
  return book;
}

// Part de l'argent placé à l'achat (long), en %. null si personne n'a de position.
export const longShare = c => (c && c[0] + c[1] > 0 ? (c[0] / (c[0] + c[1])) * 100 : null);

// Ajoute la photo du jour à un historique [[jour, …], …] : la dernière photo du jour remplace la précédente.
export function addSnapshot(history, day, row, max = 400) {
  return (history || []).filter(h => h[0] !== day).concat([[day, ...row]]).sort((a, b) => a[0] - b[0]).slice(-max);
}

// Résumé publié : les cryptos les plus suivies, par groupe, et l'historique de la part en long.
export function grosSummary(book, { day, previous, top = 25, counts = {} } = {}) {
  const r1 = v => (v == null ? null : Math.round(v * 10) / 10);
  const coins = Object.entries(book)
    .map(([coin, g]) => ({ coin, total: (g.all?.[0] || 0) + (g.all?.[1] || 0) }))
    .filter(x => x.total > 0)
    .sort((a, b) => b.total - a.total)
    .slice(0, top)
    .map(x => x.coin);
  const out = { day, counts, coins: {}, history: {} };
  for (const coin of coins) {
    const g = book[coin];
    out.coins[coin] = Object.fromEntries(HL_GROUPS.map(([k]) => [k, (g[k] || [0, 0, 0, 0]).map(v => Math.round(v))]));
    const row = [...HL_GROUPS.map(([k]) => r1(longShare(g[k]))), Math.round(((g.all[0] + g.all[1]) / 1e6) * 10) / 10];
    out.history[coin] = addSnapshot(previous?.history?.[coin], day, row);
  }
  // On garde aussi l'historique des cryptos sorties du top, pour ne pas le perdre si elles y reviennent.
  for (const [coin, h] of Object.entries(previous?.history || {})) if (!out.history[coin]) out.history[coin] = h.slice(-400);
  return out;
}

// Funding ramené à 8 heures, en %. Hyperliquid paie toutes les heures, Binance et Bybit en général toutes les 8 h (parfois 4 h).
export const per8h = (rate, hours) => (Number.isFinite(Number(rate)) && hours > 0 ? (Number(rate) * 8 * 100) / hours : null);

// Funding prévu sur chaque plateforme pour une crypto (réponse de predictedFundings).
export function venues(predicted) {
  const out = {};
  for (const [coin, list] of predicted || []) {
    const v = {};
    for (const [venue, x] of list || []) {
      if (!x) continue;
      const key = venue === 'HlPerp' ? 'hl' : venue === 'BinPerp' ? 'bin' : venue === 'BybitPerp' ? 'byb' : null;
      if (key) v[key] = per8h(x.fundingRate, x.fundingIntervalHours);
    }
    out[coin] = v;
  }
  return out;
}

// Tableau des marchés : les n perpétuels Hyperliquid les plus échangés, avec ce qu'on sait de chacun.
// extras[coin] = { fund7: funding moyen 7 j (% par 8 h), chg7: variation du prix sur 7 j (%) }.
export function marketRows(meta, ctxs, { predicted, extras = {}, atCap = [], n = 30 } = {}) {
  const ven = venues(predicted);
  const cap = new Set(atCap || []);
  const rows = [];
  (meta?.universe || []).forEach((u, i) => {
    const c = ctxs?.[i];
    if (!c || u.isDelisted) return;
    const price = Number(c.markPx);
    const prev = Number(c.prevDayPx);
    const vol = Number(c.dayNtlVlm);
    if (!(price > 0) || !(vol > 0)) return;
    const v = ven[u.name] || {};
    const fund = per8h(c.funding, 1);
    rows.push({
      sym: u.name,
      price,
      chg24: prev > 0 ? (price / prev - 1) * 100 : null,
      chg7: extras[u.name]?.chg7 ?? null,
      vol,
      oi: Number(c.openInterest) * price,
      fund,
      fund7: extras[u.name]?.fund7 ?? null,
      bin: v.bin ?? null,
      byb: v.byb ?? null,
      prem: Number(c.premium) * 100,
      lev: u.maxLeverage ?? null,
      cap: cap.has(u.name),
    });
  });
  return rows.sort((a, b) => b.vol - a.vol).slice(0, n);
}

// Variation des positions ouvertes sur 7 jours, à partir de notre propre historique [[jour, oi $], …].
export function oiChange(history, days = 7) {
  if (!history?.length) return null;
  const [d, v] = history.at(-1);
  const old = history.find(h => h[0] === d - days);
  return old && old[1] > 0 ? (v / old[1] - 1) * 100 : null;
}
