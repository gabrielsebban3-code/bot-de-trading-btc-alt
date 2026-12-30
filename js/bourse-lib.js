// Page privée « Mon analyse d'actions » (#bourse) : lecture des fichiers produits sur le PC par mon-analyse
// (analyse/actions.csv et analyse/choix_secteurs.csv). Fonctions pures, testées dans tests/bourse.test.mjs.
// Rien de ces fichiers n'est mis dans le dépôt : ils sont lus dans le navigateur puis rangés dans Supabase,
// dans une table que seul le compte admin peut lire (supabase/analyse-actions.sql).

export const MAX_ROWS = 500; // lignes gardées par fichier
export const MAX_CELL = 2000; // caractères gardés par case
export const MAX_FILE = 2_000_000; // octets lus par fichier

// CSV à point-virgule (Excel français) ou à virgule, guillemets doublés, fin de ligne Windows, BOM éventuel.
export function parseCsv(text) {
  const src = String(text ?? '').replace(/^\uFEFF/, '');
  const first = src.split(/\r?\n/, 1)[0] || '';
  const sep = (first.match(/;/g) || []).length >= (first.match(/,/g) || []).length ? ';' : ',';
  const rows = [];
  let row = [], cell = '', quoted = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') quoted = false; else cell += c;
    } else if (c === '"' && cell === '') quoted = true;
    else if (c === sep) { row.push(cell); cell = ''; } else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows.filter(r => r.some(v => v.trim() !== ''));
}

const norm = s => String(s ?? '').trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const clip = s => String(s ?? '').trim().slice(0, MAX_CELL);

// Quel fichier est-ce ? Reconnu par ses colonnes, pas par son nom (le format peut encore bouger).
export function kindOf(header) {
  const h = header.map(norm);
  if (h.includes('ticker') && h.some(c => c.startsWith('note'))) return 'actions';
  if (h.includes('secteur') && h.includes('statut')) return 'secteurs';
  return null;
}

// Un fichier lu : { kind, cols, rows } ou { error }.
export function readTable(text, name = 'fichier') {
  if (String(text ?? '').length > MAX_FILE) return { error: `${name} est trop gros (plus de 2 Mo).` };
  const all = parseCsv(text);
  if (all.length < 2) return { error: `${name} est vide ou illisible.` };
  const cols = all[0].map(clip).slice(0, 60);
  const kind = kindOf(cols);
  if (!kind) return { error: `${name} n'est pas reconnu : il faut actions.csv ou choix_secteurs.csv du dossier analyse.` };
  const rows = all.slice(1, MAX_ROWS + 1).map(r => Object.fromEntries(cols.map((c, i) => [c, clip(r[i])])));
  return { kind, cols, rows, cut: all.length - 1 > MAX_ROWS };
}

// Valeur d'une colonne, quel que soit l'accent ou la casse de son nom.
export function pick(row, ...names) {
  const want = names.map(norm);
  for (const [k, v] of Object.entries(row || {})) if (want.includes(norm(k))) return v;
  return '';
}
export function noteOf(row) {
  const n = Number(String(pick(row, 'note /100', 'note')).replace(',', '.'));
  return Number.isFinite(n) && String(pick(row, 'note /100', 'note')).trim() !== '' ? n : null;
}

// Plusieurs fichiers lus d'un coup → un import { v, date, actions, secteurs } prêt à ranger, et les messages.
export function buildImport(tables, date) {
  const out = { v: 1, date, actions: null, secteurs: null };
  const errors = [];
  for (const t of tables) {
    if (t.error) { errors.push(t.error); continue; }
    if (out[t.kind]) { errors.push(`Deux fichiers « ${t.kind} » : seul le premier est gardé.`); continue; }
    out[t.kind] = { cols: t.cols, rows: t.rows };
    if (t.cut) errors.push(`Seules les ${MAX_ROWS} premières lignes de ${t.kind} sont gardées.`);
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date || ''))) errors.push('La date de l\'analyse manque.');
  const ok = Boolean(out.actions || out.secteurs) && /^\d{4}-\d{2}-\d{2}$/.test(String(date || ''));
  return { ok, data: out, errors };
}

// Résumé d'un import pour l'écran : compte des actions, secteurs retenus, filtres proposés.
export function summary(data) {
  const actions = [...(data?.actions?.rows || [])].sort((a, b) => (noteOf(b) ?? -1) - (noteOf(a) ?? -1));
  const secteurs = [...(data?.secteurs?.rows || [])].sort((a, b) => kept(b) - kept(a));
  const voies = [...new Set(actions.map(r => pick(r, 'voie')).filter(Boolean))].slice(0, 4);
  return { actions, secteurs, retenus: secteurs.filter(kept).map(r => pick(r, 'secteur')), voies };
}
export const kept = r => /^retenu/i.test(norm(pick(r, 'statut')));

// Colonnes montrées en titre de chaque action ; les autres vont dans le détail, dans l'ordre du fichier.
export const HEAD = ['ticker', 'société', 'secteur', 'note /100', 'conviction', 'voie'];
export function details(row) {
  const head = HEAD.map(norm);
  return Object.entries(row).filter(([k, v]) => !head.includes(norm(k)) && v !== '');
}
