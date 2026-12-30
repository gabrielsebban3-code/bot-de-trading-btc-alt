// Point d'entrée : navigation, chargement des données, watchlist et ticker.
import { esc, fmt, pct, price } from './format.js';
import { initProjects, renderProject } from './projects.js';
import { initSetups, setupsUnavailable } from './setups.js';
import { renderSetup } from './trade.js';
import { focusNews, initNews, newsFocus, newsUnavailable } from './news.js';
import { starTitle, watchlist } from './watchlist.js';
import { initMarche, marcheUnavailable, renderIndicator } from './marche.js';
import { renderCrypto, setCryptoContext } from './crypto.js';
import { renderPaire } from './paire.js';
import { alertSymbols, initAccount, refreshAccount, setFeed, takeInvite } from './account.js';
import './heatmap.js';
import { setOutilsData, showTool } from './outils.js';
import { renderPlans } from './plans.js';
import { renderImpots } from './fiscal.js';
import { renderScanner } from './scanner.js';
import { onTier } from './premium.js';
import { inviteFromHash } from './invite.js';
import { renderAcademie } from './academie.js';
import { renderBourse } from './bourse.js';
import { watchFreshness } from './fresh.js';
import { animateDetails, animateWhenShown, cascadeFirst, closeTo, enablePressedState, openFrom, pulse, swapIcon } from './motion.js';

enablePressedState();
animateDetails();
for (const id of ['alert', 'toast', 'stale']) animateWhenShown(document.getElementById(id));

const $ = id => document.getElementById(id);
const CASCADE = { resume: ['focus', 'macro', 'resume-projects', 'resume-news'], marche: ['marche-top'], projets: ['projects-body'], setups: ['setups-radar', 'setups-grid'], actu: ['news-list'] };
const PAGES = ['resume', 'marche', 'projets', 'setups', 'actu', 'heatmap', 'outils', 'historique', 'scanner', 'impots', 'premium', 'academie', 'compte', 'bourse'];
// Actifs connus du site, par symbole : projets, marchés des setups, setup en jeu. Servent au ticker et à Mon compte.
const known = { projects: new Map(), assets: new Map(), live: new Map() };
const quotes = new Map(); // derniers prix OKX du ticker
const asked = new Map(); // heure de la dernière demande à OKX, par symbole
let ready = false;
let setupsReady = false;
let newsReady = false;
let marcheReady = false;

