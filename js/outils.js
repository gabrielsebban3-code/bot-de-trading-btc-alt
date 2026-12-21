// Onglet Outils : deux catégories. Simulateurs (calculs faits dans le navigateur, js/outils-lib.js) et
// données du marché (flux ETF, funding, long / short, préparés chaque heure dans data/outils.json).
// Les champs communs (capital, risque, prix…) passent d'un outil à l'autre et sont gardés sur l'appareil.
import { ago, esc, fmt, money, price } from './format.js';
import { drawPanes } from './chart.js';
import { averageEntry, compound, convert, dca, dcaProjection, num, percentile, riskReward, streaks } from './outils-lib.js';
import { afterStats, annualFunding, changeOver, flowSummary, pastRanks, rankOf, rolling } from './outils-data.js';
import { sourceLate, sourceTime } from './fresh-lib.js';
import { GRID, REAL, hitChance, per100 as per100Lib, setupDist, setupEdge, setupTarget, suggest } from './objectif-lib.js';
import { ZONES, fngZone, fundingZone, oiZone, rankZone } from './outils-zones.js';
import { HL_GROUPS, longShare, oiChange } from './hyperliquid-lib.js';
import { LIQ_COINS } from './liquidations-lib.js';
import { drawHeat } from './liq-heatmap.js';
import { skeleton } from './skeleton.js';

const $ = id => document.getElementById(id);
const KEY = 'dinexo-outils';

// Valeurs de départ prudentes, d'après l'onglet Setups (décembre 2026) : 38 % de gagnants, environ 4 signaux par mois,
// gain moyen d'un gagnant 2,7R pour retrouver l'estimation prudente (+0,4R par trade, environ +20 % par an).
// Le rejoué sur 12 mois donne 4,2R par gagnant, mais ces réglages ont été choisis en connaissant cette période.
const DEFAULTS = {
  capital: '10000', risk: '1', entry: '85000', stop: '83000', target: '95000', fee: '0.05',
  winrate: '38', winR: '2.7', trades: '50',
  asset: 'btc', dcaMode: 'past', amount: '100', every: '7', since: '730', years: '5', drift: '0.5', spotFee: '0.1',
  rate: '1.5', months: '36', monthly: '0', goal: '50000',
  buys: JSON.stringify([['100000', '1000'], ['90000', '1000'], ['80000', '1000']]), now: '85000', avgTarget: '87000',
  convAmount: '1', convFrom: 'BTC', convTo: 'EUR',
  etfAsset: 'btc', etfPeriod: '90', lsAsset: 'btc', bgKind: 'm', hlAsset: 'BTC', hlSort: 'vol', hz: '30', liqAsset: 'btc', liqZoom: '10',
};

const F = {
  capital: { label: 'Capital du compte', unit: '$' },
  risk: { label: 'Risque par trade', unit: '% du capital' },
  entry: { label: "Prix d'entrée", unit: '$', prices: true },
  stop: { label: 'Stop', unit: '$' },
  target: { label: 'Objectif', unit: '$' },
  fee: { label: 'Frais par côté', unit: '%', hint: 'OKX perpétuels : 0,05 % (taker), 0,02 % (maker)' },
  spotFee: { label: 'Frais par achat', unit: '%', hint: 'OKX comptant : 0,1 %' },
  winrate: { label: 'Trades gagnants', unit: '%', hint: 'Setups : 38 % (6 trades sur 10 finissent au stop)' },
  winR: { label: "Gain moyen d'un gagnant", unit: 'R', hint: '1R = la somme risquée. Setups, estimation prudente : 2,7R (le rejoué sur 12 mois dit 4,2R, sûrement trop beau)' },
  trades: { label: 'Nombre de trades', unit: 'trades', hint: 'Setups : environ 4 signaux par mois, soit 50 par an' },
  asset: { label: 'Actif', choice: [['btc', 'BTC'], ['eth', 'ETH'], ['sol', 'SOL']] },
  dcaMode: { label: 'Mode', choice: [['past', 'Rejouer le passé'], ['future', "Projeter l'avenir"]], sub: ["vrais prix d'OKX", 'de 1 à 20 ans'] },
  amount: { label: 'Montant de chaque achat', unit: '$' },
  every: { label: 'Fréquence', choice: [['1', 'Jour'], ['7', 'Semaine'], ['14', '2 semaines'], ['30', 'Mois']] },
  since: { label: 'Depuis', choice: [['182', '6 mois'], ['365', '1 an'], ['730', '2 ans'], ['1095', '3 ans'], ['1460', '4 ans']] },
  years: { label: 'Pendant', choice: [['1', '1 an'], ['3', '3 ans'], ['5', '5 ans'], ['10', '10 ans'], ['20', '20 ans']] },
  drift: { label: 'Hypothèse', choice: [['1', 'Comme le passé'], ['0.5', 'Moitié moins de hausse'], ['0', 'Aucune hausse']] },
  rate: { label: 'Gain moyen par mois', unit: '%', hint: 'Setups, estimation prudente : environ +1,5 % par mois (+20 % par an), sans garantie' },
  months: { label: 'Durée', unit: 'mois' },
  monthly: { label: 'Ajout chaque mois', unit: '$' },
  goal: { label: 'Objectif de capital', unit: '$', optional: true },
  buys: { label: 'Tes achats', buys: true },
  now: { label: 'Prix actuel', unit: '$', prices: true },
  avgTarget: { label: 'Prix moyen visé', unit: '$', optional: true, hint: 'combien racheter maintenant pour y arriver' },
  convAmount: { label: 'Montant', unit: '' },
  convFrom: { label: 'De', choice: [['BTC', 'BTC'], ['ETH', 'ETH'], ['SOL', 'SOL'], ['USD', '$'], ['EUR', '€']] },
  convTo: { label: 'Vers', choice: [['BTC', 'BTC'], ['ETH', 'ETH'], ['SOL', 'SOL'], ['USD', '$'], ['EUR', '€']] },
  etfAsset: { label: 'ETF', choice: [['btc', 'Bitcoin'], ['eth', 'Ether']] },
  etfPeriod: { label: 'Période', choice: [['30', '1 mois'], ['90', '3 mois'], ['365', '1 an'], ['all', 'Tout']] },
  lsAsset: { label: 'Actif', choice: [['btc', 'BTC'], ['eth', 'ETH']] },
  liqAsset: { label: 'Crypto', choice: LIQ_COINS.map(c => [c.toLowerCase(), c]) },
  liqZoom: { label: 'Autour du prix', choice: [['5', '± 5 %'], ['10', '± 10 %'], ['25', '± 25 %']] },
  hlAsset: { label: 'Crypto', choice: [['BTC', 'BTC'], ['ETH', 'ETH'], ['SOL', 'SOL'], ['HYPE', 'HYPE']] },
  hlSort: { label: 'Trier par', choice: [['vol', 'Volume'], ['fund', 'Funding'], ['gap', 'Écart avec Binance'], ['chg7', 'Prix sur 7 jours']] },
  hz: { label: 'Temps laissé au trade', choice: [['3', '3 jours'], ['7', '7 jours'], ['14', '14 jours'], ['30', '30 jours']] },
  bgKind: { label: 'Bougie', choice: [['m', 'Du mois'], ['w', 'De la semaine']], sub: ['bougie mensuelle', 'du lundi au dimanche'] },
};

const CATS = [['sim', 'Simulateurs'], ['data', 'Données du marché'], ['proba', 'Probabilités']];
const TOOLS = [
  { id: 'dca', cat: 'sim', name: 'Simulateur DCA', calc: dcaTool, method: dcaMethod, mode: 'dcaMode',
    fields: () => (state.v.dcaMode === 'future' ? ['asset', 'amount', 'every', 'years', 'drift', 'spotFee'] : ['asset', 'amount', 'every', 'since', 'spotFee']),
    intro: () => (state.v.dcaMode === 'future'
      ? "Et si tu achetais la même somme régulièrement pendant des années ? Le simulateur reprend les vraies variations des 4 dernières années par tranches d'un mois, les remet dans un ordre au hasard et joue 1 000 avenirs possibles."
      : "Acheter la même somme à intervalles réguliers, rejoué sur les vrais prix de clôture d'OKX, comparé à tout acheter d'un coup le premier jour.") },
  { id: 'compose', cat: 'sim', name: 'Intérêts composés', calc: compose, fields: () => ['capital', 'rate', 'months', 'monthly', 'goal'],
    intro: () => 'Ce que devient le compte si les gains restent investis chaque mois, et quand un objectif serait atteint.' },
  { id: 'series', cat: 'sim', name: 'Séries de pertes', calc: series, fields: () => ['winrate', 'winR', 'risk', 'trades'],
    intro: () => "Avec une stratégie qui gagne un peu plus d'1 trade sur 3, il y aura forcément des périodes où rien ne marche. Cet outil te dit à l'avance combien de pertes d'affilée et quelle baisse du compte sont normales, pour ne pas paniquer et changer de méthode au mauvais moment.",
    how: [
      'Le simulateur joue 2 000 fois ta série de trades en tirant chaque trade au hasard : gagné 32 fois sur 100, perdu sinon.',
      'Un trade perdu coûte ton risque (1 % du compte). Un trade gagné rapporte le gain moyen (5,8 fois le risque).',
      'Sur ces 2 000 parcours, il regarde la plus longue série de pertes et la plus grosse baisse du compte depuis son plus haut.',
      '« Pire cas normal » : seulement 1 parcours sur 20 fait pire. C\'est le chiffre à garder en tête pour ne pas lâcher la stratégie trop tôt.',
    ] },
  { id: 'moyen', cat: 'sim', name: "Prix moyen d'entrée", calc: moyen, fields: () => ['buys', 'now', 'avgTarget', 'spotFee'],
    intro: () => "Ton prix moyen après plusieurs achats du même actif, ce que vaut la position au prix actuel, et combien racheter maintenant pour faire baisser (ou monter) ce prix moyen." },
  { id: 'rr', cat: 'sim', name: 'Risque / rendement', calc: rr, fields: () => ['entry', 'stop', 'target', 'fee', 'winrate', 'risk'],
    intro: () => "Ce que rapporte l'objectif par rapport à ce que coûte le stop, et le pourcentage de trades gagnants qu'il faut pour ne pas perdre d'argent sur la durée." },
  { id: 'convertir', cat: 'sim', name: 'Convertisseur', calc: convertir, fields: () => ['convAmount', 'convFrom', 'convTo'],
    intro: () => "BTC, ETH, SOL, dollars et euros entre eux, au dernier prix connu : OKX pour les cryptos, Banque centrale européenne pour l'euro." },
  { id: 'etf', cat: 'data', name: 'Flux des ETF', calc: etfTool, fields: () => ['etfAsset', 'etfPeriod'],
    intro: () => "L'argent qui entre ou sort chaque jour des ETF bitcoin et ether au comptant cotés aux États-Unis (BlackRock, Fidelity…). Des entrées fortes plusieurs jours de suite montrent que les gros investisseurs achètent.",
    how: [
      "Barre verte : plus d'argent est entré que sorti ce jour-là. Barre rouge : l'inverse.",
      'Une seule journée ne veut pas dire grand-chose : regarde plutôt les sommes sur 5 et 20 jours, et les séries.',
      'Les chiffres arrivent après la clôture de la bourse américaine : ceux du jour sont là le lendemain matin, heure de Paris.',
    ] },
  { id: 'funding', cat: 'data', name: 'Funding des perpétuels', calc: fundingTool, fields: () => [],
    intro: () => "Le funding, c'est ce que les acheteurs et les vendeurs de contrats perpétuels se versent, en général toutes les 8 heures, pour garder le prix collé au comptant. Il montre de quel côté penchent les traders à levier. Certains contrats paient toutes les 4 heures : leur taux est ramené à 8 h pour comparer.",
    how: [
      'Positif : les longs paient les shorts, beaucoup de traders parient sur la hausse.',
      'Négatif : les shorts paient les longs, beaucoup parient sur la baisse.',
      "Normal : entre −0,005 % et +0,015 % par 8 h (le taux de base d'OKX est +0,01 %). Au-delà de +0,03 %, le marché est très chargé en longs et une baisse peut les liquider en chaîne. Très négatif : même risque dans l'autre sens (squeeze).",
    ] },
  { id: 'longshort', cat: 'data', name: 'Long / short', calc: longShortTool, fields: () => ['lsAsset'],
    intro: () => "Le nombre de comptes en position longue pour un compte en short sur les contrats OKX. On dit souvent que les petits traders ont tort aux extrêmes : regarde plus bas ce qu'a vraiment fait le prix ensuite.",
    how: [
      'Ratio 2 : deux comptes en long pour un en short. Ratio 1 : autant des deux côtés.',
      "Le ratio compte des comptes, pas des montants : un gros trader pèse autant qu'un petit.",
      "À lire avec la tendance (onglet Marché) : il sert surtout à repérer un excès d'optimisme ou de pessimisme.",
    ] },
  { id: 'gros', cat: 'data', name: 'Gros traders', calc: topTool, fields: () => ['lsAsset'],
    intro: () => "Ce que font les traders qui ont les plus grosses positions sur OKX (les 5 % les plus gros), comparé à la foule. Ici, on compte l'argent misé, pas le nombre de comptes.",
    how: [
      'Ratio 1,5 : les gros traders ont 1,5 fois plus d\'argent en long qu\'en short.',
      "Le plus parlant, c'est l'écart avec la foule : quand les gros achètent et que les petits vendent (ou l'inverse), on dit souvent que les gros ont raison.",
      'Ce n\'est pas une règle : les gros se trompent aussi. À lire avec la tendance.',
    ] },
  { id: 'pression', cat: 'data', name: 'Acheteurs / vendeurs', calc: takerTool, fields: () => ['lsAsset'],
    intro: () => "Qui est le plus pressé : ceux qui achètent tout de suite au prix du marché, ou ceux qui vendent tout de suite ? Mesuré sur tous les contrats d'OKX, jour par jour.",
    how: [
      '50 % : autant d\'achats pressés que de ventes pressées. Au-dessus : les acheteurs poussent. En dessous : les vendeurs poussent.',
      "Un trader pressé accepte le prix affiché au lieu d'attendre : c'est lui qui fait bouger le prix.",
      'On regarde la moyenne sur 7 jours : un seul jour ne veut pas dire grand-chose.',
      "Le plus utile : quand la pression et le prix ne vont pas dans le même sens (achats forts mais prix qui stagne), certains y voient le signe d'un retournement. Rien de prouvé : regarde les chiffres plus bas.",
    ] },
  { id: 'peur', cat: 'data', name: 'Peur et avidité', calc: fngTool, fields: () => [],
    intro: () => "Un indice de 0 à 100 qui mesure l'humeur du marché crypto (Fear & Greed d'alternative.me) : 0 = panique, 100 = euphorie. Il mélange les mouvements du prix, les volumes, les réseaux sociaux et la part du bitcoin.",
    how: [
      'Sous 25 : peur extrême. Au-dessus de 75 : avidité extrême (euphorie).',
      "L'idée : acheter quand les autres ont peur, être prudent quand tout le monde est euphorique.",
      "Il suit surtout le prix : il dit où en est l'humeur, pas où va le prix demain.",
    ] },
  { id: 'liq', cat: 'data', name: 'Liquidations', calc: liqTool, fields: () => ['liqAsset', 'liqZoom'],
    intro: () => "Une position à levier est fermée de force (liquidée) quand le prix va trop loin contre elle. Sur Hyperliquid, chaque compte est public : on lit chaque heure le vrai prix de liquidation des positions d'environ 1 400 gros comptes. On montre aussi ce qui a vraiment été liquidé sur OKX.",
    how: [
      'Partie 1 : où sont les liquidations maintenant. Rouge sous le prix : des acheteurs à levier (longs) liquidés si le prix descend jusque-là. Vert au-dessus : des vendeurs à levier (shorts) liquidés s\'il monte.',
      'Partie 2 : comment ces zones bougent, heure par heure et jour par jour.',
      'Partie 3 : ce qui a vraiment été liquidé, heure par heure, sur OKX.',
      "Touche ou survole un graphique pour lire les chiffres au-dessus.",
      "Ça ne dit pas où ira le prix : nos tests ne trouvent aucun lien (voir en bas).",
    ] },
  { id: 'hlgros', cat: 'data', name: 'Gros comptes Hyperliquid', calc: hlGrosTool, fields: () => ['hlAsset'],
    intro: () => "Sur Hyperliquid, chaque compte est public. On regarde chaque heure les positions d'environ 1 400 gros comptes et on compte combien d'argent ils mettent à l'achat (long) et à la vente (short), crypto par crypto.",
    how: [
      "Les plus riches : les 300 comptes qui ont le plus d'argent. Souvent prudents, avec peu de levier.",
      'Les plus gagnants : les 200 comptes qui ont gagné le plus depuis leur arrivée sur Hyperliquid.',
      'Les plus actifs : les 900 comptes qui ont le plus échangé cette semaine. Souvent beaucoup de levier.',
      "On compte l'argent misé, pas le nombre de comptes. Les coffres gérés pour d'autres (dont HLP, le teneur de marché d'Hyperliquid) sont mis de côté.",
    ] },
  { id: 'hlmarches', cat: 'data', name: 'Marchés Hyperliquid', calc: hlMarchesTool, fields: () => ['hlSort'],
    intro: () => "Les 30 cryptos les plus échangées sur Hyperliquid : prix, argent engagé à levier, funding, et la comparaison avec Binance et Bybit.",
    how: [
      "Funding : ce que les acheteurs à levier paient aux vendeurs (ou l'inverse quand il est négatif), ramené à 8 heures. Élevé = beaucoup de monde parie sur la hausse.",
      "Écart avec Binance : si le funding est bien plus haut sur Hyperliquid, ses traders sont plus optimistes que ceux de Binance sur cette crypto.",
      'Ouvert : total des paris à levier encore en cours sur Hyperliquid, en dollars (open interest).',
    ] },
  { id: 'oi', cat: 'data', name: 'Open interest', calc: oiTool, fields: () => [],
    intro: () => "L'open interest, c'est la somme de tous les contrats à levier encore ouverts sur le bitcoin (OKX), en dollars. S'il monte, de nouveaux traders entrent avec du levier ; s'il baisse, ils sortent.",
    how: [
      "Il ne dit pas si les traders achètent ou vendent : chaque contrat a un acheteur et un vendeur. C'est en le comparant au prix qu'on comprend qui entre.",
      'Contrats en hausse et prix en hausse : argent frais à l\'achat. Contrats en hausse et prix en baisse : nouveaux vendeurs.',
      'Un record de contrats ouverts = beaucoup de levier dans le marché : les mouvements brutaux deviennent plus probables, dans les deux sens.',
    ] },
  { id: 'bougie', cat: 'proba', name: 'Bougie du mois', calc: bougieTool, method: bougieMethod, mode: 'bgKind', fields: () => ['lsAsset'],
    intro: () => `Où en est la bougie ${state.v.bgKind === 'w' ? 'de la semaine' : 'du mois'}, et ce qu'ont fait ensuite ${state.v.bgKind === 'w' ? 'les semaines passées qui en étaient' : 'les mois passés qui en étaient'} au même point : le plus haut sera-t-il dépassé ? Le plus bas cassé ? Jusqu'où le prix va-t-il en général ?` },
  { id: 'objectif', cat: 'proba', name: 'Chances du trade', calc: objectifTool, method: objectifMethod, fields: () => ['lsAsset', 'entry', 'stop', 'target', 'fee', 'hz'],
    intro: () => "Pour un trade que tu prépares : la chance que le prix touche ton objectif avant ton stop, et quoi changer si c'est peu réalisable. Mesuré sur tout l'historique du prix, en tenant compte de l'agitation du marché en ce moment." },
  { id: 'fourchette', cat: 'proba', name: 'Fourchette probable', calc: fourchetteTool, method: fourchetteMethod, fields: () => ['lsAsset'],
    intro: () => "Jusqu'où le prix peut aller dans 7 jours et dans 30 jours, d'après la façon dont il bouge en ce moment. L'outil dit de combien le prix peut bouger, jamais dans quel sens." },
];

