// Calculs du graphique en bougies de l'onglet Marché (sans DOM, testés dans tests/mkchart.test.mjs).
// Les bougies viennent d'OKX, lues en direct par le navigateur (gratuit, sans clé). Le fichier du site
// (data/paire/<SYM>.json) ne sert que de secours quand OKX ne répond pas.

export const HOUR = 3_600_000;
export const DAY = 24 * HOUR;

// Unités de temps : barre OKX, durée d'une bougie, historique chargé et zone affichée au départ.
export const TFS = [
  { key: 'h1', label: '1 h', bar: '1H', oi: '1H', ms: HOUR, load: 37 * DAY, view: 6 * DAY, time: true },
  { key: 'h4', label: '4 h', bar: '4H', oi: '4H', ms: 4 * HOUR, load: 200 * DAY, view: 40 * DAY, time: true },
  { key: 'd1', label: 'Jour', bar: '1Dutc', oi: '1D', ms: DAY, load: 1200 * DAY, view: 240 * DAY, time: false },
  { key: 'w1', label: 'Semaine', bar: '1Wutc', oi: '1D', ms: 7 * DAY, load: 2100 * DAY, view: 1100 * DAY, time: false },
];
export const tfOf = key => TFS.find(t => t.key === key) || TFS[2];

export const PER_PAGE = 300;

// Lignes OKX [ts, o, h, l, c, vol, volCcy, volQuote, confirm] -> bougies { t, o, h, l, c, v (en dollars), closed }.
export function parseOkx(rows) {
  if (!Array.isArray(rows)) return [];
  return rows
    .map(r => ({ t: +r[0], o: +r[1], h: +r[2], l: +r[3], c: +r[4], v: +(r[7] ?? r[6] ?? 0) || 0, closed: r[8] !== '0' }))
    .filter(b => [b.t, b.o, b.h, b.l, b.c].every(Number.isFinite) && b.h >= b.l);
}

// Curseurs « after » pour charger l'historique en parallèle : chaque page donne 300 bougies plus anciennes
// que son curseur. La première page (curseur null) est celle du moment, bougie en cours comprise.
export function pageCursors(now, tf) {
  const pages = Math.max(1, Math.ceil(tf.load / (tf.ms * PER_PAGE)));
  const out = [null];
  // La page du moment couvre déjà 300 bougies : les suivantes partent de là, avec une bougie de recouvrement.
  for (let k = 1; k < pages; k++) out.push(now - k * PER_PAGE * tf.ms + tf.ms);
  return out;
}

// Assemble des pages (dans n'importe quel ordre) : sans doublon, de la plus ancienne à la plus récente.
// Seule la toute dernière bougie peut être « en cours ».
export function mergePages(pages) {
  const byT = new Map();
  for (const page of pages) for (const b of page || []) {
    const old = byT.get(b.t);
    // Une même bougie vue fermée d'un côté et ouverte de l'autre : la version fermée gagne.
    if (!old || (b.closed && !old.closed)) byT.set(b.t, b);
  }
  const bars = [...byT.values()].sort((a, b) => a.t - b.t);
  bars.forEach((b, i) => { if (i < bars.length - 1) b.closed = true; });
  return bars;
}

// Bougie du moment (2 dernières lignes d'OKX) posée sur l'historique : met à jour la dernière, ou en ajoute une.
// Renvoie 'same' (dernière bougie mise à jour), 'new' (nouvelle bougie) ou null (rien d'utilisable).
export function applyTick(bars, fresh) {
  if (!bars.length || !fresh.length) return null;
  let what = null;
  for (const b of [...fresh].sort((x, y) => x.t - y.t)) {
    const last = bars.at(-1);
    if (b.t === last.t) { bars[bars.length - 1] = b; what ??= 'same'; }
    else if (b.t > last.t) { last.closed = true; bars.push(b); what = 'new'; }
  }
  return what;
}

// Moyenne mobile simple sur n bougies (clôtures), alignée sur les bougies : null tant qu'il n'y a pas n bougies.
export function smaBars(bars, n) {
  const out = new Array(bars.length).fill(null);
  let sum = 0;
  for (let i = 0; i < bars.length; i++) {
    sum += bars[i].c;
    if (i >= n) sum -= bars[i - n].c;
    if (i >= n - 1) out[i] = sum / n;
  }
  return out;
}

// Semaines (lundi 00:00 UTC) à partir de jours : secours quand on n'a que le fichier du site.
export function toWeeks(days) {
  const out = [];
  for (const d of days) {
    const wd = (new Date(d.t).getUTCDay() + 6) % 7;
    const t = d.t - wd * DAY;
    const w = out.at(-1);
    if (w && w.t === t) { w.h = Math.max(w.h, d.h); w.l = Math.min(w.l, d.l); w.c = d.c; w.v += d.v; w.closed = d.closed && wd === 6; }
    else out.push({ t, o: d.o, h: d.h, l: d.l, c: d.c, v: d.v, closed: d.closed && wd === 6 });
  }
  out.forEach((w, i) => { if (i < out.length - 1) w.closed = true; });
  return out;
}

