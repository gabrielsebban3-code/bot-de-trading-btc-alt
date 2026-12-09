// Académie : petits outils interactifs dans les leçons (curseurs, simulations, graphiques à explorer).
// Une leçon les place avec <div class="ac-w" data-w="nom" data-p='{"…"}'></div> ; mountWidgets les remplit.
// Aucun appel réseau : tout est calculé dans le navigateur.

const fr = (v, d = 1) => Number(v).toLocaleString('fr-FR', { minimumFractionDigits: d, maximumFractionDigits: d });
const pct = (v, d = 1) => `${v > 0 ? '+' : ''}${fr(v, d)} %`;
const slider = (id, label, min, max, step, val, unit = '') =>
  `<label class="ac-w-sl"><span>${label} <b id="${id}-v">${fr(val, step < 1 ? (step < 0.1 ? 2 : 1) : 0)}${unit}</b></span><input id="${id}" type="range" min="${min}" max="${max}" step="${step}" value="${val}"></label>`;
const num = (root, id) => Number(root.querySelector('#' + id).value);
const bindSliders = (root, ids, units, run) => {
  for (const [i, id] of ids.entries()) {
    const el = root.querySelector('#' + id);
    el.addEventListener('input', () => {
      const s = Number(el.step);
      root.querySelector(`#${id}-v`).textContent = fr(el.value, s < 1 ? (s < 0.1 ? 2 : 1) : 0) + (units[i] || '');
      run();
    });
  }
  run();
};
let uid = 0;

// Espérance : taux de réussite, gain moyen et frais → gain ou perte moyen par trade.
function esperance(el) {
  const k = 'w' + uid++;
  el.innerHTML = `<div class="ac-w-h">Essaie : ta méthode gagne-t-elle ?</div>
  ${slider(k + 'p', 'Trades gagnants', 10, 90, 1, 32, ' %')}
  ${slider(k + 'g', 'Gain moyen d\'un gagnant (en fois le risque)', 0.2, 8, 0.1, 4.7, '')}
  ${slider(k + 'f', 'Frais par trade (en fois le risque)', 0, 0.3, 0.01, 0.05, '')}
  <div class="ac-w-big" id="${k}o"></div><div class="ac-w-bar"><i id="${k}b"></i><em id="${k}m"></em></div><p class="ac-w-note" id="${k}t"></p>`;
  bindSliders(el, [k + 'p', k + 'g', k + 'f'], [' %', '', ''], () => {
    const p = num(el, k + 'p') / 100, g = num(el, k + 'g'), f = num(el, k + 'f');
    const e = p * g - (1 - p) - f, be = (1 + f) / (g + 1);
    const o = el.querySelector('#' + k + 'o');
    o.innerHTML = `${e >= 0 ? '+' : ''}${fr(e, 2)} <small>fois le risque par trade</small>`;
    o.className = 'ac-w-big ' + (e > 0 ? 'up' : 'down');
    el.querySelector('#' + k + 'b').style.width = `${p * 100}%`;
    el.querySelector('#' + k + 'm').style.left = `${Math.min(100, be * 100)}%`;
    el.querySelector('#' + k + 't').textContent = `La barre montre tes ${fr(p * 100, 0)} % de gagnants. Le trait marque le minimum pour ne pas perdre : ${fr(be * 100, 1)} %. Sur 100 trades en risquant 50 € par trade, ça fait environ ${e >= 0 ? '+' : '−'}${fr(Math.abs(e * 50 * 100), 0)} €.`;
  });
}

