// Onglet Baleines (#baleines) : les traders qui gagnent le plus sur Hyperliquid, leurs positions et leur camp (acheteur ou vendeur).
// Calculs purs, partagés par le script de données (scripts/build-baleines.mjs), la page en direct (js/baleines.js) et les tests.

// Règles de sélection, rappelées sur la page.
export const RULES = {
  top: 50, // traders gardés
  minAccount: 100_000, // argent encore sur le compte, en dollars
  maxTurnover: 300, // volume du mois / argent du compte : au-delà, robot ou teneur de marché
  minVolume: 100_000, // volume échangé dans le mois, en dollars : en dessous, le compte ne trade pas (gain venu d'ailleurs)
  maxAddresses: 6, // compte principal + sous-comptes actifs lus en direct
  maxActiveSubs: 15, // au-delà : sans doute un fonds ou un robot à nombreuses stratégies
  luckyShare: 0.75, // part du gain du mois faite en une seule étape (environ une demi-journée) : coup isolé
  subValue: 10_000, // un sous-compte est lu s'il a des positions ou au moins cette somme
};

// Cryptos mises en avant, dans cet ordre, avant les autres.
export const MAIN_COINS = ['BTC', 'ETH', 'SOL'];
// Cryptos gardées dans l'historique heure par heure.
export const HIST_COINS = ['BTC', 'ETH', 'SOL', 'HYPE'];

const num = v => (Number.isFinite(Number(v)) ? Number(v) : 0);
const perf = (r, w, k) => num((r?.windowPerformances || []).find(x => x?.[0] === w)?.[1]?.[k]);

// Une ligne du classement public (stats-data.hyperliquid.xyz/Mainnet/leaderboard) en objet simple.
export function boardRow(r) {
  return {
    id: String(r?.ethAddress || '').toLowerCase(),
    name: r?.displayName ? String(r.displayName).slice(0, 40) : null,
    av: num(r?.accountValue),
    d: perf(r, 'day', 'pnl'),
    w: perf(r, 'week', 'pnl'),
    m: perf(r, 'month', 'pnl'),
    roi: perf(r, 'month', 'roi'),
    mv: perf(r, 'month', 'vlm'),
    at: perf(r, 'allTime', 'pnl'),
  };
}

// Premier tri, sans appel en plus : les comptes gagnants du mois, moins les coffres, les petits comptes, les comptes perdants
// depuis le début et les robots. Renvoie les candidats (meilleur gain du mois d'abord) et le nombre d'écartés par raison.
export function pickCandidates(rows, vaults = new Set(), rules = RULES) {
  const excluded = { coffre: 0, petit: 0, perdant: 0, robot: 0, inactif: 0 };
  const out = [];
  for (const raw of rows || []) {
    const r = raw?.id ? raw : boardRow(raw);
    if (!/^0x[0-9a-f]{40}$/.test(r.id) || !(r.m > 0)) continue;
    if (vaults.has(r.id)) excluded.coffre++;
    else if (r.av < rules.minAccount) excluded.petit++;
    else if (!(r.at > 0)) excluded.perdant++;
    else if (r.mv / r.av > rules.maxTurnover) excluded.robot++;
    else if (!(r.mv >= rules.minVolume)) excluded.inactif++;
    else out.push(r);
  }
  out.sort((a, b) => b.m - a.m);
  return { candidates: out, excluded };
}

// Adresses à lire pour un trader : son compte principal et ses sous-comptes actifs (réponse « subAccounts »).
export function addressesOf(id, subs, rules = RULES) {
  const active = (Array.isArray(subs) ? subs : []).filter(s => {
    const st = s?.clearinghouseState;
    return /^0x[0-9a-fA-F]{40}$/.test(s?.subAccountUser || '') && (num(st?.marginSummary?.accountValue) >= rules.subValue || (st?.assetPositions || []).length > 0);
  });
  const addrs = [id, ...active.map(s => s.subAccountUser.toLowerCase())];
  return { addrs: addrs.slice(0, rules.maxAddresses), activeSubs: active.length };
}

// Gain du mois fait en une seule étape de l'historique (environ une demi-journée), en part du gain total du mois.
// pnlHistory : [[temps ms, gain cumulé], …] de la réponse « portfolio ». null si pas assez de points.
export function biggestStepShare(pnlHistory) {
  const h = (pnlHistory || []).map(([t, v]) => [num(t), num(v)]);
  if (h.length < 5) return null;
  const total = h.at(-1)[1] - h[0][1];
  if (!(total > 0)) return null;
  let best = 0;
  for (let i = 1; i < h.length; i++) best = Math.max(best, h[i][1] - h[i - 1][1]);
  return best / total;
}

