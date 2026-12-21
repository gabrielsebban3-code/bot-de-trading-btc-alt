// Fiches détaillées de l'onglet Baleines :
//  - #baleines/BTC (ou ETH, SOL, toute crypto du tableau) : graphique du prix avec le prix moyen d'entrée des baleines,
//    leur camp heure par heure, chaque baleine placée dessus, les prix où elles seraient liquidées, leurs mouvements ;
//  - #baleines/t/<adresse> : un trader en entier (positions, courbe de gain, derniers ordres, mouvements).
// Les positions viennent du direct de js/baleines.js. Le graphique, la courbe de gain et les ordres sont lus à l'ouverture
// de la fiche sur l'API publique d'Hyperliquid (une fois, gardés 2 minutes), pour ne pas dépasser sa limite.
import { esc, fmt, price } from './format.js';
import { skeleton } from './skeleton.js';
import { drawCandles } from './candles.js';
import { HIST_COINS, TOP_ALERT, campEntry, closedStats, coinHolders, dirText, fillOrders, liqList, longPct, moveText, pnlCurve, rowPct, shortAddr, topFavs, traderName } from './baleines-lib.js';

const HL = 'https://api.hyperliquid.xyz/info';
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const $ = id => document.getElementById(id);

// ---------- Lectures ponctuelles (graphique, courbe de gain, ordres) ----------

const cache = new Map();
async function info(body, keepMs = 120_000) {
  const key = JSON.stringify(body);
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < keepMs) return hit.p;
  const p = fetch(HL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: key }).then(r => {
    if (!r.ok) throw new Error(String(r.status));
    return r.json();
  });
  cache.set(key, { at: Date.now(), p });
  p.catch(() => cache.delete(key));
  return p;
}

// ---------- Fiche d'une crypto ----------

export const COIN_PERIODS = [['1', '24 h', '15m'], ['7', '7 jours', '1h'], ['30', '30 jours', '4h']];

export function coinShell(coin, ui) {
  return `<a class="back bl-back" href="#baleines">← Toutes les baleines</a>
    <div class="bl-dh"><h1>${esc(coin)} · les baleines</h1><span class="mono muted" id="bl-d-px"></span></div>
    <p class="sub">Ce que font les 50 meilleurs traders d'Hyperliquid sur ${esc(coin)}, en direct.</p>
    <div class="bl-in" id="bl-d-head"></div>
    <div class="section bl-in"><h2>Le prix et leur prix d'entrée</h2>
      <p class="sub">Les lignes vertes et rouges : le prix moyen auquel les acheteurs et les vendeurs sont entrés.</p>
      <div class="box"><div class="bl-filters" role="group" aria-label="Période">${COIN_PERIODS.map(([d, l]) => `<button type="button" class="chip" data-bl="cper:${d}" aria-pressed="${ui.cper === d}">${l}</button>`).join('')}</div>
      <div class="cx-chart" id="bl-d-chart">${skeleton('Chargement du graphique…', 'chart')}</div><p class="bl-foot" id="bl-d-chartfoot"></p></div></div>
    <div class="section bl-in"><h2>Les baleines sur ${esc(coin)}</h2><p class="sub">De la plus grosse position à la plus petite. Touche une ligne pour voir le trader en entier.</p><div id="bl-d-holders"></div></div>
    <div class="section bl-in"><h2>Où seraient-elles liquidées ?</h2><p class="sub">Si le prix atteint ces niveaux, la position est fermée de force par Hyperliquid. Les plus proches du prix d'abord.</p><div class="box" id="bl-d-liq"></div></div>
    <div class="section bl-in"><h2>Leurs mouvements sur ${esc(coin)}</h2><div class="box" id="bl-d-moves"></div></div>
    <p class="bl-foot bl-in">Ce que font les gros traders ne dit pas où va le prix : notre test sur 90 jours ne montre pas d'avantage (voir le bas de l'onglet Baleines).</p>`;
}

