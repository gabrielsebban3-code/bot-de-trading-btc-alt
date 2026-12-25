// Page privée « Analyse » : rendu du Markdown et des statuts, sans DOM (testé dans tests/analyse.test.mjs).
// Script classique (pas un module) : la page doit s'ouvrir d'un double-clic, et le navigateur refuse les modules en file://.
(function (racine) {
// Le texte vient de pages web : TOUT est échappé avant la mise en forme, donc aucun HTML des fichiers ne s'exécute,
// et seuls les liens http(s) deviennent cliquables.

const echapper = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

const sansAccents = s => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

// Lien sûr : seulement http:// ou https://. Reçoit une adresse déjà échappée.
const lienSur = url => /^https?:\/\//i.test(url);
const lien = (url, texte) => `<a href="${url}" target="_blank" rel="noopener noreferrer nofollow">${texte}</a>`;

// Mise en forme d'une ligne : `code`, **gras**, *italique*, [texte](https://…), adresses nues.
function enLigne(brut) {
  const gardes = [];
  const garder = html => `\u0000${gardes.push(html) - 1}\u0000`;
  let s = echapper(brut).replace(/\u0000/g, '');
  s = s.replace(/`([^`]+)`/g, (_, c) => garder(`<code>${c}</code>`));
  s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (m, t, u) => (lienSur(u) ? garder(lien(u, t)) : t));
  s = s.replace(/(^|[\s(])(https?:\/\/[^\s<)]+[^\s<).,;:!?])/g, (_, a, u) => a + garder(lien(u, u)));
  s = s.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/__(.+?)__/g, '<strong>$1</strong>');
  s = s.replace(/(^|[^*\w])\*(?!\s)([^*]+?)\*(?!\w)/g, '$1<em>$2</em>').replace(/(^|[^_\w])_(?!\s)([^_]+?)_(?!\w)/g, '$1<em>$2</em>');
  return s.replace(/\u0000(\d+)\u0000/g, (_, i) => gardes[i]);
}

const cellules = ligne => {
  let l = ligne.trim();
  if (l.startsWith('|')) l = l.slice(1);
  if (l.endsWith('|') && !l.endsWith('\\|')) l = l.slice(0, -1);
  return l.split(/(?<!\\)\|/).map(c => c.trim().replace(/\\\|/g, '|'));
};
const estSeparateur = l => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(l);

// Markdown → HTML : titres, paragraphes, listes (puces et numérotées, avec retrait), citations, blocs de code,
// séparateurs, tableaux. Les titres de niveau 1 descendent au niveau 2 (la page a déjà son h1).
function markdown(texte) {
  if (!texte) return '';
  const lignes = String(texte).replace(/^\uFEFF/, '').split(/\r?\n/);
  const out = [];
  let i = 0;
  while (i < lignes.length) {
    const l = lignes[i];
    if (!l.trim()) { i++; continue; }
    if (/^\s*```/.test(l)) {
      const code = [];
      i++;
      while (i < lignes.length && !/^\s*```/.test(lignes[i])) code.push(lignes[i++]);
      i++;
      out.push(`<pre><code>${echapper(code.join('\n'))}</code></pre>`);
      continue;
    }
    const t = l.match(/^\s*(#{1,6})\s+(.*?)\s*#*\s*$/);
    if (t) {
      const n = Math.min(6, t[1].length + 1);
      out.push(`<h${n}>${enLigne(t[2])}</h${n}>`);
      i++;
      continue;
    }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(l)) { out.push('<hr>'); i++; continue; }
    if (l.includes('|') && i + 1 < lignes.length && estSeparateur(lignes[i + 1])) {
      const tete = cellules(l);
      i += 2;
      const corps = [];
      while (i < lignes.length && lignes[i].includes('|') && lignes[i].trim()) corps.push(cellules(lignes[i++]));
      out.push(`<div class="wrap"><table><thead><tr>${tete.map(c => `<th>${enLigne(c)}</th>`).join('')}</tr></thead><tbody>${
        corps.map(r => `<tr>${tete.map((_, k) => `<td>${enLigne(r[k] ?? '')}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`);
      continue;
    }
    if (/^\s*>/.test(l)) {
      const q = [];
      while (i < lignes.length && /^\s*>/.test(lignes[i])) q.push(lignes[i++].replace(/^\s*>\s?/, ''));
      out.push(`<blockquote>${markdown(q.join('\n'))}</blockquote>`);
      continue;
    }
    if (/^\s*([-*+]|\d+[.)])\s+/.test(l)) {
      const bloc = [];
      while (i < lignes.length && lignes[i].trim() && (/^\s*([-*+]|\d+[.)])\s+/.test(lignes[i]) || /^\s{2,}\S/.test(lignes[i]))) bloc.push(lignes[i++]);
      out.push(liste(bloc));
      continue;
    }
    const p = [];
    while (i < lignes.length && lignes[i].trim() && !/^\s*(#{1,6}\s|```|>|([-*+]|\d+[.)])\s+)/.test(lignes[i])
      && !(lignes[i].includes('|') && i + 1 < lignes.length && estSeparateur(lignes[i + 1]))) p.push(lignes[i++].trim());
    out.push(`<p>${p.map(enLigne).join('<br>')}</p>`);
  }
  return out.join('\n');
}

