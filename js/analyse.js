// Page privée « Analyse » (analyse.html) : affiche data/analyse.js, écrit par scripts/publier-analyse.mjs.
// Script classique : la page s'ouvre d'un double-clic (file://). Tout texte des fichiers passe par AnalyseLib (échappé).
(function () {
  'use strict';
  const L = window.AnalyseLib;
  const D = window.ANALYSE;
  const $ = id => document.getElementById(id);
  const h = L.echapper;

  const dateFr = iso => {
    if (!iso) return '';
    const d = new Date(iso);
    return Number.isNaN(d) ? '' : d.toLocaleString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  };

  if (!D) {
    $('meta').innerHTML = 'Pas encore de données. Lance <code>node scripts/publier-analyse.mjs</code> depuis le dossier du site, puis recharge la page.';
    return;
  }

  // En-tête : date de l'analyse, date de publication, statut.
  const statut = D.statut || 'inconnu';
  const nStatut = L.sansAccents(statut);
  const classe = nStatut.startsWith('termine') ? 'up' : nStatut.startsWith('echec') ? 'down' : 'mid';
  $('meta').innerHTML = `${D.analyseDu ? `Analyse du ${h(dateFr(D.analyseDu))}` : 'Date de l’analyse inconnue'}`
    + ` · page générée le ${h(dateFr(D.generatedAt))} · <span class="tag ${classe}">Statut : ${h(statut)}</span>`;

  // Frise d'avancement.
  const NOMS = { ok: 'OK', corriger: 'À corriger', bloquant: 'Bloquant', inconnu: 'Verdict illisible', 'pas-fait': 'Pas fait' };
  $('frise').innerHTML = D.frise.map((e, i) => {
    const etat = NOMS[e.etat] ? e.etat : 'pas-fait';
    const verdict = e.verdict && etat !== 'ok' ? e.verdict : NOMS[etat];
    return `<li class="an-etape" data-etat="${etat}" style="--i:${i}">`
      + `<span class="an-point" aria-hidden="true"></span>`
      + `<span class="an-etape-t"><b>${h(e.label)}</b> <span>${h(e.detail)}</span></span>`
      + `<span class="an-etape-v">${h(verdict)}</span></li>`;
  }).join('');

  // Sections.
  const sections = [];
  const md = (id, titre, texte, vide) => sections.push({ id, titre, html: texte ? `<div class="an-md">${L.markdown(texte)}</div>` : `<p class="an-vide">${vide}</p>` });

  md('themes', 'Thèmes (PASSE A)', D.themes, 'Pas encore de themes.md.');
  md('secteurs', 'Secteurs (PASSE B)', D.secteurs, 'Pas encore de secteurs.md.');
  md('rapport', 'Rapport', D.rapport, 'Pas encore de rapport.md.');
  sections.push({ id: 'sources', titre: 'Sources', html: D.sources?.lignes.length ? tableau('sources', D.sources) : '<p class="an-vide">Pas encore de sources.csv.</p>', compte: D.sources?.lignes.length });
  if (D.actions) sections.push({ id: 'actions', titre: 'Actions', html: D.actions.lignes.length ? tableau('actions', D.actions) : '<p class="an-vide">actions.csv est vide.</p>', compte: D.actions.lignes.length });
  md('problemes', 'Problèmes relevés', D.problemes, 'Aucun problème noté (pas de problemes.md).');

  $('sommaire').innerHTML = sections.map(s => `<a class="chip" href="#${s.id}">${h(s.titre)}${s.compte ? ` <span class="an-n">${s.compte}</span>` : ''}</a>`).join('');
  $('sections').innerHTML = sections.map((s, i) => `<section class="an-bloc an-sec" id="${s.id}" aria-labelledby="t-${s.id}" style="--i:${i + 1}">`
    + `<h2 id="t-${s.id}" class="section">${h(s.titre)}</h2>${s.html}</section>`).join('');

  // Tableau d'un CSV, triable au clic sur l'en-tête.
  function tableau(nom, csv) {
    const cols = csv.colonnes;
    const iStatut = cols.findIndex(c => L.sansAccents(c) === 'statut');
    const cell = (v, k) => {
      if (k === iStatut) {
        const c = L.classeStatut(v);
        return `<td class="l"><span class="tag${c ? ` ${c}` : ''}">${h(v)}</span></td>`;
      }
      if (/^https?:\/\//i.test(v) && !/\s/.test(v)) {
        let court = v;
        try { court = new URL(v).hostname.replace(/^www\./, ''); } catch { /* adresse illisible : affichée telle quelle */ }
        return `<td class="l an-lien">${L.lien(h(v), h(court))}</td>`;
      }
      const date = /^\d{4}-\d{2}-\d{2}$/.test(v) ? ' an-date' : '';
      return `<td class="l${k === 0 ? ' an-1' : ''}${date}">${h(v)}</td>`;
    };
    return `<div class="wrap"><table class="an-csv" data-csv="${nom}"><thead><tr>${cols.map((c, k) =>
      `<th class="l" scope="col"><button type="button" class="sort" data-k="${k}">${h(c)} <span class="arr" aria-hidden="true"></span></button></th>`).join('')}</tr></thead>`
      + `<tbody>${csv.lignes.map(r => `<tr>${r.map(cell).join('')}</tr>`).join('')}</tbody></table></div>`;
  }

  // Tri : 1er clic croissant, 2e décroissant. Les lignes sont déplacées, pas reconstruites.
  document.addEventListener('click', ev => {
    const b = ev.target.closest('table.an-csv th button.sort');
    if (!b) return;
    const table = b.closest('table');
    const th = b.parentElement;
    const k = Number(b.dataset.k);
    const sens = th.getAttribute('aria-sort') === 'ascending' ? 'descending' : 'ascending';
    for (const autre of table.querySelectorAll('th')) { autre.removeAttribute('aria-sort'); autre.querySelector('.arr').textContent = ''; }
    th.setAttribute('aria-sort', sens);
    b.querySelector('.arr').textContent = sens === 'ascending' ? '▲' : '▼';
    const corps = table.tBodies[0];
    const lignes = [...corps.rows];
    lignes.sort((x, y) => L.comparer(x.cells[k]?.textContent, y.cells[k]?.textContent) * (sens === 'ascending' ? 1 : -1));
    corps.append(...lignes);
  });
})();