const state = { tool: 'dca', v: { ...DEFAULTS }, marche: null, outils: null };
try {
  const saved = JSON.parse(localStorage.getItem(KEY) || '{}');
  if (TOOLS.some(t => t.id === saved.tool)) state.tool = saved.tool;
  for (const [k, v] of Object.entries(saved.v || {})) if (k in DEFAULTS && typeof v === 'string') state.v[k] = v;
} catch { /* stockage indisponible */ }
const save = () => { try { localStorage.setItem(KEY, JSON.stringify({ tool: state.tool, v: state.v })); } catch { /* stockage indisponible */ } };
const tool = () => TOOLS.find(x => x.id === state.tool);

// Mise en forme
const usd = n => (n == null || !Number.isFinite(n) ? '—' : `${n < 0 ? '−' : ''}${fmt(Math.abs(n), Math.abs(n) >= 1000 ? 0 : 2)} $`);
const signed = n => `<span class="${n >= 0 ? 'up' : 'down'}">${n >= 0 ? '+' : '−'}${usd(Math.abs(n))}</span>`;
const pc = (n, d = 2) => (n == null || !Number.isFinite(n) ? '—' : `${fmt(n, d)} %`);
const spc = (n, d = 2) => `<span class="${n >= 0 ? 'up' : 'down'}">${n >= 0 ? '+' : '−'}${fmt(Math.abs(n), d)} %</span>`;
const qty = n => fmt(n, n >= 1000 ? 0 : n >= 10 ? 2 : n >= 1 ? 4 : 6);
const px = price;
const plain = n => n.toLocaleString('fr-FR', { maximumFractionDigits: 8 }); // montant tapé, sans zéros ajoutés
// Axe des graphiques en dollars : les millions en plus court.
const usdAxis = n => {
  const a = Math.abs(n);
  const short = (v, d) => v.toLocaleString('fr-FR', { maximumFractionDigits: d });
  return `${n < 0 ? '−' : ''}${a >= 1e9 ? `${short(a / 1e9, 2)} Md$` : a >= 1e6 ? `${short(a / 1e6, a >= 1e7 ? 1 : 2)} M$` : `${fmt(a, a >= 10 || a === 0 ? 0 : 2)} $`}`;
};
// Variation en % sans décimale, sauf près de −100 % (une perte presque totale n'est pas une perte totale).
const spc0 = n => spc(n, Math.abs(n) >= 99 && Math.abs(n) < 100 ? 1 : 0);
// Espaces insécables du français : pas de retour à la ligne avant « : ; ! ? » % $ » ni après « «.
const nb = html => html.replace(/ ([:;!?»%$])/g, '\u00a0$1').replace(/« /g, '«\u00a0');
const mus = n => (Math.abs(n) < 0.05 ? '0 M$' : `${n < 0 ? '−' : '+'}${fmt(Math.abs(n), Math.abs(n) >= 100 ? 0 : 1)} M$`); // millions de dollars signés
const smus = n => `<span class="${Math.abs(n) < 0.05 ? 'muted' : n > 0 ? 'up' : 'down'}">${mus(n)}</span>`;
const day = n => new Date(n * 86_400_000).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).replace(/^1 /, '1er ');
const dur = m => (m < 12 ? `${m} mois` : `${fmt(Math.floor(m / 12))} an${m >= 24 ? 's' : ''}${m % 12 ? ` et ${m % 12} mois` : ''}`);
const rows = list => `<dl>${list.filter(Boolean).map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>`;
const hero = (k, v, sub = '') => `<div class="t-hero"><span class="k">${k}</span><b class="num">${v}</b>${sub ? `<span class="s">${sub}</span>` : ''}</div>`;
const note = (txt, cls = '') => `<p class="t-note ${cls}">${txt}</p>`;
// « Mis à jour il y a 12 min. », ou un avertissement visible quand la source ne répond plus depuis plus de 3 h :
// les anciens chiffres restent affichés, mais avec leur vraie date.
function updated(key, file = state.outils) {
  const late = sourceLate(file, key);
  return late ? `<b class="down">⚠ ${late}</b>` : `Mis à jour ${ago(sourceTime(file, key))}.`;
}
const missing = () => '<div class="empty">Remplis les champs avec des nombres pour voir le résultat.</div>';
const noData = () => '<div class="empty">Ces données ne sont pas encore disponibles : elles sont mises à jour automatiquement toutes les heures.</div>';

function vals(keys) {
  const o = {};
  for (const k of keys) o[k] = F[k].choice ? state.v[k] : num(state.v[k]);
  return o;
}

// Simulateur DCA : rejouer le passé ou projeter l'avenir. Le calcul est gardé tant que les champs ne changent pas
// (le résultat et l'onglet « Comment c'est calculé » s'en servent tous les deux).
let dcaMemo = { key: '', r: null };
function dcaRun() {
  const s = state.marche?.series?.[state.v.asset];
  if (!s?.points?.length) return null;
  const v = vals(['amount', 'spotFee']);
  const every = Number(state.v.every);
  const future = state.v.dcaMode === 'future';
  const key = JSON.stringify([state.v.asset, future, v, every, future ? [state.v.years, state.v.drift] : state.v.since, s.points.length, s.points.at(-1)]);
  if (dcaMemo.key !== key) {
    const opts = { amount: v.amount, every, feePct: v.spotFee ?? 0 };
    const last = s.points.at(-1)[0];
    dcaMemo = { key, r: future
      ? dcaProjection(s.points, { ...opts, years: Number(state.v.years), drift: Number(state.v.drift) })
      : dca(s.points, { ...opts, startDay: Math.max(s.points[0][0], last - Number(state.v.since)) }) };
  }
  return dcaMemo.r;
}
const EVERY = { 1: 'chaque jour', 7: 'chaque semaine', 14: 'toutes les 2 semaines', 30: 'tous les 30 jours' };
const ans = y => `${y} an${y > 1 ? 's' : ''}`;
// Prix d'un actif : 84 838 $, puis 2,1 M$ au-delà du million.
const pxs = n => (n >= 1e6 ? money(n) : `${px(n)} $`);
// Axe des prix : 20 k$, 1 M$, 2,5 M$.
const pxAxis = n => {
  const [v, u] = n >= 1e9 ? [n / 1e9, 'Md$'] : n >= 1e6 ? [n / 1e6, 'M$'] : n >= 1e3 ? [n / 1e3, 'k$'] : [n, '$'];
  return `${fmt(v, Number.isInteger(Math.round(v * 10) / 10) ? 0 : 1)} ${u}`;
};
const monthYear = d => new Date(d * 86_400_000).toLocaleDateString('fr-FR', { month: 'short', year: 'numeric', timeZone: 'UTC' });
// Axe du prix sur plusieurs années : les années, et « aujourd'hui » entre le vrai prix et les scénarios.
const priceTicks = today => (start, end, width) => {
  const at = d => (d - start) / (end - start || 1) * width;
  const years = [];
  for (let y = new Date(start * 86_400_000).getUTCFullYear() + 1; Date.UTC(y, 0, 1) / 86_400_000 <= end; y++) years.push(y);
  const perYear = width / ((end - start) / 365.25 || 1);
  const step = [1, 2, 5, 10].find(k => k * perYear >= 36) || 10; // au moins 36 px entre deux années
  return years.filter(y => y % step === 0).map(y => [Date.UTC(y, 0, 1) / 86_400_000, String(y)])
    .filter(([d]) => Math.abs(at(d) - at(today)) > 50)
    .concat([[today, "aujourd'hui"]])
    .sort((a, b) => a[0] - b[0]);
};

function dcaTool() {
  const s = state.marche?.series?.[state.v.asset];
  if (!s?.points?.length) return '<div class="empty">Les prix historiques ne sont pas encore chargés. Ils viennent de la mise à jour automatique du site.</div>';
  const r = dcaRun();
  if (!r) return missing();
  const sym = state.v.asset.toUpperCase();
  const amount = num(state.v.amount);
  const today = s.points.at(-1)[0];
  if (state.v.dcaMode === 'future') {
    const years = Number(state.v.years);
    const drift = Number(state.v.drift);
    const gain = x => spc0((x / r.invested - 1) * 100);
    const move = x => spc0((x / r.lastPrice - 1) * 100);
    const later = d => today + d;
    return [
      hero(`Dans ${ans(years)}, scénario du milieu`, usd(r.final.p50), `pour ${usd(r.invested)} investis en ${fmt(r.buys)} achats de ${plain(amount)} $`),
      rows([
        ['Scénario pessimiste (1 fois sur 10 en dessous)', `${usd(r.final.p10)} · ${gain(r.final.p10)}`],
        ['Scénario du milieu', `${usd(r.final.p50)} · ${gain(r.final.p50)}`],
        ['Scénario optimiste (1 fois sur 10 au-dessus)', `${usd(r.final.p90)} · ${gain(r.final.p90)}`],
        ['Chance de finir sous la somme investie', pc(r.lossOdds, 0)],
      ]),
      chart([
        { name: 'Milieu', cls: 'c-main', pts: r.checkpoints.map(c => [c[0], c[3]]) },
        { name: 'Optimiste', cls: 'c-high', pts: r.checkpoints.map(c => [c[0], c[4]]) },
        { name: 'Pessimiste', cls: 'c-low', pts: r.checkpoints.map(c => [c[0], c[2]]) },
        { name: 'Argent investi', cls: 'c-paid', pts: r.checkpoints.map(c => [c[0], c[1]]) },
      ], { title: 'Valeur du portefeuille', y: usd, axis: usdAxis, x: m => `après ${dur(m)}`, ticks: yearTicks }),
      `<h3 class="t-h3">Prix de ${sym}</h3>`,
      rows([
        [`Dernier prix (clôture du ${day(today)})`, `${px(r.lastPrice)} $`],
        [`Dans ${ans(years)}, scénario pessimiste`, `${pxs(r.price.p10)} · ${move(r.price.p10)}`],
        [`Dans ${ans(years)}, scénario du milieu`, `${pxs(r.price.p50)} · ${move(r.price.p50)}`],
        [`Dans ${ans(years)}, scénario optimiste`, `${pxs(r.price.p90)} · ${move(r.price.p90)}`],
        [`Hausse moyenne de ${sym} supposée`, `${spc(r.usedCagr, 0)} par an`],
      ]),
      chart([
        { name: 'Milieu', cls: 'c-main', pts: r.prices.map(c => [later(c[0]), c[2]]) },
        { name: 'Optimiste', cls: 'c-high', pts: r.prices.map(c => [later(c[0]), c[3]]) },
        { name: 'Pessimiste', cls: 'c-low', pts: r.prices.map(c => [later(c[0]), c[1]]) },
        { name: 'Prix réel', key: 'price', cls: 'c-price', pts: s.points },
      ], { title: `Prix de ${sym}, échelle log`, y: pxs, axis: pxAxis, log: true, x: d => (d > today ? monthYear(d) : day(d)),
        ticks: priceTicks(today), snap: s.points.map(p => p[0]).concat(r.prices.slice(1).map(c => later(c[0]))), tolerance: 0, marks: [today] }),
      note(`À gauche de la ligne pointillée, le vrai prix de ${sym} sur OKX. À droite, les trois scénarios. Échelle log : un doublement du prix prend toujours la même hauteur, de 10 000 à 20 000 $ comme de 100 000 à 200 000 $.`),
      note(drift === 1
        ? `Base : les ${fmt(r.histYears, 1)} dernières années de ${sym} sur OKX, où il a pris ${spc(r.histCagr, 0)} par an en moyenne. C'est une période très haussière : rien ne garantit que ${sym} refasse aussi bien sur ${ans(years)}. Compare avec « Moitié moins de hausse » et « Aucune hausse ».`
        : `Mêmes secousses que les ${fmt(r.histYears, 1)} dernières années, avec ${drift ? 'moitié moins de' : 'aucune'} hausse de fond. Ce n'est pas une prévision : c'est une fourchette de ce qui peut arriver.`, 'warn-inline'),
    ].join('');
  }
  const better = r.value >= r.lump.value;
  const first = r.series[0][0];
  return [
    hero("Valeur aujourd'hui", usd(r.value), `${spc(r.returnPct, 1)} pour ${usd(r.invested)} investis en ${fmt(r.buys)} achats de ${plain(amount)} $`),
    rows([
      ['Prix moyen payé', `${px(r.avgPrice)} $ · ${sym} vaut ${px(r.lastPrice)} $`],
      ['Quantité accumulée', `${qty(r.units)} ${sym}`],
      ['Tout acheter le premier jour', `${usd(r.lump.value)} · ${spc(r.lump.returnPct, 1)} (à ${px(r.lump.price)} $)`],
      ['Pire moment', r.worst.day != null ? `${spc(r.worst.pct, 1)} le ${day(r.worst.day)}` : 'jamais en perte'],
    ]),
    chart([
      { name: 'DCA', cls: 'c-main', pts: r.series.map(x => [x[0], x[2]]) },
      { name: 'Achat unique', cls: 'c-alt', pts: r.series.map(x => [x[0], x[3]]) },
      { name: 'Argent investi', cls: 'c-paid', pts: r.series.map(x => [x[0], x[1]]) },
    ], { title: 'Valeur du portefeuille', y: usd, axis: usdAxis, x: day, dates: true }),
    note(better
      ? "Sur cette période, le DCA a fait mieux qu'un achat unique : les achats réguliers ont profité des baisses."
      : "Sur cette période, tout acheter le premier jour a fait mieux : le prix a surtout monté. Le DCA sert à lisser le risque d'acheter au mauvais moment, pas à gagner plus."),
    `<h3 class="t-h3">Prix de ${sym}</h3>`,
    rows([
      [`Prix au départ (${day(first)})`, `${px(r.lump.price)} $`],
      [`Dernier prix (clôture du ${day(today)})`, `${px(r.lastPrice)} $ · ${spc((r.lastPrice / r.lump.price - 1) * 100, 1)}`],
    ]),
    chart([
      { name: `Prix de ${sym}`, key: 'price', cls: 'c-price', pts: s.points.filter(p => p[0] >= first) },
      { name: 'Ton prix moyen', cls: 'c-main', pts: r.cost },
    ], { title: `Prix de ${sym} et ton prix moyen`, y: d => `${px(d)} $`, axis: usdAxis, x: day, dates: true }),
    note(`Quand le prix de ${sym} passe sous ton prix moyen, le DCA est en perte. Chaque achat sous ce prix moyen le fait baisser.`),
  ].join('');
}

// Onglet « Comment c'est calculé » du simulateur DCA, avec les chiffres du calcul en cours.
function dcaMethod() {
  const s = state.marche?.series?.[state.v.asset];
  const r = dcaRun();
  if (!s?.points?.length || !r) return null;
  const sym = state.v.asset.toUpperCase();
  const amount = `${plain(num(state.v.amount))} $`;
  const fee = pc(num(state.v.spotFee) ?? 0, 1);
  const every = EVERY[state.v.every];
  if (state.v.dcaMode === 'future') {
    const years = Number(state.v.years);
    const drift = Number(state.v.drift);
    const runs = fmt(r.runs);
    return [
      ['Les données', `Les prix de clôture de ${sym} sur OKX, jour par jour, du ${day(s.points[0][0])} au ${day(s.points.at(-1)[0])} : ${fmt(r.histYears, 1)} ans de vraies hausses et de vraies chutes. Sur cette période, ${sym} a pris ${spc(r.histCagr, 0)} par an en moyenne.`],
      ['Des morceaux du passé', `Le simulateur découpe ce passé en morceaux de ${r.block} jours qui se suivent. Chaque morceau garde les vraies variations, jour après jour.`],
      ['Un avenir possible', `Il tire ${fmt(Math.ceil(r.days / r.block))} morceaux au hasard et les met bout à bout pour couvrir ${ans(years)}, en partant du dernier prix (${px(r.lastPrice)} $).`],
      ['Tes achats', `Dans cet avenir, il achète pour ${amount} de ${sym} ${every} au prix du jour, moins ${fee} de frais : ${fmt(r.buys)} achats, ${usd(r.invested)} investis. À la fin, il regarde ce que valent les ${sym} accumulés.`],
      [`${runs} avenirs`, `Il recommence ${runs} fois avec d'autres tirages, puis classe les résultats du plus bas au plus haut. Pessimiste : 1 avenir sur 10 finit plus bas. Milieu : la moitié fait mieux, l'autre moitié moins bien. Optimiste : 1 avenir sur 10 finit plus haut.`],
      [`Le prix de ${sym}`, `Les prix de ${sym} de ces ${runs} avenirs sont classés de la même façon, mois par mois : ce sont les trois courbes à droite de « aujourd'hui ».`],
      ["L'hypothèse", drift === 1
        ? `« Comme le passé » : les morceaux sont pris tels quels, avec la hausse moyenne des ${fmt(r.histYears, 1)} dernières années (${spc(r.usedCagr, 0)} par an).`
        : drift
          ? `« Moitié moins de hausse » : chaque jour, le simulateur retire la moitié de la hausse moyenne du passé. Les secousses restent les mêmes, mais la tendance de fond tombe à ${spc(r.usedCagr, 0)} par an.`
          : '« Aucune hausse » : chaque jour, le simulateur retire toute la hausse moyenne du passé. Il ne reste que les secousses : le prix monte et descend sans tendance de fond.'],
      ['Les limites', `Ce n'est pas une prévision. Le simulateur ne fait que remélanger le passé : un mois pire que le pire mois de ces ${fmt(r.histYears, 1)} ans (ou meilleur que le meilleur) ne peut pas arriver dans ses avenirs.`],
    ];
  }
  const first = r.series[0][0];
  return [
    ['Les données', `Les vrais prix de clôture de ${sym} sur OKX, jour par jour, du ${day(first)} au ${day(r.series.at(-1)[0])}.`],
    ['Tes achats', `Le premier jour, puis ${every}, le simulateur achète pour ${amount} de ${sym} au prix de clôture, moins ${fee} de frais : ${fmt(r.buys)} achats, ${usd(r.invested)} investis.`],
    ["Valeur aujourd'hui", `Les ${qty(r.units)} ${sym} accumulés multipliés par le dernier prix (${px(r.lastPrice)} $) : ${usd(r.value)}.`],
    ['Prix moyen payé', `L'argent investi, frais retirés, divisé par la quantité achetée : ${px(r.avgPrice)} $. C'est la courbe orange du graphique du prix.`],
    ['Tout acheter le premier jour', `Les mêmes ${usd(r.invested)} investis d'un coup le ${day(first)}, à ${px(r.lump.price)} $, pour comparer.`],
    ['Pire moment', r.worst.day != null
      ? `Le jour où la valeur du portefeuille était le plus en dessous de l'argent déjà investi : le ${day(r.worst.day)} (${spc(r.worst.pct, 1)}).`
      : "Le jour où la valeur du portefeuille était le plus en dessous de l'argent déjà investi. Ici, elle ne l'a jamais été."],
  ];
}

