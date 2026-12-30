// Page privée « Mon analyse d'actions » (#bourse) : résultats du système mon-analyse lancé sur le PC de l'admin.
// Visible seulement par un compte admin : les données sont dans Supabase (table stock_imports, RLS admin),
// jamais dans le dépôt ni dans les fichiers du site. Sans compte admin, la page ne montre rien.
import { esc } from './format.js';
import { adminDb, accountState } from './account.js';
import { MAX_FILE, buildImport, details, kept, noteOf, pick, readTable, summary } from './bourse-lib.js';
import { skeleton } from './skeleton.js';
import { pulse } from './motion.js';

const $ = id => document.getElementById(id);
const state = { ask: false, list: null, id: null, data: null, voie: '', pending: null, msg: '', busy: false, error: '' };
let started = false;

const day = s => (s ? new Date(`${String(s).slice(0, 10)}T12:00:00Z`).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }) : '—');
const iso = t => new Date(t - new Date(t).getTimezoneOffset() * 60000).toISOString().slice(0, 10);
const noteTag = n => (n == null ? '<span class="tag">sans note</span>' : `<span class="tag ${n >= 80 ? 'up' : n >= 60 ? 'mid' : 'down'} strong">${n}/100</span>`);

export function renderBourse() {
  const el = $('bourse');
  if (!el) return;
  if (!started) {
    started = true;
    el.addEventListener('click', onClick);
    el.addEventListener('change', onChange);
    window.addEventListener('dinexo:compte', () => { if ($('page-bourse').classList.contains('on')) renderBourse(); });
  }
  const acc = accountState();
  if (!acc.ready) { el.innerHTML = skeleton('Vérification de ton compte…', 'cards'); return; }
  if (!adminDb()) {
    state.list = null; state.data = null;
    el.innerHTML = `<div class="box"><p class="txt bs-lock">Cette page est privée.${acc.user ? '' : ' <a href="#compte/connexion">Connecte-toi</a> avec le compte qui y a accès.'}</p></div>`;
    return;
  }
  if (state.list === null && !state.error) { el.innerHTML = skeleton('Lecture de tes analyses…', 'cards'); load(); return; }
  draw();
}

async function load(id) {
  const db = adminDb();
  if (!db) return renderBourse();
  const { data, error } = await db.from('stock_imports').select('id, analysis_date, files, created_at').order('analysis_date', { ascending: false }).order('id', { ascending: false }).limit(30);
  if (error) { state.error = 'Tes analyses n\'ont pas pu être lues. As-tu lancé le fichier supabase/analyse-actions.sql dans Supabase ?'; state.list = []; draw(); return; }
  state.list = data;
  state.error = '';
  await open(id ?? data[0]?.id ?? null);
}

async function open(id) {
  state.id = id; state.data = null; state.voie = ''; state.ask = false;
  if (id == null) { draw(); return; }
  draw();
  const { data, error } = await adminDb().from('stock_imports').select('payload').eq('id', id).single();
  if (state.id !== id) return;
  if (error) { state.error = 'Cette analyse n\'a pas pu être lue.'; draw(); return; }
  state.data = data.payload;
  draw();
}

function draw() {
  const el = $('bourse');
  const s = state.data ? summary(state.data) : null;
  const cur = state.list?.find(i => i.id === state.id);
  el.innerHTML = `${importBox()}
    ${state.error ? `<div class="box"><p class="txt note">${esc(state.error)}</p></div>` : ''}
    ${state.list?.length ? `<div class="bs-pick"><label for="bs-when">Analyse du</label><select id="bs-when">${state.list.map(i => `<option value="${i.id}"${i.id === state.id ? ' selected' : ''}>${esc(day(i.analysis_date))}</option>`).join('')}</select>
      ${cur ? (state.ask ? `<span class="bs-ask">Effacer l'analyse du ${esc(day(cur.analysis_date))} pour de bon ?</span><button type="button" class="btn" data-bs="keep">Garder</button><button type="button" class="btn danger" data-bs="delete-yes">Oui, effacer</button>`
    : '<button type="button" class="btn danger" data-bs="delete">Effacer cette analyse</button>') : ''}</div>` : ''}
    ${state.id != null && !s && !state.error ? skeleton('Lecture de l\'analyse…', 'cards') : ''}
    ${s ? view(s) : ''}
    ${state.list && !state.list.length && !state.pending ? '<div class="box"><p class="txt">Aucune analyse pour le moment. Après une analyse sur ton PC, clique « Importer mes résultats » et choisis <b>actions.csv</b> et <b>choix_secteurs.csv</b> dans le dossier <b>analyse</b>.</p></div>' : ''}`;
}