// Liste avec sous-listes (retrait de 2 espaces ou plus).
function liste(bloc) {
  const retrait = l => l.match(/^\s*/)[0].length;
  const base = retrait(bloc[0]);
  const ordonnee = /^\s*\d+[.)]/.test(bloc[0]);
  const items = [];
  for (const l of bloc) {
    const m = l.match(/^(\s*)([-*+]|\d+[.)])\s+(.*)$/);
    if (m && retrait(l) <= base) items.push({ texte: m[3], sous: [] });
    else if (items.length) items[items.length - 1].sous.push(l);
  }
  const tag = ordonnee ? 'ol' : 'ul';
  return `<${tag}>${items.map(it => {
    const sousListe = it.sous.filter(s => /^\s*([-*+]|\d+[.)])\s+/.test(s));
    const suite = it.sous.filter(s => !/^\s*([-*+]|\d+[.)])\s+/.test(s)).map(s => s.trim());
    const texte = [it.texte, ...suite].map(enLigne).join('<br>');
    return `<li>${texte}${sousListe.length ? liste(it.sous.filter(s => s.trim())) : ''}</li>`;
  }).join('')}</${tag}>`;
}

// Couleur d'un statut de sources.csv : vérifié/recoupé vert, non vérifié/proxy/ancien orange, inaccessible/non calculé rouge.
function classeStatut(statut) {
  const s = sansAccents(statut);
  if (!s) return '';
  if (s.startsWith('non verifie') || s.startsWith('proxy') || s.startsWith('ancien')) return 'mid';
  if (s.startsWith('inaccessible') || s.startsWith('non calcule')) return 'down';
  if (s.startsWith('verifie') || s.startsWith('recoupe')) return 'up';
  return '';
}

// Tri des tableaux : nombres à la française (« 4,00-4,25 % » → 4), sinon ordre alphabétique français.
function valeurTri(v) {
  const m = String(v ?? '').replace(/\s/g, '').match(/^[+\-−]?\d+(?:[.,]\d+)?/);
  return m ? Number(m[0].replace('−', '-').replace(',', '.')) : null;
}
function comparer(a, b) {
  const date = /^\d{4}-\d{2}-\d{2}/;
  if (date.test(a) && date.test(b)) return String(a).localeCompare(String(b));
  const x = valeurTri(a), y = valeurTri(b);
  if (x != null && y != null) return x - y;
  if (x != null) return -1;
  if (y != null) return 1;
  return String(a ?? '').localeCompare(String(b ?? ''), 'fr', { sensitivity: 'base', numeric: true });
}

// Une section d'un Markdown, d'après un mot de son titre (« résumé ») : du titre jusqu'au titre suivant de même niveau ou plus haut.
function section(texte, mot) {
  const lignes = String(texte ?? '').split(/\r?\n/);
  const m = sansAccents(mot);
  const debut = lignes.findIndex(l => /^\s*#{1,6}\s/.test(l) && sansAccents(l.replace(/^\s*#+\s*/, '')).replace(/^[(\d.)\s]+/, '').includes(m));
  if (debut < 0) return null;
  const niveau = lignes[debut].match(/^\s*(#+)/)[1].length;
  let fin = lignes.length;
  for (let i = debut + 1; i < lignes.length; i++) {
    const t = lignes[i].match(/^\s*(#+)\s/);
    if (t && t[1].length <= niveau) { fin = i; break; }
  }
  return lignes.slice(debut + 1, fin).join('\n').trim() || null;
}

// Colonnes du petit rapport dans actions.csv (les autres restent dans le tableau complet).
const COLONNES_COURTES = ['ticker', 'societe', 'secteur', 'taille de position', 'conviction', 'catalyseur', 'invalidation', 'trade republic'];
function colonnesCourtes(colonnes) {
  const n = colonnes.map(sansAccents);
  const k = COLONNES_COURTES.map(c => n.findIndex(x => x.startsWith(c))).filter(i => i >= 0);
  return k.length >= 2 ? k : colonnes.map((_, i) => i);
}

racine.AnalyseLib = { echapper, sansAccents, lien, enLigne, markdown, classeStatut, valeurTri, comparer, section, colonnesCourtes };
})(typeof window !== 'undefined' ? window : globalThis);
