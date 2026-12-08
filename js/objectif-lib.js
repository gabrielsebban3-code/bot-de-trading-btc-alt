// Outils, « Objectif avant le stop ? » : la chance que le prix touche l'objectif avant le stop.
// Mesuré sur l'historique, pas sur une formule : pour chaque jour passé, on place un objectif et un stop à des
// distances exprimées en « jours d'agitation » (1 = le mouvement typique d'une journée à ce moment-là, voir
// js/fourchette-lib.js), puis on regarde avec les plus hauts et plus bas quotidiens lequel est touché en premier.
// Les deux touchés le même jour : compté comme stop (on ne sait pas lequel est venu d'abord, on reste prudent).
// Testé le 2026-12-07 sur le BTC depuis 2013 : la formule théorique sous-estime les objectifs lointains (la réalité
// en touche plus) ; la tendance (prix au-dessus de sa moyenne 200 jours) n'a aidé que sur la première moitié.
import { volMix } from './fourchette-lib.js';

export const GRID = [0.5, 1, 1.5, 2, 3, 4, 5, 6, 8, 10, 12, 15];
export const HZ = [7, 30];
const r1 = v => Math.round(v * 10) / 10;

// candles : [[jour, ouverture, haut, bas, clôture], ...]. Renvoie { hz: { long: [[t, s]...], short: ... }, n, gap }.
// Tableaux à plat : index = ia * GRID.length + ib (ia : objectif, ib : stop), valeurs en % des jours.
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
    out[hz] = {};
    let gap = 0, cells = 0;
    for (const side of ['long', 'short']) {
      const [h1, h2] = acc[side];
      const n = h1.n + h2.n;
      out[hz][side] = Array.from({ length: G * G }, (_, j) => [r1((h1.t[j] + h2.t[j]) / n * 100), r1((h1.s[j] + h2.s[j]) / n * 100)]);
      for (let j = 0; j < G * G; j++) {
        gap += Math.abs(h1.t[j] / h1.n - h2.t[j] / h2.n) * 100;
        cells++;
      }
      out[hz].n = n;
    }
    out[hz].gap = r1(gap / cells); // écart moyen (en points de %) entre les deux moitiés de l'historique
  }
  return out;
}

// Interpolation dans le tableau. a, b : distances de l'objectif et du stop en jours d'agitation.
export function hitChance(table, hz, side, a, b) {
  const rows = table?.[hz]?.[side];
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