// Intérêts composés
function compose() {
  const v = vals(['capital', 'rate', 'months', 'monthly', 'goal']);
  const r = compound({ capital: v.capital ?? 0, ratePct: v.rate, months: Math.round(v.months ?? 0), monthly: v.monthly ?? 0, target: v.goal });
  if (!r) return missing();
  return [
    hero(`Capital après ${dur(Math.round(v.months))}`, usd(r.final), r.multiple ? `×${fmt(r.multiple, 2)} le capital de départ` : ''),
    rows([
      ['Argent versé', usd(r.paid)],
      ['Gains', signed(r.gains)],
      ['Gain sur un an à ce rythme', spc(((1 + v.rate / 100) ** 12 - 1) * 100, 1)],
      v.goal > 0 && [`Objectif de ${usd(v.goal)}`, r.reach == null ? 'pas atteint en 100 ans' : r.reach === 0 ? 'déjà atteint' : `atteint après ${dur(r.reach)}`],
    ]),
    chart([
      { name: 'Capital', cls: 'c-main', pts: r.series.map(x => [x[0], x[2]]) },
      { name: 'Argent versé', cls: 'c-paid', pts: r.series.map(x => [x[0], x[1]]) },
    ], { title: 'Capital du compte', y: usd, axis: usdAxis, x: m => `après ${dur(m)}`, tick: m => `${m} mois` }),
    note("Un rythme régulier chaque mois n'existe pas en trading : certains mois perdent. C'est un ordre de grandeur, pas une promesse."),
  ].join('');
}

// Séries de pertes
function series() {
  const v = vals(['winrate', 'winR', 'risk', 'trades']);
  const r = streaks({ winRatePct: v.winrate, winR: v.winR, riskPct: v.risk, trades: Math.round(v.trades ?? 0) });
  if (!r) return missing();
  const n = Math.round(v.trades);
  const signedPct = y => `${y >= 0 ? '+' : '−'}${fmt(Math.abs(y), 1)} %`;
  return [
    hero(`Sur ${n} trades, prépare-toi à`, `${r.losingStreak.p95} pertes d'affilée`, `C'est le pire cas normal : 1 parcours sur 20 fait pire. Dans un parcours moyen, ${r.losingStreak.median} d'affilée.`),
    rows([
      ['Baisse du compte à encaisser', `−${pc(r.drawdown.p95, 1)} au pire cas normal · −${pc(r.drawdown.median, 1)} en moyenne`],
      [`Résultat après ${n} trades`, `${spc(r.final.median, 1)} en moyenne`],
      ['Fourchette (9 parcours sur 10)', `de ${spc(r.final.p5, 1)} à ${spc(r.final.p95, 1)}`],
      ['Chance de finir en perte', pc(r.lossOdds, 0)],
      ['Gain moyen par trade', `${r.expectancyR >= 0 ? '+' : '−'}${fmt(Math.abs(r.expectancyR), 2)} fois le risque`],
    ]),
    chart([
      { name: 'Parcours moyen', cls: 'c-main', pts: r.curves.median.map((y, i) => [i, y]) },
      { name: 'Chanceux', cls: 'c-high', pts: r.curves.p95.map((y, i) => [i, y]) },
      { name: 'Malchanceux', cls: 'c-low', pts: r.curves.p5.map((y, i) => [i, y]) },
    ], { title: 'Gain ou perte du compte', y: signedPct, x: i => `après ${i} trade${i > 1 ? 's' : ''}`, tick: i => `trade ${i}`, ref: 0 }),
    note(`Chanceux et malchanceux : 1 parcours sur 20 fait mieux ou pire. En clair : si tu enchaînes ${r.losingStreak.p95} pertes, la stratégie n'est pas cassée, c'est prévu. Le danger, c'est d'augmenter le risque pour se refaire, ou d'arrêter juste avant les gros gagnants qui paient tout.`),
  ].join('');
}

// Prix moyen d'entrée : autant d'achats que tu veux
function buysList() {
  try {
    const a = JSON.parse(state.v.buys);
    if (Array.isArray(a) && a.length) return a.map(b => [String(b?.[0] ?? ''), String(b?.[1] ?? '')]).slice(0, 50);
  } catch { /* liste abîmée : on repart des valeurs de départ */ }
  return JSON.parse(DEFAULTS.buys);
}
function moyen() {
  const v = vals(['now', 'avgTarget', 'spotFee']);
  const buys = buysList().map(([p, a]) => ({ price: num(p), amount: num(a) }));
  const r = averageEntry(buys, { current: v.now, target: v.avgTarget, feePct: v.spotFee ?? 0 });
  if (!r) return missing();
  const out = [hero("Prix moyen d'entrée", `${px(r.avg)} $`, `${r.count} achat${r.count > 1 ? 's' : ''} · ${usd(r.invested)} investis · frais compris`)];
  if (r.value != null) {
    out.push(rows([
      ['Valeur au prix actuel', `${usd(r.value)} · ${signed(r.pnl)} (${spc(r.pnlPct, 1)})`],
      ['Quantité', qty(r.units)],
      ['Hausse nécessaire pour revenir à zéro', r.toBreakEvenPct > 0 ? spc(r.toBreakEvenPct, 1) : 'déjà en gain'],
      v.avgTarget > 0 && [`Pour un prix moyen à ${px(v.avgTarget)} $`, r.toTarget != null ? `acheter ${usd(r.toTarget)} maintenant` : 'impossible : le prix visé doit être entre le prix actuel et ton prix moyen'],
    ]));
    if (r.toTarget != null && r.toTarget > r.invested) out.push(note('Pour y arriver, il faut remettre plus que tout ce que tu as déjà investi. Moyenner à la baisse grossit la position sur un actif qui baisse : à faire avec un plan, pas pour se refaire.', 'warn-inline'));
  }
  return out.join('');
}

// Risque / rendement
function rr() {
  const v = vals(['entry', 'stop', 'target', 'fee', 'winrate', 'risk']);
  const r = riskReward({ entry: v.entry, stop: v.stop, target: v.target, feePct: v.fee ?? 0, winRatePct: v.winrate });
  if (!r) return missing();
  const wrong = r.rawRR <= 0;
  const out = [hero(`Ratio R:R (${r.side}, frais compris)`, wrong ? '—' : `1 : ${fmt(r.rr, 2)}`, wrong ? '' : `brut 1 : ${fmt(r.rawRR, 2)}`)];
  if (wrong) return out.concat(note("L'objectif est du mauvais côté de l'entrée par rapport au stop.", 'warn-inline')).join('');
  out.push(rows([
    ['Objectif', `${spc(r.targetPct)} du prix`],
    ['Stop', `−${pc(r.stopPct)} du prix`],
    ['Gagnants nécessaires pour être à zéro', r.breakEvenWinRate != null ? pc(r.breakEvenWinRate, 1) : 'impossible : les frais mangent le gain'],
    r.expectancy != null && ['Gain moyen par trade', `${r.expectancy >= 0 ? '+' : '−'}${fmt(Math.abs(r.expectancy), 2)} R${v.risk > 0 ? ` · ${spc(r.expectancy * v.risk)} du compte` : ''}`],
  ]));
  out.push(`<div class="t-sub">Prix des objectifs en R</div><div class="t-levels">${r.levels.map(l => `<span><i>${l.k}R</i>${px(l.price)}</span>`).join('')}</div>`);
  if (r.expectancy != null) {
    out.push(r.expectancy >= 0
      ? note(`Avec ${pc(v.winrate, 0)} de gagnants qui vont tous à l'objectif, chaque trade rapporte en moyenne ${fmt(r.expectancy, 2)} fois la somme risquée.`)
      : note(`Avec ${pc(v.winrate, 0)} de gagnants, ce trade perd de l'argent sur la durée : il faut au moins ${pc(r.breakEvenWinRate, 1)} de gagnants ou un objectif plus loin.`, 'warn-inline'));
  }
  return out.join('');
}

// Convertisseur. Valeur d'une unité en dollars : clôtures du site, puis OKX en direct ; euro : BCE.
const rates = { USD: 1 };
const rateSrc = {};
let live = null;
function seedRates() {
  for (const s of ['BTC', 'ETH', 'SOL']) {
    const p = state.marche?.series?.[s.toLowerCase()]?.points?.at(-1)?.[1];
    if (p && rateSrc[s] !== 'OKX en direct') { rates[s] = p; rateSrc[s] = 'dernière clôture'; }
  }
  const e = state.outils?.eur;
  if (e?.usd && !rateSrc.EUR?.startsWith('BCE, en direct')) { rates.EUR = e.usd; rateSrc.EUR = `BCE, ${e.date}`; }
}
function liveRates() {
  if (live) return live;
  live = Promise.all([
    ...['BTC', 'ETH', 'SOL'].map(s => fetch(`https://www.okx.com/api/v5/market/ticker?instId=${s}-USDT`).then(r => r.json())
      .then(j => { const p = Number(j.data?.[0]?.last); if (p > 0) { rates[s] = p; rateSrc[s] = 'OKX en direct'; } })),
    fetch('https://api.frankfurter.app/latest?from=EUR&to=USD').then(r => r.json())
      .then(j => { const p = Number(j.rates?.USD); if (p > 0) { rates.EUR = p; rateSrc.EUR = `BCE, en direct (${j.date})`; } }),
  ].map(p => p.catch(() => {}))).then(() => { if (page.classList.contains('on') && state.tool === 'convertir') renderResult(); });
  return live;
}
function convertir() {
  liveRates();
  const v = vals(['convAmount', 'convFrom', 'convTo']);
  const r = convert(v.convAmount, v.convFrom, v.convTo, rates);
  const sym = c => ({ USD: '$', EUR: '€' })[c] || c;
  const shown = (n, c) => (['USD', 'EUR'].includes(c) ? `${fmt(n, n >= 1000 ? 0 : 2)} ${sym(c)}` : `${qty(n)} ${c}`);
  const typed = (n, c) => `${plain(n)} ${sym(c)}`;
  if (r == null) {
    if (v.convAmount == null) return missing();
    const gone = [v.convFrom, v.convTo].filter(c => !rates[c]).map(sym).join(' et ');
    return `<div class="empty">Le cours ${esc(gone)} n'a pas pu être chargé. Réessaie dans un instant.</div>`;
  }
  return [
    hero(`${typed(v.convAmount, v.convFrom)} =`, shown(r, v.convTo)),
    rows(['BTC', 'ETH', 'SOL', 'EUR'].filter(c => rates[c]).map(c => [`1 ${sym(c)}`, `${fmt(rates[c], rates[c] >= 100 ? 0 : 4)} $ <span class="muted">· ${rateSrc[c]}</span>`])),
  ].join('');
}

// Flux des ETF
function etfTool() {
  const etf = state.outils?.etf?.[state.v.etfAsset];
  const s = flowSummary(etf);
  if (!s) return noData();
  const name = state.v.etfAsset === 'btc' ? 'bitcoin' : 'ether';
  const n = state.v.etfPeriod === 'all' ? etf.days.length : Math.round(Number(state.v.etfPeriod) * 5 / 7); // jours de bourse
  const shown = etf.days.slice(-n);
  const streak = s.streak === 0 ? '' : `${Math.abs(s.streak)} jour${Math.abs(s.streak) > 1 ? 's' : ''} ${s.streak > 0 ? "d'entrées" : 'de sorties'} d'affilée`;
  return [
    hero(`ETF ${name}, ${day(s.last.day)}`, smus(s.last.total), streak),
    rows([
      ['5 derniers jours de bourse', smus(s.d5)],
      ['20 derniers jours de bourse', smus(s.d20)],
      [etf.days.length > 300 ? 'Depuis le lancement' : `Depuis le ${day(etf.days[0][0])}`, smus(s.total)],
    ]),
    chart([{ name: 'Flux du jour', bars: true, pts: shown.map(d => [d[0], d[1]]) }], { title: 'Flux quotidiens', y: mus, x: day, dates: true }),
    `<div class="t-sub">Par émetteur, 20 derniers jours de bourse</div><div class="wrap flat"><table class="static"><thead><tr><th class="l">ETF</th><th>Dernier jour</th><th>20 jours</th></tr></thead><tbody>${
      s.byIssuer.slice(0, 8).map(i => `<tr><td class="l">${esc(i.name)}</td><td class="num">${smus(i.last)}</td><td class="num">${smus(i.d20)}</td></tr>`).join('')}</tbody></table></div>`,
    note(`Source : farside.co.uk, en millions de dollars. ${updated(`etf_${state.v.etfAsset}`)}`),
    implies(ZONES.etf, byRank(rolling(etf.days.map(d => [d[0], d[1] * 5]), 5)), state.v.etfAsset, `${etf.days.length} jours de bourse`),
  ].join('');
}

// Funding des perpétuels
function fundingTool() {
  const list = state.outils?.funding;
  if (!list?.length) return noData();
  const sorted = [...list].sort((a, b) => b.okx - a.okx);
  const f4 = v => (v == null ? '<span class="muted">—</span>' : `<span class="${fundingZone(v) === 'tres' ? 'down' : fundingZone(v) === 'neg' ? 'up' : ''}">${v >= 0 ? '+' : '−'}${fmt(Math.abs(v), 4)} %</span>`);
  const p4 = v => `${v >= 0 ? '+' : '−'}${fmt(Math.abs(v), 4)} %`;
  // Valeur du milieu (médiane) : un seul actif extrême ne fausse pas la lecture, contrairement à une moyenne.
  const mid = percentile(sorted.map(f => f.okx).reverse(), 50);
  const mood = { tres: 'Les traders sont très chargés en longs', charge: 'Les traders penchent vers la hausse', neg: 'Les traders penchent vers la baisse', calme: 'Le levier est normal' }[fundingZone(mid)];
  const majors = ['BTC', 'ETH'].map(s => list.find(f => f.sym === s)).filter(Boolean).map(f => `${f.sym} ${p4(f.okx)}`).join(', ');
  const extremes = sorted.filter(f => Math.abs(f.okx) >= 0.05);
  const them = extremes.length > 1 ? 'ces actifs' : 'cet actif';
  const why = extremes.every(f => f.okx < 0) ? `beaucoup de shorts sur ${them} : une hausse brutale peut les forcer à racheter` : `levier très chargé sur ${them}`;
  return [
    hero('Funding typique des 20 plus gros perpétuels', p4(mid), `${mood}. Par 8 h sur OKX${majors ? ` · ${majors}` : ''}.`),
    extremes.length ? note(`Hors norme : ${extremes.map(f => `${esc(f.sym)} ${p4(f.okx)}`).join(', ')}, ${why}.`, 'warn-inline') : '',
    `<div class="wrap flat"><table class="static"><thead><tr><th class="l">Actif</th><th>OKX / 8 h</th><th>Hyperliquid / 8 h</th><th>Sur un an</th></tr></thead><tbody>${
      sorted.map(f => `<tr><td class="l">${esc(f.sym)}</td><td class="num">${f4(f.okx)}</td><td class="num">${f4(f.hyperliquid)}</td><td class="num">${spc(annualFunding(f.okx), 1)}</td></tr>`).join('')}</tbody></table></div>`,
    note(`En rouge : funding élevé, beaucoup de longs à levier (risque de chute en chaîne). En vert : funding négatif, beaucoup de shorts (risque de squeeze à la hausse). « Sur un an » : ce que toucherait un short gardé un an à ce taux. ${updated('funding')}`),
    btcFunding(),
  ].join('');
}

// Funding du BTC jour par jour (courbe de l'onglet Marché) : son historique et ce qu'il implique.
function btcFunding() {
  const pts = state.marche?.series?.funding?.points;
  if (!pts?.length) return '';
  const last = pts.at(-1)[1];
  return [
    `<h3 class="t-h3">Le funding du bitcoin, jour par jour</h3>`,
    hero('Funding BTC, moyenne du jour', `${last >= 0 ? '+' : '−'}${fmt(Math.abs(last), 4)} %`, `par 8 h sur OKX · ${ZONES.funding.find(z => z.id === fundingZone(last)).name.toLowerCase()}`),
    chart([{ name: 'Funding BTC', cls: 'c-main', pts }], { title: 'Funding BTC, en % par 8 h', y: y => `${fmt(y, 4)} %`, x: day, dates: true, ref: 0 }),
    implies(ZONES.funding, { pts, zoneOf: fundingZone }, 'btc', `${pts.length} jours de funding`),
  ].join('');
}

// Long / short
function longShortTool() {
  const pts = state.outils?.longShort?.[state.v.lsAsset];
  if (!pts?.length) return noData();
  const last = pts.at(-1)[1];
  const longPct = last / (1 + last) * 100;
  const sorted = pts.map(p => p[1]).sort((a, b) => a - b);
  const rank = sorted.filter(v => v <= last).length / sorted.length * 100;
  const read = rank > 85 ? "Très haut par rapport aux derniers mois : beaucoup d'optimisme, prudence sur les achats."
    : rank < 15 ? 'Très bas par rapport aux derniers mois : beaucoup de pessimisme chez les petits comptes.' : "Dans sa zone habituelle : pas d'excès.";
  return [
    hero(`Ratio long / short ${state.v.lsAsset.toUpperCase()} sur OKX`, fmt(last, 2), `${fmt(longPct, 0)} % des comptes sont en long, ${fmt(100 - longPct, 0)} % en short`),
    rows([
      ['Par rapport aux derniers mois', `plus haut que ${fmt(rank, 0)} % des jours`],
      ['Le plus haut / le plus bas', `${fmt(sorted.at(-1), 2)} / ${fmt(sorted[0], 2)}`],
    ]),
    chart([{ name: 'Ratio long / short', cls: 'c-main', pts }], { title: 'Comptes en long pour un compte en short', y: y => fmt(y, 2), x: day, dates: true, ref: 1 }),
    note(`${read} ${updated(`longShort_${state.v.lsAsset}`)}`),
    implies(ZONES.longshort, byRank(pts), state.v.lsAsset, `${pts.length} jours de données OKX`),
  ].join('');
}

// Une zone par jour, selon le rang de sa valeur parmi les jours d'avant seulement (sans regarder l'avenir).
function byRank(pts) {
  const ranks = pastRanks(pts);
  return { pts, zoneOf: (v, d) => rankZone(ranks.get(d) ?? null) };
}

