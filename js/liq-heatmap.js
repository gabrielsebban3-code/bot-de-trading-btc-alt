// Carte des liquidations dans le temps (outil « Liquidations » de l'onglet Outils) : une colonne par photo (une par heure),
// une case par tranche de prix. Plus la case est foncée, plus il y a d'argent à liquider à ce prix à ce moment-là.
// Rouge sous le prix : des longs. Vert au-dessus : des shorts. La ligne : le prix.
// Même lecture que les autres graphiques du site (js/chart.js) : valeurs dans une ligne au-dessus, jamais sur le dessin,
// croix qui suit le curseur avec la valeur sur l'axe de droite et l'heure sur l'axe du bas ; au doigt, elle reste.

import { cellPrice } from './liquidations-lib.js';

const NS = 'http://www.w3.org/2000/svg';
const el = (tag, attrs = {}, text) => {
  const n = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  if (text != null) n.textContent = text;
  return n;
};
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// snaps : [[photo, prix, pas en %, montants en k$]] triées ; slot : minutes entre deux photos ;
// zoom : % de prix montrés autour des prix de la période ; fmtPrice, fmtUsd, fmtTime : textes.
export function drawHeat(box, snaps, { slot = 60, zoom = 10, fmtPrice, fmtUsd, fmtTime, title }) {
  const W = box.clientWidth;
  if (!W || !snaps.length) return;
  const L = 8, R = 72, TOP = 22, AX = 22, H = 280;
  const t0 = snaps[0][0], t1 = snaps.at(-1)[0] + 1;
  const prices = snaps.map(s => s[1]);
  const lo = Math.min(...prices) * (1 - zoom / 100), hi = Math.max(...prices) * (1 + zoom / 100);
  const x = t => L + ((t - t0) / (t1 - t0 || 1)) * (W - L - R);
  const y = p => TOP + ((hi - p) / (hi - lo)) * (H - TOP - AX);
  const inv = py => hi - ((py - TOP) / (H - TOP - AX)) * (hi - lo);
  // Échelle des couleurs : racine carrée du montant, rapportée à une grosse case de la période (99e centile),
  // pour qu'une seule case énorme n'éteigne pas toutes les autres.
  const all = snaps.flatMap(s => s[3]).filter(v => v > 0).sort((a, b) => a - b);
  const top = all.length ? all[Math.min(all.length - 1, Math.floor(all.length * 0.99))] : 1;
  const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, width: W, height: H, role: 'img', 'aria-label': title });
  svg.append(el('text', { x: L, y: 11, class: 'pt' }, title));
  // Graduations du prix.
  const step = niceStep((hi - lo) / 5);
  for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) {
    svg.append(el('line', { x1: L, x2: W - R, y1: y(v), y2: y(v), class: 'grid' }));
    svg.append(el('text', { x: W - R + 6, y: y(v) + 4, class: 'tick' }, fmtPrice(v)));
  }
  // Cases : une photo vaut jusqu'à la suivante (au plus 2 créneaux, sinon un trou montre qu'il manque une photo).
  const g = el('g');
  snaps.forEach((s, j) => {
    const next = snaps[j + 1]?.[0] ?? s[0] + 1;
    const xa = x(s[0]), xb = x(Math.min(next, s[0] + 2));
    s[3].forEach((v, i) => {
      if (!(v > 0)) return;
      const p = cellPrice(s, i);
      const half = (s[1] * s[2]) / 200;
      if (p + half < lo || p - half > hi) return;
      const ya = y(p + half), yb = y(p - half);
      g.append(el('rect', { x: xa.toFixed(1), y: ya.toFixed(1), width: Math.max(1, xb - xa + 0.3).toFixed(1), height: Math.max(1, yb - ya + 0.3).toFixed(1),
        class: p < s[1] ? 'hm-long' : 'hm-short', 'fill-opacity': clamp(Math.sqrt(v / top), 0.06, 1).toFixed(2) }));
    });
  });
  svg.append(g);
  // Le prix de chaque photo.
  const d = snaps.map((s, j) => `${j ? 'L' : 'M'}${x(s[0] + 0.5).toFixed(1)},${y(s[1]).toFixed(1)}`).join('');
  svg.append(el('path', { d, class: 'ln c-price hm-price' }));
  // Axe du temps : environ une graduation tous les 90 px, calée sur des heures rondes.
  const per = 60 / slot; // photos par heure
  const room = Math.max(2, Math.floor((W - L - R) / 90));
  const hours = (t1 - t0) / per;
  const every = [1, 2, 3, 6, 12, 24, 48].find(h => hours / h <= room) || 72;
  for (let t = Math.ceil(t0 / (every * per)) * every * per; t < t1; t += every * per) {
    const tx = x(t);
    svg.append(el('text', { x: tx, y: H - 6, class: `tick ${tx < L + 24 ? '' : tx > W - R - 24 ? 'end' : 'mid'}` }, fmtTime(t, every >= 24)));
  }

  // Croix du survol.
  const cross = el('g', { visibility: 'hidden' });
  const vline = el('line', { y1: TOP, y2: H - AX, class: 'cross' });
  const hline = el('line', { x1: L, x2: W - R, class: 'cross' });
  const cell = el('rect', { class: 'hm-cell' });
  const yRect = el('rect', { height: 17, rx: 4, class: 'pill' });
  const yText = el('text', { class: 'pill-t' });
  const xRect = el('rect', { y: H - AX + 2, height: 17, rx: 4, class: 'pill' });
  const xText = el('text', { y: H - AX + 14.5, class: 'pill-t mid' });
  cross.append(cell, vline, hline, yRect, yText, xRect, xText);
  const hit = el('rect', { x: 0, y: 0, width: W, height: H, fill: 'transparent', tabindex: 0 });
  svg.append(cross, hit);
  const read = document.createElement('div');
  read.className = 'ch-read';
  read.setAttribute('aria-live', 'polite');
  box.replaceChildren(read, svg);

  // Largeurs fixes : la ligne ne saute pas quand les chiffres changent.
  const wT = Math.max(...snaps.map(s => fmtTime(s[0], false).length));
  const wP = Math.max(fmtPrice(lo).length, fmtPrice(hi).length) + 2;
  const fill = (j, i, live) => {
    const s = snaps[j];
    read.classList.toggle('live', live);
    const parts = [`<b class="ch-x" style="min-width:${wT}ch">${fmtTime(s[0], false)}</b>`,
      `<span class="ch-v"><i class="key c-price"></i><span class="ch-l">Prix</span><span class="num" style="min-width:${wP}ch">${fmtPrice(s[1])}</span></span>`];
    if (i != null) {
      const p = cellPrice(s, i);
      const v = (s[3][i] || 0) * 1000;
      const side = p < s[1] ? 'Longs' : 'Shorts';
      parts.push(`<span class="ch-v"><span class="ch-l">Niveau</span><span class="num" style="min-width:${wP}ch">${fmtPrice(p)}</span></span>`,
        `<span class="ch-v"><i class="key ${p < s[1] ? 'c-low' : 'c-high'}"></i><span class="ch-l">${side} à liquider</span><span class="num" style="min-width:8ch">${fmtUsd(v)}</span></span>`);
    } else {
      // Au repos : la plus grosse zone de la dernière photo de chaque côté.
      const best = side => {
        let k = -1;
        s[3].forEach((v, i) => { const below = cellPrice(s, i) < s[1]; if ((side === 'long') === below && (k < 0 || v > s[3][k])) k = i; });
        return k >= 0 && s[3][k] > 0 ? `${fmtPrice(cellPrice(s, k))} (${fmtUsd(s[3][k] * 1000)})` : '—';
      };
      parts.push(`<span class="ch-v"><i class="key c-low"></i><span class="ch-l">Plus grosse zone de longs</span><span class="num">${best('long')}</span></span>`,
        `<span class="ch-v"><i class="key c-high"></i><span class="ch-l">de shorts</span><span class="num">${best('short')}</span></span>`);
    }
    read.innerHTML = parts.join('');
  };
  let cur = snaps.length - 1;
  const show = (px, py) => {
    const t = t0 + ((px - L) / (W - L - R)) * (t1 - t0);
    let j = 0;
    for (let k = 0; k < snaps.length; k++) if (snaps[k][0] <= t) j = k;
    cur = j;
    const s = snaps[j];
    const yy = clamp(py, TOP, H - AX);
    const p = inv(yy);
    const k = s[3].length / 2;
    const i = Math.floor((p / s[1] - 1) * 100 / s[2]) + k;
    const ok = i >= 0 && i < s[3].length;
    const cx = x(s[0] + 0.5);
    cross.setAttribute('visibility', 'visible');
    vline.setAttribute('x1', cx); vline.setAttribute('x2', cx);
    hline.setAttribute('y1', yy); hline.setAttribute('y2', yy);
    if (ok) {
      const half = (s[1] * s[2]) / 200, c = cellPrice(s, i);
      const next = snaps[j + 1]?.[0] ?? s[0] + 1;
      cell.setAttribute('x', x(s[0])); cell.setAttribute('width', Math.max(2, x(Math.min(next, s[0] + 2)) - x(s[0])));
      cell.setAttribute('y', y(c + half)); cell.setAttribute('height', Math.max(2, y(c - half) - y(c + half)));
      cell.setAttribute('visibility', 'inherit');
    } else cell.setAttribute('visibility', 'hidden');
    yText.textContent = fmtPrice(p);
    const yw = Math.max(R - 4, yText.getComputedTextLength() + 10);
    yRect.setAttribute('x', W - 2 - yw); yRect.setAttribute('width', yw); yRect.setAttribute('y', yy - 8.5);
    yText.setAttribute('x', W - 2 - yw + 5); yText.setAttribute('y', yy + 3.5);
    xText.textContent = fmtTime(s[0], false);
    const tw = xText.getComputedTextLength() + 14;
    const left = clamp(cx - tw / 2, L, W - R - tw);
    xRect.setAttribute('x', left); xRect.setAttribute('width', tw);
    xText.setAttribute('x', left + tw / 2);
    fill(j, ok ? i : null, true);
  };
  const hide = () => { cross.setAttribute('visibility', 'hidden'); fill(snaps.length - 1, null, false); };
  const at = e => {
    const r = svg.getBoundingClientRect();
    const k = W / (r.width || W);
    return [(e.clientX - r.left) * k, (e.clientY - r.top) * k];
  };
  hit.addEventListener('pointermove', e => show(...at(e)));
  hit.addEventListener('pointerdown', e => show(...at(e)));
  hit.addEventListener('pointerleave', e => { if (e.pointerType === 'mouse') hide(); });
  hit.addEventListener('pointercancel', hide);
  hit.addEventListener('focus', () => show(x(snaps[cur][0] + 0.5), y(snaps[cur][1])));
  hit.addEventListener('blur', hide);
  hit.addEventListener('keydown', e => {
    const moves = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    if (!moves[e.key]) return;
    e.preventDefault();
    cur = clamp(cur + moves[e.key][0], 0, snaps.length - 1);
    const s = snaps[cur];
    const yy = Number(hline.getAttribute('y1')) || y(s[1]);
    show(x(s[0] + 0.5), yy + moves[e.key][1] * Math.max(3, (y(s[1]) - y(s[1] * (1 + s[2] / 100)))));
  });
  fill(snaps.length - 1, null, false);
}

// Pas rond (1, 2, 2,5 ou 5 × 10ⁿ) proche de `raw`.
function niceStep(raw) {
  const mag = 10 ** Math.floor(Math.log10(raw));
  return [1, 2, 2.5, 5, 10].map(m => m * mag).find(s => s >= raw * 0.8) || 10 * mag;
}
