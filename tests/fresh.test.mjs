import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { alertEmbed, bannerText, decideAlert, duration, lateFiles, MIN, sourceLate, sourceTime, stampSources } from '../js/fresh-lib.js';

const NOW = Date.parse('2026-12-07T20:00:00Z');
const ago = m => new Date(NOW - m * MIN).toISOString();

test('durées lisibles', () => {
  assert.equal(duration(45 * MIN), '45 min');
  assert.equal(duration(120 * MIN), '2 h');
  assert.equal(duration(135 * MIN), '2 h 15');
  assert.equal(duration(14 * 60 * MIN + 20 * MIN), '14 h');
  assert.equal(duration(72 * 60 * MIN), '3 jours');
});

test('bandeau : rien quand tout suit le rythme normal', () => {
  // setups/marché refaits au plus toutes les ~1 h 40, actu toutes les 5 min
  assert.equal(bannerText({ setups: ago(100), marche: ago(95), outils: ago(95), news: ago(10) }, NOW), null);
  assert.equal(bannerText({}, NOW), null);
  assert.equal(bannerText({ setups: null, news: ago(5) }, NOW), null); // fichier absent : déjà signalé ailleurs
});

test('bandeau : setups trop vieux', () => {
  assert.equal(bannerText({ setups: ago(135), marche: ago(30), outils: ago(30), news: ago(5) }, NOW),
    "Le site a du retard : les setups n'ont pas été mis à jour depuis 2 h 15. Les chiffres affichés peuvent être dépassés.");
  assert.equal(bannerText({ setups: ago(30), marche: ago(30), outils: ago(30), news: ago(75) }, NOW),
    "Le site a du retard : l'actu n'a pas été mise à jour depuis 1 h 15. Les chiffres affichés peuvent être dépassés.");
});

test('bandeau : plusieurs fichiers, le plus vieux donne la durée', () => {
  const t = bannerText({ setups: ago(200), marche: ago(130), outils: ago(30), news: ago(70) }, NOW);
  assert.equal(t, "Le site a du retard : les setups, le marché et l'actu n'ont pas été mis à jour depuis 3 h 20. Les chiffres affichés peuvent être dépassés.");
  assert.equal(lateFiles({ news: ago(61) }, NOW).length, 1);
  assert.equal(lateFiles({ news: ago(59) }, NOW).length, 0);
});

test('alerte : une seule par panne, puis un message au retour', () => {
  const fresh = { setups: ago(30), marche: ago(30), outils: ago(30), news: ago(5) };
  let d = decideAlert(null, fresh, NOW);
  assert.equal(d.send, null);
  assert.equal(d.state.down, null);

  // l'actu à 90 min : en retard pour le bandeau mais pas pour Discord (seuil 2 h)
  d = decideAlert(d.state, { ...fresh, news: ago(90) }, NOW);
  assert.equal(d.send, null);

  d = decideAlert(d.state, { ...fresh, setups: ago(125) }, NOW);
  assert.equal(d.send, 'down');
  assert.equal(d.late[0].key, 'setups');
  const e = alertEmbed(d, 'https://site.fr/', NOW);
  assert.equal(e.title, '⚠️ Le site ne se met plus à jour');
  assert.match(e.description, /Les setups : pas mis à jour depuis 2 h 05/);

  // toujours en panne 10 min et 3 h plus tard : pas de nouveau message
  d = decideAlert(d.state, { ...fresh, setups: ago(135) }, NOW + 10 * MIN);
  assert.equal(d.send, null);
  d = decideAlert(d.state, { ...fresh, setups: ago(300), news: ago(200) }, NOW + 180 * MIN);
  assert.equal(d.send, null);

  d = decideAlert(d.state, { setups: ago(-190), marche: ago(-190), outils: ago(-190), news: ago(-195) }, NOW + 200 * MIN);
  assert.equal(d.send, 'up');
  assert.equal(d.state.down, null);
  assert.match(alertEmbed(d, '', NOW + 200 * MIN).description, /La panne a duré environ 3 h 20/);
});

test('alerte : fichier introuvable, panne seulement après 30 min', () => {
  const fresh = { setups: ago(30), marche: ago(30), outils: ago(30), news: ago(5) };
  let d = decideAlert(null, { ...fresh, marche: 'missing' }, NOW);
  assert.equal(d.send, null);
  d = decideAlert(d.state, { ...fresh, marche: 'missing' }, NOW + 20 * MIN);
  assert.equal(d.send, null);
  d = decideAlert(d.state, { ...fresh, marche: 'missing' }, NOW + 40 * MIN);
  assert.equal(d.send, 'down');
  assert.match(alertEmbed(d, '', NOW).description, /Le marché : fichier introuvable sur le site/);
  const fresher = { setups: ago(-40), marche: ago(-40), outils: ago(-40), news: ago(-45) };
  d = decideAlert(d.state, fresher, NOW + 50 * MIN);
  assert.equal(d.send, 'up');
  // un raté isolé de GitHub Pages s'efface tout seul
  d = decideAlert(d.state, { ...fresher, news: 'missing' }, NOW + 60 * MIN);
  d = decideAlert(d.state, fresher, NOW + 70 * MIN);
  assert.equal(d.send, null);
  assert.deepEqual(d.state, { down: null, missing: {} });
});

