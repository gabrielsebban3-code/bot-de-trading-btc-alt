// Page « Analyse » (analyse.html). Deux façons de l'ouvrir :
// - par l'appli locale (Analyse.bat → scripts/analyse-app.mjs) : gros bouton pour lancer l'analyse, avancement en direct ;
// - d'un double-clic (file://) : lecture seule de data/analyse.js, écrit par scripts/publier-analyse.mjs.
// Script classique (pas un module, refusé en file://). Tout texte des fichiers passe par AnalyseLib (échappé).
(function () {
  'use strict';
  const L = window.AnalyseLib;
  const $ = id => document.getElementById(id);
  const h = L.echapper;
  const enAppli = location.protocol.startsWith('http');

  const dateFr = iso => {
    if (!iso) return '';
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  };
  const heure = iso => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? '' : d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }); };

  // ---------- Résultats de l'analyse ----------
  let derniereCle = null;
  function afficher(D) {
    if (!D || D.erreur) {
      $('meta').textContent = D?.erreur || 'Pas encore de résultats.';
      return;
    }
    const cle = `${D.analyseDu}|${D.statut}`;
    if (cle === derniereCle) return; // rien n'a changé : on garde le tri et la position de lecture
    derniereCle = cle;

    const statut = D.statut || 'inconnu';
    const nStatut = L.sansAccents(statut);
    const classe = nStatut.startsWith('termine') ? 'up' : nStatut.startsWith('echec') ? 'down' : 'mid';
    $('meta').innerHTML = `${D.analyseDu ? `Fichiers du ${h(dateFr(D.analyseDu))}` : 'Aucun fichier d’analyse pour l’instant'}`
      + ` · <span class="tag ${classe}">Statut : ${h(statut)}</span>`;

    const NOMS = { ok: 'OK', corriger: 'À corriger', bloquant: 'Bloquant', inconnu: 'Verdict illisible', 'pas-fait': 'Pas fait' };
    $('frise').innerHTML = D.frise.map((e, i) => {
      const etat = NOMS[e.etat] ? e.etat : 'pas-fait';
      const verdict = e.verdict && etat !== 'ok' ? e.verdict : NOMS[etat];
      return `<li class="an-etape" data-etat="${etat}" style="--i:${i}">`
        + `<span class="an-point" aria-hidden="true"></span>`
        + `<span class="an-etape-t"><b>${h(e.label)}</b> <span>${h(e.detail)}</span></span>`
        + `<span class="an-etape-v">${h(verdict)}</span></li>`;
    }).join('');

    // Le petit rapport : résumé du rapport et entreprises retenues.
    const resume = L.section(D.rapport, 'resume');
    const nbActions = D.actions?.lignes.length || 0;
    let bref = '';
    if (resume || nbActions) {
      bref += resume ? `<div class="an-md an-resume">${L.markdown(resume)}</div>` : '';
      if (nbActions) {
        const k = L.colonnesCourtes(D.actions.colonnes);
        bref += `<h3 class="an-sous">Entreprises retenues <span class="an-n">${nbActions}</span></h3>`
          + tableau('bref', { colonnes: k.map(i => D.actions.colonnes[i]), lignes: D.actions.lignes.map(r => k.map(i => r[i] ?? '')) });
      }
      bref += '<p class="an-rappel">Avant tout achat : vérifie le cours, la disponibilité, l’ordre stop et les frais sur Trade Republic.</p>';
    } else {
      bref = '<p class="an-vide">Le rapport apparaîtra ici à la fin de l’analyse, avec les entreprises retenues.</p>';
    }

    const sections = [{ id: 'bref', titre: 'Le rapport en bref', html: bref }];
    const md = (id, titre, texte, vide) => sections.push({ id, titre, html: texte ? `<div class="an-md">${L.markdown(texte)}</div>` : `<p class="an-vide">${vide}</p>` });
    md('rapport', 'Rapport complet', D.rapport, 'Pas encore de rapport.');
    if (D.actions) sections.push({ id: 'actions', titre: 'Toutes les colonnes des actions', html: nbActions ? tableau('actions', D.actions) : '<p class="an-vide">actions.csv est vide.</p>', compte: nbActions });
    md('themes', 'Thèmes (PASSE A)', D.themes, 'Pas encore de thèmes.');
    md('secteurs', 'Secteurs (PASSE B)', D.secteurs, 'Pas encore de secteurs.');
    sections.push({ id: 'sources', titre: 'Sources', html: D.sources?.lignes.length ? tableau('sources', D.sources) : '<p class="an-vide">Pas encore de sources.</p>', compte: D.sources?.lignes.length });
    md('problemes', 'Problèmes relevés', D.problemes, 'Aucun problème noté.');

    $('sommaire').innerHTML = sections.map(s => `<a class="chip" href="#${s.id}">${h(s.titre)}${s.compte ? ` <span class="an-n">${s.compte}</span>` : ''}</a>`).join('');
    $('sections').innerHTML = sections.map((s, i) => `<section class="an-bloc an-sec" id="${s.id}" aria-labelledby="t-${s.id}" style="--i:${i + 1}">`
      + `<h2 id="t-${s.id}" class="section">${h(s.titre)}</h2>${s.html}</section>`).join('');
  }

  // Tableau d'un CSV, triable au clic sur l'en-tête.
  function tableau(nom, csv) {
    const cols = csv.colonnes;
    const iStatut = cols.findIndex(c => ['statut', 'statut des donnees'].includes(L.sansAccents(c)));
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

  // ---------- Pilotage (seulement dans l'appli locale) ----------
  const ETAPES = {
    repos: { titre: 'Prête', texte: 'Appuie sur le bouton pour lancer une nouvelle analyse. Elle peut durer plus d’une heure : garde la fenêtre noire de l’appli ouverte.' },
    'en-cours': { titre: 'Analyse en cours…', texte: 'Tu peux laisser la page ouverte : elle se met à jour toute seule.' },
    attente: { titre: 'L’analyse attend ta réponse', texte: '' },
    termine: { titre: 'Analyse terminée', texte: 'Le rapport est juste en dessous.' },
    erreur: { titre: 'L’analyse s’est arrêtée', texte: '' },
    interrompu: { titre: 'Analyse interrompue', texte: '' },
  };

  async function envoyer(chemin, corps) {
    const r = await fetch(chemin, { method: 'POST', headers: { 'content-type': 'application/json', 'x-analyse': '1' }, body: JSON.stringify(corps || {}) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.erreur || `Erreur ${r.status}`);
    return j;
  }

  function piloter(etat) {
    const a = etat.appli;
    const e = ETAPES[a.etape] || ETAPES.repos;
    const p = $('pilote');
    p.dataset.etape = a.etape;
    $('pilote-titre').textContent = e.titre;
    let texte = e.texte;
    if (a.etape === 'attente') texte = (a.attente || '').replace(/^./, c => c.toUpperCase());
    if (a.etape === 'erreur' || a.etape === 'interrompu') texte = a.erreur || '';
    if (a.etape === 'en-cours' && a.depuis) texte = `Lancée à ${heure(a.depuis)}. ${e.texte}`;
    $('pilote-texte').textContent = texte;
    $('pilote-ailleurs').hidden = !(etat.ailleurs && a.etape !== 'en-cours');

    const enCours = a.etape === 'en-cours';
    const peutReprendre = ['erreur', 'interrompu'].includes(a.etape) || (a.etape === 'repos' && L.sansAccents(etat.donnees?.statut).startsWith('en cours'));
    $('btn-lancer').hidden = enCours || a.etape === 'attente';
    $('btn-lancer').textContent = a.etape === 'termine' || a.etape === 'repos' ? 'Lancer l’analyse' : 'Relancer une nouvelle analyse';
    $('btn-reprendre').hidden = !peutReprendre;
    $('btn-arreter').hidden = !enCours;
    $('repondre').hidden = a.etape !== 'attente';
    $('pilote-charge').hidden = !enCours;

    $('activite').innerHTML = (a.activite || []).slice().reverse().map(x => `<li><time>${h(heure(x.a))}</time> ${h(x.t)}</li>`).join('');
    $('activite-bloc').hidden = !(a.activite || []).length;
  }

  let minuteur = null;
  async function rafraichir() {
    clearTimeout(minuteur);
    try {
      const r = await fetch('/api/etat', { cache: 'no-store' });
      const etat = await r.json();
      piloter(etat);
      afficher(etat.donnees);
      minuteur = setTimeout(rafraichir, etat.appli.etape === 'en-cours' ? 4000 : 15000);
    } catch {
      $('pilote-titre').textContent = 'L’appli est fermée';
      $('pilote-texte').textContent = 'Relance-la en double-cliquant sur « Analyse » sur ton bureau.';
      minuteur = setTimeout(rafraichir, 10000);
    }
  }

  async function action(bouton, chemin, corps, confirmer) {
    if (confirmer && !confirm(confirmer)) return;
    bouton.disabled = true;
    try { await envoyer(chemin, corps); } catch (e) { alert(e.message); }
    bouton.disabled = false;
    rafraichir();
  }

  if (enAppli) {
    $('pilote').hidden = false;
    $('btn-lancer').addEventListener('click', e => action(e.currentTarget, '/api/lancer', { mode: 'nouvelle' },
      'Lancer une nouvelle analyse ? L’analyse actuelle sera rangée dans un dossier archive (rien n’est supprimé).'));
    $('btn-reprendre').addEventListener('click', e => action(e.currentTarget, '/api/lancer', { mode: 'reprise' }));
    $('btn-arreter').addEventListener('click', e => action(e.currentTarget, '/api/arreter', {}, 'Arrêter l’analyse ? Tu pourras la reprendre ensuite.'));
    $('btn-continuer').addEventListener('click', e => action(e.currentTarget, '/api/continuer', { message: $('reponse').value.trim() || 'D’accord, continue.' }));
    $('btn-continuer').addEventListener('click', () => { $('reponse').value = ''; });
    rafraichir();
  } else {
    afficher(window.ANALYSE || { erreur: 'Pas encore de données. Ouvre l’appli « Analyse » sur ton bureau.' });
  }
})();