// Positions sur les cryptos d'un compte (réponse « clearinghouseState »). Les paris sur actions et matières premières
// (marchés « xyz: » et autres) ne sont pas dans cette réponse.
export function positionsOf(state) {
  const out = [];
  for (const a of state?.assetPositions || []) {
    const p = a?.position;
    const sz = num(p?.szi);
    const value = Math.abs(num(p?.positionValue));
    if (!p?.coin || String(p.coin).includes(':') || !sz || !(value > 0)) continue;
    out.push({
      coin: String(p.coin),
      sz,
      entry: num(p.entryPx) || null,
      value,
      upnl: num(p.unrealizedPnl),
      lev: num(p.leverage?.value) || null,
      liq: num(p.liquidationPx) || null,
      mark: value / Math.abs(sz),
    });
  }
  return out;
}

// Additionne les adresses d'un trader : une ligne par crypto (achat et vente sur deux sous-comptes se compensent).
// states : réponses « clearinghouseState » de chaque adresse (null si la lecture a échoué).
export function traderBook(states) {
  const coins = {};
  let av = 0, ntl = 0, read = 0;
  for (const st of states || []) {
    if (!st) continue;
    read++;
    av += num(st.marginSummary?.accountValue);
    for (const p of positionsOf(st)) {
      ntl += p.value;
      const c = (coins[p.coin] ??= { sz: 0, upnl: 0, mark: p.mark, parts: [] });
      c.sz += p.sz;
      c.upnl += p.upnl;
      c.mark = p.mark;
      c.parts.push(p);
    }
  }
  const out = {};
  for (const [coin, c] of Object.entries(coins)) {
    if (Math.abs(c.sz) * c.mark < 1) continue; // couvert à zéro
    const side = Math.sign(c.sz);
    const same = c.parts.filter(p => Math.sign(p.sz) === side);
    const w = same.reduce((s, p) => s + Math.abs(p.sz), 0);
    const entry = w > 0 ? same.reduce((s, p) => s + Math.abs(p.sz) * (p.entry || 0), 0) / w : null;
    const big = same.slice().sort((a, b) => b.value - a.value)[0];
    out[coin] = {
      sz: c.sz,
      val: Math.abs(c.sz) * c.mark,
      mark: c.mark,
      entry: entry || null,
      upnl: c.upnl,
      lev: big?.lev ?? null,
      liq: same.length === 1 ? big?.liq ?? null : null,
    };
  }
  return { coins: out, av, ntl, read };
}

// Prix en direct (« allMids ») : valeur et gain en cours recalculés sans relire les comptes.
export function withMids(book, mids) {
  if (!book || !mids) return book;
  const coins = {};
  for (const [coin, c] of Object.entries(book.coins || {})) {
    const m = num(mids[coin]);
    if (!(m > 0) || !c.entry) { coins[coin] = c; continue; }
    coins[coin] = { ...c, mark: m, val: Math.abs(c.sz) * m, upnl: c.sz * (m - c.entry) };
  }
  return { ...book, coins };
}

// Camp de l'ensemble des traders : argent à l'achat et à la vente, par crypto et au total.
// traders : [{ book }] ; un trader sans lecture (book null) est compté à part.
export function aggregate(traders) {
  const coins = {};
  const all = { L: 0, S: 0, nl: 0, ns: 0, flat: 0, unread: 0, upnl: 0 };
  for (const t of traders || []) {
    if (!t?.book || !t.book.read) { all.unread++; continue; }
    let l = 0, s = 0;
    for (const [coin, p] of Object.entries(t.book.coins)) {
      const c = (coins[coin] ??= { coin, L: 0, S: 0, nl: 0, ns: 0, upnl: 0, levW: 0, levV: 0 });
      if (p.sz > 0) { c.L += p.val; c.nl++; l += p.val; } else { c.S += p.val; c.ns++; s += p.val; }
      c.upnl += p.upnl;
      all.upnl += p.upnl;
      if (p.lev) { c.levW += p.lev * p.val; c.levV += p.val; }
    }
    all.L += l; all.S += s;
    if (l + s === 0) all.flat++;
    else if (l >= s) all.nl++;
    else all.ns++;
  }
  const list = Object.values(coins).map(c => ({ coin: c.coin, L: c.L, S: c.S, nl: c.nl, ns: c.ns, n: c.nl + c.ns, upnl: c.upnl, lev: c.levV > 0 ? c.levW / c.levV : null }));
  list.sort((a, b) => rankCoin(a.coin) - rankCoin(b.coin) || b.L + b.S - (a.L + a.S));
  return { ...all, coins: list };
}
const rankCoin = c => (MAIN_COINS.includes(c) ? MAIN_COINS.indexOf(c) : 99);