// Fichier du site data/paire/<SYM>.json (lignes [t, o, h, l, c, v, fermée]) -> bougies.
export function fromSiteFile(raw, key) {
  const rows = key === 'h4' ? raw?.h4 : raw?.d1;
  if (!Array.isArray(rows)) return [];
  const bars = rows.map(r => ({ t: r[0], o: r[1], h: r[2], l: r[3], c: r[4], v: r[5] || 0, closed: r[6] !== 0 }));
  return key === 'w1' ? toWeeks(bars) : key === 'h1' ? [] : bars;
}

// Historique du funding OKX -> [t, % par 8 h], du plus ancien au plus récent.
export function parseFunding(rows) {
  if (!Array.isArray(rows)) return [];
  const m = new Map();
  for (const r of rows) {
    const t = +r.fundingTime, v = Number(r.realizedRate || r.fundingRate) * 100;
    if (Number.isFinite(t) && Number.isFinite(v)) m.set(t, v);
  }
  return [...m].sort((a, b) => a[0] - b[0]);
}

// Historique de l'open interest OKX [ts, oi, oiCcy, oiUsd] -> [t, dollars].
export function parseOi(rows) {
  if (!Array.isArray(rows)) return [];
  const m = new Map();
  for (const r of rows) {
    const t = +r[0], v = +r[3];
    if (Number.isFinite(t) && Number.isFinite(v) && v > 0) m.set(t, v);
  }
  return [...m].sort((a, b) => a[0] - b[0]);
}

// Points journaliers de data/marche.json ([numéro du jour, valeur]) -> [t en ms, valeur].
export const fromDays = pts => (pts || []).filter(p => p[1] != null).map(p => [p[0] * DAY, p[1]]);

// Funding toutes les 8 h ramené à l'unité affichée : moyenne par bougie (1 h et 4 h gardent les points de 8 h).
export function bucket(points, ms) {
  if (ms < 8 * HOUR) return points;
  const m = new Map();
  for (const [t, v] of points) {
    const k = ms === 7 * DAY ? t - ((new Date(t).getUTCDay() + 6) % 7) * DAY - (t % DAY) : t - (t % ms);
    const a = m.get(k) || [0, 0];
    m.set(k, [a[0] + v, a[1] + 1]);
  }
  return [...m].sort((a, b) => a[0] - b[0]).map(([t, [s, n]]) => [t, s / n]);
}

// Niveaux (open interest, Fear & Greed, stablecoins) en bougies d'une semaine : la dernière valeur de chaque semaine,
// posée sur le lundi, pour tomber pile sur les bougies (sinon l'axe du temps se remplit de jours vides).
export function lastPer(points, ms) {
  if (ms !== 7 * DAY) return points;
  const m = new Map();
  for (const [t, v] of points) m.set(t - ((new Date(t).getUTCDay() + 6) % 7) * DAY - (t % DAY), v);
  return [...m].sort((a, b) => a[0] - b[0]);
}

// Entrées nettes de stablecoins par semaine (lundi -> dimanche, UTC), à partir du total en circulation chaque jour :
// total à la fin de la semaine moins total à la fin de la semaine d'avant. La semaine en cours compte depuis lundi.
export function weeklyFlows(points) {
  const ends = lastPer(points, 7 * DAY);
  const out = [];
  for (let i = 1; i < ends.length; i++) out.push([ends[i][0], ends[i][1] - ends[i - 1][1]]);
  return out;
}

// Bougies du total de stablecoins en circulation : une par semaine en vue Semaine, une par jour sinon (la source
// ne donne qu'un chiffre par jour). Ouverture = total à la fin de la bougie d'avant, donc une bougie verte = de l'argent
// est entré, rouge = il est sorti, et la taille du corps = le montant.
export function supplyCandles(points, weekly) {
  const groups = new Map();
  for (const [t, v] of points) {
    const k = weekly ? t - ((new Date(t).getUTCDay() + 6) % 7) * DAY - (t % DAY) : t - (t % DAY);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(v);
  }
  const out = [];
  let prev = null;
  for (const [t, vs] of [...groups].sort((a, b) => a[0] - b[0])) {
    const c = vs.at(-1);
    if (prev != null) out.push({ t, o: prev, h: Math.max(prev, ...vs), l: Math.min(prev, ...vs), c });
    prev = c;
  }
  return out;
}

// Dernière valeur connue à l'instant t (pour la ligne de lecture), ou null si la série commence après.
export function valueAt(points, t) {
  let lo = 0, hi = points.length - 1, best = null;
  while (lo <= hi) {
    const m = (lo + hi) >> 1;
    if (points[m][0] <= t) { best = points[m][1]; lo = m + 1; } else hi = m - 1;
  }
  return best;
}

// Ancienneté du dernier prix, en mots simples.
export function ageText(ms) {
  if (ms < 60_000) return `il y a ${Math.max(1, Math.round(ms / 1000))} s`;
  if (ms < HOUR) return `il y a ${Math.round(ms / 60_000)} min`;
  return `il y a ${Math.round(ms / HOUR)} h`;
}
