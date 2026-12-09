// LABO TEMPORAIRE (à supprimer avant fusion) : l'outil « Chances du trade » face aux vrais setups.
// Pour chaque trade terminé de l'historique des Setups, on demande à l'outil la chance de toucher l'objectif avant le stop
// (tableau BTC, ou ETH pour l'ETH), puis on compare avec ce qui est vraiment arrivé (objectif touché ou non).
// L'agitation de la paire vient de son ATR quotidien au moment du signal : écart-type ≈ ATR / k, k testé de 1,0 à 1,6.
import { hitChance } from '../js/objectif-lib.js';
const BASE = 'https://gabrielsebban3-code.github.io/bot-de-trading-btc-alt/data/';
const get = async n => (await fetch(BASE + n, { headers: { 'cache-control': 'no-cache' } })).json();
const [setups, outils] = await Promise.all([get('setups.json'), get('outils.json')]);
const H = [...(setups.history || []), ...(setups.live || [])].filter(s => s.outcome && s.outcome !== 'open' && s.entry && s.sl && (s.tp1 ?? s.tp?.[0]) && s.atr);
const seen = new Set();
const trades = H.filter(s => !seen.has(s.id) && seen.add(s.id));
console.log(`LAB trades terminés avec ATR : ${trades.length} (historique ${setups.history?.length}, en jeu ${setups.live?.length})`);
const corr = (T, h) => Math.min(1, T[h].test.real / T[h].test.said);
const rows = [];
for (const k of [1.0, 1.3, 1.6]) {
  for (const h of [7, 30]) {
    let said = 0, real = 0, n = 0, out = 0;
    const by = {};
    for (const s of trades) {
      const T = outils.objectif[s.symbol?.startsWith('ETH') ? 'eth' : 'btc'];
      if (!T?.[h]) continue;
      const tp = s.tp1 ?? s.tp[0];
      const sd = s.atr / k / s.entry;
      const a = Math.abs(Math.log(tp / s.entry)) / sd, b = Math.abs(Math.log(s.sl / s.entry)) / sd;
      const c = hitChance(T, h, a, b);
      if (!c) continue;
      const p = c.target * corr(T, h);
      const hit = s.tpHit ? 1 : 0;
      said += p; real += hit * 100; n++; if (c.outside) out++;
      const key = `${s.dir}`;
      (by[key] ||= { said: 0, real: 0, n: 0 }); by[key].said += p; by[key].real += hit * 100; by[key].n++;
      if (k === 1.3 && h === 30) rows.push([s.symbol, s.dir, s.time, +a.toFixed(2), +b.toFixed(2), hit, s.outcome, s.r]);
    }
    console.log(`LAB k=${k} ${h} j : ${n} trades, l'outil annonce ${(said / n).toFixed(1)} % d'objectifs touchés, vrai ${(real / n).toFixed(1)} % (hors grille ${out}) · ${Object.entries(by).map(([d, v]) => `${d} ${v.n} : ${(v.said / v.n).toFixed(1)} / ${(v.real / v.n).toFixed(1)}`).join(' · ')}`);
  }
}
const med = x => { const v = [...x].sort((p, q) => p - q); return v[Math.floor(v.length / 2)]; };
console.log(`LAB distances médianes (k=1,3) : objectif ${med(rows.map(r => r[3]))} journées, stop ${med(rows.map(r => r[4]))} journées`);
const txt = JSON.stringify(rows);
for (let i = 0, n = Math.ceil(txt.length / 4000); i < n; i++) console.log(`LAB_DATA ${i + 1}/${n} ${txt.slice(i * 4000, (i + 1) * 4000)}`);
const keep = t => ({ id: t.id, symbol: t.symbol, dir: t.dir, time: t.time, entry: t.entry, sl: t.sl, tp: [t.tp1 ?? t.tp?.[0]], atr: t.atr, outcome: t.outcome, tpHit: t.tpHit ?? null });
const all = JSON.stringify([...(setups.history || []), ...(setups.live || [])].filter(t => t.atr).map(keep));
for (let i = 0, n = Math.ceil(all.length / 4000); i < n; i++) console.log(`LAB_SETUPS ${i + 1}/${n} ${all.slice(i * 4000, (i + 1) * 4000)}`);
