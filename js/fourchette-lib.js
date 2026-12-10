// Outils, « Fourchette probable » : jusqu'où le prix peut aller dans 7 ou 30 jours, d'après ses propres variations.
// Donne la TAILLE probable du mouvement, jamais son sens.
// Calcul : agitation du prix (volatilité) = 0,4 × celle des 30 derniers jours + 0,3 × 90 jours + 0,3 × 365 jours,
// ramenée à la durée voulue (× √(jours / 365)). Testé le 2026-12-07 sur le BTC depuis 2014 : le prix a fini dans
// cette fourchette 67 % du temps à 30 jours (66 % et 68 % sur chaque moitié de l'historique, 68 % en théorie).
// Fait mieux que l'indice DVOL de Deribit (options), que Deribit réserve en plus à un usage personnel.
// Tout est calculé jour après jour avec les seules données connues ce jour-là (aucun regard vers le futur).

const W = [[30, 0.4], [90, 0.3], [365, 0.3]];
export const HORIZONS = [7, 30];
const DAY = 86_400_000;

// Rendements journaliers (log) à partir des clôtures.
function logReturns(closes) {
  const r = new Array(closes.length).fill(0);
  for (let i = 1; i < closes.length; i++) r[i] = Math.log(closes[i] / closes[i - 1]);
  return r;
}

// Agitation annuelle (fraction, 0,5 = 50 %) connue à la clôture du jour i, pour chaque i. null avant 365 jours.
export function volMix(closes) {
  const r = logReturns(closes);
  const n = r.length;
  // Sommes cumulées pour des écarts-types glissants rapides.
  const s1 = new Float64Array(n + 1), s2 = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) { s1[i + 1] = s1[i] + r[i]; s2[i + 1] = s2[i] + r[i] * r[i]; }
  const sd = (i, w) => {
    const a = i - w + 1, b = i + 1;
    const m = (s1[b] - s1[a]) / w;
    return Math.sqrt(Math.max(0, (s2[b] - s2[a] - w * m * m) / (w - 1)) * 365);
  };
  return r.map((_, i) => (i < 365 ? null : W.reduce((s, [w, k]) => s + k * sd(i, w), 0)));
}

// Fourchette à ±1 écart-type : bas et haut en % du prix (asymétrique, car calculée en log).
export function band(vol, h) {
  const s = vol * Math.sqrt(h / 365);
  return { down: (1 - Math.exp(-s)) * 100, up: (Math.exp(s) - 1) * 100 };
}

// Zone d'agitation du jour, par rang parmi les 365 jours PRÉCÉDENTS seulement.
export const ZONE_IDS = ['calme', 'normal', 'agite'];
export const zoneOfRank = r => (r == null ? null : r < 20 ? 'calme' : r > 80 ? 'agite' : 'normal');
function pastRanks(vols) {
  return vols.map((v, i) => {
    if (v == null || i < 730) return null; // il faut une année entière d'agitation connue avant
    let below = 0, n = 0;
    for (let k = i - 365; k < i; k++) if (vols[k] != null) { n++; if (vols[k] <= v) below++; }
    return n ? below / n * 100 : null;
  });
}

const median = a => {
  if (!a.length) return null;
  const s = [...a].sort((x, y) => x - y);
  return (s[(s.length - 1) >> 1] + s[s.length >> 1]) / 2;
};
const r1 = v => (v == null ? null : Math.round(v * 10) / 10);

