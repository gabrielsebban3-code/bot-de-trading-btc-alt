// Outils, « Chances du trade » (ex « Objectif avant le stop ? ») : la chance que le prix touche l'objectif avant le stop.
// Mesuré sur l'historique, pas sur une formule : pour chaque jour passé, on place un objectif et un stop à des
// distances exprimées en « jours d'agitation » (1 = le mouvement typique d'une journée à ce moment-là, voir
// js/fourchette-lib.js), puis on regarde avec les plus hauts et plus bas quotidiens lequel est touché en premier.
// Les deux touchés le même jour : compté comme stop (on ne sait pas lequel est venu d'abord, on reste prudent).
// Testé le 2026-12-07 sur le BTC depuis 2013 : la formule théorique sous-estime les objectifs lointains (la réalité
// en touche plus) ; la tendance (prix au-dessus de sa moyenne 200 jours) n'a aidé que sur la première moitié.
import { volMix } from './fourchette-lib.js';

export const GRID = [0.5, 1, 1.5, 2, 3, 4, 5, 6, 8, 10, 12, 15, 20, 30, 50, 100];
export const HZ = [3, 7, 14, 30];
const r1 = v => Math.round(v * 10) / 10;

// candles : [[jour, ouverture, haut, bas, clôture], ...]. Renvoie { since, 7: { rows, n, test }, 30: {...} }.
// Tableau à plat rows : index = ia * GRID.length + ib (ia : objectif, ib : stop), [objectif d'abord, stop d'abord] en %.
export function hitTable(candles) {
  if (!candles || candles.length < 800) return null;
  const H = candles.map(c => c[2]), L = candles.map(c => c[3]), C = candles.map(c => c[4]);
  const V = volMix(C);
  const first = V.findIndex(v => v != null);
  const G = GRID.length;
  const out = { since: candles[first][0] };
  for (const hz of HZ) {
    const end = C.length - hz;
    const mid = Math.floor((first + end) / 2);
    const acc = {};
    for (const side of ['long', 'short']) acc[side] = [0, 1].map(() => ({ t: new Float64Array(G * G), s: new Float64Array(G * G), n: 0 }));
    const up = new Float64Array(hz + 1), dn = new Float64Array(hz + 1);
    for (let i = first; i < end; i++) {
      const sd = V[i] / Math.sqrt(365);
      // Plus haut et plus bas atteints jour après jour, en jours d'agitation depuis la clôture d'entrée.
      for (let k = 1; k <= hz; k++) {
        up[k] = Math.log(H[i + k] / C[i]) / sd;
        dn[k] = -Math.log(L[i + k] / C[i]) / sd;
      }
      const half = i < mid ? 0 : 1;
      for (const side of ['long', 'short']) {
        const a = acc[side][half];
        a.n++;
        // Achat : objectif en haut, stop en bas. Vente : l'inverse.
        const toT = side === 'long' ? up : dn, toS = side === 'long' ? dn : up;
        for (let ia = 0; ia < G; ia++) {
          for (let ib = 0; ib < G; ib++) {
            for (let k = 1; k <= hz; k++) {
              const hs = toS[k] >= GRID[ib];
              if (hs) { a.s[ia * G + ib]++; break; }
              if (toT[k] >= GRID[ia]) { a.t[ia * G + ib]++; break; }
            }
          }
        }
      }
    }
    // Achat et vente mis en commun (moyenne des deux) : sans ça, la forte hausse passée du prix rendrait les achats
    // trop optimistes (vérifié : appris sur 2012-2019, les achats à 30 jours annonçaient 24 % pour 18,5 % en 2020-2026).
    // Test : le tableau de la 1re moitié de l'historique comparé à ce qui est arrivé dans la 2de, sur des trades
    // réalistes (stop de 0,5 à 4 journées d'agitation, objectif de 1 à 6 fois le stop).
    const n1 = acc.long[0].n, n2 = acc.long[1].n, n = n1 + n2;
    const both = (h, k, j) => (acc.long[h][k][j] + acc.short[h][k][j]) / 2;
    const rows = Array.from({ length: G * G }, (_, j) => [r1((both(0, 't', j) + both(1, 't', j)) / n * 100), r1((both(0, 's', j) + both(1, 's', j)) / n * 100)]);
    let said = 0, real = 0, cells = 0;
    for (let ia = 0; ia < G; ia++) for (let ib = 0; ib < G; ib++) {
      if (GRID[ib] > 4 || GRID[ia] < GRID[ib] || GRID[ia] > 6 * GRID[ib]) continue;
      const j = ia * G + ib;
      said += both(0, 't', j) / n1 * 100;
      real += both(1, 't', j) / n2 * 100;
      cells++;
    }
    out[hz] = { rows, n, test: { said: r1(said / cells), real: r1(real / cells), from: candles[first][0], mid: candles[mid][0] } };
  }
  return out;
}