// Séries de pertes : 100 trades tirés au hasard, plus longue série perdante, courbe du capital.
function series(el) {
  const k = 'w' + uid++;
  el.innerHTML = `<div class="ac-w-h">Lance 100 trades et regarde ce que ça fait vivre</div>
  ${slider(k + 'p', 'Trades gagnants', 15, 70, 1, 32, ' %')}
  ${slider(k + 'g', 'Gain d\'un gagnant (en fois le risque)', 0.5, 8, 0.1, 4.7, '')}
  ${slider(k + 'r', 'Risque par trade', 0.5, 10, 0.5, 1, ' %')}
  <button type="button" class="ac-btn main ac-w-go" id="${k}go">Lancer 100 trades</button>
  <div class="ac-w-dots" id="${k}d" aria-hidden="true"></div>
  <svg class="ac-w-curve" id="${k}c" viewBox="0 0 600 160" role="img" aria-label="Courbe du capital sur 100 trades"></svg>
  <div class="ac-w-stats" id="${k}s"></div>`;
  const go = () => {
    const p = num(el, k + 'p') / 100, g = num(el, k + 'g'), r = num(el, k + 'r') / 100;
    let cap = 1, peak = 1, dd = 0, run = 0, maxRun = 0, wins = 0;
    const pts = [1], dots = [];
    for (let i = 0; i < 100; i++) {
      const w = Math.random() < p;
      cap *= w ? 1 + r * g : 1 - r;
      if (w) { wins++; run = 0; } else { run++; maxRun = Math.max(maxRun, run); }
      peak = Math.max(peak, cap); dd = Math.max(dd, 1 - cap / peak);
      pts.push(cap); dots.push(w);
    }
    el.querySelector('#' + k + 'd').innerHTML = dots.map((w, i) => `<i class="${w ? 'up' : 'down'}" style="animation-delay:${i * 12}ms"></i>`).join('');
    const mn = Math.min(...pts), mx = Math.max(...pts), Y = v => 150 - (v - mn) / ((mx - mn) || 1) * 140;
    const d = pts.map((v, i) => `${i ? 'L' : 'M'}${(i * 6).toFixed(0)} ${Y(v).toFixed(1)}`).join('');
    el.querySelector('#' + k + 'c').innerHTML = `<line x1="0" x2="600" y1="${Y(1).toFixed(1)}" y2="${Y(1).toFixed(1)}" stroke="var(--line2)" stroke-dasharray="4 4" fill="none"/><path d="${d}" stroke="${cap >= 1 ? 'var(--up)' : 'var(--down)'}" stroke-width="2.5" fill="none"/>`;
    el.querySelector('#' + k + 's').innerHTML = `<span><b>${wins}</b> gagnants</span><span><b>${maxRun}</b> pertes d'affilée au pire</span><span><b class="${cap >= 1 ? 'up' : 'down'}">${pct((cap - 1) * 100, 0)}</b> au final</span><span><b class="down">−${fr(dd * 100, 0)} %</b> de baisse max.</span>`;
  };
  el.querySelector('#' + k + 'go').addEventListener('click', go);
  bindSliders(el, [k + 'p', k + 'g', k + 'r'], [' %', '', ' %'], go);
}

// Inflation : hausse sur un mois → rythme sur un an.
function inflation(el) {
  const k = 'w' + uid++;
  el.innerHTML = `<div class="ac-w-h">Passe du chiffre du mois au chiffre de l'année</div>
  ${slider(k + 'm', 'Hausse des prix sur un mois', 0, 1, 0.05, 0.35, ' %')}
  <div class="ac-w-big" id="${k}o"></div><div class="ac-w-bar"><i id="${k}b"></i><em style="left:${2 / 13 * 100}%"></em></div><p class="ac-w-note" id="${k}t"></p>`;
  bindSliders(el, [k + 'm'], [' %'], () => {
    const m = num(el, k + 'm'), a = ((1 + m / 100) ** 12 - 1) * 100;
    const o = el.querySelector('#' + k + 'o');
    o.innerHTML = `${fr(a, 1)} % <small>par an à ce rythme</small>`;
    o.className = 'ac-w-big ' + (a <= 2.5 ? 'up' : a <= 4 ? '' : 'down');
    el.querySelector('#' + k + 'b').style.width = `${Math.min(100, a / 13 * 100)}%`;
    el.querySelector('#' + k + 't').textContent = a <= 2.5 ? 'Proche de l\'objectif de 2 % (le trait) : la banque centrale est rassurée.' : a <= 4 ? 'Au-dessus de l\'objectif : la banque centrale reste prudente, elle ne baisse pas ses taux.' : 'Bien trop haut : la banque centrale risque de monter ses taux. Mauvais signe pour les actifs risqués.';
  });
}

