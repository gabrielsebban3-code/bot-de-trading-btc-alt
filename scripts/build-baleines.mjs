#!/usr/bin/env node
// Onglet Baleines : les traders qui ont le plus gagné sur Hyperliquid ces 30 derniers jours, sans les coffres, les robots
// et les comptes chanceux, avec leurs positions. Ce script refait la liste à chaque passage (environ toutes les heures)
// et garde un historique heure par heure ; la page relit ensuite les positions en direct, depuis le navigateur.
// Sources gratuites sans clé : classement public stats-data.hyperliquid.xyz, API publique api.hyperliquid.xyz/info.
// Usage : node scripts/build-baleines.mjs [--out data] [--previous ancien-baleines.json]

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { fetchJson } from './lib/http.mjs';
import { RULES, addFavs, addHistory, addressesOf, aggregate, biggestStepShare, diffMoves, historyRow, longPct, pickCandidates, traderBook } from '../js/baleines-lib.js';

const argv = process.argv.slice(2);
const args = Object.fromEntries(argv.flatMap((a, i) => (a.startsWith('--') ? [[a.slice(2), argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : true]] : [])));
const OUT = args.out || 'data';
const HL = 'https://api.hyperliquid.xyz/info';
const HOUR = 3_600_000;
const sleep = ms => new Promise(r => setTimeout(r, ms));

