#!/usr/bin/env node
// Vérifie que le site en ligne se met à jour et prévient sur Discord quand ce n'est plus le cas.
// Usage : DISCORD_WEBHOOK_URL=… node scripts/check-fresh.mjs --site https://…/ --state veille/etat.json [--dry-run]
// Lancé toutes les 10 minutes par .github/workflows/surveiller.yml, en dehors de « Données et site » :
// il marche même quand ce workflow est bloqué ou que GitHub Pages sert de vieux fichiers.
// Une seule alerte par panne (l'état est gardé d'un passage à l'autre), puis un message quand c'est reparti.

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { alertEmbed, decideAlert, duration, FILES } from '../js/fresh-lib.js';

const argv = process.argv.slice(2);
const args = Object.fromEntries(argv.flatMap((a, i) => (a.startsWith('--') ? [[a.slice(2), argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : true]] : [])));
const site = String(args.site || '').replace(/\/?$/, '/');
const statePath = args.state || 'veille/etat.json';
const dry = Boolean(args['dry-run']);
const hook = process.env.DISCORD_WEBHOOK_URL;
const now = Number(args.now) || Date.now();

// Heure de mise à jour d'un fichier en ligne ; 'missing' s'il est introuvable ou illisible.
async function readTime(key) {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      // ?t= : passe le cache de GitHub Pages (10 min) pour voir ce que voit vraiment un visiteur qui recharge.
      const res = await fetch(`${site}data/${key}.json?t=${now}`, { headers: { 'cache-control': 'no-cache' } });
      if (res.status === 404) return 'missing';
      if (res.ok) {
        const at = (await res.json())?.generatedAt;
        return at && Number.isFinite(new Date(at).getTime()) ? at : 'missing';
      }
    } catch { /* réseau : nouvel essai */ }
    await new Promise(r => setTimeout(r, 3000));
  }
  return 'missing';
}

const prev = JSON.parse(await readFile(statePath, 'utf8').catch(() => 'null'));
const read = Object.fromEntries(await Promise.all(FILES.map(async f => [f.key, await readTime(f.key)])));
for (const f of FILES) {
  const v = read[f.key];
  console.log(`${f.key}.json : ${v === 'missing' ? 'introuvable' : `mis à jour il y a ${duration(now - new Date(v))} (${v})`}`);
}

const decision = decideAlert(prev, read, now);
console.log(decision.late.length ? `En retard : ${decision.late.map(f => f.key).join(', ')}.` : 'Tout est à l\'heure.');
if (prev?.down) console.log(`Panne en cours depuis ${prev.down} (alerte déjà envoyée).`);

let keep = true;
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
