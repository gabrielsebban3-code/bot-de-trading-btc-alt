#!/usr/bin/env node
// Vérifie que le site en ligne se met à jour et prévient sur Discord quand ce n'est plus le cas.
// Usage : DISCORD_WEBHOOK_URL=… node scripts/check-fresh.mjs --site https://…/ --state veille/etat.json [--dry-run]
// Lancé toutes les 10 minutes par .github/workflows/surveiller.yml, en dehors de « Données et site » :
// il marche même quand ce workflow est bloqué ou que GitHub Pages sert de vieux fichiers.
// Une seule alerte par panne (l'état est gardé d'un passage à l'autre), puis un message quand c'est reparti.

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { alertEmbed, decideAlert, duration, FILES } from '../js/fresh-lib.js';
import { candleRange, decideQuality, duplicateNews, PRICE_SYMS, priceIssues, qualityEmbed, qualityLines } from './quality-lib.mjs';

const argv = process.argv.slice(2);
const args = Object.fromEntries(argv.flatMap((a, i) => (a.startsWith('--') ? [[a.slice(2), argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : true]] : [])));
const site = String(args.site || '').replace(/\/?$/, '/');
const statePath = args.state || 'veille/etat.json';
const dry = Boolean(args['dry-run']);
const hook = process.env.DISCORD_WEBHOOK_URL;
const now = Number(args.now) || Date.now();

const docs = {};
// Heure de mise à jour d'un fichier en ligne ; 'missing' s'il est introuvable ou illisible.
// Le contenu est gardé dans docs pour les contrôles de qualité.
async function readTime(key) {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      // ?t= : passe le cache de GitHub Pages (10 min) pour voir ce que voit vraiment un visiteur qui recharge.
      const res = await fetch(`${site}data/${key}.json?t=${now}`, { headers: { 'cache-control': 'no-cache' } });
      if (res.status === 404) return 'missing';
      if (res.ok) {
        docs[key] = await res.json();
        const at = docs[key]?.generatedAt;
        return at && Number.isFinite(new Date(at).getTime()) ? at : 'missing';
      }
    } catch { /* réseau : nouvel essai */ }
    await new Promise(r => setTimeout(r, 3000));
  }
  return 'missing';
}

// Plus bas / plus haut Coinbase (bougies 1 min) de 10 min avant à 10 min après l'heure de mise à jour du marché.
async function coinbaseRange(sym, at) {
  const t = new Date(at).getTime();
  const url = `https://api.exchange.coinbase.com/products/${sym}-USD/candles?granularity=60&start=${new Date(t - 10 * MIN_MS).toISOString()}&end=${new Date(t + 10 * MIN_MS).toISOString()}`;
  try {
    const res = await fetch(url, { headers: { 'user-agent': 'dinexo-veille' } });
    return res.ok ? candleRange(await res.json()) : null;
  } catch { return null; }
}
const MIN_MS = 60_000;

const prev = JSON.parse(await readFile(statePath, 'utf8').catch(() => 'null'));
const read = Object.fromEntries(await Promise.all(FILES.map(async f => [f.key, await readTime(f.key)])));
for (const f of FILES) {
  const v = read[f.key];
  console.log(`${f.key}.json : ${v === 'missing' ? 'introuvable' : `mis à jour il y a ${duration(now - new Date(v))} (${v})`}`);
}

const decision = decideAlert(prev, read, now);
console.log(decision.late.length ? `En retard : ${decision.late.map(f => f.key).join(', ')}.` : 'Tout est à l\'heure.');
if (prev?.down) console.log(`Panne en cours depuis ${prev.down} (alerte déjà envoyée).`);

// Contrôles de qualité : prix affichés vs Coinbase, actu en double.
const issues = [];
const notes = [];
if (docs.marche?.generatedAt) {
  const ranges = Object.fromEntries(await Promise.all(PRICE_SYMS.map(async s => [s, await coinbaseRange(s, docs.marche.generatedAt)])));
  const p = priceIssues(docs.marche, ranges);
  issues.push(...p.issues);
  if (p.unchecked.length) notes.push(`prix non vérifié (Coinbase n'a pas répondu ou prix absent) : ${p.unchecked.join(', ')}`);
} else notes.push('marche.json illisible : prix non vérifiés');
if (Array.isArray(docs.news?.items)) issues.push(...duplicateNews(docs.news.items, now).slice(0, 5));
else notes.push('news.json illisible : doublons non vérifiés');
if (issues.length) console.log(`Qualité : ${issues.length} point(s) à vérifier.\n${qualityLines(issues).join('\n')}`);
else if (!notes.length) console.log('Qualité : prix concordants avec Coinbase, pas d\'actu en double.');
for (const n of notes) console.log(`Qualité : ${n}.`);
const quality = decideQuality(prev?.quality, issues, now);

let keep = true;
if (quality.fresh.length) {
  const embed = qualityEmbed(quality.fresh, site);
  if (dry || !hook) {
    if (!hook) quality.state = prev?.quality || {};
    console.log(`${hook ? '' : 'Pas de DISCORD_WEBHOOK_URL : '}message qualité non envoyé :`);
    console.log(JSON.stringify(embed));
  } else {
    const res = await fetch(hook, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'Dinexo', embeds: [embed] }) }).catch(() => null);
    if (res?.ok) console.log('Message qualité envoyé sur Discord.');
    else {
      quality.state = prev?.quality || {}; // pas parti : nouvel essai au passage suivant
      console.log(`::warning::Discord a refusé le message qualité (${res ? res.status : 'pas de réponse'}).`);
    }
  }
}
decision.state.quality = quality.state;

if (decision.send) {
  const embed = alertEmbed(decision, site, now);
  if (dry || !hook) {
    if (!hook) keep = false; // le lien Discord arrivera peut-être : on préviendra à ce moment-là
    console.log(`${hook ? '' : 'Pas de DISCORD_WEBHOOK_URL : '}message non envoyé :`);
    console.log(JSON.stringify(embed));
  } else {
    const res = await fetch(hook, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'Dinexo', embeds: [embed] }) }).catch(() => null);
    if (res?.ok) console.log(decision.send === 'down' ? 'Alerte de panne envoyée sur Discord.' : 'Message « de nouveau à jour » envoyé sur Discord.');
    else {
      // Pas parti : on ne retient rien, nouvel essai au passage suivant.
      keep = false;
      console.log(`::warning::Discord a refusé le message (${res ? res.status : 'pas de réponse'}) : nouvel essai dans 10 min.`);
    }
  }
}
if (decision.send === 'down') console.log(`::warning::Le site ne se met plus à jour : ${decision.late.map(f => f.key).join(', ')}.`);

if (keep && !dry) {
  await mkdir(dirname(statePath), { recursive: true });
  await writeFile(statePath, JSON.stringify(decision.state));
}