// Part de l'argent à l'achat, en %. null si personne n'a de position.
export const longPct = (L, S) => (L + S > 0 ? (L / (L + S)) * 100 : null);

// Camp en mots simples.
export function campWord(p) {
  if (p == null) return "n'ont aucune position";
  if (p >= 65) return "penchent nettement vers l'achat";
  if (p >= 55) return "penchent plutôt vers l'achat";
  if (p > 45) return 'sont partagées';
  if (p > 35) return 'penchent plutôt vers la vente';
  return 'penchent nettement vers la vente';
}

// Une ligne d'historique (une par heure) : [heure, achat $, vente $, traders acheteurs, vendeurs, puis achat/vente des cryptos suivies].
export function historyRow(agg, hour) {
  const r = v => Math.round(v);
  const row = [hour, r(agg.L), r(agg.S), agg.nl, agg.ns];
  for (const coin of HIST_COINS) {
    const c = agg.coins.find(x => x.coin === coin);
    row.push(r(c?.L || 0), r(c?.S || 0));
  }
  return row;
}
// Ajoute la ligne de l'heure (remplace celle de la même heure) et garde les `max` dernières.
export function addHistory(history, row, max = 30 * 24) {
  return (history || []).filter(h => h[0] !== row[0]).concat([row]).sort((a, b) => a[0] - b[0]).slice(-max);
}
// Ligne d'historique la plus proche d'il y a `hours` heures (à 3 h près), sinon null.
export function rowAgo(history, hour, hours) {
  let best = null;
  for (const h of history || []) if (Math.abs(h[0] - (hour - hours)) <= 3 && (!best || Math.abs(h[0] - (hour - hours)) < Math.abs(best[0] - (hour - hours)))) best = h;
  return best;
}
// Part à l'achat d'une ligne d'historique, au total ou pour une crypto suivie.
export function rowPct(row, coin = null) {
  if (!row) return null;
  if (!coin) return longPct(row[1], row[2]);
  const i = HIST_COINS.indexOf(coin);
  return i < 0 ? null : longPct(row[5 + 2 * i], row[6 + 2 * i]);
}

// Mouvements entre deux lectures : ouverture, fermeture, retournement, renfort ou allègement d'au moins 20 %.
// before/after : { [trader id]: book }. minValue : taille minimale du mouvement, en dollars.
export function diffMoves(before, after, time, { minValue = 250_000, minChange = 0.2 } = {}) {
  const moves = [];
  for (const [id, b] of Object.entries(after || {})) {
    const a = before?.[id];
    if (!a || !b) continue; // pas de lecture avant ou après : rien à comparer
    const coins = new Set([...Object.keys(a.coins || {}), ...Object.keys(b.coins || {})]);
    for (const coin of coins) {
      const x = a.coins[coin], y = b.coins[coin];
      const sx = x?.sz || 0, sy = y?.sz || 0;
      const mark = y?.mark || x?.mark || 0;
      const vx = Math.abs(sx) * mark, vy = Math.abs(sy) * mark;
      let kind = null;
      if (!sx && sy) kind = 'open';
      else if (sx && !sy) kind = 'close';
      else if (Math.sign(sx) !== Math.sign(sy)) kind = 'flip';
      else if (vy > vx * (1 + minChange)) kind = 'add';
      else if (vy < vx * (1 - minChange)) kind = 'cut';
      if (!kind) continue;
      const size = kind === 'flip' ? vy : Math.abs(vy - vx);
      if (size < minValue) continue;
      moves.push({ t: time, id, coin, kind, side: (sy || sx) > 0 ? 'long' : 'short', from: Math.round(vx), to: Math.round(vy) });
    }
  }
  return moves.sort((m, n) => Math.max(n.from, n.to) - Math.max(m.from, m.to));
}

// Phrase d'un mouvement.
export function moveText(m) {
  const side = m.side === 'long' ? "à l'achat" : 'à la vente';
  const usd = v => (v >= 1e6 ? `${(v / 1e6).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} M$` : `${Math.round(v / 1e3).toLocaleString('fr-FR')} k$`);
  if (m.kind === 'open') return `ouvre ${usd(m.to)} ${side} sur ${m.coin}`;
  if (m.kind === 'close') return `ferme sa position ${m.side === 'long' ? "à l'achat" : 'à la vente'} sur ${m.coin} (${usd(m.from)})`;
  if (m.kind === 'flip') return `se retourne sur ${m.coin} : maintenant ${usd(m.to)} ${side}`;
  if (m.kind === 'add') return `renforce sur ${m.coin} : ${usd(m.from)} → ${usd(m.to)} ${side}`;
  return `allège sur ${m.coin} : ${usd(m.from)} → ${usd(m.to)} ${side}`;
}

