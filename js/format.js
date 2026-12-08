// Mise en forme des nombres et des textes (français).

export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

// N'accepte que les liens http(s) venant des API (évite les liens « javascript: »).
export const safeUrl = u => (/^https?:\/\//i.test(String(u ?? '')) ? esc(u) : null);

export const fmt = (n, d = 0) => n.toLocaleString('fr-FR', { minimumFractionDigits: d, maximumFractionDigits: d });

export function money(n) {
  if (n === null || n === undefined) return '—';
  const a = Math.abs(n);
  if (a >= 1e9) return `${fmt(n / 1e9, 2)} Md$`;
  if (a >= 1e6) return `${fmt(n / 1e6, a >= 1e8 ? 0 : 1)} M$`;
  if (a >= 1e3) return `${fmt(n / 1e3, 0)} k$`;
  return `${fmt(n, 0)} $`;
}

// Prix : 0 décimale au-dessus de 1 000 $, 2 au-dessus de 1 $, 4 au-dessus de 0,01 $, sinon 4 chiffres significatifs.
export function price(n) {
  if (n === null || n === undefined || !Number.isFinite(n)) return '—';
  const a = Math.abs(n);
  // Sous 0,01 $ : 4 chiffres significatifs (0,00001230), sinon un petit prix s'afficherait « 0,0000 ».
  return fmt(n, a >= 1000 ? 0 : a >= 1 ? 2 : a >= 0.01 ? 4 : a > 0 ? Math.min(10, 3 - Math.floor(Math.log10(a))) : 2);
}

// Variation en % colorée. `ratio` = true quand la valeur est une fraction (0,12 = +12 %).
export function pct(n, ratio = true) {
  if (n === null || n === undefined) return '<span class="muted">—</span>';
  const v = ratio ? n * 100 : n;
  // Arrondi d'abord : -0,04 % s'affiche « 0,0 % » (neutre), pas « -0,0 % » en rouge.
  const r = Math.abs(v) >= 1000 ? v : Number(v.toFixed(Math.abs(v) < 10 ? 1 : 0)) || 0;
  // Au-delà de +1 000 % : le prix est multiplié par (1 + r/100). +1 500 % = « ×16 », pas « 15× ».
  if (r >= 1000) return `<span class="up">×${fmt(1 + r / 100, 0)}</span>`;
  const shown = `${fmt(r, Math.abs(v) < 10 ? 1 : 0)} %`;
  return `<span class="${r > 0 ? 'up' : r < 0 ? 'down' : 'muted'}">${r > 0 ? '+' : ''}${shown}</span>`;
}

export function ago(iso) {
  const min = Math.round((Date.now() - new Date(iso)) / 60000);
  if (min < 1) return "à l'instant";
  if (min < 60) return `il y a ${min} min`;
  const h = Math.round(min / 60);
  if (h < 48) return `il y a ${h} h`;
  return `il y a ${Math.round(h / 24)} jours`;
}

export const date = iso => new Date(iso).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', timeZone: 'Europe/Paris' });