// Haut de fiche : redessiné chaque seconde (prix à la seconde).
export function coinHead(coin, h) {
  const c = h.agg.coins.find(x => x.coin === coin);
  const p = c ? longPct(c.L, c.S) : null;
  const mid = Number(h.mids?.[coin]) || null;
  const holders = coinHolders(h.traders, coin);
  const ref = mid || holders[0]?.p.mark || null;
  if ($('bl-d-px')) $('bl-d-px').textContent = mid ? `${price(mid)} $` : '';
  if (!c) return `<div class="box bl-hero"><div class="empty">Aucune des 50 baleines n'a de position sur ${esc(coin)} en ce moment.</div></div>`;
  const lo = campEntry(holders, 'long'), sh = campEntry(holders, 'short');
  const camp = (e, side) => {
    if (!e) return `<span>${side === 'long' ? "Prix moyen d'achat" : 'Prix moyen de vente'}<b class="muted">personne</b></span>`;
    if (!ref) return `<span>${side === 'long' ? "Prix moyen d'achat" : 'Prix moyen de vente'}<b class="${side === 'long' ? 'up' : 'down'}">${price(e.entry)}\u00a0$</b></span>`;
    const move = ((ref - e.entry) / e.entry) * 100 * (side === 'long' ? 1 : -1);
    return `<span>${side === 'long' ? "Prix moyen d'achat" : 'Prix moyen de vente'}<b class="${side === 'long' ? 'up' : 'down'}">${price(e.entry)}\u00a0$</b><small class="${move >= 0 ? 'up' : 'down'}">${move >= 0 ? 'en gain' : 'en perte'} de ${fmt(Math.abs(move), 1)}\u00a0%</small></span>`;
  };
  return `<div class="box bl-hero">
    <div class="bl-big"><b class="${p == null ? '' : p >= 55 ? 'up' : p <= 45 ? 'down' : ''}">${h.pc0(p)}</b> de leur argent sur ${esc(coin)} parie sur la hausse</div>
    ${h.meter(p)}
    <p class="bl-line">${c.nl} baleine${c.nl > 1 ? 's' : ''} à l'achat, ${c.ns} à la vente. ${HIST_COINS.includes(coin) ? h.delta(p, rowPct(h.yesterday, coin)) : ''}</p>
    <div class="bl-kv">
      <span>À l'achat (long)<b class="up">${h.usd(c.L)}</b></span>
      <span>À la vente (short)<b class="down">${h.usd(c.S)}</b></span>
      <span>Gain en cours<b>${h.signedUsd(c.upnl)}</b></span>
      <span>Levier moyen<b>${c.lev ? `×${fmt(c.lev, 0)}` : '—'}</b></span>
      ${camp(lo, 'long')}${camp(sh, 'short')}
    </div>
  </div>`;
}

// Tableaux de la fiche : redessinés toutes les 5 secondes.
export function coinTables(coin, h) {
  const holders = coinHolders(h.traders, coin);
  const mid = Number(h.mids?.[coin]) || holders[0]?.p.mark || null;
  if ($('bl-d-holders')) {
    $('bl-d-holders').innerHTML = holders.length
      ? `<div class="wrap"><table class="bl-table bl-click"><thead><tr><th class="l">Trader</th><th class="l">Sens</th><th>Taille</th><th>Entrée</th><th>Gain en cours</th><th>Levier</th><th>Liquidation</th></tr></thead><tbody>${
        (h.allRows() ? holders : holders.slice(0, 10)).map(({ t, p }) => `<tr data-href="#baleines/t/${t.id}"><td class="l"><a href="#baleines/t/${t.id}">${esc(traderName(t))}</a><small class="muted bl-sub">n° ${t.rank}${t.rank <= TOP_ALERT.n ? ' · suivi à la seconde' : ''}</small></td><td class="l">${h.sideTag(p.sz)}</td><td class="num">${h.usd(p.val)}</td><td class="num">${p.entry ? price(p.entry) : '—'}</td><td class="num">${h.signedUsd(p.upnl)}</td><td class="num">${p.lev ? `×${p.lev}` : '—'}</td><td class="num">${p.liq ? price(p.liq) : '—'}</td></tr>`).join('')
      }</tbody></table></div>${holders.length > 10 ? `<button type="button" class="bl-more" data-bl="dall">${h.allRows() ? 'Voir moins' : `Voir les ${holders.length} baleines`}</button>` : ''}`
      : '<div class="box"><div class="empty">Personne en ce moment.</div></div>';
  }
  if ($('bl-d-liq')) {
    const list = liqList(holders, mid).slice(0, 8);
    $('bl-d-liq').innerHTML = list.length
      ? `<ul class="bl-moves">${list.map(({ t, p, liq, dist }) => `<li><span class="bl-when num">${price(liq)}\u00a0$</span><span><b class="${p.sz > 0 ? 'down' : 'up'}">${p.sz > 0 ? 'si le prix baisse' : 'si le prix monte'} de ${fmt(dist, 1)}\u00a0%</b> · ${h.usd(p.val)} ${p.sz > 0 ? "à l'achat" : 'à la vente'} de <a href="#baleines/t/${t.id}">${esc(traderName(t))}</a></span></li>`).join('')}</ul>
        <p class="bl-foot">Prix de liquidation donné par Hyperliquid. Il manque pour les traders qui ont la même crypto sur plusieurs comptes, ou un compte qui couvre plusieurs positions à la fois. Une liquidation de baleine peut accélérer un mouvement, mais rien ne dit que le prix ira jusque-là.</p>`
      : '<div class="empty">Aucun prix de liquidation connu.</div>';
  }
  if ($('bl-d-moves')) $('bl-d-moves').innerHTML = movesList(h.moves.filter(m => m.coin === coin), h, `Aucun gros mouvement sur ${esc(coin)} ces 48 dernières heures.`);
}

