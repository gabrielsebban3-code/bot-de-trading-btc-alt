// Formes grises d'attente (« skeletons ») à la place d'un simple « Chargement… » (règle de réponse rapide).
// Le texte reste lu tout de suite par les lecteurs d'écran ; à l'écran, il n'apparaît que si l'attente dépasse 1 seconde.
// `kind` : 'lines' (texte, listes), 'chart' (graphique), 'cards' (fiches).

export function skeleton(label, kind = 'lines') {
  const shapes = kind === 'chart' ? '<i class="sk-chart"></i>'
    : kind === 'cards' ? '<i class="sk-card"></i><i class="sk-card"></i><i class="sk-card"></i>'
      : '<i></i><i></i><i class="sk-short"></i>';
  return `<div class="skel skel-${kind}" role="status"><span class="sk-shapes" aria-hidden="true">${shapes}</span><span class="sk-late">${label}</span></div>`;
}