// Interpolation dans le tableau. a, b : distances de l'objectif et du stop en jours d'agitation.
export function hitChance(table, hz, a, b) {
  const rows = table?.[hz]?.rows;
  if (!rows || !(a > 0) || !(b > 0)) return null;
  const G = GRID.length;
  const pos = x => {
    if (x <= GRID[0]) return [0, 0, 0];
    if (x >= GRID[G - 1]) return [G - 1, G - 1, 0];
    let k = 0;
    while (GRID[k + 1] < x) k++;
    return [k, k + 1, (x - GRID[k]) / (GRID[k + 1] - GRID[k])];
  };
  const [a0, a1, fa] = pos(a), [b0, b1, fb] = pos(b);
  const at = (ia, ib, k) => rows[ia * G + ib][k];
  const lerp = k => (1 - fa) * ((1 - fb) * at(a0, b0, k) + fb * at(a0, b1, k)) + fa * ((1 - fb) * at(a1, b0, k) + fb * at(a1, b1, k));
  const t = lerp(0), s = lerp(1);
  return { target: t, stop: s, none: Math.max(0, 100 - t - s), outside: a > GRID[G - 1] || b > GRID[G - 1] || a < GRID[0] || b < GRID[0] };
}

// Résultat moyen pour 100 $ risqués : gain si l'objectif est touché, perte si c'est le stop, zéro sinon, moins les frais
// (pt, ps : chances en % ; tg, st : distances de l'objectif et du stop en % du prix d'entrée ; fee : % par passage).
export function per100(pt, ps, tg, st, fee = 0) {
  return 100 * (pt / 100 * tg - ps / 100 * st - 2 * fee) / st;
}

export const REAL = 35; // chance de l'objectif à partir de laquelle on parle d'un trade « réalisable » (un peu plus d'1 sur 3)