// Probabilité d'une hausse de taux à partir du contrat à terme.
function fed(el) {
  const k = 'w' + uid++;
  el.innerHTML = `<div class="ac-w-h">Lis ce que le marché parie sur la prochaine décision</div>
  ${slider(k + 'f', 'Taux moyen donné par le contrat à terme', 3.875, 4.125, 0.005, 4.07, ' %')}
  <div class="ac-w-split"><div class="ac-w-pp" id="${k}a"></div><div class="ac-w-pp" id="${k}b"></div></div><p class="ac-w-note">Taux actuel : 3,875 % (milieu de la fourchette). Après une hausse de 0,25 point : 4,125 %.</p>`;
  bindSliders(el, [k + 'f'], [' %'], () => {
    const p = Math.round((num(el, k + 'f') - 3.875) / 0.25 * 100);
    const a = el.querySelector('#' + k + 'a'), b = el.querySelector('#' + k + 'b');
    a.style.flexBasis = `${100 - p}%`; b.style.flexBasis = `${p}%`;
    a.innerHTML = 100 - p >= 12 ? `Pause <b>${100 - p} %</b>` : ''; b.innerHTML = p >= 12 ? `Hausse <b>${p} %</b>` : '';
  });
}

// Courbes de capital de plusieurs méthodes (échelle logarithmique), avec une date à faire glisser.
function courbes(el) {
  const P = JSON.parse(el.dataset.p);
  const k = 'w' + uid++;
  const on = new Set(P.on || P.series.map((_, i) => i));
  el.innerHTML = `<div class="ac-w-h">${P.title}</div><div class="ac-w-chips" id="${k}ch">${P.series.map((s, i) => `<button type="button" data-i="${i}" style="--c:${s.color}" class="${on.has(i) ? 'on' : ''}">${s.name}</button>`).join('')}</div>
  <svg class="ac-w-chart" id="${k}g" viewBox="0 0 600 260" role="img" aria-label="${P.title}"></svg>
  <label class="ac-w-sl"><span>Glisse pour voir une date : <b id="${k}dv"></b></span><input id="${k}d" type="range" min="0" max="${P.series[0].pts.length - 1}" step="1" value="${P.series[0].pts.length - 1}"></label>
  <div class="ac-w-legend" id="${k}l"></div><p class="ac-w-note">${P.note || ''}</p>`;
  const L = 52, R = 590, T = 12, B = 230;
  const draw = () => {
    const idx = num(el, k + 'd');
    const vis = P.series.filter((_, i) => on.has(i));
    const all = vis.flatMap(s => s.pts.map(p => p[1])).filter(v => v > 0);
    const lo = Math.log10(Math.max(0.05, Math.min(...all, 1))), hi = Math.log10(Math.max(...all, 2));
    const n = P.series[0].pts.length, X = i => L + i / (n - 1) * (R - L), Y = v => B - (Math.log10(Math.max(v, 0.05)) - lo) / (hi - lo) * (B - T);
    let s = '';
    for (let e = Math.ceil(lo); e <= Math.floor(hi); e++) for (const m of [1, 3]) { const v = m * 10 ** e; if (Math.log10(v) < lo || Math.log10(v) > hi) continue; s += `<line x1="${L}" x2="${R}" y1="${Y(v).toFixed(1)}" y2="${Y(v).toFixed(1)}" stroke="var(--line2)" stroke-dasharray="3 3" fill="none"/><text x="${L - 6}" y="${(Y(v) + 4).toFixed(1)}" text-anchor="end" font-size="13" font-family="var(--sans)" fill="var(--muted)">×${fr(v, v < 1 ? 1 : 0)}</text>`; }
    P.series[0].pts.forEach((p, i) => { if (p[0].endsWith('-01') && Number(p[0].slice(0, 4)) % 2 === 0) s += `<text x="${X(i).toFixed(1)}" y="252" text-anchor="middle" font-size="13" font-family="var(--sans)" fill="var(--muted)">${p[0].slice(0, 4)}</text>`; });
    for (const se of vis) s += `<path d="${se.pts.map((p, i) => `${i ? 'L' : 'M'}${X(i).toFixed(1)} ${Y(p[1]).toFixed(1)}`).join('')}" stroke="${se.color}" stroke-width="2.2" fill="none"/>`;
    s += `<line x1="${X(idx).toFixed(1)}" x2="${X(idx).toFixed(1)}" y1="${T}" y2="${B}" stroke="var(--fg2)" stroke-width="1" fill="none"/>`;
    el.querySelector('#' + k + 'g').innerHTML = s;
    const ym = P.series[0].pts[idx][0];
    el.querySelector('#' + k + 'dv').textContent = new Date(ym + '-01T00:00:00Z').toLocaleDateString('fr-FR', { month: 'long', year: 'numeric', timeZone: 'UTC' });
    el.querySelector('#' + k + 'l').innerHTML = vis.map(se => { const v = se.pts[idx][1]; return `<span><i style="background:${se.color}"></i>${se.name} <b>${fr(v, v < 10 ? 2 : 0).replace(/,00$/, '')} fois la mise</b></span>`; }).join('');
  };
  el.querySelector('#' + k + 'ch').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    const i = Number(b.dataset.i);
    if (on.has(i) && on.size > 1) on.delete(i); else on.add(i);
    b.classList.toggle('on', on.has(i)); draw();
  });
  el.querySelector('#' + k + 'd').addEventListener('input', draw);
  draw();
}

