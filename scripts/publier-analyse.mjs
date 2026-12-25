// Page privée « Analyse » (analyse.html) : rassemble les fichiers de l'outil d'analyse de marché dans data/analyse.json.
// Lancé À LA MAIN sur le PC de Gabriel, jamais par GitHub Actions. Ne fait que LIRE le dossier d'analyse.
// Usage : node scripts/publier-analyse.mjs ["chemin du dossier analyse"] [--out data]
// Écrit aussi data/analyse.js (mêmes données) pour que analyse.html s'ouvre d'un double-clic, sans serveur.
// data/ est ignoré par git : ces fichiers restent sur le PC et ne sont jamais publiés.
import { readFile, readdir, stat, mkdir, writeFile } from 'node:fs/promises';
import { join, basename, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const DOSSIER_PAR_DEFAUT = 'C:\\Users\\utilisateur\\Documents\\Nouveau dossier\\mon-analyse\\analyse';

// Majuscules sans accents, pour comparer « À CORRIGER », « a corriger », « Vérifié »…
export const normaliser = s => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toUpperCase();

const sansBom = s => s.replace(/^\uFEFF/, '');

// Première ligne « STATUT: ... » de etat.md.
export function lireStatut(texte) {
  if (texte == null) return null;
  const ligne = sansBom(texte).split(/\r?\n/)[0] || '';
  const m = ligne.match(/^\s*STATUT\s*:\s*(.+?)\s*$/i);
  return m ? m[1] : null;
}

// Ligne « ## Verdict : ... » d'un fichier verification-*.md → { texte, niveau } (ok, corriger, bloquant, inconnu).
export function lireVerdict(texte) {
  if (texte == null) return null;
  const m = sansBom(texte).match(/^\s*##\s*Verdict\s*:\s*(.+?)\s*$/im);
  if (!m) return { texte: '', niveau: 'inconnu' };
  const n = normaliser(m[1]);
  const niveau = n.startsWith('BLOQUANT') ? 'bloquant' : n.startsWith('A CORRIGER') ? 'corriger' : n.startsWith('OK') ? 'ok' : 'inconnu';
  return { texte: m[1], niveau };
}

// CSV séparé par des points-virgules, en-tête sur la 1re ligne. Une valeur ne doit pas contenir de « ; » ;
// si une ligne a quand même trop de cases, le surplus est recollé dans la dernière colonne.
export function lireCsv(texte) {
  if (texte == null) return null;
  const lignes = sansBom(texte).split(/\r?\n/).filter(l => l.trim() !== '');
  if (!lignes.length) return { colonnes: [], lignes: [] };
  const colonnes = lignes[0].split(';').map(c => c.trim());
  const n = colonnes.length;
  return {
    colonnes,
    lignes: lignes.slice(1).map(l => {
      const c = l.split(';').map(v => v.trim());
      if (c.length > n) c.splice(n - 1, c.length - n + 1, c.slice(n - 1).join(' ; '));
      while (c.length < n) c.push('');
      return c;
    }),
  };
}

const ETAPES_VERIF = ['themes', 'secteurs', 'actions'];

// Frise d'avancement : PASSE A, vérif, PASSE B, vérif, actions, vérif.
// Une passe est faite quand son fichier existe ; une vérif prend la couleur de son verdict ; gris = pas fait.
export function frise({ fichiers, verifications, actions }) {
  const faite = present => (present ? 'ok' : 'pas-fait');
  const verif = e => verifications[e]?.niveau ?? 'pas-fait';
  return [
    { label: 'PASSE A', detail: 'Thèmes', etat: faite(fichiers.themes != null) },
    { label: 'Vérif', detail: 'Thèmes', etat: verif('themes'), verdict: verifications.themes?.texte },
    { label: 'PASSE B', detail: 'Secteurs', etat: faite(fichiers.secteurs != null) },
    { label: 'Vérif', detail: 'Secteurs', etat: verif('secteurs'), verdict: verifications.secteurs?.texte },
    { label: 'Actions', detail: 'Rapport', etat: faite(actions != null || fichiers.rapport != null) },
    { label: 'Vérif', detail: 'Actions', etat: verif('actions'), verdict: verifications.actions?.texte },
  ];
}

// Lit un fichier texte du dossier ; absent → null, sans erreur.
async function lire(dossier, nom) {
  try { return sansBom(await readFile(join(dossier, nom), 'utf8')); } catch (e) {
    if (e.code === 'ENOENT') return null;
    throw e;
  }
}

export async function construire(dossier, maintenant = new Date()) {
  let noms;
  try { noms = await readdir(dossier, { withFileTypes: true }); } catch (e) {
    if (e.code === 'ENOENT') throw new Error(`Dossier introuvable : ${dossier}`);
    throw e;
  }
  // Seulement les fichiers du dossier lui-même : les dossiers archive-… sont ignorés.
  const presents = noms.filter(d => d.isFile()).map(d => d.name);

  const etat = await lire(dossier, 'etat.md');
  const fichiers = {};
  for (const f of ['themes', 'secteurs', 'rapport', 'problemes']) fichiers[f] = await lire(dossier, `${f}.md`);

  const verifications = {};
  for (const nom of presents.filter(n => /^verification-.+\.md$/i.test(n)).sort()) {
    const etape = nom.replace(/^verification-/i, '').replace(/\.md$/i, '').toLowerCase();
    verifications[etape] = lireVerdict(await lire(dossier, nom));
  }

  const sources = lireCsv(await lire(dossier, 'sources.csv'));
  const actions = lireCsv(await lire(dossier, 'actions.csv'));

  // Date de l'analyse : dernière modification d'un des fichiers lus.
  let derniere = null;
  for (const nom of presents) {
    const t = (await stat(join(dossier, nom))).mtime;
    if (!derniere || t > derniere) derniere = t;
  }

  return {
    generatedAt: maintenant.toISOString(),
    analyseDu: derniere ? derniere.toISOString() : null,
    dossier: basename(dossier),
    statut: lireStatut(etat),
    frise: frise({ fichiers, verifications, actions }),
    verifications,
    autresVerifications: Object.keys(verifications).filter(e => !ETAPES_VERIF.includes(e)),
    etat,
    ...fichiers,
    sources,
    actions,
  };
}

function args(argv) {
  const o = { dossier: DOSSIER_PAR_DEFAUT, out: 'data' };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--out') o.out = argv[++i];
    else o.dossier = argv[i];
  }
  return o;
}

const lancéDirectement = process.argv[1] && resolve(fileURLToPath(import.meta.url)).toLowerCase() === resolve(process.argv[1]).toLowerCase();
if (lancéDirectement) {
  const { dossier, out } = args(process.argv.slice(2));
  try {
    const data = await construire(dossier);
    await mkdir(out, { recursive: true });
    const json = JSON.stringify(data, null, 1);
    await writeFile(join(out, 'analyse.json'), json + '\n');
    // Même contenu, lisible par la page ouverte d'un double-clic (file://, où fetch est refusé).
    const js = JSON.stringify(data).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
    await writeFile(join(out, 'analyse.js'), `window.ANALYSE = ${js};\n`);
    const n = Object.entries(data.verifications).map(([e, v]) => `${e} ${v.texte || '?'}`).join(', ') || 'aucune';
    console.log(`Analyse publiée dans ${join(out, 'analyse.json')}`);
    console.log(`Statut : ${data.statut ?? 'inconnu'} · vérifications : ${n} · sources : ${data.sources?.lignes.length ?? 0} · actions : ${data.actions?.lignes.length ?? 0}`);
    console.log('Pour voir la page : ouvre analyse.html (double-clic).');
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
}
