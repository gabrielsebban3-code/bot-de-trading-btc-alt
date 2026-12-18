// Onglet Marché : graphique en bougies japonaises (moteur Lightweight Charts de TradingView, gratuit, Apache 2.0).
// Bougies d'OKX lues en direct par le navigateur (1 h, 4 h, jour, semaine), la bougie en cours suit le prix toutes
// les 15 secondes. Volume et moyennes 50 / 200 sur le prix ; funding, open interest, Fear & Greed et stablecoins
// en panneaux dessous, sur le même axe du temps. Pincer ou molette pour zoomer, glisser pour se déplacer.
import { esc, fmt, money, price } from './format.js';
import { TFS, ageText, applyTick, bucket, lastPer, supplyCandles, fromDays, fromSiteFile, mergePages, pageCursors, parseFunding, parseOi, parseOkx, smaBars, tfOf, valueAt } from './mkchart-lib.js';
import { skeleton } from './skeleton.js';

const LWC_URL = 'https://cdn.jsdelivr.net/npm/lightweight-charts@5.2.1/dist/lightweight-charts.standalone.production.mjs';
const OKX = 'https://www.okx.com/api/v5';
const ASSETS = ['BTC', 'ETH', 'SOL'];
// Ce qu'on peut ajouter au graphique, dans l'ordre des boutons. Les 4 derniers ouvrent un panneau sous le prix.
const LAYERS = [
  ['vol', 'Volume'], ['ma50', 'Moyenne 50'], ['ma200', 'Moyenne 200'],
  ['funding', 'Funding'], ['oi', 'Open interest'], ['fng', 'Fear & Greed'], ['stables', 'Stablecoins'],
];
const PANES = ['funding', 'oi', 'fng', 'stables'];
const STORE = 'dinexo-mkchart';
const TICK_MS = 15_000;

const st = { sym: 'BTC', tf: 'd1', on: { vol: true, ma50: true, ma200: true, funding: false, oi: false, fng: false, stables: false } };
try { const s = JSON.parse(localStorage.getItem(STORE) || '{}'); Object.assign(st, s, { on: { ...st.on, ...s.on } }); } catch { /* stockage indisponible */ }
if (!ASSETS.includes(st.sym)) st.sym = 'BTC';
if (!TFS.some(t => t.key === st.tf)) st.tf = 'd1';
const save = () => { try { localStorage.setItem(STORE, JSON.stringify(st)); } catch { /* stockage indisponible */ } };

let root = null, site = null, lib = null, chart = null, view = null, timer = null, drawId = 0;
const cache = new Map();

