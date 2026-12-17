// Toasts. Server flash messages arrive pre-rendered with data-autoshow; toast() adds new ones.
const container = () => document.getElementById('toasts');

/** opts: { autohide (default true), delay (ms), href + linkText (adds a link), urgent (announced immediately) } */
export function toast(message, kind = 'success', opts = {}) {
  const el = document.createElement('div');
  el.className = `toast align-items-center text-bg-${kind} border-0`;
  el.setAttribute('role', opts.urgent ? 'alert' : 'status');
  const body = document.createElement('div');
  body.className = 'd-flex';
  const text = document.createElement('div');
  text.className = 'toast-body';
  text.textContent = message;
  if (opts.href) {
    const a = document.createElement('a');
    a.href = opts.href; a.className = 'd-block mt-1 link-light fw-semibold'; a.textContent = opts.linkText || 'Open';
    text.append(a);
  }
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'btn-close btn-close-white me-2 m-auto';
  close.dataset.bsDismiss = 'toast';
  close.setAttribute('aria-label', 'Close');
  body.append(text, close);
  el.append(body);
  container()?.appendChild(el);
  show(el, opts.autohide !== false, opts.delay);
}

function show(el, autohide = true, delay = 3200) {
  const t = new bootstrap.Toast(el, { delay, autohide });
  el.addEventListener('hidden.bs.toast', () => el.remove());
  t.show();
}

export function showServerToasts() {
  document.querySelectorAll('#toasts [data-autoshow]').forEach((el) => show(el));
}