// Pistes pour rendre un trade plus réalisable, toutes chiffrées avec le même tableau.
// c : { chance(a, b, hz) → { target, stop, none, outside }, side, entry, dA, dB, sd, hz, fee }
// a, b : distances de l'objectif et du stop en journées d'agitation ; sd : mouvement typique d'une journée (fraction).
// Renvoie { now, ideas, bestRes } : now = le trade tel quel, ideas = pistes { id, entry, stop, target, a, b, hz, tg, st, p, res, ... },
// bestRes = meilleur résultat moyen trouvé tous réglages confondus (stop de 1 à 4 journées).
export function suggest(c) {
  const dir = c.side === 'long' ? 1 : -1;
  const at = (from, d) => from * Math.exp(d * c.sd);
  const pctAbs = (d, s) => Math.abs(Math.exp(s * d * c.sd) - 1) * 100;
  const build = (id, entry, a, b, hz, extra = {}) => {
    const p = c.chance(a, b, hz);
    if (!p) return null;
    const tg = pctAbs(a, dir), st = pctAbs(b, -dir);
    return { id, entry, target: at(entry, dir * a), stop: at(entry, -dir * b), a, b, hz, tg, st, p, res: per100(p.target, p.stop, tg, st, c.fee), ...extra };
  };
  const now = build('now', c.entry, c.dA, c.dB, c.hz);
  const out = [];
  const step = 0.05;
  // 1. Objectif plus proche, même stop : l'objectif le plus loin qui reste touché au moins REAL % des fois.
  if (now.p.target < REAL) {
    let best = null;
    for (let a = step; a < c.dA - 1e-9; a += step) {
      const x = c.chance(a, c.dB, c.hz);
      if (x && !x.outside && x.target >= REAL) best = a;
    }
    if (best != null && best >= 0.3) out.push(build('closer', c.entry, best, c.dB, c.hz));
  }
  // 2. Stop plus loin (position plus petite pour risquer la même somme), même objectif.
  if (c.dB < 1 || now.p.target < REAL) {
    let b2 = null;
    for (let b = Math.max(1, c.dB + step); b <= 4 + 1e-9; b += step) {
      const x = c.chance(c.dA, b, c.hz);
      if (x && !x.outside && x.target >= REAL) { b2 = b; break; }
    }
    if (b2 == null && c.dB < 1) b2 = 1.5; // au moins sortir le stop du bruit d'une journée
    if (b2 != null && b2 > c.dB * 1.1) {
      const s = build('wider', c.entry, c.dA, b2, c.hz);
      if (s) out.push({ ...s, size: now.st / s.st });
    }
  }
  // 3. Plus de temps : la durée suivante (3 → 7 → 14 → 30 jours).
  const longer = HZ.find(h => h > c.hz);
  if (longer) {
    const s = build('time', c.entry, c.dA, c.dB, longer);
    if (s && s.p.target >= now.p.target + 5) out.push(s);
  }
  // 4. Attendre un meilleur prix (ordre limite plus près du stop), même stop et même objectif. Seulement si le stop
  // reste au moins à une journée d'agitation du nouveau prix, sinon il retombe dans le bruit.
  if (c.dB >= 2) {
    const b2 = Math.max(1, c.dB / 2), pull = c.dB - b2;
    const s = build('wait', at(c.entry, -dir * pull), c.dA + pull, b2, c.hz);
    // Chance que le prix revienne à ce niveau dans le délai : un « objectif » dans l'autre sens, sans stop (100 journées).
    const fill = c.chance(pull, 100, c.hz);
    if (s && fill && s.res > now.res + 5) out.push({ ...s, fill: fill.target, pull: pctAbs(pull, -dir) });
  }
  // 5. Le meilleur réglage de stop et d'objectif pour ce marché et ce délai (stop entre 1 et 4 journées d'agitation, hors bruit).
  let shape = null;
  for (let b = 1; b <= 4 + 1e-9; b += 0.25) {
    for (let a = 0.5; a <= 10 + 1e-9; a += 0.25) {
      const x = c.chance(a, b, c.hz);
      if (!x || x.outside || x.target < 25) continue;
      const res = per100(x.target, x.stop, pctAbs(a, dir), pctAbs(b, -dir), c.fee);
      if (!shape || res > shape.res) shape = { a, b, res };
    }
  }
  if (shape && shape.res > now.res + 5 && (Math.abs(shape.a - c.dA) > 0.3 || Math.abs(shape.b - c.dB) > 0.3)) {
    const s = build('shape', c.entry, shape.a, shape.b, c.hz);
    if (s) out.push({ ...s, size: now.st / s.st });
  }
  return { now, ideas: out, bestRes: shape?.res ?? null };
}

// Trades des Setups. Leur agitation vient de l'ATR quotidien noté au signal (moyenne des plus hauts − plus bas) :
// mouvement typique d'une journée ≈ ATR / 1,3. Testé le 2026-12-09 avec 1,0, 1,3 et 1,6 : le résultat change peu.
export const ATR_K = 1.3;
export const setupTarget = t => t.tp?.[0] ?? t.tp1;
export function setupDist(t) {
  const tp = setupTarget(t);
  if (!(t?.entry > 0 && t.sl > 0 && tp > 0 && t.atr > 0)) return null;
  const sd = t.atr / ATR_K / t.entry;
  return { sd, a: Math.abs(Math.log(tp / t.entry)) / sd, b: Math.abs(Math.log(t.sl / t.entry)) / sd };
}

// Les setups terminés font-ils mieux que le hasard ? chanceFor(t, a, b) : chance annoncée par l'outil (en %) pour ce trade.
// Renvoie { n, said, real } : chance moyenne annoncée et part réelle des trades qui ont touché leur objectif, en %.
export function setupEdge(trades, chanceFor) {
  let said = 0, real = 0, n = 0;
  const seen = new Set();
  for (const t of trades || []) {
    if (!t || seen.has(t.id) || !t.outcome || t.outcome === 'open') continue;
    seen.add(t.id);
    const d = setupDist(t);
    const p = d && chanceFor(t, d.a, d.b);
    if (p == null) continue;
    said += p; real += t.tpHit ? 100 : 0; n++;
  }
  return n ? { n, said: said / n, real: real / n } : null;
}