const cssVar = (name, fb) => getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fb;
const alpha = (c, a) => (c.startsWith('#') && c.length === 7 ? `${c}${Math.round(a * 255).toString(16).padStart(2, '0')}` : c);
const sec = t => Math.floor(t / 1000);
const pctTxt = r => `${r > 0 ? '+' : r < 0 ? '−' : ''}${fmt(Math.abs(r) * 100, Math.abs(r) < 0.1 ? 2 : 1)} %`;
const fundTxt = v => `${v >= 0 ? '+' : '−'}${fmt(Math.abs(v), 4)} %`;
const big = n => (n == null ? '—' : money(n));
// Heures à Paris pour le 1 h et le 4 h ; dates en UTC pour le jour et la semaine (une bougie = un jour UTC).
const when = (t, tf) => new Date(t).toLocaleString('fr-FR', tf.time
  ? { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris' }
  : tf.key === 'w1' ? { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }
    : { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

async function loadLib() {
  lib ??= globalThis.LightweightCharts ? Promise.resolve(globalThis.LightweightCharts) : import(/* @vite-ignore */ LWC_URL);
  return lib;
}

const okx = async path => {
  const j = await fetch(`${OKX}${path}`, { cache: 'no-store' }).then(r => r.json());
  if (j?.code !== '0' || !Array.isArray(j.data)) throw new Error(j?.msg || 'OKX');
  return j.data;
};

// Bougies d'OKX (marché au comptant <SYM>-USDT), plusieurs pages en parallèle. Si OKX ne répond pas :
// le fichier du site (refait environ toutes les heures), sans le 1 h.
async function candles(sym, tf) {
  const key = `${sym}|${tf.key}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < 300_000) return hit.d;
  const inst = encodeURIComponent(`${sym}-USDT`);
  let d;
  try {
    const pages = await Promise.all(pageCursors(Date.now(), tf).map(after => okx(after == null
      ? `/market/candles?instId=${inst}&bar=${tf.bar}&limit=300`
      : `/market/history-candles?instId=${inst}&bar=${tf.bar}&limit=300&after=${after}`).then(parseOkx).catch(() => (after == null ? Promise.reject(new Error('OKX')) : []))));
    d = { bars: mergePages(pages), live: true, at: Date.now() };
  } catch {
    const raw = await fetch(`data/paire/${encodeURIComponent(sym)}.json`, { cache: 'no-cache' }).then(r => (r.ok ? r.json() : null)).catch(() => null);
    d = { bars: fromSiteFile(raw, tf.key), live: false, at: raw?.generatedAt ? Date.parse(raw.generatedAt) : null };
  }
  if (d.bars.length) cache.set(key, { at: Date.now(), d });
  return d;
}

// Funding et open interest de la crypto choisie (perpétuel OKX), quelques mois d'historique.
async function funding(sym) {
  const key = `${sym}|funding`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < 600_000) return hit.d;
  const inst = encodeURIComponent(`${sym}-USDT-SWAP`);
  let rows = [], after = '';
  for (let k = 0; k < 4; k++) {
    const page = await okx(`/public/funding-rate-history?instId=${inst}&limit=100${after}`).catch(() => []);
    if (!page.length) break;
    rows = rows.concat(page);
    after = `&after=${page.at(-1).fundingTime}`;
  }
  const d = parseFunding(rows);
  cache.set(key, { at: Date.now(), d });
  return d;
}

async function openInterest(sym, tf) {
  const key = `${sym}|oi|${tf.oi}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < 300_000) return hit.d;
  const inst = encodeURIComponent(`${sym}-USDT-SWAP`);
  let rows = [], end = '';
  for (let k = 0; k < (tf.oi === '1D' ? 5 : 4); k++) {
    const page = await okx(`/rubik/stat/contracts/open-interest-history?instId=${inst}&period=${tf.oi}&limit=100${end}`).catch(() => []);
    if (!page.length) break;
    rows = rows.concat(page);
    end = `&end=${Number(page.at(-1)[0]) - 1}`;
  }
  const d = parseOi(rows);
  cache.set(key, { at: Date.now(), d });
  return d;
}

// ---------- Squelette ----------

const chip = (group, key, label, on) => `<button type="button" class="chip" data-${group}="${key}" aria-pressed="${on}">${label}</button>`;

function shell() {
  return `<div class="mc-top">
      <div class="tools" role="group" aria-label="Crypto">${ASSETS.map(s => chip('sym', s, s, s === st.sym)).join('')}</div>
      <div class="mc-btns">
        <button type="button" class="jb-ico" data-act="fit" title="Revenir à la vue de départ" aria-label="Revenir à la vue de départ">⟲</button>
        <button type="button" class="jb-ico" data-act="full" title="Plein écran" aria-label="Plein écran">⤢</button>
      </div>
    </div>
    <div class="tools" role="group" aria-label="Durée d'une bougie"><span class="mc-lab">Une bougie =</span>${TFS.map(t => chip('tf', t.key, t.label, t.key === st.tf)).join('')}</div>
    <div class="tools mc-layers" role="group" aria-label="Ajouter au graphique">${LAYERS.map(([k, l]) => chip('on', k, `<i class="key k-${k}"></i>${l}`, Boolean(st.on[k]))).join('')}</div>
    <p class="mc-status" aria-live="polite"></p>
    <div class="mc-read"></div>
    <div class="mc-chart" role="img" aria-label="Graphique en bougies">${skeleton('Chargement des bougies…', 'chart')}</div>
    <p class="mc-hint">Pince l'écran (ou utilise la molette) pour zoomer, fais glisser pour remonter dans le temps. Touche une bougie pour lire ses chiffres au-dessus du graphique. Bougie verte : le prix a monté pendant la bougie ; rouge : il a baissé. La dernière bougie n'est pas finie : elle suit le prix en direct.</p>
    <details class="mc-help"><summary>Que veulent dire les ajouts ?</summary><ul>
      <li><b>Volume</b> : combien de dollars ont été échangés pendant chaque bougie. Une forte hausse avec beaucoup de volume est plus solide qu'avec peu.</li>
      <li><b>Moyenne 50 et Moyenne 200</b> : le prix moyen des 50 (ou 200) dernières bougies. En bougies d'un jour, au-dessus de la moyenne 200, la tendance de fond est haussière ; en dessous, baissière.</li>
      <li><b>Funding</b> : ce que paient les acheteurs à levier aux vendeurs (ou l'inverse) toutes les 8 heures sur OKX. Très positif : trop de monde parie à la hausse. Négatif : les vendeurs paient.</li>
      <li><b>Open interest</b> : la valeur des paris à levier encore ouverts sur OKX. S'il chute d'un coup, des positions viennent d'être liquidées.</li>
      <li><b>Fear &amp; Greed</b> : l'humeur du marché crypto, de 0 (peur extrême) à 100 (euphorie). Un chiffre par jour.</li>
      <li><b>Stablecoins</b> : l'argent en dollars numériques prêt à acheter de la crypto. Les bougies partent d'une ligne zéro : vers le haut en vert quand de l'argent entre sur le marché crypto, vers le bas en rouge quand il sort. En vue Semaine, une bougie = une semaine ; sinon, une bougie = un jour (la source ne donne qu'un chiffre par jour).</li>
    </ul><p class="muted">Funding et open interest sont ceux de la crypto choisie, sur OKX seulement, avec quelques mois d'historique. Fear &amp; Greed et stablecoins concernent tout le marché.</p></details>`;
}

export function mountMkChart(el, marche) {
  site = marche;
  if (root !== el) {
    root = el;
    root.innerHTML = shell();
    root.addEventListener('click', onClick);
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && root.classList.contains('full')) toggleFull(); });
    document.addEventListener('visibilitychange', () => { if (!document.hidden) tick(); });
    new MutationObserver(() => { if (chart) draw(); }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    let lastH = 0;
    new ResizeObserver(() => { const h = root.querySelector('.mc-chart')?.clientHeight; if (chart && h && h !== lastH) { lastH = h; setPaneHeights(); requestAnimationFrame(() => requestAnimationFrame(placeLabels)); } }).observe(root.querySelector('.mc-chart'));
    clearInterval(timer);
    timer = setInterval(tick, TICK_MS);
    setInterval(status, 5_000);
  }
  draw();
}