// Hyperliquid accepte un « poids » de 1 200 par minute et par adresse IP : on reste sous 900.
let spent = [];
async function hl(body, weight) {
  for (;;) {
    const now = Date.now();
    spent = spent.filter(s => now - s[0] < 60_000);
    if (spent.reduce((n, s) => n + s[1], 0) + weight <= 900) break;
    await sleep(400);
  }
  spent.push([Date.now(), weight]);
  return fetchJson(HL, { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' }, retries: 3 });
}

async function main() {
  const started = Date.now();
  const previous = args.previous ? await readFile(args.previous, 'utf8').then(JSON.parse).catch(() => null) : null;
  const prevById = new Map((previous?.traders || []).map(t => [t.id, t]));
  const cache = previous?.cache || {};

  const board = await fetchJson('https://stats-data.hyperliquid.xyz/Mainnet/leaderboard', { retries: 2, timeout: 120_000 });
  const rows = board?.leaderboardRows || [];
  if (rows.length < 1000) throw new Error(`classement Hyperliquid : ${rows.length} comptes`);
  const vaults = new Set();
  try {
    const list = await fetchJson('https://stats-data.hyperliquid.xyz/Mainnet/vaults', { retries: 1, timeout: 60_000 });
    for (const v of list || []) { const a = v?.summary?.vaultAddress; if (a) vaults.add(a.toLowerCase()); }
  } catch (e) { console.log(`Coffres Hyperliquid indisponibles : ${e.message}`); }
  if (vaults.size < 100) throw new Error(`liste des coffres incomplète (${vaults.size}) : on ne peut pas les écarter`);

  const { candidates, excluded } = pickCandidates(rows, vaults);
  excluded.fonds = 0;
  excluded.coup = 0;
  const kept = [];
  const nextCache = { subs: {}, luck: {}, active: {} };
  let looked = 0, failed = 0;
  for (const c of candidates) {
    // Plafond de temps : l'étape du site s'arrête à 8 minutes ; les lectures faites restent en mémoire pour le passage suivant.
    if (kept.length >= RULES.top || looked >= 250 || Date.now() - started > 6.5 * 60_000) break;
    looked++;
    try {
      // Sous-comptes : relus toutes les 6 heures (ils changent rarement).
      let sub = cache.subs?.[c.id];
      if (!sub || started - sub.at > 6 * HOUR) {
        const subs = await hl({ type: 'subAccounts', user: c.id }, 20);
        sub = { at: started, ...addressesOf(c.id, subs) };
      }
      nextCache.subs[c.id] = sub;
      if (sub.activeSubs > RULES.maxActiveSubs) { excluded.fonds++; continue; }
      // Gain fait d'un seul coup : vérifiable sur le compte principal quand il n'a pas de sous-compte actif. Revu chaque jour.
      let luck = cache.luck?.[c.id];
      if (!sub.activeSubs && (!luck || started - luck.at > 24 * HOUR)) {
        const pf = await hl({ type: 'portfolio', user: c.id }, 20);
        const month = (pf || []).find(x => x?.[0] === 'perpMonth')?.[1]?.pnlHistory;
        luck = { at: started, share: biggestStepShare(month) };
      }
      if (luck) nextCache.luck[c.id] = luck;
      if (!sub.activeSubs && luck?.share != null && luck.share >= RULES.luckyShare) { excluded.coup++; continue; }
      const states = [];
      for (const a of sub.addrs) states.push(await hl({ type: 'clearinghouseState', user: a }, 2).catch(() => null));
      const book = traderBook(states);
      if (!book.read) { failed++; continue; }
      // Aucune position sur les cryptos : a-t-il seulement passé un ordre sur une crypto ces 30 jours ? Sinon, son gain
      // vient d'ailleurs (coffres, actions, simple dépôt) : ce n'est pas un trader de cryptos. Revu toutes les 6 heures.
      if (!Object.keys(book.coins).length) {
        let act = cache.active?.[c.id];
        if (!act || started - act.at > 6 * HOUR) {
          let n = 0;
          for (const a of sub.addrs) {
            const fills = await hl({ type: 'userFillsByTime', user: a, startTime: started - 30 * 24 * HOUR, aggregateByTime: true }, 40);
            n += (fills || []).filter(f => !/[:/@]/.test(String(f?.coin || ''))).length;
            if (n) break;
          }
          act = { at: started, n };
        }
        nextCache.active[c.id] = act;
        if (!act.n) { excluded.inactif++; console.log(`  inactif ${c.id} : volume du mois ${Math.round(c.mv)} $, compte ${Math.round(c.av)} $`); continue; }
      }
      kept.push({ ...c, addrs: sub.addrs, subs: sub.activeSubs, book });
    } catch (e) {
      failed++;
      console.log(`${c.id} : ${e.message}`);
    }
  }
  if (kept.length < 20) throw new Error(`seulement ${kept.length} traders gardés`);

  const hour = Math.floor(started / HOUR);
  const traders = kept.map((t, i) => {
    const prev = prevById.get(t.id);
    return {
      id: t.id, name: t.name, rank: i + 1,
      m: Math.round(t.m), w: Math.round(t.w), d: Math.round(t.d), at: Math.round(t.at), av: Math.round(t.av), roi: Math.round(t.roi * 1000) / 10,
      addrs: t.addrs, subs: t.subs,
      book: compact(t.book),
      favs: addFavs(prev?.favs, t.book),
      since: prev?.since ?? hour, // première heure où il apparaît dans la liste
      prevRank: prev?.rank ?? null,
    };
  });
  const agg = aggregate(traders);
  const prevBooks = Object.fromEntries((previous?.traders || []).map(t => [t.id, t.book]));
  const nextBooks = Object.fromEntries(traders.map(t => [t.id, t.book]));
  // Mouvements depuis le passage précédent (s'il date de moins de 3 h), gardés 48 heures.
  const fresh = previous?.generatedAt && started - Date.parse(previous.generatedAt) < 3 * HOUR ? diffMoves(prevBooks, nextBooks, started) : [];
  const moves = [...fresh, ...(previous?.moves || [])].filter(m => started - m.t < 48 * HOUR).slice(0, 300);
  const history = addHistory(previous?.history, historyRow(agg, hour));

  const out = {
    generatedAt: new Date(started).toISOString(),
    rules: RULES,
    board: rows.length,
    looked, failed, excluded,
    traders, moves, history,
    cache: nextCache,
  };
  await mkdir(OUT, { recursive: true });
  const text = JSON.stringify(out);
  await writeFile(join(OUT, 'baleines.json'), text);

  const pct = longPct(agg.L, agg.S);
  console.log(`Baleines : ${traders.length} traders gardés sur ${looked} regardés (${failed} en échec), écartés ${JSON.stringify(excluded)}`);
  console.log(`Camp : ${pct == null ? '—' : pct.toFixed(1)} % de l'argent à l'achat · ${agg.nl} acheteurs, ${agg.ns} vendeurs, ${agg.flat} sans position · ${fresh.length} mouvements · ${Math.round((Date.now() - started) / 1000)} s`);
  for (const c of agg.coins.slice(0, 8)) console.log(`  ${c.coin} : ${longPct(c.L, c.S).toFixed(0)} % achat · ${c.nl} L / ${c.ns} S · ${(c.L / 1e6).toFixed(1)} / ${(c.S / 1e6).toFixed(1)} M$`);
  if (process.env.PUBLISH === 'false') {
    const gz = gzipSync(text).toString('base64');
    const n = Math.ceil(gz.length / 8000);
    await writeFile('baleines-gz.txt', `${Array.from({ length: n }, (_, i) => `BALEINES_GZ ${i + 1}/${n} ${gz.slice(i * 8000, (i + 1) * 8000)}`).join('\n')}\n`);
  }
}

// Positions arrondies (le fichier reste léger) : taille, valeur, prix, gain en cours, levier, liquidation.
function compact(book) {
  const r = (v, d = 0) => (v == null ? null : Math.round(v * 10 ** d) / 10 ** d);
  const sig = v => (v == null ? null : Number(Number(v).toPrecision(6)));
  return {
    av: r(book.av), ntl: r(book.ntl), read: book.read,
    coins: Object.fromEntries(Object.entries(book.coins).map(([k, c]) => [k, { sz: sig(c.sz), val: r(c.val), mark: sig(c.mark), entry: sig(c.entry), upnl: r(c.upnl), lev: c.lev, liq: sig(c.liq) }])),
  };
}

if (process.argv[1]?.endsWith('build-baleines.mjs')) {
  main().catch(err => {
    console.error(`Baleines : ${err.message}`);
    process.exit(1);
  });
}