// Navigation par ancre : #resume, #projets, #projet/<id>…
let shown = null; // page affichée avant ce changement d'ancre
function route() {
  const [page, id] = location.hash.slice(1).split('/');
  const target = ['projet', 'setup', 'paire', 'indicateur', 'crypto'].includes(page) ? page : PAGES.includes(page) ? page : 'resume';
  document.querySelectorAll('.page').forEach(p => p.classList.toggle('on', p.id === `page-${target}`));
  // Une fiche indicateur garde l'onglet d'où on vient (Résumé ou Marché) et y ramène.
  if (['resume', 'marche'].includes(target)) $('ind-back').href = `#${target}`;
  const tab = { projet: 'projets', setup: 'setups', paire: 'setups', indicateur: $('ind-back').hash.slice(1), crypto: 'marche' }[target] || target;
  document.querySelectorAll('#nav [data-tab]').forEach(a => a.classList.toggle('on', a.dataset.tab === tab));
  // Sur mobile, Outils est rangé dans Plus pour que la barre du bas tienne.
  $('more').classList.toggle('on', ['historique', 'scanner', 'impots', 'premium', 'academie'].includes(tab) || (['outils', 'heatmap'].includes(tab) && matchMedia('(max-width: 700px)').matches));
  $('me').classList.toggle('on', tab === 'compte');
  $('menu').hidden = true;
  $('more').setAttribute('aria-expanded', 'false');
  if (target === 'projet' && ready) renderProject(decodeURIComponent(id || ''));
  if (target === 'setup' && setupsReady) renderSetup(decodeURIComponent(id || ''));
  if (target === 'paire' && setupsReady) renderPaire(decodeURIComponent(id || '').toUpperCase());
  if (target === 'crypto') renderCrypto(decodeURIComponent(id || ''));
  if (target === 'indicateur') { $('ind-back').textContent = $('ind-back').hash === '#marche' ? '← Marché' : '← Résumé'; if (marcheReady) renderIndicator(decodeURIComponent(id || '')); }
  // Retour d'une fiche crypto : on retrouve le tableau des cryptos plutôt que le haut de l'onglet Marché.
  if (target === 'marche' && shown === 'crypto') $('marche-top').closest('.wrap').scrollIntoView({ block: 'center' });
  else if (target === 'setups' && shown === 'paire') $('setups-radar').scrollIntoView({ block: 'center' });
  else window.scrollTo(0, 0);
  shown = target;
  // Listes de la page : elles entrent en cascade la première fois qu'on les voit.
  for (const id of CASCADE[target] || []) cascadeFirst($(id));
  // Bouton Connexion en haut à droite : sur mobile, le bloc de connexion est sous la watchlist, on l'amène à l'écran.
  if (target === 'compte' && id === 'connexion') $('account').scrollIntoView({ block: 'center' });
  if (target === 'actu' && id && newsReady) focusNews(decodeURIComponent(id));
  if (target === 'outils') showTool(decodeURIComponent(id || ''));
  if (target === 'impots') renderImpots();
  // Lien d'invitation Premium (#premium/CODE) : gardé, puis activé à la connexion ; l'adresse redevient #premium.
  const code = inviteFromHash(location.hash);
  if (code) { history.replaceState(null, '', `${location.pathname}#premium`); takeInvite(code); }
  if (target === 'scanner') renderScanner();
  if (target === 'bourse') renderBourse();
  if (target === 'academie') renderAcademie(decodeURIComponent(id || ''));
}

// Menu « Plus » : il sort du bouton et y rentre à la fermeture.
function setMenu(open) {
  $('more').setAttribute('aria-expanded', String(open));
  if (open) openFrom($('menu'), $('more')); else closeTo($('menu'), $('more'));
}
$('more').addEventListener('click', () => setMenu($('menu').hidden));
document.addEventListener('click', e => { if (!e.target.closest('.more') && !$('menu').hidden) setMenu(false); });

// Étoiles : un clic ajoute ou retire l'actif de la watchlist, sans ouvrir la ligne ou la carte autour.
document.addEventListener('click', e => {
  const b = e.target.closest('button.star[data-sym]');
  if (!b) return;
  e.preventDefault();
  // L'étoile change avec un fondu flouté ; quand on ajoute l'actif, elle « bat » une fois pour confirmer.
  swapIcon(b, () => watchlist.toggle(b.dataset.sym));
  if (b.getAttribute('aria-pressed') === 'true') pulse(b);
});
watchlist.subscribe(list => {
  for (const b of document.querySelectorAll('button.star[data-sym]')) {
    const on = list.includes(b.dataset.sym);
    b.setAttribute('aria-pressed', String(on));
    b.title = starTitle(b.dataset.sym, on);
  }
  ticker();
});

// Bouton soleil / lune : bascule clair ou sombre, gardé sur cet appareil. Les graphiques sont redessinés avec les nouvelles couleurs.
function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'light' ? '#f5f6f8' : '#0c0d10');
}
applyTheme(document.documentElement.dataset.theme === 'light' ? 'light' : 'dark');
$('theme').addEventListener('click', () => {
  const next = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light';
  swapIcon($('theme'), () => applyTheme(next));
  try { localStorage.setItem('dinexo-theme', next); } catch { /* stockage indisponible */ }
  window.dispatchEvent(new HashChangeEvent('hashchange'));
});

