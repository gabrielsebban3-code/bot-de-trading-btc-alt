// Contrôles gratuits de la qualité des chiffres en ligne (lancés par scripts/check-fresh.mjs toutes les 10 min) :
// 1. le prix BTC / ETH / SOL affiché (data/marche.json) concorde avec Coinbase au moment de la mise à jour ;
// 2. l'actu visible ne montre pas deux fois la même histoire.
// Une seule alerte par problème : l'état retient ce qui a déjà été signalé.

export const PRICE_TOL = 0.01; // 1 % : au-delà, le prix affiché ne concorde pas avec Coinbase
export const PRICE_SYMS = ['BTC', 'ETH', 'SOL'];
const DUP_WINDOW = 48 * 3600_000;
const DUP_MIN = 0.6; // part de mots communs à partir de laquelle deux titres racontent la même chose

// Écart entre le prix affiché et la fourchette Coinbase (plus bas / plus haut autour de l'heure de mise à jour).
// 0 si le prix est dans la fourchette. range = { low, high } ou null si Coinbase n'a pas répondu.
export function priceGap(price, range) {
  if (!(price > 0) || !range || !(range.low > 0) || !(range.high >= range.low)) return null;
  if (price < range.low) return (range.low - price) / range.low;
  if (price > range.high) return (price - range.high) / range.high;
  return 0;
}

// Plus bas et plus haut des bougies Coinbase [time, low, high, open, close, volume].
export function candleRange(candles) {
  if (!Array.isArray(candles) || !candles.length) return null;
  return { low: Math.min(...candles.map(c => c[1])), high: Math.max(...candles.map(c => c[2])) };
}

// Problèmes de prix : [{ id, sym, price, low, high, gap }] ; unchecked = symboles que Coinbase n'a pas confirmés.
export function priceIssues(marche, ranges, tol = PRICE_TOL) {
  const issues = [];
  const unchecked = [];
  for (const sym of PRICE_SYMS) {
    const price = marche?.top?.find(c => c.symbol === sym)?.price;
    const gap = priceGap(price, ranges[sym]);
    if (gap == null) unchecked.push(sym);
    else if (gap > tol) issues.push({ id: `prix-${sym}`, sym, price, ...ranges[sym], gap });
  }
  return { issues, unchecked };
}

const STOP = new Set('the a an of to in on for and or is are as at by with from de la le les des du un une et en au aux pour sur par est que qui dans fr'.split(' '));
export function words(title) {
  return new Set(String(title || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9$%.,]+/g, ' ').split(' ').map(w => w.replace(/^[.,]+|[.,]+$/g, ''))
    .filter(w => w.length > 1 && !STOP.has(w)));
}

export function numbers(title) {
  return new Set((String(title || '').match(/\d[\d\s.,]*/g) || []).map(n => n.replace(/[\s.,]+$/, '').replace(/\s/g, '')).filter(n => /\d{2,}|\d[.,]\d/.test(n)));
}

export function similarity(a, b) {
  const A = words(a);
  const B = words(b);
  if (!A.size || !B.size) return 0;
  let common = 0;
  for (const w of A) if (B.has(w)) common++;
  return common / Math.min(A.size, B.size);
}

// Doublons dans l'actu visible (importance moyenne ou critique, 48 dernières heures) :
// [{ id, a, b, score }], un par paire, triés du plus proche au moins proche.
export function duplicateNews(items, now = Date.now()) {
  const shown = (items || []).filter(i => ['medium', 'critical'].includes(i.importance) && now - i.time < DUP_WINDOW);
  const out = [];
  for (let i = 0; i < shown.length; i++) {
    for (let j = i + 1; j < shown.length; j++) {
      const a = shown[i];
      const b = shown[j];
      const ta = a.titleEn || a.title;
      const tb = b.titleEn || b.title;
      // Titres sur un même modèle (« X BTC envoyés de Binance… ») mais montants différents : deux faits distincts.
      const na = numbers(ta);
      const nb = numbers(tb);
      if (na.size && nb.size && ![...na].some(n => nb.has(n))) continue;
      const score = similarity(ta, tb);
      if (score >= DUP_MIN) out.push({ id: `actu-${[a.id, b.id].sort().join('-')}`, a: a.title, b: b.title, score });
    }
  }
  return out.sort((x, y) => y.score - x.score);
}

// prev = { id: iso } déjà signalés. Rend { state, fresh } : fresh = problèmes jamais signalés.
// Un problème qui disparaît sort de l'état : s'il revient plus tard, il sera de nouveau signalé.
export function decideQuality(prev, issues, now = Date.now()) {
  const state = {};
  const fresh = [];
  for (const it of issues) {
    state[it.id] = prev?.[it.id] ?? new Date(now).toISOString();
    if (!prev?.[it.id]) fresh.push(it);
  }
  return { state, fresh };
}

const pct = x => `${(x * 100).toFixed(1).replace('.', ',')} %`;
const usd = x => `${Math.round(x).toLocaleString('fr-FR')} $`;

export function qualityLines(issues) {
  return issues.map(it => (it.sym
    ? `Prix ${it.sym} affiché ${usd(it.price)}, Coinbase entre ${usd(it.low)} et ${usd(it.high)} au même moment (écart ${pct(it.gap)}).`
    : `Actu en double : « ${it.a} » et « ${it.b} ».`));
}

export function qualityEmbed(fresh, site = '') {
  return {
    title: 'Dinexo : un chiffre ou une actu à vérifier',
    description: `${qualityLines(fresh).map(l => `• ${l}`).join('\n')}\n\nRien n'est corrigé tout seul : c'est un signal pour aller voir.`,
    url: site || undefined,
    color: 0xf08a24,
  };
}
