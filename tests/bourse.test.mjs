import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildImport, details, kindOf, noteOf, parseCsv, pick, readTable, summary } from '../js/bourse-lib.js';

// Données inventées : aucune vraie action ni vrai résultat d'analyse dans le dépôt (il est public).
const ACTIONS = '\uFEFFticker;société;secteur;note /100;conviction;voie;catalyseur + date\r\n'
  + 'AAAA;Société Alpha;Logiciels;72;moyenne;secteur;"Contrat ""important"" ; signé en 2027"\r\n'
  + 'BBBB;Société Bêta;Puces;88;faible;radar hors secteur;\r\n'
  + 'CCCC;Société Gamma;Puces;;moyenne;radar hors secteur;x\r\n';
const SECTEURS = 'secteur;statut;raison\nSecteur Un;REFUSÉ;filtre raté\nSecteur Deux;RETENU;note 55/100\n';

test('lecture CSV : point-virgule, BOM, guillemets, fin de ligne Windows', () => {
  const rows = parseCsv(ACTIONS);
  assert.equal(rows.length, 4);
  assert.equal(rows[0][0], 'ticker');
  assert.equal(rows[1][6], 'Contrat "important" ; signé en 2027');
  assert.deepEqual(parseCsv('a,b\n1,2\n'), [['a', 'b'], ['1', '2']]);
});

test('fichier reconnu par ses colonnes', () => {
  assert.equal(kindOf(['ticker', 'Note /100']), 'actions');
  assert.equal(kindOf(['Secteur', 'statut', 'raison']), 'secteurs');
  assert.equal(kindOf(['date', 'prix']), null);
  assert.match(readTable('date;prix\n1;2', 'x.csv').error, /pas reconnu/);
  assert.match(readTable('', 'vide.csv').error, /vide/);
});

test('import : actions triées par note, secteur retenu en premier', () => {
  const r = buildImport([readTable(ACTIONS, 'actions.csv'), readTable(SECTEURS, 'choix_secteurs.csv')], '2027-01-03');
  assert.equal(r.ok, true);
  assert.deepEqual(r.errors, []);
  const s = summary(r.data);
  assert.deepEqual(s.actions.map(a => pick(a, 'ticker')), ['BBBB', 'AAAA', 'CCCC']);
  assert.deepEqual(s.retenus, ['Secteur Deux']);
  assert.equal(pick(s.secteurs[0], 'secteur'), 'Secteur Deux');
  assert.deepEqual(s.voies, ['radar hors secteur', 'secteur']);
  assert.equal(noteOf(s.actions[2]), null);
  assert.deepEqual(details(s.actions[1]), [['catalyseur + date', 'Contrat "important" ; signé en 2027']]);
});

test('import refusé sans date ou sans fichier utile', () => {
  assert.equal(buildImport([readTable(ACTIONS, 'a.csv')], '').ok, false);
  assert.equal(buildImport([readTable('x;y\n1;2', 'b.csv')], '2027-01-03').ok, false);
  const twice = buildImport([readTable(ACTIONS, 'a.csv'), readTable(ACTIONS, 'b.csv')], '2027-01-03');
  assert.equal(twice.ok, true);
  assert.match(twice.errors[0], /Deux fichiers/);
});

test('cases et lignes limitées', () => {
  const long = `ticker;note\nAAAA;${'9'.repeat(5000)}\n`;
  assert.equal(readTable(long).rows[0].note.length, 2000);
  const many = `ticker;note\n${'A;1\n'.repeat(600)}`;
  const t = readTable(many);
  assert.equal(t.rows.length, 500);
  assert.equal(t.cut, true);
});