// candles : [[jour (n° de jour UTC), ouverture, haut, bas, clôture], ...] triées. La dernière peut être en cours.
export function rangeStats(candles, { historyDays = 1500 } = {}) {
  if (!candles || candles.length < 800) return null;
  const days = candles.map(c => c[0]);
  const closes = candles.map(c => c[4]);
  const vols = volMix(closes);
  const ranks = pastRanks(vols);
  const last = closes.length - 1;
  const vol = vols[last];

  // Est-ce que ça marche ? Pour chaque jour passé, la fourchette de ce jour-là contenait-elle le prix h jours plus tard ?
  const first = vols.findIndex(v => v != null);
  const hit = {};
  for (const h of HORIZONS) {
    const ok = [];
    for (let i = first; i + h <= last; i++) ok.push(Math.abs(Math.log(closes[i + h] / closes[i])) <= vols[i] * Math.sqrt(h / 365));
    const half = Math.floor(ok.length / 2);
    const pct = a => r1(a.filter(Boolean).length / a.length * 100);
    hit[h] = { all: pct(ok), h1: pct(ok.slice(0, half)), h2: pct(ok.slice(half)), n: ok.length, from: days[first], mid: days[first + half] };
  }

  // Par zone d'agitation : taille typique du mouvement ensuite, part des fois où il a fini dans la fourchette, part en hausse.
  const zones = {};
  for (const id of [...ZONE_IDS, 'all']) zones[id] = { days: 0, episodes: 0, m7: [], m30: [], in7: 0, in30: 0, up30: 0, n30: 0, prev: -99 };
  for (let i = 0; i + 7 <= last; i++) {
    const z = zoneOfRank(ranks[i]);
    if (!z) continue;
    for (const id of [z, 'all']) {
      const s = zones[id];
      s.days++;
      if (i - s.prev > 1) s.episodes++;
      s.prev = i;
      s.m7.push(Math.abs(closes[i + 7] / closes[i] - 1) * 100);
      if (Math.abs(Math.log(closes[i + 7] / closes[i])) <= vols[i] * Math.sqrt(7 / 365)) s.in7++;
      if (i + 30 <= last) {
        const ch = closes[i + 30] / closes[i];
        s.m30.push(Math.abs(ch - 1) * 100);
        s.n30++;
        if (ch > 1) s.up30++;
        if (Math.abs(Math.log(ch)) <= vols[i] * Math.sqrt(30 / 365)) s.in30++;
      }
    }
  }
  const zoneOut = Object.fromEntries(Object.entries(zones).map(([id, s]) => [id, {
    days: s.days, episodes: s.episodes, move7: r1(median(s.m7)), move30: r1(median(s.m30)),
    inside7: s.m7.length ? r1(s.in7 / s.m7.length * 100) : null,
    inside30: s.n30 ? r1(s.in30 / s.n30 * 100) : null, up30: s.n30 ? r1(s.up30 / s.n30 * 100) : null,
  }]));

  const ranges = Object.fromEntries(HORIZONS.map(h => {
    const b = band(vol, h);
    return [h, { down: r1(b.down), up: r1(b.up), lo: closes[last] * (1 - b.down / 100), hi: closes[last] * (1 + b.up / 100) }];
  }));
  return {
    day: days[last], price: closes[last], vol: r1(vol * 100), rank: r1(ranks[last]), zone: zoneOfRank(ranks[last]),
    ranges, hit, zones: zoneOut, since: days[first],
    history: days.map((d, i) => [d, vols[i] == null ? null : r1(vols[i] * 100)]).filter(p => p[1] != null).slice(-historyDays),
  };
}

export const dayToMs = d => d * DAY;

// Fourchette recalée sur un prix plus récent (prix en direct d'OKX dans la page) : mêmes écarts en %, nouvelles bornes.
// L'agitation bouge très peu en une heure ; le prix, lui, peut avoir bougé depuis le dernier passage du script.
export function shiftRanges(ranges, filePrice, price) {
  if (!ranges || !(price > 0) || !(filePrice > 0)) return ranges;
  const k = price / filePrice;
  return Object.fromEntries(Object.entries(ranges).map(([h, r]) => [h, { ...r, lo: r.lo * k, hi: r.hi * k }]));
}

// Écart du prix en direct par rapport au prix du fichier, en %.
export const priceGap = (filePrice, livePrice) => (filePrice > 0 && livePrice > 0 ? (livePrice / filePrice - 1) * 100 : null);