// Gros traders
function topTool() {
  const a = state.v.lsAsset;
  const pts = state.outils?.topTraders?.[a];
  if (!pts?.length) return noData();
  const crowd = state.outils?.longShort?.[a] || [];
  const last = pts.at(-1)[1];
  const r = rankOf(pts.map(p => p[1]), last);
  const cLast = crowd.at(-1)?.[1];
  const cr = cLast != null ? rankOf(crowd.map(p => p[1]), cLast) : null;
  const gap = cr == null ? '' : r - cr > 35 ? "Les gros traders sont bien plus acheteurs que d'habitude, la foule beaucoup moins : un écart que beaucoup voient comme un bon signe pour la hausse."
    : cr - r > 35 ? "La foule est bien plus acheteuse que d'habitude, les gros traders beaucoup moins : un écart qui invite à la prudence."
      : 'Gros traders et foule penchent à peu près dans le même sens que d\'habitude.';
  const share = last / (1 + last) * 100;
  return [
    hero(`Gros traders ${a.toUpperCase()} sur OKX`, fmt(last, 2), `${fmt(share, 0)} % de leur argent est en long, ${fmt(100 - share, 0)} % en short`),
    rows([
      ['Par rapport aux derniers mois', `plus haut que ${fmt(r, 0)} % des jours`],
      cLast != null && ['La foule (tous les comptes)', `${fmt(cLast, 2)}, plus haut que ${fmt(cr, 0)} % des jours`],
    ]),
    gap ? note(gap) : '',
    chart([{ name: 'Gros traders', cls: 'c-main', pts }, crowd.length && { name: 'Foule', cls: 'c-alt', pts: crowd.filter(p => p[0] >= pts[0][0]) }].filter(Boolean),
      { title: 'Long pour 1 short : gros traders (argent) et foule (comptes)', y: y => fmt(y, 2), x: day, dates: true, ref: 1 }),
    note(`Source : OKX, contrats perpétuels ${a.toUpperCase()}-USDT. ${updated(`topTraders_${a}`)}`),
    implies(ZONES.top, byRank(pts), a, `${pts.length} jours de données OKX`),
  ].join('');
}

// Acheteurs / vendeurs pressés
function takerTool() {
  const a = state.v.lsAsset;
  const pts = state.outils?.taker?.[a];
  if (!pts?.length) return noData();
  const avg = rolling(pts, 7);
  if (!avg.length) return noData();
  const last = avg.at(-1)[1];
  const r = rankOf(avg.map(p => p[1]), last);
  const price = state.marche?.series?.[a]?.points;
  const pCh = price ? changeOver(price, 7).at(-1)?.[1] : null;
  const diverge = pCh == null ? '' : last > 51 && pCh < -1 ? 'Les acheteurs poussent mais le prix a baissé sur la semaine : des vendeurs patients absorbent les achats, signe de faiblesse.'
    : last < 49 && pCh > 1 ? 'Les vendeurs poussent mais le prix a monté sur la semaine : des acheteurs patients absorbent les ventes, plutôt un signe de force.'
      : '';
  return [
    hero(`Achats pressés sur ${a.toUpperCase()}, moyenne 7 jours`, `${fmt(last, 1)} %`, `${last >= 50 ? 'Les acheteurs' : 'Les vendeurs'} poussent un peu plus · hier : ${fmt(pts.at(-1)[1], 1)} %`),
    rows([
      ['Par rapport aux derniers mois', `plus haut que ${fmt(r, 0)} % des jours`],
      pCh != null && [`Prix ${a.toUpperCase()} sur 7 jours`, spc(pCh, 1)],
    ]),
    diverge ? note(diverge, 'warn-inline') : '',
    chart([{ name: 'Du jour', cls: 'c-paid', pts }, { name: 'Moyenne 7 jours', cls: 'c-main', pts: avg }],
      { title: 'Part des achats pressés dans le volume', y: y => `${fmt(y, 1)} %`, x: day, dates: true, ref: 50 }),
    note(`Source : OKX, volume des ordres « au marché » sur tous les contrats ${a.toUpperCase()}. ${updated(`taker_${a}`)}`),
    implies(ZONES.taker, byRank(avg), a, `${avg.length} jours de données OKX`),
  ].join('');
}

// Peur et avidité
function fngTool() {
  const pts = state.marche?.series?.fng?.points;
  if (!pts?.length) return noData();
  const last = pts.at(-1)[1];
  const z = ZONES.fng.find(x => x.id === fngZone(last));
  const back = n => pts.find(p => p[0] >= pts.at(-1)[0] - n)?.[1];
  const w = back(7);
  const m = back(30);
  const shown = pts.slice(-365);
  return [
    hero('Peur et avidité (crypto)', `${fmt(last, 0)} / 100`, z.name),
    rows([
      w != null && ['Il y a 7 jours', `${fmt(w, 0)} (${ZONES.fng.find(x => x.id === fngZone(w)).name.toLowerCase()})`],
      m != null && ['Il y a 30 jours', `${fmt(m, 0)} (${ZONES.fng.find(x => x.id === fngZone(m)).name.toLowerCase()})`],
      ['Sur un an', `de ${fmt(Math.min(...shown.map(p => p[1])), 0)} à ${fmt(Math.max(...shown.map(p => p[1])), 0)}`],
    ]),
    chart([{ name: 'Peur et avidité', cls: 'c-main', pts: shown }], { title: 'Indice sur un an (0 = panique, 100 = euphorie)', y: y => fmt(y, 0), x: day, dates: true, ref: 50 }),
    note(`Source : alternative.me. ${updated('fng', state.marche)}`),
    implies(ZONES.fng, { pts, zoneOf: fngZone }, 'btc', `${pts.length} jours d'indice`),
  ].join('');
}

// Open interest
function oiTool() {
  const pts = state.marche?.series?.oi?.points;
  const price = state.marche?.series?.btc?.points;
  if (!pts?.length || !price?.length) return noData();
  const oiCh = changeOver(pts, 7);
  const pCh = new Map(changeOver(price, 7));
  const days = oiCh.filter(([d]) => pCh.has(d)).map(([d, v]) => [d, oiZone(v, pCh.get(d))]);
  const last = pts.at(-1)[1];
  const lastCh = oiCh.at(-1)?.[1];
  const lastP = pCh.get(oiCh.at(-1)?.[0]);
  const r = rankOf(pts.map(p => p[1]), last);
  const record = r >= 97 ? " C'est presque un record : beaucoup de levier dans le marché." : '';
  const big = n => `${fmt(n / 1e9, 2)} Md$`;
  return [
    hero('Contrats ouverts sur le bitcoin (OKX)', big(last), `${lastCh != null ? `${lastCh >= 0 ? '+' : '−'}${fmt(Math.abs(lastCh), 1)} % en 7 jours` : ''}`),
    rows([
      lastP != null && ['Prix BTC sur 7 jours', spc(lastP, 1)],
      ['Par rapport aux derniers mois', `plus haut que ${fmt(r, 0)} % des jours`],
    ]),
    record ? note(record.trim(), 'warn-inline') : '',
    chart([{ name: 'Open interest', cls: 'c-main', pts }], { title: 'Contrats ouverts, en dollars', y: usdAxis, x: day, dates: true }),
    note(`Source : OKX. ${updated('oi', state.marche)}`),
    implies(ZONES.oi, { pts: days, zoneOf: z => z }, 'btc', `${pts.length} jours de données OKX`),
  ].join('');
}

// Bougie du mois ou de la semaine : calculée chaque heure par le script de données (js/bougie-lib.js).
const MOIS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
const monthName = d => { const t = new Date(d * 86_400_000); return `${MOIS[t.getUTCMonth()]} ${t.getUTCFullYear()}`; };
const dayMonth = d => new Date(d * 86_400_000).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', timeZone: 'UTC' }).replace(/^1 /, '1er ');
// Les mots qui changent entre le mois (masculin) et la semaine (féminin).
const bgWords = w => (w
  ? { one: 'la semaine', these: 'les semaines', all: 'Toutes les semaines', like: 'Semaines qui ressemblent', unit: 'semaine', units: 'semaines', the: 'de la semaine', past: 'passées' }
  : { one: 'le mois', these: 'les mois', all: 'Tous les mois', like: 'Mois qui ressemblent', unit: 'mois', units: 'mois', the: 'du mois', past: 'passés' });
const pct0 = v => (v == null ? '—' : `${fmt(Math.round(v), 0)} %`);
const jours = n => `${n} jour${n > 1 ? 's' : ''}`;

function bgData() {
  const b = state.outils?.bougie?.[state.v.lsAsset];
  return b?.[state.v.bgKind] ? { b, r: b[state.v.bgKind] } : null;
}

function bougieTool() {
  const got = bgData();
  if (!got) return noData();
  const { r } = got;
  const w = r.kind === 'w';
  const W = bgWords(w);
  const sym = state.v.lsAsset.toUpperCase();
  const today = r.first + r.k - 1;
  const title = w ? `Semaine du ${dayMonth(r.first)}` : `Bougie de ${monthName(r.first)}`;
  const vsOpen = (r.close / r.open - 1) * 100;
  const S = r.similar, A = r.all;
  const at = (p, v) => `${px(p * (1 + v))} $`;
  const row = (label, a, b, warn = '') => `<tr${warn ? ' class="ref"' : ''}><td class="l">${label}</td><td class="num"><b>${pct0(a)}</b></td><td class="num">${pct0(b)}</td></tr>`;
  const t = r.test;
  // Pour la phrase de test : la tranche « environ 70 % » si elle a assez de cas, sinon la plus remplie au-dessus de 20 %.
  const cal = t && (t.calib.find(c => c.from === 60 && c.n >= 15) || t.calib.filter(c => c.from >= 20 && c.n).sort((a, b) => b.n - a.n)[0]);
  const gain = t && Math.round((1 - (t.brier.high.similar + t.brier.low.similar) / (t.brier.high.all + t.brier.low.all)) * 100);
  // Écart trop petit pour ne pas être de la chance (deux fois l'erreur normale d'un pile ou face sur ce nombre de cas).
  const coin = t && t.direction.hit - t.direction.alwaysUp < Math.max(3, 100 / Math.sqrt(t.tests));
  const bandPts = k => [[today, r.close], ...r.band.map(b => [b[0], b[k]])];
  const span = [r.first, r.first + r.len - 1];
  const flat = v => span.map(d => [d, v]);
  return [
    hero(`${title} · ${sym} · jour ${r.k} sur ${r.len}`, spc(vsOpen, 1), `depuis l'ouverture (${px(r.open)} $) · prix actuel ${px(r.close)} $ · encore ${jours(r.left)}`),
    rows([
      [`Plus haut ${W.the}`, `${px(r.high)} $ le ${dayMonth(r.highDay)}`],
      [`Plus bas ${W.the}`, `${px(r.low)} $ le ${dayMonth(r.lowDay)}`],
    ]),
    `<h3 class="t-h3">D'ici la fin ${W.the} (${jours(r.left)})</h3>`,
    `<div class="wrap flat"><table class="static t-after"><thead><tr><th class="l">Ce qui s'est passé ensuite</th><th>${W.like}<br><small>${S.n} cas</small></th><th>${W.all}<br><small>${A.n} cas</small></th></tr></thead><tbody>
      ${row(`Le prix est repassé au-dessus du plus haut (${px(r.high)} $)`, S.high, A.high)}
      ${row(`Le prix est passé sous le plus bas (${px(r.low)} $)`, S.low, A.low)}
      ${row(`${w ? 'La semaine a fini' : 'Le mois a fini'} en bougie verte, au-dessus de l'ouverture (${px(r.open)} $)`, S.green, A.green)}
      ${row(`Le prix a fini plus haut qu'aujourd'hui (${px(r.close)} $)`, S.restUp, A.restUp, 'warn')}
    </tbody></table></div>`,
    note(`« ${W.like} » : les ${S.n} ${W.units} ${W.past} qui, avec ${jours(r.left)} restants, étaient le plus près de la même situation : même écart avec l'ouverture, le plus haut et le plus bas, en tenant compte de l'agitation du marché à ce moment-là. Données Bitstamp depuis ${monthName(r.since)} (${r.periods} ${W.units}).`),
    `<div class="t-sub">Jusqu'où le prix est allé ensuite, dans ${W.these} qui ressemblent</div>`,
    rows([
      ['Plus forte hausse (1 cas sur 2 entre)', `${spc(S.up[0] * 100, 1)} et ${spc(S.up[2] * 100, 1)} · ${at(r.close, S.up[0])} à ${at(r.close, S.up[2])}`],
      ['Plus forte baisse (1 cas sur 2 entre)', `${spc(S.down[0] * 100, 1)} et ${spc(S.down[2] * 100, 1)} · ${at(r.close, S.down[0])} à ${at(r.close, S.down[2])}`],
      [`Prix à la fin ${W.the} (8 cas sur 10 entre)`, `${at(r.close, S.rest[0])} et ${at(r.close, S.rest[2])}`],
    ]),
    chart([
      { name: 'Prix', key: 'price', cls: 'c-price', pts: r.closes },
      { name: 'Milieu', cls: 'c-main', pts: bandPts(2) },
      { name: 'Haut de fourchette', cls: 'c-high', pts: bandPts(3) },
      { name: 'Bas de fourchette', cls: 'c-low', pts: bandPts(1) },
      { name: 'Ouverture', cls: 'c-paid', pts: flat(r.open) },
    ], { title: `${sym} : prix de clôture et fourchette des cas qui ressemblent`, y: d => `${px(d)} $`, axis: usdAxis, x: day, dates: true, marks: [today], snap: span[0] <= span[1] ? Array.from({ length: r.len }, (_, i) => r.first + i) : undefined, tolerance: 0 }),
    note(`À gauche du pointillé, le vrai prix de clôture de ${W.one === 'le mois' ? 'ce mois' : 'cette semaine'}. À droite : 8 cas sur 10 sont restés entre la courbe du haut et celle du bas, la courbe du milieu coupe les cas en deux.`),
    `<div class="t-sub">Les ${r.closest.length} ${W.units} ${W.past} qui ressemblaient le plus</div>
    <div class="wrap flat"><table class="static t-after"><thead><tr><th class="l">${w ? 'Semaine du' : 'Mois'}</th><th>Ensuite</th><th>${w ? 'Semaine entière' : 'Mois entier'}</th></tr></thead><tbody>
      ${r.closest.map(c => `<tr><td class="l">${w ? day(c.first) : monthName(c.first)}<small>${spc(c.now * 100, 1)} au jour ${r.k}</small></td><td class="num">${spc(c.rest * 100, 1)}</td><td class="num">${spc(c.end * 100, 1)}</td></tr>`).join('')}
    </tbody></table></div>`,
    note(`Sous la date : où en était ${W.one === 'le mois' ? 'ce mois' : 'cette semaine'} au jour ${r.k}, depuis l'ouverture. « Ensuite » : du jour ${r.k} jusqu'à la clôture. « ${w ? 'Semaine entière' : 'Mois entier'} » : de l'ouverture à la clôture.`),
    `<div class="t-sub">${W.all}, sans tri</div>`,
    rows([
      [`Plus haut ${W.the} déjà fait au jour ${r.k}`, `${pct0(r.already.high)} des ${W.units}`],
      [`Plus bas ${W.the} déjà fait au jour ${r.k}`, `${pct0(r.already.low)} des ${W.units}`],
    ]),
    t ? `<h3 class="t-h3">Est-ce que ça marche ? Nos tests</h3>
    <div class="t-imp"><span class="k">Testé sur ${t.tests} ${W.units}, de ${new Date(t.from * 86_400_000).getUTCFullYear()} à aujourd'hui</span>
      <p><b>La méthode</b>Pour chaque ${W.unit}, on refait le calcul en ne regardant que ${W.these} d'avant, comme si on y était, puis on compare avec ce qui s'est vraiment passé.</p>
      <p><b>Plus haut et plus bas : les % sont fiables</b>${cal ? `Quand l'outil annonçait en moyenne ${pct0(cal.said)}, c'est arrivé ${pct0(cal.real)} du temps (${cal.n} cas). ` : ''}Il se trompe ${gain > 0 ? `environ ${gain} % de moins` : 'à peu près autant'} qu'en prenant ${W.all.toLowerCase()} sans tri.</p>
      <p><b>Le sens du prix : ${coin ? 'pile ou face' : 'un petit avantage'}</b>Suivre le sens le plus fréquent des cas qui ressemblent a deviné juste ${pct0(t.direction.hit)} du temps. Parier toujours sur le même sens faisait ${pct0(t.direction.alwaysUp)}. ${coin ? `Donc la ligne « fini plus haut qu'aujourd'hui » ne prédit rien : ne t'en sers pas pour choisir entre achat et vente.` : 'C\'est peu, et ça peut changer : à prendre comme un indice, pas comme un signal.'}</p>
      <p><b>Pourquoi cette différence</b>Les % sur le plus haut et le plus bas viennent surtout de la distance à parcourir et du temps qui reste. Exemple : loin sous l'ouverture à quelques jours de la fin, finir en bougie verte demande une très forte hausse, c'est donc rare. L'outil dit jusqu'où le prix va d'habitude, pas où il va.</p>
      <p><b>Comment t'en servir</b>Pour placer tes niveaux : un objectif dans la fourchette habituelle est plus réaliste qu'un objectif au-delà. Si le plus bas a de grandes chances d'être cassé, un stop placé juste en dessous a de grandes chances d'être touché : mets-le plus loin ou réduis la taille de la position.</p>
    </div>` : '',
    note(`Source : bougies quotidiennes de Bitstamp (heure UTC). ${updated(`bougie_${state.v.lsAsset}`)} Le passé ne garantit pas l'avenir.`),
  ].join('');
}

function bougieMethod() {
  const got = bgData();
  if (!got) return null;
  const { r } = got;
  const W = bgWords(r.kind === 'w');
  return [
    ['Les données', `Les bougies quotidiennes ${state.v.lsAsset === 'eth' ? "de l'ETH" : 'du BTC'} sur Bitstamp (ouverture, plus haut, plus bas, clôture), depuis ${monthName(r.since)}. Un jour commence à minuit UTC (1 h du matin à Paris en hiver).`],
    ['La bougie en cours', `${W.one === 'le mois' ? 'Le mois commence le 1er' : 'La semaine commence le lundi'}. Aujourd'hui, c'est le jour ${r.k} sur ${r.len} : on note l'ouverture, le plus haut et le plus bas déjà faits, et le prix actuel.`],
    ['Comparer ce qui est comparable', `On prend tous ${W.these} ${W.past} au même moment, avec ${jours(r.left)} restants. Pour chacun, on mesure l'écart entre son prix et son ouverture, son plus haut et son plus bas.`],
    ["Tenir compte de l'agitation", `Une baisse de 10 % ne veut pas dire la même chose quand le marché bouge de 5 % par jour ou de 1 %. Chaque écart est donc divisé par l'agitation normale du moment (l'écart habituel entre deux jours, sur les 30 jours d'avant) et par le temps qui reste.`],
    [`Les ${r.similar.n} plus proches`, `On garde les ${r.similar.n} ${W.units} dont les trois écarts ressemblent le plus à ceux d'aujourd'hui, puis on compte ce qui leur est arrivé ensuite : plus haut dépassé, plus bas cassé, bougie verte ou rouge, plus forte hausse et plus forte baisse.`],
    ['La fourchette du graphique', 'Pour chaque jour qui reste, on classe les prix de ces cas (rapportés au prix actuel) du plus bas au plus haut : la courbe du bas laisse 1 cas sur 10 en dessous, celle du haut 1 cas sur 10 au-dessus.'],
    ['Le test', `On refait tout ça pour chaque ${W.unit} depuis 2016 en ne regardant que le passé de ce moment-là, puis on compare les % annoncés avec ce qui est arrivé. C'est le cadre « Est-ce que ça marche ? ».`],
  ];
}