function sync() {
  for (const b of root.querySelectorAll('[data-sym]')) b.setAttribute('aria-pressed', String(b.dataset.sym === st.sym));
  for (const b of root.querySelectorAll('[data-tf]')) b.setAttribute('aria-pressed', String(b.dataset.tf === st.tf));
  for (const b of root.querySelectorAll('[data-on]')) b.setAttribute('aria-pressed', String(Boolean(st.on[b.dataset.on])));
}

function onClick(e) {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.sym) { st.sym = b.dataset.sym; save(); sync(); draw(); }
  else if (b.dataset.tf) { st.tf = b.dataset.tf; save(); sync(); draw(); }
  else if (b.dataset.on) {
    const k = b.dataset.on;
    st.on[k] = !st.on[k];
    save(); sync();
    // Volume et moyennes : on montre ou on cache. Un panneau : il faut redessiner.
    if (PANES.includes(k)) draw(); else applyLayers();
  } else if (b.dataset.act === 'fit') fit();
  else if (b.dataset.act === 'full') toggleFull();
}

function toggleFull() {
  const on = root.classList.toggle('full');
  document.body.classList.toggle('jb-locked', on);
  const b = root.querySelector('[data-act="full"]');
  b.textContent = on ? '✕' : '⤢';
  b.setAttribute('aria-label', on ? 'Fermer le plein écran' : 'Plein écran');
  sizeBox();
}

