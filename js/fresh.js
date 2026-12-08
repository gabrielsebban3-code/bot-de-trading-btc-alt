// Bandeau « Le site a du retard » : visible quand les setups, le marché ou l'actu affichés sont trop vieux
// (la mise à jour automatique a raté). Recalculé chaque minute, la page pouvant rester ouverte longtemps ;
// quand des données plus récentes sont en ligne, le bandeau propose de recharger.
import { ago } from './format.js';
import { bannerText, duration, lateFiles } from './fresh-lib.js';

const $ = id => document.getElementById(id);
const times = {};
let newer = false;
let lastCheck = 0;
let started = false;

function render() {
  const latest = Object.values(times).filter(Boolean).sort().at(-1);
  const text = bannerText(times);
  if (latest) {
    // En retard : la durée du plus vieux fichier, pas celle du plus récent (l'actu peut être fraîche, les setups non).
    $('updated').textContent = text ? `Données en retard de ${duration(lateFiles(times)[0].age)}` : `Données mises à jour ${ago(latest)}`;
    $('updated').classList.toggle('late', Boolean(text));
  }
  const el = $('stale');
  if (!el) return;
  el.hidden = !text && !newer;
  if (newer) {
    el.querySelector('.t').textContent = 'Des données plus récentes sont arrivées.';
    el.querySelector('button').hidden = false;
  } else if (text) {
    el.querySelector('.t').textContent = text;
    el.querySelector('button').hidden = true;
  }
}

// En retard : on regarde toutes les 5 minutes si le site a reçu des données plus fraîches.
async function lookForNewer() {
  if (newer || document.hidden || Date.now() - lastCheck < 5 * 60_000) return;
  const late = lateFiles(times);
  if (!late.length) return;
  lastCheck = Date.now();
  const got = await Promise.all(late.map(f => fetch(`data/${f.key}.json`, { cache: 'no-cache' })
    .then(r => (r.ok ? r.json() : null)).then(d => d?.generatedAt).catch(() => null)));
  if (got.some((at, i) => at && at > late[i].at && !lateFiles({ [late[i].key]: at }).length)) {
    newer = true;
    render();
  }
}

export function watchFreshness(t) {
  Object.assign(times, t);
  render();
  if (started) return;
  started = true;
  $('stale')?.querySelector('button').addEventListener('click', () => location.reload());
  window.addEventListener('dinexo-news', e => { times.news = e.detail; render(); });
  setInterval(() => { render(); lookForNewer(); }, 60_000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { render(); lookForNewer(); } });
}
