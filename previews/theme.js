// Loaded by every page before its first paint: the window theme (Rust) reaches the page as
// prefers-color-scheme.
const scheme = matchMedia('(prefers-color-scheme: dark)');
const sync = () => document.documentElement.classList.toggle('dark', scheme.matches);
sync();
scheme.addEventListener('change', sync);
