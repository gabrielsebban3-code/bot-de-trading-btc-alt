// Petites aides d'animation, sans librairie. Les durées et courbes viennent de css/motion.css.

// Lit un réglage de css/motion.css, par exemple ms('--dur-fast') → 180.
export function ms(name) {
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return v.endsWith('ms') ? parseFloat(v) : v.endsWith('s') ? parseFloat(v) * 1000 : Number(v) || 0;
}

export const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

// Sur iPhone, l'état « appuyé » (:active) des boutons ne s'affiche que si la page écoute le toucher.
export function enablePressedState() {
  document.addEventListener('touchstart', () => {}, { passive: true });
}
