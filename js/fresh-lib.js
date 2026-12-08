// Fraîcheur des données du site : sert au bandeau « Le site a du retard » (navigateur)
// et à l'alerte Discord (scripts/check-fresh.mjs, lancé par GitHub Actions toutes les 10 minutes).
//
// Rythme réel des mises à jour (vu dans les passages de « Données et site ») :
// - l'actu est refaite toutes les 5 minutes (minuteur cron-job.org) : plus d'1 h sans nouvelle actu = panne ;
// - setups et marché sont refaits au passage complet de chaque heure, ou dès qu'ils ont plus de 90 min :
//   ils peuvent donc normalement avoir jusqu'à environ 1 h 40. Au-delà de 2 h = panne.

export const MIN = 60_000;

export const FILES = [
  { key: 'setups', label: 'les setups', plural: true, limit: 120 * MIN },
  { key: 'marche', label: 'le marché', limit: 120 * MIN },
  { key: 'outils', label: 'les données des outils', plural: true, fem: true, limit: 120 * MIN },
  { key: 'news', label: "l'actu", fem: true, limit: 60 * MIN },
];

// Seuil de l'alerte Discord : 2 h pour tout, pour ne prévenir que d'une vraie panne.
export const ALERT_LIMIT = 120 * MIN;

// « 2 h 15 », « 45 min », « 3 jours »
export function duration(ms) {
  const min = Math.max(0, Math.round(ms / MIN));
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60), m = min % 60;
  if (h >= 48) return `${Math.round(h / 24)} jours`;
  return m && h < 10 ? `${h} h ${String(m).padStart(2, '0')}` : `${h} h`;
}

// Fichiers en retard. times : { setups: '2026-12-07T20:00:00Z', marche: …, news: … } (null = fichier absent).
// Un fichier absent n'est pas compté ici (le site affiche déjà « pas encore disponible »).
export function lateFiles(times, now = Date.now(), limitOf = f => f.limit) {
  const out = [];
  for (const f of FILES) {
    const at = times?.[f.key];
    const t = at ? new Date(at).getTime() : NaN;
    if (!Number.isFinite(t)) continue;
    const age = now - t;
    if (age > limitOf(f)) out.push({ ...f, at, age });
  }
  return out.sort((a, b) => b.age - a.age);
}

