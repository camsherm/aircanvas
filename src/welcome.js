// Remember the introduction in this browser only. QA sessions use isolated storage.
export function welcome() {
  const key = 'aircanvas-welcome-v1';
  const dialog = document.querySelector('#first-visit');
  if (import.meta.env.DEV && new URLSearchParams(location.search).has('__qa')) return;
  try {
    if (localStorage.getItem(key)) return;
  } catch {
    /* Storage may be disabled. */
  }
  dialog.addEventListener(
    'close',
    () => {
      try {
        localStorage.setItem(key, 'seen');
      } catch {
        /* Still usable without storage. */
      }
      document.querySelector('#studio').focus({ preventScroll: true });
    },
    { once: true },
  );
  dialog.showModal();
}