// Hauteur : le prix garde au moins 300 px sur téléphone, chaque panneau ajoute 90 px.
function sizeBox() {
  const box = root.querySelector('.mc-chart');
  const n = view?.panes.length || 0;
  const wide = innerWidth >= 700;
  const base = root.classList.contains('full') ? Math.max(320, innerHeight * 0.62 - n * 90) : wide ? 440 : 320;
  box.style.height = `${Math.round(base + n * (wide ? 110 : 90))}px`;
  if (chart && view) requestAnimationFrame(() => { setPaneHeights(); requestAnimationFrame(() => requestAnimationFrame(placeLabels)); });
}

// ---------- Dessin ----------

async function draw() {
  const id = ++drawId;
  const tf = tfOf(st.tf);
  const box = root.querySelector('.mc-chart');
  const wanted = PANES.filter(k => st.on[k]);
  let d, L, extra;
  try {
    [d, L, extra] = await Promise.all([candles(st.sym, tf), loadLib(), Promise.all(wanted.map(k => paneData(k, tf)))]);
  } catch {
    d = null;
  }
  if (id !== drawId) return; // un autre choix a été fait entre-temps
  if (!d?.bars?.length || !L) {
    chart?.remove(); chart = null; view = null;
    box.innerHTML = `<div class="empty">${tf.key === 'h1' ? "Les bougies d'une heure viennent directement d'OKX, qui ne répond pas pour le moment. Essaie 4 h ou Jour." : 'Graphique indisponible pour le moment. Réessaie dans une minute.'}</div>`;
    status();
    return;
  }
  const col = {
    up: cssVar('--up', '#16a34a'), down: cssVar('--down', '#dc2626'), acc: cssVar('--accent', '#f97316'),
    fg: cssVar('--fg', '#111'), fg2: cssVar('--fg2', '#444'), muted: cssVar('--muted', '#777'), line: cssVar('--line', '#ddd'),
    ma50: cssVar('--s-ma50', '#3b82f6'), ma200: cssVar('--s-ma200', '#f97316'),
  };
  chart?.remove();
  box.innerHTML = '';
  const fr = (t, o) => new Date(t * 1000).toLocaleString('fr-FR', { timeZone: tf.time ? 'Europe/Paris' : 'UTC', ...o });
  chart = L.createChart(box, {
    autoSize: true,
    layout: { background: { color: 'transparent' }, textColor: col.muted, fontFamily: getComputedStyle(document.body).fontFamily, attributionLogo: true,
      panes: { separatorColor: col.line, separatorHoverColor: alpha(col.acc, 0.3), enableResize: false } },
    grid: { vertLines: { visible: false }, horzLines: { color: alpha(col.line, 0.6) } },
    rightPriceScale: { borderVisible: false, scaleMargins: { top: 0.08, bottom: st.on.vol ? 0.2 : 0.06 } },
    timeScale: { borderVisible: false, timeVisible: tf.time, secondsVisible: false, rightOffset: 6, minBarSpacing: 0.5,
      tickMarkFormatter: (t, type) => (type === 0 ? fr(t, { year: 'numeric' }) : type === 1 ? fr(t, { month: 'short' }) : type === 2 ? fr(t, { day: 'numeric', month: 'short' }) : fr(t, { hour: '2-digit', minute: '2-digit' })) },
    crosshair: { mode: 0 },
    localization: { locale: 'fr-FR', timeFormatter: t => when(t * 1000, tf) },
    handleScale: { axisPressedMouseMove: true, pinch: true, mouseWheel: true },
    handleScroll: { pressedMouseMove: true, horzTouchDrag: true, vertTouchDrag: false, mouseWheel: false },
  });
  const bars = d.bars;
  const T = b => sec(b.t);
  const vol = chart.addSeries(L.HistogramSeries, { priceScaleId: 'vol', lastValueVisible: false, priceLineVisible: false, priceFormat: { type: 'volume' } });
  chart.priceScale('vol').applyOptions({ scaleMargins: { top: 0.84, bottom: 0 }, visible: false });
  vol.setData(bars.map(b => volBar(b, col, T)));
  const cdl = chart.addSeries(L.CandlestickSeries, {
    upColor: col.up, downColor: col.down, borderVisible: false, wickUpColor: col.up, wickDownColor: col.down,
    priceFormat: { type: 'custom', formatter: price, minMove: 1e-8 }, priceLineColor: col.fg2,
  });
  cdl.setData(bars.map(b => candle(b, col, T)));
  const maLine = (n, color) => {
    const s = chart.addSeries(L.LineSeries, { color, lineWidth: 2, lastValueVisible: false, priceLineVisible: false, crosshairMarkerVisible: false });
    const v = smaBars(bars, n);
    s.setData(bars.map((b, k) => (v[k] == null ? { time: T(b) } : { time: T(b), value: v[k] })));
    return { s, v, n };
  };
  const ma50 = maLine(50, col.ma50), ma200 = maLine(200, col.ma200);
  // Panneaux sous le prix, un par ajout coché, dans l'ordre des boutons.
  const panes = [];
  wanted.forEach((k, i) => {
    const pts = extra[i];
    if (!pts?.length) { panes.push({ k, pts: [], empty: true }); return; }
    const idx = panes.filter(p => !p.empty).length + 1;
    const spec = PANE_SPEC[k];
    const common = { lastValueVisible: true, priceLineVisible: false, priceFormat: { type: 'custom', formatter: spec.fmt, minMove: spec.minMove } };
    const first = bars[0].t;
    const shown = pts.filter(p => p[0] >= first - tf.ms);
    let s;
    if (k === 'stables') {
      s = chart.addSeries(L.CandlestickSeries, { ...common,
        upColor: col.up, downColor: col.down, borderVisible: false, wickUpColor: col.up, wickDownColor: col.down }, idx);
      // Chaque bougie part de la ligne zéro : vers le haut (verte) l'argent entré, vers le bas (rouge) l'argent sorti.
      s.setData(shown.map(([t, f]) => ({ time: sec(t), open: 0, high: Math.max(0, f), low: Math.min(0, f), close: f })));
      s.createPriceLine({ price: 0, color: col.muted, lineWidth: 1, lineStyle: 0, axisLabelVisible: false });
    } else if (k === 'funding') {
      // Funding : une ligne, verte au-dessus de zéro et rouge en dessous, avec un léger fondu.
      s = chart.addSeries(L.BaselineSeries, { ...common, baseValue: { type: 'price', price: 0 }, lineWidth: 2, crosshairMarkerVisible: false,
        topLineColor: col.up, topFillColor1: alpha(col.up, 0.25), topFillColor2: alpha(col.up, 0.02),
        bottomLineColor: col.down, bottomFillColor1: alpha(col.down, 0.02), bottomFillColor2: alpha(col.down, 0.25) }, idx);
      s.setData(shown.map(([t, v]) => ({ time: sec(t), value: v })));
    } else {
      s = chart.addSeries(L.LineSeries, { ...common, color: col.fg2, lineWidth: 2, lineType: k === 'fng' ? 1 : 0,
        ...(k === 'fng' ? { autoscaleInfoProvider: () => ({ priceRange: { minValue: 0, maxValue: 100 } }) } : {}) }, idx);
      s.setData(shown.map(([t, v]) => ({ time: sec(t), value: v })));
    }
    s.priceScale().applyOptions({ scaleMargins: { top: 0.18, bottom: 0.06 } });
    if (k === 'fng') for (const [v, c] of [[25, col.down], [75, col.up]]) s.createPriceLine({ price: v, color: alpha(c, 0.6), lineWidth: 1, lineStyle: 2, axisLabelVisible: false });
    if (k === 'funding') s.createPriceLine({ price: 0, color: col.line, lineWidth: 1, lineStyle: 0, axisLabelVisible: false });
    panes.push({ k, pts: shown, s, idx, from: shown[0]?.[0] });
  });
  view = { L, tf, sym: st.sym, bars, d, col, T, cdl, vol, ma50, ma200, panes: panes.filter(p => !p.empty), skipped: panes.filter(p => p.empty).map(p => p.k) };
  sizeBox();
  applyLayers();
  fit();
  chart.subscribeCrosshairMove(p => readout(p?.time != null ? indexOf(p.time) : null));
  chart.timeScale().subscribeVisibleLogicalRangeChange(() => placeLabels());
  readout(null);
  status();
}

