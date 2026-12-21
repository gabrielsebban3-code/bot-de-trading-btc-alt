// Onglet Baleines (#baleines) : les 50 traders qui gagnent le plus sur Hyperliquid, en direct.
// La liste vient de data/baleines.json (scripts/build-baleines.mjs, environ toutes les heures). Ensuite le navigateur relit
// lui-même les positions de chaque trader sur l'API publique d'Hyperliquid (environ toutes les 12 secondes) et suit les prix
// à la seconde (websocket « allMids »). Tout s'arrête quand l'onglet n'est pas affiché ou que l'écran est caché.
import { esc, fmt, money, price } from './format.js';
import { skeleton } from './skeleton.js';
import { coinChart, coinHead, coinShell, coinTables, traderChart, traderFills, traderOther, traderHead, traderShell, traderTables } from './baleines-fiche.js';
import { HIST_COINS, MAIN_COINS, TOP_ALERT, aggregate, campWord, diffMoves, longPct, moveText, rowAgo, rowPct, shortAddr, topFavs, traderBook, traderName, withMids } from './baleines-lib.js';

const $ = id => document.getElementById(id);
const HL = 'https://api.hyperliquid.xyz/info';
const WS = 'wss://api.hyperliquid.xyz/ws';
const HOUR = 3_600_000;
const BUDGET = 700; // poids par minute qu'on s'autorise (Hyperliquid : 1 200 par adresse IP), le reste pour les autres onglets
const MIN_SWEEP = 10_000; // une relecture complète au plus toutes les 10 secondes

let data = null;
let loading = null;
const live = {
  on: false, books: new Map(), readAt: new Map(), mids: null, midsAt: 0, moves: [], sweepAt: 0, sweeps: 0,
  states: new Map(), topAt: new Map(), alerts: [], errors: 0, pausedUntil: 0, ws: null, timer: null, tick: null, failed: false, lastTouch: 0, lastTables: 0,
};
const ui = { open: new Set(), filter: 'all', pairsAll: false, tradersAll: false, movesAll: false, hist: 7, cper: '7', tper: 'month', fillsAll: false, view: null, from: null };

// Vue demandée par l'adresse : #baleines (liste), #baleines/BTC (une crypto), #baleines/t/0x… (un trader).
function viewOf(hash) {
  const [, a, b] = hash.slice(1).split('/');
  if (a === 't' && b) return { kind: 'trader', id: decodeURIComponent(b).toLowerCase() };
  if (a) return { kind: 'coin', coin: decodeURIComponent(a).toUpperCase() };
  return { kind: 'main' };
}

// ---------- Chargement et démarrage ----------

export async function renderBaleines() {
  const el = $('baleines');
  if (!el) return;
  if (!data) {
    el.innerHTML = `<div class="box">${skeleton('Chargement des baleines…', 'lines')}</div>`;
    loading ??= fetch('data/baleines.json', { cache: 'no-cache' }).then(r => (r.ok ? r.json() : null)).catch(() => null);
    data = await loading;
    loading = null;
    if (data?.traders) for (const t of data.traders) live.books.set(t.id, t.book);
  }
  if (!data?.traders?.length) {
    el.innerHTML = '<div class="box"><div class="empty">La liste des baleines n\'est pas encore prête. Elle est refaite toutes les heures : reviens dans quelques minutes.</div></div>';
    return;
  }
  if (!el.querySelector('#bl-status')) layout(el);
  showView(viewOf(location.hash));
  drawAll();
  // Retour d'une fiche : on retrouve l'endroit d'où on l'avait ouverte.
  if (ui.view.kind === 'main' && ui.from) { document.querySelector(ui.from)?.scrollIntoView({ block: 'center' }); ui.from = null; }
  start();
}

// Passe de la liste à une fiche (ou l'inverse) sans arrêter le direct.
function showView(v) {
  const key = JSON.stringify(v);
  const same = ui.view && JSON.stringify(ui.view) === key;
  ui.view = v;
  const main = $('bl-main'), det = $('bl-detail');
  const page = $('page-baleines');
  if (v.kind === 'trader' && !data.traders.some(t => t.id === v.id)) {
    det.innerHTML = `<a class="back bl-back" href="#baleines">← Toutes les baleines</a><div class="box"><div class="empty">Ce trader ne fait plus partie des 50 meilleurs (la liste est refaite toutes les heures).</div></div>`;
    main.hidden = true; det.hidden = false; page?.classList.add('bl-fiche');
    return;
  }
  if (v.kind === 'main') {
    det.hidden = true; det.innerHTML = ''; main.hidden = false; page?.classList.remove('bl-fiche');
    return;
  }
  if (same && !det.hidden) return;
  ui.fillsAll = false;
  ui.dAll = false;
  main.hidden = true; det.hidden = false; page?.classList.add('bl-fiche');
  if (v.kind === 'coin') {
    det.innerHTML = coinShell(v.coin, ui);
    drawDetail(true);
    coinChart(v.coin, helpers(), ui.cper);
  } else {
    const t = data.traders.find(x => x.id === v.id);
    det.innerHTML = traderShell(t, ui);
    drawDetail(true);
    traderChart(t, helpers(), ui.tper);
    traderFills(t, helpers());
    traderOther(t, helpers());
  }
}

