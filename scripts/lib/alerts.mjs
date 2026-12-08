// Alertes Discord : un message épuré par nouveau setup confirmé et par nouvelle news critique.
// Le nouveau fichier de données est comparé à la version déjà en ligne : seul ce qui vient d'apparaître est envoyé.

export const ALERTS = {
  setupMaxAgeMs: 24 * 3600e3, // un setup plus vieux n'est plus actionnable
  newsMaxAgeMs: 6 * 3600e3, // même fenêtre que le bandeau rouge du site
  maxPerRun: 5, // garde-fou : jamais plus de 5 messages d'un coup
};
const GREEN = 0x22c55e;
const RED = 0xef4444;
const ORANGE = 0xf97316;
const ACCENT = 0xff8a00; // orange du site
const NFA = 'Pas un conseil financier.';

const num = v => {
  if (v == null || !Number.isFinite(v)) return '—';
  const a = Math.abs(v);
  const digits = a >= 1000 ? 0 : a >= 1 ? 2 : 4;
  return v.toLocaleString('fr-FR', { maximumFractionDigits: digits, minimumFractionDigits: a >= 1000 ? 0 : Math.min(digits, 2) })
    .replace(/ | /g, ' ');
};

// L'âge compte depuis la clôture de la bougie du signal (une journée entière pour le suivi de tendance).
const isAlertSetup = (s, now) => s.status === 'confirmé' && s.outcome === 'open' && now - (s.confirmedAt ?? s.time) <= ALERTS.setupMaxAgeMs;
const isAlertNews = (n, now) => n.importance === 'critical' && now - n.time <= ALERTS.newsMaxAgeMs;

// Nouveaux setups et news à envoyer. Sans version précédente (premier passage), rien n'est envoyé : pas d'avalanche.
// sent : ce qui est déjà parti ({ setups: { id: heure }, news: { id: heure } }), gardé à part du site publié.
// Sans lui, une mise en ligne bloquée faisait renvoyer les mêmes alertes à chaque passage (la comparaison se fait
// avec le site en ligne, resté à l'ancienne version).
export function pickAlerts({ setups, news, prevSetups, prevNews, sent = null, now = Date.now() }) {
  const out = [];
  const done = kind => new Set(Object.keys(sent?.[kind] || {}));
  if (setups && prevSetups) {
    const seen = new Set([...(prevSetups.live || []).filter(s => s.status === 'confirmé').map(s => s.id), ...done('setups')]);
    for (const s of setups.live || []) if (isAlertSetup(s, now) && !seen.has(s.id)) out.push({ kind: 'setup', item: s, detector: setups.detectors?.[s.detector], barMs: setups.rules?.barMs });
  }
  if (news && prevNews) {
    // Une news critique regroupe parfois plusieurs articles : déjà envoyée si l'un de ses articles l'était.
    const seen = new Set([...(prevNews.items || []).filter(n => n.importance === 'critical').flatMap(n => n.ids || [n.id]), ...done('news')]);
    for (const n of news.items || []) if (isAlertNews(n, now) && !(n.ids || [n.id]).some(id => seen.has(id))) out.push({ kind: 'news', item: n });
  }
  return out.sort((a, b) => a.item.time - b.item.time).slice(-ALERTS.maxPerRun);
}

// Retient une alerte partie (tous les articles d'une news groupée) et oublie ce qui ne peut plus repartir :
// au-delà de 2 jours, un setup ou une news est trop vieux pour être envoyé de toute façon.
export function markAlertSent(sent, alert, now = Date.now()) {
  const keep = o => Object.fromEntries(Object.entries(o || {}).filter(([, t]) => now - t <= 2 * 24 * 3600e3));
  const out = { setups: keep(sent?.setups), news: keep(sent?.news) };
  if (!alert) return out;
  if (alert.kind === 'setup') out.setups[alert.item.id] = now;
  else for (const id of alert.item.ids || [alert.item.id]) out.news[id] = now;
  return out;
}

// État retenu d'un passage à l'autre : celui du cache de GitHub Actions (à jour même si la mise en ligne a raté)
// et celui du site en ligne (repli quand le cache a disparu). On garde le plus avancé des deux, champ par champ.
export function mergeAlertState(cache, live) {
  if (!cache) return live || {};
  if (!live) return cache;
  const max = (x, y) => (x && y ? (x > y ? x : y) : x || y);
  const out = { ...live, ...cache };
  for (const k of ['connected', 'digest', 'weekly']) { const v = k === 'connected' ? cache[k] || live[k] : max(cache[k], live[k]); if (v) out[k] = v; }
  const agenda = [...new Set([...(live.agendaSent || []), ...(cache.agendaSent || [])])];
  if (agenda.length) out.agendaSent = agenda;
  if (cache.sent || live.sent) out.sent = { setups: { ...live.sent?.setups, ...cache.sent?.setups }, news: { ...live.sent?.news, ...cache.sent?.news } };
  return out;
}

// Message Discord (un « embed ») : bordure verte pour un long, rouge pour un short, orange pour une news.
export function toDiscord(alert, siteUrl = '') {
  const site = siteUrl.replace(/\/?$/, '/');
  if (alert.kind === 'setup') {
    const s = alert.item;
    const long = s.dir === 'long';
    return {
      title: `${s.symbol} · ${long ? 'Long' : 'Short'}${alert.detector ? ` · ${alert.detector}` : ''}`,
      url: siteUrl ? `${site}#setup/${encodeURIComponent(s.id)}` : undefined,
      color: long ? GREEN : RED,
      description: s.why || undefined,
      fields: [
        { name: 'Entrée', value: num(s.entry), inline: true },
        { name: 'Stop', value: num(s.sl), inline: true },
        { name: 'R:R', value: `1:${String(Math.round(s.rr * 10) / 10).replace('.', ',')}`, inline: true },
        { name: 'Moitié à prendre', value: (s.tp || []).map(num).join(' · ') || '—', inline: false },
      ],
      // Unité de la bougie du signal (1 h pour l'onglet Setups aujourd'hui), lue dans les règles publiées.
      footer: { text: `Bougie ${Math.round((alert.barMs || 3600e3) / 3600e3)} h clôturée · ${NFA}` },
      timestamp: new Date(s.time).toISOString(),
    };
  }
  const n = alert.item;
  const impacts = (n.impacts || []).map(([a, d]) => `${a} ${d > 0 ? '▲' : d < 0 ? '▼' : ''}`.trim()).join(' · ');
  return {
    title: `Critique · ${n.title}`.slice(0, 256),
    url: n.link || undefined,
    color: ORANGE,
    description: [n.why, impacts && `Impact probable : ${impacts}`].filter(Boolean).join('\n') || undefined,
    footer: { text: `${(n.sources || [n.source]).filter(Boolean).join(', ')} · ${NFA}` },
    timestamp: new Date(n.time).toISOString(),
  };
}

// Envoyé une seule fois, au premier passage avec le lien : on voit tout de suite que le branchement marche.
export function welcome(siteUrl = '') {
  return {
    title: 'Dinexo est branché sur ce salon',
    url: siteUrl ? siteUrl.replace(/\/?$/, '/') : undefined,
    color: ACCENT,
    description: `Tu recevras ici les nouveaux setups confirmés et les news critiques. Rien d'autre, et jamais plus de ${ALERTS.maxPerRun} messages d'un coup.`,
    footer: { text: NFA },
  };
}