function importBox() {
  const p = state.pending;
  if (!p) {
    return `<div class="box bs-import"><div class="links"><button type="button" class="btn primary bs-file" data-bs="pick">Importer mes résultats</button><input type="file" id="bs-files" accept=".csv,text/csv" multiple hidden></div>
      <p class="txt muted">Choisis <b>actions.csv</b> et <b>choix_secteurs.csv</b> dans <b>mon-analyse/analyse</b> (les deux d'un coup avec Ctrl). Ils sont rangés dans ton compte, pas sur le site.</p>
      ${state.msg ? `<p class="txt" role="status">${esc(state.msg)}</p>` : ''}</div>`;
  }
  const d = p.result.data;
  const found = [d.actions && `${d.actions.rows.length} action${d.actions.rows.length > 1 ? 's' : ''}`, d.secteurs && `${d.secteurs.rows.length} secteur${d.secteurs.rows.length > 1 ? 's' : ''}`].filter(Boolean).join(' et ');
  return `<div class="box bs-import"><h2>Vérifie avant d'enregistrer</h2>
    <p class="txt">${found ? `Trouvé : <b>${found}</b>.` : 'Rien d\'utilisable dans ces fichiers.'}</p>
    ${p.result.errors.length ? `<ul class="txt bs-warn">${p.result.errors.map(e => `<li>${esc(e)}</li>`).join('')}</ul>` : ''}
    <form class="login" id="bs-save"><label for="bs-date">Date de l'analyse</label>
      <span class="field"><input id="bs-date" type="date" required value="${esc(p.date)}"><button class="btn primary"${found && !state.busy ? '' : ' disabled'}>${state.busy ? 'Enregistrement…' : 'Enregistrer'}</button></span></form>
    <div class="links"><button type="button" class="btn" data-bs="cancel">Annuler</button></div></div>`;
}

function view(s) {
  const list = state.voie ? s.actions.filter(r => pick(r, 'voie') === state.voie) : s.actions;
  const chips = s.voies.length > 1 ? `<div class="chips bs-chips" role="group" aria-label="Filtrer les actions">${['', ...s.voies].map(v => `<button type="button" class="chip" data-voie="${esc(v)}" aria-pressed="${state.voie === v}">${v ? esc(v[0].toUpperCase() + v.slice(1)) : 'Toutes'}</button>`).join('')}</div>` : '';
  return `<div class="bs-sum">
      <div class="box"><p class="txt"><span class="muted">Actions dans la liste</span><b class="bs-big">${s.actions.length}</b></p></div>
      <div class="box"><p class="txt"><span class="muted">Secteur${s.retenus.length > 1 ? 's' : ''} retenu${s.retenus.length > 1 ? 's' : ''}</span><b class="bs-big">${!state.data.secteurs ? '<span class="muted">fichier des secteurs non importé</span>' : s.retenus.length ? s.retenus.map(esc).join(', ') : 'aucun'}</b></p></div>
    </div>
    ${s.actions.length ? `<div class="box"><h2>Actions <span class="muted">de la meilleure note à la plus faible</span></h2>${chips}
      <div class="bs-list">${list.map(actionRow).join('')}</div></div>` : ''}
    ${s.secteurs.length ? `<div class="box"><h2>Secteurs étudiés <span class="muted">${s.secteurs.length}</span></h2>
      <div class="bs-list">${s.secteurs.map(sectorRow).join('')}</div></div>` : ''}
    <p class="txt muted bs-foot">Résultats de ton système d'analyse, rangés dans ton compte. Ce n'est pas un conseil : vérifie toujours avant d'acheter.</p>`;
}

