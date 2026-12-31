// Runs before the page is painted, so it never flashes white. 'auto' follows the phone.
(() => {
  const system = matchMedia('(prefers-color-scheme: dark)'); let choice = 'dark';
  try { choice = JSON.parse(localStorage.getItem('ritje')).theme || choice; } catch { /* first start */ }
  const apply = () => {
    const dark = choice === 'dark' || (choice === 'auto' && system.matches), root = document.documentElement;
    root.dataset.theme = dark ? 'dark' : 'light';
    document.querySelector('meta[name=theme-color]')?.setAttribute('content', dark ? '#101316' : '#ffffff');
    dispatchEvent(new Event('ritje-theme'));
  };
  window.setRitjeTheme = t => { choice = t; apply(); };
  system.addEventListener('change', apply); apply();
})();