// Chances du trade (ex « Objectif avant le stop ? »). Tableau préparé chaque heure par le script de données (js/objectif-lib.js).
function objectifTool() {
  const a = state.v.lsAsset;
  const T = state.outils?.objectif?.[a];
  const vol = state.outils?.fourchette?.[a]?.vol;
  if (!T || !vol || !T[state.v.hz]) return noData();
  const v = vals(['entry', 'stop', 'target', 'fee']);
  const hz = Number(state.v.hz);
  if (!(v.entry > 0 && v.stop > 0 && v.target > 0)) return missing();
  const side = v.target > v.entry && v.stop < v.entry ? 'long' : v.target < v.entry && v.stop > v.entry ? 'short' : null;
  if (!side) return note("L'objectif et le stop doivent être de chaque côté du prix d'entrée : objectif au-dessus et stop en dessous pour un achat, l'inverse pour une vente.", 'warn-inline');
  // Trade venu d'un setup (bouton « Tester ce trade ») : tant que ses prix ne sont pas modifiés, on prend l'agitation de
  // sa crypto au moment du signal (ATR noté par le setup) au lieu de celle du BTC ou de l'ETH aujourd'hui.
  const S = state.setup;
  const same = (x, y) => Math.abs(x - y) <= Math.abs(y) * 1e-9;
  const fromS = S && S.asset === a && same(v.entry, S.t.entry) && same(v.stop, S.t.sl) && same(v.target, setupTarget(S.t)) ? S : null;
  const sym = fromS ? fromS.t.symbol : a.toUpperCase();
  const sd = fromS ? setupDist(fromS.t).sd : vol / 100 / Math.sqrt(365); // mouvement typique d'une journée (fraction)
  const tg = Math.abs(v.target / v.entry - 1) * 100, st = Math.abs(v.stop / v.entry - 1) * 100;
  const dA = Math.abs(Math.log(v.target / v.entry)) / sd, dB = Math.abs(Math.log(v.stop / v.entry)) / sd;
  // Correction mesurée par le test sur des années jamais vues : si l'outil y a été trop optimiste, on baisse
  // la chance de l'objectif dans la même proportion (le reste est réparti entre stop et « rien » comme ils le sont déjà).
  const k = Math.min(1, T[hz].test.real / T[hz].test.said);
  const corrected = (Tb, x, y, h) => {
    if (!Tb?.[h]) return null;
    const kh = Math.min(1, Tb[h].test.real / Tb[h].test.said);
    const c = hitChance(Tb, h, x, y);
    if (!c) return c;
    const t = c.target * kh, rest = c.stop + c.none;
    const stop = c.stop + (c.target - t) * (rest > 0 ? c.stop / rest : 1);
    return { ...c, target: t, stop, none: Math.max(0, 100 - t - stop) };
  };
  const chanceAt = (x, y, h) => corrected(T, x, y, h);
  const chance = (x, y) => chanceAt(x, y, hz);
  const p = chance(dA, dB);
  const fee = v.fee ?? 0;
  const per100 = (pt, ps, g) => per100Lib(pt, ps, g, st, fee);
  const res = per100(p.target, p.stop, tg);
  const times = x => `${fmt(Math.round(x), 0)} %`;
  const money100 = x => `<span class="${x >= 0 ? 'up' : 'down'}">${x >= 0 ? '+' : '−'}${fmt(Math.abs(x), 0)} $</span>`;
  const word = side === 'long' ? 'Achat' : 'Vente';
  const ten = x => `${fmt(Math.round(x / 10), 0)} sur 10`;
  const sur100 = x => `${fmt(Math.round(x), 0)} fois sur 100`;
  const sgT = side === 'long' ? '+' : '−', sgS = side === 'long' ? '−' : '+';
  const day1 = `${fmt(sd * 100, 1)} %`;
  // Verdict sur la forme du trade (distances et délai), pas sur le sens du marché. Chaque verdict dit pourquoi, chiffres à l'appui.
  const verdict = dB > 15 ? { cls: 'mid', title: 'Stop presque jamais touché', why: `Ton stop est très loin (${sgS}${fmt(st, 0)} %) : il n'a quasiment jamais été atteint. La vraie question devient : le prix atteint-il ton objectif à temps ? ${ten(p.target)} en ${hz} jours. Les autres fois, le trade reste ouvert, ni gagné ni perdu. Attention : si le prix va vraiment jusqu'au stop, tu perds beaucoup.` }
    : dB < 1 ? { cls: 'bad', title: 'Stop trop serré', why: `Le prix bouge d'environ ${day1} par jour ${fromS ? 'au moment du signal' : 'en ce moment'} : un stop à ${fmt(st, 1)} % est dans le bruit d'une seule journée. Sur l'historique, il a été touché en premier ${sur100(p.stop)}${dB < GRID[0] ? ", et sûrement plus en vrai : avec des bougies d'une journée, on ne voit pas tous les allers-retours à l'intérieur de la journée. Les chiffres de ce trade sont donc trop optimistes" : ''}.` }
    : p.target < 15 ? { cls: 'bad', title: 'Objectif peu réaliste', why: `Ton objectif demande ${sgT}${fmt(tg, 1)} % en ${hz} jours, soit ${fmt(dA, 1)} fois le mouvement d'une journée normale (${day1}). Sur l'historique, le prix ne l'a touché avant ton stop que ${sur100(p.target)}.` }
      : res <= -10 ? { cls: 'bad', title: 'Trade défavorable', why: `L'objectif est touché ${sur100(p.target)} et le stop ${sur100(p.stop)}. Ce que tu gagnes quand ça marche (${sgT}${fmt(tg, 1)} %) ne compense pas ce que tu perds sinon (${sgS}${fmt(st, 1)} %) : en moyenne, ${money100(res)} pour 100 $ risqués.` }
        : res >= 10 ? { cls: 'good', title: 'Trade bien construit', why: `Avec ces distances, un trade comme celui-ci a été plutôt gagnant sur l'historique. Ça ne dit pas si le prix va monter ou baisser : il te faut quand même une bonne raison d'entrer.` }
          : { cls: 'mid', title: 'Trade équilibré', why: "Ni bon ni mauvais en soi : sur l'historique, un trade comme celui-ci est à peu près à zéro. Ce qui fera la différence, c'est ton point d'entrée (un setup)." };
  // Pistes pour le rendre plus réalisable, quand il ne l'est pas (verdict rouge, objectif touché moins d'une fois sur 3, ou stop très loin).
  const fixes = fromS ? null : verdict.cls === 'bad' || p.target < REAL || dB > 15 || (res <= -5 && dB >= 3)
    ? suggest({ chance: (x, y, h) => chanceAt(x, y, h), side, entry: v.entry, dA, dB, sd, hz, fee }) : null;
  // Même stop, objectifs à 1, 2, 3, 5 et 8 fois la distance du stop : la chance baisse quand l'objectif s'éloigne.
  const ladder = [1, 2, 3, 5, 8].map(k => {
    const move = (side === 'long' ? 1 : -1) * st * k / 100;
    const x = move > -1 ? chance(Math.abs(Math.log(1 + move)) / sd, dB) : null;
    return x && { k, pt: x.target, ps: x.stop, res: per100(x.target, x.stop, st * k), out: x.outside };
  }).filter(l => l && !l.out && st * l.k <= 100);
  return [
    fromS ? setupBox(fromS, { sd, hz, p, sur100, edge: setupEdge(fromS.history, (t, x, y) => corrected(state.outils.objectif[t.symbol === 'ETH' ? 'eth' : 'btc'], x, y, 30)?.target) }) : '',
    `<div class="t-verdict ${verdict.cls}"><span class="k">${word} ${sym} · ${hz} jours</span><b>${verdict.title}</b><p>${verdict.why}</p>
      <div class="t-bar" role="img" aria-label="Sur 10 trades : ${ten(p.target)} à l'objectif, ${ten(p.stop)} au stop, ${ten(p.none)} sans rien toucher">
        <span class="w" style="width:${p.target}%"></span><span class="l" style="width:${p.stop}%"></span><span class="n" style="width:${p.none}%"></span></div>
      <p class="t-legend"><span class="w">Objectif ${times(p.target)}</span><span class="l">Stop ${times(p.stop)}</span>${p.none >= 1 ? `<span class="n">Rien en ${hz} jours ${times(p.none)}</span>` : ''}</p></div>`,
    rows([
      ['Ton objectif', `${side === 'long' ? '+' : '−'}${fmt(tg, 1)} %`],
      ['Ton stop', `${side === 'long' ? '−' : '+'}${fmt(st, 1)} % · ${dB < 1 ? 'plus petit que' : `${fmt(dB, 1)} fois`} le mouvement d'une journée normale (${fmt(sd * 100, 1)} %)`],
      ['Pour 100 $ risqués', `${money100(res)} en moyenne par trade, frais compris${dB < GRID[0] ? ' (peu fiable, stop trop près)' : ''}`],
    ]),
    p.outside ? note("Ton objectif ou ton stop est très loin (ou très près) par rapport à l'agitation actuelle : le chiffre est moins précis.", 'warn-inline') : '',
    fixes ? fixBlock(fixes, { side, sym, hz, sd, money100, sur100 }) : '',
    `<h3 class="t-h3">Ce que ça implique</h3>
    <div class="t-imp"><span class="k">Plus l'objectif est loin, moins il est touché</span>
      <p><b>Ce que ça veut dire</b>Un gros ratio gain / risque ne rend pas un trade meilleur à lui seul : la chance de toucher l'objectif baisse à peu près autant que le gain monte.</p>
      <p><b>Ce que disent nos chiffres</b>${res >= 5 ? `Sur l'historique, un trade comme celui-ci a rapporté ${fmt(Math.abs(res), 0)} $ pour 100 $ risqués, au hasard du jour d'entrée. C'est peu : sans vraie raison d'entrer (un setup), ne compte pas dessus.` : res <= -5 ? `Sur l'historique, un trade comme celui-ci a perdu ${fmt(Math.abs(res), 0)} $ pour 100 $ risqués, au hasard du jour d'entrée. Il faut une vraie raison d'entrer (un setup) pour faire mieux.` : "Pris au hasard d'un jour à l'autre, un trade comme celui-ci ne rapporte presque rien en moyenne. Ce qui fait gagner, c'est le moment d'entrée (un setup), pas le placement du stop et de l'objectif."}</p>
      <p><b>Comment t'en servir</b>Vérifie qu'un objectif n'est pas irréaliste pour le temps que tu lui laisses, et que ton stop n'est pas dans le bruit d'une seule journée.</p></div>
    ${ladder.length >= 2 ? `<div class="t-sub">Même stop, objectif plus ou moins loin (${hz} jours, ${word.toLowerCase()} ${sym})</div>
    <div class="wrap flat"><table class="static t-after"><thead><tr><th class="l">Objectif</th><th>Touché avant le stop</th><th>Pour 100 $ risqués</th></tr></thead><tbody>
      ${ladder.map(l => `<tr><td class="l">${l.k} fois le stop<small>${side === 'long' ? '+' : '−'}${fmt(st * l.k, 1)} %</small></td><td class="num">${times(l.pt)}<small>stop d'abord ${times(l.ps)}</small></td><td class="num">${money100(l.res)}</td></tr>`).join('')}
    </tbody></table></div>` : ''}
    ${note(`Frais compris (${fmt(fee, 2)} % à l'entrée et à la sortie). Un trade qui ne touche ni l'objectif ni le stop en ${hz} jours est compté à zéro.${hz <= 3 ? " Sur 3 jours, on ne voit que 3 bougies d'une journée : quand l'objectif et le stop sont touchés le même jour, on compte le stop, donc ces chiffres sont plutôt prudents." : ''}`)}`,
    `<h3 class="t-h3">Est-ce que ça marche ? Nos tests</h3>`,
    rows([
      ['Jours testés', `${fmt(T[hz].n, 0)} jours depuis ${day(T.since)}, données Bitstamp`],
      ['Test sur des années jamais vues', `${times(T[hz].test.said)} annoncé, ${times(T[hz].test.real)} arrivé`],
    ]),
    note(`Pour chaque jour passé, on a placé un objectif et un stop aux mêmes distances (comptées en journées d'agitation de ce jour-là), puis regardé lequel le prix a touché en premier, avec les plus hauts et plus bas de chaque jour. Si les deux sont touchés le même jour, on compte le stop. Le test : on construit l'outil avec les prix d'avant ${day(T[hz].test.mid)} seulement, puis on compare, pour des trades courants (stop de 0,5 à 4 journées d'agitation, objectif de 1 à 6 fois le stop), la chance annoncée et ce qui s'est vraiment passé ensuite. ${k < 0.99 ? `L'outil y a été un peu trop optimiste : les chiffres affichés plus haut sont déjà baissés d'autant. ` : ''}Achats et ventes sont comptés ensemble : sinon la forte hausse passée du prix rendrait les achats trop optimistes. On a aussi regardé si acheter seulement quand le prix est au-dessus de sa moyenne des 200 derniers jours aidait : oui avant 2020, plus du tout après, donc on ne s'en sert pas. ${updated(`bougie_${state.v.lsAsset}`)}`),
  ].join('');
}
// Encadré d'un trade venu d'un setup : d'où vient l'agitation, et ce que les vrais setups ont fait face au hasard.
function setupBox({ t, asset }, { sd, hz, p, sur100, edge }) {
  const dayTxt = new Date(t.time).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', timeZone: 'Europe/Paris' });
  const ref = asset === 'eth' ? "l'ETH" : 'du BTC';
  const alt = !['BTC', 'ETH'].includes(t.symbol);
  const better = edge && edge.real >= edge.said + 5, worse = edge && edge.real <= edge.said - 5;
  return `<div class="t-setup"><span class="k">Trade du setup ${esc(t.symbol)} · ${t.dir === 'long' ? 'achat' : 'vente'} du ${dayTxt}</span>
    <p>Agitation${alt ? ` de ${esc(t.symbol)}` : ''} au moment du signal : ${fmt(sd * 100, 1)} % par jour, tirée du setup. Les chances viennent de l'historique ${asset === 'eth' ? 'de ' : ''}${ref}${alt ? `, faute d'années de données sur ${esc(t.symbol)} : sa façon de bouger est proche, pas identique` : ''}.</p>
    ${edge && edge.n >= 20 ? `<p><b>Ce que disent les vrais setups</b>Les ${edge.n} setups terminés des 12 derniers mois : pris un jour au hasard, des trades avec les mêmes distances auraient touché l'objectif ${sur100(edge.said)} en 30 jours. Les setups l'ont touché ${sur100(edge.real)}. ${better ? "Le moment d'entrée a donc fait mieux que le hasard." : worse ? "Ils ont donc fait moins bien que le hasard." : 'Ils ont donc fait à peu près comme le hasard.'} ${edge.n} trades, c'est peu : ${better || worse ? "l'écart est net, mais le chiffre exact peut encore bouger" : 'le chiffre peut encore bouger'}.</p>` : ''}
    <p class="t-fix-warn">Le verdict ci-dessous (${sur100(p.target)} en ${hz} jours) vaut pour un trade pris au hasard. Un setup attend un moment précis pour entrer : garde son plan. <a href="#setup/${encodeURIComponent(t.id)}">Retour à la fiche du trade</a></p></div>`;
}

// Bouton « Tester ce trade » d'une fiche trade : remplit l'outil avec ses prix et garde son agitation.
export function testTrade(t, history) {
  const asset = t.symbol === 'ETH' ? 'eth' : 'btc';
  state.setup = { t, asset, history };
  Object.assign(state.v, { lsAsset: asset, entry: String(t.entry), stop: String(t.sl), target: String(setupTarget(t)), hz: '30' });
  state.tool = 'objectif';
  save();
  location.hash = 'outils/objectif';
}

// Bloc « Comment le rendre réalisable » : chaque piste dit quoi changer, pourquoi (avec les chiffres) et ce que ça donne.
function fixBlock({ now, ideas, bestRes }, { side, hz, sd, money100, sur100 }) {
  const sgT = side === 'long' ? '+' : '−', sgS = side === 'long' ? '−' : '+';
  const tgt = s => `${px(s.target)} $ (${sgT}${fmt(s.tg, 1)} %)`;
  const stp = s => `${px(s.stop)} $ (${sgS}${fmt(s.st, 1)} %)`;
  const bar = s => `<div class="t-bar" role="img" aria-label="Sur 10 trades : ${fmt(Math.round(s.p.target / 10), 0)} à l'objectif, ${fmt(Math.round(s.p.stop / 10), 0)} au stop">
      <span class="w" style="width:${s.p.target}%"></span><span class="l" style="width:${s.p.stop}%"></span><span class="n" style="width:${s.p.none}%"></span></div>`;
  const after = s => `<p class="t-fix-res">${bar(s)}<span>Objectif ${sur100(s.p.target)} (au lieu de ${fmt(Math.round(now.p.target), 0)}) · pour 100 $ risqués : ${money100(s.res)} en moyenne${now.b < GRID[0] ? '' : ` (au lieu de ${money100(now.res)})`}</span></p>`;
  const card = (s, title, what, why, warn = '') => `<div class="t-fix">
      <b>${title}</b><p class="t-fix-what">${what}</p><p><i>Pourquoi</i>${why}</p>${after(s)}${warn ? `<p class="t-fix-warn">${warn}</p>` : ''}</div>`;
  const cards = ideas.map(s => {
    if (s.id === 'closer') return card(s, 'Viser plus près',
      `Objectif à ${tgt(s)} au lieu de ${tgt(now)}. Même stop.`,
      `Ton objectif demande un mouvement de ${fmt(now.tg, 1)} %, soit ${fmt(now.a, 1)} fois ce que le prix bouge en une journée normale (${fmt(sd * 100, 1)} %). En ${hz} jours, il a été touché avant ton stop ${sur100(now.p.target)}. Un objectif à ${fmt(s.tg, 1)} % l'a été ${sur100(s.p.target)}. En échange, chaque trade gagnant rapporte moins.`);
    if (s.id === 'wider') {
      const ex = Math.round(1000 * s.size / 10) * 10;
      return card(s, 'Stop plus loin, position plus petite',
        `Stop à ${stp(s)} au lieu de ${stp(now)}. Même objectif.`,
        `${now.b < 1 ? `Ton stop est à ${fmt(now.st, 1)} % alors que le prix bouge d'environ ${fmt(sd * 100, 1)} % par jour : une seule journée agitée suffit à le toucher.` : `Ton stop est touché en premier ${sur100(now.p.stop)} : il est trop près pour laisser le prix respirer.`} Avec un stop à ${fmt(s.st, 1)} %, il est touché ${sur100(s.p.stop)}.`,
        `Pour perdre la même somme si le stop est touché, réduis ta position : ${fmt(1000, 0)} $ deviennent ${fmt(ex, 0)} $ (${fmt(Math.round((1 - s.size) * 100), 0)} % plus petite).`);
    }
    if (s.id === 'time') return card(s, `Laisser ${s.hz} jours au trade`,
      `Mêmes prix, mais tu gardes le trade jusqu'à ${s.hz} jours au lieu de ${hz}.`,
      `En ${hz} jours, le prix n'a souvent pas le temps d'aller aussi loin : ${sur100(now.p.none)}, il ne touche ni l'objectif ni le stop. En ${s.hz} jours, l'objectif est touché ${sur100(s.p.target)}.`,
      'Ton argent reste bloqué plus longtemps, et le stop a lui aussi plus de temps pour être touché.');
    if (s.id === 'shape') {
      const bigger = s.size > 1;
      return card(s, 'Le réglage qui a le mieux marché',
        `Stop à ${stp(s)} et objectif à ${tgt(s)}.`,
        `On a essayé tous les stops entre 1 et 4 fois le mouvement d'une journée normale, avec tous les objectifs, sur ${hz} jours. C'est ce couple qui a donné le meilleur résultat moyen sur l'historique, avec un objectif touché au moins 1 fois sur 4.`,
        `Pour risquer la même somme, ${bigger ? 'ta position peut être plus grosse' : 'réduis ta position'} : ${fmt(1000, 0)} $ deviennent ${fmt(Math.round(1000 * s.size / 10) * 10, 0)} $. Attention : c'est le meilleur de plusieurs centaines d'essais sur le même historique, donc un peu chanceux.${s.res < 10 ? ` Et ${fmt(Math.round(s.res), 0)} $ pour 100 $ risqués, c'est presque zéro.` : ''}`);
    }
    if (s.id === 'wait') return card(s, 'Attendre un meilleur prix',
      `Ordre d'${side === 'long' ? 'achat' : 'vente'} à ${px(s.entry)} $ (${fmt(s.pull, 1)} % ${side === 'long' ? 'plus bas' : 'plus haut'}). Même stop, même objectif.`,
      `Ton stop est loin (${fmt(now.st, 1)} %) pour ce que tu peux gagner (${fmt(now.tg, 1)} %). En entrant à ce prix, tu risques ${fmt(s.st, 1)} % pour viser ${fmt(s.tg, 1)} %. Mais le prix n'y revient que ${sur100(s.fill)} dans les ${hz} jours : le reste du temps, ton ordre n'est pas exécuté et tu rates le trade.`,
      "Quand le prix revient vers ton stop, ce n'est pas un jour pris au hasard : ce chiffre est moins sûr que les autres.");
    return '';
  });
  const none = (now.res <= 0 || now.b < GRID[0]) && !ideas.some(s => s.res > 0 && s.id !== 'wait');
  const best = bestRes == null ? '' : ` Même le meilleur réglage de stop et d'objectif qu'on trouve pour ce délai fait ${money100(bestRes)} pour 100 $ risqués en moyenne : c'est le moment d'entrée qui fait gagner, pas les distances.`;
  if (none) cards.push(`<div class="t-fix"><b>Passer ton tour</b><p>${ideas.length ? 'Aucune de ces pistes ne rend ce trade à la fois réalisable et gagnant sur l\'historique.' : 'Changer ton stop ou ton objectif ne rend pas ce trade gagnant sur l\'historique.'}${best} Le plus sage : attendre un vrai signal d'entrée, par exemple dans l'onglet Setups.</p></div>`);
  return `<h3 class="t-h3">Comment le rendre plus réalisable</h3>
    ${note("Chaque piste est calculée avec le même historique que le chiffre du haut. Rapprocher l'objectif ou éloigner le stop augmente la chance de gagner, mais chaque gain rapporte moins : aucune piste ne rend un trade gagnant à coup sûr.")}
    <div class="t-fixes">${cards.join('')}</div>`;
}
function objectifMethod() {
  return [
    ["L'agitation du moment", "On mesure de combien le prix bouge en une journée en ce moment (même calcul que la Fourchette probable : un mélange des 30, 90 et 365 derniers jours)."],
    ['Les distances', "Ton objectif et ton stop sont convertis en « journées d'agitation ». Un stop à 2 % quand le prix bouge de 2 % par jour est à 1 journée d'agitation."],
    ["L'historique", "Pour chaque jour depuis 2013 (2018 pour l'ETH), on place un objectif et un stop aux mêmes distances, puis on suit les plus hauts et plus bas des jours suivants : objectif d'abord, stop d'abord, ou ni l'un ni l'autre dans le temps laissé."],
    ['Le résultat', "On compte la part de chaque issue sur tous ces jours. Le résultat moyen part de là : gain si l'objectif est touché, perte si c'est le stop, zéro sinon, moins les frais."],
    ['Un trade venu d\'un setup', "Avec le bouton « Tester ce trade » d'une fiche trade, l'agitation est celle de la crypto au moment du signal : sa variation moyenne sur une journée (plus haut moins plus bas), divisée par 1,3. Pour une crypto autre que le BTC et l'ETH, les chances sont lues dans l'historique du BTC. On compare aussi les setups terminés des 12 derniers mois à ce qu'aurait donné le hasard."],
    ['Ce que ça ne dit pas', "Le jour d'entrée est pris au hasard. Un bon setup peut faire mieux que ces chiffres : c'est justement ce qu'il doit prouver."],
  ];
}

// Fourchette probable : préparée par le script de données (js/fourchette-lib.js) à chaque passage complet, environ
// toutes les 1 h 30, avec les bougies Bitstamp. Dans la page, les bornes sont recalées sur le prix en direct d'OKX.
import { priceGap, shiftRanges } from './fourchette-lib.js';
const pm = n => `±${fmt(n, 1)} %`;
const fLive = {}; // prix en direct par actif : { p, t } ; demandé au plus une fois par minute
let fAsk = 0;
function fourchetteLive() {
  if (Date.now() - fAsk < 60_000) return;
  fAsk = Date.now();
  Promise.all(['BTC', 'ETH'].map(s => fetch(`https://www.okx.com/api/v5/market/ticker?instId=${s}-USDT`, { cache: 'no-store' }).then(r => r.json())
    .then(j => { const p = Number(j.data?.[0]?.last); if (p > 0) fLive[s.toLowerCase()] = { p, t: Date.now() }; }).catch(() => {})))
    .then(() => { if (page.classList.contains('on') && state.tool === 'fourchette') renderResult(); });
}
const hm = t => new Date(t).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }).replace(':', ' h ');
// Barre : la fourchette à 7 jours et à 30 jours sur la même échelle, avec le prix de départ au milieu.
function fourchetteBars(R, now, odds, sym) {
  const lo = R[30].lo, hi = R[30].hi, pad = (hi - lo) * 0.04;
  const at = v => (v - (lo - pad)) / (hi - lo + 2 * pad) * 100;
  const bar = h => {
    const r = R[h];
    return `<div class="f-row"><p class="f-say">Dans ${h} jours, ${sym === 'ETH' ? "l'ETH" : 'le BTC'} devrait être <b>entre ${px(r.lo)} $ et ${px(r.hi)} $</b></p>
      <p class="f-odd">C'est arrivé ${odds[h]} fois sur 10 dans le passé, dans un marché comme aujourd'hui. Le bas est à <span class="down">−${fmt(r.down, 1)} %</span> du prix d'aujourd'hui, le haut à <span class="up">+${fmt(r.up, 1)} %</span>.</p>
      <div class="f-track" role="img" aria-label="Dans ${h} jours : de ${px(r.lo)} $ à ${px(r.hi)} $, prix d'aujourd'hui ${px(now)} $">
      <span class="f-band" style="left:${at(r.lo).toFixed(2)}%;right:${(100 - at(r.hi)).toFixed(2)}%"></span><span class="f-now" style="left:${at(now).toFixed(2)}%"></span></div>
      <div class="f-lab num"><span>${px(r.lo)} $</span><span class="f-mid">aujourd'hui ${px(now)} $</span><span>${px(r.hi)} $</span></div></div>`;
  };
  return `<div class="f-bars">${bar(7)}${bar(30)}<p class="f-leg">Le trait sur la barre, c'est le prix d'aujourd'hui. La partie orange, c'est la zone où le prix devrait se trouver.</p></div>`;
}
function fourchetteTool() {
  const a = state.v.lsAsset;
  const f = state.outils?.fourchette?.[a];
  if (!f?.ranges) return noData();
  fourchetteLive();
  const sym = a.toUpperCase();
  const z = ZONES.fourchette.find(x => x.id === f.zone);
  const zn = f.zones[f.zone] || f.zones.all;
  const live = fLive[a];
  const now = live?.p ?? f.price;
  const R = live ? shiftRanges(f.ranges, f.price, now) : f.ranges;
  const ten = v => Math.round(v / 10);
  const in7 = ten(zn.inside7), in30 = ten(zn.inside30);
  const fileTime = sourceTime(state.outils, `bougie_${a}`);
  const gap = live ? priceGap(f.price, live.p) : null;
  const src = live ? `prix OKX en direct, ${hm(live.t)}` : `prix ${fileTime ? `de ${hm(fileTime)}` : 'du dernier calcul'}, le prix en direct n'a pas pu être lu`;
  const how = f.rank == null ? '' : f.rank >= 99.5 ? "le plus agité de l'année passée" : f.rank > 80 ? `plus agité que ${fmt(Math.round(f.rank), 0)} jours sur 100 de l'année passée` : f.rank < 20 ? `plus calme que ${fmt(100 - Math.round(f.rank), 0)} jours sur 100 de l'année passée` : '';
  const H = f.hit, A = f.zones.all;
  const cells = s => `<td class="num">${ten(s.inside7)} fois sur 10</td><td class="num">${ten(s.inside30)} fois sur 10</td>`;
  const typical = f.history.map(([d, v]) => [d, v * Math.sqrt(30 / 365)]);
  const dirClose = Math.abs(zn.up30 - A.up30) < 8;
  return [
    fourchetteBars(R, now, { 7: in7, 30: in30 }, sym),
    note(`Prix d'aujourd'hui : ${px(now)} $ (${src}).${gap != null && Math.abs(gap) >= 0.5 ? ` Il a bougé de ${spc(gap, 1)} depuis le dernier calcul : les prix ci-dessus en tiennent compte.` : ''}`),
    note("Ce n'est pas une promesse : le reste du temps, le prix a fini plus bas ou plus haut. L'outil ne dit pas si le prix va monter ou baisser, seulement de combien il bouge en général."),
    z ? `<div class="t-imp"><span class="k">Le marché en ce moment : ${z.name.replace('Marché ', '')}${how ? ` (${how})` : ''}</span><p>${z.means}</p><p>Conseil : ${z.use[0].toLowerCase()}${z.use.slice(1)}</p></div>` : '',
    chart([{ name: 'Mouvement possible en 30 jours', cls: 'c-main', pts: typical }], { title: `${sym} : agitation, jour après jour`, y: y => pm(y), x: day, dates: true }),
    note("Plus la courbe est haute, plus le marché était agité à ce moment-là, et plus la fourchette était large."),
    `<details class="f-more"><summary>Est-ce fiable ? Nos vérifications</summary>
      <p>On a refait le calcul pour chaque jour depuis ${day(H[30].from)}, avec seulement les prix connus ce jour-là. Puis on a regardé où était vraiment le prix 7 jours et 30 jours plus tard.</p>
      <p>Résultat : le prix a fini dans la fourchette <b>${fmt(Math.round(H[7].all), 0)} fois sur 100 à 7 jours</b> et <b>${fmt(Math.round(H[30].all), 0)} fois sur 100 à 30 jours</b>. C'est à peu près ce que prévoit le calcul (68 fois sur 100), et c'est pareil sur les premières et les dernières années.</p>
      <p>Selon l'état du marché, le prix a fini dans la fourchette :</p>
      <div class="wrap flat"><table class="static"><thead><tr><th class="l">Marché</th><th>après 7 jours</th><th>après 30 jours</th></tr></thead><tbody>
        ${ZONES.fourchette.map(x => `<tr${x.id === f.zone ? ' class="on"' : ''}><td class="l">${x.name}${x.id === f.zone ? ' (maintenant)' : ''}</td>${cells(f.zones[x.id])}</tr>`).join('')}
        <tr class="ref"><td class="l">Tous les jours</td>${cells(A)}</tr>
      </tbody></table></div>
      <p>Et le sens ? ${dirClose ? 'Presque aucune différence' : 'Une petite différence, pas assez pour s\'y fier'} : dans un marché comme aujourd'hui, le prix était plus haut 30 jours plus tard ${fmt(Math.round(zn.up30), 0)} fois sur 100, contre ${fmt(Math.round(A.up30), 0)} fois sur 100 en général.</p>
      <p>Le passé ne garantit pas l'avenir. ${updated(`bougie_${a}`)}</p>
    </details>`,
  ].join('');
}
function fourchetteMethod() {
  const f = state.outils?.fourchette?.[state.v.lsAsset];
  if (!f) return null;
  const name = state.v.lsAsset === 'eth' ? "de l'ETH" : 'du BTC';
  return [
    ['Les prix utilisés', `Le prix de fin de journée ${name} sur Bitstamp, chaque jour depuis ${day(f.since - 365)}. Ce calcul est refait environ toutes les 1 h 30.`],
    ['De combien le prix bouge', "On regarde de combien le prix a bougé chaque jour sur le dernier mois, les 3 derniers mois et la dernière année. On fait une moyenne qui compte un peu plus le dernier mois. Les spécialistes appellent ça la volatilité."],
    ['La fourchette', "On en déduit de combien le prix bouge en général en 7 jours et en 30 jours, vers le haut ou vers le bas. La fourchette va du prix d'aujourd'hui moins ce mouvement au prix d'aujourd'hui plus ce mouvement. En théorie, le prix finit dedans environ 7 fois sur 10."],
    ["Le prix d'aujourd'hui", "Les % viennent du dernier calcul. Les prix en dollars partent du prix OKX en direct, relu au plus une fois par minute, pour ne pas partir d'un prix vieux d'une heure."],
    ["Calme, normal ou agité", "On compare le mouvement du moment à celui de chaque jour de l'année passée. Parmi les 20 % les plus calmes : marché calme. Parmi les 20 % les plus agités : marché agité. Sinon : marché normal."],
    ['La vérification', "On refait tout pour chaque jour passé, avec seulement les prix connus ce jour-là, puis on compte combien de fois le prix a vraiment fini dans la fourchette. C'est le cadre « Est-ce fiable ? » sous le résultat."],
  ];
}