const PANE_SPEC = {
  funding: { title: s => `Funding ${s} (% toutes les 8 h)`, fmt: fundTxt, minMove: 1e-6 },
  oi: { title: s => `Open interest ${s} (OKX)`, fmt: big, minMove: 1 },
  fng: { title: () => 'Fear & Greed (0 = peur, 100 = euphorie)', fmt: v => fmt(v, 0), minMove: 1 },
  stables: { title: () => 'Stablecoins : entrées (vert) et sorties (rouge)', fmt: v => `${v > 0 ? '+' : v < 0 ? '−' : ''}${big(Math.abs(v))}`, minMove: 1 },
};

async function paneData(k, tf) {
  if (k === 'funding') return bucket(await funding(st.sym).catch(() => []), tf.ms);
  if (k === 'oi') return lastPer(await openInterest(st.sym, tf).catch(() => []), tf.ms);
  if (k === 'stables') return supplyCandles(fromDays(site?.series?.stables?.points), tf.key === 'w1').map(b => [b.t, b.c - b.o, b]);
  return lastPer(fromDays(site?.series?.[k]?.points), tf.ms);
}

// Hauteur voulue de chaque panneau : le prix prend tout ce qui reste.
function paneHeights() {
  const n = chart?.panes?.().length || 1;
  const h = root.querySelector('.mc-chart').clientHeight - (chart.timeScale().height() || 28);
  const small = innerWidth >= 700 ? 110 : 90;
  return Array.from({ length: n }, (_, i) => (i === 0 ? Math.max(200, h - (small + 1) * (n - 1)) : small));
}

