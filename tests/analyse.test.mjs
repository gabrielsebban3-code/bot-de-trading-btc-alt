// Page privée « Analyse » : lecture des fichiers de l'outil d'analyse et rendu sûr du Markdown.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { lireStatut, lireVerdict, lireCsv, construire } from '../scripts/publier-analyse.mjs';
import '../js/analyse-lib.js';

const { markdown, enLigne, classeStatut, comparer } = globalThis.AnalyseLib;

test('statut et verdict', () => {
  assert.equal(lireStatut('\uFEFFSTATUT: en cours\n## suite'), 'en cours');
  assert.equal(lireStatut('pas de statut'), null);
  assert.equal(lireVerdict('# V\n\n## Verdict : BLOQUANT\n').niveau, 'bloquant');
  assert.equal(lireVerdict('## Verdict : À CORRIGER').niveau, 'corriger');
  assert.equal(lireVerdict('## Verdict : OK').niveau, 'ok');
  assert.equal(lireVerdict('rien').niveau, 'inconnu');
});

test('CSV point-virgule, BOM et cases en trop', () => {
  const c = lireCsv('\uFEFFdonnée;valeur;statut\r\nFed;4 %;vérifié\r\n\r\nBCE;2,75 %;non vérifié;extra\n');
  assert.deepEqual(c.colonnes, ['donnée', 'valeur', 'statut']);
  assert.deepEqual(c.lignes, [['Fed', '4 %', 'vérifié'], ['BCE', '2,75 %', 'non vérifié ; extra']]);
});

test('dossier : fichiers absents sans erreur, archives ignorées, frise', async () => {
  const d = await mkdtemp(join(tmpdir(), 'analyse-'));
  try {
    await writeFile(join(d, 'etat.md'), 'STATUT: en cours\n');
    await writeFile(join(d, 'themes.md'), '# Thèmes\n');
    await writeFile(join(d, 'verification-themes.md'), '## Verdict : BLOQUANT\n');
    await mkdir(join(d, 'archive-1'));
    await writeFile(join(d, 'archive-1', 'secteurs.md'), 'ancien');
    const r = await construire(d, new Date('2026-12-25T00:00:00Z'));
    assert.equal(r.generatedAt, '2026-12-25T00:00:00.000Z');
    assert.equal(r.statut, 'en cours');
    assert.equal(r.secteurs, null);
    assert.equal(r.sources, null);
    assert.equal(r.actions, null);
    assert.deepEqual(r.frise.map(e => e.etat), ['ok', 'bloquant', 'pas-fait', 'pas-fait', 'pas-fait', 'pas-fait']);
  } finally { await rm(d, { recursive: true, force: true }); }
});

test('Markdown : aucun HTML des fichiers ne passe', () => {
  const html = markdown('<script>alert(1)</script>\n\n<img src=x onerror=alert(1)>\n\n[clic](javascript:alert(1))\n\n[ok](https://a.b/c?d=1&e=2)');
  assert.ok(!html.includes('<script'));
  assert.ok(!html.includes('<img'));
  assert.ok(!html.includes('javascript:'));
  assert.ok(html.includes('href="https://a.b/c?d=1&amp;e=2"'));
  assert.ok(!enLigne('[x](https://a.b/" onmouseover="alert(1))').includes('" onmouseover'));
});

test('Markdown : titres, listes, tableaux, gras', () => {
  const html = markdown('# Titre\n\n- un **gras**\n- deux\n\n| A | B |\n|---|---|\n| 1 | [lien](https://x.y) |\n');
  assert.ok(html.includes('<h2>Titre</h2>'));
  assert.ok(html.includes('<ul><li>un <strong>gras</strong></li><li>deux</li></ul>'));
  assert.ok(html.includes('<th>A</th><th>B</th>'));
  assert.ok(html.includes('<td><a href="https://x.y"'));
});

test('couleurs des statuts et tri', () => {
  assert.equal(classeStatut('vérifié'), 'up');
  assert.equal(classeStatut('recoupé'), 'up');
  assert.equal(classeStatut('non vérifié'), 'mid');
  assert.equal(classeStatut('proxy'), 'mid');
  assert.equal(classeStatut('inaccessible'), 'down');
  assert.equal(classeStatut('non calculé'), 'down');
  assert.ok(comparer('2,75 %', '10 %') < 0);
  assert.ok(comparer('2026-12-09', '2026-12-17') < 0);
});

test('appli : messages de lancement.md et ligne EN ATTENTE', async () => {
  const { messagesLancement, lireAttente } = await import('../scripts/analyse-app.mjs');
  const m = messagesLancement('# LANCEMENT\n\n## Nouvelle analyse (message à coller)\nFais A.\nPuis B.\n\n## Reprise après un arrêt (limite)\nReprends.\n\n## Après chaque analyse\nX');
  assert.equal(m.nouvelle, 'Fais A.\nPuis B.');
  assert.equal(m.reprise, 'Reprends.');
  assert.equal(lireAttente('Voilà.\n\n**EN ATTENTE : valide les thèmes.**'), 'valide les thèmes.');
  assert.equal(lireAttente('Rien à signaler.'), null);
});

test('petit rapport : section résumé et colonnes courtes', () => {
  const { section, colonnesCourtes } = globalThis.AnalyseLib;
  assert.equal(section('# R\n## 1. Résumé\n- a\n### détail\n- b\n## 2. Contrôle\n- c', 'résumé'), '- a\n### détail\n- b');
  assert.equal(section('# R\n## Autre', 'résumé'), null);
  assert.deepEqual(colonnesCourtes(['ticker', 'société', 'capitalisation', 'conviction']), [0, 1, 3]);
});