// Taille de position selon l'agitation du marché (ATR).
function atr(el) {
  const k = 'w' + uid++;
  el.innerHTML = `<div class="ac-w-h">Quand le marché s'agite, ta position rétrécit toute seule</div>
  ${slider(k + 'c', 'Capital', 1000, 50000, 500, 10000, ' €')}
  ${slider(k + 'a', 'Agitation : taille moyenne d\'une bougie du jour (ATR)', 0.5, 8, 0.1, 2.8, ' % du prix')}
  <div class="ac-w-big" id="${k}o"></div><p class="ac-w-note" id="${k}t"></p>`;
  bindSliders(el, [k + 'c', k + 'a'], [' €', ' % du prix'], () => {
    const c = num(el, k + 'c'), a = num(el, k + 'a'), stop = 2 * a, size = c * 0.01 / (stop / 100);
    el.querySelector('#' + k + 'o').innerHTML = `${fr(size, 0)} € <small>de position</small>`;
    el.querySelector('#' + k + 't').textContent = `Stop à 2 fois l'agitation : ${fr(stop, 1)} % sous l'entrée. Risque : 1 % du capital, soit ${fr(c * 0.01, 0)} €, quelle que soit l'agitation.${size > c ? ` La position dépasse ton capital : il faudrait un levier d'au moins ${Math.ceil(size / c)}.` : ''}`;
  });
}

const W = { esperance, series, inflation, fed, courbes, atr };
export function mountWidgets(root) {
  root.querySelectorAll('.ac-w[data-w]').forEach(el => {
    const f = W[el.dataset.w];
    if (!f || el.dataset.ok) return;
    el.dataset.ok = '1';
    try { f(el); } catch (e) { el.textContent = 'Cet outil n\'a pas pu s\'afficher.'; console.error(e); }
  });
}