function setPaneHeights() {
  const ps = chart?.panes?.() || [];
  if (ps.length < 2) return;
  const hs = paneHeights();
  ps.forEach((p, i) => p.setHeight(hs[i]));
}

// Nom de chaque panneau, en haut à gauche de celui-ci.
function placeLabels() {
  const box = root.querySelector('.mc-chart');
  if (!box || !chart || !view) return;
  box.querySelectorAll('.mc-pane').forEach(n => n.remove());
  const hs = chart.panes().map(p => p.getHeight());
  let top = 0;
  hs.forEach((ph, i) => {
    if (i > 0) {
      const pane = view.panes.find(x => x.idx === i);
      if (pane) {
        const n = document.createElement('span');
        n.className = 'mc-pane';
        n.style.top = `${top + 4}px`;
        n.textContent = PANE_SPEC[pane.k].title(view.sym);
        box.appendChild(n);
      }
    }
    top += ph + 1;
  });
}

const candle = (b, col, T) => {
  const bar = { time: T(b), open: b.o, high: b.h, low: b.l, close: b.c };
  if (b.closed) return bar;
  // Bougie en cours : un peu plus pâle, elle bouge encore.
  const c = alpha(b.c >= b.o ? col.up : col.down, 0.55);
  return { ...bar, color: c, wickColor: c };
};
const volBar = (b, col, T) => ({ time: T(b), value: b.v || 0, color: alpha(b.c >= b.o ? col.up : col.down, b.closed ? 0.35 : 0.2) });

function applyLayers() {
  if (!view) return;
  view.vol.applyOptions({ visible: Boolean(st.on.vol) });
  view.ma50.s.applyOptions({ visible: Boolean(st.on.ma50) });
  view.ma200.s.applyOptions({ visible: Boolean(st.on.ma200) });
  chart.priceScale('right', 0).applyOptions({ scaleMargins: { top: 0.08, bottom: st.on.vol ? 0.2 : 0.06 } });
  readout(null);
}

// Vue de départ : les dernières semaines en 1 h, quelques mois en jour, etc.
function fit() {
  if (!view) return;
  const { bars, tf } = view;
  const from = Math.max(bars[0].t, bars.at(-1).t - tf.view);
  chart.timeScale().setVisibleRange({ from: sec(from), to: sec(bars.at(-1).t) });
  chart.timeScale().applyOptions({ rightOffset: 6 });
}

const indexOf = time => {
  const bars = view.bars;
  let lo = 0, hi = bars.length - 1;
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (sec(bars[m].t) <= time) lo = m; else hi = m - 1; }
  return lo;
};