function dl(row) {
  return `<dl class="bs-dl">${details(row).map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>`;
}
function actionRow(r) {
  const conv = pick(r, 'conviction');
  return `<details class="bs-item"><summary><span class="bs-t"><b class="mono">${esc(pick(r, 'ticker'))}</b> ${esc(pick(r, 'société', 'societe'))}</span>
    <span class="bs-d muted">${esc(pick(r, 'secteur'))}</span>${noteTag(noteOf(r))}${conv ? `<span class="tag">conviction ${esc(conv)}</span>` : ''}</summary>${dl(r)}</details>`;
}
function sectorRow(r) {
  const ok = kept(r);
  return `<details class="bs-item"><summary><span class="bs-t">${esc(pick(r, 'secteur'))}</span><span class="bs-d"></span><span class="tag ${ok ? 'up' : 'down'}">${esc(pick(r, 'statut') || '—')}</span></summary>
    ${dl(Object.fromEntries(Object.entries(r).filter(([k]) => !['secteur', 'statut'].includes(k.toLowerCase()))))}</details>`;
}

async function onChange(e) {
  if (e.target.id === 'bs-when') { open(Number(e.target.value)); return; }
  if (e.target.id !== 'bs-files') return;
  const files = [...e.target.files].slice(0, 4);
  if (!files.length) return;
  const tables = await Promise.all(files.map(async f => (f.size > MAX_FILE ? { error: `${f.name} est trop gros (plus de 2 Mo).` } : readTable(await f.text(), f.name))));
  const date = iso(Math.max(...files.map(f => f.lastModified || Date.now())));
  state.pending = { files: files.map(f => f.name.slice(0, 80)), tables, date, result: buildImport(tables, date) };
  state.msg = '';
  draw();
}

async function onClick(e) {
  const chip = e.target.closest('[data-voie]');
  if (chip) { state.voie = chip.dataset.voie; draw(); return; }
  const act = e.target.closest('[data-bs]')?.dataset.bs;
  if (act === 'pick') { $('bs-files').click(); return; }
  if (act === 'cancel') { state.pending = null; draw(); return; }
  if (act === 'delete' || act === 'keep') { state.ask = act === 'delete'; draw(); return; }
  if (act === 'delete-yes') {
    state.ask = false;
    const cur = state.list.find(i => i.id === state.id);
    if (!cur) return;
    const { error } = await adminDb().from('stock_imports').delete().eq('id', cur.id);
    state.msg = error ? 'L\'analyse n\'a pas pu être effacée.' : `Analyse du ${day(cur.analysis_date)} effacée.`;
    await load();
  }
}

document.addEventListener('submit', async e => {
  if (e.target.id !== 'bs-save' || !state.pending) return;
  e.preventDefault();
  const db = adminDb();
  if (!db || state.busy) return;
  const date = $('bs-date').value;
  const result = buildImport(state.pending.tables, date);
  if (!result.ok) { state.pending.result = result; draw(); return; }
  state.busy = true; draw();
  const { data, error } = await db.from('stock_imports').insert({ analysis_date: date, files: state.pending.files, payload: result.data }).select('id').single();
  state.busy = false;
  if (error) { state.pending.result = { ...result, errors: [...result.errors, 'L\'enregistrement a échoué. Réessaie dans un instant ; tes fichiers ne sont pas perdus.'] }; draw(); return; }
  state.pending = null;
  state.msg = `Analyse du ${day(date)} enregistrée.`;
  await load(data.id);
  pulse(document.querySelector('.bs-file'));
});