// Liquidations : prix de liquidation réels lus sur Hyperliquid (js/liquidations-lib.js), une photo par heure dans
// data/liq-history.json (chargé seulement quand on ouvre l'outil), et les liquidations vraiment arrivées sur OKX.
const mUsd = n => (n >= 1e9 ? `${fmt(n / 1e9, 2)} Md$` : n >= 1e6 ? `${fmt(n / 1e6, n >= 1e8 ? 0 : 1)} M$` : n >= 1e3 ? `${fmt(n / 1e3, 0)} k$` : `${fmt(n, 0)} $`);
let liqHist; // undefined : pas encore demandé ; null : en cours ou indisponible
function loadLiqHist() {
  if (liqHist !== undefined) return;
  liqHist = null;
  fetch('data/liq-history.json', { cache: 'no-cache' }).then(r => (r.ok ? r.json() : null)).catch(() => null).then(d => {
    liqHist = d || false;
    if (state.tool === 'liq' && page.classList.contains('on')) renderResult();
  });
}
// Heure d'une photo (créneaux de `slot` minutes depuis 1970) : « 8 déc. 14 h » ou « 8 déc. » sur l'axe en jours.
const slotTime = slot => (t, dayOnly) => {
  const d = new Date(t * slot * 60_000);
  const date = d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', timeZone: 'Europe/Paris' }).replace(/^1 /, '1er ');
  if (dayOnly) return date;
  const [h, m] = d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris' }).split(':');
  return `${date} ${Number(h)} h${m !== '00' ? ` ${m}` : ''}`;
};
const hourTime = slotTime(60);
// Graduations d'un axe en heures : une par jour, ou toutes les 6 ou 12 h sur une courte période.
const hourTicks = (start, end, width) => {
  const room = Math.max(2, Math.floor(width / 80));
  const every = [3, 6, 12, 24, 48].find(h => (end - start) / h <= room) || 96;
  const out = [];
  for (let t = Math.ceil(start / every) * every; t <= end; t += every) out.push([t, hourTime(t, every >= 24)]);
  return out;
};