// Paires favorites : nombre d'heures passées sur chaque crypto, cumulé au fil des passages (gardé 30 jours en gros).
export function addFavs(favs, book, decay = 0.999) {
  const out = {};
  for (const [c, h] of Object.entries(favs || {})) { const v = h * decay; if (v >= 0.5) out[c] = Math.round(v * 10) / 10; }
  for (const coin of Object.keys(book?.coins || {})) out[coin] = Math.round(((out[coin] || 0) + 1) * 10) / 10;
  return out;
}
export const topFavs = (favs, n = 3) => Object.entries(favs || {}).sort((a, b) => b[1] - a[1]).slice(0, n).map(([c]) => c);

// Nom affiché : le pseudo public s'il existe, sinon « Baleine n° … ».
export const shortAddr = a => `${a.slice(0, 6)}…${a.slice(-4)}`;
export const traderName = t => t.name || `Baleine n° ${t.rank}`;

// Alertes sur les 3 meilleurs traders : nouvelle position, retournement ou fermeture d'au moins 100 000 $.
export const TOP_ALERT = { n: 3, minValue: 100_000, kinds: ['open', 'flip', 'close'], maxGapMs: 2 * 3_600_000 };

// Compare les positions des meilleurs traders avec la dernière lecture gardée.
// state : { at, books: { id: book } } ; top : [{ id, rank, name }] ; books : { id: book } lus maintenant.
// Renvoie les alertes (mouvements et arrivées dans le top) et le nouvel état. Rien n'est signalé si la dernière lecture
// a plus de 2 heures (on ne sait plus quand le mouvement a eu lieu) : on repart de zéro.
export function topAlerts(state, top, books, now, rules = TOP_ALERT) {
  const fresh = Number.isFinite(state?.at) && now - state.at <= rules.maxGapMs;
  const prev = fresh ? state.books || {} : {};
  const alerts = [];
  for (const t of top) {
    const after = books[t.id];
    if (!after) continue;
    if (fresh && !prev[t.id]) { alerts.push({ kind: 'enter', id: t.id, t: now }); continue; }
    for (const m of diffMoves({ [t.id]: prev[t.id] }, { [t.id]: after }, now, { minValue: rules.minValue })) if (rules.kinds.includes(m.kind)) alerts.push(m);
  }
  const keep = {};
  for (const t of top) keep[t.id] = books[t.id] ?? (fresh ? prev[t.id] : undefined);
  for (const k of Object.keys(keep)) if (!keep[k]) delete keep[k];
  return { alerts, state: { at: now, books: keep } };
}

// ---------- Fiches détaillées (#baleines/BTC, #baleines/t/<adresse>) ----------

// Les baleines placées sur une crypto, de la plus grosse position à la plus petite.
export function coinHolders(traders, coin) {
  const out = [];
  for (const t of traders || []) {
    const p = t?.book?.coins?.[coin];
    if (p && p.val > 0) out.push({ t, p });
  }
  return out.sort((a, b) => b.p.val - a.p.val);
}

// Prix moyen d'entrée d'un camp (pondéré par la taille), et son gain en cours.
export function campEntry(holders, side) {
  let w = 0, sum = 0, val = 0, upnl = 0;
  for (const { p } of holders) {
    if ((side === 'long') !== (p.sz > 0) || !p.entry) continue;
    w += Math.abs(p.sz);
    sum += Math.abs(p.sz) * p.entry;
    val += p.val;
    upnl += p.upnl;
  }
  return w > 0 ? { entry: sum / w, val, upnl, n: holders.filter(({ p }) => (side === 'long') === (p.sz > 0)).length } : null;
}

// Prix de liquidation connus, du plus proche du prix actuel au plus loin. distance en % du prix (toujours positive).
export function liqList(holders, mark) {
  if (!(mark > 0)) return [];
  return holders
    .filter(({ p }) => p.liq > 0)
    .map(({ t, p }) => ({ t, p, liq: p.liq, dist: (Math.abs(p.liq - mark) / mark) * 100 }))
    .sort((a, b) => a.dist - b.dist);
}