// Graphique : bougies Hyperliquid, prix moyens d'entrée des deux camps, et part à l'achat des baleines heure par heure.
export async function coinChart(coin, h, days) {
  const box = $('bl-d-chart');
  if (!box) return;
  const per = COIN_PERIODS.find(p => p[0] === days) || COIN_PERIODS[1];
  const end = Date.now();
  let rows;
  try {
    rows = await info({ type: 'candleSnapshot', req: { coin, interval: per[2], startTime: end - Number(per[0]) * DAY, endTime: end } }, 60_000);
  } catch {
    if ($('bl-d-chart') === box) box.innerHTML = '<div class="empty">Graphique indisponible pour le moment (Hyperliquid ne répond pas).</div>';
    return;
  }
  if ($('bl-d-chart') !== box || h.cper() !== per[0]) return; // fiche quittée ou période changée entre-temps
  const bars = (rows || []).map(r => [Number(r.t), Number(r.o), Number(r.h), Number(r.l), Number(r.c), Number(r.v)]).filter(b => b.every(Number.isFinite));
  if (bars.length < 2) { box.innerHTML = '<div class="empty">Pas assez de bougies pour cette période.</div>'; return; }
  const holders = coinHolders(h.traders, coin);
  const lo = campEntry(holders, 'long'), sh = campEntry(holders, 'short');
  const levels = [];
  if (lo) levels.push({ v: lo.entry, label: "Achat moyen", cls: 'up' });
  if (sh) levels.push({ v: sh.entry, label: 'Vente moyenne', cls: 'down' });
  const panes = [];
  if (HIST_COINS.includes(coin)) {
    const hist = h.history || [];
    let k = -1;
    const vals = bars.map(b => {
      const hr = Math.floor(b[0] / HOUR);
      while (k + 1 < hist.length && hist[k + 1][0] <= hr) k++;
      return k >= 0 && hr - hist[k][0] <= 3 ? rowPct(hist[k], coin) : null;
    });
    if (vals.filter(v => v != null).length >= 6) {
      panes.push({ title: "Part de l'argent des baleines à l'achat (%)", h: 90, fmt: v => `${fmt(v, 0)} %`, kind: 'line', lo: 0, hi: 100, ticks: [0, 50, 100], refs: [50], series: [{ key: 'camp', label: "À l'achat", cls: 'l-ind', vals }] });
    }
  }
  const short = per[2] !== '4h';
  const label = i => new Date(bars[i][0]).toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris' });
  const key = t => (per[0] === '1' ? Math.floor(t / (4 * HOUR)) : Math.floor((t + HOUR) / DAY));
  const marks = [];
  bars.forEach((b, i) => { if (i && key(b[0]) !== key(bars[i - 1][0])) marks.push(i); });
  const every = Math.ceil(marks.length / Math.max(2, Math.floor((box.clientWidth - 82) / 64)));
  const ticks = marks.filter((_, j) => j % every === 0).map(i => [i, new Date(bars[i][0]).toLocaleString('fr-FR', per[0] === '1' ? { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris' } : { day: 'numeric', month: 'short', timeZone: 'Europe/Paris' })]);
  box.innerHTML = '';
  drawCandles(box, {
    bars, label, ticks,
    price: { title: `${coin} en dollars · bougies de ${short ? (per[2] === '15m' ? '15 min' : '1 h') : '4 h'}`, h: box.clientWidth < 600 ? 240 : 320, fmt: price, levels },
    panes,
  });
  const foot = $('bl-d-chartfoot');
  if (foot) foot.textContent = panes.length ? "En bas : au-dessus de 50 %, les baleines ont plus d'argent à l'achat qu'à la vente sur cette crypto (relevé environ toutes les heures)."
    : HIST_COINS.includes(coin) ? "Leur camp heure par heure s'affichera sous le prix dès que quelques relevés seront faits (un par heure environ)." : "Le camp heure par heure n'est gardé que pour BTC, ETH, SOL et HYPE.";
}

// ---------- Fiche d'un trader ----------

export const PNL_PERIODS = [['week', '7 jours'], ['month', '30 jours'], ['allTime', 'Depuis le début']];

export function traderShell(t, ui) {
  return `<a class="back bl-back" href="#baleines">← Toutes les baleines</a>
    <div class="bl-dh"><h1>${esc(traderName(t))}</h1><span class="muted">n° ${t.rank} sur 50</span></div>
    <p class="sub"><span class="mono">${shortAddr(t.id)}</span> · <a href="https://app.hyperliquid.xyz/explorer/address/${esc(t.id)}" target="_blank" rel="noopener">voir le compte sur Hyperliquid ↗</a></p>
    <div class="bl-in" id="bl-d-head"></div>
    <div class="section bl-in"><h2>Ses positions</h2><div id="bl-d-pos"></div></div>
    <div class="section bl-in" id="bl-d-other" hidden><h2>Ses paris hors cryptos</h2><p class="sub">Hyperliquid permet aussi de parier sur des actions, l'or ou le pétrole. Ces positions ne comptent pas dans le reste de l'onglet. Lues à l'ouverture de la page.</p><div id="bl-d-otherbody"></div></div>
    <div class="section bl-in"><h2>Sa courbe de gain</h2><p class="sub">Gain cumulé, positions fermées et en cours, frais déduits.</p>
      <div class="box"><div class="bl-filters" role="group" aria-label="Période">${PNL_PERIODS.map(([k, l]) => `<button type="button" class="chip" data-bl="tper:${k}" aria-pressed="${ui.tper === k}">${l}</button>`).join('')}</div>
      <div class="cx-chart" id="bl-d-chart">${skeleton('Chargement de la courbe…', 'chart')}</div><p class="bl-foot" id="bl-d-chartfoot"></p></div></div>
    <div class="section bl-in"><h2>Ses derniers ordres</h2><p class="sub">Les 7 derniers jours, du plus récent au plus ancien.</p><div class="box" id="bl-d-fills">${skeleton('Chargement des ordres…', 'lines')}</div></div>
    <div class="section bl-in"><h2>Ses mouvements vus par Dinexo</h2><div class="box" id="bl-d-moves"></div></div>`;
}

export function traderHead(t, h) {
  const b = t.book;
  const coins = Object.values(b?.coins || {});
  let L = 0, S = 0;
  for (const p of coins) (p.sz > 0 ? (L += p.val) : (S += p.val));
  const lev = b?.av > 0 ? (L + S) / b.av : null;
  const p = longPct(L, S);
  const ws = h.topAt(t.id), read = h.readAt(t.id);
  const status = ws ? `<span class="bl-dot on"></span> Positions reçues ${h.secs(ws)} (suivi à la seconde)` : read ? `<span class="bl-dot on"></span> Positions relues ${h.secs(read)}` : '<span class="bl-dot"></span> En attente du direct…';
  const fav = topFavs(t.favs, 4);
  return `<div class="bl-status">${status}</div>
  <div class="box bl-hero">
    <div class="bl-big"><b>${h.signedUsd(t.m)}</b> gagnés ces 30 derniers jours</div>
    <p class="bl-line">${L + S === 0 ? 'Aucune position ouverte en ce moment.' : `En ce moment : <b class="${p >= 50 ? 'up' : 'down'}">${p >= 50 ? "surtout à l'achat" : 'surtout à la vente'}</b> (${h.pc0(p)} de ses positions à l'achat).`}</p>
    ${L + S ? h.meter(p) : ''}
    <div class="bl-kv">
      <span>Sur le compte<b>${h.usd(b?.av > 0 ? b.av : t.av)}</b></span>
      <span>Gain 24 h<b>${h.signedUsd(t.d)}</b></span>
      <span>Gain 7 jours<b>${h.signedUsd(t.w)}</b></span>
      <span>Gain depuis le début<b>${h.signedUsd(t.at)}</b></span>
      <span>À l'achat<b class="up">${h.usd(L)}</b></span>
      <span>À la vente<b class="down">${h.usd(S)}</b></span>
      <span>Levier réel<b>${lev == null ? '—' : `×${fmt(lev, 1)}`}</b><small class="muted">positions ÷ argent du compte</small></span>
    </div>
    <p class="bl-foot">${fav.length ? `Paires favorites (où il passe le plus de temps) : <b>${fav.map(esc).join(', ')}</b>. ` : ''}${t.subs ? `Positions réparties sur ${t.subs + 1} comptes (principal et sous-comptes), additionnées ici. ` : ''}${t.rank <= TOP_ALERT.n ? "Fait partie des 3 meilleurs : chaque nouvelle position d'au moins 100 000 $ déclenche une alerte." : ''}</p>
  </div>`;
}

export function traderTables(t, h) {
  const coins = Object.entries(t.book?.coins || {}).sort((a, b) => b[1].val - a[1].val);
  if ($('bl-d-pos')) {
    $('bl-d-pos').innerHTML = coins.length
      ? `<div class="wrap"><table class="bl-table bl-click"><thead><tr><th class="l">Crypto</th><th class="l">Sens</th><th>Taille</th><th>Entrée</th><th>Prix</th><th>Gain en cours</th><th>Levier</th><th>Liquidation</th></tr></thead><tbody>${
        (h.allRows() ? coins : coins.slice(0, 10)).map(([c, p]) => {
          const dist = p.liq && p.mark ? (Math.abs(p.liq - p.mark) / p.mark) * 100 : null;
          const mv = p.entry ? ((p.mark - p.entry) / p.entry) * 100 * Math.sign(p.sz) : null;
          return `<tr data-href="#baleines/${encodeURIComponent(c)}"><td class="l mono"><a href="#baleines/${encodeURIComponent(c)}"><b>${esc(c)}</b></a></td><td class="l">${h.sideTag(p.sz)}</td><td class="num">${h.usd(p.val)}</td><td class="num">${p.entry ? price(p.entry) : '—'}</td><td class="num">${price(p.mark)}</td><td class="num">${h.signedUsd(p.upnl)}${mv == null ? '' : `<small class="muted bl-sub">prix ${mv >= 0 ? 'en sa faveur' : 'contre lui'} de ${fmt(Math.abs(mv), 1)}\u00a0%</small>`}</td><td class="num">${p.lev ? `×${p.lev}` : '—'}</td><td class="num">${p.liq ? `${price(p.liq)}<small class="muted bl-sub">à ${fmt(dist, 1)}\u00a0%</small>` : '—'}</td></tr>`;
        }).join('')
      }</tbody></table></div>${coins.length > 10 ? `<button type="button" class="bl-more" data-bl="dall">${h.allRows() ? 'Voir moins' : `Voir ses ${coins.length} positions`}</button>` : ''}<p class="bl-foot">Touche une crypto pour voir ce que font toutes les baleines dessus.</p>`
      : '<div class="box"><div class="empty">Aucune position ouverte sur les cryptos en ce moment.</div></div>';
  }
  if ($('bl-d-moves')) $('bl-d-moves').innerHTML = movesList(h.moves.filter(m => m.id === t.id), h, 'Aucun gros mouvement vu ces 48 dernières heures.');
}

// Courbe de gain : réponse « portfolio » de chaque compte du trader, additionnée.
export async function traderChart(t, h, period) {
  const box = $('bl-d-chart');
  if (!box) return;
  let pfs;
  try { pfs = await Promise.all(t.addrs.map(user => info({ type: 'portfolio', user }))); } catch {
    if ($('bl-d-chart') === box) box.innerHTML = '<div class="empty">Courbe indisponible pour le moment (Hyperliquid ne répond pas).</div>';
    return;
  }
  if ($('bl-d-chart') !== box || h.tper() !== period) return;
  const pts = pnlCurve(pfs, period);
  if (pts.length < 2) { box.innerHTML = '<div class="empty">Pas assez de points pour cette période.</div>'; return; }
  const base = pts[0][1];
  const bars = pts.map(([tm, v]) => { const y = v - base; return [tm, y, y, y, y, 0]; });
  const long = period === 'allTime';
  const label = i => new Date(bars[i][0]).toLocaleString('fr-FR', long ? { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Europe/Paris' } : { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris' });
  const n = Math.min(4, bars.length - 1);
  const ticks = Array.from({ length: n + 1 }, (_, j) => Math.round((j * (bars.length - 1)) / n)).map(i => [i, new Date(bars[i][0]).toLocaleDateString('fr-FR', long ? { month: 'short', year: '2-digit', timeZone: 'Europe/Paris' } : { day: 'numeric', month: 'short', timeZone: 'Europe/Paris' })]);
  box.innerHTML = '';
  drawCandles(box, { bars, line: true, label, ticks, price: { title: 'Gain cumulé en dollars', h: box.clientWidth < 600 ? 200 : 260, fmt: v => h.usd(v), levels: [{ v: 0, label: 'Départ', cls: 'mute' }] }, panes: [] });
  const last = bars.at(-1)[4];
  const foot = $('bl-d-chartfoot');
  if (foot) foot.innerHTML = `Sur la période : ${h.signedUsd(last)}. ${t.subs ? 'Comptes additionnés. ' : ''}Points donnés par Hyperliquid (plus espacés sur les longues périodes).`;
}

// Derniers ordres (7 jours) : exécutions de chaque compte, regroupées par ordre.
export async function traderFills(t, h) {
  const box = $('bl-d-fills');
  if (!box) return;
  let lists;
  const startTime = Date.now() - 7 * DAY;
  try { lists = await Promise.all(t.addrs.map(user => info({ type: 'userFillsByTime', user, startTime, aggregateByTime: true }))); } catch {
    if ($('bl-d-fills') === box) box.innerHTML = '<div class="empty">Ordres indisponibles pour le moment (Hyperliquid ne répond pas).</div>';
    return;
  }
  if ($('bl-d-fills') !== box) return;
  const orders = fillOrders(lists.flat());
  const others = lists.flat().filter(f => /[:/@]/.test(String(f?.coin || ''))).length;
  const otherTxt = others ? ` ${others} autre${others > 1 ? 's' : ''} exécution${others > 1 ? 's' : ''} sur des marchés qu'on ne suit pas ici (actions, or, achats au comptant).` : '';
  if (!orders.length) { box.innerHTML = `<div class="empty">Aucun ordre sur les cryptos ces 7 derniers jours.${otherTxt}</div>`; return; }
  const st = closedStats(orders);
  const shown = h.fillsAll() ? orders.slice(0, 200) : orders.slice(0, 12);
  const when = tm => new Date(tm).toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris' });
  box.innerHTML = `${st.n ? `<p class="bl-line">Depuis le ${when(orders.at(-1).t)} : <b>${st.wins} fermeture${st.wins > 1 ? 's' : ''} en gain sur ${st.n}</b> (${fmt((st.wins / st.n) * 100, 0)}\u00a0%), gain réalisé ${h.signedUsd(st.pnl)}, ${st.fees >= 0 ? `frais payés ${h.usd(st.fees)}` : `remises reçues de la plateforme ${h.usd(-st.fees)}`}.</p>` : ''}
    <ul class="bl-moves bl-fills">${shown.map(o => {
      const d = dirText(o.dir);
      return `<li><span class="bl-when">${when(o.t)}</span><span><b class="mono">${esc(o.coin)}</b> <span class="${d.side === 'long' ? 'up' : d.side === 'short' ? 'down' : ''}">${esc(d.text)}</span> · ${h.usd(o.val)} à ${price(o.px)}\u00a0$${o.n > 1 ? ` en moyenne (${o.n} morceaux)` : ''}${o.pnl ? ` · ${h.signedUsd(o.pnl)}` : ''}</span></li>`;
    }).join('')}</ul>
    ${orders.length > 12 ? `<button type="button" class="bl-more" data-bl="fills">${h.fillsAll() ? 'Voir moins' : `Voir les ${Math.min(200, orders.length)} ordres`}</button>` : ''}
    <p class="bl-foot">Un ordre découpé en plusieurs morceaux (même crypto, même sens, à moins de 30 minutes d'écart) tient sur une ligne. Le gain affiché est celui de la partie fermée.${lists.some(l => l.length >= 2000) ? ` Hyperliquid ne donne que les 2 000 dernières exécutions par compte : ici depuis le ${when(orders.at(-1).t)}.` : ''}${otherTxt}</p>`;
}

// Positions sur les autres marchés d'Hyperliquid (actions, or, pétrole… : « HIP-3 », un marché par « dex »).
export async function traderOther(t, h) {
  const sec = $('bl-d-other');
  if (!sec) return;
  let rows = [];
  try {
    const dexs = ((await info({ type: 'perpDexs' }, 3_600_000)) || []).filter(d => d?.name).map(d => d.name);
    const states = await Promise.all(t.addrs.flatMap(user => dexs.map(dex => info({ type: 'clearinghouseState', user, dex }).catch(() => null))));
    const by = new Map();
    for (const st of states) for (const a of st?.assetPositions || []) {
      const p = a?.position;
      const sz = Number(p?.szi), val = Math.abs(Number(p?.positionValue));
      if (!p?.coin || !sz || !(val >= 1000)) continue;
      const r = by.get(p.coin) ?? { coin: p.coin, sz: 0, val: 0, upnl: 0 };
      r.sz += sz; r.val += Math.sign(sz) * val; r.upnl += Number(p.unrealizedPnl) || 0;
      by.set(p.coin, r);
    }
    rows = [...by.values()].filter(r => Math.abs(r.val) >= 1000).map(r => ({ ...r, val: Math.abs(r.val) })).sort((a, b) => b.val - a.val);
  } catch { return; }
  if ($('bl-d-other') !== sec || !rows.length) return;
  const name = c => c.split(':').pop();
  const total = rows.reduce((s, r) => s + r.val, 0);
  sec.hidden = false;
  $('bl-d-otherbody').innerHTML = `<div class="wrap"><table class="bl-table"><thead><tr><th class="l">Marché</th><th class="l">Sens</th><th>Taille</th><th>Gain en cours</th></tr></thead><tbody>${
    rows.slice(0, 12).map(r => `<tr><td class="l mono"><b>${esc(name(r.coin))}</b></td><td class="l">${h.sideTag(r.sz)}</td><td class="num">${h.usd(r.val)}</td><td class="num">${h.signedUsd(r.upnl)}</td></tr>`).join('')
  }</tbody></table></div><p class="bl-foot">${rows.length} position${rows.length > 1 ? 's' : ''} pour ${h.usd(total)} au total${rows.length > 12 ? ' (les 12 plus grosses ici)' : ''}. Noms des marchés tels qu'Hyperliquid les écrit (NVDA = Nvidia, XYZ100 = indice des 100 grandes valeurs tech, CL = pétrole…).</p>`;
}

// ---------- Commun ----------

function movesList(list, h, empty) {
  if (!list.length) return `<div class="empty">${empty}</div>`;
  return `<ul class="bl-moves">${list.slice(0, 20).map(m => {
    const t = h.byId.get(m.id);
    const cls = m.kind === 'close' || m.kind === 'cut' ? 'muted' : m.side === 'long' ? 'up' : 'down';
    return `<li><span class="bl-when">${h.secs(m.t)}</span><span>${t ? `<a href="#baleines/t/${t.id}">${esc(traderName(t))}</a> ` : ''}<span class="${cls}">${esc(moveText(m))}</span></span></li>`;
  }).join('')}</ul>`;
}