function liqTool() {
  const L = state.outils?.liquidations;
  const key = state.v.liqAsset;
  const x = L?.[key];
  if (!x?.buckets?.length || !(x.seen > 0)) return noData();
  loadLiqHist();
  const sym = key.toUpperCase();
  const zoom = Number(state.v.liqZoom);
  const n = x.buckets.length / 2;
  const k = Math.round(Math.min(zoom, x.range) / x.step);
  const shown = x.buckets.slice(n - k, n + k);
  const pctOf = p => (p / x.price - 1) * 100;
  const sp = p => `${pctOf(p) >= 0 ? '+' : '−'}${fmt(Math.abs(pctOf(p)), 1)} %`;
  const label = i => { const b = shown[Math.round(i)]; return b ? `${px(b[0])} $ (${sp(b[0])})` : ''; };
  const marks = zoom <= 5 ? [-4, -2, 0, 2, 4] : zoom <= 10 ? [-10, -5, 0, 5, 10] : [-20, -10, 0, 10, 20];
  const ticks = (start, end, width) => (width < 260 ? [marks[0], 0, marks[4]] : marks)
    .map(pc => [k + pc / x.step - 0.5, pc === 0 ? 'prix' : `${pc > 0 ? '+' : '−'}${Math.abs(pc)} %`]);
  // Cumul : tout ce qui serait liquidé si le prix allait jusqu'à ce niveau en partant du prix actuel.
  const cum = shown.map(() => 0);
  for (let i = k - 1, acc = 0; i >= 0; i--) { acc += shown[i][1]; cum[i] = acc; }
  for (let i = k, acc = 0; i < shown.length; i++) { acc += shown[i][2]; cum[i] = acc; }
  const zone = z => (z ? `${px(z.price)} $ (${spc(pctOf(z.price), 1)}) · ${mUsd(z.value)}` : 'aucune à moins de 25 %');
  const seenPct = x.oi > 0 ? x.seen / x.oi * 100 : null;
  const [d2, d5, d10] = x.near;
  const bigger = d5[1] > d5[2] * 1.5 ? 'Il y a nettement plus de longs que de shorts à liquider près du prix : si le prix baisse vite, les ventes forcées peuvent accentuer la baisse.'
    : d5[2] > d5[1] * 1.5 ? 'Il y a nettement plus de shorts que de longs à liquider près du prix : si le prix monte vite, les rachats forcés peuvent accentuer la hausse.'
      : 'Longs et shorts à liquider près du prix sont du même ordre : aucun côté n\'est plus fragile que l\'autre.';
  const days = x.history?.length || 0;
  const okx24 = L.okx24?.[key];
  const H = liqHist;

  // Carte dans le temps (photos de chaque heure).
  const slot = H?.slot || 60;
  const heat = (H?.heat?.[key] || []).filter(s => s[3]?.length);
  const heatPart = H === null ? skeleton('Chargement de la carte dans le temps…', 'chart')
    : heat.length >= 2 ? `${heatmap(heat, { slot, zoom: Math.min(zoom, 12), title: `Zones de liquidation heure par heure (${sym}, Hyperliquid)` })}
      ${note(`Une colonne par heure, sur ${heat.length >= 168 * 60 / slot ? '7 jours' : `${heatSpan(heat, slot)} pour l'instant (jusqu'à 7 jours)`}. Plus la case est foncée, plus il y a d'argent à liquider à ce prix à ce moment-là. Rouge sous la ligne du prix : longs. Vert au-dessus : shorts. Une zone qui reste foncée longtemps, ce sont des positions qui restent ouvertes.`)}`
      : note('La carte dans le temps se remplit à chaque mise à jour (une photo par heure) : reviens dans quelques heures.');

  // Évolution jour par jour : ce qui serait liquidé à 5 % du prix (une photo par jour depuis le lancement).
  const hist = x.history || [];
  const evol = hist.length >= 3 ? panes([
    { title: `Prix de ${sym}`, h: 120, y: v => `${px(v)} $`, axis: pxAxis, lines: [{ name: 'Prix', key: 'price', cls: 'c-price', pts: hist.map(h => [h[0], h[1]]) }] },
    { title: 'À liquider à 5 % du prix', h: 150, y: mUsd, axis: mUsd, lines: [
      { name: 'Longs (si −5 %)', cls: 'c-low', pts: hist.map(h => [h[0], h[4]]) },
      { name: 'Shorts (si +5 %)', cls: 'c-high', pts: hist.map(h => [h[0], h[5]]) }] },
  ], { x: day, dates: true }) : '';

  // Liquidations vraiment arrivées sur OKX, heure par heure.
  const real = (H?.okx?.[key] || []);
  const lastH = real.at(-1)?.[0];
  // Toutes les heures des 72 dernières, à zéro quand rien n'a été liquidé.
  const byH = new Map(real.map(r => [r[0], r]));
  const realShown = lastH ? Array.from({ length: 72 }, (_, i) => byH.get(lastH - 71 + i) ?? [lastH - 71 + i, 0, 0]).filter(r => r[0] >= real[0][0]) : [];
  const priceByHour = slot === 60 ? heat.map(s => [s[0], s[1]]) : [];
  const realPart = realShown.length >= 2 ? panes([
    ...(priceByHour.filter(p => p[0] > lastH - 72).length >= 2 ? [{ title: `Prix de ${sym}`, h: 100, y: v => `${px(v)} $`, axis: pxAxis, lines: [{ name: 'Prix', key: 'price', cls: 'c-price', pts: priceByHour.filter(p => p[0] > lastH - 72) }] }] : []),
    { title: `Liquidations arrivées sur OKX, par heure (${sym})`, h: 170, bars: true, y: v => mUsd(Math.abs(v)), axis: v => mUsd(Math.abs(v)), lines: [
      { name: 'Longs liquidés', pts: realShown.map(r => [r[0], -r[1]]) },
      { name: 'Shorts liquidés', pts: realShown.map(r => [r[0], r[2]]) }] },
  ], { x: hourTime, ticks: hourTicks, tolerance: 0 }) : '';
  const realSum = (list, i) => list.reduce((s, r) => s + r[i], 0);

  return [
    hero(`Si ${sym} baisse de 5 %`, mUsd(d5[1]), `de longs liquidés · s'il monte de 5 % : ${mUsd(d5[2])} de shorts liquidés · prix ${px(x.price)} $`),
    rows([
      ['À 2 % du prix', `longs ${mUsd(d2[1])} · shorts ${mUsd(d2[2])}`],
      ['À 10 % du prix', `longs ${mUsd(d10[1])} · shorts ${mUsd(d10[2])}`],
      ['Plus grosse zone de longs', zone(x.topLong[0])],
      ['Plus grosse zone de shorts', zone(x.topShort[0])],
      okx24 ? ['Vraiment liquidé en 24 h sur OKX', `longs ${mUsd(okx24[0])} · shorts ${mUsd(okx24[1])}`] : null,
    ]),
    note(bigger),
    `<h3 class="t-h3">1. Où sont les liquidations en ce moment</h3>`,
    panes([
      { title: `Montant à liquider par niveau de prix (${sym}, Hyperliquid)`, h: 200, bars: true, y: v => `${v < 0 ? 'longs ' : v > 0 ? 'shorts ' : ''}${mUsd(Math.abs(v))}`, axis: v => mUsd(Math.abs(v)),
        lines: [{ name: 'À ce niveau', pts: shown.map((b, i) => [i, b[2] - b[1]]) }] },
      { title: 'Total liquidé si le prix va jusque-là', h: 120, y: mUsd, axis: mUsd, lines: [{ name: 'Total', cls: 'c-main', pts: cum.map((v, i) => [i, v]) }] },
    ], { x: label, ticks, marks: [k - 0.5] }),
    note(`Le pointillé au milieu : le prix actuel. Chaque barre couvre ${fmt(x.step, 1)} % de prix. En rouge sous le prix : les longs liquidés si le prix descend jusque-là. En vert au-dessus : les shorts liquidés s'il monte. La courbe du bas additionne tout ce qui tombe en chemin : une marche haute veut dire un gros paquet liquidé d'un coup.`),
    x.bands ? `<div class="t-sub">Qui serait liquidé à moins de 10 % du prix, selon le levier</div>
    <div class="wrap flat"><table class="static"><thead><tr><th class="l">Levier</th><th>Longs</th><th>Shorts</th></tr></thead><tbody>${
      x.bands.map(([l, a, b]) => `<tr><td class="l">${l}</td><td class="num">${mUsd(a)}</td><td class="num">${mUsd(b)}</td></tr>`).join('')}</tbody></table></div>
    ${note('Le levier : combien de fois sa mise on joue. À 25x, une baisse d\'environ 4 % suffit à tout perdre. Les petits leviers sont liquidés loin du prix, les gros tout près.')}` : '',
    `<h3 class="t-h3">2. Comment les zones bougent dans le temps</h3>`,
    heatPart,
    evol,
    evol ? note(`Une photo par jour depuis le ${hist.length ? day(hist[0][0]) : 'lancement'}. Quand la courbe rouge monte, des longs à levier s'accumulent juste sous le prix ; quand la verte monte, des shorts juste au-dessus.`) : '',
    `<h3 class="t-h3">3. Ce qui a vraiment été liquidé</h3>`,
    H === null ? skeleton('Chargement…') : realPart
      ? `${realPart}${note(`Sur les 72 dernières heures : ${mUsd(realSum(realShown, 1))} de longs et ${mUsd(realSum(realShown, 2))} de shorts liquidés sur OKX (contrats en USDT). Barre rouge vers le bas : des longs vendus de force. Verte vers le haut : des shorts rachetés de force. OKX ne garde que 24 h : l'historique plus ancien est celui qu'on enregistre nous-mêmes.`)}`
      : note('Pas encore assez d\'heures enregistrées : reviens plus tard.'),
    `<div class="t-sub">Ce qu'on voit, et ce qu'on ne voit pas</div>`,
    rows([
      ['Positions lues', `${mUsd(x.seen)} chez ${fmt(x.accounts)} comptes${seenPct != null ? `, soit ${fmt(Math.min(100, seenPct), 0)} % de tout ce qui est ouvert sur ${sym} chez Hyperliquid (${mUsd(x.oi)})` : ''}`],
      ['Sans prix de liquidation', `${mUsd(x.noLiq)} : positions avec très peu de levier ou beaucoup de marge, presque impossibles à liquider`],
      ['Liquidées à plus de 25 % du prix', `${mUsd(x.far)} : trop loin pour compter, elles ne sont pas sur la carte`],
    ]),
    `<h3 class="t-h3">Est-ce que ça dit où va le prix ?</h3>
    <div class="t-imp"><span class="k">Non, pas d'après nos tests</span>
      <p><b>Ce qu'on entend souvent</b>Le prix serait « aimanté » par les grosses zones de liquidation, parce que de gros traders auraient intérêt à les déclencher. L'idée est très répandue, mais personne ne l'a prouvée sérieusement.</p>
      <p><b>Ce qu'on a testé</b>Sur BTC, ETH, SOL et HYPE, de 2023 à 2026, les grosses journées de liquidations d'Hyperliquid : 7 jours plus tard, le prix ne partait pas plus souvent dans un sens que dans l'autre. Le résultat changeait d'une moitié de la période à l'autre, signe de hasard.</p>
      <p><b>Ce qui est sûr</b>Si le prix atteint une grosse zone, des positions sont fermées de force, et ces ventes ou rachats forcés peuvent accélérer le mouvement. La carte dit où ça arriverait, pas si le prix ira. Elle sert surtout à placer son stop ailleurs que dans une grosse zone.</p>
      <p><b>Ce qu'on fait</b>On garde une photo des zones chaque jour (${days} jour${days > 1 ? 's' : ''} pour l'instant) et chaque heure. Vers 90 jours, on comptera combien de fois le prix est vraiment allé toucher la plus grosse zone, et on l'écrira ici.</p>
      <p><b>Limite</b>On ne voit que Hyperliquid pour les positions, et OKX pour les liquidations arrivées. Binance pèse beaucoup plus lourd et ne publie ni l'un ni l'autre.</p>
    </div>`,
    note(`Sources : Hyperliquid (positions publiques de ${fmt(L.accounts)} comptes du classement : les plus gros, les plus gagnants et les plus actifs de la semaine), OKX (ordres de liquidation publics). Carte : ${updated('liquidations')} Liquidations OKX : ${updated('okxLiq')}`),
  ].join('');
}
const heatSpan = (list, slot) => {
  const h = Math.round(((list.at(-1)[0] - list[0][0] + 1) * slot) / 60);
  return h >= 48 ? `${Math.floor(h / 24)} jours` : h >= 1 ? `${h} heure${h > 1 ? 's' : ''}` : `${(list.at(-1)[0] - list[0][0] + 1) * slot} minutes`;
};

// Gros comptes Hyperliquid : part de l'argent à l'achat, par groupe de comptes (js/hyperliquid-lib.js).
const share0 = v => (v == null ? '—' : `${fmt(Math.round(v), 0)} %`);
const shareCell = cell => {
  const v = longShare(cell);
  if (v == null) return '<span class="muted">—</span>';
  return `<span class="${v >= 60 ? 'up' : v <= 40 ? 'down' : ''}">${share0(v)}</span>`;
};
function hlGrosTool() {
  const G = state.outils?.hyperliquid?.gros;
  const coin = state.v.hlAsset;
  const c = G?.coins?.[coin];
  if (!c) return G ? '<div class="empty">Pas assez de positions sur cette crypto chez les comptes suivis.</div>' : noData();
  const h = G.history?.[coin] || [];
  const s = Object.fromEntries(HL_GROUPS.map(([k]) => [k, longShare(c[k])]));
  const total = k => c[k][0] + c[k][1];
  const side = v => (v >= 60 ? 'penchent nettement vers la hausse' : v <= 40 ? 'penchent nettement vers la baisse' : 'sont partagés');
  const gap = s.win != null && s.active != null && Math.abs(s.win - s.active) >= 20
    ? `Les plus gagnants et les plus actifs ne sont pas d'accord : ${share0(s.win)} à l'achat chez les gagnants, ${share0(s.active)} chez les actifs. Beaucoup de traders suivent plutôt les gagnants, mais rien ne prouve encore qu'ils ont raison.`
    : 'Les plus gagnants et les plus actifs penchent à peu près du même côté.';
  const seen = c.oi > 0 ? ` C'est ${fmt(Math.min(100, (total('all') / c.oi) * 100), 0)} % de tout ce qui est ouvert sur ${coin} chez Hyperliquid (${mUsd(c.oi)}).` : '';
  const first = h[0]?.[0];
  const n = h.length;
  const list = Object.keys(G.coins);
  return [
    hero(`Les 300 comptes les plus riches, sur ${coin}`, `${share0(s.rich)} à l'achat`, `ils ${side(s.rich)} · ${share0(100 - s.rich)} de leur argent parie sur la baisse · ${mUsd(total('rich'))} en jeu`),
    rows(HL_GROUPS.map(([k, label]) => [label, `${share0(s[k])} à l'achat · ${fmt(c[k][2])} comptes acheteurs, ${fmt(c[k][3])} vendeurs · ${mUsd(total(k))}`])),
    note(gap),
    n >= 2
      ? chart(HL_GROUPS.slice(0, 3).map(([k, label], i) => ({ name: label, cls: ['c-main', 'c-alt', 'c-paid'][i], pts: h.filter(x => x[i + 1] != null).map(x => [x[0], x[i + 1]]) })),
        { title: `Part de l'argent à l'achat sur ${coin}, en %`, y: y => `${fmt(y, 0)} %`, x: day, dates: true, ref: 50 })
      : note("La courbe jour par jour apparaîtra dès demain : on garde une photo par jour.", 'muted'),
    `<div class="t-sub">Toutes les cryptos suivies</div>`,
    `<div class="wrap flat"><table class="static t-after t-hl"><thead><tr><th class="l">Crypto</th><th>Plus riches</th><th>Plus gagnants</th><th>Plus actifs</th></tr></thead><tbody>${
      list.map(k => { const x = G.coins[k]; return `<tr${k === coin ? ' class="on"' : ''}><td class="l">${esc(k)}<small>${mUsd(x.all[0] + x.all[1])} lus</small></td><td class="num">${shareCell(x.rich)}</td><td class="num">${shareCell(x.win)}</td><td class="num">${shareCell(x.active)}</td></tr>`; }).join('')}</tbody></table></div>`,
    note("Pourcentage de l'argent placé à l'achat. En vert : 60 % ou plus (penchent vers la hausse). En rouge : 40 % ou moins (penchent vers la baisse)."),
    `<h3 class="t-h3">Est-ce que ça aide à prévoir le prix ?</h3>
    <div class="t-imp"><span class="k">Pas encore vérifié</span>
      <p><b>Ce qu'on sait déjà</b>Sur Binance, une donnée proche (ce que font les plus gros traders) est la seule de nos tests qui a servi : quand ils étaient très acheteurs, nos achats de l'onglet Setups ont moins bien marché. Depuis, Setups risque moitié moins dans ce cas.</p>
      <p><b>Ce qu'on fait</b>Hyperliquid ne garde pas l'historique de ces positions : on prend une photo par jour depuis le ${first ? day(first) : "lancement"} (${n} jour${n > 1 ? 's' : ''} pour l'instant). Vers 90 jours, on testera si ça annonce quelque chose, et on l'écrira ici.</p>
      <p><b>En attendant</b>Sers-t'en pour voir de quel côté penche l'argent des gros, pas comme un signal d'achat ou de vente.</p>
      <p><b>Limite</b>On ne voit que Hyperliquid, et une partie de ses comptes.${seen}</p>
    </div>`,
    note(`Source : Hyperliquid (positions publiques de ${fmt(G.counts?.all ?? 0)} comptes du classement, coffres exclus). ${updated('gros')}`),
  ].join('');
}

// Marchés Hyperliquid : tableau des 30 perpétuels les plus échangés.
const f8 = (v, warn = true) => (v == null ? '<span class="muted">—</span>' : `<span class="${warn && v > 0.03 ? 'down' : warn && v < -0.01 ? 'up' : ''}">${v >= 0 ? '+' : '−'}${fmt(Math.abs(v), 4)} %</span>`);
function hlMarchesTool() {
  const M = state.outils?.hyperliquid?.marches;
  if (!M?.rows?.length) return noData();
  const gapOf = x => (x.bin == null || x.fund == null ? null : x.fund - x.bin);
  const by = { vol: x => -x.vol, fund: x => -(x.fund7 ?? x.fund ?? 0), gap: x => -Math.abs(gapOf(x) ?? 0), chg7: x => -(x.chg7 ?? -1e9) }[state.v.hlSort] || (x => -x.vol);
  const list = [...M.rows].sort((a, b) => by(a) - by(b));
  const hot = M.rows.filter(x => (x.fund7 ?? x.fund) > 0.03).map(x => x.sym);
  const cold = M.rows.filter(x => (x.fund7 ?? x.fund) < -0.01).map(x => x.sym);
  const big = M.rows.filter(x => gapOf(x) != null && Math.abs(gapOf(x)) >= 0.02).sort((a, b) => Math.abs(gapOf(b)) - Math.abs(gapOf(a))).slice(0, 3);
  const pct1 = v => (v == null ? '<span class="muted">—</span>' : spc(v, 1));
  const oiHist = sym => M.history?.[sym]?.map(h => [h[0], h[1]]);
  return [
    hero('Argent engagé à levier sur Hyperliquid', mUsd(M.totalOi), `${fmt(M.count)} cryptos · ${mUsd(M.totalVol)} échangés en 24 h`),
    hot.length ? note(`Funding élevé sur 7 jours (beaucoup de paris sur la hausse, qui coûtent cher à garder) : ${hot.map(esc).join(', ')}.`, 'warn-inline') : '',
    cold.length ? note(`Funding négatif sur 7 jours (beaucoup de paris sur la baisse) : ${cold.map(esc).join(', ')}.`) : '',
    big.length ? note(`Plus gros écarts avec Binance : ${big.map(x => `${esc(x.sym)} (${gapOf(x) > 0 ? 'plus optimiste' : 'plus pessimiste'} sur Hyperliquid)`).join(', ')}.`) : '',
    `<div class="wrap flat"><table class="static t-after t-hl"><thead><tr><th class="l">Crypto</th><th>Prix<small>24 h</small></th><th>7 jours</th><th>Volume 24 h</th><th>Ouvert<small>sur 7 jours</small></th><th>Funding / 8 h<small>moyenne 7 jours</small></th><th>Binance / 8 h<small>Bybit</small></th></tr></thead><tbody>${
      list.map(x => {
        const oi7 = oiChange(oiHist(x.sym));
        return `<tr><td class="l">${esc(x.sym)}<small>levier max ${x.lev ?? '—'}${x.cap ? ' · plafond atteint' : ''}</small></td>
          <td class="num">${px(x.price)} $<small>${pct1(x.chg24)}</small></td>
          <td class="num">${pct1(x.chg7)}</td>
          <td class="num">${mUsd(x.vol)}</td>
          <td class="num">${mUsd(x.oi)}<small>${oi7 == null ? '—' : spc(oi7, 0)}</small></td>
          <td class="num">${f8(x.fund)}<small>${x.fund7 == null ? '—' : f8(x.fund7)}</small></td>
          <td class="num">${f8(x.bin, false)}<small>${x.byb == null ? '—' : f8(x.byb, false)}</small></td></tr>`;
      }).join('')}</tbody></table></div>`,
    note(`Funding en rouge : au-dessus de +0,03 % par 8 h, beaucoup d'acheteurs à levier. En vert : négatif, beaucoup de vendeurs à levier. « Plafond atteint » : Hyperliquid n'accepte plus de nouvelles positions sur cette crypto. La variation de l'argent ouvert sur 7 jours apparaîtra quand on aura 7 jours de photos.`),
    `<h3 class="t-h3">Est-ce que ça prédit le prix ?</h3>
    <div class="t-imp"><span class="k">Non, d'après nos tests</span>
      <p><b>Ce qu'on a testé</b>Sur BTC, ETH, SOL et HYPE, de 2023 à 2026 : le funding, la variation de l'argent ouvert sur 7 jours et les grosses journées de liquidations. On a regardé le prix 7 jours plus tard.</p>
      <p><b>Résultat</b>Aucune de ces données ne donne un sens fiable. Quand un résultat avait l'air bon sur 2023-2024, il s'inversait sur 2025-2026.</p>
      <p><b>À quoi ça sert quand même</b>Voir où le levier s'accumule, ce que coûte de garder une position (funding élevé = cher pour les acheteurs), et repérer une crypto où les traders d'Hyperliquid ne pensent pas comme ceux de Binance.</p>
    </div>`,
    note(`Source : Hyperliquid (marchés et funding prévu sur Hyperliquid, Binance et Bybit). ${updated('marches')}`),
  ].join('');
}