// Courbe de gain d'un trader : la réponse « portfolio » d'Hyperliquid de chaque compte (principal et sous-comptes),
// additionnée. period : 'day' | 'week' | 'month' | 'allTime'. Renvoie [[temps en ms, gain en $]] triés.
export function pnlCurve(portfolios, period, key = 'pnlHistory') {
  const series = [];
  for (const pf of portfolios || []) {
    const hit = (Array.isArray(pf) ? pf : []).find(x => x?.[0] === period)?.[1]?.[key];
    const s = (hit || []).map(([t, v]) => [Number(t), num(v)]).filter(([t]) => Number.isFinite(t)).sort((a, b) => a[0] - b[0]);
    if (s.length) series.push(s);
  }
  if (!series.length) return [];
  // Chaque compte garde sa dernière valeur connue entre ses points (0 avant son premier point).
  const times = [...new Set(series.flatMap(s => s.map(([t]) => t)))].sort((a, b) => a - b);
  const idx = series.map(() => -1);
  return times.map(t => {
    let v = 0;
    series.forEach((s, k) => {
      while (idx[k] + 1 < s.length && s[idx[k] + 1][0] <= t) idx[k]++;
      if (idx[k] >= 0) v += s[idx[k]][1];
    });
    return [t, v];
  });
}

// Ordres récents d'un trader à partir de ses exécutions (« userFills »), une ligne par ordre, du plus récent au plus ancien.
// Les marchés au comptant (@…, PURR/USDC) et les actions (xyz:…) sont laissés de côté, comme sur le reste de la page.
export function fillOrders(fills, gapMs = 30 * 60_000) {
  const by = new Map();
  for (const f of fills || []) {
    const coin = String(f?.coin || '');
    if (!coin || coin.includes(':') || coin.includes('/') || coin.startsWith('@')) continue;
    const sz = num(f.sz), px = num(f.px);
    if (!(sz > 0) || !(px > 0)) continue;
    const key = `${f.oid ?? f.hash ?? f.time}:${coin}:${f.dir}`;
    const o = by.get(key) ?? { t: 0, coin, dir: String(f.dir || ''), sz: 0, val: 0, pnl: 0, fee: 0 };
    o.t = Math.max(o.t, num(f.time));
    o.sz += sz;
    o.val += sz * px;
    o.pnl += num(f.closedPnl);
    o.fee += num(f.fee);
    by.set(key, o);
  }
  // Beaucoup de gros traders découpent un ordre en dizaines de petits morceaux (TWAP) : les ordres sur la même crypto,
  // dans le même sens, à moins de `gapMs` d'écart, sont regroupés en une ligne.
  const groups = [];
  const open = new Map();
  for (const o of [...by.values()].sort((a, b) => a.t - b.t)) {
    const k = `${o.coin}:${o.dir}`;
    const g = open.get(k);
    if (g && o.t - g.t <= gapMs) {
      g.t = o.t; g.sz += o.sz; g.val += o.val; g.pnl += o.pnl; g.fee += o.fee; g.n++;
    } else {
      const ng = { ...o, t0: o.t, n: 1 };
      groups.push(ng);
      open.set(k, ng);
    }
  }
  return groups.map(o => ({ ...o, px: o.val / o.sz })).sort((a, b) => b.t - a.t);
}

// Ce que dit un ordre, en mots simples. Hyperliquid écrit « Open Long », « Close Short », « Long > Short »…
export function dirText(dir) {
  const d = String(dir || '');
  if (d === 'Open Long') return { text: "Achète (ouvre ou renforce à l'achat)", side: 'long', close: false };
  if (d === 'Open Short') return { text: 'Vend (ouvre ou renforce à la vente)', side: 'short', close: false };
  if (d === 'Close Long') return { text: "Ferme (une partie de) son achat", side: 'long', close: true };
  if (d === 'Close Short') return { text: 'Ferme (une partie de) sa vente', side: 'short', close: true };
  if (d === 'Long > Short') return { text: "Se retourne : passe de l'achat à la vente", side: 'short', close: true };
  if (d === 'Short > Long') return { text: "Se retourne : passe de la vente à l'achat", side: 'long', close: true };
  if (d.includes('Liquidat')) return { text: 'Liquidé (position fermée de force)', side: null, close: true };
  return { text: d || 'Ordre', side: null, close: false };
}

// Bilan des ordres qui ferment une position : combien en gain, gain réalisé total.
export function closedStats(orders) {
  const closes = (orders || []).filter(o => dirText(o.dir).close && o.pnl !== 0);
  const wins = closes.filter(o => o.pnl > 0).length;
  return { n: closes.length, wins, pnl: closes.reduce((s, o) => s + o.pnl, 0), fees: (orders || []).reduce((s, o) => s + o.fee, 0) };
}