// Encadrés « À savoir » : masqués une fois lus, sur cet appareil.
// Seule la première phrase est visible : le détail (les <span> du texte) s'ouvre avec « En savoir plus ».
document.querySelectorAll('.intro').forEach(el => {
  const key = `dinexo-intro-${el.dataset.intro}`;
  const p = el.querySelector('p');
  if (p.querySelector(':scope > span')) {
    p.insertAdjacentHTML('beforeend', ' <button type="button" class="intro-more" aria-expanded="false">En savoir plus</button>');
    const more = p.lastElementChild;
    more.addEventListener('click', () => {
      const open = el.classList.toggle('open');
      more.setAttribute('aria-expanded', String(open));
      more.textContent = open ? 'Réduire' : 'En savoir plus';
    });
  }
  try { if (localStorage.getItem(key)) el.hidden = true; } catch { /* stockage indisponible */ }
  el.querySelector(':scope > button').addEventListener('click', () => {
    el.hidden = true;
    try { localStorage.setItem(key, '1'); } catch { /* stockage indisponible */ }
  });
});

async function getJson(path) {
  const res = await fetch(path, { cache: 'no-cache' });
  if (!res.ok) throw new Error(`${path} : ${res.status}`);
  return res.json();
}

async function load() {
  const [projects, setups, news, market, marche, outils] = await Promise.all(
    ['projects', 'setups', 'news', 'market', 'marche', 'outils'].map(name => getJson(`data/${name}.json`).catch(() => null)),
  );
  showProjects(projects);
  setOutilsData(marche, outils);
  setCryptoContext({ marche, setups, projects });
  if (marche) initMarche(marche);
  else marcheUnavailable();
  marcheReady = true;
  // L'actu d'abord : les setups affichent la news liée à leur actif.
  if (news) {
    initNews(news, projects);
    newsReady = true;
  } else newsUnavailable();
  if (setups) {
    initSetups(setups, projects);
    setupsReady = true;
  } else setupsUnavailable();
  if (news) newsFocus(setups);
  for (const p of projects?.projects || []) if (p.symbol && !known.projects.has(p.symbol.toUpperCase())) known.projects.set(p.symbol.toUpperCase(), p);
  for (const a of setups?.assets || []) known.assets.set(a.symbol, a);
  for (const s of (setups?.live || []).filter(x => x.outcome === 'open')) if (!known.live.has(s.symbol)) known.live.set(s.symbol, s);
  setFeed(setups, news, projects);
  refreshAccount([...new Set([...known.assets.keys(), ...known.projects.keys()])].sort());
  ticker();
  // Bandeau « Le site a du retard » si setups, marché ou actu sont trop vieux (et « mis à jour il y a… » en haut).
  watchFreshness({ setups: setups?.generatedAt, marche: marche?.generatedAt, outils: outils?.generatedAt, news: news?.generatedAt, projects: projects?.generatedAt });
  route();

  const brent = setups?.assets.find(a => a.symbol === 'BZ');
  // Chaque tuile ouvre la fiche de l'indicateur avec son graphique, ou l'onglet correspondant.
  const tiles = [
    ['Dominance BTC', market?.btcDominance != null ? `${fmt(market.btcDominance, 1)} %` : '—', '#indicateur/dominance'],
    ['Fear & Greed', market?.fearGreed ? `${market.fearGreed.value} · ${esc(market.fearGreed.label)}` : '—', '#indicateur/fng'],
    ['Pétrole Brent', brent ? `${price(brent.price)} ${pct(brent.change24h)}` : '—', '#indicateur/brent'],
    ['Projets suivis', projects ? String(projects.projects.length) : '—', '#projets'],
    ['Setups en jeu', setups ? String(setups.live.filter(s => s.outcome === 'open').length) : '—', '#setups'],
    ['News critiques 24 h', news ? String(news.items.filter(i => i.importance === 'critical' && Date.now() - i.time < 86_400_000).length) : '—', '#actu'],
  ];
  $('macro').innerHTML = tiles.map(([k, v, href]) => `<a href="${href}"><span>${k} <span class="go">→</span></span><b>${v}</b></a>`).join('');
}