// Le script complet : un faux site et un faux Discord en local.
async function run({ files, state, status = 204, hook = true, now = NOW }) {
  const got = [];
  const server = createServer((req, res) => {
    if (req.method === 'POST') {
      let body = '';
      req.on('data', c => (body += c));
      req.on('end', () => { got.push(JSON.parse(body)); res.writeHead(status).end(); });
      return;
    }
    const key = req.url.match(/data\/(\w+)\.json/)?.[1];
    if (files[key]) res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ generatedAt: files[key] }));
    else res.writeHead(404).end();
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const dir = await mkdtemp(join(tmpdir(), 'dinexo-fresh-'));
  const statePath = join(dir, 'veille', 'etat.json');
  if (state) { await import('node:fs/promises').then(f => f.mkdir(join(dir, 'veille'))); await writeFile(statePath, JSON.stringify(state)); }
  const env = { ...process.env, DISCORD_WEBHOOK_URL: hook ? `${base}/api/webhooks/1/abc` : '' };
  const script = fileURLToPath(new URL('../scripts/check-fresh.mjs', import.meta.url));
  const log = await new Promise((resolve, reject) => execFile(process.execPath, [script, '--site', `${base}/dinexo`, '--state', statePath, '--now', String(now)], { env }, (err, out) => (err ? reject(err) : resolve(out))));
  server.close();
  const saved = await readFile(statePath, 'utf8').then(JSON.parse).catch(() => null);
  return { got, log, saved };
}

test('script : panne envoyée une fois sur Discord, puis retour', async () => {
  const late = { setups: ago(150), marche: ago(30), outils: ago(30), news: ago(5) };
  const first = await run({ files: late });
  assert.equal(first.got.length, 1);
  assert.equal(first.got[0].username, 'Dinexo');
  assert.equal(first.got[0].embeds[0].title, '⚠️ Le site ne se met plus à jour');
  assert.match(first.log, /Alerte de panne envoyée/);
  assert.equal(first.saved.down, new Date(NOW).toISOString());

  const again = await run({ files: late, state: first.saved, now: NOW + 10 * MIN });
  assert.equal(again.got.length, 0);

  const back = await run({ files: { setups: ago(-20), marche: ago(-20), outils: ago(-20), news: ago(-25) }, state: again.saved, now: NOW + 30 * MIN });
  assert.equal(back.got.length, 1);
  assert.equal(back.got[0].embeds[0].title, '✅ Le site est de nouveau à jour');
  assert.equal(back.saved.down, null);
});

test('script : Discord refuse, rien de retenu pour réessayer', async () => {
  const { got, log, saved } = await run({ files: { setups: ago(150), marche: ago(30), outils: ago(30), news: ago(5) }, status: 404 });
  assert.equal(got.length, 1);
  assert.match(log, /::warning::Discord a refusé le message \(404\)/);
  assert.equal(saved, null);
});

test('script : sans lien Discord, rien envoyé ni retenu', async () => {
  const { got, log, saved } = await run({ files: { setups: ago(150), marche: ago(30), outils: ago(30), news: ago(5) }, hook: false });
  assert.equal(got.length, 0);
  assert.match(log, /Pas de DISCORD_WEBHOOK_URL/);
  assert.equal(saved, null);
});

test('bandeau : données des outils en retard, accord au féminin pluriel', () => {
  assert.equal(bannerText({ setups: ago(30), marche: ago(30), outils: ago(150), news: ago(5) }, NOW),
    "Le site a du retard : les données des outils n'ont pas été mises à jour depuis 2 h 30. Les chiffres affichés peuvent être dépassés.");
});

test('source par source : une source muette garde son ancienne date, et l\'avertissement le dit', () => {
  const iso = new Date(NOW).toISOString();
  const asOf = stampSources({ a: [1], b: null, c: [], d: { x: 1 }, e: 0 }, { b: ago(200), c: ago(30) }, iso);
  assert.deepEqual(asOf, { a: iso, b: ago(200), c: ago(30), d: iso, e: iso });
  const file = { generatedAt: iso, asOf };
  assert.equal(sourceTime(file, 'b'), ago(200));
  assert.equal(sourceTime({ generatedAt: iso }, 'b'), iso); // ancien fichier sans dates par source
  assert.equal(sourceLate(file, 'a', 'OKX', NOW), '');
  assert.equal(sourceLate(file, 'c', 'OKX', NOW), '');
  assert.equal(sourceLate(file, 'b', 'OKX', NOW), 'Pas mis à jour depuis 3 h 20 : OKX ne répond plus, ces chiffres peuvent être dépassés.');
  assert.match(sourceLate(file, 'zz', undefined, NOW), /^Date de mise à jour inconnue : la source ne répond plus/);
});
