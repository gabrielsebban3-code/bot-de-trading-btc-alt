#!/usr/bin/env node
// Alerte Discord dès qu'un des 3 meilleurs traders de l'onglet Baleines ouvre, retourne ou ferme une position
// (au moins 100 000 $). Lancé à chaque passage du site, y compris les passages « actu seulement » (toutes les 5 minutes
// environ avec le minuteur externe) : quelques lectures Hyperliquid seulement.
// Usage : DISCORD_WEBHOOK_URL=… node scripts/watch-top3.mjs --baleines a.json,b.json --state discord/top3.json [--site URL] [--dry-run]

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { fetchJson } from './lib/http.mjs';
import { TOP_ALERT, moveText, topAlerts, traderBook, traderName } from '../js/baleines-lib.js';

const argv = process.argv.slice(2);
const args = Object.fromEntries(argv.flatMap((a, i) => (a.startsWith('--') ? [[a.slice(2), argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : true]] : [])));
const dry = Boolean(args['dry-run']);
const hook = process.env.DISCORD_WEBHOOK_URL;
const read = path => readFile(path, 'utf8').then(JSON.parse).catch(() => null);
const wait = ms => new Promise(r => setTimeout(r, ms));
const HL = 'https://api.hyperliquid.xyz/info';
const usd = v => (v >= 1e6 ? `${(v / 1e6).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} M$` : `${Math.round(v / 1e3).toLocaleString('fr-FR')} k$`);

let list = null;
for (const p of String(args.baleines || '').split(',').filter(Boolean)) if (!list) list = (await read(p))?.traders;
if (!list?.length) { console.log('Pas de liste des baleines : rien à surveiller.'); process.exit(0); }
const top = list.slice(0, TOP_ALERT.n);

const books = {};
for (const t of top) {
  try {
    const states = [];
    for (const a of t.addrs) states.push(await fetchJson(HL, { method: 'POST', body: JSON.stringify({ type: 'clearinghouseState', user: a }), headers: { 'Content-Type': 'application/json' }, retries: 2 }));
    books[t.id] = traderBook(states);
  } catch (e) { console.log(`${traderName(t)} : lecture impossible (${e.message})`); }
}
const now = Date.now();
const statePath = args.state || 'top3.json';
const { alerts, state } = topAlerts(await read(statePath), top, books, now);

for (const t of top) {
  const b = books[t.id];
  const pos = Object.entries(b?.coins || {}).sort((x, y) => y[1].val - x[1].val).slice(0, 6).map(([c, p]) => `${c} ${p.sz > 0 ? 'L' : 'S'} ${usd(p.val)}`).join(', ');
  console.log(`n° ${t.rank} ${traderName(t)} : ${b ? pos || 'aucune position' : 'non lu'}`);
}
console.log(`${alerts.length} alerte(s) top 3`);

const site = String(args.site || '').replace(/\/$/, '');
const byId = new Map(top.map(t => [t.id, t]));
function embed(a) {
  const t = byId.get(a.id);
  const who = `${traderName(t)} (n° ${t.rank}, ${usd(Math.abs(t.m))} gagnés en 30 jours)`;
  if (a.kind === 'enter') return { title: `🐋 ${traderName(t)} entre dans le top 3`, description: `${who}. Ses positions seront suivies à partir de maintenant.`, color: 0xff8a00 };
  const p = books[a.id]?.coins?.[a.coin];
  const details = p ? `\nPrix d'entrée : ${p.entry ? p.entry.toLocaleString('fr-FR') : '—'} $ · levier ×${p.lev ?? '—'}${p.liq ? ` · liquidation à ${p.liq.toLocaleString('fr-FR')} $` : ''}` : '';
  return {
    title: `🐋 ${traderName(t)} ${moveText(a)}`,
    description: `${who}.${details}\nCe n'est pas un signal : suivre les baleines n'a pas fait mieux que la tendance sur 90 jours.`,
    color: a.kind === 'close' ? 0x8b909c : a.side === 'long' ? 0x22c55e : 0xf25c5c,
  };
}

let sent = 0;
for (const a of alerts.slice(0, 8)) {
  const e = { ...embed(a), url: site ? `${site}/#baleines` : undefined, timestamp: new Date(a.t).toISOString() };
  if (dry || !hook) { console.log(`(non envoyé) ${e.title}`); continue; }
  const res = await fetch(hook, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'Dinexo', embeds: [e] }) }).catch(() => null);
  if (res?.ok) sent++; else console.log(`::warning::Discord a refusé une alerte baleine (${res?.status ?? 'pas de réponse'}).`);
  await wait(700);
}
if (alerts.length > 8) console.log(`${alerts.length - 8} alerte(s) de plus non envoyées (trop d'un coup).`);
if (sent) console.log(`${sent} alerte(s) envoyée(s) sur Discord.`);
if (!dry) {
  await mkdir(dirname(statePath), { recursive: true });
  await writeFile(statePath, JSON.stringify(state));
}