// Ligne au-dessus du graphique : la bougie touchée (ou la dernière) et la valeur de chaque ajout à ce moment.
function readout(k) {
  const el = root.querySelector('.mc-read');
  if (!view || !el) return;
  const { bars, tf, ma50, ma200 } = view;
  const i = k ?? bars.length - 1;
  const b = bars[i];
  const ch = i ? b.c / bars[i - 1].c - 1 : null;
  const item = (cls, label, v) => `<span class="${cls}">${label} <i>${v}</i></span>`;
  const parts = [
    item('', 'Ouverture', price(b.o)), item('', 'Plus haut', price(b.h)), item('', 'Plus bas', price(b.l)),
    `<span>${b.closed ? 'Clôture' : 'Prix'} <i>${price(b.c)}</i>${ch != null ? ` <i class="${ch >= 0 ? 'up' : 'down'}">${pctTxt(ch)}</i>` : ''}</span>`,
  ];
  if (st.on.vol) parts.push(item('', 'Volume', big(b.v)));
  if (st.on.ma50 && ma50.v[i] != null) parts.push(item('m50', 'Moy. 50', price(ma50.v[i])));
  if (st.on.ma200 && ma200.v[i] != null) parts.push(item('m200', 'Moy. 200', price(ma200.v[i])));
  for (const p of view.panes) {
    const v = valueAt(p.pts, b.t + (b.closed ? tf.ms - 1 : 0));
    const label = { funding: 'Funding', oi: 'Open interest', fng: 'Fear & Greed', stables: tf.key === 'w1' ? 'Stablecoins (semaine)' : 'Stablecoins (jour)' }[p.k];
    parts.push(item('', label, v == null ? '—' : PANE_SPEC[p.k].fmt(v)));
  }
  el.classList.toggle('touch', k != null);
  el.innerHTML = `<b>${esc(view.sym)} · ${esc(when(b.t, tf))}${b.closed ? '' : ' <span class="tag acc">en cours</span>'}</b>${parts.join('')}`;
}

// Fraîcheur, dite simplement : en direct, ou bougies du site avec leur âge.
function status() {
  const el = root?.querySelector('.mc-status');
  if (!el) return;
  if (!view) { el.textContent = ''; return; }
  const { d } = view;
  const age = d.at ? Date.now() - d.at : null;
  const skipped = view.skipped.length ? ` ${view.skipped.map(k => LAYERS.find(l => l[0] === k)[1]).join(', ')} : pas de données pour le moment.` : '';
  if (d.live && age != null && age < 90_000) el.innerHTML = `<span class="mc-dot"></span>En direct · prix OKX ${ageText(age)}.${esc(skipped)}`;
  else if (d.live) el.innerHTML = `<span class="mc-dot off"></span>Prix OKX ${age != null ? ageText(age) : ''} : la mise à jour reprend dès que la page est ouverte.${esc(skipped)}`;
  else el.innerHTML = `<span class="mc-dot off"></span>OKX ne répond pas : bougies du site${age != null ? `, mises à jour ${ageText(age)}` : ''}.${esc(skipped)}`;
}

// Toutes les 15 secondes : les 2 dernières bougies d'OKX. La bougie en cours bouge ; une nouvelle bougie s'ajoute.
async function tick() {
  if (!view || !chart || document.hidden || !view.d.live) return;
  if (!root.offsetParent && !root.classList.contains('full')) return; // onglet Marché pas affiché
  const { sym, tf } = view;
  let fresh;
  try { fresh = parseOkx(await okx(`/market/candles?instId=${encodeURIComponent(`${sym}-USDT`)}&bar=${tf.bar}&limit=2`)); } catch { status(); return; }
  if (!view || view.sym !== sym || view.tf !== tf) return;
  const { bars, col, T, cdl, vol, ma50, ma200 } = view;
  const what = applyTick(bars, fresh);
  if (!what) return;
  view.d.at = Date.now();
  for (const m of [ma50, ma200]) m.v = smaBars(bars, m.n);
  const from = what === 'new' ? bars.length - 2 : bars.length - 1;
  for (let k = from; k < bars.length; k++) {
    cdl.update(candle(bars[k], col, T));
    vol.update(volBar(bars[k], col, T));
    for (const m of [ma50, ma200]) m.s.update(m.v[k] == null ? { time: T(bars[k]) } : { time: T(bars[k]), value: m.v[k] });
  }
  if (!root.querySelector('.mc-read')?.classList.contains('touch')) readout(null);
  status();
}