function showProjects(projects) {
  if (!projects) {
    const msg = '<div class="empty">Les données ne sont pas encore disponibles. Elles sont générées automatiquement toutes les heures : reviens dans quelques minutes.</div>';
    $('projects-body').innerHTML = `<tr><td colspan="11">${msg}</td></tr>`;
    $('resume-projects').innerHTML = '<div class="soon">Données pas encore disponibles.</div>';
    $('focus').innerHTML = '';
    $('project-detail').innerHTML = `<div class="box">${msg}</div>`;
    return;
  }
  $('sample').hidden = !projects.sample;
  initProjects(projects);
  ready = true;
}

// Nom, dernier prix et lien d'un actif suivi.
function assetInfo(s) {
  const p = known.projects.get(s), a = known.assets.get(s), setup = known.live.get(s);
  // Variation des projets en % (CoinGecko : 18,9 = +18,9 %) ; celle des marchés des setups et d'OKX en fraction (0,189).
  const q = quotes.get(s) || (p ? { last: p.price, change: p.change24h == null ? null : p.change24h / 100 } : a ? { last: a.price, change: a.change24h } : null);
  return {
    name: p?.name || (a && a.name !== s ? a.name : ''),
    last: q?.last ?? null, change: q?.change ?? null,
    href: p ? `#projet/${encodeURIComponent(p.id)}` : setup ? `#setup/${encodeURIComponent(setup.id)}` : null,
    hrefLabel: p ? 'Fiche' : 'Setup en jeu',
  };
}

// Prix en direct sur OKX : le perpétuel des marchés des setups, sinon la paire au comptant, sinon le perpétuel.
async function quote(s) {
  const ids = known.assets.get(s)?.instId ? [known.assets.get(s).instId] : [`${s}-USDT`, `${s}-USDT-SWAP`];
  for (const id of ids) {
    try {
      const r = await fetch(`https://www.okx.com/api/v5/market/ticker?instId=${id}`).then(x => x.json());
      const t = r.data?.[0];
      if (t) return { last: Number(t.last), change: Number(t.last) / Number(t.open24h) - 1 };
    } catch { /* erreur réseau sur ce marché : on essaie le suivant, puis le dernier prix des données du site */ }
  }
  return null;
}

// Ticker de la watchlist (12 premiers actifs) : OKX en direct, sinon le dernier prix des données du site.
// Un clic sur une étoile ne redemande que le nouvel actif ; tout est rafraîchi chaque minute.
async function ticker() {
  // Plus les actifs des alertes de prix, même hors de la watchlist.
  const todo = [...new Set([...watchlist.get().slice(0, 12), ...alertSymbols()])].filter(s => Date.now() - (asked.get(s) ?? 0) > 30_000);
  for (let i = 0; i < todo.length; i += 4) {
    const batch = todo.slice(i, i + 4);
    batch.forEach(s => asked.set(s, Date.now()));
    const got = await Promise.all(batch.map(quote));
    batch.forEach((s, k) => { if (got[k]) quotes.set(s, got[k]); });
  }
  // Affiche la watchlist du moment, même si elle a changé pendant les demandes.
  const rows = watchlist.get().slice(0, 12).map(s => ({ s, ...assetInfo(s) })).filter(r => r.last != null);
  $('ticker').hidden = !rows.length;
  $('ticker-track').innerHTML = rows.map(r => `<span class="t">${esc(r.s)} <span class="num">${price(r.last)}</span> ${pct(r.change)}</span>`).join('').repeat(4);
  refreshAccount();
}

window.addEventListener('hashchange', route);
// Statut Premium connu (ou perdu) : la fiche trade ou paire affichée est redessinée.
onTier(() => {
  const [page, id] = location.hash.slice(1).split('/');
  if (page === 'setup' && setupsReady) renderSetup(decodeURIComponent(id || ''));
  if (page === 'paire' && setupsReady) renderPaire(decodeURIComponent(id || '').toUpperCase());
});
renderPlans();
initAccount(assetInfo);
route();
load();
ticker();
setInterval(ticker, 60_000);
window.addEventListener('dinexo-alerts', ticker);
