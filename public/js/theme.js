/* ============================================
   AGOGE - Thèmes
   Chargé dans le <head> : le thème enregistré est appliqué
   avant le premier rendu, sans flash.
   ============================================ */
const ThemeManager = (() => {
  const STORAGE_KEY = 'agoge_theme';
  const DEFAULT_THEME = 'noir';

  const THEMES = [
    { id: 'noir', label: 'Spartiate', desc: 'Noir et carmin', swatch: ['#0b0b0c', '#dc143c'] },
    { id: 'marbre', label: 'Marbre', desc: 'Clair et bronze', swatch: ['#f3eee3', '#8a4f20'] },
    { id: 'militaire', label: 'Militaire', desc: 'Olive et orange', swatch: ['#181b13', '#d97b29'] },
    { id: 'arene', label: 'Arène', desc: 'Bordeaux et or', swatch: ['#17110e', '#c9a35a'] }
  ];

  const isValid = (id) => THEMES.some((t) => t.id === id);

  function getCurrent() {
    let stored = null;
    try { stored = localStorage.getItem(STORAGE_KEY); } catch (e) { /* stockage bloqué */ }
    return isValid(stored) ? stored : DEFAULT_THEME;
  }

  function apply(theme) {
    const id = isValid(theme) ? theme : DEFAULT_THEME;
    document.documentElement.dataset.theme = id;
    try { localStorage.setItem(STORAGE_KEY, id); } catch (e) { /* stockage bloqué */ }
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.content = THEMES.find((t) => t.id === id).swatch[0];
    return id;
  }

  apply(getCurrent());
  return { THEMES, getCurrent, apply };
})();

window.ThemeManager = ThemeManager;