// Quitter l'onglet arrête le direct (pas de lectures inutiles en arrière-plan).
export function stopBaleines() {
  live.on = false;
  clearTimeout(live.timer);
  clearInterval(live.tick);
  live.timer = live.tick = null;
  try { live.ws?.close(); } catch { /* déjà fermé */ }
  live.ws = null;
}

const visible = () => location.hash.startsWith('#baleines') && document.visibilityState === 'visible';
document.addEventListener('visibilitychange', () => {
  if (!data) return;
  if (visible()) start();
  else stopBaleines();
});

function start() {
  if (live.on || !visible()) return;
  live.on = true;
  openSocket();
  live.tick = setInterval(() => { drawLive(); }, 1000);
  sweep();
}

// ---------- Lectures en direct ----------

async function readState(addr) {
  const res = await fetch(HL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ type: 'clearinghouseState', user: addr }) });
  if (res.status === 429) { const e = new Error('limite'); e.limit = true; throw e; }
  if (!res.ok) throw new Error(String(res.status));
  return res.json();
}

// Une relecture complète : chaque trader (compte principal et sous-comptes), 4 lectures en même temps.
async function sweep() {
  if (!live.on) return;
  if (Date.now() < live.pausedUntil) { live.timer = setTimeout(sweep, live.pausedUntil - Date.now()); return; }
  const begun = Date.now();
  const traders = data.traders;
  let i = 0, ok = 0, limited = false;
  const worker = async () => {
    while (live.on && i < traders.length && !limited) {
      const t = traders[i++];
      try {
        const states = await Promise.all(t.addrs.map(readState));
        t.addrs.forEach((a, k) => live.states.set(a, states[k]));
        applyBook(t, traderBook(states));
        ok++;
      } catch (e) {
        if (e.limit) limited = true;
      }
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
  live.failed = ok === 0;
  if (limited) { live.pausedUntil = Date.now() + 30_000; }
  if (ok) { live.sweepAt = Date.now(); live.sweeps++; }
  drawAll();
  if (!live.on) return;
  // Temps entre deux relectures : assez pour rester sous la limite d'Hyperliquid.
  const calls = traders.reduce((n, t) => n + t.addrs.length, 0);
  const period = Math.max(MIN_SWEEP, ((calls * 2) / BUDGET) * 60_000);
  live.timer = setTimeout(sweep, Math.max(1000, period - (Date.now() - begun)));
}

// Nouvelles positions d'un trader : mouvements ajoutés au fil, et pour les 3 premiers, alerte sur l'écran.
function applyBook(t, book) {
  const before = live.books.get(t.id);
  const now = Date.now();
  if (live.readAt.has(t.id)) {
    const top = t.rank <= TOP_ALERT.n;
    for (const m of diffMoves({ [t.id]: before }, { [t.id]: book }, now, { minValue: top ? TOP_ALERT.minValue : 250_000 })) {
      live.moves.unshift(m);
      if (top && TOP_ALERT.kinds.includes(m.kind)) alertTop(t, m);
    }
    live.moves.length = Math.min(live.moves.length, 100);
  }
  live.books.set(t.id, book);
  live.readAt.set(t.id, now);
}

// Les 3 meilleurs sont suivis par le websocket d'Hyperliquid (positions poussées dès qu'elles changent), dans la limite
// de 10 comptes suivis par connexion. Au-delà, ils restent relus comme les autres.
const topTraders = () => data.traders.slice(0, TOP_ALERT.n);
const topAddrs = () => topTraders().flatMap(t => t.addrs);
function onTopState(user, st) {
  const addr = String(user || '').toLowerCase();
  live.states.set(addr, st);
  const t = topTraders().find(x => x.addrs.includes(addr));
  if (!t || !t.addrs.every(a => live.states.has(a))) return;
  applyBook(t, traderBook(t.addrs.map(a => live.states.get(a))));
  live.topAt.set(t.id, Date.now());
}

// Alerte : bandeau sur la page, et notification de l'appareil si la personne l'a demandée.
const NOTIFY = 'dinexo-baleines-notif';
const wantsNotif = () => { try { return localStorage.getItem(NOTIFY) === '1' && typeof Notification !== 'undefined' && Notification.permission === 'granted'; } catch { return false; } };
function alertTop(t, m) {
  live.alerts.unshift({ ...m, name: traderName(t), rank: t.rank });
  live.alerts.length = Math.min(live.alerts.length, 20);
  drawAlert();
  if (wantsNotif()) {
    try { new Notification(`🐋 ${traderName(t)} (n° ${t.rank})`, { body: moveText(m), tag: `${t.id}-${m.coin}-${m.kind}` }); } catch { /* refusé par le navigateur */ }
  }
}

// Prix de toutes les cryptos d'Hyperliquid, poussés environ chaque seconde.
function openSocket() {
  if (live.ws || typeof WebSocket === 'undefined') return;
  let ws;
  try { ws = new WebSocket(WS); } catch { return; }
  live.ws = ws;
  ws.onopen = () => {
    ws.send(JSON.stringify({ method: 'subscribe', subscription: { type: 'allMids' } }));
    const addrs = topAddrs();
    if (addrs.length <= 10) for (const user of addrs) ws.send(JSON.stringify({ method: 'subscribe', subscription: { type: 'clearinghouseState', user } }));
  };
  ws.onmessage = e => {
    try {
      const m = JSON.parse(e.data);
      if (m.channel === 'allMids' && m.data?.mids) { live.mids = m.data.mids; live.midsAt = Date.now(); }
      // Positions d'un des 3 premiers (pas d'autre marché que les cryptos : « dex » vide).
      else if (m.channel === 'clearinghouseState' && m.data?.clearinghouseState && !m.data.dex) onTopState(m.data.user, m.data.clearinghouseState);
    } catch { /* message illisible */ }
  };
  ws.onclose = () => {
    if (live.ws !== ws) return;
    live.ws = null;
    if (live.on) setTimeout(() => { if (live.on) openSocket(); }, 5000);
  };
}

// ---------- Calculs de la page ----------

// Traders avec leurs positions les plus récentes, prix du moment appliqués.
function current() {
  return data.traders.map(t => ({ ...t, book: withMids(live.books.get(t.id), live.mids) }));
}
const hourNow = () => Math.floor(Date.now() / HOUR);
// Ligne d'historique d'il y a 24 h (la dernière photo du site sinon).
const yesterday = () => rowAgo(data.history, hourNow(), 24);

// ---------- Mise en page ----------

function layout(el) {
  el.innerHTML = `<div id="bl-detail" hidden></div><div id="bl-main">
    <div class="bl-status" id="bl-status" role="status"></div>
    <div id="bl-hero"></div>
    <div class="bl-coins" id="bl-coins"></div>
    <div id="bl-alert" aria-live="polite"></div>
    <div class="section"><h2>Les 3 meilleurs, à la seconde</h2><p class="sub">Leurs positions arrivent dès qu'elles changent. Une nouvelle position, un retournement ou une fermeture d'au moins 100 000 $ s'affiche en haut de la page.</p><div id="bl-top"></div></div>
    <div class="section"><h2>Mouvements des baleines</h2><p class="sub">Positions ouvertes, fermées, renforcées ou retournées (au moins 250 000 $).</p><div class="box" id="bl-moves"></div></div>
    <div class="section"><h2>Sur quelles cryptos ?</h2><p class="sub">Combien de baleines sont sur chaque crypto, et de quel côté est leur argent.</p><div id="bl-pairs"></div></div>
    <div class="section"><h2>Les 50 traders</h2><p class="sub">Classés par gain des 30 derniers jours. Touche un trader pour voir toutes ses positions.</p><div id="bl-traders"></div></div>
    <div class="section"><h2>Le camp bascule-t-il ?</h2><p class="sub">Part de l'argent des baleines placée à l'achat, heure par heure.</p><div class="box" id="bl-hist"></div></div>
    <div class="section" id="bl-test"></div>
    <div class="section"><h2>Comment la liste est faite</h2><div class="box" id="bl-method"></div></div></div>`;
  el.addEventListener('pointerdown', () => { live.lastTouch = Date.now(); }, { passive: true });
  el.addEventListener('click', onClick);
  el.querySelector('#bl-test').innerHTML = testBlock();
}

function onClick(e) {
  // Lien vers une fiche : on retient d'où on part pour y revenir au retour.
  const go = e.target.closest('a[href^="#baleines/"], [data-href]');
  if (go && $('bl-main') && !$('bl-main').hidden) {
    const from = go.closest('[data-from]');
    ui.from = from ? `[data-from="${from.dataset.from}"]` : null;
  }
  const row = e.target.closest('[data-href]');
  if (row && !e.target.closest('a, button')) { location.hash = row.dataset.href.slice(1); return; }
  const b = e.target.closest('[data-bl]');
  if (!b) return;
  const [kind, v] = b.dataset.bl.split(':');
  if (kind === 'open') {
    if (ui.open.has(v)) ui.open.delete(v); else ui.open.add(v);
    drawTraders();
    return;
  }
  if (kind === 'cper' || kind === 'tper') {
    ui[kind] = v;
    b.parentElement.querySelectorAll('.chip').forEach(c => c.setAttribute('aria-pressed', String(c === b)));
    const box = $('bl-d-chart');
    if (box) box.innerHTML = skeleton('Chargement…', 'chart');
    if (kind === 'cper') coinChart(ui.view.coin, helpers(), v);
    else traderChart(data.traders.find(t => t.id === ui.view.id), helpers(), v);
    return;
  }
  if (kind === 'dall') { ui.dAll = !ui.dAll; drawDetail(true); return; }
  if (kind === 'fills') { ui.fillsAll = !ui.fillsAll; traderFills(data.traders.find(t => t.id === ui.view.id), helpers()); return; }
  if (kind === 'filter') { ui.filter = v; drawTraders(); return; }
  if (kind === 'pairs') { ui.pairsAll = !ui.pairsAll; drawPairs(); return; }
  if (kind === 'traders') { ui.tradersAll = !ui.tradersAll; drawTraders(); return; }
  if (kind === 'moves') { ui.movesAll = !ui.movesAll; drawMoves(); return; }
  if (kind === 'hist') { ui.hist = Number(v); drawHistory(); return; }
  if (kind === 'notif') { askNotif(); return; }
  if (kind === 'dismiss') { live.alerts = []; drawAlert(); }
}

function drawAll() {
  if (!$('bl-status')) return;
  if (ui.view && ui.view.kind !== 'main') { drawDetail(true); return; }
  drawLive(true);
  drawHistory();
  $('bl-method').innerHTML = methodBlock();
}

// Toutes les secondes : état du direct, résumé, cryptos principales ; les tableaux toutes les 5 s (et pas pendant un toucher).
function drawLive(force = false) {
  if (!$('bl-status') || !location.hash.startsWith('#baleines')) return;
  if (ui.view && ui.view.kind !== 'main') { drawDetail(force); return; }
  const traders = current();
  const agg = aggregate(traders);
  $('bl-status').innerHTML = statusLine();
  $('bl-hero').innerHTML = hero(agg);
  $('bl-coins').innerHTML = MAIN_COINS.map(c => coinTile(c, agg)).join('');
  if (force || (Date.now() - live.lastTables > 5000 && Date.now() - live.lastTouch > 1500)) {
    live.lastTables = Date.now();
    drawMoves();
    drawTop(traders);
    drawPairs(agg);
    drawTraders(traders);
  }
}

// ---------- Fiches (une crypto, un trader) ----------

// Ce dont les fiches ont besoin : positions du moment, prix, historique, mouvements et petites mises en forme.
function helpers(traders = current()) {
  const byId = new Map(data.traders.map(t => [t.id, t]));
  const seen = new Set();
  const moves = [...live.moves, ...(data.moves || [])].filter(m => {
    const k = `${m.id}:${m.coin}:${m.kind}:${m.to}`;
    if (seen.has(k) || !byId.has(m.id)) return false;
    seen.add(k);
    return true;
  });
  return {
    traders, agg: aggregate(traders), mids: live.mids, history: data.history || [], yesterday: yesterday(), moves, byId,
    usd, signedUsd, pc0, meter, sideTag, delta, secs,
    topAt: id => live.topAt.get(id), readAt: id => live.readAt.get(id),
    allRows: () => ui.dAll, cper: () => ui.cper, tper: () => ui.tper, fillsAll: () => ui.fillsAll,
  };
}

// Haut de fiche chaque seconde, tableaux toutes les 5 secondes (et pas pendant un toucher).
function drawDetail(force = false) {
  const v = ui.view;
  if (!v || v.kind === 'main' || !$('bl-d-head')) return;
  const h = helpers();
  if (v.kind === 'coin') {
    $('bl-d-head').innerHTML = coinHead(v.coin, h);
  } else {
    const t = h.traders.find(x => x.id === v.id);
    if (!t) return;
    $('bl-d-head').innerHTML = traderHead(t, h);
  }
  if (force || (Date.now() - live.lastTables > 5000 && Date.now() - live.lastTouch > 1500)) {
    live.lastTables = Date.now();
    if (v.kind === 'coin') coinTables(v.coin, h);
    else traderTables(h.traders.find(x => x.id === v.id), h);
  }
}

// ---------- Morceaux de page ----------

const usd = v => money(v).replace(/ /g, '\u00a0');
const signedUsd = v => `<span class="${v >= 0 ? 'up' : 'down'}">${v >= 0 ? '+' : '−'}${usd(Math.abs(v))}</span>`;
const pc0 = p => (p == null ? '—' : `${fmt(p, 0)}\u00a0%`);
const secs = t => {
  const s = Math.max(0, Math.round((Date.now() - t) / 1000));
  if (s < 60) return `il y a ${s}\u00a0s`;
  const m = Math.round(s / 60);
  return m < 60 ? `il y a ${m}\u00a0min` : `il y a ${Math.round(m / 60)}\u00a0h`;
};
// Barre achat / vente : vert = argent à l'achat, rouge = à la vente.
const meter = p => `<span class="bl-meter" role="img" aria-label="${p == null ? 'aucune position' : `${fmt(p, 0)} % à l'achat`}"><i style="width:${p == null ? 0 : p.toFixed(1)}%"></i></span>`;
const sideTag = sz => (sz > 0 ? '<span class="tag up">Long</span>' : '<span class="tag down">Short</span>');
const delta = (now, then) => {
  if (now == null || then == null) return '';
  const d = now - then;
  if (Math.abs(d) < 1) return '<span class="muted">pareil qu\'hier</span>';
  return `<span class="${d > 0 ? 'up' : 'down'}">${d > 0 ? '+' : '−'}${fmt(Math.abs(d), 0)}\u00a0point${Math.abs(d) >= 2 ? 's' : ''} ${d > 0 ? "vers l'achat" : 'vers la vente'} depuis hier</span>`;
};

function statusLine() {
  const n = data.traders.length;
  if (!live.on) return `<span class="bl-dot off"></span> Direct en pause · positions ${secs(live.sweepAt || Date.parse(data.generatedAt))}`;
  if (Date.now() < live.pausedUntil) return '<span class="bl-dot warn"></span> Hyperliquid demande de ralentir : reprise dans quelques secondes.';
  if (live.failed && !live.sweepAt) return `<span class="bl-dot warn"></span> Lecture en direct impossible pour l'instant. Positions de la dernière mise à jour du site (${secs(Date.parse(data.generatedAt))}).`;
  if (!live.sweepAt) return `<span class="bl-dot"></span> Lecture des ${n} traders en direct… <span class="muted">Positions de la dernière mise à jour du site en attendant.</span>`;
  const prices = live.mids && Date.now() - live.midsAt < 10_000 ? ' · prix à la seconde' : '';
  return `<span class="bl-dot on"></span> <b>En direct</b> · positions relues ${secs(live.sweepAt)}${prices}`;
}

function hero(agg) {
  const p = longPct(agg.L, agg.S);
  const y = yesterday();
  return `<div class="box bl-hero">
    <div class="bl-big"><b class="${p == null ? '' : p >= 55 ? 'up' : p <= 45 ? 'down' : ''}">${pc0(p)}</b> de leur argent parie sur la hausse</div>
    ${meter(p)}
    <p class="bl-line">Les baleines <b>${campWord(p)}</b>. Trader par trader : ${agg.nl} surtout à l'achat, ${agg.ns} surtout à la vente${agg.flat ? `, ${agg.flat} sans position` : ''}.</p>
    <p class="bl-line">${delta(p, rowPct(y))}</p>
    <div class="bl-kv"><span>À l'achat (long)<b class="up">${usd(agg.L)}</b></span><span>À la vente (short)<b class="down">${usd(agg.S)}</b></span><span>Gain en cours<b>${signedUsd(agg.upnl)}</b></span></div>
  </div>`;
}

function coinTile(coin, agg) {
  const c = agg.coins.find(x => x.coin === coin);
  const p = c ? longPct(c.L, c.S) : null;
  const mid = Number(live.mids?.[coin]) || null;
  return `<a class="box bl-coin bl-go" href="#baleines/${coin}" data-from="coin-${coin}" aria-label="${coin} : voir le détail des baleines">
    <div class="bl-ch"><b class="mono">${coin}</b>${mid ? `<span class="mono muted">${price(mid)}\u00a0$</span>` : ''}</div>
    <div class="bl-cp"><b class="${p == null ? '' : p >= 55 ? 'up' : p <= 45 ? 'down' : ''}">${pc0(p)}</b> à l'achat</div>
    ${meter(p)}
    <div class="bl-cs">${c ? `${c.nl} à l'achat · ${c.ns} à la vente · ${usd(c.L + c.S)} en jeu` : 'aucune baleine dessus'}</div>
    <div class="bl-cs">${HIST_COINS.includes(coin) ? delta(p, rowPct(yesterday(), coin)) : ''}</div>
    <span class="bl-arrow" aria-hidden="true">Détail ›</span>
  </a>`;
}

function drawAlert() {
  const el = $('bl-alert');
  if (!el) return;
  const a = live.alerts[0];
  el.innerHTML = a ? `<div class="box bl-new ${a.kind === 'close' ? '' : a.side === 'long' ? 'up' : 'down'}"><b>🐋 ${esc(a.name)} (n° ${a.rank})</b> ${esc(moveText(a))} <span class="muted">· ${secs(a.t)}</span>${live.alerts.length > 1 ? ` <span class="muted">· ${live.alerts.length - 1} autre${live.alerts.length > 2 ? 's' : ''} plus bas</span>` : ''}<button type="button" class="bl-x" data-bl="dismiss" aria-label="Fermer l'alerte">×</button></div>` : '';
}

async function askNotif() {
  if (typeof Notification === 'undefined') { ui.notifMsg = "Ce navigateur ne peut pas afficher de notifications. Sur iPhone, ajoute d'abord Dinexo à l'écran d'accueil (Partager → Sur l'écran d'accueil), ou utilise les alertes Discord."; drawTop(); return; }
  const on = wantsNotif();
  if (on) { try { localStorage.removeItem(NOTIFY); } catch { /* stockage indisponible */ } ui.notifMsg = ''; drawTop(); return; }
  const p = await Notification.requestPermission().catch(() => 'denied');
  if (p === 'granted') { try { localStorage.setItem(NOTIFY, '1'); } catch { /* stockage indisponible */ } ui.notifMsg = "C'est noté : tant que cette page est ouverte, une notification arrive à chaque nouvelle position des 3 meilleurs."; }
  else ui.notifMsg = 'Les notifications sont bloquées pour ce site dans ton navigateur.';
  drawTop();
}

function drawTop(traders = current()) {
  const el = $('bl-top');
  if (!el) return;
  const top = traders.slice(0, TOP_ALERT.n);
  const cards = top.map(t => {
    const coins = Object.entries(t.book?.coins || {}).sort((a, b) => b[1].val - a[1].val);
    const last = live.alerts.find(a => a.id === t.id) || live.moves.find(m => m.id === t.id) || (data.moves || []).find(m => m.id === t.id);
    const ws = live.topAt.get(t.id);
    return `<div class="box bl-top bl-go" data-href="#baleines/t/${t.id}" data-from="top-${t.id}">
      <div class="bl-ch"><b>${t.name ? `n° ${t.rank} · ${esc(t.name)}` : esc(traderName(t))}</b><span>${signedUsd(t.m)} <small class="muted">en 30 j</small></span></div>
      <div class="bl-cs">${ws ? `<span class="bl-dot on"></span> positions reçues ${secs(ws)}` : live.readAt.has(t.id) ? `relu ${secs(live.readAt.get(t.id))}` : 'en attente du direct'}</div>
      ${coins.length ? `<ul class="bl-pos">${coins.slice(0, 6).map(([c, p]) => `<li><b class="mono">${esc(c)}</b> ${sideTag(p.sz)} <span class="num">${usd(p.val)}</span> <span class="num">${signedUsd(p.upnl)}</span></li>`).join('')}</ul>${coins.length > 6 ? `<div class="bl-cs">+ ${coins.length - 6} autres positions</div>` : ''}` : '<div class="bl-cs">Aucune position ouverte.</div>'}
      ${last ? `<div class="bl-cs">Dernier mouvement : ${esc(moveText(last))} (${secs(last.t)})</div>` : ''}
      <a class="bl-arrow" href="#baleines/t/${t.id}">Voir le détail ›</a>
    </div>`;
  }).join('');
  el.innerHTML = `<div class="bl-coins">${cards}</div>
    <div class="bl-notif"><button type="button" class="bl-more" data-bl="notif">${wantsNotif() ? 'Arrêter les notifications' : 'Me prévenir sur cet appareil'}</button>
    <p class="bl-foot">${esc(ui.notifMsg || '')} Page fermée : les mêmes alertes arrivent sur le Discord de Dinexo, en général en moins de 10 minutes.</p></div>`;
}

function drawMoves() {
  const el = $('bl-moves');
  if (!el) return;
  const names = new Map(data.traders.map(t => [t.id, t]));
  const seen = new Set();
  // Les mouvements vus en direct d'abord, puis ceux relevés par le site ces 48 dernières heures.
  const list = [...live.moves, ...(data.moves || [])].filter(m => {
    const k = `${m.id}:${m.coin}:${m.kind}:${m.to}`;
    if (seen.has(k) || !names.has(m.id)) return false;
    seen.add(k);
    return true;
  });
  if (!list.length) { el.innerHTML = '<div class="empty">Aucun gros mouvement depuis l\'ouverture de la page. Ils s\'afficheront ici dès qu\'une baleine bouge.</div>'; return; }
  const shown = ui.movesAll ? list.slice(0, 60) : list.slice(0, 6);
  el.innerHTML = `<ul class="bl-moves">${shown.map(m => {
    const t = names.get(m.id);
    const cls = m.kind === 'close' || m.kind === 'cut' ? 'muted' : m.side === 'long' ? 'up' : 'down';
    return `<li data-from="mv-${m.id}-${m.coin}-${m.kind}"><span class="bl-when">${secs(m.t)}</span><span><a href="#baleines/t/${t.id}">${esc(traderName(t))}</a> <span class="${cls}">${esc(moveText(m))}</span></span></li>`;
  }).join('')}</ul>${list.length > 6 ? `<button type="button" class="bl-more" data-bl="moves">${ui.movesAll ? 'Voir moins' : `Voir les ${Math.min(60, list.length)} derniers`}</button>` : ''}`;
}

function drawPairs(agg = aggregate(current())) {
  const el = $('bl-pairs');
  if (!el) return;
  const list = agg.coins;
  const shown = ui.pairsAll ? list : list.slice(0, 12);
  el.innerHTML = `<div class="wrap"><table class="bl-table bl-click"><thead><tr><th class="l">Crypto</th><th>Baleines</th><th class="l">Part à l'achat</th><th>Long</th><th>Short</th><th>Levier moyen</th><th>Gain en cours</th></tr></thead><tbody>${
    shown.map(c => { const p = longPct(c.L, c.S); return `<tr data-href="#baleines/${encodeURIComponent(c.coin)}" data-from="pair-${esc(c.coin)}"><td class="l mono"><a href="#baleines/${encodeURIComponent(c.coin)}"><b>${esc(c.coin)}</b></a></td><td class="num">${c.n}<small class="muted bl-sub">${c.nl} à l'achat · ${c.ns} à la vente</small></td><td class="l"><span class="bl-pm">${meter(p)}<span class="num ${p >= 55 ? 'up' : p <= 45 ? 'down' : ''}">${pc0(p)}</span></span></td><td class="num up">${usd(c.L)}</td><td class="num down">${usd(c.S)}</td><td class="num">${c.lev ? `×${fmt(c.lev, 0)}` : '—'}</td><td class="num">${signedUsd(c.upnl)}</td></tr>`; }).join('')
  }</tbody></table></div>${list.length > 12 ? `<button type="button" class="bl-more" data-bl="pairs">${ui.pairsAll ? 'Voir moins' : `Voir les ${list.length} cryptos`}</button>` : ''}
  <p class="bl-foot">Long = parie sur la hausse. Short = parie sur la baisse. Levier : ×10 veut dire que le trader engage 10 fois l'argent qu'il a mis de côté pour cette position (gains et pertes 10 fois plus forts).</p>`;
}

const FILTERS = [['all', 'Tous'], ['long', 'Acheteurs'], ['short', 'Vendeurs'], ['flat', 'Sans position']];
function drawTraders(traders = current()) {
  const el = $('bl-traders');
  if (!el) return;
  const camp = t => { let l = 0, s = 0; for (const p of Object.values(t.book?.coins || {})) (p.sz > 0 ? (l += p.val) : (s += p.val)); return { l, s }; };
  const rows = traders.map(t => ({ t, ...camp(t) })).filter(({ l, s }) => ui.filter === 'all' || (ui.filter === 'flat' ? l + s === 0 : ui.filter === 'long' ? l + s > 0 && l >= s : l + s > 0 && s > l));
  const shown = ui.tradersAll || ui.filter !== 'all' ? rows : rows.slice(0, 15);
  el.innerHTML = `<div class="bl-filters">${FILTERS.map(([k, l]) => `<button type="button" class="chip" data-bl="filter:${k}" aria-pressed="${ui.filter === k}">${l}</button>`).join('')}</div>
  <div class="box bl-list">${shown.length ? shown.map(r => traderRow(r)).join('') : '<div class="empty">Personne dans ce groupe en ce moment.</div>'}</div>
  ${ui.filter === 'all' && rows.length > 15 ? `<button type="button" class="bl-more" data-bl="traders">${ui.tradersAll ? 'Voir moins' : `Voir les ${rows.length} traders`}</button>` : ''}`;
}

function traderRow({ t, l, s }) {
  const coins = Object.entries(t.book?.coins || {}).sort((a, b) => b[1].val - a[1].val);
  const open = ui.open.has(t.id);
  const net = l - s;
  const campTxt = l + s === 0 ? '<span class="muted">Sans position</span>' : `<span class="${net >= 0 ? 'up' : 'down'}">${net >= 0 ? 'Surtout à l\'achat' : 'Surtout à la vente'} · ${usd(Math.abs(net))}</span>`;
  const chips = coins.slice(0, 3).map(([c, p]) => `<span class="bl-chip ${p.sz > 0 ? 'up' : 'down'}">${esc(c)} ${p.sz > 0 ? 'L' : 'S'}</span>`).join('') + (coins.length > 3 ? `<span class="bl-chip">+${coins.length - 3}</span>` : '');
  const moved = t.prevRank && t.prevRank !== t.rank ? `<small class="${t.prevRank > t.rank ? 'up' : 'down'}">${t.prevRank > t.rank ? '▲' : '▼'}</small>` : '';
  return `<div class="bl-tr${open ? ' open' : ''}" data-from="tr-${t.id}">
    <button type="button" class="bl-th" data-bl="open:${t.id}" aria-expanded="${open}">
      <span class="bl-rank mono">${t.rank}${moved}</span>
      <span class="bl-who"><b>${esc(traderName(t))}</b><small class="mono muted">${shortAddr(t.id)}</small></span>
      <span class="bl-gain"><small class="muted">30 jours</small>${signedUsd(t.m)}</span>
      <span class="bl-camp">${campTxt}<span class="bl-chips">${chips}</span></span>
    </button>
    ${open ? traderCard(t, coins) : ''}
  </div>`;
}

function traderCard(t, coins) {
  const b = t.book;
  const lev = b?.av > 0 ? Object.values(b.coins).reduce((n, p) => n + p.val, 0) / b.av : null;
  const fav = topFavs(t.favs, 4);
  const read = live.readAt.get(t.id);
  return `<div class="bl-card">
    <div class="bl-kv">
      <span>Sur le compte<b>${usd(b?.av ?? t.av)}</b></span>
      <span>Gain 7 jours<b>${signedUsd(t.w)}</b></span>
      <span>Gain 24 h<b>${signedUsd(t.d)}</b></span>
      <span>Gain depuis le début<b>${signedUsd(t.at)}</b></span>
      <span>Levier réel<b>${lev == null ? '—' : `×${fmt(lev, 1)}`}</b></span>
    </div>
    ${coins.length ? `<div class="wrap flat"><table class="bl-table"><thead><tr><th class="l">Crypto</th><th class="l">Sens</th><th>Taille</th><th>Entrée</th><th>Prix</th><th>Gain en cours</th><th>Levier</th><th>Liquidation</th></tr></thead><tbody>${
      coins.map(([c, p]) => `<tr><td class="l mono"><b>${esc(c)}</b></td><td class="l">${sideTag(p.sz)}</td><td class="num">${usd(p.val)}</td><td class="num">${p.entry ? price(p.entry) : '—'}</td><td class="num">${price(p.mark)}</td><td class="num">${signedUsd(p.upnl)}</td><td class="num">${p.lev ? `×${p.lev}` : '—'}</td><td class="num">${p.liq ? price(p.liq) : '—'}</td></tr>`).join('')
    }</tbody></table></div>` : '<p class="bl-foot">Aucune position ouverte sur les cryptos en ce moment.</p>'}
    <p class="bl-foot">${fav.length ? `Paires favorites (où il passe le plus de temps) : <b>${fav.map(esc).join(', ')}</b>. ` : ''}${t.subs ? `Positions réparties sur ${t.subs + 1} comptes (compte principal et sous-comptes), additionnées ici. ` : ''}${read ? `Relu ${secs(read)}.` : ''}
    <a href="https://app.hyperliquid.xyz/explorer/address/${esc(t.id)}" target="_blank" rel="noopener">Voir le compte sur Hyperliquid ↗</a></p>
    <a class="bl-more" href="#baleines/t/${t.id}" data-from="tr-${t.id}">Fiche complète : courbe de gain et derniers ordres ›</a>
  </div>`;
}

// Courbe de la part à l'achat : toutes les baleines et le bitcoin.
function drawHistory() {
  const el = $('bl-hist');
  if (!el) return;
  const now = hourNow();
  const h = (data.history || []).filter(r => r[0] > now - ui.hist * 24);
  const tabs = `<div class="bl-filters">${[[1, '24 h'], [7, '7 jours'], [30, '30 jours']].map(([d, l]) => `<button type="button" class="chip" data-bl="hist:${d}" aria-pressed="${ui.hist === d}">${l}</button>`).join('')}</div>`;
  if (h.length < 2) { el.innerHTML = `${tabs}<div class="empty">La courbe se remplit à chaque mise à jour du site (environ toutes les heures). Reviens dans quelques heures.</div>`; return; }
  const W = 640, H = 200, P = { l: 34, r: 10, t: 10, b: 22 };
  const x0 = h[0][0], x1 = h.at(-1)[0];
  const X = x => P.l + ((x - x0) / Math.max(1, x1 - x0)) * (W - P.l - P.r);
  const Y = y => P.t + (1 - y / 100) * (H - P.t - P.b);
  const line = coin => h.map(r => [r[0], rowPct(r, coin)]).filter(([, v]) => v != null).map(([x, v], i) => `${i ? 'L' : 'M'}${X(x).toFixed(1)},${Y(v).toFixed(1)}`).join('');
  const day = x => new Date(x * HOUR).toLocaleString('fr-FR', ui.hist === 1 ? { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris' } : { day: 'numeric', month: 'short', timeZone: 'Europe/Paris' });
  const ticks = [0, 0.5, 1].map(f => x0 + f * (x1 - x0));
  el.innerHTML = `${tabs}<svg class="bl-chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Part de l'argent des baleines à l'achat, en %">
    ${[0, 25, 50, 75, 100].map(v => `<line x1="${P.l}" x2="${W - P.r}" y1="${Y(v)}" y2="${Y(v)}" class="${v === 50 ? 'mid' : 'grid'}"/><text x="${P.l - 6}" y="${Y(v) + 4}" text-anchor="end">${v}\u00a0%</text>`).join('')}
    ${ticks.map((x, i) => `<text x="${X(x)}" y="${H - 6}" text-anchor="${['start', 'middle', 'end'][i]}">${day(x)}</text>`).join('')}
    <path d="${line('BTC')}" class="l2"/><path d="${line(null)}" class="l1"/>
  </svg>
  <div class="bl-legend"><span><i class="l1"></i>Toutes les cryptos</span><span><i class="l2"></i>Bitcoin</span><span class="muted">Au-dessus de 50 % : plus d'argent à l'achat qu'à la vente.</span></div>`;
}

// Le test honnête : labo du 18 décembre 2026 (90 jours, du 19 septembre au 17 décembre). À chaque date, on a pris les 50 meilleurs
// des 30 jours d'avant (sans regarder le futur), retrouvé leurs positions passées et regardé le prix 1, 3 et 7 jours après.
function testBlock() {
  return `<h2>Est-ce que suivre les baleines marche ?</h2>
  <div class="box bl-test">
    <p><b>Non, pas mieux que la tendance.</b> On a testé sur 90 jours (19 septembre – 17 décembre 2026) : chaque jour, on a pris les 50 meilleurs traders du mois d'avant, retrouvé leurs positions de ce jour-là, puis regardé le prix 7 jours plus tard, sur BTC, ETH, SOL et HYPE.</p>
    <p>Les baleines étaient vendeuses presque tout le temps et le marché a baissé. Leur camp a eu raison 74 % du temps à 7 jours… mais vendre tous les jours, sans rien regarder, avait raison 79 % du temps. À 1 jour, c'est 54 % contre 53 % : du pile ou face.</p>
    <p>Quand leur camp bouge d'un jour à l'autre, ça ne dit rien sur la suite du prix. Et le résultat change d'une moitié de la période à l'autre.</p>
    <p class="muted">À savoir : on n'a pu tester que les traders encore gagnants aujourd'hui, ce qui avantage les baleines. Une partie de leurs positions anciennes a dû être reconstruite à partir de leurs ordres. Un trader peut aussi avoir d'autres comptes ou se couvrir ailleurs : on n'en voit qu'une partie. Cette page sert à voir ce que font les gros, pas à savoir où va le prix.</p>
  </div>`;
}

function methodBlock() {
  const r = data.rules || {};
  const x = data.excluded || {};
  const items = [
    `On part du classement public d'Hyperliquid (${fmt(data.board || 0)} comptes) et on garde les ${data.traders.length} qui ont le plus gagné ces 30 derniers jours.`,
    `On écarte les coffres (argent géré pour d'autres, dont le teneur de marché d'Hyperliquid) : ${x.coffre ?? 0}.`,
    `On écarte les robots et teneurs de marché, qui échangent plus de ${r.maxTurnover ?? 300} fois l'argent de leur compte dans le mois : ${x.robot ?? 0}.`,
    `On écarte les comptes perdants depuis leur arrivée, même s'ils ont fait un bon mois : ${x.perdant ?? 0}. Et ceux qui ont gardé moins de ${money(r.minAccount ?? 100000)} : ${x.petit ?? 0}.`,
    `On écarte les comptes qui ont fait au moins ${fmt((r.luckyShare ?? 0.75) * 100, 0)} % du gain du mois d'un seul coup (en une demi-journée environ) : ${x.coup ?? 0}. Et ceux qui répartissent leur argent sur plus de ${r.maxActiveSubs ?? 15} sous-comptes, sans doute des fonds : ${x.fonds ?? 0}.`,
    `On écarte les comptes qui n'ont ni position ni ordre sur les cryptos depuis 30 jours, car leur gain vient d'ailleurs (argent placé dans des coffres, paris sur les actions…) : ${x.inactif ?? 0}.`,
    "Les sous-comptes d'un trader sont additionnés. Un achat et une vente sur la même crypto se compensent.",
    "Seules les cryptos sont comptées. Les paris sur les actions ou l'or, possibles aussi sur Hyperliquid, ne le sont pas.",
    `La liste est refaite environ toutes les heures (dernière fois ${secs(Date.parse(data.generatedAt))}). Les positions, elles, sont relues en direct depuis ton navigateur, environ toutes les ${Math.round(Math.max(MIN_SWEEP, (data.traders.reduce((n, t) => n + t.addrs.length, 0) * 2 / BUDGET) * 60_000) / 1000)} secondes, et les prix à la seconde.`,
  ];
  return `<ul class="bl-rules">${items.map(i => `<li>${i}</li>`).join('')}</ul>`;
}