// Une phrase honnête : après la zone du jour, le prix a-t-il fait mieux, moins bien ou pareil que d'habitude ?
// On compare sur 30 jours (7 jours s'il n'y a pas assez de cas), et on le dit quand les cas sont trop peu nombreux.
function verdict(zone, all, sym) {
  const i = zone && zone.after[1].n >= 10 ? 1 : 0;
  const a = zone?.after[i];
  if (!a || a.n < 10 || zone.episodes < 4) return "Pas encore assez de cas dans cette zone pour en tirer une conclusion.";
  const ref = all.after[i].median;
  const d = a.median - ref;
  const both = `${spc(a.median, 1)} sur ${a.h} jours au milieu des cas, contre ${spc(ref, 1)} d'habitude`;
  if (Math.abs(d) < 2) return `Après cette zone, le prix ${sym} a fait à peu près comme d'habitude (${both}). Cet indicateur seul ne suffit pas pour prévoir le prix : sers-t'en pour repérer les excès, pas comme un signal.`;
  return `Après cette zone, le prix ${sym} a fait ${d > 0 ? 'mieux' : 'moins bien'} que d'habitude (${both}). C'est une tendance sur le passé, pas une garantie.`;
}

// « Ce que ça implique » : la zone du jour en clair, toutes les zones, puis ce qu'a fait le prix après chaque zone
// sur les données disponibles (médiane et nombre de fois en hausse, à 7 et 30 jours).
function implies(zones, { pts, zoneOf }, asset, span) {
  if (!pts?.length) return '';
  const now = zoneOf(pts.at(-1)[1], pts.at(-1)[0]);
  const z = zones.find(x => x.id === now);
  const prices = state.marche?.series?.[asset]?.points;
  const stats = prices?.length ? afterStats(pts, prices, zoneOf) : null;
  const sym = asset.toUpperCase();
  const cell = a => (a.n < 5 ? '<span class="muted">—</span>' : `${spc(a.median, 1)}<small>en hausse ${fmt(Math.round(a.up / 10), 0)} fois sur 10</small>`);
  const line = (label, s, cls = '') => `<tr class="${cls}"><td class="l">${label}${s ? `<small>${s.days} jour${s.days > 1 ? 's' : ''}${s.episodes > 1 ? `, ${s.episodes} périodes` : ''}</small>` : ''}</td>${
    s ? s.after.map(a => `<td class="num">${cell(a)}</td>`).join('') : '<td class="num muted">—</td><td class="num muted">—</td>'}</tr>`;
  const few = stats && z && (stats[now]?.episodes ?? 0) < 4;
  const short = stats && stats.all.days < 180 ? ` Seulement ${stats.all.days} jours d'historique pour l'instant : il s'allonge à chaque mise à jour, et ces chiffres deviendront plus fiables.` : '';
  return `<h3 class="t-h3">Ce que ça implique</h3>
    ${z ? `<div class="t-imp"><span class="k">En ce moment : ${z.name}</span>
      <p><b>Ce que ça veut dire</b>${z.means}</p><p><b>Ce qui peut arriver au prix</b>${z.price}</p><p><b>Comment t'en servir</b>${z.use}</p>
      ${stats ? `<p><b>Ce que disent nos chiffres</b>${verdict(stats[now], stats.all, sym)}</p>` : ''}</div>` : ''}
    <div class="t-sub">Toutes les zones</div>
    <ul class="t-zones">${zones.map(x => `<li${x.id === now ? ' class="on" aria-current="true"' : ''}><b>${x.name}</b><span class="r">${x.range}</span><span>${x.price}</span></li>`).join('')}</ul>
    ${stats ? `<div class="t-sub">Ce qu'a fait le prix ${asset === 'eth' ? "de l'ETH" : 'du BTC'} ensuite, sur nos données (${span})</div>
    <div class="wrap flat"><table class="static t-after"><thead><tr><th class="l">Zone</th><th>7 jours après</th><th>30 jours après</th></tr></thead><tbody>
      ${zones.map(x => line(x.name, stats[x.id], x.id === now ? 'on' : '')).join('')}
      ${line('Tous les jours (pour comparer)', stats.all, 'ref')}
    </tbody></table></div>
    ${note(`Variation du prix ${sym} au milieu des cas (médiane). Les jours d'une même zone se suivent souvent : regarde le nombre de périodes, pas seulement de jours.${few ? ' Peu de périodes dans la zone actuelle : ces chiffres sont fragiles.' : ''}${short} Le passé ne garantit pas l'avenir.`)}` : ''}`;
}

// Graphiques : même moteur que l'onglet Marché (js/chart.js), valeurs au-dessus et croix qui suit le curseur.
let charts = [];
function chart(lines, o) {
  charts.push({ lines, o });
  return `<div class="mk-chart t-chart" data-chart="${charts.length - 1}"></div>`;
}
// Graduations rondes pour un axe en mois ou en trades.
const numTicks = label => (start, end, width) => {
  const room = Math.max(2, Math.floor(width / 80));
  const raw = (end - start) / room || 1;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map(m => m * mag).find(s => s >= raw);
  const out = [];
  for (let v = Math.ceil(start / step) * step; v <= end + 1e-9; v += step) out.push([v, label(v)]);
  return out;
};
// Axe en mois gradué en années.
function yearTicks(start, end, width) {
  const room = Math.max(2, Math.floor(width / 70));
  const years = (end - start) / 12;
  const step = [1, 2, 5, 10].find(s => years / s <= room) || 10;
  const out = [];
  for (let y = step; y * 12 <= end + 1e-9; y += step) out.push([y * 12, `${y} an${y > 1 ? 's' : ''}`]);
  return out;
}
// Plusieurs panneaux qui partagent l'axe horizontal (par exemple le prix au-dessus, un indicateur dessous).
function panes(list, o) {
  charts.push({ panes: list, o });
  return `<div class="mk-chart t-chart" data-chart="${charts.length - 1}"></div>`;
}
// Carte de chaleur des liquidations (js/liq-heatmap.js).
function heatmap(snaps, o) {
  charts.push({ heat: snaps, o });
  return `<div class="mk-chart t-chart hm" data-chart="${charts.length - 1}"></div>`;
}
function drawCharts(root) {
  for (const box of root.querySelectorAll('[data-chart]')) {
    const c = charts[Number(box.dataset.chart)];
    if (c.heat) {
      drawHeat(box, c.heat, { ...c.o, fmtPrice: v => `${px(v)} $`, fmtUsd: mUsd, fmtTime: slotTime(c.o.slot) });
      continue;
    }
    if (c.panes) {
      const xs = c.panes.flatMap(p => p.lines.flatMap(l => l.pts.map(q => q[0])));
      drawPanes(box, c.panes.map(p => ({
        title: p.title, h: p.h || 160, fmt: p.y, axis: p.axis, ref: p.ref, bars: p.bars, reverse: true,
        lines: p.lines.map(l => ({ key: l.key || l.name, label: l.name, pts: l.pts, cls: l.cls || '', keyCls: l.cls || '' })),
      })), Math.min(...xs), Math.max(...xs), {
        xLabel: c.o.x, xTicks: c.o.ticks || (c.o.dates ? undefined : numTicks(c.o.tick || c.o.x)), snap: c.o.snap, tolerance: c.o.tolerance, marks: c.o.marks,
      });
      continue;
    }
    const { lines, o } = c;
    const xs = lines.flatMap(l => l.pts.map(p => p[0]));
    drawPanes(box, [{
      title: o.title, h: 230, fmt: o.y, axis: o.axis, ref: o.ref, log: o.log, bars: lines.some(l => l.bars), reverse: true,
      lines: lines.map(l => ({ key: l.key || l.name, label: l.name, pts: l.pts, cls: l.cls || '', keyCls: l.cls || '' })),
    }], Math.min(...xs), Math.max(...xs), {
      xLabel: o.x, xTicks: o.ticks || (o.dates ? undefined : numTicks(o.tick || o.x)), snap: o.snap, tolerance: o.tolerance, marks: o.marks,
    });
  }
}

// Page
function field(k) {
  const f = F[k];
  if (f.choice) {
    // Actif du DCA : son dernier prix de clôture à côté du nom.
    const last = v => (k === 'asset' ? state.marche?.series?.[v]?.points?.at(-1)?.[1] : null);
    return `<div class="t-field t-wide"><span class="lb">${f.label}</span><div class="tools" role="group" aria-label="${esc(f.label)}">${f.choice.map(([v, l]) =>
      `<button type="button" class="chip" data-k="${k}" data-v="${v}" aria-pressed="${state.v[k] === v}">${l}${last(v) ? ` <span class="num">${px(last(v))} $</span>` : ''}</button>`).join('')}</div></div>`;
  }
  if (f.buys) {
    const list = buysList();
    return `<div class="t-field t-wide"><span class="lb">${f.label}</span>
      <div class="t-buys"><span class="lb">Prix d'achat</span><span class="lb">Montant investi</span><span></span>
      ${list.map(([p, a], i) => `<span class="t-in"><input id="t-buy-${i}-p" data-buy="${i}" data-part="0" inputmode="decimal" autocomplete="off" aria-label="Achat ${i + 1} : prix" value="${esc(p)}"><span class="u">$</span></span>
        <span class="t-in"><input id="t-buy-${i}-a" data-buy="${i}" data-part="1" inputmode="decimal" autocomplete="off" aria-label="Achat ${i + 1} : montant" value="${esc(a)}"><span class="u">$</span></span>
        <button type="button" class="t-del" data-del="${i}" aria-label="Retirer l'achat ${i + 1}" ${list.length < 2 ? 'disabled' : ''}>×</button>`).join('')}
      </div><button type="button" class="btn t-add" id="t-addbuy">+ Ajouter un achat</button></div>`;
  }
  const prices = f.prices ? ['BTC', 'ETH', 'SOL'].map(s => [s, rates[s]]).filter(([, p]) => p) : [];
  return `<label class="t-field"><span class="lb">${f.label}${f.optional ? ' <span class="muted">(facultatif)</span>' : ''}</span>
    <span class="t-in"><input id="t-${k}" data-k="${k}" inputmode="decimal" autocomplete="off" spellcheck="false" value="${esc(state.v[k])}"><span class="u">${f.unit}</span></span>
    ${f.hint ? `<span class="hint">${f.hint}</span>` : ''}
    ${prices.length ? `<span class="t-quick">${prices.map(([s, p]) => `<button type="button" class="chip" data-price="${s}" data-for="${k}" data-p="${p}">${s} ${px(p)}</button>`).join('')}</span>` : ''}</label>`;
}

// Mode d'un outil (DCA : passé ou avenir) : deux gros boutons sous le titre, pour qu'on ne le rate pas.
function modes(k) {
  const f = F[k];
  return `<div class="t-modes" role="group" aria-label="${esc(f.label)}">${f.choice.map(([v, l], i) =>
    `<button type="button" data-k="${k}" data-v="${v}" aria-pressed="${state.v[k] === v}"><b>${l}</b><span>${f.sub[i]}</span></button>`).join('')}</div>`;
}

// Onglet du résultat : 'res' (résultat) ou 'calc' (comment c'est calculé), pour les outils qui ont `method`.
let view = 'res';
const VIEWS = [['res', 'Résultat'], ['calc', "Comment c'est calculé"]];
const steps = list => (list ? `<ol class="t-steps">${list.map(([b, txt]) => `<li><b>${b}</b>${txt}</li>`).join('')}</ol>` : missing());

function renderResult() {
  const t = tool();
  charts = [];
  const box = $('outil-res');
  const calc = Boolean(t.method) && view === 'calc';
  const head = t.method
    ? `<div class="t-tabs" role="group" aria-label="Affichage">${VIEWS.map(([v, l]) =>
      `<button type="button" class="chip" data-view="${v}" aria-pressed="${(v === 'calc') === calc}">${l}</button>`).join('')}</div>`
    : `<h2>${t.cat === 'data' ? 'En ce moment' : 'Résultat'}</h2>`;
  box.innerHTML = `${head}<div class="t-out">${nb(calc ? steps(t.method()) : t.calc())}</div>`;
  drawCharts(box);
  for (const k of t.fields()) {
    const input = $(`t-${k}`);
    if (input) input.classList.toggle('bad', num(state.v[k]) == null && !(F[k].optional && state.v[k].trim() === ''));
  }
  for (const input of page.querySelectorAll('[data-buy]')) input.classList.toggle('bad', input.value.trim() !== '' && num(input.value) == null);
}

// Choix des outils (loi de Hick : peu de choix à la fois). D'abord 3 catégories ; un clic ouvre l'outil conseillé,
// le premier de la catégorie. Puis les outils de cette catégorie seulement, 6 au plus, les autres derrière « Plus ».
const SHOWN_TOOLS = 6;
let moreTools = false;
function toolChips(t) {
  const list = TOOLS.filter(x => x.cat === t.cat);
  const idx = list.findIndex(x => x.id === t.id);
  const cut = moreTools || list.length <= SHOWN_TOOLS + 1 || idx >= SHOWN_TOOLS ? list.length : SHOWN_TOOLS;
  const chip = x => `<a class="chip" href="#outils/${x.id}"${x.id === t.id ? ' aria-current="page"' : ''}>${x.name}</a>`;
  return list.slice(0, cut).map(chip).join('')
    + (cut < list.length ? `<button type="button" class="chip" id="t-more-tools" aria-expanded="false">Plus (${list.length - cut})</button>` : '');
}
function renderTabs(t) {
  const first = c => TOOLS.find(x => x.cat === c).id;
  $('outils-tabs').innerHTML = `<div class="t-cat"><span class="lb">Catégorie</span><div class="t-chips">${
    CATS.map(([c, label]) => `<a class="chip" href="#outils/${first(c)}"${c === t.cat ? ' aria-current="true"' : ''}>${label}</a>`).join('')}</div></div>
    <div class="t-cat"><span class="lb">Outil</span><div class="t-chips">${toolChips(t)}</div></div>`;
}

function render() {
  const t = tool();
  if (t.cat !== render.cat) moreTools = false;
  render.cat = t.cat;
  renderTabs(t);
  const fields = t.fields();
  $('outil').innerHTML = `<div class="box t-form"><h2>${t.name}</h2>${t.mode ? modes(t.mode) : ''}<p class="txt">${nb(t.intro())}</p>
    ${fields.length ? `<form class="t-fields" onsubmit="return false">${fields.map(field).join('')}</form>` : ''}
    ${t.how ? `<div class="t-how"><b>Comment lire</b><ul>${t.how.map(h => `<li>${h}</li>`).join('')}</ul></div>` : ''}
    ${t.cat === 'sim' ? '<div class="links"><button type="button" class="btn" id="t-reset">Valeurs par défaut</button></div>' : ''}</div>
    <div class="box t-res" id="outil-res"></div>`;
  renderResult();
  // Sur mobile, chaque ligne d'outils défile : on centre l'outil choisi sans faire bouger la page.
  const on = $('outils-tabs').querySelector('[aria-current="page"]');
  if (on) on.parentElement.scrollLeft = on.offsetLeft - on.parentElement.offsetLeft - (on.parentElement.clientWidth - on.offsetWidth) / 2;
}

export function showTool(id) {
  if (TOOLS.some(t => t.id === id)) {
    if (id !== state.tool) view = 'res';
    state.tool = id;
  }
  save();
  render();
}

export function setOutilsData(marche, outils) {
  state.marche = marche;
  state.outils = outils;
  seedRates();
  if (page.classList.contains('on')) render();
}

const page = $('page-outils');
page.addEventListener('input', e => {
  const d = e.target.dataset || {};
  if (d.buy != null) {
    const list = buysList();
    list[Number(d.buy)][Number(d.part)] = e.target.value;
    state.v.buys = JSON.stringify(list);
  } else if (d.k) state.v[d.k] = e.target.value;
  else return;
  save();
  renderResult();
});
page.addEventListener('click', e => {
  if (e.target.closest('#t-more-tools')) {
    moreTools = true;
    renderTabs(tool());
    return;
  }
  const tab = e.target.closest('button[data-view]');
  if (tab) {
    view = tab.dataset.view;
    renderResult();
    $('outil-res').querySelector(`[data-view="${view}"]`)?.focus();
    return;
  }
  const c = e.target.closest('button[data-k]');
  if (c) {
    state.v[c.dataset.k] = c.dataset.v;
    save();
    render(); // un choix peut changer les champs affichés (DCA : passé ou avenir)
    return;
  }
  const p = e.target.closest('button[data-price]');
  if (p) {
    const k = p.dataset.for;
    state.v[k] = String(Number(Number(p.dataset.p).toPrecision(6)));
    $(`t-${k}`).value = state.v[k];
    save();
    renderResult();
    return;
  }
  const del = e.target.closest('button[data-del]');
  if (del || e.target.id === 't-addbuy') {
    const list = buysList();
    if (del) list.splice(Number(del.dataset.del), 1);
    else list.push(['', '']);
    state.v.buys = JSON.stringify(list);
    save();
    render();
    if (!del) $(`t-buy-${list.length - 1}-p`)?.focus();
    return;
  }
  if (e.target.id === 't-reset') {
    for (const k of tool().fields()) state.v[k] = DEFAULTS[k];
    save();
    render();
  }
});
let resizeTimer;
window.addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => { if (page.classList.contains('on')) renderResult(); }, 150);
});
