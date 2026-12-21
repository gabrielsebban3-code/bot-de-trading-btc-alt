// Petites aides d'animation, sans librairie (outil d'animation intégré au navigateur).
// Les durées, courbes et amplitudes viennent toutes de css/motion.css : on règle tout là-bas.
// Avec « réduire les animations », ces réglages tombent à des fondus courts sans mouvement.

const root = () => getComputedStyle(document.documentElement);

// Lit un réglage de css/motion.css, par exemple ms('--dur-fast') → 180.
export function ms(name) {
  const v = root().getPropertyValue(name).trim();
  return v.endsWith('ms') ? parseFloat(v) : v.endsWith('s') ? parseFloat(v) * 1000 : Number(v) || 0;
}
const num = (name, fallback) => { const v = parseFloat(root().getPropertyValue(name)); return Number.isFinite(v) ? v : fallback; };
const px = name => root().getPropertyValue(name).trim() || '0px';

// Courbe d'un réglage. Un navigateur trop ancien pour le « vrai ressort » reçoit la courbe élastique.
const SPRING_OK = typeof CSS !== 'undefined' && CSS.supports?.('transition-timing-function', 'linear(0, 1)');
function ease(name) {
  const v = root().getPropertyValue(name).trim();
  if (!v || (v.startsWith('linear(') && !SPRING_OK)) return 'cubic-bezier(.34, 1.56, .64, 1)';
  return v;
}

export const reducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
const canAnimate = el => el && typeof el.animate === 'function';

function play(el, frames, opts) {
  if (!canAnimate(el)) return Promise.resolve();
  try { return el.animate(frames, { fill: 'none', ...opts }).finished.catch(() => {}); } catch { return Promise.resolve(); }
}

// Sur iPhone, l'état « appuyé » (:active) des boutons ne s'affiche que si la page écoute le toucher.
export function enablePressedState() {
  document.addEventListener('touchstart', () => {}, { passive: true });
}