// Texte du bandeau, en français simple. null = tout est à l'heure.
export function bannerText(times, now = Date.now()) {
  const late = lateFiles(times, now);
  if (!late.length) return null;
  const names = late.map(f => f.label);
  const what = names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} et ${names.at(-1)}`;
  const plural = names.length > 1 || late[0].plural;
  // Accord : « mise » / « mises » seulement si tout ce qui est en retard est féminin (« l'actu », « les données »).
  const fem = late.every(f => f.fem);
  return `Le site a du retard : ${what} ${plural ? "n'ont" : "n'a"} pas été ${fem ? (plural ? 'mises' : 'mise') : 'mis'} à jour depuis ${duration(late[0].age)}. `
    + 'Les chiffres affichés peuvent être dépassés.';
}

// Décision de l'alerte Discord, une seule par panne.
// state : ce qui a été retenu au passage précédent ({ down: iso|null, missing: { key: iso } }).
// read : { setups: iso|null|'missing', … } lu sur le site en ligne.
// Rend { state, send: 'down'|'up'|null, late: [...] }.
export function decideAlert(prev, read, now = Date.now()) {
  const state = { down: prev?.down ?? null, missing: { ...(prev?.missing || {}) } };
  const times = {};
  const missing = [];
  for (const f of FILES) {
    const v = read?.[f.key];
    if (v === 'missing') {
      // Fichier introuvable (site mal publié, ex. 26 nov.) : panne s'il manque depuis plus de 30 min,
      // pour ne pas prévenir d'un simple raté de GitHub Pages.
      state.missing[f.key] ??= new Date(now).toISOString();
      if (now - new Date(state.missing[f.key]) > 30 * MIN) missing.push({ ...f, at: null, age: now - new Date(state.missing[f.key]) });
    } else {
      delete state.missing[f.key];
      times[f.key] = v;
    }
  }
  const late = [...missing, ...lateFiles(times, now, () => ALERT_LIMIT)];
  if (late.length && !state.down) {
    state.down = new Date(now).toISOString();
    return { state, send: 'down', late };
  }
  if (!late.length && state.down && !Object.keys(state.missing).length) {
    const since = state.down;
    state.down = null;
    return { state, send: 'up', late, since };
  }
  return { state, send: null, late };
}

// Message Discord de la panne ou du retour à la normale.
export function alertEmbed(decision, site = '', now = Date.now()) {
  if (decision.send === 'up') {
    return {
      title: '✅ Le site est de nouveau à jour',
      description: `Les données se mettent de nouveau à jour. La panne a duré environ ${duration(now - new Date(decision.since))}.`,
      color: 0x22c55e,
      ...(site ? { url: site } : {}),
    };
  }
  const lines = decision.late.map(f => (f.at
    ? `• ${f.label[0].toUpperCase()}${f.label.slice(1)} : pas ${f.fem ? (f.plural ? 'mises' : 'mise') : 'mis'} à jour depuis ${duration(f.age)}`
    : `• ${f.label[0].toUpperCase()}${f.label.slice(1)} : fichier introuvable sur le site`));
  return {
    title: '⚠️ Le site ne se met plus à jour',
    description: `${lines.join('\n')}\n\nLes visiteurs voient un bandeau « Le site a du retard ». `
      + 'À regarder : l\'onglet Actions du dépôt GitHub (un passage bloqué ou en échec). '
      + 'Tu recevras un message quand ce sera reparti.',
    color: 0xf59e0b,
    ...(site ? { url: site } : {}),
  };
}

// ——— Fraîcheur source par source, dans un même fichier ———
// Date de la dernière lecture réussie de chaque source. Quand une source ne répond pas, le site garde ses anciens
// chiffres, et maintenant aussi leur ancienne date : il ne dit plus « mis à jour il y a 5 min » sur des chiffres figés.
// fresh : { clé: ce que la source a rendu à ce passage } (null ou liste vide = pas de réponse utile).
// Résultat null = jamais lue depuis l'ajout de ces dates.
export function stampSources(fresh, previousAsOf, nowIso) {
  const out = {};
  for (const [k, v] of Object.entries(fresh)) {
    const ok = Array.isArray(v) ? v.length > 0 : v != null && v !== false;
    out[k] = ok ? nowIso : previousAsOf?.[k] ?? null;
  }
  return out;
}

// Au-delà de 3 h sans lecture réussie (le passage normal est toutes les heures), la source est en panne.
export const SOURCE_STALE_MS = 3 * 3_600_000;

// Date d'une source dans un fichier de données (outils.json, marche.json, fiche crypto).
// Les anciens fichiers sans `asOf` gardent la date du fichier.
export function sourceTime(file, key) {
  if (!file) return null;
  return file.asOf ? file.asOf[key] ?? null : file.generatedAt ?? null;
}

// Avertissement en français simple, ou '' quand la source est à l'heure.
export function sourceLate(file, key, source = 'la source', now = Date.now()) {
  const st = sourceState(sourceTime(file, key), now);
  if (!st.stale) return '';
  return `${st.age === null ? 'Date de mise à jour inconnue' : `Pas mis à jour depuis ${duration(st.age)}`} : ${source} ne répond plus, ces chiffres peuvent être dépassés.`;
}

// État d'une source pour la note sous chaque bloc : { stale, age } (age en ms, null si inconnu).
export function sourceState(iso, now = Date.now()) {
  const t = iso ? new Date(iso).getTime() : NaN;
  if (!Number.isFinite(t)) return { stale: true, age: null };
  const age = Math.max(0, now - t);
  return { stale: age > SOURCE_STALE_MS, age };
}