// Règle 1 · Pulsation de confirmation : l'élément grossit un peu puis revient, un anneau s'étend et s'efface.
export function pulse(el) {
  if (!canAnimate(el) || !el.isConnected) return;
  const d = ms('--dur-pulse'), s = num('--pulse-scale', 1.08);
  play(el, [{ transform: 'scale(1)' }, { transform: `scale(${s})` }, { transform: 'scale(1)' }], { duration: d, easing: ease('--ease-out') });
  const r = el.getBoundingClientRect();
  if (!r.width) return;
  const ring = document.createElement('span');
  ring.className = 'pulse-ring';
  ring.setAttribute('aria-hidden', 'true');
  Object.assign(ring.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px`, borderRadius: getComputedStyle(el).borderRadius });
  document.body.append(ring);
  const grow = reducedMotion() ? 1 : 1.35;
  play(ring, [{ transform: 'scale(1)', opacity: 0.55 }, { transform: `scale(${grow})`, opacity: 0 }], { duration: d * 1.6, easing: ease('--ease-out') })
    .then(() => ring.remove());
}

// Point de départ d'un panneau : le centre du bouton qui l'ouvre, exprimé dans le repère du panneau.
function originFrom(panel, trigger) {
  if (!trigger?.getBoundingClientRect) return 'top center';
  const p = panel.getBoundingClientRect(), t = trigger.getBoundingClientRect();
  return `${t.left + t.width / 2 - p.left}px ${t.top + t.height / 2 - p.top}px`;
}

// Règles 2 et 4 · Un menu ou un panneau grandit depuis le bouton qui l'a ouvert, avec un léger dépassement à l'arrivée.
export function openFrom(panel, trigger) {
  if (!panel) return Promise.resolve();
  panel.hidden = false;
  panel.style.transformOrigin = originFrom(panel, trigger);
  const from = num('--pop-from', 0.9);
  return play(panel, [{ transform: `scale(${from})`, opacity: 0 }, { transform: 'scale(1)', opacity: 1 }],
    { duration: ms('--dur-normal'), easing: ease('--ease-spring') }
  ).then(() => panel.style.removeProperty('transform-origin'));
}

// … et il rétrécit vers ce même bouton à la fermeture, sans rebond.
const closing = new WeakSet();
export function closeTo(panel, trigger) {
  if (!panel || panel.hidden || closing.has(panel)) return Promise.resolve();
  closing.add(panel);
  panel.style.transformOrigin = originFrom(panel, trigger);
  const from = num('--pop-from', 0.9);
  return play(panel, [{ transform: 'scale(1)', opacity: 1 }, { transform: `scale(${from})`, opacity: 0 }], { duration: ms('--dur-fast'), easing: ease('--ease-in') })
    .then(() => { panel.hidden = true; panel.style.removeProperty('transform-origin'); closing.delete(panel); });
}

// Règle 4 · Bandeau ou message qui arrive : descend avec un petit rebond. Il repart sans rebond.
export function enter(el) {
  if (!el) return;
  const y = reducedMotion() ? 0 : -10;
  play(el, [{ transform: `translateY(${y}px)`, opacity: 0 }, { transform: 'translateY(0)', opacity: 1 }], { duration: ms('--dur-normal'), easing: ease('--ease-spring') });
}
export function leave(el) {
  if (!el || el.hidden) return Promise.resolve();
  const y = reducedMotion() ? 0 : -8;
  return play(el, [{ transform: 'translateY(0)', opacity: 1 }, { transform: `translateY(${y}px)`, opacity: 0 }], { duration: ms('--dur-fast'), easing: ease('--ease-in') })
    .then(() => { el.hidden = true; });
}
// Anime l'arrivée chaque fois que l'élément passe de caché à visible (bandeaux d'alerte, de retard, messages).
export function animateWhenShown(el) {
  if (!el || typeof MutationObserver === 'undefined') return;
  let was = el.hidden;
  new MutationObserver(() => { if (was && !el.hidden) enter(el); was = el.hidden; }).observe(el, { attributes: true, attributeFilter: ['hidden'] });
}

// Règle 3 · Changement d'icône : l'ancienne rétrécit et se floute pendant que la nouvelle apparaît, en même temps.
// `apply` change l'état (par exemple aria-pressed) ; `pick` trouve l'icône visible dans le bouton.
const visibleIcon = btn => [...btn.querySelectorAll('svg')].find(s => s.getBoundingClientRect().width > 0);
export function swapIcon(btn, apply, pick = visibleIcon) {
  const old = btn && pick(btn);
  if (!old || !canAnimate(old)) { apply(); return; }
  const cs = getComputedStyle(old), ob = old.getBoundingClientRect(), bb = btn.getBoundingClientRect();
  const ghost = old.cloneNode(true);
  ghost.setAttribute('aria-hidden', 'true');
  Object.assign(ghost.style, {
    position: 'absolute', left: `${ob.left - bb.left - btn.clientLeft}px`, top: `${ob.top - bb.top - btn.clientTop}px`,
    width: `${ob.width}px`, height: `${ob.height}px`, margin: '0', pointerEvents: 'none',
    fill: cs.fill, stroke: cs.stroke, color: cs.color, display: 'block',
  });
  if (getComputedStyle(btn).position === 'static') btn.style.position = 'relative';
  apply();
  btn.append(ghost);
  const now = pick(btn) === ghost ? null : pick(btn);
  const d = ms('--dur-fast'), small = num('--icon-out-scale', 0.6), blur = px('--icon-blur');
  play(ghost, [{ transform: 'scale(1)', opacity: 1, filter: 'blur(0)' }, { transform: `scale(${small})`, opacity: 0, filter: `blur(${blur})` }], { duration: d, easing: ease('--ease-in-out') })
    .then(() => ghost.remove());
  if (now) play(now, [{ transform: `scale(${small})`, opacity: 0, filter: `blur(${blur})` }, { transform: 'scale(1)', opacity: 1, filter: 'blur(0)' }], { duration: d, easing: ease('--ease-in-out') });
}

// Règle 6 · Plusieurs éléments qui arrivent entrent en cascade (50 ms d'écart), la première fois qu'on voit la liste
// seulement : revenir sur l'onglet, changer un filtre ou recevoir des chiffres à jour ne la rejoue pas (règle 7).
const cascaded = new WeakSet();
export function cascadeFirst(container, selector = ':scope > *', max = 8) {
  if (!container || cascaded.has(container)) return;
  const items = [...container.querySelectorAll(selector)].filter(e => e.getBoundingClientRect().height > 0);
  if (!items.length) return;
  cascaded.add(container);
  const step = ms('--stagger'), d = ms('--dur-normal'), y = reducedMotion() ? 0 : 8;
  items.slice(0, max).forEach((el, i) => play(el, [{ transform: `translateY(${y}px)`, opacity: 0 }, { transform: 'translateY(0)', opacity: 1 }],
    { duration: d, delay: i * step, easing: ease('--ease-out'), fill: 'backwards' }));
}

// Règle 2 · Panneaux dépliables (<details>) : le contenu grandit depuis le titre, et y retourne à la fermeture.
export function animateDetails() {
  const body = d => [...d.children].filter(c => c.tagName !== 'SUMMARY');
  document.addEventListener('toggle', e => {
    const d = e.target;
    if (d.tagName !== 'DETAILS' || !d.open) return;
    const s = d.querySelector(':scope > summary');
    for (const c of body(d)) openFrom(c, s);
  }, true);
  document.addEventListener('click', e => {
    const s = e.target.closest('summary');
    const d = s?.parentElement;
    if (!d || d.tagName !== 'DETAILS' || !d.open || reducedMotion()) return;
    e.preventDefault();
    const parts = body(d).filter(c => !c.hidden);
    Promise.all(parts.map(c => closeTo(c, s))).then(() => { d.open = false; for (const c of parts) c.hidden = false; });
  });
}
